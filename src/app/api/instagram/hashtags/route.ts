import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
  ensureAccountBootstrappedFromEnv,
  getActiveAccount,
  getHashtagQuotaUsage,
  searchOfficialHashtag,
} from "@/lib/instagram-api";

export async function GET() {
  const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
  if (!account) {
    return NextResponse.json({ queries: [], quota: null, connected: false });
  }
  const rows = getDb()
    .prepare(
      "SELECT * FROM hashtag_queries WHERE account_id = ? ORDER BY queried_at DESC LIMIT 20"
    )
    .all(account.id) as Array<Record<string, unknown>>;

  return NextResponse.json({
    connected: true,
    authMode: account.auth_mode,
    quota: getHashtagQuotaUsage(account.id),
    queries: rows.map((r) => ({
      ...r,
      top_media: r.top_media_json ? JSON.parse(String(r.top_media_json)) : [],
      recent_media: r.recent_media_json ? JSON.parse(String(r.recent_media_json)) : [],
    })),
  });
}

export async function POST(req: NextRequest) {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json(
        { error: "Connect your Instagram account first." },
        { status: 400 }
      );
    }
    const body = (await req.json()) as { hashtag?: string };
    if (!body.hashtag?.trim()) {
      return NextResponse.json({ error: "Hashtag is required." }, { status: 400 });
    }
    const res = await searchOfficialHashtag(account.id, body.hashtag);
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Hashtag search failed" },
      { status: 400 }
    );
  }
}
