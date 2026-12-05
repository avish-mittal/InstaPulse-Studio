import { spawnSync } from "node:child_process";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { renderReelProject } from "@/lib/video-pipeline";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (process.env.VERCEL === "1") {
      const check = spawnSync("ffmpeg", ["-version"], { windowsHide: true, timeout: 4000 });
      if (check.status !== 0) {
        return NextResponse.json(
          {
            error:
              "Vercel Serverless does not include FFmpeg for MP4 rendering. Deploy this repository on Render (via render.yaml) or Railway (via Dockerfile) for automated 1080×1920 Reels rendering.",
          },
          { status: 400 }
        );
      }
    }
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
