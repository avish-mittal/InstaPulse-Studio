import { NextResponse } from "next/server";
import { getDb, getSetting } from "@/lib/db";
import { getActiveAccount } from "@/lib/instagram-api";
import { ensureSchedulerStarted } from "@/lib/scheduler";
import { DATA_DIR } from "@/lib/storage";

export async function GET() {
  ensureSchedulerStarted();
  getDb();
  const activeAccount = getActiveAccount();
  return NextResponse.json({
    ok: true,
    timestamp: new Date().toISOString(),
    isVercel: process.env.VERCEL === "1",
    dataDir: DATA_DIR,
    appBaseUrl: getSetting("app_base_url", "https://insta-pulse-studio.vercel.app"),
    connected: Boolean(activeAccount),
    username: activeAccount?.username || null,
  });
}
