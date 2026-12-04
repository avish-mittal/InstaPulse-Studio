import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { renderReelProject } from "@/lib/video-pipeline";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const project = getDb()
      .prepare("SELECT id FROM reel_projects WHERE id = ?")
      .get(id);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    const result = await renderReelProject(id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "FFmpeg render failed" },
      { status: 400 }
    );
  }
}
