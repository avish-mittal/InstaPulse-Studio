import { NextRequest, NextResponse } from "next/server";
import { getDb, logAudit } from "@/lib/db";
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

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const row = getDb()
    .prepare("SELECT * FROM reel_projects WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  if (!row) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  return NextResponse.json({ project: hydrateProject(row) });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM reel_projects WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const body = (await req.json()) as Record<string, unknown>;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE reel_projects SET
      title = ?,
      topic = ?,
      hook = ?,
      script = ?,
      scenes_json = ?,
      caption = ?,
      hashtags_json = ?,
      seo_keywords_json = ?,
      selected_audio_id = ?,
      cover_config_json = ?,
      editor_config_json = ?,
      source_clips_json = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    String(body.title !== undefined ? body.title : existing.title),
    (body.topic !== undefined ? body.topic : existing.topic) as string | null,
    String(body.hook !== undefined ? body.hook : existing.hook || ""),
    String(body.script !== undefined ? body.script : existing.script || ""),
    body.scenes !== undefined
      ? JSON.stringify(body.scenes)
      : (existing.scenes_json as string | null),
    String(body.caption !== undefined ? body.caption : existing.caption || ""),
    body.hashtags !== undefined
      ? JSON.stringify(body.hashtags)
      : (existing.hashtags_json as string | null),
    body.seo_keywords !== undefined
      ? JSON.stringify(body.seo_keywords)
      : (existing.seo_keywords_json as string | null),
    (body.selected_audio_id !== undefined
      ? body.selected_audio_id
      : existing.selected_audio_id) as string | null,
    body.cover_config !== undefined
      ? JSON.stringify(body.cover_config)
      : (existing.cover_config_json as string | null),
    body.editor_config !== undefined
      ? JSON.stringify(body.editor_config)
      : (existing.editor_config_json as string | null),
    body.source_clips !== undefined
      ? JSON.stringify(body.source_clips)
      : (existing.source_clips_json as string | null),
    now,
    id
  );

  const updated = db
    .prepare("SELECT * FROM reel_projects WHERE id = ?")
    .get(id) as Record<string, unknown>;
  return NextResponse.json({ ok: true, project: hydrateProject(updated) });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  getDb().prepare("DELETE FROM reel_projects WHERE id = ?").run(id);
  logAudit("project_deleted", "reel_project", id, {});
  return NextResponse.json({ ok: true });
}
