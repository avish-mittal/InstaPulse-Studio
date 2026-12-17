import crypto from "node:crypto";
import {
  generateFullReelPackage,
  generateGrowthStrategy,
  regenerateWeakReelSections,
  resolveAiProvider,
} from "./ai-engine";
import { generateReelCover } from "./cover-generator";
import { getDb, getSetting, logAudit, resolvePublicMediaBaseUrl, setSetting } from "./db";
import {
  ensureAccountBootstrappedFromEnv,
  getActiveAccount,
  pickNextBestScheduleIso,
  publishReelToInstagram,
  syncAccountAnalytics,
} from "./instagram-api";
import { analyzePastReelsAndExtractLearnings } from "./learning-loop";
import { evaluateProjectQuality, scoreContentPackage } from "./quality-gate";
import { fetchCuratedBackgroundMusic } from "./sound-fx";
import { toRelativeDataPath } from "./storage";
import { generateVoiceover } from "./tts";
import type { QualityReport, SceneItem, VisualStyle } from "./types";
import { DEFAULT_EDITOR_CONFIG, renderReelProject } from "./video-pipeline";

declare global {
  var __instapulseAutopilotRunning: boolean | undefined;
  var __instapulseAutopilotStartedAt: number | undefined;
}

export interface AutopilotStatus {
  enabled: boolean;
  autoPublish: boolean;
  contentMode: "trending_all" | "niche";
  running: boolean;
  intervalHours: number;
  targetQueue: number;
  lastRunAt: string;
  lastStatus: string;
  lastStep: string;
  lastError: string;
}

export function resetAutopilotState(reason = "Reset by user"): AutopilotStatus {
  globalThis.__instapulseAutopilotRunning = false;
  globalThis.__instapulseAutopilotStartedAt = undefined;
  setSetting("autopilot_last_status", "idle");
  setSetting("autopilot_last_step", reason);
  setSetting("autopilot_last_error", "");
  return getAutopilotStatus();
}

export function getAutopilotStatus(): AutopilotStatus {
  // Auto-recover if an in-memory run has been stalled > 5 minutes or server restarted mid-cycle
  if (
    globalThis.__instapulseAutopilotRunning &&
    globalThis.__instapulseAutopilotStartedAt &&
    Date.now() - globalThis.__instapulseAutopilotStartedAt > 300_000
  ) {
    globalThis.__instapulseAutopilotRunning = false;
    globalThis.__instapulseAutopilotStartedAt = undefined;
    setSetting("autopilot_last_status", "failed");
    setSetting("autopilot_last_error", "Auto-Pilot cycle timed out after 5 minutes and was reset.");
  } else if (
    !globalThis.__instapulseAutopilotRunning &&
    getSetting("autopilot_last_status", "idle") === "running"
  ) {
    setSetting("autopilot_last_status", "idle");
    setSetting("autopilot_last_step", "Previous run interrupted (ready to run again)");
  }

  const mode = getSetting("autopilot_content_mode", "trending_all");
  return {
    enabled: getSetting("autopilot_enabled", "true") === "true",
    autoPublish: getSetting("autopilot_auto_publish", "false") === "true",
    contentMode: mode === "niche" ? "niche" : "trending_all",
    running: Boolean(globalThis.__instapulseAutopilotRunning),
    intervalHours: Number(getSetting("autopilot_interval_hours", "24")) || 24,
    targetQueue: Number(getSetting("autopilot_target_queue", "2")) || 2,
    lastRunAt: getSetting("autopilot_last_run_at", ""),
    lastStatus: getSetting("autopilot_last_status", "idle"),
    lastStep: getSetting("autopilot_last_step", ""),
    lastError: getSetting("autopilot_last_error", ""),
  };
}

export async function runAutopilotCycle(): Promise<{
  projectId: string;
  calendarItemId: string;
  title: string;
  scheduledAt: string;
  qualityReport: QualityReport;
}> {
  if (globalThis.__instapulseAutopilotRunning) {
    throw new Error("Auto-Pilot is already running a production cycle.");
  }

  const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
  if (!account) {
    throw new Error("Connect your Instagram account in Settings before running Auto-Pilot.");
  }

  resolveAiProvider();

  globalThis.__instapulseAutopilotRunning = true;
  globalThis.__instapulseAutopilotStartedAt = Date.now();
  const setStep = (step: string) => {
    setSetting("autopilot_last_status", "running");
    setSetting("autopilot_last_step", step);
    setSetting("autopilot_last_error", "");
  };

  try {
    setStep("1/9 Syncing 24h Instagram Reel analytics & metrics");
    await syncAccountAnalytics(account.id);

    setStep("2/9 Extracting what NOT to repeat from past Reel performance");
    await analyzePastReelsAndExtractLearnings(account.id).catch(() => null);

    setStep("3/9 Planning improved Reel topic from past learnings");
    const strategy = await generateGrowthStrategy(account.id);

    const db = getDb();
    const recentProjectRows = db
      .prepare("SELECT title, topic, hook, cover_config_json FROM reel_projects ORDER BY created_at DESC LIMIT 15")
      .all() as Array<{
      title: string;
      topic: string | null;
      hook: string | null;
      cover_config_json: string | null;
    }>;
    const recentMediaRows = db
      .prepare("SELECT caption FROM ig_media WHERE account_id = ? ORDER BY timestamp DESC LIMIT 15")
      .all(account.id) as Array<{ caption: string | null }>;

    const recentCoverHeadlines = recentProjectRows
      .map((r) => {
        try {
          const parsed = r.cover_config_json ? JSON.parse(r.cover_config_json) : null;
          return parsed?.headline ? String(parsed.headline) : "";
        } catch {
          return "";
        }
      })
      .filter(Boolean);

    const recentCorpus = [
      ...recentProjectRows.map((r) => `${r.title} ${r.topic || ""} ${r.hook || ""}`),
      ...recentCoverHeadlines,
      ...recentMediaRows.map((m) => (m.caption || "").slice(0, 140)),
    ];

    const tokenize = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4);

    const isTopicTooSimilar = (candidateTitle: string, candidateTopic: string) => {
      const candTokens = new Set(tokenize(`${candidateTitle} ${candidateTopic}`));
      if (candTokens.size === 0) return false;
      for (const past of recentCorpus) {
        const pastTokens = tokenize(past);
        let overlap = 0;
        for (const t of candTokens) {
          if (pastTokens.includes(t)) overlap++;
        }
        if (overlap >= 2 || (candTokens.size <= 3 && overlap >= 1)) {
          return true;
        }
      }
      return false;
    };

    const chosenIdea =
      strategy.viralIdeas.find((i) => !isTopicTooSimilar(i.title, i.topic || "")) ||
      strategy.viralIdeas[0];

    if (!chosenIdea) {
      throw new Error("AI strategy did not return a Reel topic.");
    }

    const visualStyle =
      (getSetting("default_visual_style", "paper_cartoon_2d") as VisualStyle) ||
      "paper_cartoon_2d";

    setStep(`4/9 Writing Hinglish script, scenes & SEO for "${chosenIdea.title}"`);
    let pkg = await generateFullReelPackage({
      accountId: account.id,
      topic: chosenIdea.topic || chosenIdea.title,
      angle: chosenIdea.angle,
      durationSec: visualStyle === "paper_cartoon_2d" ? 16 : 22,
      visualStyle,
    });

    // Pre-Render Quality Gate & Automatic Weak-Section Regeneration (Hook, Storytelling, SEO)
    const regeneratedSections: string[] = [];
    for (let qcPass = 0; qcPass < 2; qcPass++) {
      const contentScore = scoreContentPackage({
        title: pkg.title,
        hook: pkg.hook,
        script: pkg.script,
        scenes: pkg.scenes || [],
        caption: pkg.caption,
        hashtags: pkg.hashtags || [],
        seoKeywords: pkg.seoKeywords || [],
        visualStyle,
      });

      const weakIssues: string[] = [];
      if (!contentScore.hook.passed) {
        weakIssues.push(...contentScore.hook.issues);
        if (!regeneratedSections.includes("hook")) regeneratedSections.push("hook");
      }
      if (!contentScore.storytelling.passed) {
        weakIssues.push(...contentScore.storytelling.issues);
        if (!regeneratedSections.includes("storytelling")) regeneratedSections.push("storytelling");
      }
      if (!contentScore.seo.passed) {
        weakIssues.push(...contentScore.seo.issues);
        if (!regeneratedSections.includes("seo")) regeneratedSections.push("seo");
      }

      if (weakIssues.length === 0) break;

      setStep(
        `4/8 Quality Gate regenerating weak sections (${regeneratedSections.join(", ")})`
      );
      const improved = await regenerateWeakReelSections({
        title: pkg.title,
        hook: pkg.hook,
        script: pkg.script,
        scenes: (pkg.scenes || []) as SceneItem[],
        caption: pkg.caption,
        hashtags: pkg.hashtags || [],
        seoKeywords: pkg.seoKeywords || [],
        weakFeedback: weakIssues,
        visualStyle,
      });
      pkg = {
        ...pkg,
        hook: improved.hook || pkg.hook,
        script: improved.script || pkg.script,
        spokenScriptDevanagari:
          improved.spokenScriptDevanagari || pkg.spokenScriptDevanagari,
        scenes: improved.scenes?.length ? improved.scenes : pkg.scenes,
        caption: improved.caption || pkg.caption,
        hashtags: improved.hashtags?.length ? improved.hashtags : pkg.hashtags,
        seoKeywords: improved.seoKeywords?.length ? improved.seoKeywords : pkg.seoKeywords,
      };
    }

    const projectId = crypto.randomUUID();
    const now = new Date().toISOString();
    const rawCoverHeadline = (pkg.coverHeadline || pkg.title || "").trim();
    const coverHeadline = isTopicTooSimilar(rawCoverHeadline, "")
      ? pkg.title
          .replace(/[:\-|].*$/, "")
          .trim()
          .split(/\s+/)
          .slice(0, 4)
          .join(" ")
      : rawCoverHeadline;

    const coverTemplates = ["editorial_glass", "neon_pulse", "gradient_bold", "split_frame"] as const;
    const coverAccents = ["#F43F5E", "#06B6D4", "#F59E0B", "#8B5CF6", "#10B981"];
    const coverBadges = ["TRENDING NOW", "WATCH THIS", "REALITY CHECK", "DON'T MISS", "2026 UPDATE"];
    const styleIdx = Math.floor(Math.random() * 100);
    const baseCoverConfig =
      visualStyle === "paper_cartoon_2d"
        ? {
            template: "paper_cutout" as const,
            headline: coverHeadline,
            subheadline: pkg.coverSubheadline || pkg.hook,
            badgeText: "",
            accentColor: "#C91D1D",
            backgroundColor: "#5B7D99",
          }
        : {
            template: coverTemplates[styleIdx % coverTemplates.length],
            headline: coverHeadline,
            subheadline: pkg.coverSubheadline || pkg.hook,
            badgeText: coverBadges[styleIdx % coverBadges.length],
            accentColor: coverAccents[styleIdx % coverAccents.length],
            backgroundColor: "#0F172A",
          };

    let selectedAudioId: string | null = null;
    const moodQuery = [pkg.audioRecommendation?.mood, pkg.audioRecommendation?.genre]
      .filter(Boolean)
      .join(" ")
      .trim() || "energetic hip hop beat";
    const fetchedMusicAbs = await fetchCuratedBackgroundMusic(moodQuery).catch(() => null);
    if (fetchedMusicAbs) {
      const trackRel = toRelativeDataPath(fetchedMusicAbs);
      const existingTrack = db
        .prepare("SELECT id FROM audio_tracks WHERE file_path = ? LIMIT 1")
        .get(trackRel) as { id: string } | undefined;
      if (existingTrack) {
        selectedAudioId = existingTrack.id;
      } else {
        selectedAudioId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO audio_tracks (id, title, mood, source_type, file_path, created_at)
           VALUES (?, ?, ?, 'local_royalty_free', ?, ?)`
        ).run(selectedAudioId, `Auto-Match: ${moodQuery}`, moodQuery, trackRel, now);
      }
    } else {
      const localAudio = db
        .prepare("SELECT id FROM audio_tracks WHERE source_type = 'local_royalty_free' ORDER BY RANDOM() LIMIT 1")
        .get() as { id: string } | undefined;
      selectedAudioId = localAudio?.id || null;
    }

    db.prepare(
      `INSERT INTO reel_projects (
        id, account_id, title, topic, niche_angle, viral_score_reason, hook, script, scenes_json,
        caption, hashtags_json, seo_keywords_json, audio_recommendation_json, selected_audio_id,
        cover_config_json, editor_config_json, source_clips_json,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scripted', ?, ?)`
    ).run(
      projectId,
      account.id,
      pkg.title,
      chosenIdea.topic || chosenIdea.title,
      chosenIdea.angle || null,
      chosenIdea.whyItWorks || null,
      pkg.hook,
      pkg.script,
      JSON.stringify(pkg.scenes || []),
      pkg.caption,
      JSON.stringify(pkg.hashtags || []),
      JSON.stringify(pkg.seoKeywords || []),
      JSON.stringify(pkg.audioRecommendation || {}),
      selectedAudioId,
      JSON.stringify(baseCoverConfig),
      JSON.stringify({ ...DEFAULT_EDITOR_CONFIG, visualStyle }),
      JSON.stringify([]),
      now,
      now
    );

    setStep("5/9 Synthesizing studio-quality Hinglish voiceover + exact per-scene sync");
    const vo = await generateVoiceover({
      projectId,
      text: pkg.script,
      spokenText: pkg.spokenScriptDevanagari,
      scenes: (pkg.scenes || []) as SceneItem[],
      engine: "auto",
    });
    db.prepare(
      `UPDATE reel_projects SET
        voiceover_path = ?, voiceover_engine = ?, voiceover_voice = ?,
        voiceover_duration_sec = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      vo.relativePath,
      vo.engine,
      vo.voice,
      vo.durationSec,
      new Date().toISOString(),
      projectId
    );

    setStep("6/9 Rendering beat-synced 1080×1920 Reel with mood-matched music & captions");
    let renderOut = await renderReelProject(projectId);

    setStep("7/9 Designing unique video-frame 1080×1920 Reel cover thumbnail");
    const coverConfig = {
      ...baseCoverConfig,
      sourceFramePath: renderOut.renderedVideoPath,
    };
    const coverRes = await generateReelCover({ projectId, config: coverConfig });
    db.prepare("UPDATE reel_projects SET cover_config_json = ?, cover_path = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(coverConfig),
      coverRes.relativePath,
      new Date().toISOString(),
      projectId
    );

    // Post-Render Production Quality Audit (Visuals, Editing, Audio)
    let qualityReport = await evaluateProjectQuality(projectId, {
      visualAssetsUsed: renderOut.visualAssetsUsed,
      regeneratedSections,
    });

    if (!qualityReport.dimensions.audio.passed) {
      regeneratedSections.push("audio_rerender");
      const retryVo = await generateVoiceover({
        projectId,
        text: pkg.script,
        spokenText: pkg.spokenScriptDevanagari,
        scenes: (pkg.scenes || []) as SceneItem[],
        engine: "edge_tts",
      }).catch(() =>
        generateVoiceover({
          projectId,
          text: pkg.script,
          engine: "local_sapi",
        })
      );
      db.prepare(
        "UPDATE reel_projects SET voiceover_path = ?, voiceover_engine = ?, voiceover_duration_sec = ? WHERE id = ?"
      ).run(retryVo.relativePath, retryVo.engine, retryVo.durationSec, projectId);
      renderOut = await renderReelProject(projectId);
      qualityReport = await evaluateProjectQuality(projectId, {
        visualAssetsUsed: renderOut.visualAssetsUsed,
        regeneratedSections,
      });
    }

    const handsFreeAutoPublish = getSetting("autopilot_auto_publish", "false") === "true";
    const publicMediaBase = resolvePublicMediaBaseUrl();
    const canAutoApprove = handsFreeAutoPublish && qualityReport.overallScore >= 75;
    const approvalStatus = canAutoApprove ? "approved" : "pending_approval";

    setStep(
      canAutoApprove
        ? `8/9 Quality Score ${qualityReport.overallScore}/100 — Auto-approved for publishing`
        : `8/9 Quality Score ${qualityReport.overallScore}/100 — Scheduling for approval`
    );
    const bestSlot = pickNextBestScheduleIso(account.id);
    const calendarItemId = crypto.randomUUID();
    const calNow = new Date().toISOString();
    const effectiveScheduleAt = bestSlot.scheduledAt;

    db.prepare(
      `INSERT INTO calendar_items (
        id, account_id, project_id, title, caption, hashtags_json,
        video_path, cover_path, scheduled_at, best_time_score, best_time_reason,
        quality_score, quality_report_json,
        approval_status, publish_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?)`
    ).run(
      calendarItemId,
      account.id,
      projectId,
      pkg.title,
      pkg.caption,
      JSON.stringify(pkg.hashtags || []),
      renderOut.renderedVideoPath,
      coverRes.relativePath,
      effectiveScheduleAt,
      bestSlot.score,
      bestSlot.reason,
      qualityReport.overallScore,
      JSON.stringify(qualityReport),
      approvalStatus,
      calNow,
      calNow
    );

    let publishedNow = false;
    let publishNote = "";
    const isDueRightNow =
      new Date(effectiveScheduleAt).getTime() <= Date.now() + 10 * 60 * 1000;
    if (canAutoApprove && isDueRightNow) {
      if (publicMediaBase.startsWith("https://")) {
        setStep("9/9 Publishing Reel right at best upload window");
        try {
          await publishReelToInstagram(calendarItemId);
          publishedNow = true;
        } catch (pubErr) {
          publishNote = pubErr instanceof Error ? pubErr.message : String(pubErr);
        }
      } else {
        publishNote =
          "Approved automatically, but Public HTTPS Media Base URL is not set in Connections (Policy & Defaults) so Instagram cannot fetch the video yet.";
      }
    }

    setSetting("autopilot_last_run_at", calNow);
    setSetting("autopilot_last_status", "completed");
    setSetting(
      "autopilot_last_step",
      publishedNow
        ? `Published "${pkg.title}" (QC ${qualityReport.overallScore}/100) at ${bestSlot.istDisplay}`
        : canAutoApprove
        ? `Auto-scheduled "${pkg.title}" (QC ${qualityReport.overallScore}/100) for ${bestSlot.istDisplay}`
        : `Queued "${pkg.title}" (QC ${qualityReport.overallScore}/100) for ${bestSlot.istDisplay}`
    );
    setSetting("autopilot_last_error", publishNote);

    logAudit("autopilot_cycle_completed", "calendar_item", calendarItemId, {
      projectId,
      title: pkg.title,
      qualityScore: qualityReport.overallScore,
      regeneratedSections,
      handsFreeAutoPublish,
      publishedNow,
    });

    return {
      projectId,
      calendarItemId,
      title: pkg.title,
      scheduledAt: effectiveScheduleAt,
      qualityReport,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setSetting("autopilot_last_run_at", new Date().toISOString());
    setSetting("autopilot_last_status", "failed");
    setSetting("autopilot_last_error", msg);
    logAudit("autopilot_cycle_failed", "autopilot", null, { error: msg });
    throw err;
  } finally {
    globalThis.__instapulseAutopilotRunning = false;
    globalThis.__instapulseAutopilotStartedAt = undefined;
  }
}
