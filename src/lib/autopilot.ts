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
  computeBestPostingTimes,
  ensureAccountBootstrappedFromEnv,
  getActiveAccount,
  publishReelToInstagram,
  syncAccountAnalytics,
} from "./instagram-api";
import { analyzePastReelsAndExtractLearnings } from "./learning-loop";
import { evaluateProjectQuality, scoreContentPackage } from "./quality-gate";
import { generateVoiceover } from "./tts";
import type { QualityReport, SceneItem } from "./types";
import { DEFAULT_EDITOR_CONFIG, renderReelProject } from "./video-pipeline";

declare global {
  var __instapulseAutopilotRunning: boolean | undefined;
}

export interface AutopilotStatus {
  enabled: boolean;
  autoPublish: boolean;
  running: boolean;
  intervalHours: number;
  targetQueue: number;
  lastRunAt: string;
  lastStatus: string;
  lastStep: string;
  lastError: string;
}

export function getAutopilotStatus(): AutopilotStatus {
  return {
    enabled: getSetting("autopilot_enabled", "true") === "true",
    autoPublish: getSetting("autopilot_auto_publish", "false") === "true",
    running: Boolean(globalThis.__instapulseAutopilotRunning),
    intervalHours: Number(getSetting("autopilot_interval_hours", "24")) || 24,
    targetQueue: Number(getSetting("autopilot_target_queue", "2")) || 2,
    lastRunAt: getSetting("autopilot_last_run_at", ""),
    lastStatus: getSetting("autopilot_last_status", "idle"),
    lastStep: getSetting("autopilot_last_step", ""),
    lastError: getSetting("autopilot_last_error", ""),
  };
}

function pickNextBestScheduleIso(accountId: string): {
  scheduledAt: string;
  score: number;
  reason: string;
} {
  const best = computeBestPostingTimes(accountId);
  const now = new Date();

  if (!best.insufficientData && best.slots.length > 0) {
    const top = best.slots[0];
    const candidate = new Date(now);
    candidate.setMinutes(0, 0, 0);
    for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
      const test = new Date(candidate);
      test.setDate(candidate.getDate() + dayOffset);
      test.setHours(top.hour, 0, 0, 0);
      if (test.getDay() === top.dayOfWeek && test.getTime() > now.getTime() + 2 * 3600 * 1000) {
        return {
          scheduledAt: test.toISOString(),
          score: top.score,
          reason: top.reason,
        };
      }
    }
  }

  const fallback = new Date(now);
  fallback.setDate(fallback.getDate() + 1);
  fallback.setHours(18, 0, 0, 0);
  return {
    scheduledAt: fallback.toISOString(),
    score: 0,
    reason: "Scheduled for 6:00 PM tomorrow (needs >=3 synced posts to score historical windows).",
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
    const recentTitles = (
      db
        .prepare("SELECT title FROM reel_projects ORDER BY created_at DESC LIMIT 15")
        .all() as Array<{ title: string }>
    ).map((r) => r.title.toLowerCase());

    const chosenIdea =
      strategy.viralIdeas.find((i) => !recentTitles.includes(i.title.toLowerCase())) ||
      strategy.viralIdeas[0];

    if (!chosenIdea) {
      throw new Error("AI strategy did not return a Reel topic.");
    }

    setStep(`3/8 Writing Hinglish script, scenes & SEO for "${chosenIdea.title}"`);
    let pkg = await generateFullReelPackage({
      accountId: account.id,
      topic: chosenIdea.topic || chosenIdea.title,
      angle: chosenIdea.angle,
      durationSec: 26,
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
    const coverConfig = {
      template: "gradient_bold" as const,
      headline: pkg.coverHeadline || pkg.title,
      subheadline: pkg.coverSubheadline || pkg.hook,
      badgeText: "REEL GUIDE",
      accentColor: "#F43F5E",
      backgroundColor: "#0F172A",
    };

    const localAudio = db
      .prepare("SELECT id FROM audio_tracks WHERE source_type = 'local_royalty_free' LIMIT 1")
      .get() as { id: string } | undefined;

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
      localAudio?.id || null,
      JSON.stringify(coverConfig),
      JSON.stringify(DEFAULT_EDITOR_CONFIG),
      JSON.stringify([]),
      now,
      now
    );

    setStep("5/8 Synthesizing studio-quality Hinglish voiceover + exact per-scene sync");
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

    setStep("6/8 Designing 1080×1920 Reel cover thumbnail");
    const coverRes = await generateReelCover({ projectId, config: coverConfig });
    db.prepare("UPDATE reel_projects SET cover_path = ?, updated_at = ? WHERE id = ?").run(
      coverRes.relativePath,
      new Date().toISOString(),
      projectId
    );

    setStep("7/8 Rendering beat-synced 1080×1920 Reel with unique visuals & word-by-word captions");
    let renderOut = await renderReelProject(projectId);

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
        engine: "local_sapi",
      });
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
    const effectiveScheduleAt = canAutoApprove ? calNow : bestSlot.scheduledAt;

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
    if (canAutoApprove) {
      if (publicMediaBase.startsWith("https://")) {
        setStep("9/9 Publishing improved Reel directly to Instagram (24h loop)");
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
        ? `Published "${pkg.title}" (QC ${qualityReport.overallScore}/100) — waiting 24h to analyze results`
        : canAutoApprove
        ? `Auto-approved "${pkg.title}" (QC ${qualityReport.overallScore}/100)`
        : `Queued "${pkg.title}" (QC ${qualityReport.overallScore}/100) for approval`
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
  }
}
