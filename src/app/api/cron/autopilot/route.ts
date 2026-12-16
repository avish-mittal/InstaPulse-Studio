import { NextRequest, NextResponse } from "next/server";
import { getAutopilotStatus, runAutopilotCycle } from "@/lib/autopilot";
import { ensureAccountBootstrappedFromEnv } from "@/lib/instagram-api";
import { getRetentionPolicy, runMediaCleanup } from "@/lib/media-retention";
import { runScheduledPublishTick } from "@/lib/scheduler";

export const maxDuration = 300;

function isAuthorizedCron(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return true;
  const auth = req.headers.get("authorization") || "";
  return auth === `Bearer ${secret}`;
}

async function handleCron(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  }

  const force = req.nextUrl.searchParams.get("force") === "1";

  try {
    await ensureAccountBootstrappedFromEnv();
    await runScheduledPublishTick();
    const retention = getRetentionPolicy();
    const cleanup = retention.autoCleanupEnabled
      ? runMediaCleanup({ mode: "safe_temp_orphans" })
      : null;
    const ap = getAutopilotStatus();
    if (force && !ap.running) {
      const result = await runAutopilotCycle();
      return NextResponse.json({
        ok: true,
        mode: "forced",
        result,
        cleanup,
        autopilot: getAutopilotStatus(),
      });
    }
    return NextResponse.json({ ok: true, mode: "tick", cleanup, autopilot: ap });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return handleCron(req);
}

export async function POST(req: NextRequest) {
  return handleCron(req);
}
