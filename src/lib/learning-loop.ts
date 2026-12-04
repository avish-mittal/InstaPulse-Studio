import crypto from "node:crypto";
import { getDb, getVaultSecret, logAudit } from "./db";
import { callJsonLlm } from "./ai-engine";

export interface ReelLearningEntry {
  id: string;
  igMediaId: string | null;
  calendarItemId: string | null;
  title: string;
  topic: string;
  hookUsed: string;
  views: number;
  reach: number;
  saved: number;
  shares: number;
  avgWatchTimeMs: number;
  engagementRate: number;
  whatWorked: string;
  avoidNextTime: string[];
  nextReelDirectives: string;
  createdAt: string;
}

export function getRecentLearningMemory(accountId: string, limit = 5): ReelLearningEntry[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, ig_media_id, calendar_item_id, title, topic, hook_used,
              views, reach, saved, shares, avg_watch_time_ms, engagement_rate,
              what_worked, avoid_next_time_json, next_reel_directives, created_at
       FROM reel_learnings
       WHERE account_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(accountId, limit) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    let avoid: string[] = [];
    try {
      avoid = JSON.parse(String(r.avoid_next_time_json || "[]"));
    } catch {
      avoid = [];
    }
    return {
      id: String(r.id),
      igMediaId: r.ig_media_id ? String(r.ig_media_id) : null,
      calendarItemId: r.calendar_item_id ? String(r.calendar_item_id) : null,
      title: String(r.title || "Past Reel"),
      topic: String(r.topic || ""),
      hookUsed: String(r.hook_used || ""),
      views: Number(r.views || 0),
      reach: Number(r.reach || 0),
      saved: Number(r.saved || 0),
      shares: Number(r.shares || 0),
      avgWatchTimeMs: Number(r.avg_watch_time_ms || 0),
      engagementRate: Number(r.engagement_rate || 0),
      whatWorked: String(r.what_worked || ""),
      avoidNextTime: Array.isArray(avoid) ? avoid.map(String) : [],
      nextReelDirectives: String(r.next_reel_directives || ""),
      createdAt: String(r.created_at),
    };
  });
}

function deriveHeuristicLearning(
  latest: {
    caption: string | null;
    views: number;
    reach: number;
    saved: number;
    shares: number;
    avg_watch_time_ms: number;
    engagement_rate: number;
  },
  avgViews: number,
  avgEngRate: number
): {
  whatWorked: string;
  avoidNextTime: string[];
  nextReelDirectives: string;
} {
  const watchSec = latest.avg_watch_time_ms > 0 ? latest.avg_watch_time_ms / 1000 : 0;
  const underperformedViews = avgViews > 0 && latest.views < avgViews * 0.8;
  const underperformedEng = avgEngRate > 0 && latest.engagement_rate < avgEngRate * 0.85;
  const lowSaves = latest.reach > 50 && latest.saved === 0;

  const avoid: string[] = [];
  if (watchSec > 0 && watchSec < 5) {
    avoid.push("Slow intro hooks (>2.5s) — pichli reel mein early drop-off tha.");
  }
  if (underperformedViews) {
    avoid.push("Same topic framing repeat mat karo — pichli reel ke views account average se kam rahe.");
  }
  if (lowSaves || underperformedEng) {
    avoid.push("Generic end lines avoid karo — next reel mein sharp 'Save this rule' actionable takeaway rakho.");
  }
  if (avoid.length === 0) {
    avoid.push("Bina clear contrast ya real number ke generic claims avoid karo.");
  }

  return {
    whatWorked:
      latest.engagement_rate >= avgEngRate
        ? `Strong audience response (${latest.engagement_rate}% engagement, ${latest.views} views). Keep tight Hinglish pacing.`
        : `Baseline delivery recorded (${latest.views} views, ${latest.saved} saves). Need stronger first 2s curiosity gap.`,
    avoidNextTime: avoid,
    nextReelDirectives:
      "First 2 seconds mein exact number/tension dikhao, har scene mein visual change rakho, aur ending mein clear save/comment prompt do.",
  };
}

export async function analyzePastReelsAndExtractLearnings(
  accountId: string
): Promise<ReelLearningEntry | null> {
  const db = getDb();

  // Check newest published calendar item (ideally after ~20h+ soak, or newest synced IG Reel not yet analyzed)
  const latestPublished = db
    .prepare(
      `SELECT id, title, caption, ig_published_media_id, published_at, project_id
       FROM calendar_items
       WHERE account_id = ? AND publish_status = 'published' AND ig_published_media_id IS NOT NULL
       ORDER BY published_at DESC LIMIT 1`
    )
    .get(accountId) as
    | {
        id: string;
        title: string;
        caption: string;
        ig_published_media_id: string;
        published_at: string;
        project_id: string | null;
      }
    | undefined;

  const mediaRows = db
    .prepare(
      `SELECT ig_media_id, caption, media_product_type, views, reach, saved, shares,
              like_count, comments_count, avg_watch_time_ms, engagement_rate, timestamp
       FROM ig_media
       WHERE account_id = ?
       ORDER BY timestamp DESC
       LIMIT 12`
    )
    .all(accountId) as Array<{
    ig_media_id: string;
    caption: string | null;
    media_product_type: string | null;
    views: number;
    reach: number;
    saved: number;
    shares: number;
    like_count: number;
    comments_count: number;
    avg_watch_time_ms: number;
    engagement_rate: number;
    timestamp: string | null;
  }>;

  if (mediaRows.length === 0) {
    return null;
  }

  const targetMedia =
    (latestPublished?.ig_published_media_id
      ? mediaRows.find((m) => m.ig_media_id === latestPublished.ig_published_media_id)
      : undefined) || mediaRows[0];

  // Skip re-analyzing the exact same media ID with identical views+saves within 18 hours
  const existing = db
    .prepare(
      `SELECT id, views, saved, created_at FROM reel_learnings
       WHERE account_id = ? AND ig_media_id = ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(accountId, targetMedia.ig_media_id) as
    | { id: string; views: number; saved: number; created_at: string }
    | undefined;

  if (
    existing &&
    existing.views === targetMedia.views &&
    existing.saved === targetMedia.saved &&
    Date.now() - new Date(existing.created_at).getTime() < 18 * 3600 * 1000
  ) {
    return getRecentLearningMemory(accountId, 1)[0] || null;
  }

  const avgViews =
    mediaRows.reduce((s, r) => s + (r.views || 0), 0) / Math.max(1, mediaRows.length);
  const avgEng =
    mediaRows.reduce((s, r) => s + (r.engagement_rate || 0), 0) / Math.max(1, mediaRows.length);

  let projectMeta: { topic?: string; hook?: string; title?: string } = {};
  if (latestPublished?.project_id) {
    const p = db
      .prepare("SELECT title, topic, hook FROM reel_projects WHERE id = ?")
      .get(latestPublished.project_id) as
      | { title?: string; topic?: string; hook?: string }
      | undefined;
    if (p) projectMeta = p;
  }

  let learned = deriveHeuristicLearning(targetMedia, avgViews, avgEng);

  const hasAiKey =
    Boolean(getVaultSecret("gemini_api_key", "GEMINI_API_KEY")) ||
    Boolean(getVaultSecret("openai_api_key", "OPENAI_API_KEY"));
  if (hasAiKey) {
    try {
      const prompt = `Analyze this creator's latest published Instagram Reel metrics versus their historical baseline, strictly using ONLY the numbers below (never invent metrics).
Identify specifically:
1. What worked well
2. What MUST NOT be repeated ("avoidNextTime" — concrete hook, pacing, visual, topic, or CTA mistakes to avoid in the next Reel)
3. Concrete improvement directives for the very next Reel in natural Hinglish.

Latest Reel Data:
${JSON.stringify(
  {
    title: projectMeta.title || latestPublished?.title || (targetMedia.caption || "").slice(0, 80),
    hook: projectMeta.hook || "",
    caption: targetMedia.caption || "",
    views: targetMedia.views,
    reach: targetMedia.reach,
    likes: targetMedia.like_count,
    comments: targetMedia.comments_count,
    saved: targetMedia.saved,
    shares: targetMedia.shares,
    avgWatchTimeSec:
      targetMedia.avg_watch_time_ms > 0
        ? Number((targetMedia.avg_watch_time_ms / 1000).toFixed(1))
        : 0,
    engagementRate: targetMedia.engagement_rate,
    accountAvgViews: Math.round(avgViews),
    accountAvgEngagementRate: Number(avgEng.toFixed(2)),
  },
  null,
  2
)}

Return valid JSON only:
{
  "whatWorked": "string (1-2 concise Hinglish sentences)",
  "avoidNextTime": ["3 to 4 concrete things NOT to repeat in the next Reel"],
  "nextReelDirectives": "string (specific tactical upgrade for next Reel's hook, visuals, and CTA)"
}`;

      const { data: parsed } = await callJsonLlm<{
        whatWorked?: string;
        avoidNextTime?: string[];
        nextReelDirectives?: string;
      }>(
        "You are a data-driven Instagram Reels post-mortem analyst. Return strict JSON.",
        prompt
      );
      if (parsed.whatWorked && Array.isArray(parsed.avoidNextTime) && parsed.avoidNextTime.length > 0) {
        learned = {
          whatWorked: parsed.whatWorked,
          avoidNextTime: parsed.avoidNextTime.slice(0, 5).map(String),
          nextReelDirectives: parsed.nextReelDirectives || learned.nextReelDirectives,
        };
      }
    } catch {
      // Fall back cleanly to deterministic heuristic post-mortem
    }
  }

  const entryId = crypto.randomUUID();
  const now = new Date().toISOString();
  const title =
    projectMeta.title ||
    latestPublished?.title ||
    (targetMedia.caption ? targetMedia.caption.slice(0, 70) : "Synced Instagram Post");

  db.prepare(
    `INSERT INTO reel_learnings (
      id, account_id, ig_media_id, calendar_item_id, title, topic, hook_used,
      views, reach, saved, shares, avg_watch_time_ms, engagement_rate,
      what_worked, avoid_next_time_json, next_reel_directives, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entryId,
    accountId,
    targetMedia.ig_media_id,
    latestPublished?.id || null,
    title,
    projectMeta.topic || "",
    projectMeta.hook || "",
    targetMedia.views || 0,
    targetMedia.reach || 0,
    targetMedia.saved || 0,
    targetMedia.shares || 0,
    targetMedia.avg_watch_time_ms || 0,
    targetMedia.engagement_rate || 0,
    learned.whatWorked,
    JSON.stringify(learned.avoidNextTime),
    learned.nextReelDirectives,
    now
  );

  logAudit("reel_postmortem_learned", "reel_learning", entryId, {
    igMediaId: targetMedia.ig_media_id,
    views: targetMedia.views,
    engagementRate: targetMedia.engagement_rate,
    avoidCount: learned.avoidNextTime.length,
  });

  return {
    id: entryId,
    igMediaId: targetMedia.ig_media_id,
    calendarItemId: latestPublished?.id || null,
    title,
    topic: projectMeta.topic || "",
    hookUsed: projectMeta.hook || "",
    views: targetMedia.views || 0,
    reach: targetMedia.reach || 0,
    saved: targetMedia.saved || 0,
    shares: targetMedia.shares || 0,
    avgWatchTimeMs: targetMedia.avg_watch_time_ms || 0,
    engagementRate: targetMedia.engagement_rate || 0,
    whatWorked: learned.whatWorked,
    avoidNextTime: learned.avoidNextTime,
    nextReelDirectives: learned.nextReelDirectives,
    createdAt: now,
  };
}
