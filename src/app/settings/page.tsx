"use client";

import React, { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { PillBadge, StatusAlert, ToggleSwitch } from "@/components/ui";
import {
  CheckCircle2,
  ExternalLink,
  HardDrive,
  KeyRound,
  Link2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";

interface SecretStatus {
  configured: boolean;
  masked: string;
}

export default function SettingsPage() {
  const [secretsStatus, setSecretsStatus] = useState<Record<string, SecretStatus>>({});
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({
    meta_app_id: "",
    meta_app_secret: "",
    meta_login_config_id: "",
    instagram_app_id: "",
    instagram_app_secret: "",
    gemini_api_key: "",
    pexels_api_key: "",
    pixabay_api_key: "",
    openai_api_key: "",
    elevenlabs_api_key: "",
  });

  const [settings, setSettings] = useState({
    require_approval_before_publish: "true",
    auto_publish_approved: "false",
    autopilot_auto_publish: "false",
    public_media_base_url: "",
    preferred_ai_provider: "auto",
    preferred_tts_provider: "auto",
    default_visual_style: "paper_cartoon_2d",
    media_auto_cleanup_enabled: "true",
    media_temp_max_age_hours: "24",
    media_orphan_grace_hours: "6",
    media_published_retention_days: "30",
    app_base_url: "https://instapulse-studio-production.up.railway.app",
  });

  const [activeTab, setActiveTab] = useState<"instagram" | "vault" | "policy" | "storage">("instagram");
  const [storageReport, setStorageReport] = useState<{
    totalFiles: number;
    totalBytes: number;
    protectedFiles: number;
    reclaimableSafeFiles: number;
    reclaimableSafeBytes: number;
    reclaimablePublishedFiles: number;
    reclaimablePublishedBytes: number;
    folders: Array<{
      folder: string;
      files: number;
      bytes: number;
      reclaimableTempFiles: number;
      reclaimableTempBytes: number;
      reclaimableOrphanFiles: number;
      reclaimableOrphanBytes: number;
      reclaimablePublishedFiles: number;
      reclaimablePublishedBytes: number;
    }>;
  } | null>(null);
  const [dryRunPreview, setDryRunPreview] = useState<{
    deletedFiles: number;
    freedBytes: number;
    deletedPaths: string[];
  } | null>(null);
  const [directToken, setDirectToken] = useState("");
  const [directIgUserId, setDirectIgUserId] = useState("");
  const [directAuthMode, setDirectAuthMode] = useState<"facebook_graph" | "instagram_login">(
    "instagram_login"
  );
  const [niche, setNiche] = useState("");
  const [targetAudience, setTargetAudience] = useState("");
  const [connectedAccount, setConnectedAccount] = useState<{
    username: string;
    auth_mode: string;
    token_expires_at: string | null;
    niche: string | null;
    target_audience: string | null;
  } | null>(null);

  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [isVercelHost, setIsVercelHost] = useState(false);
  const [hasIgEnv, setHasIgEnv] = useState(false);
  const [envBootstrapError, setEnvBootstrapError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStorage = async () => {
    const res = await fetch("/api/storage", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setStorageReport(json.report || null);
    }
  };

  const loadAll = async () => {
    const [sRes, dRes, hRes, stRes] = await Promise.all([
      fetch("/api/settings", { cache: "no-store" }),
      fetch("/api/dashboard", { cache: "no-store" }),
      fetch("/api/health", { cache: "no-store" }),
      fetch("/api/storage", { cache: "no-store" }),
    ]);
    if (sRes.ok) {
      const sData = await sRes.json();
      setSecretsStatus(sData.secrets || {});
      setSettings((prev) => ({ ...prev, ...(sData.settings || {}) }));
    }
    if (dRes.ok) {
      const dData = await dRes.json();
      setConnectedAccount(dData.account || null);
      if (dData.account) {
        setNiche(dData.account.niche || "");
        setTargetAudience(dData.account.target_audience || "");
      }
    }
    if (hRes.ok) {
      const hData = await hRes.json();
      setIsVercelHost(Boolean(hData.isVercel));
      setHasIgEnv(Boolean(hData.hasIgEnv));
      setEnvBootstrapError(hData.envBootstrapError || null);
    }
    if (stRes.ok) {
      const stData = await stRes.json();
      setStorageReport(stData.report || null);
    }
  };

  useEffect(() => {
    void loadAll();
    const params = new URLSearchParams(window.location.search);
    if (params.get("connected") === "1") {
      setBanner({
        type: "ok",
        text: "Instagram account connected via official Meta OAuth 2.0 and synced!",
      });
    } else if (params.get("oauth_error")) {
      setBanner({
        type: "err",
        text: `OAuth error: ${params.get("oauth_error")}`,
      });
    }
  }, []);

  const handleSaveVault = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const secretsToSend: Record<string, string> = {};
      for (const [k, v] of Object.entries(secretInputs)) {
        if (v.trim()) secretsToSend[k] = v.trim();
      }

      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secrets: secretsToSend, settings }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: json.error || "Failed to save settings" });
      } else {
        setSecretInputs({
          meta_app_id: "",
          meta_app_secret: "",
          meta_login_config_id: "",
          instagram_app_id: "",
          instagram_app_secret: "",
          gemini_api_key: "",
          pexels_api_key: "",
          pixabay_api_key: "",
          openai_api_key: "",
          elevenlabs_api_key: "",
        });
        setBanner({
          type: "ok",
          text: "Settings and encrypted API keys saved with AES-256-GCM.",
        });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStartOAuth = async (provider: "facebook_graph" | "instagram_login") => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/instagram/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: json.error || "Could not start OAuth" });
      } else if (json.url) {
        window.location.href = json.url;
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDirectTokenConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/instagram/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: directToken,
          authMode: directAuthMode,
          igUserId: directIgUserId.trim() || undefined,
          niche,
          targetAudience,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: json.error || "Token connection failed" });
      } else {
        setDirectToken("");
        setDirectIgUserId("");
        setConnectedAccount(json.account || null);
        setBanner({
          type: "ok",
          text: `Connected @${json.account?.username} and synced ${
            json.sync?.syncedMediaCount ?? 0
          } posts!`,
        });
        window.dispatchEvent(
          new CustomEvent("instapulse:synced", { detail: { account: json.account || null } })
        );
        if (!isVercelHost) {
          await loadAll();
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateNiche = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/instagram/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ niche, targetAudience }),
      });
      if (res.ok) {
        setBanner({ type: "ok", text: "Updated niche & target audience." });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    await fetch("/api/instagram/connect", { method: "DELETE" });
    setConnectedAccount(null);
    setBanner({ type: "ok", text: "Disconnected Instagram account." });
    window.dispatchEvent(new CustomEvent("instapulse:synced", { detail: { account: null } }));
  };

  const renderSecretField = (key: string, label: string, hint?: string) => {
    const st = secretsStatus[key];
    return (
      <div key={key} className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <label className="flex items-center gap-1.5 font-medium text-zinc-300">
            <KeyRound className="h-3 w-3 text-zinc-500" />
            {label}
          </label>
          {st?.configured ? (
            <PillBadge tone="success">{st.masked}</PillBadge>
          ) : (
            <span className="text-[11px] text-zinc-500">Not set</span>
          )}
        </div>
        <input
          type="password"
          placeholder={
            st?.configured ? "Saved — enter new value to rotate" : hint || "Enter secret..."
          }
          value={secretInputs[key] || ""}
          onChange={(e) => setSecretInputs((prev) => ({ ...prev, [key]: e.target.value }))}
          className="studio-input w-full px-3 py-2 text-xs"
        />
      </div>
    );
  };

  return (
    <AppShell
      title="Connections & Vault"
      subtitle="Meta Graph authentication, AES-256-GCM encrypted API keys & safety controls"
      actions={
        <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#111115] p-0.5 text-xs">
          {(
            [
              { id: "instagram", label: "Instagram Auth" },
              { id: "vault", label: "AI & Media Keys" },
              { id: "policy", label: "Policy & Defaults" },
              { id: "storage", label: "Storage & Retention" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-md px-3.5 py-1.5 font-medium transition ${
                activeTab === tab.id
                  ? "bg-white/[0.1] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      }
    >
      {banner && (
        <StatusAlert
          type={banner.type}
          message={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      {isVercelHost && (
        <StatusAlert
          type={envBootstrapError ? "err" : hasIgEnv && connectedAccount ? "ok" : "err"}
          message={
            envBootstrapError
              ? `Vercel IG_ACCESS_TOKEN failed: ${envBootstrapError}`
              : hasIgEnv && connectedAccount
              ? `Vercel Env Vars active (@${connectedAccount.username} connected). Note: Vercel serverless still uses ephemeral /tmp without FFmpeg; deploy via Render (render.yaml) or Railway (Dockerfile) for 24h FFmpeg video renders.`
              : "Vercel Serverless runs each API route in isolated ephemeral /tmp storage without shared SQLite or FFmpeg. Redeploy after setting IG_ACCESS_TOKEN + GEMINI_API_KEY in Vercel Environment Variables, or deploy via Render (render.yaml) / Railway (Dockerfile) for full 24h FFmpeg Reels automation."
          }
        />
      )}

      {activeTab === "instagram" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="studio-card space-y-5 p-6 lg:col-span-7">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Link2 className="h-4 w-4 text-rose-400" />
                Official Instagram & Meta Connection
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Connect via official Instagram Login OAuth or paste a long-lived Meta Business /
                Instagram token directly.
              </p>
            </div>

            {connectedAccount && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    @{connectedAccount.username}
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-400">
                    {connectedAccount.auth_mode === "instagram_login"
                      ? "Instagram Login API"
                      : "Facebook Graph API"}
                    {connectedAccount.token_expires_at
                      ? ` · Expires ${new Date(
                          connectedAccount.token_expires_at
                        ).toLocaleDateString()}`
                      : ""}
                  </div>
                </div>
                <button
                  onClick={handleDisconnect}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Disconnect
                </button>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <button
                onClick={() => handleStartOAuth("instagram_login")}
                disabled={busy}
                className="flex items-center justify-center gap-2 rounded-lg bg-rose-500 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Instagram Login OAuth
              </button>
              <button
                onClick={() => handleStartOAuth("facebook_graph")}
                disabled={busy}
                className="flex items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#17171C] px-4 py-2.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
              >
                <ExternalLink className="h-3.5 w-3.5 text-zinc-400" />
                Meta Unified Login
              </button>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0C0C0F] px-3 py-2.5 text-[11px] text-zinc-400">
              OAuth Redirect URI:{" "}
              <code className="text-zinc-200">
                {settings.app_base_url.replace(/\/+$/, "")}/api/instagram/oauth/callback
              </code>
            </div>

            <form
              onSubmit={handleDirectTokenConnect}
              className="space-y-3 border-t border-white/[0.06] pt-5"
            >
              <div className="text-xs font-semibold text-white">Direct Token Connect</div>
              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  value={directAuthMode}
                  onChange={(e) =>
                    setDirectAuthMode(e.target.value as "facebook_graph" | "instagram_login")
                  }
                  className="studio-input px-3 py-2 text-xs"
                >
                  <option value="instagram_login">Instagram Login Token</option>
                  <option value="facebook_graph">Facebook / Unified Graph Token</option>
                </select>
                <input
                  type="text"
                  placeholder="Account Niche (e.g. Car Finance India)"
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  className="studio-input px-3 py-2 text-xs"
                />
              </div>
              <input
                type="password"
                placeholder="Paste Access Token (auto-detects EAA... vs IGA...)"
                value={directToken}
                onChange={(e) => setDirectToken(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder="Optional IG User ID (e.g. 17841452149555894)"
                value={directIgUserId}
                onChange={(e) => setDirectIgUserId(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={busy || !directToken.trim()}
                className="rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
              >
                Validate & Connect Token
              </button>
            </form>
          </div>

          {/* Creator Context Panel */}
          <div className="studio-card space-y-4 p-6 lg:col-span-5">
            <h3 className="text-sm font-semibold text-white">Creator Niche & Audience</h3>
            <p className="text-xs leading-relaxed text-zinc-400">
              AI scripts, Hinglish hooks, and Auto-Pilot topics align directly to this positioning.
            </p>
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">Niche</label>
              <input
                type="text"
                placeholder="e.g. Personal Finance & Smart Car Buying India"
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
                className="studio-input w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                Target Audience
              </label>
              <textarea
                rows={3}
                placeholder="e.g. Young Indian professionals 22-35 seeking practical money clarity"
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                className="studio-input w-full p-3 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={handleUpdateNiche}
              disabled={busy || !connectedAccount}
              className="w-full rounded-lg border border-white/[0.1] bg-[#17171C] px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
            >
              Save Audience Context
            </button>
          </div>
        </div>
      )}

      {activeTab === "vault" && (
        <form onSubmit={handleSaveVault} className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* AI & Stock Media Keys */}
            <div className="studio-card space-y-4 p-6">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Lock className="h-4 w-4 text-rose-400" />
                  AI, Voice & Stock B-Roll Keys
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Add free Pexels or Pixabay keys for real moving HD video clips per scene.
                </p>
              </div>
              {renderSecretField("gemini_api_key", "Google Gemini API Key", "AIza...")}
              {renderSecretField(
                "pexels_api_key",
                "Pexels API Key (Free HD Vertical B-Roll)",
                "Optional Pexels API key..."
              )}
              {renderSecretField(
                "pixabay_api_key",
                "Pixabay API Key (Free HD Stock Videos)",
                "Optional Pixabay API key..."
              )}
              {renderSecretField("elevenlabs_api_key", "ElevenLabs API Key (Optional Voice)")}
              {renderSecretField("openai_api_key", "OpenAI API Key (Optional LLM/TTS)")}
            </div>

            {/* Meta OAuth App Credentials */}
            <div className="studio-card space-y-4 p-6">
              <div>
                <h2 className="text-sm font-semibold text-white">Meta OAuth App Credentials</h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Required only if launching OAuth flows; encrypted at rest with AES-256-GCM.
                </p>
              </div>
              {renderSecretField("instagram_app_id", "Instagram App ID")}
              {renderSecretField("instagram_app_secret", "Instagram App Secret")}
              {renderSecretField("meta_app_id", "Meta App ID (Unified Login)")}
              {renderSecretField("meta_app_secret", "Meta App Secret (Unified Login)")}
              {renderSecretField("meta_login_config_id", "Unified Login Config ID (Optional)")}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
            >
              Save Encrypted Vault
            </button>
          </div>
        </form>
      )}

      {activeTab === "policy" && (
        <form onSubmit={handleSaveVault} className="studio-card max-w-3xl space-y-5 p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Engine Defaults & Safety Guardrails
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                Preferred AI Engine
              </label>
              <select
                value={settings.preferred_ai_provider}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, preferred_ai_provider: e.target.value }))
                }
                className="studio-input w-full px-3 py-2 text-xs"
              >
                <option value="auto">Auto (Gemini → OpenAI)</option>
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                Preferred Voice Engine
              </label>
              <select
                value={settings.preferred_tts_provider}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, preferred_tts_provider: e.target.value }))
                }
                className="studio-input w-full px-3 py-2 text-xs"
              >
                <option value="auto">Auto (Gemini Hindi Storyteller → Madhur)</option>
                <option value="gemini">Gemini Human Hindi Voice (Charon)</option>
                <option value="edge_tts">Edge Neural Hindi (Madhur)</option>
                <option value="elevenlabs">ElevenLabs</option>
                <option value="openai">OpenAI TTS</option>
                <option value="local_sapi">Local TTS (Offline)</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                Default Reel Visual Style
              </label>
              <select
                value={settings.default_visual_style}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, default_visual_style: e.target.value }))
                }
                className="studio-input w-full px-3 py-2 text-xs"
              >
                <option value="paper_cartoon_2d">2D Paper-Cutout Story (Viral Animation)</option>
                <option value="cartoon_3d">3D Pixar / Animated Cartoon</option>
                <option value="cartoon_2d">2D Cartoon / Comic Art</option>
                <option value="anime">Anime / Cel-Shaded</option>
                <option value="cinematic_realistic">Realistic B-Roll &amp; Photos</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
              Public HTTPS Media Base URL (for Meta Publishing API)
            </label>
            <input
              type="url"
              placeholder="https://instapulse-studio-production.up.railway.app"
              value={settings.public_media_base_url}
              onChange={(e) =>
                setSettings((s) => ({ ...s, public_media_base_url: e.target.value }))
              }
              className="studio-input w-full px-3 py-2 text-xs"
            />
          </div>

          <div className="space-y-3 border-t border-white/[0.06] pt-4">
            <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-[#0C0C0F] p-4">
              <div>
                <div className="text-xs font-medium text-white">
                  Require Human Approval Before Publishing
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  Keeps scheduled Reels blocked until explicitly approved in Queue & Publish.
                </div>
              </div>
              <ToggleSwitch
                checked={settings.require_approval_before_publish === "true"}
                onChange={(checked) =>
                  setSettings((s) => ({
                    ...s,
                    require_approval_before_publish: checked ? "true" : "false",
                  }))
                }
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-[#0C0C0F] p-4">
              <div>
                <div className="text-xs font-medium text-white">
                  Auto-Publish Approved Scheduled Reels
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  Background worker publishes only approved items once their scheduled time arrives.
                </div>
              </div>
              <ToggleSwitch
                checked={settings.auto_publish_approved === "true"}
                onChange={(checked) =>
                  setSettings((s) => ({
                    ...s,
                    auto_publish_approved: checked ? "true" : "false",
                  }))
                }
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-xl border border-rose-500/20 bg-rose-500/[0.04] p-4">
              <div>
                <div className="text-xs font-medium text-white">
                  24h Hands-Free Auto-Pilot Publish (Zero Manual Intervention)
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  When Quality Gate scores &gt;= 75/100 and HTTPS Media Base URL is configured,
                  Auto-Pilot posts automatically every 24h and learns from past analytics.
                </div>
              </div>
              <ToggleSwitch
                checked={settings.autopilot_auto_publish === "true"}
                onChange={(checked) =>
                  setSettings((s) => ({
                    ...s,
                    autopilot_auto_publish: checked ? "true" : "false",
                    auto_publish_approved: checked ? "true" : s.auto_publish_approved,
                  }))
                }
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
          >
            Save Policy & Defaults
          </button>
        </form>
      )}

      {activeTab === "storage" && (
        <div className="max-w-3xl space-y-5">
          <div className="studio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-rose-400" />
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Disk Auto-Cleanup & Media Retention Manager
                  </h2>
                  <p className="text-[11px] text-zinc-400">
                    Active drafts, scheduled reels, and audio library tracks are always protected.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadStorage()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.08]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Rescan Disk
              </button>
            </div>

            {storageReport && (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500">Total Used</div>
                    <div className="mt-1 text-base font-bold text-white">
                      {(storageReport.totalBytes / (1024 * 1024)).toFixed(1)} MB
                    </div>
                    <div className="text-[11px] text-zinc-400">{storageReport.totalFiles} files</div>
                  </div>
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-3">
                    <div className="text-[10px] uppercase tracking-wider text-emerald-300">Protected</div>
                    <div className="mt-1 text-base font-bold text-white">
                      {storageReport.protectedFiles} files
                    </div>
                    <div className="text-[11px] text-zinc-400">Drafts & Scheduled</div>
                  </div>
                  <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.04] p-3">
                    <div className="text-[10px] uppercase tracking-wider text-amber-300">Safe Reclaimable</div>
                    <div className="mt-1 text-base font-bold text-white">
                      {(storageReport.reclaimableSafeBytes / (1024 * 1024)).toFixed(1)} MB
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      {storageReport.reclaimableSafeFiles} temp/orphan files
                    </div>
                  </div>
                  <div className="rounded-xl border border-rose-500/20 bg-rose-500/[0.04] p-3">
                    <div className="text-[10px] uppercase tracking-wider text-rose-300">Old Published</div>
                    <div className="mt-1 text-base font-bold text-white">
                      {(storageReport.reclaimablePublishedBytes / (1024 * 1024)).toFixed(1)} MB
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      {storageReport.reclaimablePublishedFiles} archive files
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-black/20">
                  {storageReport.folders.map((f) => (
                    <div key={f.folder} className="flex items-center justify-between px-4 py-2.5 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-zinc-200">data/{f.folder}</span>
                        <span className="text-[11px] text-zinc-500">({f.files} files)</span>
                      </div>
                      <div className="flex items-center gap-3">
                        {f.reclaimableTempFiles + f.reclaimableOrphanFiles > 0 && (
                          <PillBadge tone="warning">
                            {f.reclaimableTempFiles + f.reclaimableOrphanFiles} cleanable
                          </PillBadge>
                        )}
                        <span className="font-semibold text-zinc-200">
                          {(f.bytes / (1024 * 1024)).toFixed(2)} MB
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await fetch("/api/storage/cleanup", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ mode: "safe_temp_orphans", dryRun: true }),
                    });
                    const json = await res.json();
                    if (res.ok) {
                      setDryRunPreview(json.result);
                      setStorageReport(json.report);
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.08]"
              >
                Preview Cleanup (Dry Run)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await fetch("/api/storage/cleanup", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ mode: "safe_temp_orphans", dryRun: false }),
                    });
                    const json = await res.json();
                    if (res.ok) {
                      setDryRunPreview(null);
                      setStorageReport(json.report);
                      setBanner({
                        type: "ok",
                        text: `Cleaned ${json.result.deletedFiles} temp/orphan files (${(
                          json.result.freedBytes /
                          (1024 * 1024)
                        ).toFixed(2)} MB freed).`,
                      });
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clean Safe Files Now
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await fetch("/api/storage/cleanup", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ mode: "include_published", dryRun: false }),
                    });
                    const json = await res.json();
                    if (res.ok) {
                      setDryRunPreview(null);
                      setStorageReport(json.report);
                      setBanner({
                        type: "ok",
                        text: `Cleaned ${json.result.deletedFiles} files including old published archives (${(
                          json.result.freedBytes /
                          (1024 * 1024)
                        ).toFixed(2)} MB freed).`,
                      });
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
              >
                Clean Safe + Old Published
              </button>
            </div>

            {dryRunPreview && (
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.05] p-3 text-xs text-amber-200">
                <div className="font-semibold">
                  Dry Run Preview: {dryRunPreview.deletedFiles} files (
                  {(dryRunPreview.freedBytes / (1024 * 1024)).toFixed(2)} MB) would be deleted safely.
                </div>
                {dryRunPreview.deletedPaths.length > 0 && (
                  <div className="mt-1 max-h-28 overflow-y-auto font-mono text-[11px] text-zinc-300">
                    {dryRunPreview.deletedPaths.slice(0, 15).map((p) => (
                      <div key={p}>{p}</div>
                    ))}
                    {dryRunPreview.deletedPaths.length > 15 && (
                      <div>...and {dryRunPreview.deletedPaths.length - 15} more</div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <form onSubmit={handleSaveVault} className="studio-card space-y-4 p-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Retention Policy Settings
            </h3>
            <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5">
              <div>
                <div className="text-xs font-medium text-white">Auto-Cleanup on Autopilot Cron</div>
                <div className="text-[11px] text-zinc-500">
                  Automatically cleans expired temp & orphaned files without touching drafts or scheduled reels.
                </div>
              </div>
              <ToggleSwitch
                checked={settings.media_auto_cleanup_enabled === "true"}
                onChange={(checked) =>
                  setSettings((s) => ({
                    ...s,
                    media_auto_cleanup_enabled: checked ? "true" : "false",
                  }))
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  Temp Max Age (hours)
                </label>
                <input
                  type="number"
                  min={1}
                  value={settings.media_temp_max_age_hours}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, media_temp_max_age_hours: e.target.value }))
                  }
                  className="studio-input w-full px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  Orphan Grace Period (hours)
                </label>
                <input
                  type="number"
                  min={1}
                  value={settings.media_orphan_grace_hours}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, media_orphan_grace_hours: e.target.value }))
                  }
                  className="studio-input w-full px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  Published Archive Retention (days, 0 = keep)
                </label>
                <input
                  type="number"
                  min={0}
                  value={settings.media_published_retention_days}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, media_published_retention_days: e.target.value }))
                  }
                  className="studio-input w-full px-3 py-2 text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
            >
              Save Retention Policy
            </button>
          </form>
        </div>
      )}
    </AppShell>
  );
}
