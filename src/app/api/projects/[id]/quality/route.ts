import { NextRequest, NextResponse } from "next/server";
import { evaluateProjectQuality } from "@/lib/quality-gate";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const report = await evaluateProjectQuality(id);
    return NextResponse.json({ ok: true, report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Quality evaluation failed" },
      { status: 400 }
    );
  }
}
