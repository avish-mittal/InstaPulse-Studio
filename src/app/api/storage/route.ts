import { NextResponse } from "next/server";
import { scanMediaStorage } from "@/lib/media-retention";

export async function GET() {
  try {
    const report = scanMediaStorage();
    return NextResponse.json({ ok: true, report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to scan media storage" },
      { status: 500 }
    );
  }
}
