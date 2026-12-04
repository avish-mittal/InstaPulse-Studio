import { NextRequest, NextResponse } from "next/server";
import { getAutopilotStatus, runAutopilotCycle } from "@/lib/autopilot";
import { setSetting } from "@/lib/db";
import { ensureSchedulerStarted } from "@/lib/scheduler";

export async function GET() {
  ensureSchedulerStarted();
  return NextResponse.json({ autopilot: getAutopilotStatus() });
}

export async function POST(req: NextRequest) {
  ensureSchedulerStarted();
  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: "run_now" | "update_config";
      enabled?: boolean;
      autoPublish?: boolean;
      intervalHours?: number;
      targetQueue?: number;
    };

    if (body.action === "update_config") {
      if (typeof body.enabled === "boolean") {
        setSetting("autopilot_enabled", body.enabled ? "true" : "false");
      }
      if (typeof body.autoPublish === "boolean") {
        setSetting("autopilot_auto_publish", body.autoPublish ? "true" : "false");
        if (body.autoPublish) {
          setSetting("auto_publish_approved", "true");
        }
      }
      if (typeof body.intervalHours === "number" && body.intervalHours >= 1) {
        setSetting("autopilot_interval_hours", String(Math.round(body.intervalHours)));
      }
      if (typeof body.targetQueue === "number" && body.targetQueue >= 1) {
        setSetting("autopilot_target_queue", String(Math.round(body.targetQueue)));
      }
      return NextResponse.json({ ok: true, autopilot: getAutopilotStatus() });
    }

    // Trigger full end-to-end Auto-Pilot cycle in background so browser can poll progress
    const current = getAutopilotStatus();
    if (current.running) {
      return NextResponse.json({ ok: true, alreadyRunning: true, autopilot: current });
    }

    void runAutopilotCycle().catch(() => {});
    return NextResponse.json({
      ok: true,
      started: true,
      autopilot: getAutopilotStatus(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Auto-Pilot failed" },
      { status: 400 }
    );
  }
}
