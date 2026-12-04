import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { MEDIA_DIRS, ensureDataDirs, toRelativeDataPath } from "@/lib/storage";
import { probeAudioDuration } from "@/lib/tts";

export async function POST(req: NextRequest) {
  try {
    ensureDataDirs();
    const formData = await req.formData();
    const file = formData.get("file");
    const kind = String(formData.get("kind") || "clip");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const destDir = kind === "audio" ? MEDIA_DIRS.audio : MEDIA_DIRS.uploads;
    const destPath = path.join(destDir, `${Date.now()}-${safeName}`);

    const buffer = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(destPath, buffer);

    const durationSec = await probeAudioDuration(destPath);
    return NextResponse.json({
      ok: true,
      relativePath: toRelativeDataPath(destPath),
      fileName: file.name,
      sizeBytes: buffer.length,
      durationSec,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload failed" },
      { status: 400 }
    );
  }
}
