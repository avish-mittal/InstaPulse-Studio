import { NextResponse } from "next/server";
import { getDb, getSetting } from "@/lib/db";
import {
  computeBestPostingTimes,
  ensureAccountBootstrappedFromEnv,
  getActiveAccount,
} from "@/lib/instagram-api";
import { getRecentLearningMemory } from "@/lib/learning-loop";
import { ensureSchedulerStarted } from "@/lib/scheduler";

export async function GET() {
  ensureSchedulerStarted();
  const db = getDb();
  const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());

  if (!account) {
    const projectsCount = (
      db.prepare("SELECT COUNT(*) as c FROM reel_projects").get() as { c: number }
    ).c;
    const calendarCount = (
      db.prepare("SELECT COUNT(*) as c FROM calendar_items").get() as { c: number }
    ).c;

    return NextResponse.json({
      connected: false,
      account: null,
      latestInsights: null,
      media: [],
      bestPostingTimes: { insufficientData: true, totalAnalyzedPosts: 0, slots: [] },
      latestStrategy: null,
      competitorsCount: 0,
      projectsCount,
      calendarStats: { total: calendarCount, pendingApproval: 0, approved: 0, published: 0 },
      requireApproval: getSetting("require_approval_before_publish", "true") !== "false",
    });
  }

  const latestInsights = db
    .prepare(
      "SELECT * FROM ig_insights_snapshots WHERE account_id = ? ORDER BY created_at DESC LIMIT 1"
    )
    .get(account.id) as Record<string, unknown> | undefined;

  const media = db
    .prepare("SELECT * FROM ig_media WHERE account_id = ? ORDER BY timestamp DESC LIMIT 30")
    .all(account.id) as Array<Record<string, unknown>>;

  const latestStrategy = db
    .prepare("SELECT * FROM strategy_reports WHERE account_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(account.id) as Record<string, unknown> | undefined;

  const competitorsCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM competitors WHERE account_id = ?")
      .get(account.id) as { c: number }
  ).c;

  const projectsCount = (
    db.prepare("SELECT COUNT(*) as c FROM reel_projects").get() as { c: number }
  ).c;

  const calendarRows = db
    .prepare("SELECT approval_status, publish_status FROM calendar_items WHERE account_id = ?")
    .all(account.id) as Array<{ approval_status: string; publish_status: string }>;

  const auditLogs = db
    .prepare("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 12")
    .all() as Array<Record<string, unknown>>;

  return NextResponse.json({
    connected: true,
    account,
    latestInsights: latestInsights
      ? {
          ...latestInsights,
          demographics: latestInsights.demographics_json
            ? JSON.parse(String(latestInsights.demographics_json))
            : {},
        }
      : null,
    media,
    bestPostingTimes: computeBestPostingTimes(account.id),
    latestStrategy: latestStrategy
      ? {
          ...latestStrategy,
          content_pillars: JSON.parse(String(latestStrategy.content_pillars_json || "[]")),
          viral_ideas: JSON.parse(String(latestStrategy.viral_ideas_json || "[]")),
          growth_recommendations: JSON.parse(
            String(latestStrategy.growth_recommendations_json || "[]")
          ),
        }
      : null,
    competitorsCount,
    projectsCount,
    calendarStats: {
      total: calendarRows.length,
      pendingApproval: calendarRows.filter((r) => r.approval_status === "pending_approval").length,
      approved: calendarRows.filter(
        (r) => r.approval_status === "approved" && r.publish_status !== "published"
      ).length,
      published: calendarRows.filter((r) => r.publish_status === "published").length,
    },
    auditLogs,
    learnings: getRecentLearningMemory(account.id, 5),
    requireApproval: getSetting("require_approval_before_publish", "true") !== "false",
  });
}
