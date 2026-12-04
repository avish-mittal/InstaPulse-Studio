import fs from "node:fs";
import type { SceneItem, SubtitleStyle, WordTiming } from "./types";

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(
    cs
  ).padStart(2, "0")}`;
}

function hexToAssColor(hex: string, alphaHex = "00"): string {
  const clean = hex.replace("#", "").padStart(6, "F");
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H${alphaHex}${b}${g}${r}`.toUpperCase();
}

function chunkWords(text: string, wordsPerLine: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const chunks: string[] = [];
  const step = Math.max(1, Math.min(3, wordsPerLine || 3));
  for (let i = 0; i < words.length; i += step) {
    chunks.push(words.slice(i, i + step).join(" "));
  }
  return chunks;
}

export function generateAssSubtitles(input: {
  scenes: SceneItem[];
  sceneWindows?: Array<{ startSec: number; endSec: number; isCreamBreak: boolean }>;
  wordTimings?: WordTiming[];
  scriptFallback: string;
  totalDurationSec: number;
  style: SubtitleStyle;
  outPath: string;
}): string {
  const s = input.style;
  const alignment = s.position === "top" ? 8 : s.position === "center" ? 5 : 2;
  const marginV = s.position === "bottom" ? 440 : s.position === "top" ? 240 : 80;

  let primary = hexToAssColor(s.primaryColor || "#FFFFFF");
  let secondary = hexToAssColor(s.highlightColor || "#FFE600");
  let backColor = "&H99000000";
  let outline = 8;
  let borderStyle = 1;
  let fontName = "Bahnschrift";
  let fontSize = Math.max(72, s.fontSize || 78);

  if (s.preset === "viral_bold") {
    primary = hexToAssColor("#FFFFFF");
    secondary = hexToAssColor(s.highlightColor || "#FFE600");
    outline = 7;
    fontName = "Bahnschrift";
  } else if (s.preset === "clean_minimal") {
    primary = hexToAssColor("#F8FAFC");
    secondary = hexToAssColor("#38BDF8");
    outline = 5;
    fontName = "Bahnschrift";
    fontSize = 72;
  } else if (s.preset === "neon_pop") {
    primary = hexToAssColor("#FFFFFF");
    secondary = hexToAssColor(s.highlightColor || "#FB7185");
    outline = 7;
    fontName = "Bahnschrift";
  } else if (s.preset === "boxed_dark") {
    primary = hexToAssColor("#FFFFFF");
    secondary = hexToAssColor(s.highlightColor || "#22D3EE");
    backColor = "&HAA090D16";
    borderStyle = 3;
    outline = 16;
    fontName = "Bahnschrift";
  }

  const header = `[Script Info]
Title: InstaPulse AI Word-by-Word Kinetic Subtitles
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${fontName},${fontSize},${primary},${secondary},&H00000000,${backColor},-1,0,0,0,100,100,1,0,${borderStyle},${outline},4,${alignment},80,80,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events: string[] = [];
  const words = input.wordTimings || [];
  const creamWindows = (input.sceneWindows || []).filter((w) => w.isCreamBreak);

  const inCreamBreak = (sec: number) =>
    creamWindows.some((cw) => sec >= cw.startSec && sec < cw.endSec);

  // Mode 1: Exact millisecond word-by-word karaoke highlighting from WordBoundary timings
  if (words.length > 0) {
    const step = Math.max(1, Math.min(3, s.wordsPerLine || 3));
    for (let i = 0; i < words.length; i += step) {
      const group = words.slice(i, i + step);
      for (let activeIdx = 0; activeIdx < group.length; activeIdx++) {
        const w = group[activeIdx];
        const nextWord = group[activeIdx + 1] || words[i + step];
        const start = w.startSec;
        const end = nextWord
          ? Math.max(start + 0.08, Math.min(nextWord.startSec, w.endSec + 0.25))
          : Math.max(start + 0.15, w.endSec + 0.12);

        if (inCreamBreak((start + end) / 2)) continue;

        const rendered = group
          .map((item, idx) => {
            const txt =
              s.preset === "clean_minimal" ? item.word : item.word.toUpperCase();
            if (idx === activeIdx) {
              return `{\\c${secondary}\\fscx114\\fscy114\\t(0,80,\\fscx104\\fscy104)}${txt}{\\c${primary}\\fscx100\\fscy100}`;
            }
            return txt;
          })
          .join(" ");

        events.push(
          `Dialogue: 0,${formatAssTime(start)},${formatAssTime(
            end
          )},Default,,0,0,0,,${rendered}`
        );
      }
    }

    fs.writeFileSync(input.outPath, header + events.join("\n") + "\n", "utf8");
    return input.outPath;
  }

  // Mode 2: Fallback word-by-word even timing when external TTS engine has no WordBoundary file
  const formatFallbackPhrase = (phrase: string, activeWordIdx: number): string => {
    const parts = (s.preset === "clean_minimal" ? phrase : phrase.toUpperCase()).split(" ");
    return parts
      .map((w, wIdx) =>
        wIdx === activeWordIdx
          ? `{\\c${secondary}\\fscx122\\fscy122\\t(0,80,\\fscx106\\fscy106)}${w}{\\c${primary}\\fscx100\\fscy100}`
          : w
      )
      .join(" ");
  };

  const validScenes = input.scenes.filter((sc) => sc.narration?.trim());
  if (validScenes.length > 0) {
    const rawTotal = validScenes.reduce((acc, sc) => acc + (sc.durationSec || 4), 0) || 1;
    const scale = input.totalDurationSec > 0 ? input.totalDurationSec / rawTotal : 1;
    let cursor = 0;

    for (const scene of validScenes) {
      const sceneDur = Math.max(1, (scene.durationSec || 4) * scale);
      if (scene.sceneStyle === "cream_break") {
        cursor += sceneDur;
        continue;
      }
      const chunks = chunkWords(scene.narration, s.wordsPerLine || 3);
      const chunkDur = chunks.length > 0 ? sceneDur / chunks.length : sceneDur;

      for (let i = 0; i < chunks.length; i++) {
        const chunkWordsList = chunks[i].split(" ");
        const perWord = chunkDur / Math.max(1, chunkWordsList.length);
        for (let wIdx = 0; wIdx < chunkWordsList.length; wIdx++) {
          const start = cursor + i * chunkDur + wIdx * perWord;
          const end = start + perWord;
          events.push(
            `Dialogue: 0,${formatAssTime(start)},${formatAssTime(
              end
            )},Default,,0,0,0,,${formatFallbackPhrase(chunks[i], wIdx)}`
          );
        }
      }
      cursor += sceneDur;
    }
  } else if (input.scriptFallback.trim()) {
    const chunks = chunkWords(input.scriptFallback, s.wordsPerLine || 3);
    const total = Math.max(4, input.totalDurationSec || chunks.length * 1.4);
    const chunkDur = total / Math.max(1, chunks.length);
    for (let i = 0; i < chunks.length; i++) {
      const chunkWordsList = chunks[i].split(" ");
      const perWord = chunkDur / Math.max(1, chunkWordsList.length);
      for (let wIdx = 0; wIdx < chunkWordsList.length; wIdx++) {
        const start = i * chunkDur + wIdx * perWord;
        events.push(
          `Dialogue: 0,${formatAssTime(start)},${formatAssTime(
            start + perWord
          )},Default,,0,0,0,,${formatFallbackPhrase(chunks[i], wIdx)}`
        );
      }
    }
  }

  fs.writeFileSync(input.outPath, header + events.join("\n") + "\n", "utf8");
  return input.outPath;
}
