import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, logAudit } from "@/lib/db";

export async function GET() {
  const tracks = getDb()
    .prepare("SELECT * FROM audio_tracks ORDER BY created_at DESC")
    .all();
  return NextResponse.json({ tracks });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      title?: string;
      artist?: string;
      mood?: string;
      bpm?: number;
      genre?: string;
      durationSec?: number;
      sourceType?: "local_royalty_free" | "instagram_trending_ref";
      filePath?: string;
      instagramAudioRef?: string;
      notes?: string;
    };

    if (!body.title?.trim()) {
      return NextResponse.json({ error: "Track title is required." }, { status: 400 });
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const sourceType = body.sourceType || (body.filePath ? "local_royalty_free" : "instagram_trending_ref");

    getDb()
      .prepare(
        `INSERT INTO audio_tracks (
          id, title, artist, mood, bpm, genre, duration_sec,
          source_type, file_path, instagram_audio_ref, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        body.title.trim(),
        body.artist || null,
        body.mood || null,
        body.bpm || null,
        body.genre || null,
        body.durationSec || 0,
        sourceType,
        body.filePath || null,
        body.instagramAudioRef || null,
        body.notes || null,
        now
      );

    logAudit("audio_track_added", "audio_track", id, { title: body.title, sourceType });
    const track = getDb().prepare("SELECT * FROM audio_tracks WHERE id = ?").get(id);
    return NextResponse.json({ ok: true, track });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save audio track" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing audio id" }, { status: 400 });
  }
  getDb().prepare("DELETE FROM audio_tracks WHERE id = ?").run(id);
  return NextResponse.json({ ok: true });
}
