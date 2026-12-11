import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import { getDb, logAudit } from "./db";
import { resolveSafeMediaPath } from "./storage";
import { probeAudioDuration } from "./tts";
import type { QualityDimension, QualityReport, SceneItem, VisualStyle } from "./types";

const execFileAsync = promisify(execFile);

const UNSUPPORTED_HYPE_RE = /\b(viral|guaranteed\s+views|blow\s*up\s+overnight|100%\s+viral)\b/i;
const CLICHE_SCRIPT_RE = /\b(9\s*(se|to)\s*5|rat\s*race|dropshipping|escape\s+the\s+matrix|grind\s+in\s+2026)\b/i;

export async function probeMeanVolumeDb(filePath: string): Promise<number | null> {
  try {
    const { stderr } = await execFileAsync("ffmpeg", [
      "-i",
      filePath,
      "-af",
      "volumedetect",
      "-f",
      "null",
      process.platform === "win32" ? "NUL" : "/dev/null",
    ]);
    const match = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);
    return match ? parseFloat(match[1]) : null;
  } catch {
    return null;
  }
}

export function scoreContentPackage(input: {
  title: string;
  hook: string;
  script: string;
  scenes: SceneItem[];
  caption: string;
  hashtags: string[];
  seoKeywords: string[];
  visualStyle?: VisualStyle;
}): Pick<QualityReport["dimensions"], "hook" | "storytelling" | "seo"> {
  const isPaperStory = input.visualStyle === "paper_cartoon_2d";
  // 1. Hook score (<= 2.5s opening, <= 12 words, strong scroll-stop pattern, no fake hype)
  const hookIssues: string[] = [];
  let hookScore = 100;
  const hookWords = (input.hook || "").trim().split(/\s+/).filter(Boolean);
  const firstSceneDur = input.scenes[0]?.durationSec ?? 5;

  if (hookWords.length < 3 || hookWords.length > 14) {
    hookScore -= 25;
    hookIssues.push(`Hook should be 3–14 words for <2s delivery (got ${hookWords.length}).`);
  }
  if (firstSceneDur > 3.5) {
    hookScore -= 20;
    hookIssues.push(`Opening scene duration (${firstSceneDur}s) exceeds 2.5–3.5s hook window.`);
  }
  if (
    !isPaperStory &&
    !/[?!0-9]|mat|kyu|kya|stop|secret|mistake|galti|nahi|zero/i.test(input.hook)
  ) {
    hookScore -= 15;
    hookIssues.push("Hook lacks curiosity gap, contrast, number, or direct question.");
  }
  if (UNSUPPORTED_HYPE_RE.test(input.hook) || UNSUPPORTED_HYPE_RE.test(input.title)) {
    hookScore -= 20;
    hookIssues.push("Avoid labeling unverified content as 'viral' without evidence.");
  }

  // 2. Storytelling score (5+ scenes, tension + pattern interrupt + strong ending)
  const storyIssues: string[] = [];
  let storyScore = 100;
  const minScenes = isPaperStory ? 4 : 5;
  if (input.scenes.length < minScenes) {
    storyScore -= 25;
    storyIssues.push(
      `Need at least ${minScenes} dynamic scenes for strong retention (got ${input.scenes.length}).`
    );
  }
  const hasCreamBreak = input.scenes.some((s) => s.sceneStyle === "cream_break");
  if (!isPaperStory && !hasCreamBreak) {
    storyScore -= 15;
    storyIssues.push("Missing pattern-interrupt editorial break card (cream_break scene).");
  }
  if (CLICHE_SCRIPT_RE.test(input.script) || CLICHE_SCRIPT_RE.test(input.hook)) {
    storyScore -= 30;
    storyIssues.push(
      "Script uses tired hustle clichés (9-to-5 / dropshipping / rat race); rewrite with specific, original insights."
    );
  }
  const lastNarration = input.scenes[input.scenes.length - 1]?.narration || input.script || "";
  if (
    !isPaperStory &&
    !/follow|save|share|comment|subscribe|batao|karo|check|link/i.test(lastNarration)
  ) {
    storyScore -= 20;
    storyIssues.push("Final spoken scene lacks an explicit audience CTA (Follow/Save/Comment).");
  }
  const avgDur =
    input.scenes.reduce((a, s) => a + (s.durationSec || 4), 0) /
    Math.max(1, input.scenes.length);
  if (avgDur > 4.8) {
    storyScore -= 15;
    storyIssues.push(`Average scene length (${avgDur.toFixed(1)}s) is too slow; target 2.5–4.0s.`);
  }

  // 3. SEO score (clean caption with CTA, >= 5 keywords, 8-15 clean relevant hashtags, no typos/trailing dot)
  const seoIssues: string[] = [];
  let seoScore = 100;
  const cleanCaption = (input.caption || "").trim();
  if (cleanCaption.length < 60) {
    seoScore -= 25;
    seoIssues.push("Caption is too short for Instagram Search indexing.");
  }
  if (/\n\s*\.\s*$/.test(cleanCaption)) {
    seoScore -= 15;
    seoIssues.push("Caption ends with an awkward trailing dot line.");
  }
  if (!/save|share|comment|follow|tag/i.test(cleanCaption)) {
    seoScore -= 15;
    seoIssues.push("Caption is missing an engagement CTA (Save/Share/Comment).");
  }
  if ((input.seoKeywords || []).length < 5) {
    seoScore -= 20;
    seoIssues.push("Need at least 5 searchable Instagram SEO keywords.");
  }
  if ((input.hashtags || []).length < 8 || (input.hashtags || []).length > 15) {
    seoScore -= 15;
    seoIssues.push(`Hashtag count should be 8–15 relevant tags (got ${input.hashtags.length}).`);
  }
  if (input.hashtags.some((h) => UNSUPPORTED_HYPE_RE.test(h))) {
    seoScore -= 15;
    seoIssues.push("Remove generic 'viral' hype hashtags.");
  }

  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  return {
    hook: { score: clamp(hookScore), passed: hookScore >= 75, issues: hookIssues },
    storytelling: { score: clamp(storyScore), passed: storyScore >= 75, issues: storyIssues },
    seo: { score: clamp(seoScore), passed: seoScore >= 75, issues: seoIssues },
  };
}

export async function evaluateProjectQuality(
  projectId: string,
  opts?: { visualAssetsUsed?: string[]; regeneratedSections?: string[] }
): Promise<QualityReport> {
  const db = getDb();
  const project = db
    .prepare("SELECT * FROM reel_projects WHERE id = ?")
    .get(projectId) as Record<string, unknown> | undefined;

  if (!project) {
    throw new Error("Project not found for quality check.");
  }

  const scenes: SceneItem[] = project.scenes_json
    ? JSON.parse(String(project.scenes_json))
    : [];
  const hashtags: string[] = project.hashtags_json
    ? JSON.parse(String(project.hashtags_json))
    : [];
  const seoKeywords: string[] = project.seo_keywords_json
    ? JSON.parse(String(project.seo_keywords_json))
    : [];

  let projectVisualStyle: VisualStyle | undefined;
  try {
    if (project.editor_config_json) {
      projectVisualStyle = (JSON.parse(String(project.editor_config_json)) as { visualStyle?: VisualStyle })
        .visualStyle;
    }
  } catch {
    projectVisualStyle = undefined;
  }

  const contentScores = scoreContentPackage({
    title: String(project.title || ""),
    hook: String(project.hook || ""),
    script: String(project.script || ""),
    scenes,
    caption: String(project.caption || ""),
    hashtags,
    seoKeywords,
    visualStyle: projectVisualStyle,
  });

  // 4. Visuals score
  const visualIssues: string[] = [];
  let visualScore = 100;
  const assets = opts?.visualAssetsUsed || [];
  if (assets.length > 0) {
    const uniqueCount = new Set(assets).size;
    if (uniqueCount < assets.length) {
      visualScore -= 35;
      visualIssues.push(`Duplicate visuals detected (${uniqueCount}/${assets.length} unique).`);
    }
    const offlineFallbacks = assets.filter((a) => a.startsWith("offline_mesh:")).length;
    if (offlineFallbacks > Math.ceil(assets.length / 2)) {
      visualScore -= 25;
      visualIssues.push("Too many scenes fell back to abstract mesh instead of real media/AI art.");
    }
  } else if (!project.cover_path) {
    visualScore -= 25;
    visualIssues.push("Missing 1080×1920 Reel cover thumbnail.");
  }

  // 5. Editing score
  const editingIssues: string[] = [];
  let editingScore = 100;
  const videoRel = project.rendered_video_path ? String(project.rendered_video_path) : "";
  const videoAbs = videoRel ? resolveSafeMediaPath(videoRel) : null;
  if (!videoAbs || !fs.existsSync(videoAbs)) {
    editingScore = 20;
    editingIssues.push("Rendered MP4 video file is missing.");
  } else {
    const dur = await probeAudioDuration(videoAbs);
    if (dur < 8) {
      editingScore -= 25;
      editingIssues.push(`Rendered Reel duration (${dur}s) is too short.`);
    }
  }

  const voRel = project.voiceover_path ? String(project.voiceover_path) : "";
  const voAbs = voRel ? resolveSafeMediaPath(voRel) : null;
  const hasWordTimings = Boolean(voAbs && fs.existsSync(`${voAbs}.words.json`));
  if (!hasWordTimings) {
    editingScore -= 15;
    editingIssues.push("Word-by-word WordBoundary timings missing (using fallback timing).");
  }

  // 6. Audio score
  const audioIssues: string[] = [];
  let audioScore = 100;
  if (!voAbs || !fs.existsSync(voAbs)) {
    audioScore -= 45;
    audioIssues.push("Missing synthesized voiceover audio track.");
  }
  if (videoAbs && fs.existsSync(videoAbs)) {
    const meanDb = await probeMeanVolumeDb(videoAbs);
    if (meanDb === null) {
      audioScore -= 30;
      audioIssues.push("No active audio stream detected in rendered MP4.");
    } else if (meanDb < -34) {
      audioScore -= 25;
      audioIssues.push(`Audio mix is too quiet (${meanDb} dB).`);
    } else if (meanDb > -5) {
      audioScore -= 20;
      audioIssues.push(`Audio mix is clipping/too loud (${meanDb} dB).`);
    }
  }

  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  const dimensions = {
    hook: contentScores.hook,
    storytelling: contentScores.storytelling,
    visuals: {
      score: clamp(visualScore),
      passed: visualScore >= 75,
      issues: visualIssues,
    } as QualityDimension,
    editing: {
      score: clamp(editingScore),
      passed: editingScore >= 75,
      issues: editingIssues,
    } as QualityDimension,
    audio: {
      score: clamp(audioScore),
      passed: audioScore >= 75,
      issues: audioIssues,
    } as QualityDimension,
    seo: contentScores.seo,
  };

  const allScores = Object.values(dimensions).map((d) => d.score);
  const overallScore = Math.round(allScores.reduce((a, b) => a + b, 0) / allScores.length);
  const passed = Object.values(dimensions).every((d) => d.passed) && overallScore >= 78;

  const report: QualityReport = {
    overallScore,
    passed,
    checkedAt: new Date().toISOString(),
    regeneratedSections: opts?.regeneratedSections || [],
    dimensions,
  };

  db.prepare("UPDATE reel_projects SET quality_score = ?, quality_report_json = ? WHERE id = ?").run(
    overallScore,
    JSON.stringify(report),
    projectId
  );

  logAudit("quality_gate_evaluated", "reel_project", projectId, {
    overallScore,
    passed,
    regeneratedSections: report.regeneratedSections,
  });

  return report;
}
