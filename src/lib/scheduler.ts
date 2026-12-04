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

    // 1. Auto-publish ONLY items explicitly approved by the user (if auto_publish_approved is enabled)
    const autoPublishApproved = getSetting("auto_publish_approved", "false") === "true";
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

      // 3. Recurring AI Auto-Pilot (generates, renders, and queues Reels for approval automatically)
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

        const lastRunMs = ap.lastRunAt ? new Date(ap.lastRunAt).getTime() : 0;
        const intervalDue = now - lastRunMs >= ap.intervalHours * 3600 * 1000;

        if (queuedCount < ap.targetQueue && intervalDue) {
          await runAutopilotCycle().catch(() => {});
        }
      }
    }
  } finally {
    globalThis.__instapulseSchedulerBusy = false;
  }
}
