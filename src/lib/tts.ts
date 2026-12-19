import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { getSetting, getVaultSecret } from "./db";
import { MEDIA_DIRS, ensureDataDirs, toRelativeDataPath } from "./storage";
import type { SceneItem, WordTiming } from "./types";

const execFileAsync = promisify(execFile);

export interface VoiceoverResult {
  relativePath: string;
  engine: string;
  voice: string;
  durationSec: number;
}

export interface SceneAudioTiming {
  sceneIndex: number;
  startSec: number;
  endSec: number;
  audioDurationSec: number;
}

export async function probeAudioDuration(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ]);
    const parsed = parseFloat(stdout.trim());
    return Number.isFinite(parsed) ? Number(parsed.toFixed(3)) : 0;
  } catch {
    return 0;
  }
}

export function expandAcronymsForSpeech(text: string): string {
  return text
    .replace(/\bkmpl\b/gi, "K M P L")
    .replace(/\bemi\b/gi, "E M I")
    .replace(/\bsuv\b/gi, "S U V")
    .replace(/\bsip\b/gi, "S I P")
    .replace(/\broi\b/gi, "R O I")
    .replace(/\bseo\b/gi, "S E O")
    .replace(/\bupi\b/gi, "U P I")
    .replace(/\bgst\b/gi, "G S T")
    .replace(/\bctc\b/gi, "C T C")
    .replace(/\bfd\b/gi, "F D");
}

function countHinglishSyllableWeight(tok: string): number {
  const clean = tok.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, "");
  if (!clean) return 1.5;
  const vowelClusters = clean.match(/[aeiouy]+|[\u0905-\u0914\u093E-\u094C]+/g)?.length || 1;
  return Math.max(1.8, vowelClusters * 1.6 + clean.length * 0.25);
}

function buildWeightedWordTimings(
  romanScript: string,
  totalDurationSec: number,
  offsetSec = 0,
  sceneIndex?: number
): WordTiming[] {
  const tokens = romanScript.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || totalDurationSec <= 0) return [];

  const weights = tokens.map((tok) => {
    const base = countHinglishSyllableWeight(tok);
    const pause = /[.!?]$/.test(tok) ? 1.8 : /[,;:]$/.test(tok) ? 0.9 : 0;
    return base + pause;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const usableDur = Math.max(0.25, totalDurationSec - 0.04);

  let cursor = offsetSec + 0.02;
  return tokens.map((word, idx) => {
    const dur = (weights[idx] / totalWeight) * usableDur;
    const startSec = Number(cursor.toFixed(3));
    cursor += dur;
    const endSec = Number(cursor.toFixed(3));
    return sceneIndex !== undefined ? { startSec, endSec, word, sceneIndex } : { startSec, endSec, word };
  });
}

const COMMON_HINGLISH_TO_DEVANAGARI: Record<string, string> = {
  mistri: "मिस्त्री",
  deewar: "दीवार",
  par: "पर",
  plaster: "प्लास्टर",
  bahut: "बहुत",
  achha: "अच्छा",
  accha: "अच्छा",
  lagata: "लगाता",
  lagate: "लगाते",
  lagaya: "लगाया",
  laga: "लगा",
  lagti: "लगती",
  hai: "है",
  hain: "हैं",
  tha: "था",
  thi: "थी",
  the: "थे",
  lekin: "लेकिन",
  magar: "मगर",
  wo: "वो",
  woh: "वो",
  ye: "ये",
  yeh: "ये",
  rang: "रंग",
  nahi: "नहीं",
  nahin: "नहीं",
  na: "ना",
  sakta: "सकता",
  sakte: "सकते",
  sakti: "सकती",
  dono: "दोनों",
  milkar: "मिलकर",
  bhi: "भी",
  choona: "चूना",
  chuna: "चूना",
  jo: "जो",
  usne: "उसने",
  tumhe: "तुम्हें",
  tumko: "तुमको",
  bhai: "भाई",
  yaar: "यार",
  dost: "दोस्त",
  aur: "और",
  ya: "या",
  kya: "क्या",
  kyu: "क्यूँ",
  kyun: "क्यूँ",
  kaise: "कैसे",
  kab: "कब",
  kahan: "कहाँ",
  kaun: "कौन",
  mein: "में",
  main: "मैं",
  tum: "तुम",
  aap: "आप",
  hum: "हम",
  sab: "सब",
  kuch: "कुछ",
  ek: "एक",
  do: "दो",
  teen: "तीन",
  har: "हर",
  din: "दिन",
  raat: "रात",
  subah: "सुबह",
  shaam: "शाम",
  ghar: "घर",
  paisa: "पैसा",
  paise: "पैसे",
  rupaye: "रुपये",
  kharch: "खर्च",
  gaadi: "गाड़ी",
  gadi: "गाड़ी",
  chai: "चाय",
  pani: "पानी",
  kaam: "काम",
  baat: "बात",
  soch: "सोच",
  dil: "दिल",
  dimag: "दिमाग",
  zindagi: "ज़िंदगी",
  sach: "सच",
  jhooth: "झूठ",
  pyar: "प्यार",
  dhokha: "धोखा",
  waqt: "वक्त",
  samay: "समय",
  ab: "अब",
  abhi: "अभी",
  phir: "फिर",
  fir: "फिर",
  pehle: "पहले",
  baad: "बाद",
  sirf: "सिर्फ",
  bas: "बस",
  toh: "तो",
  se: "से",
  ko: "को",
  ka: "का",
  ki: "की",
  ke: "के",
  kar: "कर",
  karo: "करो",
  karta: "करता",
  karte: "करते",
  karti: "करती",
  hota: "होता",
  hoti: "होती",
  hote: "होते",
  hua: "हुआ",
  hui: "हुई",
  gaya: "गया",
  gayi: "गई",
  gaye: "गए",
  aata: "आता",
  aati: "आती",
  jaata: "जाता",
  jaati: "जाती",
  dekh: "देख",
  dekho: "देखो",
  dekha: "देखा",
  samajh: "समझ",
  samjhe: "समझे",
  mat: "मत",
  apna: "अपना",
  apne: "अपने",
  apni: "अपनी",
  mera: "मेरा",
  mere: "मेरे",
  meri: "मेरी",
  tera: "तेरा",
  tere: "तेरे",
  teri: "तेरी",
  uska: "उसका",
  uske: "उसके",
  uski: "उसकी",
  asli: "असली",
  zyada: "ज़्यादा",
  kam: "कम",
  bada: "बड़ा",
  badi: "बड़ी",
  chota: "छोटा",
  choti: "छोटी",
  niche: "नीचे",
  upar: "ऊपर",
  aage: "आगे",
  peeche: "पीछे",
  saath: "साथ",
  bina: "बिना",
  khud: "खुद",
  log: "लोग",
  logon: "लोगों",
  aadmi: "आदमी",
  ladka: "लड़का",
  ladki: "लड़की",
  papa: "पापा",
  mummy: "मम्मी",
  mahine: "महीने",
  saal: "साल",
  baje: "बजे",
};

function hinglishFallbackToDevanagari(text: string): string {
  return text.replace(/\b([A-Za-z]+)([.,!?;:]*)/g, (full, word: string, punct: string) => {
    const mapped = COMMON_HINGLISH_TO_DEVANAGARI[word.toLowerCase()];
    return mapped ? `${mapped}${punct}` : full;
  });
}

async function toDevanagariHinglishForSpeech(
  geminiKey: string | null,
  romanScript: string
): Promise<string> {
  const expanded = expandAcronymsForSpeech(romanScript);
  if (/[\u0900-\u097F]/.test(expanded)) return expanded;
  if (!geminiKey) return hinglishFallbackToDevanagari(expanded);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(
      geminiKey
    )}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Rewrite this Hinglish voiceover line so ONLY the Hindi words are in natural Devanagari (e.g. गाड़ी, भाई, पैसा, लेकिन, मिस्त्री, दीवार) and English words/abbreviations stay in English with spaces in acronyms (e.g. K M P L, E M I, bank balance, plaster, painter). Preserve exact meaning and add natural punctuation pauses. Return ONLY the rewritten text:\n\n${expanded}`,
              },
            ],
          },
        ],
        generationConfig: { temperature: 0.15 },
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return hinglishFallbackToDevanagari(expanded);
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const out = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return out && out.length > 2
      ? expandAcronymsForSpeech(out)
      : hinglishFallbackToDevanagari(expanded);
  } catch {
    return hinglishFallbackToDevanagari(expanded);
  }
}

async function batchToDevanagariHinglishForSpeech(
  geminiKey: string | null,
  lines: string[]
): Promise<string[]> {
  if (lines.length === 0) return [];
  const expanded = lines.map((l) => expandAcronymsForSpeech(l));
  if (expanded.every((l) => /[\u0900-\u097F]/.test(l))) return expanded;
  if (!geminiKey) return expanded.map((l) => hinglishFallbackToDevanagari(l));

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(
      geminiKey
    )}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Convert each Hinglish voiceover line in the JSON array so ONLY Hindi words are in natural Devanagari (e.g. मिस्त्री, दीवार, बहुत, अच्छा, लेकिन, वो, रंग, नहीं, लगा, सकता, चूना, भाई, पैसा) and pure English words stay in English. Keep the exact same array length and order. Return ONLY a valid JSON string array:\n${JSON.stringify(
                  expanded
                )}`,
              },
            ],
          },
        ],
        generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length === lines.length) {
        return parsed.map((item, idx) =>
          typeof item === "string" && item.trim()
            ? expandAcronymsForSpeech(item.trim())
            : hinglishFallbackToDevanagari(expanded[idx])
        );
      }
    }
  } catch {
    // Fallback to deterministic Hinglish->Devanagari map
  }
  return expanded.map((l) => hinglishFallbackToDevanagari(l));
}

interface SilenceSpan {
  start: number;
  end: number;
  mid: number;
  duration: number;
}

async function detectSilenceRegions(audioPath: string): Promise<SilenceSpan[]> {
  try {
    const { stderr } = await execFileAsync("ffmpeg", [
      "-i",
      audioPath,
      "-af",
      "silencedetect=noise=-34dB:d=0.14",
      "-f",
      "null",
      process.platform === "win32" ? "NUL" : "/dev/null",
    ]);
    const spans: SilenceSpan[] = [];
    const lines = stderr.split(/\r?\n/);
    let curStart: number | null = null;
    for (const line of lines) {
      const sMatch = /silence_start:\s*([0-9.]+)/.exec(line);
      if (sMatch) {
        curStart = parseFloat(sMatch[1]);
        continue;
      }
      const eMatch = /silence_end:\s*([0-9.]+)/.exec(line);
      if (eMatch && curStart !== null) {
        const end = parseFloat(eMatch[1]);
        const dur = Math.max(0, end - curStart);
        spans.push({
          start: Number(curStart.toFixed(3)),
          end: Number(end.toFixed(3)),
          mid: Number(((curStart + end) / 2).toFixed(3)),
          duration: Number(dur.toFixed(3)),
        });
        curStart = null;
      }
    }
    return spans;
  } catch {
    return [];
  }
}

async function synthesizeSingleGeminiSegment(input: {
  geminiKey: string;
  speechText: string;
  voiceName: string;
  outTrimmedWav: string;
  preferredModelStartIdx: number;
}): Promise<{ modelUsed: string; durationSec: number }> {
  const ttsModels = [
    "gemini-2.5-flash-preview-tts",
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-lite-tts",
    "gemini-3.1-flash-tts-preview",
  ];

  let lastError = "Gemini TTS failed";
  for (let offset = 0; offset < ttsModels.length; offset++) {
    const model = ttsModels[(input.preferredModelStartIdx + offset) % ttsModels.length];
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          input.geminiKey
        )}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: input.speechText,
                  },
                ],
              },
            ],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: input.voiceName,
                  },
                },
              },
            },
          }),
          signal: AbortSignal.timeout(25_000),
        });

        const json = (await res.json()) as {
          error?: { message?: string };
          candidates?: Array<{
            content?: {
              parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
            };
          }>;
        };

        if (!res.ok || !json.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data) {
          lastError = json.error?.message || `Gemini TTS error (${res.status})`;
          if ([429, 500, 503].includes(res.status) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 1200));
            continue;
          }
          break;
        }

        const inline = json.candidates[0].content.parts[0].inlineData!;
        const rawBuf = Buffer.from(inline.data!, "base64");
        const mime = (inline.mimeType || "").toLowerCase();
        const tempRaw = `${input.outTrimmedWav}.raw.${mime.includes("wav") ? "wav" : "pcm"}`;
        fs.writeFileSync(tempRaw, rawBuf);

        try {
          const ffInArgs = mime.includes("wav")
            ? ["-i", tempRaw]
            : ["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", tempRaw];

          // Trim dead leading & trailing silence cleanly so scene transitions snap right to speech!
          await execFileAsync("ffmpeg", [
            "-y",
            ...ffInArgs,
            "-af",
            "aresample=44100,silenceremove=start_periods=1:start_duration=0.04:start_threshold=-42dB,areverse,silenceremove=start_periods=1:start_duration=0.06:start_threshold=-42dB,areverse",
            "-ac",
            "1",
            "-ar",
            "44100",
            input.outTrimmedWav,
          ]);
        } finally {
          try {
            if (fs.existsSync(tempRaw)) fs.unlinkSync(tempRaw);
          } catch {
            // ignore
          }
        }

        const durationSec = await probeAudioDuration(input.outTrimmedWav);
        return { modelUsed: model, durationSec };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  throw new Error(lastError);
}

async function synthesizeWithGeminiSegmented(input: {
  projectId: string;
  geminiKey: string;
  romanScript: string;
  spokenText: string;
  scenes?: SceneItem[];
  voiceName: string;
  outMp3: string;
}): Promise<VoiceoverResult> {
  const validScenes = (input.scenes || []).filter((s) => s.narration?.trim());

  // Synthesize the entire story in ONE natural, continuous human storytelling take so prosody flows smoothly,
  // then snap scene boundaries to the real detected speech pauses!
  if (validScenes.length >= 2) {
    const fullWav = path.join(MEDIA_DIRS.temp, `gfull-${input.projectId}-${Date.now()}.wav`);
    try {
      const speechLines = await batchToDevanagariHinglishForSpeech(
        input.geminiKey,
        validScenes.map((s) => s.narration)
      );
      const joinedSpeech = speechLines
        .map((line, idx) => {
          const clean = line.replace(/[।.!?]+$/, "").trim();
          if (idx === speechLines.length - 1) return `${clean}।`;
          if (idx === speechLines.length - 2) return `${clean}...`;
          return `${clean},`;
        })
        .join(" ");

      const segRes = await synthesizeSingleGeminiSegment({
        geminiKey: input.geminiKey,
        speechText: joinedSpeech,
        voiceName: input.voiceName,
        outTrimmedWav: fullWav,
        preferredModelStartIdx: 0,
      });

      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        fullWav,
        "-af",
        "highpass=f=85,acompressor=threshold=-18dB:ratio=2.4:attack=10:release=120,loudnorm=I=-16:TP=-1.5:LRA=11",
        "-ar",
        "44100",
        "-codec:a",
        "libmp3lame",
        "-qscale:a",
        "2",
        input.outMp3,
      ]);

      const finalDurationSec = Math.max(1.5, await probeAudioDuration(input.outMp3));
      const allSilences = await detectSilenceRegions(input.outMp3);
      const leadingSilence = allSilences.find((s) => s.start <= 0.12);
      const trailingSilence = [...allSilences]
        .reverse()
        .find((s) => s.end >= finalDurationSec - 0.18 && s.start > finalDurationSec * 0.6);
      const interPauses = allSilences.filter(
        (s) => s.start > 0.4 && s.end < finalDurationSec - 0.4
      );

      // Compute expected cumulative scene boundaries by syllable weight, then snap to real inter-scene pauses
      const weights = validScenes.map((s) =>
        s.narration
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .reduce((acc, tok) => acc + countHinglishSyllableWeight(tok), 0)
      );
      const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
      const firstSpeech = leadingSilence ? leadingSilence.end : 0.02;
      const lastSpeech = trailingSilence ? trailingSilence.start : finalDurationSec - 0.05;
      const activeSpeechSpan = Math.max(1.0, lastSpeech - firstSpeech);

      const chosenPauses: Array<SilenceSpan | null> = [];
      let cumWeight = 0;
      let minAllowed = firstSpeech + 0.5;
      const usedMids = new Set<number>();

      for (let i = 0; i < validScenes.length - 1; i++) {
        cumWeight += weights[i];
        const estBoundary = firstSpeech + (cumWeight / totalWeight) * activeSpeechSpan;
        const maxAllowed = lastSpeech - 0.55 * (validScenes.length - 1 - i);

        // Pick closest unused detected pause within +-1.4s, slightly favoring longer inter-scene breaths
        let bestPause: SilenceSpan | null = null;
        let bestScore = Infinity;
        for (const p of interPauses) {
          if (usedMids.has(p.mid) || p.mid <= minAllowed + 0.35 || p.mid >= maxAllowed) continue;
          const dist = Math.abs(p.mid - estBoundary);
          if (dist > 1.4) continue;
          const score = dist - Math.min(0.4, p.duration * 0.5);
          if (score < bestScore) {
            bestScore = score;
            bestPause = p;
          }
        }
        if (bestPause) {
          usedMids.add(bestPause.mid);
          chosenPauses.push(bestPause);
          minAllowed = bestPause.mid;
        } else {
          const fallbackMid = Number(
            Math.min(maxAllowed, Math.max(minAllowed + 0.4, estBoundary)).toFixed(3)
          );
          chosenPauses.push({
            start: Math.max(minAllowed, fallbackMid - 0.05),
            end: Math.min(maxAllowed, fallbackMid + 0.05),
            mid: fallbackMid,
            duration: 0.1,
          });
          minAllowed = fallbackMid;
        }
      }

      const wordTimings: WordTiming[] = [];
      const sceneTimings: SceneAudioTiming[] = [];
      for (let i = 0; i < validScenes.length; i++) {
        const cutStart = i === 0 ? 0 : chosenPauses[i - 1]!.mid;
        const cutEnd = i === validScenes.length - 1 ? finalDurationSec : chosenPauses[i]!.mid;
        const speechStart = i === 0 ? firstSpeech : chosenPauses[i - 1]!.end;
        const speechEnd = i === validScenes.length - 1 ? lastSpeech : chosenPauses[i]!.start;

        const segDur = Math.max(0.6, Number((cutEnd - cutStart).toFixed(3)));
        const activeDur = Math.max(0.4, Number((speechEnd - speechStart).toFixed(3)));
        sceneTimings.push({
          sceneIndex: i,
          startSec: Number(cutStart.toFixed(3)),
          endSec: Number(cutEnd.toFixed(3)),
          audioDurationSec: segDur,
        });
        wordTimings.push(
          ...buildWeightedWordTimings(validScenes[i].narration, activeDur, speechStart, i)
        );
      }

      fs.writeFileSync(`${input.outMp3}.words.json`, JSON.stringify(wordTimings), "utf8");
      fs.writeFileSync(`${input.outMp3}.scenes.json`, JSON.stringify(sceneTimings), "utf8");

      return {
        relativePath: toRelativeDataPath(input.outMp3),
        engine: segRes.modelUsed,
        voice: input.voiceName,
        durationSec: finalDurationSec,
      };
    } finally {
      try {
        if (fs.existsSync(fullWav)) fs.unlinkSync(fullWav);
      } catch {
        // ignore
      }
    }
  }

  // Single-block fallback if no scene breakdown
  const singleWav = path.join(MEDIA_DIRS.temp, `gsingle-${input.projectId}-${Date.now()}.wav`);
  try {
    const speechText = await toDevanagariHinglishForSpeech(input.geminiKey, input.spokenText);
    const segRes = await synthesizeSingleGeminiSegment({
      geminiKey: input.geminiKey,
      speechText,
      voiceName: input.voiceName,
      outTrimmedWav: singleWav,
      preferredModelStartIdx: 0,
    });
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      singleWav,
      "-af",
      "highpass=f=85,acompressor=threshold=-18dB:ratio=2.5:attack=10:release=120,loudnorm=I=-16:TP=-1.5:LRA=11",
      "-ar",
      "44100",
      "-codec:a",
      "libmp3lame",
      "-qscale:a",
      "2",
      input.outMp3,
    ]);
    const durationSec = await probeAudioDuration(input.outMp3);
    const wordTimings = buildWeightedWordTimings(input.romanScript, durationSec);
    fs.writeFileSync(`${input.outMp3}.words.json`, JSON.stringify(wordTimings), "utf8");
    return {
      relativePath: toRelativeDataPath(input.outMp3),
      engine: segRes.modelUsed,
      voice: input.voiceName,
      durationSec,
    };
  } finally {
    try {
      if (fs.existsSync(singleWav)) fs.unlinkSync(singleWav);
    } catch {
      // ignore
    }
  }
}

async function synthesizeWithEdgeTts(input: {
  projectId: string;
  geminiKey: string | null;
  romanScript: string;
  spokenText?: string;
  scenes?: SceneItem[];
  voiceName: string;
  outMp3: string;
}): Promise<VoiceoverResult> {
  const validScenes = (input.scenes || []).filter((s) => s.narration?.trim());
  const tempFiles: string[] = [];

  try {
    if (validScenes.length >= 2) {
      const speechLines = await batchToDevanagariHinglishForSpeech(
        input.geminiKey,
        validScenes.map((s) => s.narration)
      );

      const segRawMp3s = validScenes.map((_, idx) => {
        const p = path.join(MEDIA_DIRS.temp, `eseg-${input.projectId}-${idx}-${Date.now()}.mp3`);
        tempFiles.push(p);
        return p;
      });
      const pyManifest = path.join(
        MEDIA_DIRS.temp,
        `eman-${input.projectId}-${Date.now()}.json`
      );
      const pyScript = path.join(
        MEDIA_DIRS.temp,
        `eall-${input.projectId}-${Date.now()}.py`
      );
      tempFiles.push(pyManifest, pyScript);

      fs.writeFileSync(
        pyManifest,
        JSON.stringify(
          speechLines.map((text, idx) => ({ text, out: segRawMp3s[idx] }))
        ),
        "utf8"
      );

      const pyCode = `
import asyncio, json, edge_tts

async def synth_one(item):
    comm = edge_tts.Communicate(item["text"], ${JSON.stringify(input.voiceName)}, rate="+4%", pitch="-2Hz")
    await comm.save(item["out"])

async def main():
    with open(${JSON.stringify(pyManifest)}, "r", encoding="utf-8") as f:
        items = json.load(f)
    for item in items:
        await synth_one(item)

asyncio.run(main())
`;
      fs.writeFileSync(pyScript, pyCode, "utf8");
      await execFileAsync("python", [pyScript], { timeout: 45_000 });

      const normalGapSec = 0.08;
      const twistGapSec = 0.16;
      const normalGapWav = path.join(
        MEDIA_DIRS.temp,
        `egap-${input.projectId}-${Date.now()}.wav`
      );
      const twistGapWav = path.join(
        MEDIA_DIRS.temp,
        `etgap-${input.projectId}-${Date.now()}.wav`
      );
      tempFiles.push(normalGapWav, twistGapWav);

      await execFileAsync("ffmpeg", [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `anullsrc=r=44100:cl=mono:d=${normalGapSec}`,
        normalGapWav,
      ]);
      await execFileAsync("ffmpeg", [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `anullsrc=r=44100:cl=mono:d=${twistGapSec}`,
        twistGapWav,
      ]);

      const wordTimings: WordTiming[] = [];
      const sceneTimings: SceneAudioTiming[] = [];
      const concatInputs: string[] = [];
      let cursorSec = 0;

      for (let i = 0; i < validScenes.length; i++) {
        const rawMp3 = segRawMp3s[i];
        if (!fs.existsSync(rawMp3) || fs.statSync(rawMp3).size < 200) {
          throw new Error(`Edge TTS produced empty audio for scene ${i + 1}`);
        }
        const trimmedWav = path.join(
          MEDIA_DIRS.temp,
          `etrim-${input.projectId}-${i}-${Date.now()}.wav`
        );
        tempFiles.push(trimmedWav);

        await execFileAsync("ffmpeg", [
          "-y",
          "-i",
          rawMp3,
          "-af",
          "aresample=44100,silenceremove=start_periods=1:start_duration=0.04:start_threshold=-42dB,areverse,silenceremove=start_periods=1:start_duration=0.06:start_threshold=-42dB,areverse",
          "-ac",
          "1",
          "-ar",
          "44100",
          trimmedWav,
        ]);

        const segStart = Number(cursorSec.toFixed(3));
        const segDur = Math.max(0.7, await probeAudioDuration(trimmedWav));
        const segWords = buildWeightedWordTimings(validScenes[i].narration, segDur, segStart, i);
        wordTimings.push(...segWords);

        const hasNext = i < validScenes.length - 1;
        const isBeforeTwist = i === validScenes.length - 2;
        const gapSec = hasNext ? (isBeforeTwist ? twistGapSec : normalGapSec) : 0;
        const totalSlotDur = segDur + gapSec;

        sceneTimings.push({
          sceneIndex: i,
          startSec: segStart,
          endSec: Number((segStart + totalSlotDur).toFixed(3)),
          audioDurationSec: Number(totalSlotDur.toFixed(3)),
        });

        concatInputs.push(trimmedWav);
        if (hasNext) concatInputs.push(isBeforeTwist ? twistGapWav : normalGapWav);
        cursorSec += totalSlotDur;
      }

      const ffArgs = ["-y"];
      const filterRefs: string[] = [];
      concatInputs.forEach((f, idx) => {
        ffArgs.push("-i", f);
        filterRefs.push(`[${idx}:a]`);
      });

      ffArgs.push(
        "-filter_complex",
        `${filterRefs.join("")}concat=n=${concatInputs.length}:v=0:a=1,highpass=f=85,acompressor=threshold=-18dB:ratio=2.5:attack=10:release=120,loudnorm=I=-16:TP=-1.5:LRA=11[out]`,
        "-map",
        "[out]",
        "-ar",
        "44100",
        "-codec:a",
        "libmp3lame",
        "-qscale:a",
        "2",
        input.outMp3
      );
      await execFileAsync("ffmpeg", ffArgs);

      const finalDurationSec = await probeAudioDuration(input.outMp3);
      fs.writeFileSync(`${input.outMp3}.words.json`, JSON.stringify(wordTimings), "utf8");
      fs.writeFileSync(`${input.outMp3}.scenes.json`, JSON.stringify(sceneTimings), "utf8");

      return {
        relativePath: toRelativeDataPath(input.outMp3),
        engine: "edge_tts",
        voice: input.voiceName,
        durationSec: finalDurationSec,
      };
    }

    // Single-block Edge TTS
    const spokenForEdge =
      input.spokenText?.trim() || (await toDevanagariHinglishForSpeech(input.geminiKey, input.romanScript));
    const wordsJsonPath = `${input.outMp3}.words.json`;
    const tempEdgeTxt = path.join(MEDIA_DIRS.temp, `edge-${input.projectId}-${Date.now()}.txt`);
    const tempEdgePy = path.join(MEDIA_DIRS.temp, `edge-${input.projectId}-${Date.now()}.py`);
    tempFiles.push(tempEdgeTxt, tempEdgePy);

    fs.writeFileSync(tempEdgeTxt, spokenForEdge, "utf8");
    const pyCode = `
import asyncio, edge_tts

async def main():
    with open(${JSON.stringify(tempEdgeTxt)}, "r", encoding="utf-8") as f:
        text = f.read()
    comm = edge_tts.Communicate(text, ${JSON.stringify(input.voiceName)}, rate="+4%", pitch="-2Hz")
    await comm.save(${JSON.stringify(input.outMp3)})

asyncio.run(main())
`;
    fs.writeFileSync(tempEdgePy, pyCode, "utf8");
    await execFileAsync("python", [tempEdgePy], { timeout: 30_000 });
    if (!fs.existsSync(input.outMp3) || fs.statSync(input.outMp3).size < 200) {
      throw new Error("Edge TTS failed to produce audio.");
    }
    const durationSec = await probeAudioDuration(input.outMp3);
    fs.writeFileSync(
      wordsJsonPath,
      JSON.stringify(buildWeightedWordTimings(input.romanScript, durationSec)),
      "utf8"
    );
    return {
      relativePath: toRelativeDataPath(input.outMp3),
      engine: "edge_tts",
      voice: input.voiceName,
      durationSec,
    };
  } finally {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore cleanup
      }
    }
  }
}

/**
 * Strips script stage directions, scene headers, and markdown so TTS only speaks pure narration.
 */
export function sanitizeScriptForVoiceover(rawText: string, scenes?: SceneItem[]): string {
  const sceneLines = (scenes || [])
    .map((s) => (s.narration || "").trim())
    .filter(Boolean);
  if (sceneLines.length >= 2) {
    return sceneLines.join(" ");
  }

  return rawText
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/^\s*(?:scene\s*\d+|narrator|voiceover|vo|hook|visual|on[- ]?screen(?:\s*text)?|cta|caption)\s*[:\-–]\s*/gim, "")
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function generateVoiceover(input: {
  projectId: string;
  text: string;
  spokenText?: string;
  scenes?: SceneItem[];
  engine?: "auto" | "edge_tts" | "gemini" | "elevenlabs" | "openai" | "local_sapi";
  voice?: string;
}): Promise<VoiceoverResult> {
  ensureDataDirs();
  const cleanText = sanitizeScriptForVoiceover(input.text, input.scenes);
  if (!cleanText) {
    throw new Error("Voiceover script text cannot be empty.");
  }

  const preferred =
    input.engine && input.engine !== "auto"
      ? input.engine
      : (getSetting("preferred_tts_provider", "auto") as string);

  const geminiKey = getVaultSecret("gemini_api_key", "GEMINI_API_KEY");
  const elevenKey = getVaultSecret("elevenlabs_api_key", "ELEVENLABS_API_KEY");
  const openaiKey = getVaultSecret("openai_api_key", "OPENAI_API_KEY");

  const outMp3 = path.join(MEDIA_DIRS.voiceovers, `vo-${input.projectId}-${Date.now()}.mp3`);

  // 1. Gemini Native Studio Storyteller (Charon - natural human Indian Hindi cadence!)
  if ((preferred === "gemini" || (preferred === "auto" && geminiKey)) && geminiKey) {
    try {
      return await synthesizeWithGeminiSegmented({
        projectId: input.projectId,
        geminiKey,
        romanScript: cleanText,
        spokenText: input.spokenText
          ? sanitizeScriptForVoiceover(input.spokenText)
          : cleanText,
        scenes: input.scenes,
        voiceName: input.voice || "Charon",
        outMp3,
      });
    } catch (err) {
      if (preferred === "gemini") throw err;
    }
  }

  // 2. Native Indian Hindi Neural Fallback (Edge TTS hi-IN-MadhurNeural, per-scene synced)
  if (preferred === "edge_tts" || preferred === "auto") {
    try {
      return await synthesizeWithEdgeTts({
        projectId: input.projectId,
        geminiKey,
        romanScript: cleanText,
        spokenText: input.spokenText?.trim(),
        scenes: input.scenes,
        voiceName: input.voice || "hi-IN-MadhurNeural",
        outMp3,
      });
    } catch (err) {
      if (preferred === "edge_tts") throw err;
    }
  }

  // 2. ElevenLabs
  if ((preferred === "elevenlabs" || (preferred === "auto" && elevenKey)) && elevenKey) {
    try {
      const voiceId = input.voice || "21m00Tcm4TlvDq8ikWAM";
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: "POST",
          headers: {
            "xi-api-key": elevenKey,
            "Content-Type": "application/json",
            Accept: "audio/mpeg",
          },
          body: JSON.stringify({
            text: expandAcronymsForSpeech(cleanText),
            model_id: "eleven_multilingual_v2",
            voice_settings: { stability: 0.45, similarity_boost: 0.78 },
          }),
        }
      );
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`ElevenLabs TTS failed (${res.status}): ${errText.slice(0, 200)}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(outMp3, buf);
      const durationSec = await probeAudioDuration(outMp3);
      fs.writeFileSync(
        `${outMp3}.words.json`,
        JSON.stringify(buildWeightedWordTimings(cleanText, durationSec)),
        "utf8"
      );
      return {
        relativePath: toRelativeDataPath(outMp3),
        engine: "elevenlabs",
        voice: voiceId,
        durationSec,
      };
    } catch (err) {
      if (preferred === "elevenlabs") throw err;
    }
  }

  // 3. OpenAI TTS
  if ((preferred === "openai" || (preferred === "auto" && openaiKey)) && openaiKey) {
    try {
      const voice = input.voice || "alloy";
      const res = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openaiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          voice,
          input: expandAcronymsForSpeech(cleanText),
          response_format: "mp3",
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`OpenAI TTS failed (${res.status}): ${errText.slice(0, 200)}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(outMp3, buf);
      const durationSec = await probeAudioDuration(outMp3);
      fs.writeFileSync(
        `${outMp3}.words.json`,
        JSON.stringify(buildWeightedWordTimings(cleanText, durationSec)),
        "utf8"
      );
      return {
        relativePath: toRelativeDataPath(outMp3),
        engine: "openai_tts",
        voice,
        durationSec,
      };
    } catch (err) {
      if (preferred === "openai") throw err;
    }
  }

  // 5. Offline Windows SAPI fallback
  const ts = Date.now();
  const tempTxt = path.join(MEDIA_DIRS.temp, `vo-${input.projectId}-${ts}.txt`);
  const tempWav = path.join(MEDIA_DIRS.temp, `vo-${input.projectId}-${ts}.wav`);
  fs.writeFileSync(tempTxt, expandAcronymsForSpeech(cleanText), "utf8");

  const psScript = `
$voice = New-Object -ComObject SAPI.SpVoice
$voice.Rate = 1
$stream = New-Object -ComObject SAPI.SpFileStream
$stream.Open('${tempWav.replace(/'/g, "''")}', 3, $false)
$voice.AudioOutputStream = $stream
$text = Get-Content -Raw -Encoding UTF8 '${tempTxt.replace(/'/g, "''")}'
$voice.Speak($text) | Out-Null
$stream.Close()
`;

  await execFileAsync("powershell", ["-NoProfile", "-Command", psScript]);
  if (!fs.existsSync(tempWav) || fs.statSync(tempWav).size === 0) {
    throw new Error(
      "Local TTS could not synthesize audio. Configure Gemini, ElevenLabs, or OpenAI TTS in Settings."
    );
  }
  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    tempWav,
    "-codec:a",
    "libmp3lame",
    "-qscale:a",
    "2",
    outMp3,
  ]);

  try {
    fs.unlinkSync(tempTxt);
    fs.unlinkSync(tempWav);
  } catch {
    // Ignore temp cleanup errors
  }

  const durationSec = await probeAudioDuration(outMp3);
  fs.writeFileSync(
    `${outMp3}.words.json`,
    JSON.stringify(buildWeightedWordTimings(cleanText, durationSec)),
    "utf8"
  );
  return {
    relativePath: toRelativeDataPath(outMp3),
    engine: "windows_sapi_local",
    voice: "System Default",
    durationSec,
  };
}
