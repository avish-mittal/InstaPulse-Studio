import { NextResponse } from "next/server";
import {
  ensureAccountBootstrappedFromEnv,
  getActiveAccount,
  syncAccountAnalytics,
} from "@/lib/instagram-api";

export async function POST() {
  try {
    const account = getActiveAccount() || (await ensureAccountBootstrappedFromEnv());
    if (!account) {
      return NextResponse.json(
        { error: "Connect your Instagram account first via Settings." },
        { status: 400 }
      );
    }
    const result = await syncAccountAnalytics(account.id);
    return NextResponse.json({
      ok: true,
      account: getActiveAccount(),
      ...result,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Instagram sync failed" },
      { status: 400 }
    );
  }
}
