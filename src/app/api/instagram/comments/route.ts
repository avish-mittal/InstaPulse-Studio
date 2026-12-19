import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  autoReplyUnansweredComments,
  type CommentReplyTone,
  generateHumanisticCommentReplies,
} from "@/lib/ai-manager";
import { getDb, getSetting, setSetting } from "@/lib/db";
import {
  ensureAccountBootstrappedFromEnv,
  fetchRecentMediaComments,
  getActiveAccount,
  replyToInstagramComment,
} from "@/lib/instagram-api";

export async function GET() {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json({
        comments: [],
        warnings: ["No Instagram account connected."],
        replyHistory: [],
        autoReplyTone: getSetting("comment_reply_tone", "chill_hinglish"),
      });
    }

    const db = getDb();
    const { comments, warnings } = await fetchRecentMediaComments(account.id, 8);
    const replyHistory = db
      .prepare(
        `SELECT * FROM comment_replies
         WHERE account_id = ?
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all(account.id);

    return NextResponse.json({
      comments,
      warnings,
      replyHistory,
      autoReplyTone: getSetting("comment_reply_tone", "chill_hinglish"),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch Instagram comments" },
      { status: 400 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action: "generate_replies" | "send_reply" | "auto_reply_unanswered" | "set_tone";
      tone?: CommentReplyTone;
      comments?: Array<{
        commentId: string;
        username: string;
        text: string;
        mediaCaption?: string | null;
      }>;
      commentId?: string;
      igMediaId?: string;
      commenterUsername?: string;
      commentText?: string;
      replyText?: string;
    };

    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json({ error: "No active Instagram account connected." }, { status: 400 });
    }

    const db = getDb();
    const tone: CommentReplyTone =
      body.tone ||
      (getSetting("comment_reply_tone", "chill_hinglish") as CommentReplyTone);

    if (body.action === "set_tone") {
      setSetting("comment_reply_tone", tone);
      return NextResponse.json({ ok: true, tone });
    }

    if (body.action === "generate_replies") {
      const items = body.comments || [];
      if (items.length === 0) {
        return NextResponse.json({ error: "No comments provided to generate replies." }, { status: 400 });
      }
      const result = await generateHumanisticCommentReplies({
        comments: items,
        tone,
        creatorUsername: account.username,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (body.action === "send_reply") {
      if (!body.commentId || !body.replyText?.trim()) {
        return NextResponse.json(
          { error: "commentId and replyText are required." },
          { status: 400 }
        );
      }

      const cleanReply = body.replyText.trim();
      const { replyId } = await replyToInstagramComment(account.id, body.commentId, cleanReply);
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO comment_replies (
          id, account_id, ig_media_id, comment_id, commenter_username,
          comment_text, reply_text, tone, status, ig_reply_id, replied_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?)
        ON CONFLICT(comment_id) DO UPDATE SET
          reply_text = excluded.reply_text,
          tone = excluded.tone,
          status = 'sent',
          ig_reply_id = excluded.ig_reply_id,
          error_message = NULL,
          replied_at = excluded.replied_at`
      ).run(
        crypto.randomUUID(),
        account.id,
        body.igMediaId || "unknown",
        body.commentId,
        body.commenterUsername || "viewer",
        body.commentText || "",
        cleanReply,
        tone,
        replyId,
        now,
        now
      );

      return NextResponse.json({ ok: true, replyId });
    }

    if (body.action === "auto_reply_unanswered") {
      const result = await autoReplyUnansweredComments(account.id, tone, 10);
      return NextResponse.json({
        ok: true,
        repliedCount: result.repliedCount,
        warnings: result.warnings,
        message:
          result.repliedCount > 0
            ? `Auto-replied to ${result.repliedCount} comments.`
            : "All recent comments already have replies.",
      });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Comment action failed" },
      { status: 400 }
    );
  }
}
