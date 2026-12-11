import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  fetchPexelsVerticalVideo,
  fetchPixabayStockVideo,
  generateCreamBreakCard,
  generateSceneGfxOverlay,
  generateUniqueSceneBackdrop,
} from "./ai-visuals";
import { getDb, getSetting, logAudit } from "./db";
import { renderPaperCartoonVideo } from "./paper-cartoon-renderer";
import { buildCombinedMusicAndSfxBed } from "./sound-fx";
import { MEDIA_DIRS, ensureDataDirs, resolveSafeMediaPath, toRelativeDataPath } from "./storage";
import { generateAssSubtitles } from "./subtitles";
import { probeAudioDuration, type SceneAudioTiming } from "./tts";
import type { EditorConfig, SceneItem, VisualStyle, WordTiming } from "./types";

const execFileAsync = promisify(execFile);

export const DEFAULT_EDITOR_CONFIG: EditorConfig = {
  aspectRatio: "9:16",
  resolution: "1080x1920",
  fps: 30,
  visualStyle: "paper_cartoon_2d",
  colorFilter: "vibrant",
  vignette: true,
  kenBurns: true,
  voiceoverVolume: 1.15,
  musicVolume: 0.24,
  defaultTransition: "fade",
  transitionDurationSec: 0.24,
  subtitles: {
    preset: "viral_bold",
    fontSize: 84,
    primaryColor: "#FFFFFF",
    highlightColor: "#FFE600",
    position: "bottom",
    wordsPerLine: 3,
    enabled: true,
  },
};

const DYNAMIC_TRANSITIONS = [
  "zoomin",
  "wipeup",
  "slideleft",
  "circleopen",
  "smoothleft",
  "radial",
];

function escapeFfmpegFilterPath(absPath: string): string {
  return absPath.replace(/\\/g, "/").replace(/^([A-Za-z]):/, "$1\\:");
}

function getColorFilterExpr(colorFilter: EditorConfig["colorFilter"], vignette: boolean): string {
  const parts: string[] = [];
  if (colorFilter === "cinematic") {
    parts.push("eq=contrast=1.1:saturation=0.96:brightness=-0.02");
  } else if (colorFilter === "vibrant") {
    parts.push("eq=contrast=1.08:saturation=1.22:brightness=0.02");
  } else if (colorFilter === "warm") {
    parts.push("colorbalance=rs=0.06:gs=0.02:bs=-0.06,eq=saturation=1.12");
  } else if (colorFilter === "cool") {
    parts.push("colorbalance=rs=-0.05:gs=0.01:bs=0.07,eq=contrast=1.06");
  }
  if (vignette) {
    parts.push("vignette=angle=PI/4.2");
  }
  return parts.join(",");
}

function getCameraMotionExpr(sceneIndex: number, totalFrames: number): string {
  const mode = sceneIndex % 4;
  if (mode === 0) {
    return `zoompan=z='min(zoom+0.0014,1.18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1080x1920:fps=30`;
  }
  if (mode === 1) {
    return `zoompan=z='if(eq(on,1),1.18,max(1.0,zoom-0.0013))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1080x1920:fps=30`;
  }
  if (mode === 2) {
    return `zoompan=z='1.12':x='min(iw-iw/zoom,(iw-iw/zoom)*(on/${totalFrames}))':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1080x1920:fps=30`;
  }
  return `zoompan=z='1.12':x='max(0,(iw-iw/zoom)*(1-on/${totalFrames}))':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1080x1920:fps=30`;
}

function snapToBeat(sec: number, minSec = 2.0): number {
  // 120 BPM = 0.5s beat grid
  return Math.max(minSec, Math.round(sec * 2) / 2);
}

export interface RenderOutput {
  renderedVideoPath: string;
  durationSec: number;
  visualAssetsUsed: string[];
  uniqueVisualCount: number;
  wordTimingsCount: number;
}

export async function renderReelProject(projectId: string): Promise<RenderOutput> {
  ensureDataDirs();
  const db = getDb();
  const project = db
    .prepare("SELECT * FROM reel_projects WHERE id = ?")
    .get(projectId) as Record<string, unknown> | undefined;

  if (!project) {
    throw new Error("Reel project not found.");
  }

  const updateRenderState = (status: string, progress: number, error: string | null = null) => {
    db.prepare(
      "UPDATE reel_projects SET render_status = ?, render_progress = ?, render_error = ?, updated_at = ? WHERE id = ?"
    ).run(status, progress, error, new Date().toISOString(), projectId);
  };

  updateRenderState("rendering", 10, null);
  const tempFiles: string[] = [];

  try {
    const scenes: SceneItem[] = project.scenes_json
      ? JSON.parse(String(project.scenes_json))
      : [];
    const uploadedClips: string[] = project.source_clips_json
      ? JSON.parse(String(project.source_clips_json))
      : [];
    const parsedConfig = project.editor_config_json
      ? JSON.parse(String(project.editor_config_json))
      : {};
    const defaultVisualStyle =
      (getSetting("default_visual_style", "paper_cartoon_2d") as VisualStyle) ||
      "paper_cartoon_2d";
    const editorConfig: EditorConfig = {
      ...DEFAULT_EDITOR_CONFIG,
      visualStyle: defaultVisualStyle,
      ...parsedConfig,
      subtitles: {
        ...DEFAULT_EDITOR_CONFIG.subtitles,
        ...(parsedConfig.subtitles || {}),
      },
    };
    const effectiveVisualStyle: VisualStyle = editorConfig.visualStyle || defaultVisualStyle;
    const isCartoonStyle = effectiveVisualStyle !== "cinematic_realistic";
    const hasUploadedMedia =
      uploadedClips.some((c) => Boolean(c && resolveSafeMediaPath(c))) ||
      scenes.some((s) => Boolean(s.clipPath && resolveSafeMediaPath(s.clipPath)));
    const usePaperCartoonEngine =
      effectiveVisualStyle === "paper_cartoon_2d" && !hasUploadedMedia;

    const effectiveScenes: SceneItem[] =
      scenes.length > 0
        ? scenes
        : [
            {
              id: "scene-1",
              durationSec: Math.max(5, Number(project.voiceover_duration_sec) || 10),
              narration: String(project.script || project.hook || project.title || "Instagram Reel"),
              onScreenText: String(project.hook || project.title || "Watch till the end"),
              visualPrompt: "Cinematic dark modern studio",
              stockKeywords: "modern studio dark neon",
              clipPath: uploadedClips[0],
              transition: "zoomin",
            },
          ];

    let voAbsPath: string | null = null;
    let wordTimings: WordTiming[] = [];
    let sceneTimingsFromAudio: SceneAudioTiming[] = [];
    let targetTotalDuration = effectiveScenes.reduce((a, s) => a + (s.durationSec || 4), 0);

    if (project.voiceover_path) {
      const resolvedVo = resolveSafeMediaPath(String(project.voiceover_path));
      if (resolvedVo && fs.existsSync(resolvedVo)) {
        voAbsPath = resolvedVo;
        const voDur = await probeAudioDuration(resolvedVo);
        if (voDur > 0) {
          targetTotalDuration = Math.max(voDur, 2.5);
        }
        const wordsPath = `${resolvedVo}.words.json`;
        if (fs.existsSync(wordsPath)) {
          try {
            wordTimings = JSON.parse(fs.readFileSync(wordsPath, "utf8")) as WordTiming[];
          } catch {
            wordTimings = [];
          }
        }
        const scenesAudioPath = `${resolvedVo}.scenes.json`;
        if (fs.existsSync(scenesAudioPath)) {
          try {
            sceneTimingsFromAudio = JSON.parse(
              fs.readFileSync(scenesAudioPath, "utf8")
            ) as SceneAudioTiming[];
          } catch {
            sceneTimingsFromAudio = [];
          }
        }
      }
    }

    const transDurEst = usePaperCartoonEngine ? 0 : effectiveScenes.length > 1 ? 0.24 : 0;
    const totalXfadeOverlap = Math.max(0, effectiveScenes.length - 1) * transDurEst;

    // Lock every visual scene duration to the EXACT per-scene spoken audio duration when available!
    const computedSceneDurations: number[] = [];
    if (sceneTimingsFromAudio.length === effectiveScenes.length) {
      for (let i = 0; i < effectiveScenes.length; i++) {
        const audioDur = sceneTimingsFromAudio[i].audioDurationSec;
        const overlapComp = i < effectiveScenes.length - 1 ? transDurEst : 0.05;
        computedSceneDurations.push(Number(Math.max(1.2, audioDur + overlapComp).toFixed(3)));
      }
    } else if (wordTimings.length > 0 && effectiveScenes.length > 1) {
      let wordCursor = 0;
      let prevEndSec = 0;
      for (let i = 0; i < effectiveScenes.length; i++) {
        const sceneWords = (effectiveScenes[i].narration || "")
          .trim()
          .split(/\s+/)
          .filter(Boolean).length;
        const endIdx = Math.min(wordTimings.length - 1, wordCursor + Math.max(1, sceneWords) - 1);
        const endTime =
          i === effectiveScenes.length - 1
            ? targetTotalDuration
            : wordTimings[endIdx]?.endSec || prevEndSec + (effectiveScenes[i].durationSec || 3);
        const segLen = Math.max(1.5, endTime - prevEndSec + (i < effectiveScenes.length - 1 ? transDurEst : 0.05));
        computedSceneDurations.push(Number(segLen.toFixed(3)));
        prevEndSec = endTime;
        wordCursor += Math.max(1, sceneWords);
      }
    } else {
      const rawSceneSum =
        effectiveScenes.reduce((acc, s) => acc + Math.max(1.5, s.durationSec || 3.5), 0) || 1;
      const durationScale = (targetTotalDuration + totalXfadeOverlap) / rawSceneSum;
      for (let i = 0; i < effectiveScenes.length; i++) {
        const scaled = (effectiveScenes[i].durationSec || 3.5) * durationScale;
        computedSceneDurations.push(Number(Math.max(1.8, scaled).toFixed(2)));
      }
    }

    updateRenderState("rendering", 25, null);

    const normalizedSegments: Array<{ path: string; duration: number; transition: string }> = [];
    const sceneWindows: Array<{ startSec: number; endSec: number; isCreamBreak: boolean }> = [];
    let cutTimestampsSec: number[] = [];
    let tornTimestampsSec: number[] = [];
    let popTimestampsSec: number[] = [];
    const usedAssetIds = new Set<string>();
    const visualAssetsUsed: string[] = [];
    const stitchedVideo = path.join(MEDIA_DIRS.temp, `stitched-${projectId}-${Date.now()}.mp4`);
    tempFiles.push(stitchedVideo);

    if (usePaperCartoonEngine) {
      const paperRes = await renderPaperCartoonVideo({
        projectId,
        scenes: effectiveScenes,
        sceneDurations: computedSceneDurations,
        wordTimings,
        subtitlesEnabled: editorConfig.subtitles.enabled,
        wordsPerLine: editorConfig.subtitles.wordsPerLine || 3,
        outVideoPath: stitchedVideo,
      });
      cutTimestampsSec = paperRes.cutTimestampsSec;
      tornTimestampsSec = paperRes.tornTransitionTimestampsSec;
      popTimestampsSec = paperRes.fxTimestampsSec;
      effectiveScenes.forEach((_, idx) => visualAssetsUsed.push(`paper_cartoon_2d:scene-${idx + 1}`));
      updateRenderState("rendering", 78, null);
    } else {
      let runningTime = 0;

      for (let i = 0; i < effectiveScenes.length; i++) {
        const scene = effectiveScenes[i];
        const segDur = computedSceneDurations[i] || 3.0;
        const transOverlap = i > 0 ? 0.24 : 0;
        const effectiveStart = Math.max(0, runningTime - transOverlap);

        if (i > 0) cutTimestampsSec.push(effectiveStart);
        sceneWindows.push({
          startSec: effectiveStart,
          endSec: effectiveStart + segDur,
          isCreamBreak: scene.sceneStyle === "cream_break",
        });
        runningTime = effectiveStart + segDur;

      const candidateClip = scene.clipPath || (uploadedClips[i] ? uploadedClips[i] : undefined);
      let safeClip = candidateClip ? resolveSafeMediaPath(candidateClip) : null;
      const segOut = path.join(MEDIA_DIRS.temp, `seg-${projectId}-${i}-${Date.now()}.mp4`);
      tempFiles.push(segOut);

      const isCreamBreak = scene.sceneStyle === "cream_break";
      let isVideo =
        !isCreamBreak &&
        safeClip &&
        fs.existsSync(safeClip) &&
        /\.(mp4|mov|webm|mkv)$/i.test(safeClip);
      let isImage =
        !isCreamBreak &&
        safeClip &&
        fs.existsSync(safeClip) &&
        /\.(png|jpe?g|webp)$/i.test(safeClip);

      if (isVideo && safeClip) {
        usedAssetIds.add(`upload:${safeClip}`);
        visualAssetsUsed.push(`upload:${path.basename(safeClip)}`);
      } else if (isImage && safeClip) {
        usedAssetIds.add(`upload:${safeClip}`);
        visualAssetsUsed.push(`upload:${path.basename(safeClip)}`);
      }

      if (!isCreamBreak && !isVideo && !isImage && !isCartoonStyle) {
        const pexelsOut = path.join(MEDIA_DIRS.temp, `pexels-${projectId}-${i}-${Date.now()}.mp4`);
        const pexelsKey = await fetchPexelsVerticalVideo(
          scene.stockKeywords || scene.visualPrompt || scene.onScreenText || "",
          pexelsOut,
          usedAssetIds
        );
        if (pexelsKey && fs.existsSync(pexelsOut)) {
          tempFiles.push(pexelsOut);
          safeClip = pexelsOut;
          isVideo = true;
          visualAssetsUsed.push(pexelsKey);
        }
      }

      if (!isCreamBreak && !isVideo && !isImage && !isCartoonStyle) {
        const pixabayOut = path.join(MEDIA_DIRS.temp, `pixabay-${projectId}-${i}-${Date.now()}.mp4`);
        const pixabayKey = await fetchPixabayStockVideo(
          scene.stockKeywords || scene.visualPrompt || scene.onScreenText || "",
          pixabayOut,
          usedAssetIds
        );
        if (pixabayKey && fs.existsSync(pixabayOut)) {
          tempFiles.push(pixabayOut);
          safeClip = pixabayOut;
          isVideo = true;
          visualAssetsUsed.push(pixabayKey);
        }
      }

      let bgPath = isImage ? safeClip : null;
      if (isCreamBreak) {
        const creamPath = path.join(MEDIA_DIRS.temp, `cream-${projectId}-${i}-${Date.now()}.png`);
        tempFiles.push(creamPath);
        await generateCreamBreakCard(scene, i, creamPath);
        bgPath = creamPath;
        visualAssetsUsed.push(`cream_break:${i}`);
      } else if (!isVideo && !bgPath) {
        const backdropPath = path.join(MEDIA_DIRS.temp, `bg-${projectId}-${i}-${Date.now()}.png`);
        tempFiles.push(backdropPath);
        const bgRes = await generateUniqueSceneBackdrop(
          scene,
          i,
          backdropPath,
          usedAssetIds,
          effectiveVisualStyle
        );
        bgPath = backdropPath;
        visualAssetsUsed.push(bgRes.assetKey);
      }

      const gfxOverlayPath = path.join(MEDIA_DIRS.temp, `gfx-${projectId}-${i}-${Date.now()}.png`);
      tempFiles.push(gfxOverlayPath);
      await generateSceneGfxOverlay(scene, i, effectiveScenes.length, gfxOverlayPath);

      const colorExpr = isCreamBreak
        ? ""
        : getColorFilterExpr(editorConfig.colorFilter, editorConfig.vignette);
      const frames = Math.max(30, Math.round(segDur * 30));

      if (isVideo && safeClip) {
        const vfBase = [
          "scale=1080:1920:force_original_aspect_ratio=increase",
          "crop=1080:1920",
          "fps=30",
          "setsar=1",
          colorExpr,
          "noise=alls=4:allf=t",
        ]
          .filter(Boolean)
          .join(",");

        await execFileAsync("ffmpeg", [
          "-y",
          "-stream_loop",
          "-1",
          "-i",
          safeClip,
          "-loop",
          "1",
          "-i",
          gfxOverlayPath,
          "-t",
          String(segDur),
          "-filter_complex",
          `[0:v]${vfBase}[bg];[1:v]format=rgba[hud];[bg][hud]overlay=x=0:y='if(lt(t,0.35),55*pow(1-t/0.35,2),0)'[out]`,
          "-map",
          "[out]",
          "-an",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-pix_fmt",
          "yuv420p",
          segOut,
        ]);
      } else if (bgPath) {
        const cameraMotion = isCreamBreak
          ? `zoompan=z='min(zoom+0.0007,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`
          : editorConfig.kenBurns
          ? getCameraMotionExpr(i, frames)
          : "scale=1080:1920,fps=30";

        const vfBase = [
          isCreamBreak
            ? "scale=1080:1920:force_original_aspect_ratio=increase"
            : "scale=1320:2346:force_original_aspect_ratio=increase",
          isCreamBreak ? "crop=1080:1920" : "crop=1320:2346",
          cameraMotion,
          "setsar=1",
          colorExpr,
          isCreamBreak || isCartoonStyle ? "" : "noise=alls=5:allf=t",
        ]
          .filter(Boolean)
          .join(",");

        await execFileAsync("ffmpeg", [
          "-y",
          "-loop",
          "1",
          "-i",
          bgPath,
          "-loop",
          "1",
          "-i",
          gfxOverlayPath,
          "-t",
          String(segDur),
          "-filter_complex",
          `[0:v]${vfBase}[bg];[1:v]format=rgba[hud];[bg][hud]overlay=x=0:y='if(lt(t,0.35),55*pow(1-t/0.35,2),0)'[out]`,
          "-map",
          "[out]",
          "-an",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-pix_fmt",
          "yuv420p",
          segOut,
        ]);
      }

      const transChoice =
        scene.transition && scene.transition !== "none"
          ? scene.transition
          : DYNAMIC_TRANSITIONS[i % DYNAMIC_TRANSITIONS.length];

      normalizedSegments.push({
        path: segOut,
        duration: segDur,
        transition: transChoice,
      });
    }

      updateRenderState("rendering", 58, null);

      // 2. Concatenate segments with beat-aligned xfade transitions
      if (normalizedSegments.length === 1) {
        fs.copyFileSync(normalizedSegments[0].path, stitchedVideo);
      } else {
        const transDur = Math.min(0.3, editorConfig.transitionDurationSec || 0.24);
        const inputs: string[] = [];
        for (const seg of normalizedSegments) {
          inputs.push("-i", seg.path);
        }

        const filters: string[] = [];
        let prevLabel = "[0:v]";
        let offset = normalizedSegments[0].duration - transDur;

        for (let i = 1; i < normalizedSegments.length; i++) {
          const trans = normalizedSegments[i].transition || "zoomin";
          const outLabel = i === normalizedSegments.length - 1 ? "[vout]" : `[v${i}]`;
          filters.push(
            `${prevLabel}[${i}:v]xfade=transition=${trans}:duration=${transDur}:offset=${Math.max(
              0.1,
              Number(offset.toFixed(2))
            )}${outLabel}`
          );
          prevLabel = outLabel;
          offset += normalizedSegments[i].duration - transDur;
        }

        await execFileAsync("ffmpeg", [
          "-y",
          ...inputs,
          "-filter_complex",
          filters.join(";"),
          "-map",
          "[vout]",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-pix_fmt",
          "yuv420p",
          stitchedVideo,
        ]);
      }

      updateRenderState("rendering", 78, null);
    }

    // 3. Burn Word-by-Word ASS Subtitles (unless paper_cartoon_2d already baked torn-paper subs) + Beat/SFX Audio Mix
    const finalDur = (await probeAudioDuration(stitchedVideo)) || targetTotalDuration;
    const assPath = path.join(MEDIA_DIRS.temp, `subs-${projectId}-${Date.now()}.ass`);
    tempFiles.push(assPath);

    let customMusicAbs: string | null = null;
    if (project.selected_audio_id) {
      const audioRow = db
        .prepare("SELECT file_path FROM audio_tracks WHERE id = ?")
        .get(String(project.selected_audio_id)) as { file_path: string | null } | undefined;
      if (audioRow?.file_path) {
        const resolvedMusic = resolveSafeMediaPath(audioRow.file_path);
        if (resolvedMusic && fs.existsSync(resolvedMusic)) {
          customMusicAbs = resolvedMusic;
        }
      }
    }

    let audioMoodQuery = usePaperCartoonEngine
      ? "emotional acoustic guitar chill lofi"
      : "energetic hip hop beat";
    try {
      if (project.audio_recommendation_json) {
        const rec = JSON.parse(String(project.audio_recommendation_json)) as {
          mood?: string;
          genre?: string;
        };
        if (rec.mood || rec.genre) {
          audioMoodQuery = [rec.mood, rec.genre].filter(Boolean).join(" ").trim();
        }
      }
    } catch {
      // ignore invalid JSON
    }

    const bedPath = await buildCombinedMusicAndSfxBed({
      projectId,
      totalDurationSec: finalDur,
      cutTimestampsSec,
      tornTimestampsSec,
      popTimestampsSec,
      customMusicPath: customMusicAbs,
      moodQuery: audioMoodQuery,
      musicVolume: usePaperCartoonEngine
        ? Math.min(0.24, editorConfig.musicVolume || 0.22)
        : Math.max(0.24, editorConfig.musicVolume || 0.30),
    });
    if (bedPath) tempFiles.push(bedPath);

    let subFilter = "";
    if (!usePaperCartoonEngine && editorConfig.subtitles.enabled) {
      generateAssSubtitles({
        scenes: effectiveScenes,
        sceneWindows,
        wordTimings,
        scriptFallback: String(project.script || ""),
        totalDurationSec: finalDur,
        style: editorConfig.subtitles,
        outPath: assPath,
      });
      subFilter = `ass='${escapeFfmpegFilterPath(assPath)}'`;
    }

    const progressBarFilter = usePaperCartoonEngine
      ? ""
      : `drawbox=x=0:y=105:w=1080:h=8:color=white@0.18:t=fill,drawbox=x=0:y=105:w='iw*(t/${Math.max(
          1,
          finalDur
        ).toFixed(2)})':h=8:color=#F43F5E@0.95:t=fill`;

    const videoChain = [progressBarFilter, subFilter].filter(Boolean).join(",");

    const finalOut = path.join(MEDIA_DIRS.renders, `reel-${projectId}-${Date.now()}.mp4`);
    const ffArgs: string[] = ["-y", "-i", stitchedVideo];
    const filterChains: string[] = [];
    const needsVideoFilter = Boolean(videoChain);
    if (needsVideoFilter) {
      filterChains.push(`[0:v]${videoChain}[vfinal]`);
    }

    if (voAbsPath) ffArgs.push("-i", voAbsPath);
    if (bedPath) ffArgs.push("-i", bedPath);

    let audioMap = "";
    if (voAbsPath && bedPath) {
      filterChains.push(
        `[1:a]aresample=44100,volume=${editorConfig.voiceoverVolume},asplit=2[vo_sc][vo_mix]`,
        `[2:a]aresample=44100,volume=1.0[bed]`,
        `[bed][vo_sc]sidechaincompress=threshold=0.06:ratio=2.8:attack=15:release=220[ducked]`,
        `[vo_mix][ducked]amix=inputs=2:duration=first:normalize=0[afinal]`
      );
      audioMap = "[afinal]";
    } else if (voAbsPath) {
      filterChains.push(`[1:a]aresample=44100,volume=${editorConfig.voiceoverVolume}[afinal]`);
      audioMap = "[afinal]";
    } else if (bedPath) {
      filterChains.push(`[1:a]aresample=44100,volume=1.0[afinal]`);
      audioMap = "[afinal]";
    }

    if (filterChains.length > 0) {
      ffArgs.push("-filter_complex", filterChains.join(";"));
    }
    ffArgs.push("-map", needsVideoFilter ? "[vfinal]" : "0:v:0");
    if (audioMap) {
      ffArgs.push("-map", audioMap);
    }

    if (needsVideoFilter) {
      ffArgs.push(
        "-t",
        String(finalDur),
        "-threads",
        "2",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart"
      );
    } else {
      ffArgs.push("-t", String(finalDur), "-c:v", "copy", "-movflags", "+faststart");
    }

    if (audioMap) {
      ffArgs.push("-c:a", "aac", "-b:a", "192k", "-ar", "44100");
    } else {
      ffArgs.push("-an");
    }

    ffArgs.push(finalOut);
    await execFileAsync("ffmpeg", ffArgs, { timeout: 120_000 });

    const renderedRel = toRelativeDataPath(finalOut);
    const renderedDuration = await probeAudioDuration(finalOut);
    const uniqueVisualCount = new Set(visualAssetsUsed).size;

    db.prepare(
      `UPDATE reel_projects SET
        rendered_video_path = ?,
        render_status = 'completed',
        render_progress = 100,
        render_error = NULL,
        status = 'ready',
        updated_at = ?
       WHERE id = ?`
    ).run(renderedRel, new Date().toISOString(), projectId);

    logAudit("reel_rendered", "reel_project", projectId, {
      renderedRel,
      durationSec: renderedDuration,
      uniqueVisualCount,
      wordTimingsCount: wordTimings.length,
    });

    return {
      renderedVideoPath: renderedRel,
      durationSec: renderedDuration,
      visualAssetsUsed,
      uniqueVisualCount,
      wordTimingsCount: wordTimings.length,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateRenderState("failed", 0, msg);
    logAudit("reel_render_failed", "reel_project", projectId, { error: msg });
    throw err;
  } finally {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // Ignore temp file cleanup errors
      }
    }
  }
}
