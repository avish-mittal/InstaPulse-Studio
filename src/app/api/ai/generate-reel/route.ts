import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { generateFullReelPackage } from "@/lib/ai-engine";
import { getDb, getSetting, logAudit } from "@/lib/db";
import { ensureAccountBootstrappedFromEnv, getActiveAccount } from "@/lib/instagram-api";
import type { VisualStyle } from "@/lib/types";
import { DEFAULT_EDITOR_CONFIG } from "@/lib/video-pipeline";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      topic?: string;
      angle?: string;
      durationSec?: number;
      tone?: string;
      visualStyle?: VisualStyle;
      saveProject?: boolean;
      seriesId?: string | null;
      partNumber?: number;
      characterIds?: string[];
    };

    if (!body.topic?.trim()) {
      return NextResponse.json({ error: "Topic is required." }, { status: 400 });
    }

    const visualStyle: VisualStyle =
      body.visualStyle ||
      (getSetting("default_visual_style", "paper_cartoon_2d") as VisualStyle) ||
      "paper_cartoon_2d";

    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    const pkg = await generateFullReelPackage({
      accountId: account?.id || null,
      topic: body.topic.trim(),
      angle: body.angle,
      durationSec: body.durationSec,
      tone: body.tone,
      visualStyle,
      seriesId: body.seriesId || null,
      partNumber: body.partNumber,
      characterIds: body.characterIds,
    });

    let projectId: string | null = null;
    let createdProject: Record<string, unknown> | null = null;
    if (body.saveProject !== false) {
      projectId = crypto.randomUUID();
      const now = new Date().toISOString();
      const seriesBadge = pkg.seriesContext
        ? `${pkg.seriesContext.tagPrefix} ${pkg.seriesContext.partNumber}`
        : "";
      const coverConfig =
        visualStyle === "paper_cartoon_2d"
          ? {
              template: "paper_cutout",
              headline: pkg.coverHeadline || pkg.title,
              subheadline: pkg.coverSubheadline || pkg.hook,
              badgeText: seriesBadge,
              accentColor: "#C91D1D",
              backgroundColor: "#5B7D99",
            }
          : {
              template: "gradient_bold",
              headline: pkg.coverHeadline || pkg.title,
              subheadline: pkg.coverSubheadline || pkg.hook,
              badgeText: seriesBadge || "REEL GUIDE",
              accentColor: "#F43F5E",
              backgroundColor: "#0F172A",
            };

      const charIdsToSave =
        pkg.seriesContext?.characterIds || body.characterIds || [];

      getDb()
        .prepare(
          `INSERT INTO reel_projects (
            id, account_id, title, topic, niche_angle, hook, script, scenes_json,
            caption, hashtags_json, seo_keywords_json, audio_recommendation_json,
            cover_config_json, editor_config_json, source_clips_json,
            series_id, part_number, character_ids_json, previous_part_summary,
            status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scripted', ?, ?)`
        )
        .run(
          projectId,
          account?.id || null,
          pkg.title,
          body.topic.trim(),
          body.angle || null,
          pkg.hook,
          pkg.script,
          JSON.stringify(pkg.scenes || []),
          pkg.caption,
          JSON.stringify(pkg.hashtags || []),
          JSON.stringify(pkg.seoKeywords || []),
          JSON.stringify(pkg.audioRecommendation || {}),
          JSON.stringify(coverConfig),
          JSON.stringify({ ...DEFAULT_EDITOR_CONFIG, visualStyle }),
          JSON.stringify([]),
          pkg.seriesContext?.seriesId || null,
          pkg.seriesContext?.partNumber || null,
          JSON.stringify(charIdsToSave),
          pkg.seriesContext?.previousPartSummary || null,
          now,
          now
        );

      logAudit("reel_project_generated", "reel_project", projectId, {
        title: pkg.title,
        provider: pkg.provider,
      });

      const savedRow = getDb()
        .prepare("SELECT * FROM reel_projects WHERE id = ?")
        .get(projectId) as Record<string, unknown> | undefined;
      if (savedRow) {
        createdProject = {
          ...savedRow,
          scenes: savedRow.scenes_json ? JSON.parse(String(savedRow.scenes_json)) : [],
          hashtags: savedRow.hashtags_json ? JSON.parse(String(savedRow.hashtags_json)) : [],
          seo_keywords: savedRow.seo_keywords_json
            ? JSON.parse(String(savedRow.seo_keywords_json))
            : [],
          audio_recommendation: savedRow.audio_recommendation_json
            ? JSON.parse(String(savedRow.audio_recommendation_json))
            : {},
          cover_config: savedRow.cover_config_json
            ? JSON.parse(String(savedRow.cover_config_json))
            : null,
          editor_config: savedRow.editor_config_json
            ? JSON.parse(String(savedRow.editor_config_json))
            : DEFAULT_EDITOR_CONFIG,
          source_clips: savedRow.source_clips_json
            ? JSON.parse(String(savedRow.source_clips_json))
            : [],
        };
      }
    }

    return NextResponse.json({ ok: true, projectId, package: pkg, project: createdProject });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate Reel package" },
      { status: 400 }
    );
  }
}
