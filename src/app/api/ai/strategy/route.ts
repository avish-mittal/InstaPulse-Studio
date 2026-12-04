import { NextResponse } from "next/server";
import { generateGrowthStrategy } from "@/lib/ai-engine";
import { getDb } from "@/lib/db";
import { ensureAccountBootstrappedFromEnv, getActiveAccount } from "@/lib/instagram-api";

export async function GET() {
  const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
  if (!account) {
    return NextResponse.json({ reports: [] });
  }
  const rows = getDb()
    .prepare("SELECT * FROM strategy_reports WHERE account_id = ? ORDER BY created_at DESC LIMIT 10")
    .all(account.id) as Array<Record<string, unknown>>;

  return NextResponse.json({
    reports: rows.map((r) => ({
      ...r,
      content_pillars: JSON.parse(String(r.content_pillars_json || "[]")),
      viral_ideas: JSON.parse(String(r.viral_ideas_json || "[]")),
      best_posting_times: JSON.parse(String(r.best_posting_times_json || "{}")),
      growth_recommendations: JSON.parse(String(r.growth_recommendations_json || "[]")),
    })),
  });
}

export async function POST() {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json(
        { error: "Connect your Instagram account first so AI strategy is grounded in real data." },
        { status: 400 }
      );
    }
    const report = await generateGrowthStrategy(account.id);
    return NextResponse.json({ ok: true, report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate growth strategy" },
      { status: 400 }
    );
  }
}
