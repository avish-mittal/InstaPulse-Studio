import { NextResponse } from "next/server";
import {
  computeAccountBottlenecks,
  generateSmartAccountManagerReport,
  getLatestSmartManagerReport,
} from "@/lib/ai-manager";
import { ensureAccountBootstrappedFromEnv, getActiveAccount } from "@/lib/instagram-api";
import { fetchLiveIndiaTrends } from "@/lib/trend-discovery";

export async function GET() {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json({
        account: null,
        bottlenecks: null,
        report: null,
        liveTrends: await fetchLiveIndiaTrends(),
      });
    }

    const bottlenecks = computeAccountBottlenecks(account.id);
    const report = getLatestSmartManagerReport(account.id);
    const liveTrends = await fetchLiveIndiaTrends();

    return NextResponse.json({
      account: {
        id: account.id,
        username: account.username,
        followers_count: account.followers_count,
      },
      bottlenecks,
      report,
      liveTrends,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load AI Manager data" },
      { status: 500 }
    );
  }
}

export async function POST() {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json(
        { error: "Connect your Instagram account first so AI Manager can analyze real metrics." },
        { status: 400 }
      );
    }

    const report = await generateSmartAccountManagerReport(account.id);
    const bottlenecks = computeAccountBottlenecks(account.id);

    return NextResponse.json({
      ok: true,
      report,
      bottlenecks,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate AI Manager report" },
      { status: 400 }
    );
  }
}
