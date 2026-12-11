import { NextRequest, NextResponse } from "next/server";
import { getDb, logAudit } from "@/lib/db";
import { generateVoiceover } from "@/lib/tts";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const project = db
      .prepare("SELECT id, script, scenes_json FROM reel_projects WHERE id = ?")
      .get(id) as { id: string; script: string | null; scenes_json: string | null } | undefined;
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      text?: string;
      engine?: "auto" | "edge_tts" | "gemini" | "elevenlabs" | "openai" | "local_sapi";
      voice?: string;
    };

    const text = (body.text ?? project.script ?? "").trim();
    if (!text) {
      return NextResponse.json(
        { error: "Script text is empty. Write or generate a script first." },
        { status: 400 }
      );
    }

    const scenes = project.scenes_json ? JSON.parse(project.scenes_json) : undefined;
    const vo = await generateVoiceover({
      projectId: id,
      text,
      scenes,
      engine: body.engine,
      voice: body.voice,
    });

    db.prepare(
      `UPDATE reel_projects SET
        voiceover_path = ?,
        voiceover_engine = ?,
        voiceover_voice = ?,
        voiceover_duration_sec = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      vo.relativePath,
      vo.engine,
      vo.voice,
      vo.durationSec,
      new Date().toISOString(),
      id
    );

    logAudit("voiceover_generated", "reel_project", id, vo);
    return NextResponse.json({ ok: true, voiceover: vo });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Voiceover generation failed" },
      { status: 400 }
    );
  }
}
