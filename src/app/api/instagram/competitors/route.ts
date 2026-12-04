import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, logAudit } from "@/lib/db";
import {
  analyzeCompetitor,
  ensureAccountBootstrappedFromEnv,
  getActiveAccount,
} from "@/lib/instagram-api";

export async function GET() {
  const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
  if (!account) {
    return NextResponse.json({ competitors: [], connected: false });
  }
  const rows = getDb()
    .prepare("SELECT * FROM competitors WHERE account_id = ? ORDER BY followers_count DESC")
    .all(account.id) as Array<Record<string, unknown>>;

  return NextResponse.json({
    connected: true,
    authMode: account.auth_mode,
    competitors: rows.map((r) => ({
      ...r,
      top_media: r.top_media_json ? JSON.parse(String(r.top_media_json)) : [],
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
    const body = (await req.json()) as {
      username?: string;
      manual?: boolean;
      followersCount?: number;
      avgLikes?: number;
      avgComments?: number;
      notes?: string;
    };
    if (!body.username?.trim()) {
      return NextResponse.json({ error: "Competitor username is required." }, { status: 400 });
    }

    if (body.manual || account.auth_mode === "instagram_login") {
      const cleanUser = body.username.replace(/^@/, "").trim().toLowerCase();
      const followers = Number(body.followersCount || 0);
      const avgLikes = Number(body.avgLikes || 0);
      const avgComments = Number(body.avgComments || 0);
      const engagementRate =
        followers > 0 ? Number((((avgLikes + avgComments) / followers) * 100).toFixed(2)) : 0;
      const now = new Date().toISOString();

      getDb()
        .prepare(
          `INSERT INTO competitors (
            id, account_id, username, name, biography, followers_count,
            avg_likes, avg_comments, engagement_rate, top_media_json, error_message, last_synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'manual_benchmark', ?)
          ON CONFLICT(account_id, username) DO UPDATE SET
            biography = excluded.biography,
            followers_count = excluded.followers_count,
            avg_likes = excluded.avg_likes,
            avg_comments = excluded.avg_comments,
            engagement_rate = excluded.engagement_rate,
            error_message = 'manual_benchmark',
            last_synced_at = excluded.last_synced_at`
        )
        .run(
          crypto.randomUUID(),
          account.id,
          cleanUser,
          `@${cleanUser} (Manual)`,
          body.notes || "User-entered competitor benchmark",
          followers,
          avgLikes,
          avgComments,
          engagementRate,
          now
        );

      logAudit("competitor_manual_saved", "competitor", cleanUser, { followers, engagementRate });
      return NextResponse.json({ ok: true, mode: "manual_benchmark" });
    }

    const result = await analyzeCompetitor(account.id, body.username);
    return NextResponse.json({ ok: true, competitor: result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to analyze competitor" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing competitor id" }, { status: 400 });
  }
  getDb().prepare("DELETE FROM competitors WHERE id = ?").run(id);
  return NextResponse.json({ ok: true });
}
