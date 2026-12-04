import { NextRequest, NextResponse } from "next/server";
import { getSetting } from "@/lib/db";
import { handleOAuthCallback, syncAccountAnalytics } from "@/lib/instagram-api";

export async function GET(req: NextRequest) {
  const base =
    req.nextUrl.origin || getSetting("app_base_url", "https://insta-pulse-studio.vercel.app");
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const errorDesc =
    req.nextUrl.searchParams.get("error_description") ||
    req.nextUrl.searchParams.get("error");

  if (errorDesc) {
    return NextResponse.redirect(
      `${base}/settings?oauth_error=${encodeURIComponent(errorDesc)}`
    );
  }

  if (!code || !state) {
    return NextResponse.redirect(
      `${base}/settings?oauth_error=${encodeURIComponent("Missing OAuth code or state")}`
    );
  }

  try {
    const accounts = await handleOAuthCallback(code, state);
    if (accounts[0]) {
      await syncAccountAnalytics(accounts[0].id).catch(() => {});
    }
    return NextResponse.redirect(`${base}/settings?connected=1`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "OAuth callback failed";
    return NextResponse.redirect(`${base}/settings?oauth_error=${encodeURIComponent(msg)}`);
  }
}
