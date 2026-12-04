import { NextRequest, NextResponse } from "next/server";
import { publishReelToInstagram } from "@/lib/instagram-api";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const result = await publishReelToInstagram(id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Publishing failed" },
      { status: 400 }
    );
  }
}
