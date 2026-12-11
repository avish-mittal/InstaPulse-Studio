import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, logAudit } from "@/lib/db";
import {
  computeBestPostingTimes,
  ensureAccountBootstrappedFromEnv,
  getActiveAccount,
  pickNextBestScheduleIso,
} from "@/lib/instagram-api";

export async function GET() {
  const db = getDb();
  const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
  const rows = account
    ? (db
        .prepare("SELECT * FROM calendar_items WHERE account_id = ? ORDER BY scheduled_at ASC")
        .all(account.id) as Array<Record<string, unknown>>)
    : (db
        .prepare("SELECT * FROM calendar_items ORDER BY scheduled_at ASC")
        .all() as Array<Record<string, unknown>>);

  return NextResponse.json({
    items: rows.map((r) => ({
      ...r,
      hashtags: r.hashtags_json ? JSON.parse(String(r.hashtags_json)) : [],
      quality_report: r.quality_report_json
        ? JSON.parse(String(r.quality_report_json))
        : null,
    })),
    bestPostingTimes: account ? computeBestPostingTimes(account.id) : null,
    nextBestSlot: account ? pickNextBestScheduleIso(account.id) : null,
  });
}

export async function PATCH() {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json(
        { error: "Connect your Instagram account before rescheduling." },
        { status: 400 }
      );
    }
    const db = getDb();
    const queued = db
      .prepare(
        `SELECT id, title FROM calendar_items
         WHERE account_id = ? AND publish_status = 'scheduled' AND approval_status != 'rejected'
         ORDER BY created_at ASC`
      )
      .all(account.id) as Array<{ id: string; title: string }>;

    // Keep published slots as occupied collisions, and assign every queued item sequentially from TODAY
    const publishedOccupied = (
      db
        .prepare(
          `SELECT scheduled_at FROM calendar_items
           WHERE account_id = ? AND publish_status IN ('uploading', 'processing', 'published')
             AND scheduled_at IS NOT NULL`
        )
        .all(account.id) as Array<{ scheduled_at: string }>
    ).map((r) => r.scheduled_at);

    const occupied = [...publishedOccupied];
    const updates: Array<{ id: string; title: string; scheduledAt: string; istDisplay: string }> = [];
    const now = new Date();
    const updStmt = db.prepare(
      "UPDATE calendar_items SET scheduled_at = ?, best_time_score = ?, best_time_reason = ?, updated_at = ? WHERE id = ?"
    );
    const nowIso = now.toISOString();

    for (const item of queued) {
      const pick = pickNextBestScheduleIso(account.id, {
        now,
        minLeadMinutes: 15,
        occupiedIsoList: occupied,
      });
      occupied.push(pick.scheduledAt);
      updStmt.run(pick.scheduledAt, pick.score, pick.reason, nowIso, item.id);
      updates.push({
        id: item.id,
        title: item.title,
        scheduledAt: pick.scheduledAt,
        istDisplay: pick.istDisplay,
      });
    }

    logAudit("calendar_smart_rescheduled", "calendar_item", account.id, {
      count: updates.length,
    });
    return NextResponse.json({ ok: true, rescheduledCount: updates.length, updates });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Smart reschedule failed" },
      { status: 400 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json(
        { error: "Connect your Instagram account before scheduling Reels." },
        { status: 400 }
      );
    }

    const body = (await req.json()) as {
      projectId?: string;
      title?: string;
      caption?: string;
      hashtags?: string[];
      videoPath?: string;
      coverPath?: string;
      publicVideoUrl?: string;
      publicCoverUrl?: string;
      scheduledAt?: string;
      bestTimeScore?: number;
      bestTimeReason?: string;
    };

    const db = getDb();
    let videoPath = body.videoPath || "";
    let coverPath = body.coverPath || null;
    let title = body.title || "";
    let caption = body.caption || "";
    let hashtags = body.hashtags || [];

    if (body.projectId) {
      const proj = db
        .prepare("SELECT * FROM reel_projects WHERE id = ?")
        .get(body.projectId) as Record<string, unknown> | undefined;
      if (!proj) {
        return NextResponse.json({ error: "Referenced project not found." }, { status: 404 });
      }
      videoPath = videoPath || String(proj.rendered_video_path || "");
      coverPath = coverPath || (proj.cover_path ? String(proj.cover_path) : null);
      title = title || String(proj.title || "Scheduled Reel");
      caption = caption || String(proj.caption || "");
      if (hashtags.length === 0 && proj.hashtags_json) {
        hashtags = JSON.parse(String(proj.hashtags_json));
      }
    }

    if (!videoPath && !body.publicVideoUrl) {
      return NextResponse.json(
        { error: "Render the Reel video first or provide a video path/URL." },
        { status: 400 }
      );
    }
    const autoSlot =
      !body.scheduledAt || body.scheduledAt === "auto_best"
        ? pickNextBestScheduleIso(account.id)
        : null;
    const effectiveScheduledAt = autoSlot ? autoSlot.scheduledAt : String(body.scheduledAt);
    const effectiveScore = body.bestTimeScore ?? autoSlot?.score ?? 0;
    const effectiveReason = body.bestTimeReason ?? autoSlot?.reason ?? null;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    // Always default to pending_approval per Instagram automation policy
    db.prepare(
      `INSERT INTO calendar_items (
        id, account_id, project_id, title, caption, hashtags_json,
        video_path, cover_path, public_video_url, public_cover_url,
        scheduled_at, best_time_score, best_time_reason,
        approval_status, publish_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', 'scheduled', ?, ?)`
    ).run(
      id,
      account.id,
      body.projectId || null,
      title || "Scheduled Reel",
      caption,
      JSON.stringify(hashtags),
      videoPath,
      coverPath,
      body.publicVideoUrl || null,
      body.publicCoverUrl || null,
      effectiveScheduledAt,
      effectiveScore,
      effectiveReason,
      now,
      now
    );

    logAudit("calendar_item_scheduled", "calendar_item", id, {
      title,
      scheduledAt: body.scheduledAt,
      approvalStatus: "pending_approval",
    });

    const created = db.prepare("SELECT * FROM calendar_items WHERE id = ?").get(id);
    return NextResponse.json({ ok: true, item: created });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to schedule Reel" },
      { status: 400 }
    );
  }
}
