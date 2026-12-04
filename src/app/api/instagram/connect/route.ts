import { NextRequest, NextResponse } from "next/server";
import { getDb, logAudit } from "@/lib/db";
import {
  connectWithDirectToken,
  getActiveAccount,
  syncAccountAnalytics,
} from "@/lib/instagram-api";
import type { AuthMode } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      accessToken?: string;
      authMode?: AuthMode;
      igUserId?: string;
      niche?: string;
      targetAudience?: string;
    };

    if (body.accessToken) {
      const mode: AuthMode =
        body.authMode === "instagram_login" ? "instagram_login" : "facebook_graph";
      const accounts = await connectWithDirectToken(body.accessToken, mode, body.igUserId);
      let syncResult = null;
      if (accounts[0]) {
        if (body.niche || body.targetAudience) {
          getDb()
            .prepare("UPDATE ig_accounts SET niche = ?, target_audience = ? WHERE id = ?")
            .run(body.niche || null, body.targetAudience || null, accounts[0].id);
        }
        syncResult = await syncAccountAnalytics(accounts[0].id).catch((e) => ({
          syncedMediaCount: 0,
          insightsWarnings: [e instanceof Error ? e.message : String(e)],
        }));
      }
      return NextResponse.json({
        account: getActiveAccount(),
        accountsCount: accounts.length,
        sync: syncResult,
      });
    }

    // Update niche/audience on active account
    const active = getActiveAccount();
    if (!active) {
      return NextResponse.json({ error: "No active Instagram account." }, { status: 400 });
    }
    getDb()
      .prepare("UPDATE ig_accounts SET niche = ?, target_audience = ? WHERE id = ?")
      .run(body.niche ?? active.niche, body.targetAudience ?? active.target_audience, active.id);
    logAudit("account_profile_updated", "ig_account", active.id, {
      niche: body.niche,
      targetAudience: body.targetAudience,
    });
    return NextResponse.json({ account: getActiveAccount() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to connect Instagram account" },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const active = getActiveAccount();
  if (active) {
    const db = getDb();
    db.prepare("DELETE FROM ig_accounts WHERE id = ?").run(active.id);
    logAudit("account_disconnected", "ig_account", active.id, {
      username: active.username,
    });
  }
  return NextResponse.json({ ok: true });
}
