import { NextRequest, NextResponse } from "next/server";
import { maskSecret } from "@/lib/crypto";
import {
  getSetting,
  getVaultSecret,
  logAudit,
  resolveDefaultAppUrl,
  resolvePublicMediaBaseUrl,
  setSetting,
  setVaultSecret,
} from "@/lib/db";

const SECRET_KEYS = [
  { key: "meta_app_id", env: "META_APP_ID" },
  { key: "meta_app_secret", env: "META_APP_SECRET" },
  { key: "meta_login_config_id", env: "META_LOGIN_CONFIG_ID" },
  { key: "instagram_app_id", env: "INSTAGRAM_APP_ID" },
  { key: "instagram_app_secret", env: "INSTAGRAM_APP_SECRET" },
  { key: "gemini_api_key", env: "GEMINI_API_KEY" },
  { key: "openai_api_key", env: "OPENAI_API_KEY" },
  { key: "elevenlabs_api_key", env: "ELEVENLABS_API_KEY" },
  { key: "pexels_api_key", env: "PEXELS_API_KEY" },
  { key: "pixabay_api_key", env: "PIXABAY_API_KEY" },
] as const;

export async function GET(req: NextRequest) {
  const secrets: Record<string, { configured: boolean; masked: string }> = {};
  for (const item of SECRET_KEYS) {
    const val = getVaultSecret(item.key, item.env);
    secrets[item.key] = {
      configured: Boolean(val),
      masked: maskSecret(val),
    };
  }

  const reqOrigin = req.nextUrl?.origin;
  const envDefault = resolveDefaultAppUrl();
  const storedBase = getSetting("app_base_url", envDefault);
  const effectiveBase =
    reqOrigin && !reqOrigin.includes("localhost")
      ? reqOrigin
      : storedBase || envDefault;

  return NextResponse.json({
    secrets,
    settings: {
      require_approval_before_publish: getSetting("require_approval_before_publish", "true"),
      auto_publish_approved: getSetting("auto_publish_approved", "false"),
      autopilot_auto_publish: getSetting("autopilot_auto_publish", "false"),
      public_media_base_url: resolvePublicMediaBaseUrl() || effectiveBase,
      preferred_ai_provider: getSetting("preferred_ai_provider", "auto"),
      preferred_tts_provider: getSetting("preferred_tts_provider", "auto"),
      default_visual_style: getSetting("default_visual_style", "paper_cartoon_2d"),
      app_base_url: effectiveBase,
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      secrets?: Record<string, string>;
      settings?: Record<string, string>;
    };

    if (body.secrets) {
      for (const item of SECRET_KEYS) {
        if (typeof body.secrets[item.key] === "string") {
          const val = body.secrets[item.key].trim();
          if (val !== "__KEEP__") {
            setVaultSecret(item.key, val);
          }
        }
      }
    }

    if (body.settings) {
      const allowed = [
        "require_approval_before_publish",
        "auto_publish_approved",
        "autopilot_auto_publish",
        "public_media_base_url",
        "preferred_ai_provider",
        "preferred_tts_provider",
        "default_visual_style",
        "app_base_url",
      ];
      for (const key of allowed) {
        if (typeof body.settings[key] === "string") {
          setSetting(key, body.settings[key].trim());
        }
      }
    }

    logAudit("settings_updated", "settings", "global", {
      updatedSecrets: Object.keys(body.secrets || {}),
      updatedSettings: Object.keys(body.settings || {}),
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save settings" },
      { status: 400 }
    );
  }
}
