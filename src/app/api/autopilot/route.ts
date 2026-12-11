import { spawnSync } from "node:child_process";
import { NextRequest, NextResponse } from "next/server";
import { getAutopilotStatus, resetAutopilotState, runAutopilotCycle } from "@/lib/autopilot";
import { setSetting } from "@/lib/db";
import { ensureAccountBootstrappedFromEnv } from "@/lib/instagram-api";
import { ensureSchedulerStarted } from "@/lib/scheduler";

export const maxDuration = 300;

function hasFfmpegBinary(): boolean {
  const check = spawnSync("ffmpeg", ["-version"], { windowsHide: true, timeout: 4000 });
  return check.status === 0;
}

export async function GET() {
  ensureSchedulerStarted();
  await ensureAccountBootstrappedFromEnv();
  return NextResponse.json({ autopilot: getAutopilotStatus() });
}

export async function POST(req: NextRequest) {
  ensureSchedulerStarted();
  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: "run_now" | "update_config" | "reset";
      enabled?: boolean;
      autoPublish?: boolean;
      contentMode?: "trending_all" | "niche";
      intervalHours?: number;
      targetQueue?: number;
    };

    if (body.action === "reset") {
      return NextResponse.json({ ok: true, autopilot: resetAutopilotState() });
    }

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
      if (body.contentMode === "trending_all" || body.contentMode === "niche") {
        setSetting("autopilot_content_mode", body.contentMode);
      }
      if (typeof body.intervalHours === "number" && body.intervalHours >= 1) {
        setSetting("autopilot_interval_hours", String(Math.round(body.intervalHours)));
      }
      if (typeof body.targetQueue === "number" && body.targetQueue >= 1) {
        setSetting("autopilot_target_queue", String(Math.round(body.targetQueue)));
      }
      return NextResponse.json({ ok: true, autopilot: getAutopilotStatus() });
    }

    if (process.env.VERCEL === "1" && !hasFfmpegBinary()) {
      return NextResponse.json(
        {
          error:
            "Vercel Serverless does not include FFmpeg or persistent shared storage to render 1080×1920 MP4 Reels. Deploy this repo on Render (via render.yaml) or Railway (via Dockerfile) with persistent /app/data disk so Auto-Pilot renders & posts automatically every 24h.",
        },
        { status: 400 }
      );
    }

    const current = getAutopilotStatus();
    if (current.running) {
      return NextResponse.json({ ok: true, alreadyRunning: true, autopilot: current });
    }

    await ensureAccountBootstrappedFromEnv();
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
