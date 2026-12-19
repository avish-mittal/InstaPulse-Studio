import crypto from "node:crypto";
import { buildAccountContext, callJsonLlm } from "./ai-engine";
import { getDb, getSetting, logAudit, setSetting } from "./db";
import {
  computeBestPostingTimes,
  fetchRecentMediaComments,
  replyToInstagramComment,
} from "./instagram-api";
import { fetchLiveIndiaTrends } from "./trend-discovery";

export type CommentReplyTone =
  | "chill_hinglish"
  | "witty_playful"
  | "warm_friendly"
  | "hype_bro";

export interface BreakoutNiche24h {
  nicheName: string;
  breakoutScore: number;
  whyBlowingUp24h: string;
  reelFormat: string;
  scrollStoppingHook: string;
  dmShareTrigger: string;
  commentTrigger: string;
  seoCaptionExample: string;
  hashtags: string[];
}

export interface SmartManagerReport {
  id: string;
  aiProvider: string;
  createdAt: string;
  diagnosis: {
    currentTierSummary: string;
    primaryBottleneck: string;
    tenKUnlockSummary: string;
  };
  breakoutNiches24h: BreakoutNiche24h[];
  postingSchedule: {
    bestWindowsIst: Array<{ day: string; timeIst: string; reason: string }>;
    recommendedFrequency: string;
    trialReelsStrategy: string;
    first30MinRoutine: string[];
  };
  reelBlueprint: {
    idealLengthSec: string;
    hookRule: string;
    pacingRule: string;
    loopEndingTip: string;
    audioAndSubtitleRule: string;
    captionFormula: string;
  };
  blowUpPlaybook: Array<{
    phase: string;
    targetMetric: string;
    action: string;
  }>;
  commentTriggers: Array<{
    type: string;
    promptText: string;
    pinnedCommentIdea: string;
  }>;
  shareTriggers: Array<{
    angle: string;
    onScreenText: string;
    whyPeopleDmShare: string;
  }>;
  followerGrowthPlan?: {
    dailyTargetFollows: string;
    seriesLoopIdea: string;
    followConversionHooks: string[];
    profileFunnelChecklist: string[];
  };
}

export interface AccountBottleneckSnapshot {
  totalMediaAnalyzed: number;
  avgViews: number;
  maxViews: number;
  avgWatchTimeSec: number;
  avgShares: number;
  avgComments: number;
  avgSaves: number;
  weakCaptionCount: number;
  bestTimes: ReturnType<typeof computeBestPostingTimes>;
}

/**
 * Computes deterministic engagement and retention bottlenecks from synced ig_media.
 */
export function computeAccountBottlenecks(accountId: string): AccountBottleneckSnapshot {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT caption, views, comments_count, shares, saved, avg_watch_time_ms
       FROM ig_media
       WHERE account_id = ?
       ORDER BY timestamp DESC
       LIMIT 25`
    )
    .all(accountId) as Array<{
    caption: string | null;
    views: number;
    comments_count: number;
    shares: number;
    saved: number;
    avg_watch_time_ms: number;
  }>;

  const bestTimes = computeBestPostingTimes(accountId);
  if (rows.length === 0) {
    return {
      totalMediaAnalyzed: 0,
      avgViews: 0,
      maxViews: 0,
      avgWatchTimeSec: 0,
      avgShares: 0,
      avgComments: 0,
      avgSaves: 0,
      weakCaptionCount: 0,
      bestTimes,
    };
  }

  let sumViews = 0;
  let maxViews = 0;
  let sumWatchMs = 0;
  let watchCount = 0;
  let sumShares = 0;
  let sumComments = 0;
  let sumSaves = 0;
  let weakCaptionCount = 0;

  for (const r of rows) {
    const v = Number(r.views || 0);
    sumViews += v;
    if (v > maxViews) maxViews = v;
    if (Number(r.avg_watch_time_ms || 0) > 0) {
      sumWatchMs += Number(r.avg_watch_time_ms);
      watchCount++;
    }
    sumShares += Number(r.shares || 0);
    sumComments += Number(r.comments_count || 0);
    sumSaves += Number(r.saved || 0);

    const capWithoutTags = (r.caption || "")
      .replace(/#\S+/g, "")
      .replace(/[\s.\n\r]+/g, "")
      .replace(/[\p{Emoji}\p{Emoji_Presentation}]/gu, "");
    if (capWithoutTags.length < 15) {
      weakCaptionCount++;
    }
  }

  const n = rows.length;
  return {
    totalMediaAnalyzed: n,
    avgViews: Math.round(sumViews / n),
    maxViews,
    avgWatchTimeSec: watchCount > 0 ? Number((sumWatchMs / watchCount / 1000).toFixed(1)) : 0,
    avgShares: Number((sumShares / n).toFixed(1)),
    avgComments: Number((sumComments / n).toFixed(1)),
    avgSaves: Number((sumSaves / n).toFixed(1)),
    weakCaptionCount,
    bestTimes,
  };
}

/**
 * Generates and caches a complete 24h Breakout Niche Radar + Smart AI Account Manager report.
 */
export async function generateSmartAccountManagerReport(
  accountId: string
): Promise<SmartManagerReport> {
  const ctx = buildAccountContext(accountId);
  const bottlenecks = computeAccountBottlenecks(accountId);
  const liveTrends = await fetchLiveIndiaTrends();

  const systemPrompt = `You are an elite Indian Instagram Reels Growth Manager & 24-Hour Trend Strategist.
Analyze ONLY the provided account context, real bottleneck metrics, best posting times, and liveIndiaTrends.
Your mission: help this creator break out of the 1,400-1,500 views plateau to consistently hit 10K+ views within 24 hours of posting by riding fast-moving 24h breakout niches and fixing DM-shares, comments, watch time, and SEO captions.

STRICT RULES:
- Write in natural, crisp Hinglish (Roman Hindi + English) that feels like a smart creator manager talking to a friend.
- Pick 4 diverse, high-velocity 24h breakout niches inspired by 'liveIndiaTrends' + proven 24h Instagram India Reels formats (e.g., AI/Phone Hacks, Relatable Friend-Group POVs, Cinema/Cricket Hot Takes, Psychology/Human Behavior Twists, Quick Money/Tech Reality Checks).
- NEVER suggest generic clichés like "9 to 5", "escape the matrix", "dropshipping", or "emoji-only captions".
- Every niche MUST include an exact scroll-stopping <2s hook, a DM-share trigger, a comment-bait trigger, and a keyword-rich SEO caption example (no dots, no #viral/#fyp spam).
- Return valid JSON matching this exact schema:
{
  "diagnosis": {
    "currentTierSummary": "string (Hinglish)",
    "primaryBottleneck": "string (Hinglish)",
    "tenKUnlockSummary": "string (Hinglish)"
  },
  "breakoutNiches24h": [
    {
      "nicheName": "string",
      "breakoutScore": 92,
      "whyBlowingUp24h": "string (Hinglish)",
      "reelFormat": "string",
      "scrollStoppingHook": "string (Hinglish, 4-10 words)",
      "dmShareTrigger": "string (Hinglish)",
      "commentTrigger": "string (Hinglish)",
      "seoCaptionExample": "string (2-3 lines Hinglish SEO caption)",
      "hashtags": ["#niche1", "#niche2", "#niche3", "#niche4"]
    }
  ],
  "postingSchedule": {
    "bestWindowsIst": [
      { "day": "string", "timeIst": "string", "reason": "string" }
    ],
    "recommendedFrequency": "string (Hinglish)",
    "trialReelsStrategy": "string (Hinglish)",
    "first30MinRoutine": ["string", "string", "string"]
  },
  "reelBlueprint": {
    "idealLengthSec": "string",
    "hookRule": "string (Hinglish)",
    "pacingRule": "string (Hinglish)",
    "loopEndingTip": "string (Hinglish)",
    "audioAndSubtitleRule": "string (Hinglish)",
    "captionFormula": "string (Hinglish)"
  },
  "blowUpPlaybook": [
    { "phase": "string", "targetMetric": "string", "action": "string (Hinglish)" }
  ],
  "commentTriggers": [
    { "type": "string", "promptText": "string (Hinglish)", "pinnedCommentIdea": "string (Hinglish)" }
  ],
  "shareTriggers": [
    { "angle": "string", "onScreenText": "string (Hinglish)", "whyPeopleDmShare": "string (Hinglish)" }
  ],
  "followerGrowthPlan": {
    "dailyTargetFollows": "string (realistic target e.g. '+30 to +80 followers/day')",
    "seriesLoopIdea": "string (Hinglish recurring series idea that forces viewers to follow for Part 2)",
    "followConversionHooks": ["string (Hinglish end-hook CTA for Follow)", "string", "string"],
    "profileFunnelChecklist": ["string (bio/pinned reel/highlight tip in Hinglish)", "string", "string"]
  }
}`;

  const { data, provider } = await callJsonLlm<
    Omit<SmartManagerReport, "id" | "aiProvider" | "createdAt">
  >(
    systemPrompt,
    `Account Context, Bottlenecks & Live India Trends:\n${JSON.stringify(
      {
        account: ctx.account,
        bottlenecks,
        recentMediaSample: ctx.recentMedia.slice(0, 10),
        liveIndiaTrends: liveTrends,
      },
      null,
      2
    )}`
  );

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const report: SmartManagerReport = {
    id,
    aiProvider: provider,
    createdAt,
    ...data,
  };

  const db = getDb();
  db.prepare(
    `INSERT INTO ai_manager_reports (id, account_id, report_json, ai_provider, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, accountId, JSON.stringify(report), provider, createdAt);

  logAudit("ai_manager_report_generated", "ai_manager_report", id, { provider });
  return report;
}

export function getLatestSmartManagerReport(accountId: string): SmartManagerReport | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT report_json FROM ai_manager_reports
       WHERE account_id = ?
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .get(accountId) as { report_json: string } | undefined;

  if (!row) return null;
  try {
    return JSON.parse(row.report_json) as SmartManagerReport;
  } catch {
    return null;
  }
}

export interface CommentForReplyInput {
  commentId: string;
  username: string;
  text: string;
  mediaCaption?: string | null;
}

export interface GeneratedCommentReply {
  commentId: string;
  replyText: string;
}

/**
 * Generates humanistic, natural Hinglish/English replies for Instagram comments.
 */
export async function generateHumanisticCommentReplies(input: {
  comments: CommentForReplyInput[];
  tone: CommentReplyTone;
  creatorUsername?: string;
}): Promise<{ replies: GeneratedCommentReply[]; provider: string }> {
  if (input.comments.length === 0) {
    return { replies: [], provider: "none" };
  }

  const toneInstructions: Record<CommentReplyTone, string> = {
    chill_hinglish:
      "Chill, warm Hinglish (Roman Hindi + English). Sound like a real young Indian creator replying casually to a friend (e.g., 'Haan bhai bilkul 😂', 'Arre thank you yaar ❤️').",
    witty_playful:
      "Playful, witty Hinglish with light humor or banter. Keep it fun and punchy.",
    warm_friendly:
      "Genuine, appreciative, warm tone. Makes the commenter feel heard and invites them to reply again.",
    hype_bro:
      "Energetic, bro-vibe Hinglish ('Full power bhai 🔥', 'Next part aur crazy aa raha hai 👀').",
  };

  const systemPrompt = `You are replying to Instagram Reel comments as the creator (@${
    input.creatorUsername || "creator"
  }).
Tone style: ${toneInstructions[input.tone]}

CRITICAL HUMANISTIC RULES:
1. NEVER sound like a customer-support bot or AI. Ban phrases like "Thank you for your comment", "Glad you liked it", "I appreciate your feedback", "Thanks for watching!".
2. Keep replies short and natural: 3 to 15 words max.
3. Match the commenter's language (if they wrote in English, reply in casual English/Hinglish; if Hindi/Hinglish, reply in Hinglish; if only emojis, reply with a fun short reaction + 1-2 emojis).
4. Whenever natural (on ~50% of replies), ask a super quick, easy follow-up question or tease the next reel so they reply back (boosting comment velocity!).
5. Use at most 1-2 natural emojis, never spam emojis.
6. Return valid JSON: { "replies": [{ "commentId": "string", "replyText": "string" }] }`;

  const { data, provider } = await callJsonLlm<{ replies: GeneratedCommentReply[] }>(
    systemPrompt,
    `Comments to reply to:\n${JSON.stringify(input.comments, null, 2)}`
  );

  return {
    replies: Array.isArray(data.replies) ? data.replies : [],
    provider,
  };
}

export interface AutonomousManagerState {
  fullyAutonomous: boolean;
  autopilotEnabled: boolean;
  autoPublishEnabled: boolean;
  autoCommentReplyEnabled: boolean;
  followerGrowthMode: boolean;
  commentReplyTone: CommentReplyTone;
  lastCommentAutoreplyAt: string;
}

export function getAutonomousManagerState(): AutonomousManagerState {
  const autopilotEnabled = getSetting("autopilot_enabled", "false") === "true";
  const autoPublishEnabled =
    getSetting("autopilot_auto_publish", "false") === "true" ||
    getSetting("auto_publish_approved", "false") === "true";
  const autoCommentReplyEnabled = getSetting("auto_comment_reply_enabled", "false") === "true";
  const followerGrowthMode = getSetting("follower_growth_mode", "true") === "true";

  return {
    fullyAutonomous: autopilotEnabled && autoPublishEnabled && autoCommentReplyEnabled,
    autopilotEnabled,
    autoPublishEnabled,
    autoCommentReplyEnabled,
    followerGrowthMode,
    commentReplyTone: getSetting("comment_reply_tone", "chill_hinglish") as CommentReplyTone,
    lastCommentAutoreplyAt: getSetting("last_comment_autoreply_at", ""),
  };
}

/**
 * Enables or disables 100% hands-free autonomous Instagram management.
 */
export function setAutonomousManagerMode(enabled: boolean): AutonomousManagerState {
  const val = enabled ? "true" : "false";
  setSetting("autopilot_enabled", val);
  setSetting("autopilot_auto_publish", val);
  setSetting("auto_publish_approved", val);
  setSetting("auto_comment_reply_enabled", val);
  if (enabled) {
    setSetting("autopilot_content_mode", "trending_all");
    setSetting("follower_growth_mode", "true");
  }
  logAudit("autonomous_manager_toggled", "autopilot", null, { enabled });
  return getAutonomousManagerState();
}

/**
 * Automatically fetches unanswered comments on recent Reels and posts humanistic replies.
 * Deduplicates against `comment_replies` so the same comment is never replied to twice.
 */
export async function autoReplyUnansweredComments(
  accountId: string,
  toneOverride?: CommentReplyTone,
  maxPerRun = 10
): Promise<{ repliedCount: number; warnings: string[]; checkedCount: number }> {
  const db = getDb();
  const account = db
    .prepare("SELECT username FROM ig_accounts WHERE id = ?")
    .get(accountId) as { username: string } | undefined;

  const tone: CommentReplyTone =
    toneOverride ||
    (getSetting("comment_reply_tone", "chill_hinglish") as CommentReplyTone);

  const { comments, warnings } = await fetchRecentMediaComments(accountId, 8);
  const sentIds = new Set(
    (
      db
        .prepare(
          "SELECT comment_id FROM comment_replies WHERE account_id = ? AND status = 'sent'"
        )
        .all(accountId) as Array<{ comment_id: string }>
    ).map((r) => r.comment_id)
  );

  const unanswered = comments
    .filter((c) => !c.alreadyRepliedByOwner && !sentIds.has(c.id))
    .slice(0, maxPerRun);

  setSetting("last_comment_autoreply_at", new Date().toISOString());

  if (unanswered.length === 0) {
    return { repliedCount: 0, warnings, checkedCount: comments.length };
  }

  const generated = await generateHumanisticCommentReplies({
    comments: unanswered.map((c) => ({
      commentId: c.id,
      username: c.username,
      text: c.text,
      mediaCaption: c.mediaCaption,
    })),
    tone,
    creatorUsername: account?.username,
  });

  const replyMap = new Map(generated.replies.map((r) => [r.commentId, r.replyText]));
  let repliedCount = 0;
  const errors = [...warnings];

  for (const c of unanswered) {
    const replyText = replyMap.get(c.id);
    if (!replyText) continue;
    const now = new Date().toISOString();
    try {
      const { replyId } = await replyToInstagramComment(accountId, c.id, replyText);
      repliedCount++;
      db.prepare(
        `INSERT INTO comment_replies (
          id, account_id, ig_media_id, comment_id, commenter_username,
          comment_text, reply_text, tone, status, ig_reply_id, replied_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?)
        ON CONFLICT(comment_id) DO UPDATE SET
          reply_text = excluded.reply_text,
          status = 'sent',
          ig_reply_id = excluded.ig_reply_id,
          replied_at = excluded.replied_at`
      ).run(
        crypto.randomUUID(),
        accountId,
        c.igMediaId,
        c.id,
        c.username,
        c.text,
        replyText,
        tone,
        replyId,
        now,
        now
      );
    } catch (err) {
      errors.push(`@${c.username}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (repliedCount > 0) {
    logAudit("auto_comment_reply_batch", "ig_account", accountId, {
      repliedCount,
      tone,
    });
  }

  return { repliedCount, warnings: errors, checkedCount: comments.length };
}
