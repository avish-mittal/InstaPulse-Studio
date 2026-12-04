import { NextRequest, NextResponse } from "next/server";
import { getSetting } from "@/lib/db";
import { createOAuthAuthorizationUrl } from "@/lib/instagram-api";
import type { AuthMode } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { provider?: AuthMode };
    const provider: AuthMode =
      body.provider === "facebook_graph" ? "facebook_graph" : "instagram_login";

    const origin =
      req.headers.get("origin") ||
      getSetting("app_base_url", "https://insta-pulse-studio.vercel.app");

    const { url } = createOAuthAuthorizationUrl(provider, origin);
    return NextResponse.json({ url });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "OAuth initialization failed" },
      { status: 400 }
    );
  }
}
