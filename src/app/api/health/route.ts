import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { ensureSchedulerStarted } from "@/lib/scheduler";
import { getActiveAccount } from "@/lib/instagram-api";

export async function GET() {
  ensureSchedulerStarted();
  getDb();
  const activeAccount = getActiveAccount();
  return NextResponse.json({
    ok: true,
    timestamp: new Date().toISOString(),
    connected: Boolean(activeAccount),
    username: activeAccount?.username || null,
  });
}
