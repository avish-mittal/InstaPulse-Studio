import { NextRequest, NextResponse } from "next/server";
import { runMediaCleanup, scanMediaStorage } from "@/lib/media-retention";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      mode?: "safe_temp_orphans" | "include_published";
      dryRun?: boolean;
    };

    const mode =
      body.mode === "include_published" ? "include_published" : "safe_temp_orphans";
    const dryRun = Boolean(body.dryRun);

    const result = runMediaCleanup({ mode, dryRun });
    const report = scanMediaStorage();
    return NextResponse.json({ ok: true, result, report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Media cleanup failed" },
      { status: 500 }
    );
  }
}
