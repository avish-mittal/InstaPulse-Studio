import { NextResponse } from "next/server";
import {
  getDb,
  getSetting,
  resolveDefaultAppUrl,
  resolvePublicMediaBaseUrl,
} from "@/lib/db";
import {
  ensureAccountBootstrappedFromEnv,
  getActiveAccount,
} from "@/lib/instagram-api";
import { ensureSchedulerStarted } from "@/lib/scheduler";
import { DATA_DIR } from "@/lib/storage";

export async function GET() {
  ensureSchedulerStarted();
  getDb();
  const activeAccount =
    getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
  return NextResponse.json({
    ok: true,
    timestamp: new Date().toISOString(),
    isVercel: process.env.VERCEL === "1",
    dataDir: DATA_DIR,
    appBaseUrl: getSetting("app_base_url", resolveDefaultAppUrl()),
    publicMediaBaseUrl: resolvePublicMediaBaseUrl(),
    hasIgEnv: Boolean(process.env.IG_ACCESS_TOKEN?.trim()),
    hasGeminiEnv: Boolean(process.env.GEMINI_API_KEY?.trim()),
    envBootstrapError: getSetting("env_bootstrap_error", "") || null,
    connected: Boolean(activeAccount),
    username: activeAccount?.username || null,
  });
}
