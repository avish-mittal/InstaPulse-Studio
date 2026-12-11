import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { MEDIA_DIRS, ensureDataDirs } from "./storage";

const execFileAsync = promisify(execFile);

/**
 * Fetches a real, studio-quality royalty-free background music track via Openverse Audio (Freesound CC)
 * and caches it locally under data/audio/ so Reels have genuine musical beats instead of flat oscillators.
 */
export async function fetchCuratedBackgroundMusic(moodQuery = "energetic hip hop beat"): Promise<string | null> {
  ensureDataDirs();
  const cachedDir = MEDIA_DIRS.audio;
  const slug =
    moodQuery
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 28) || "beat";

  const queries = Array.from(
    new Set([moodQuery, "upbeat hip hop beat", "energetic electronic beat", "lofi chill beat", "cinematic tension beat"])
  );

  for (const q of queries) {
    try {
      const url = `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(q)}&page_size=8`;
      const res = await fetch(url, {
        headers: { "User-Agent": "InstaPulseStudio/1.0" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        results?: Array<{ id?: string; url?: string; duration?: number }>;
      };
      const eligible = (json.results || []).filter(
        (t) => Boolean(t.url) && (t.duration || 0) >= 15_000
      );
      // Shuffle slightly so repeated runs don't keep grabbing the identical top track
      for (const track of eligible.sort(() => Math.random() - 0.5)) {
        const trackFile = `ov-music-${slug}-${track.id || Date.now()}.mp3`;
        const outPath = path.join(cachedDir, trackFile);
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 40_000) {
          return outPath;
        }
        try {
          const dl = await fetch(track.url!, {
            headers: { "User-Agent": "InstaPulseStudio/1.0" },
            signal: AbortSignal.timeout(15_000),
          });
          if (!dl.ok) continue;
          const buf = Buffer.from(await dl.arrayBuffer());
          if (buf.length < 40_000) continue;
          fs.writeFileSync(outPath, buf);
          return outPath;
        } catch {
          // try next track
        }
      }
    } catch {
      // try next query
    }
  }

  const existingCached = fs
    .readdirSync(cachedDir)
    .filter((f) => f.startsWith("ov-music-") && f.endsWith(".mp3"));
  if (existingCached.length > 0) {
    const pick = existingCached[Math.floor(Math.random() * existingCached.length)];
    return path.join(cachedDir, pick);
  }
  return null;
}

/**
 * Fallback warm lo-fi acoustic chord bed if offline and no cached music exists.
 */
export async function generateBeatSyncedTrack(
  durationSec: number,
  outPath: string
): Promise<string> {
  ensureDataDirs();
  const dur = Math.max(3, Number(durationSec.toFixed(2)));
  // Warm Am -> F -> C -> G mellow progression (4s cycle) with soft Rhodes/guitar harmonics
  const prog =
    "lt(mod(t,8),2)*(0.18*sin(2*PI*220*t)+0.13*sin(2*PI*261.63*t)+0.11*sin(2*PI*329.63*t))+" +
    "between(mod(t,8),2,4)*(0.18*sin(2*PI*174.61*t)+0.13*sin(2*PI*220*t)+0.11*sin(2*PI*261.63*t))+" +
    "between(mod(t,8),4,6)*(0.18*sin(2*PI*130.81*t)+0.13*sin(2*PI*164.81*t)+0.11*sin(2*PI*196*t))+" +
    "gte(mod(t,8),6)*(0.18*sin(2*PI*196*t)+0.13*sin(2*PI*246.94*t)+0.11*sin(2*PI*293.66*t))";
  const strum = "(0.55+0.45*exp(-2.8*mod(t,1.0)))";
  const warmSub = "0.22*sin(2*PI*110*t)*exp(-1.8*mod(t,1.0))";

  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `aevalsrc='(${prog})*${strum}+${warmSub}':s=44100:d=${dur}`,
    "-af",
    `lowpass=f=1400,afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(
      0.5,
      dur - 0.9
    )}:d=0.9`,
    "-c:a",
    "libmp3lame",
    "-qscale:a",
    "2",
    outPath,
  ]);

  return outPath;
}

export async function generateWhooshSfx(outPath: string): Promise<string> {
  ensureDataDirs();
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anoisesrc=color=pink:amplitude=0.55:d=0.34",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=85:duration=0.20",
    "-filter_complex",
    "[0:a]bandpass=f=1250:w=900,afade=t=in:st=0:d=0.12,afade=t=out:st=0.14:d=0.20[n];[1:a]afade=t=out:st=0.04:d=0.16,volume=0.55[b];[n][b]amix=inputs=2:duration=longest",
    "-c:a",
    "libmp3lame",
    "-qscale:a",
    "3",
    outPath,
  ]);
  return outPath;
}

export async function generatePaperTearSfx(outPath: string): Promise<string> {
  ensureDataDirs();
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anoisesrc=color=white:amplitude=0.45:d=0.38",
    "-filter_complex",
    "[0:a]bandpass=f=2400:w=1600,afade=t=in:st=0:d=0.05,afade=t=out:st=0.14:d=0.24,volume=0.85",
    "-c:a",
    "libmp3lame",
    "-qscale:a",
    "3",
    outPath,
  ]);
  return outPath;
}

export async function generatePopSfx(outPath: string): Promise<string> {
  ensureDataDirs();
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc='0.7*sin(2*PI*(340+460*exp(-42*t))*t)*exp(-26*t)':s=44100:d=0.14",
    "-c:a",
    "libmp3lame",
    "-qscale:a",
    "3",
    outPath,
  ]);
  return outPath;
}

export async function buildCombinedMusicAndSfxBed(input: {
  projectId: string;
  totalDurationSec: number;
  cutTimestampsSec: number[];
  tornTimestampsSec?: number[];
  popTimestampsSec?: number[];
  customMusicPath?: string | null;
  moodQuery?: string;
  musicVolume: number;
}): Promise<string | null> {
  ensureDataDirs();
  const tempFiles: string[] = [];
  const outBed = path.join(MEDIA_DIRS.temp, `bed-${input.projectId}-${Date.now()}.mp3`);

  try {
    let musicInput = input.customMusicPath || null;
    if (!musicInput || !fs.existsSync(musicInput)) {
      musicInput = await fetchCuratedBackgroundMusic(input.moodQuery || "energetic hip hop beat");
    }
    if (!musicInput || !fs.existsSync(musicInput)) {
      const genBeat = path.join(MEDIA_DIRS.temp, `beat-${input.projectId}-${Date.now()}.mp3`);
      tempFiles.push(genBeat);
      await generateBeatSyncedTrack(input.totalDurationSec, genBeat);
      musicInput = genBeat;
    }

    const tornTimes = (input.tornTimestampsSec || []).filter(
      (t) => t > 0.2 && t < input.totalDurationSec - 0.2
    );
    const popTimes = (input.popTimestampsSec || []).filter(
      (t) => t > 0.2 && t < input.totalDurationSec - 0.2
    );
    const validCuts = input.cutTimestampsSec.filter(
      (t) =>
        t > 0.3 &&
        t < input.totalDurationSec - 0.3 &&
        !tornTimes.some((tt) => Math.abs(tt - t) < 0.25)
    );

    if (validCuts.length === 0 && tornTimes.length === 0 && popTimes.length === 0) {
      await execFileAsync("ffmpeg", [
        "-y",
        "-stream_loop",
        "-1",
        "-i",
        musicInput,
        "-t",
        String(input.totalDurationSec),
        "-af",
        `aresample=44100,volume=${input.musicVolume}`,
        "-c:a",
        "libmp3lame",
        outBed,
      ]);
      return outBed;
    }

    const args: string[] = ["-y", "-stream_loop", "-1", "-i", musicInput];
    const filters: string[] = [`[0:a]aresample=44100,volume=${input.musicVolume}[bg]`];
    const mixLabels = ["[bg]"];
    let inputIdx = 1;

    if (validCuts.length > 0) {
      const whooshPath = path.join(MEDIA_DIRS.temp, `whoosh-${input.projectId}-${Date.now()}.mp3`);
      tempFiles.push(whooshPath);
      await generateWhooshSfx(whooshPath);
      validCuts.slice(0, 6).forEach((cutSec) => {
        args.push("-i", whooshPath);
        const delayMs = Math.round(cutSec * 1000);
        const lbl = `[s${inputIdx}]`;
        filters.push(`[${inputIdx}:a]aresample=44100,adelay=${delayMs}|${delayMs},volume=0.34${lbl}`);
        mixLabels.push(lbl);
        inputIdx++;
      });
    }

    if (tornTimes.length > 0) {
      const tearPath = path.join(MEDIA_DIRS.temp, `tear-${input.projectId}-${Date.now()}.mp3`);
      tempFiles.push(tearPath);
      await generatePaperTearSfx(tearPath);
      tornTimes.slice(0, 4).forEach((tearSec) => {
        args.push("-i", tearPath);
        const delayMs = Math.round(tearSec * 1000);
        const lbl = `[s${inputIdx}]`;
        filters.push(`[${inputIdx}:a]aresample=44100,adelay=${delayMs}|${delayMs},volume=0.55${lbl}`);
        mixLabels.push(lbl);
        inputIdx++;
      });
    }

    if (popTimes.length > 0) {
      const popPath = path.join(MEDIA_DIRS.temp, `pop-${input.projectId}-${Date.now()}.mp3`);
      tempFiles.push(popPath);
      await generatePopSfx(popPath);
      popTimes.slice(0, 6).forEach((popSec) => {
        args.push("-i", popPath);
        const delayMs = Math.round(popSec * 1000);
        const lbl = `[s${inputIdx}]`;
        filters.push(`[${inputIdx}:a]aresample=44100,adelay=${delayMs}|${delayMs},volume=0.36${lbl}`);
        mixLabels.push(lbl);
        inputIdx++;
      });
    }

    filters.push(
      `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=first:normalize=0[out]`
    );

    await execFileAsync("ffmpeg", [
      ...args,
      "-t",
      String(input.totalDurationSec),
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[out]",
      "-c:a",
      "libmp3lame",
      outBed,
    ]);

    return outBed;
  } finally {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
  }
}
