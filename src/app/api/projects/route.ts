import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, getSetting, logAudit } from "@/lib/db";
import { getActiveAccount } from "@/lib/instagram-api";
import type { VisualStyle } from "@/lib/types";
import { DEFAULT_EDITOR_CONFIG } from "@/lib/video-pipeline";

function hydrateProject(row: Record<string, unknown>) {
  return {
    ...row,
    scenes: row.scenes_json ? JSON.parse(String(row.scenes_json)) : [],
    hashtags: row.hashtags_json ? JSON.parse(String(row.hashtags_json)) : [],
    seo_keywords: row.seo_keywords_json ? JSON.parse(String(row.seo_keywords_json)) : [],
    audio_recommendation: row.audio_recommendation_json
      ? JSON.parse(String(row.audio_recommendation_json))
      : {},
    cover_config: row.cover_config_json ? JSON.parse(String(row.cover_config_json)) : null,
    editor_config: row.editor_config_json
      ? JSON.parse(String(row.editor_config_json))
      : DEFAULT_EDITOR_CONFIG,
    source_clips: row.source_clips_json ? JSON.parse(String(row.source_clips_json)) : [],
  };
}

export async function GET() {
  const rows = getDb()
    .prepare("SELECT * FROM reel_projects ORDER BY updated_at DESC")
    .all() as Array<Record<string, unknown>>;
  return NextResponse.json({ projects: rows.map(hydrateProject) });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const account = getActiveAccount();

    const title = String(body.title || "Untitled Reel Project").trim();
    getDb()
      .prepare(
        `INSERT INTO reel_projects (
          id, account_id, title, topic, niche_angle, hook, script, scenes_json,
          caption, hashtags_json, seo_keywords_json, audio_recommendation_json,
          cover_config_json, editor_config_json, source_clips_json,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`
      )
      .run(
        id,
        account?.id || null,
        title,
        (body.topic as string) || null,
        (body.niche_angle as string) || null,
        (body.hook as string) || "",
        (body.script as string) || "",
        JSON.stringify(body.scenes || []),
        (body.caption as string) || "",
        JSON.stringify(body.hashtags || []),
        JSON.stringify(body.seo_keywords || []),
        JSON.stringify(body.audio_recommendation || {}),
        JSON.stringify(
          body.cover_config || {
            template: "gradient_bold",
            headline: title.slice(0, 28),
            subheadline: "",
            badgeText: "REELS",
            accentColor: "#F43F5E",
            backgroundColor: "#0F172A",
          }
        ),
        JSON.stringify(
          body.editor_config || {
            ...DEFAULT_EDITOR_CONFIG,
            visualStyle:
              (getSetting("default_visual_style", "paper_cartoon_2d") as VisualStyle) || "paper_cartoon_2d",
          }
        ),
        JSON.stringify(body.source_clips || []),
        now,
        now
      );

    logAudit("project_created", "reel_project", id, { title });
    const created = getDb()
      .prepare("SELECT * FROM reel_projects WHERE id = ?")
      .get(id) as Record<string, unknown>;
    return NextResponse.json({ ok: true, project: hydrateProject(created) });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create project" },
      { status: 400 }
    );
  }
}
