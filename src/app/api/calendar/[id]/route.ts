import { NextRequest, NextResponse } from "next/server";
import { getDb, logAudit } from "@/lib/db";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM calendar_items WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;

  if (!existing) {
    return NextResponse.json({ error: "Calendar item not found" }, { status: 404 });
  }

  const body = (await req.json()) as {
    action?: "approve" | "reject" | "reset_approval";
    approvalNotes?: string;
    caption?: string;
    hashtags?: string[];
    scheduledAt?: string;
    publicVideoUrl?: string;
    publicCoverUrl?: string;
  };

  const now = new Date().toISOString();
  let approvalStatus = String(existing.approval_status);
  let approvedAt = existing.approved_at ? String(existing.approved_at) : null;
  let approvedBy = existing.approved_by ? String(existing.approved_by) : null;

  if (body.action === "approve") {
    approvalStatus = "approved";
    approvedAt = now;
    approvedBy = "Account Owner";
    logAudit("calendar_item_approved", "calendar_item", id, {
      notes: body.approvalNotes || "",
    });
  } else if (body.action === "reject") {
    approvalStatus = "rejected";
    approvedAt = null;
    approvedBy = null;
    logAudit("calendar_item_rejected", "calendar_item", id, {
      notes: body.approvalNotes || "",
    });
  } else if (body.action === "reset_approval") {
    approvalStatus = "pending_approval";
    approvedAt = null;
    approvedBy = null;
  }

  db.prepare(
    `UPDATE calendar_items SET
      caption = ?,
      hashtags_json = ?,
      scheduled_at = ?,
      public_video_url = ?,
      public_cover_url = ?,
      approval_status = ?,
      approved_by = ?,
      approved_at = ?,
      approval_notes = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    String(body.caption !== undefined ? body.caption : existing.caption),
    body.hashtags !== undefined
      ? JSON.stringify(body.hashtags)
      : (existing.hashtags_json as string | null),
    String(body.scheduledAt !== undefined ? body.scheduledAt : existing.scheduled_at),
    (body.publicVideoUrl !== undefined
      ? body.publicVideoUrl
      : existing.public_video_url) as string | null,
    (body.publicCoverUrl !== undefined
      ? body.publicCoverUrl
      : existing.public_cover_url) as string | null,
    approvalStatus,
    approvedBy,
    approvedAt,
    (body.approvalNotes !== undefined
      ? body.approvalNotes
      : existing.approval_notes) as string | null,
    now,
    id
  );

  const updated = db.prepare("SELECT * FROM calendar_items WHERE id = ?").get(id);
  return NextResponse.json({ ok: true, item: updated });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  getDb().prepare("DELETE FROM calendar_items WHERE id = ?").run(id);
  logAudit("calendar_item_deleted", "calendar_item", id, {});
  return NextResponse.json({ ok: true });
}
