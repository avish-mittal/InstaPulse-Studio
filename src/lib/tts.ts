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

function buildWeightedWordTimings(
  romanScript: string,
  totalDurationSec: number,
  offsetSec = 0
): WordTiming[] {
  const tokens = romanScript.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || totalDurationSec <= 0) return [];

  const weights = tokens.map((tok) => {
    const base = Math.max(2, tok.replace(/[^a-zA-Z0-9]/g, "").length);
    const pause = /[.!?]$/.test(tok) ? 3.5 : /[,;:]$/.test(tok) ? 1.8 : 0;
    return base + pause;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const usableDur = Math.max(0.4, totalDurationSec - 0.06);

  let cursor = offsetSec + 0.03;
  return tokens.map((word, idx) => {
    const dur = (weights[idx] / totalWeight) * usableDur;
    const startSec = Number(cursor.toFixed(3));
    cursor += dur;
    const endSec = Number(cursor.toFixed(3));
    return { startSec, endSec, word };
  });
}

async function toDevanagariHinglishForSpeech(
  geminiKey: string | null,
  romanScript: string
): Promise<string> {
  const expanded = expandAcronymsForSpeech(romanScript);
  if (/[\u0900-\u097F]/.test(expanded)) return expanded;
  if (!geminiKey) return expanded;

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
                text: `Rewrite this Hinglish voiceover line so ONLY the Hindi words are in natural Devanagari (e.g. गाड़ी, भाई, पैसा, लेकिन) and English words/abbreviations stay in English with spaces in acronyms (e.g. K M P L, E M I, bank balance, car). Preserve exact meaning and add natural punctuation pauses. Return ONLY the rewritten text:\n\n${expanded}`,
              },
            ],
          },
        ],
        generationConfig: { temperature: 0.15 },
      }),
    });
    if (!res.ok) return expanded;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const out = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return out && out.length > 2 ? expandAcronymsForSpeech(out) : expanded;
  } catch {
    return expanded;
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
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-lite-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-flash-preview-tts",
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
            contents: [{ parts: [{ text: input.speechText }] }],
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

  // If scenes are provided, synthesize each scene individually so audio & visuals are 100% locked!
  if (validScenes.length >= 2) {
    const tempWavs: string[] = [];
    const wordTimings: WordTiming[] = [];
    const sceneTimings: SceneAudioTiming[] = [];
    let cursorSec = 0;
    let modelUsed = "gemini-3.8-flash-tts";

    try {
      // Translate all scene narrations to Devanagari+English speech text in 1 fast call
      const speechLines: string[] = [];
      for (const sc of validScenes) {
        speechLines.push(await toDevanagariHinglishForSpeech(input.geminiKey, sc.narration));
      }

      const breathGapSec = 0.08;
      const gapWav = path.join(MEDIA_DIRS.temp, `gap-${input.projectId}-${Date.now()}.wav`);
      tempWavs.push(gapWav);
      await execFileAsync("ffmpeg", [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `anullsrc=r=44100:cl=mono:d=${breathGapSec}`,
        gapWav,
      ]);

      const concatInputs: string[] = [];
      for (let i = 0; i < validScenes.length; i++) {
        const segWav = path.join(
          MEDIA_DIRS.temp,
          `gseg-${input.projectId}-${i}-${Date.now()}.wav`
        );
        tempWavs.push(segWav);

        const segRes = await synthesizeSingleGeminiSegment({
          geminiKey: input.geminiKey,
          speechText: speechLines[i],
          voiceName: input.voiceName,
          outTrimmedWav: segWav,
          preferredModelStartIdx: i % 2,
        });
        modelUsed = segRes.modelUsed;

        const segStart = Number(cursorSec.toFixed(3));
        const segDur = Math.max(0.8, segRes.durationSec);
        const segWords = buildWeightedWordTimings(validScenes[i].narration, segDur, segStart);
        wordTimings.push(...segWords);

        const hasNext = i < validScenes.length - 1;
        const totalSlotDur = segDur + (hasNext ? breathGapSec : 0);
        sceneTimings.push({
          sceneIndex: i,
          startSec: segStart,
          endSec: Number((segStart + totalSlotDur).toFixed(3)),
          audioDurationSec: Number(totalSlotDur.toFixed(3)),
        });

        concatInputs.push(segWav);
        if (hasNext) concatInputs.push(gapWav);
        cursorSec += totalSlotDur;

        if (hasNext) {
          await new Promise((r) => setTimeout(r, 250));
        }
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
        engine: modelUsed,
        voice: input.voiceName,
        durationSec: finalDurationSec,
      };
    } finally {
      for (const f of tempWavs) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          // ignore
        }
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

export async function generateVoiceover(input: {
  projectId: string;
  text: string;
  spokenText?: string;
  scenes?: SceneItem[];
  engine?: "auto" | "gemini" | "elevenlabs" | "openai" | "local_sapi";
  voice?: string;
}): Promise<VoiceoverResult> {
  ensureDataDirs();
  const cleanText = input.text.trim();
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

  // 1. Gemini Native Studio TTS (Per-Scene Exact Audio Sync!)
  if ((preferred === "gemini" || (preferred === "auto" && geminiKey)) && geminiKey) {
    try {
      return await synthesizeWithGeminiSegmented({
        projectId: input.projectId,
        geminiKey,
        romanScript: cleanText,
        spokenText: input.spokenText?.trim() || cleanText,
        scenes: input.scenes,
        voiceName: input.voice || "Puck",
        outMp3,
      });
    } catch (err) {
      if (preferred === "gemini") throw err;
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

  // 4. Edge TTS fallback
  const spokenForEdge =
    input.spokenText?.trim() || (await toDevanagariHinglishForSpeech(geminiKey, cleanText));
  const hasDevanagari = /[\u0900-\u097F]/.test(spokenForEdge);
  const edgeVoice =
    input.voice || (hasDevanagari ? "hi-IN-MadhurNeural" : "en-IN-NeerjaExpressiveNeural");
  const wordsJsonPath = `${outMp3}.words.json`;
  const tempEdgeTxt = path.join(MEDIA_DIRS.temp, `edge-${input.projectId}-${Date.now()}.txt`);
  const tempEdgePy = path.join(MEDIA_DIRS.temp, `edge-${input.projectId}-${Date.now()}.py`);
  try {
    fs.writeFileSync(tempEdgeTxt, spokenForEdge, "utf8");
    const pyCode = `
import asyncio, json, edge_tts

async def main():
    with open(${JSON.stringify(tempEdgeTxt)}, "r", encoding="utf-8") as f:
        text = f.read()
    comm = edge_tts.Communicate(text, ${JSON.stringify(edgeVoice)}, rate="+6%", boundary="WordBoundary")
    words = []
    with open(${JSON.stringify(outMp3)}, "wb") as audio_file:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                audio_file.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                start = round(chunk["offset"] / 1e7, 3)
                dur = round(chunk["duration"] / 1e7, 3)
                words.append({"startSec": start, "endSec": round(start + dur, 3), "word": chunk["text"]})
    with open(${JSON.stringify(wordsJsonPath)}, "w", encoding="utf-8") as wf:
        json.dump(words, wf)

asyncio.run(main())
`;
    fs.writeFileSync(tempEdgePy, pyCode, "utf8");
    await execFileAsync("python", [tempEdgePy]);
    if (fs.existsSync(outMp3) && fs.statSync(outMp3).size > 0) {
      const durationSec = await probeAudioDuration(outMp3);
      if (hasDevanagari) {
        fs.writeFileSync(
          wordsJsonPath,
          JSON.stringify(buildWeightedWordTimings(cleanText, durationSec)),
          "utf8"
        );
      }
      return {
        relativePath: toRelativeDataPath(outMp3),
        engine: "edge_tts",
        voice: edgeVoice,
        durationSec,
      };
    }
  } catch {
    // Fall through to Windows SAPI
  } finally {
    try {
      if (fs.existsSync(tempEdgeTxt)) fs.unlinkSync(tempEdgeTxt);
      if (fs.existsSync(tempEdgePy)) fs.unlinkSync(tempEdgePy);
    } catch {
      // ignore cleanup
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
