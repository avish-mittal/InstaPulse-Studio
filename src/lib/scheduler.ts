import {
  autoReplyUnansweredComments,
  generateSmartAccountManagerReport,
  getLatestSmartManagerReport,
} from "./ai-manager";
import { getAutopilotStatus, runAutopilotCycle } from "./autopilot";
import { getDb, getSetting, logAudit } from "./db";
import {
  getActiveAccount,
  publishReelToInstagram,
  syncAccountAnalytics,
} from "./instagram-api";

declare global {
  var __instapulseSchedulerStarted: boolean | undefined;
  var __instapulseSchedulerBusy: boolean | undefined;
}

export function ensureSchedulerStarted(): void {
  if (globalThis.__instapulseSchedulerStarted) return;
  globalThis.__instapulseSchedulerStarted = true;

  // Run first light check 15s after boot, then every 60s
  setTimeout(() => {
    void runScheduledPublishTick();
  }, 15_000);

  setInterval(() => {
    void runScheduledPublishTick();
  }, 60_000);
}

export async function runScheduledPublishTick(): Promise<void> {
  if (globalThis.__instapulseSchedulerBusy) return;
  globalThis.__instapulseSchedulerBusy = true;

  try {
    const db = getDb();
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    // 1. Auto-publish approved due items when either auto_publish_approved OR hands-free autopilot_auto_publish is enabled
    const autoPublishApproved =
      getSetting("auto_publish_approved", "false") === "true" ||
      getSetting("autopilot_auto_publish", "false") === "true";
    if (autoPublishApproved) {
      const dueItems = db
        .prepare(
          `SELECT id, title FROM calendar_items
           WHERE publish_status = 'scheduled'
             AND approval_status = 'approved'
             AND scheduled_at <= ?
           ORDER BY scheduled_at ASC
           LIMIT 2`
        )
        .all(nowIso) as Array<{ id: string; title: string }>;

      for (const item of dueItems) {
        try {
          logAudit("scheduler_auto_publish_start", "calendar_item", item.id, {
            title: item.title,
          });
          await publishReelToInstagram(item.id);
        } catch (err) {
          logAudit("scheduler_auto_publish_error", "calendar_item", item.id, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    // 2. Periodic Analytics Sync (every analytics_sync_interval_hours, default 6h)
    const activeAccount = getActiveAccount();
    if (activeAccount) {
      const syncHours = Number(getSetting("analytics_sync_interval_hours", "6")) || 6;
      const lastSyncMs = activeAccount.last_synced_at
        ? new Date(activeAccount.last_synced_at).getTime()
        : 0;
      if (now - lastSyncMs >= syncHours * 3600 * 1000) {
        await syncAccountAnalytics(activeAccount.id).catch(() => {});
      }

      // 3. Recurring 24h AI Auto-Pilot (waits 24h after last run/publish, audits past analytics, produces & publishes next Reel)
      const ap = getAutopilotStatus();
      if (ap.enabled && !ap.running) {
        const queuedCount = (
          db
            .prepare(
              `SELECT COUNT(*) as c FROM calendar_items
               WHERE account_id = ? AND publish_status = 'scheduled' AND approval_status != 'rejected'`
            )
            .get(activeAccount.id) as { c: number }
        ).c;

        const lastPublishedRow = db
          .prepare(
            `SELECT published_at FROM calendar_items
             WHERE account_id = ? AND publish_status = 'published' AND published_at IS NOT NULL
             ORDER BY published_at DESC LIMIT 1`
          )
          .get(activeAccount.id) as { published_at: string } | undefined;

        const lastRunMs = ap.lastRunAt ? new Date(ap.lastRunAt).getTime() : 0;
        const lastPubMs = lastPublishedRow?.published_at
          ? new Date(lastPublishedRow.published_at).getTime()
          : 0;
        const latestActivityMs = Math.max(lastRunMs, lastPubMs);
        const queueEmptyAndReady =
          queuedCount === 0 && (ap.lastStatus !== "completed" || now - lastRunMs >= 2 * 3600 * 1000);
        const intervalDue =
          queueEmptyAndReady || now - latestActivityMs >= ap.intervalHours * 3600 * 1000;

        if ((ap.autoPublish || queuedCount < ap.targetQueue) && intervalDue) {
          await runAutopilotCycle().catch(() => {});
        }
      }

      // 4. Autonomous Humanistic Comment Auto-Responder (every 15 mins when enabled)
      const autoCommentReply = getSetting("auto_comment_reply_enabled", "false") === "true";
      if (autoCommentReply) {
        const lastReplyAt = getSetting("last_comment_autoreply_at", "");
        const lastReplyMs = lastReplyAt ? new Date(lastReplyAt).getTime() : 0;
        if (now - lastReplyMs >= 15 * 60 * 1000) {
          await autoReplyUnansweredComments(activeAccount.id).catch(() => {});
        }
      }

      // 5. Refresh 24h Breakout Niche Radar once every 24h when Auto-Pilot is active
      if (ap.enabled) {
        const latestReport = getLatestSmartManagerReport(activeAccount.id);
        const reportAgeMs = latestReport?.createdAt
          ? now - new Date(latestReport.createdAt).getTime()
          : Infinity;
        if (reportAgeMs >= 24 * 3600 * 1000) {
          await generateSmartAccountManagerReport(activeAccount.id).catch(() => {});
        }
      }
    }
  } finally {
    globalThis.__instapulseSchedulerBusy = false;
  }
}
