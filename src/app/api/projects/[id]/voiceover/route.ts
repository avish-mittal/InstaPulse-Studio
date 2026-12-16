import { NextRequest, NextResponse } from "next/server";
import { getDb, logAudit } from "@/lib/db";
import { getCharacterPersonasByIds, getContentSeries } from "@/lib/series-manager";
import { generateVoiceover } from "@/lib/tts";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const project = db
      .prepare(
        "SELECT id, script, scenes_json, series_id, character_ids_json FROM reel_projects WHERE id = ?"
      )
      .get(id) as
      | {
          id: string;
          script: string | null;
          scenes_json: string | null;
          series_id: string | null;
          character_ids_json: string | null;
        }
      | undefined;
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

    // Resolve consistent voice from Series narrator or primary Character Persona when not explicitly overridden
    let resolvedEngine = body.engine;
    let resolvedVoice = body.voice;
    if (!resolvedVoice && project.series_id) {
      const series = getContentSeries(project.series_id);
      if (series?.narrator_voice_id) {
        resolvedVoice = series.narrator_voice_id;
        if (!resolvedEngine || resolvedEngine === "auto") {
          resolvedEngine = series.narrator_voice_engine;
        }
      }
    }
    if (!resolvedVoice && project.character_ids_json) {
      try {
        const charIds = JSON.parse(project.character_ids_json) as string[];
        const personas = getCharacterPersonasByIds(charIds);
        if (personas[0]?.voice_id) {
          resolvedVoice = personas[0].voice_id;
          if (!resolvedEngine || resolvedEngine === "auto") {
            resolvedEngine = personas[0].voice_engine;
          }
        }
      } catch {
        // ignore malformed character_ids_json
      }
    }

    const scenes = project.scenes_json ? JSON.parse(project.scenes_json) : undefined;
    const vo = await generateVoiceover({
      projectId: id,
      text,
      scenes,
      engine: resolvedEngine,
      voice: resolvedVoice,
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
