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
 * Fallback musical 120 BPM beat synthesizer if offline and no cached music exists.
 */
export async function generateBeatSyncedTrack(
  durationSec: number,
  outPath: string
): Promise<string> {
  ensureDataDirs();
  const dur = Math.max(3, Number(durationSec.toFixed(2)));
  const kick = "0.52*sin(2*PI*(48+75*exp(-28*mod(t,0.5)))*mod(t,0.5))*exp(-11*mod(t,0.5))*lt(mod(t,1.0),0.45)";
  const sub = "0.22*sin(2*PI*55*t)*exp(-2.2*mod(t,0.5))";
  const pad =
    "0.13*sin(2*PI*110*t)+0.10*sin(2*PI*130.81*t)+0.09*sin(2*PI*164.81*t)";
  const beatExpr = `${kick}+${sub}+${pad}`;
  const snareMask = "between(mod(t,1.0),0.5,0.62)*exp(-22*(mod(t,1.0)-0.5))";
  const hatMask = "0.22*exp(-38*mod(t,0.25))";

  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `aevalsrc='${beatExpr}':s=44100:d=${dur}`,
    "-f",
    "lavfi",
    "-i",
    `anoisesrc=color=white:amplitude=0.55:d=${dur}`,
    "-filter_complex",
    `[0:a]lowpass=f=1200[music];[1:a]highpass=f=2200,lowpass=f=9000,volume='${snareMask}+${hatMask}':eval=frame[drums];[music][drums]amix=inputs=2:duration=first:normalize=0,afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(
      0.5,
      dur - 0.8
    )}:d=0.8[out]`,
    "-map",
    "[out]",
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

export async function buildCombinedMusicAndSfxBed(input: {
  projectId: string;
  totalDurationSec: number;
  cutTimestampsSec: number[];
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

    const validCuts = input.cutTimestampsSec.filter(
      (t) => t > 0.3 && t < input.totalDurationSec - 0.3
    );
    if (validCuts.length === 0) {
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

    const whooshPath = path.join(MEDIA_DIRS.temp, `whoosh-${input.projectId}-${Date.now()}.mp3`);
    tempFiles.push(whooshPath);
    await generateWhooshSfx(whooshPath);

    const args: string[] = ["-y", "-stream_loop", "-1", "-i", musicInput];
    const filters: string[] = [`[0:a]aresample=44100,volume=${input.musicVolume}[bg]`];
    const mixLabels = ["[bg]"];

    validCuts.slice(0, 10).forEach((cutSec, idx) => {
      args.push("-i", whooshPath);
      const delayMs = Math.round(cutSec * 1000);
      const lbl = `[w${idx}]`;
      filters.push(`[${idx + 1}:a]aresample=44100,adelay=${delayMs}|${delayMs},volume=0.38${lbl}`);
      mixLabels.push(lbl);
    });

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
