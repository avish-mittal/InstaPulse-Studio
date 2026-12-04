import { NextRequest, NextResponse } from "next/server";
import { optimizeSeoCaption } from "@/lib/ai-engine";
import { getActiveAccount } from "@/lib/instagram-api";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { draftCaption?: string; topic?: string };
    if (!body.draftCaption?.trim() && !body.topic?.trim()) {
      return NextResponse.json(
        { error: "Provide a draft caption or topic." },
        { status: 400 }
      );
    }
    const account = getActiveAccount();
    const res = await optimizeSeoCaption({
      accountId: account?.id || null,
      draftCaption: body.draftCaption || body.topic || "",
      topic: body.topic || "Instagram Reel",
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "SEO optimization failed" },
      { status: 400 }
    );
  }
}
