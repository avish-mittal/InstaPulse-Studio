import { NextRequest, NextResponse } from "next/server";
import {
  autoReplyUnansweredComments,
  computeAccountBottlenecks,
  generateSmartAccountManagerReport,
  getAutonomousManagerState,
  getLatestSmartManagerReport,
  setAutonomousManagerMode,
} from "@/lib/ai-manager";
import { getAutopilotStatus, runAutopilotCycle } from "@/lib/autopilot";
import { resolvePublicMediaBaseUrl } from "@/lib/db";
import { ensureAccountBootstrappedFromEnv, getActiveAccount } from "@/lib/instagram-api";
import { fetchLiveIndiaTrends } from "@/lib/trend-discovery";

export async function GET() {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    const autonomous = getAutonomousManagerState();
    const autopilot = getAutopilotStatus();
    const publicMediaBase = resolvePublicMediaBaseUrl();

    if (!account) {
      return NextResponse.json({
        account: null,
        bottlenecks: null,
        report: null,
        liveTrends: await fetchLiveIndiaTrends(),
        autonomous,
        autopilot,
        publicMediaBaseConfigured: publicMediaBase.startsWith("https://"),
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
      autonomous,
      autopilot,
      publicMediaBaseConfigured: publicMediaBase.startsWith("https://"),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load AI Manager data" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: { action?: string; enabled?: boolean } = {};
    try {
      body = (await req.json()) as { action?: string; enabled?: boolean };
    } catch {
      body = {};
    }

    if (body.action === "toggle_autonomous") {
      const autonomous = setAutonomousManagerMode(Boolean(body.enabled));
      return NextResponse.json({
        ok: true,
        autonomous,
        autopilot: getAutopilotStatus(),
      });
    }

    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json(
        { error: "Connect your Instagram account first so AI Manager can analyze real metrics." },
        { status: 400 }
      );
    }

    if (body.action === "run_full_cycle") {
      const report = await generateSmartAccountManagerReport(account.id);
      const commentRes = await autoReplyUnansweredComments(account.id).catch((err) => ({
        repliedCount: 0,
        warnings: [err instanceof Error ? err.message : String(err)],
        checkedCount: 0,
      }));
      const autopilotResult = await runAutopilotCycle();
      return NextResponse.json({
        ok: true,
        report,
        bottlenecks: computeAccountBottlenecks(account.id),
        commentResult: commentRes,
        autopilotResult,
        autonomous: getAutonomousManagerState(),
        autopilot: getAutopilotStatus(),
      });
    }

    const report = await generateSmartAccountManagerReport(account.id);
    const bottlenecks = computeAccountBottlenecks(account.id);

    return NextResponse.json({
      ok: true,
      report,
      bottlenecks,
      autonomous: getAutonomousManagerState(),
      autopilot: getAutopilotStatus(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to run AI Manager action" },
      { status: 400 }
    );
  }
}
