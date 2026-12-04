import { NextRequest, NextResponse } from "next/server";
import { generateReelCover } from "@/lib/cover-generator";
import { getDb, logAudit } from "@/lib/db";
import type { CoverConfig } from "@/lib/types";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const project = db
      .prepare("SELECT id, title, hook, cover_config_json, rendered_video_path FROM reel_projects WHERE id = ?")
      .get(id) as
      | {
          id: string;
          title: string;
          hook: string | null;
          cover_config_json: string | null;
          rendered_video_path: string | null;
        }
      | undefined;

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const body = (await req.json().catch(() => ({}))) as Partial<CoverConfig>;
    const existingCfg: CoverConfig = project.cover_config_json
      ? JSON.parse(project.cover_config_json)
      : {
          template: "gradient_bold",
          headline: project.title,
          subheadline: project.hook || "",
          badgeText: "REEL GUIDE",
          accentColor: "#F43F5E",
          backgroundColor: "#0F172A",
        };

    const merged: CoverConfig = {
      ...existingCfg,
      ...body,
    };

    const res = await generateReelCover({ projectId: id, config: merged });
    db.prepare(
      "UPDATE reel_projects SET cover_path = ?, cover_config_json = ?, updated_at = ? WHERE id = ?"
    ).run(res.relativePath, JSON.stringify(merged), new Date().toISOString(), id);

    logAudit("cover_generated", "reel_project", id, { coverPath: res.relativePath });
    return NextResponse.json({ ok: true, coverPath: res.relativePath, coverConfig: merged });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Cover generation failed" },
      { status: 400 }
    );
  }
}
