import crypto from "node:crypto";
import { decryptSecret, encryptSecret } from "./crypto";
import { getDb, getSetting, getVaultSecret, logAudit, resolvePublicMediaBaseUrl } from "./db";
import type { AuthMode, BestTimeSlot, IgAccountSummary } from "./types";

const GRAPH_FB_BASE = "https://graph.facebook.com/v22.0";
const GRAPH_IG_BASE = "https://graph.instagram.com/v22.0";

export function getMetaCredentials() {
  return {
    metaAppId: getVaultSecret("meta_app_id", "META_APP_ID"),
    metaAppSecret: getVaultSecret("meta_app_secret", "META_APP_SECRET"),
    metaConfigId: getVaultSecret("meta_login_config_id", "META_LOGIN_CONFIG_ID"),
    igAppId: getVaultSecret("instagram_app_id", "INSTAGRAM_APP_ID"),
    igAppSecret: getVaultSecret("instagram_app_secret", "INSTAGRAM_APP_SECRET"),
  };
}

export function createOAuthAuthorizationUrl(
  provider: AuthMode,
  originBaseUrl: string
): { url: string; state: string } {
  const creds = getMetaCredentials();
  const state = crypto.randomBytes(24).toString("hex");
  const db = getDb();

  if (provider === "facebook_graph") {
    if (!creds.metaAppId || !creds.metaAppSecret) {
      throw new Error(
        "Meta App ID and Meta App Secret are required for Facebook Login for Business. Configure them in Settings first."
      );
    }
    const redirectUri = `${originBaseUrl.replace(/\/+$/, "")}/api/instagram/oauth/callback`;
    db.prepare(
      "INSERT INTO oauth_states (state, provider, redirect_uri, created_at) VALUES (?, ?, ?, ?)"
    ).run(state, provider, redirectUri, new Date().toISOString());

    const scopes = [
      "instagram_basic",
      "instagram_manage_insights",
      "instagram_content_publish",
      "instagram_manage_comments",
      "pages_show_list",
      "pages_read_engagement",
      "business_management",
    ].join(",");

    const params = new URLSearchParams({
      client_id: creds.metaAppId,
      redirect_uri: redirectUri,
      state,
      response_type: "code",
    });
    if (creds.metaConfigId) {
      params.set("config_id", creds.metaConfigId);
    } else {
      params.set("scope", scopes);
    }

    return {
      url: `https://www.facebook.com/v22.0/dialog/oauth?${params.toString()}`,
      state,
    };
  }

  if (!creds.igAppId || !creds.igAppSecret) {
    throw new Error(
      "Instagram App ID and Instagram App Secret are required for Instagram Login. Configure them in Settings first."
    );
  }

  const redirectUri = `${originBaseUrl.replace(/\/+$/, "")}/api/instagram/oauth/callback`;
  db.prepare(
    "INSERT INTO oauth_states (state, provider, redirect_uri, created_at) VALUES (?, ?, ?, ?)"
  ).run(state, provider, redirectUri, new Date().toISOString());

  const scopes = [
    "instagram_business_basic",
    "instagram_business_manage_insights",
    "instagram_business_content_publish",
    "instagram_business_manage_comments",
  ].join(",");

  const params = new URLSearchParams({
    enable_fb_login: "0",
    force_authentication: "1",
    client_id: creds.igAppId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes,
    state,
  });

  return {
    url: `https://www.instagram.com/oauth/authorize?${params.toString()}`,
    state,
  };
}

async function graphFetch<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    cache: "no-store",
  });
  const text = await res.text();
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Meta API returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok || json.error) {
    const errObj = json.error as Record<string, unknown> | undefined;
    const msg =
      (errObj?.message as string) ||
      (json.error_message as string) ||
      `Meta API request failed with HTTP ${res.status}`;
    const code = errObj?.code ? ` (code ${errObj.code})` : "";
    throw new Error(`${msg}${code}`);
  }
  return json as T;
}

export async function handleOAuthCallback(
  code: string,
  state: string
): Promise<IgAccountSummary[]> {
  const db = getDb();
  const stateRow = db
    .prepare("SELECT state, provider, redirect_uri FROM oauth_states WHERE state = ?")
    .get(state) as { state: string; provider: AuthMode; redirect_uri: string } | undefined;

  if (!stateRow) {
    throw new Error("Invalid or expired OAuth state parameter.");
  }
  db.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);

  const creds = getMetaCredentials();
  if (stateRow.provider === "facebook_graph") {
    if (!creds.metaAppId || !creds.metaAppSecret) {
      throw new Error("Meta App credentials missing.");
    }
    const tokenParams = new URLSearchParams({
      client_id: creds.metaAppId,
      redirect_uri: stateRow.redirect_uri,
      client_secret: creds.metaAppSecret,
      code,
    });
    const shortRes = await graphFetch<{ access_token: string }>(
      `${GRAPH_FB_BASE}/oauth/access_token?${tokenParams.toString()}`
    );

    // Exchange for 60-day long-lived token
    const longParams = new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: creds.metaAppId,
      client_secret: creds.metaAppSecret,
      fb_exchange_token: shortRes.access_token,
    });
    const longRes = await graphFetch<{ access_token: string; expires_in?: number }>(
      `${GRAPH_FB_BASE}/oauth/access_token?${longParams.toString()}`
    );

    const expiresAt = longRes.expires_in
      ? new Date(Date.now() + longRes.expires_in * 1000).toISOString()
      : new Date(Date.now() + 60 * 86400 * 1000).toISOString();

    return await discoverAndSaveFacebookAccounts(longRes.access_token, expiresAt);
  }

  // Instagram Login OAuth
  if (!creds.igAppId || !creds.igAppSecret) {
    throw new Error("Instagram App credentials missing.");
  }
  const form = new URLSearchParams({
    client_id: creds.igAppId,
    client_secret: creds.igAppSecret,
    grant_type: "authorization_code",
    redirect_uri: stateRow.redirect_uri,
    code,
  });
  const shortRes = await graphFetch<{ access_token: string; user_id: string }>(
    "https://api.instagram.com/oauth/access_token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    }
  );

  // Exchange for long-lived IG token
  const longParams = new URLSearchParams({
    grant_type: "ig_exchange_token",
    client_secret: creds.igAppSecret,
    access_token: shortRes.access_token,
  });
  const longRes = await graphFetch<{ access_token: string; expires_in?: number }>(
    `https://graph.instagram.com/access_token?${longParams.toString()}`
  );
  const expiresAt = longRes.expires_in
    ? new Date(Date.now() + longRes.expires_in * 1000).toISOString()
    : new Date(Date.now() + 60 * 86400 * 1000).toISOString();

  const saved = await saveInstagramLoginAccount(longRes.access_token, expiresAt);
  return [saved];
}

export function sanitizeAccessToken(raw: string): string {
  let clean = raw.trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  if (/^bearer\s+/i.test(clean)) {
    clean = clean.replace(/^bearer\s+/i, "").trim();
  }
  const matchParam = clean.match(/access_token=([^&\s#]+)/i);
  if (matchParam?.[1]) {
    clean = decodeURIComponent(matchParam[1]);
  }
  return clean.replace(/#_$/, "").replace(/\s+/g, "");
}

export async function connectWithDirectToken(
  accessToken: string,
  authMode: AuthMode,
  optionalIgUserId?: string
): Promise<IgAccountSummary[]> {
  const clean = sanitizeAccessToken(accessToken);
  if (!clean) {
    throw new Error("Access token cannot be empty.");
  }
  if (clean.includes("••••")) {
    throw new Error("Masked placeholder pasted instead of real token. Paste the full unmasked access token.");
  }
  if (clean.startsWith("AIza") || clean.startsWith("sk-")) {
    throw new Error("That looks like an AI API key (Gemini/OpenAI). Paste your Meta/Instagram Access Token (starts with IGA... or EAA...) here instead.");
  }

  // EAA... tokens are Meta Business / Unified Login / Facebook Graph tokens (graph.facebook.com)
  // IGA... / IGQ... tokens are Instagram Login tokens (graph.instagram.com)
  const looksLikeFbOrUnified = clean.startsWith("EAA");
  const looksLikeIgOnly = clean.startsWith("IGA") || clean.startsWith("IGQ");

  if (looksLikeFbOrUnified || (authMode === "facebook_graph" && !looksLikeIgOnly)) {
    return await discoverAndSaveFacebookAccounts(clean, null, optionalIgUserId);
  }

  if (looksLikeIgOnly) {
    return [await saveInstagramLoginAccount(clean, null)];
  }

  try {
    return [await saveInstagramLoginAccount(clean, null)];
  } catch (igErr) {
    try {
      return await discoverAndSaveFacebookAccounts(clean, null, optionalIgUserId);
    } catch (fbErr) {
      const igMsg = igErr instanceof Error ? igErr.message : String(igErr);
      const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
      throw new Error(
        `Token rejected by Meta (${igMsg}). Verify you copied the complete active Instagram (IGA...) or Meta Graph (EAA...) token without extra text or expiry. (${fbMsg})`
      );
    }
  }
}

async function discoverAndSaveFacebookAccounts(
  accessToken: string,
  expiresAt: string | null,
  optionalIgUserId?: string
): Promise<IgAccountSummary[]> {
  const collectedIgTargets: Array<{
    igId: string;
    pageId: string | null;
    pageName: string | null;
  }> = [];

  const pushTarget = (igId: string, pageId: string | null, pageName: string | null) => {
    if (igId && !collectedIgTargets.some((t) => t.igId === igId)) {
      collectedIgTargets.push({ igId, pageId, pageName });
    }
  };

  if (optionalIgUserId?.trim()) {
    pushTarget(optionalIgUserId.trim(), null, "Direct IG User ID");
  }

  // 1. Unified Login (no Facebook Page required): /me/assigned_instagram_accounts
  if (collectedIgTargets.length === 0) {
    try {
      const assignedRes = await graphFetch<{
        data: Array<{ id: string; username?: string }>;
      }>(
        `${GRAPH_FB_BASE}/me/assigned_instagram_accounts?fields=id,username&access_token=${encodeURIComponent(
          accessToken
        )}`
      );
      for (const acc of assignedRes.data || []) {
        pushTarget(acc.id, null, "Unified Login");
      }
    } catch {
      // Continue to other discovery paths
    }
  }

  // 2. Classic Page-linked accounts: /me/accounts
  if (collectedIgTargets.length === 0) {
    try {
      const pagesRes = await graphFetch<{
        data: Array<{
          id: string;
          name: string;
          instagram_business_account?: { id: string };
        }>;
      }>(
        `${GRAPH_FB_BASE}/me/accounts?fields=id,name,instagram_business_account{id}&access_token=${encodeURIComponent(
          accessToken
        )}`
      );

      for (const p of pagesRes.data || []) {
        if (p.instagram_business_account?.id) {
          pushTarget(p.instagram_business_account.id, p.id, p.name);
        }
      }
    } catch {
      // Continue to Business Portfolio discovery
    }
  }

  // 3. Business Portfolio owned/client IG accounts: /me?fields=client_business_id or /me/businesses
  if (collectedIgTargets.length === 0) {
    try {
      const meBiz = await graphFetch<{ client_business_id?: string }>(
        `${GRAPH_FB_BASE}/me?fields=client_business_id&access_token=${encodeURIComponent(
          accessToken
        )}`
      );
      if (meBiz.client_business_id) {
        for (const edge of ["owned_instagram_accounts", "instagram_accounts"]) {
          try {
            const bizIg = await graphFetch<{ data: Array<{ id: string }> }>(
              `${GRAPH_FB_BASE}/${meBiz.client_business_id}/${edge}?fields=id,username&access_token=${encodeURIComponent(
                accessToken
              )}`
            );
            for (const acc of bizIg.data || []) {
              pushTarget(acc.id, null, "Business Portfolio");
            }
          } catch {
            // ignore edge miss
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // 4. Granular scopes target_ids from /debug_token (works for SUAT tokens)
  if (collectedIgTargets.length === 0) {
    try {
      const dbg = await graphFetch<{
        data?: {
          granular_scopes?: Array<{ scope: string; target_ids?: string[] }>;
        };
      }>(
        `${GRAPH_FB_BASE}/debug_token?input_token=${encodeURIComponent(
          accessToken
        )}&access_token=${encodeURIComponent(accessToken)}`
      );
      for (const gs of dbg.data?.granular_scopes || []) {
        if (gs.scope.startsWith("instagram_") && Array.isArray(gs.target_ids)) {
          for (const tid of gs.target_ids) {
            pushTarget(tid, null, "Unified Login (Token Scope)");
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (collectedIgTargets.length === 0) {
    throw new Error(
      "Token is valid on Meta Graph API, but no Instagram account ID was returned by discovery edges. Paste your numeric Instagram Account ID (shown under your username in Meta App Dashboard, e.g. 17841452149555894) into the optional Account ID field and try again."
    );
  }

  const savedAccounts: IgAccountSummary[] = [];
  for (const target of collectedIgTargets) {
    const igId = target.igId;
    const profile = await graphFetch<{
      id: string;
      username: string;
      name?: string;
      biography?: string;
      website?: string;
      profile_picture_url?: string;
      followers_count?: number;
      follows_count?: number;
      media_count?: number;
    }>(
      `${GRAPH_FB_BASE}/${igId}?fields=id,username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count&access_token=${encodeURIComponent(
        accessToken
      )}`
    );

    const saved = upsertAccount({
      igUserId: profile.id,
      username: profile.username,
      name: profile.name || null,
      biography: profile.biography || null,
      website: profile.website || null,
      profilePictureUrl: profile.profile_picture_url || null,
      accountType: "BUSINESS",
      authMode: "facebook_graph",
      followersCount: profile.followers_count ?? 0,
      followsCount: profile.follows_count ?? 0,
      mediaCount: profile.media_count ?? 0,
      accessToken,
      expiresAt,
      pageId: target.pageId,
      pageName: target.pageName,
    });
    savedAccounts.push(saved);
  }
  return savedAccounts;
}

async function saveInstagramLoginAccount(
  accessToken: string,
  expiresAt: string | null
): Promise<IgAccountSummary> {
  const profile = await graphFetch<{
    id: string;
    user_id?: string;
    username: string;
    name?: string;
    account_type?: string;
    profile_picture_url?: string;
    followers_count?: number;
    follows_count?: number;
    media_count?: number;
    biography?: string;
    website?: string;
  }>(
    `${GRAPH_IG_BASE}/me?fields=user_id,username,name,account_type,profile_picture_url,followers_count,follows_count,media_count,biography,website&access_token=${encodeURIComponent(
      accessToken
    )}`
  );

  return upsertAccount({
    igUserId: profile.user_id || profile.id,
    username: profile.username,
    name: profile.name || null,
    biography: profile.biography || null,
    website: profile.website || null,
    profilePictureUrl: profile.profile_picture_url || null,
    accountType: profile.account_type || "CREATOR",
    authMode: "instagram_login",
    followersCount: profile.followers_count ?? 0,
    followsCount: profile.follows_count ?? 0,
    mediaCount: profile.media_count ?? 0,
    accessToken,
    expiresAt,
    pageId: null,
    pageName: null,
  });
}

function upsertAccount(input: {
  igUserId: string;
  username: string;
  name: string | null;
  biography: string | null;
  website: string | null;
  profilePictureUrl: string | null;
  accountType: string | null;
  authMode: AuthMode;
  followersCount: number;
  followsCount: number;
  mediaCount: number;
  accessToken: string;
  expiresAt: string | null;
  pageId: string | null;
  pageName: string | null;
}): IgAccountSummary {
  const db = getDb();
  const now = new Date().toISOString();
  const enc = encryptSecret(input.accessToken);

  db.prepare("UPDATE ig_accounts SET is_active = 0").run();

  const existing = db
    .prepare("SELECT id FROM ig_accounts WHERE ig_user_id = ?")
    .get(input.igUserId) as { id: string } | undefined;

  const id = existing?.id || crypto.randomUUID();
  db.prepare(
    `INSERT INTO ig_accounts (
      id, ig_user_id, username, name, biography, website, profile_picture_url,
      account_type, auth_mode, followers_count, follows_count, media_count,
      token_ciphertext, token_iv, token_tag, token_expires_at,
      page_id, page_name, last_synced_at, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(ig_user_id) DO UPDATE SET
      username = excluded.username,
      name = excluded.name,
      biography = excluded.biography,
      website = excluded.website,
      profile_picture_url = excluded.profile_picture_url,
      account_type = excluded.account_type,
      auth_mode = excluded.auth_mode,
      followers_count = excluded.followers_count,
      follows_count = excluded.follows_count,
      media_count = excluded.media_count,
      token_ciphertext = excluded.token_ciphertext,
      token_iv = excluded.token_iv,
      token_tag = excluded.token_tag,
      token_expires_at = excluded.token_expires_at,
      page_id = excluded.page_id,
      page_name = excluded.page_name,
      last_synced_at = excluded.last_synced_at,
      is_active = 1`
  ).run(
    id,
    input.igUserId,
    input.username,
    input.name,
    input.biography,
    input.website,
    input.profilePictureUrl,
    input.accountType,
    input.authMode,
    input.followersCount,
    input.followsCount,
    input.mediaCount,
    enc.ciphertext,
    enc.iv,
    enc.authTag,
    input.expiresAt,
    input.pageId,
    input.pageName,
    now,
    now
  );

  logAudit("account_connected", "ig_account", id, {
    username: input.username,
    authMode: input.authMode,
  });

  return getActiveAccount()!;
}

export function getActiveAccount(): IgAccountSummary | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, ig_user_id, username, name, biography, website, profile_picture_url,
              account_type, auth_mode, followers_count, follows_count, media_count,
              token_expires_at, page_id, page_name, niche, target_audience, last_synced_at, is_active
       FROM ig_accounts WHERE is_active = 1 LIMIT 1`
    )
    .get() as IgAccountSummary | undefined;
  return row || null;
}

export async function ensureAccountBootstrappedFromEnv(): Promise<IgAccountSummary | null> {
  const existing = getActiveAccount();
  if (existing) return existing;

  const envToken = process.env.IG_ACCESS_TOKEN?.trim();
  if (!envToken) return null;

  const envUserId = process.env.IG_USER_ID?.trim() || undefined;
  const envMode: AuthMode =
    process.env.IG_AUTH_MODE?.trim() === "facebook_graph" ? "facebook_graph" : "instagram_login";

  try {
    const accounts = await connectWithDirectToken(envToken, envMode, envUserId);
    if (accounts[0]) {
      await syncAccountAnalytics(accounts[0].id).catch(() => {});
    }
    getDb()
      .prepare("DELETE FROM app_settings WHERE key = 'env_bootstrap_error'")
      .run();
    return getActiveAccount();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    getDb()
      .prepare(
        "INSERT INTO app_settings (key, value, updated_at) VALUES ('env_bootstrap_error', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
      )
      .run(msg, new Date().toISOString());
    return null;
  }
}

export function getAccountToken(accountId: string): {
  accessToken: string;
  authMode: AuthMode;
  igUserId: string;
} {
  const db = getDb();
  const row = db
    .prepare(
      "SELECT ig_user_id, auth_mode, token_ciphertext, token_iv, token_tag FROM ig_accounts WHERE id = ?"
    )
    .get(accountId) as
    | {
        ig_user_id: string;
        auth_mode: AuthMode;
        token_ciphertext: string;
        token_iv: string;
        token_tag: string;
      }
    | undefined;
  if (!row) {
    throw new Error("Instagram account not found.");
  }
  return {
    igUserId: row.ig_user_id,
    authMode: row.auth_mode,
    accessToken: decryptSecret({
      ciphertext: row.token_ciphertext,
      iv: row.token_iv,
      authTag: row.token_tag,
    }),
  };
}

function getApiBase(authMode: AuthMode): string {
  return authMode === "facebook_graph" ? GRAPH_FB_BASE : GRAPH_IG_BASE;
}

export async function syncAccountAnalytics(accountId: string): Promise<{
  syncedMediaCount: number;
  insightsWarnings: string[];
}> {
  const db = getDb();
  const { accessToken, authMode, igUserId } = getAccountToken(accountId);
  const base = getApiBase(authMode);
  const warnings: string[] = [];
  const now = new Date().toISOString();

  // 1. Refresh Profile
  const profileFields =
    "id,username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count";
  const profileTarget = authMode === "facebook_graph" ? igUserId : "me";
  const profile = await graphFetch<Record<string, unknown>>(
    `${base}/${profileTarget}?fields=${profileFields}&access_token=${encodeURIComponent(
      accessToken
    )}`
  );

  db.prepare(
    `UPDATE ig_accounts SET
      username = ?, name = ?, biography = ?, website = ?, profile_picture_url = ?,
      followers_count = ?, follows_count = ?, media_count = ?, last_synced_at = ?
     WHERE id = ?`
  ).run(
    String(profile.username || ""),
    (profile.name as string) || null,
    (profile.biography as string) || null,
    (profile.website as string) || null,
    (profile.profile_picture_url as string) || null,
    Number(profile.followers_count || 0),
    Number(profile.follows_count || 0),
    Number(profile.media_count || 0),
    now,
    accountId
  );

  const followersCount = Number(profile.followers_count || 0);

  // 2. Fetch Account Insights (30-day rolling metrics using Graph API v22.0)
  const since = Math.floor((Date.now() - 28 * 86400 * 1000) / 1000);
  const until = Math.floor(Date.now() / 1000);

  const metricTotals: Record<string, number> = {
    reach: 0,
    views: 0,
    accounts_engaged: 0,
    total_interactions: 0,
    profile_views: 0,
    website_clicks: 0,
  };

  const tryInsightMetric = async (
    metrics: string,
    metricType: "total_value" | "time_series",
    extraParams = ""
  ) => {
    try {
      const url = `${base}/${igUserId}/insights?metric=${metrics}&period=day&metric_type=${metricType}&since=${since}&until=${until}${extraParams}&access_token=${encodeURIComponent(
        accessToken
      )}`;
      const res = await graphFetch<{
        data: Array<{
          name: string;
          total_value?: { value?: number; breakdowns?: unknown[] };
          values?: Array<{ value: number; end_time: string }>;
        }>;
      }>(url);
      return res.data || [];
    } catch (err) {
      warnings.push(
        `Insights (${metrics}): ${err instanceof Error ? err.message : String(err)}`
      );
      return [];
    }
  };

  let accountMetrics = await tryInsightMetric(
    "reach,views,accounts_engaged,total_interactions,profile_views,website_clicks",
    "total_value"
  );

  // If batch fails (e.g. a single metric unsupported on instagram_login), fetch metrics individually
  if (accountMetrics.length === 0) {
    for (const singleMetric of [
      "reach",
      "views",
      "accounts_engaged",
      "total_interactions",
      "profile_views",
      "profile_links_taps",
      "website_clicks",
    ]) {
      const single = await tryInsightMetric(singleMetric, "total_value");
      accountMetrics = accountMetrics.concat(single);
    }
  }

  for (const m of accountMetrics) {
    const val =
      m.total_value && typeof m.total_value.value === "number"
        ? m.total_value.value
        : m.values?.length
        ? m.values.reduce((acc, v) => acc + (Number(v.value) || 0), 0)
        : 0;
    if (m.name === "profile_links_taps" && !metricTotals.website_clicks) {
      metricTotals.website_clicks = val;
    } else if (m.name in metricTotals) {
      metricTotals[m.name] = val;
    }
  }

  // Fallback for reach time_series if total_value was empty
  if (metricTotals.reach === 0) {
    const reachSeries = await tryInsightMetric("reach", "time_series");
    for (const m of reachSeries) {
      if (m.values?.length) {
        metricTotals.reach = m.values.reduce((acc, v) => acc + (Number(v.value) || 0), 0);
      }
    }
  }

  // 3. Demographics (requires >= 100 followers per Meta privacy threshold)
  const demographics: Record<string, unknown> = {};
  for (const breakdown of ["age", "gender", "country", "city"]) {
    try {
      const demoRes = await graphFetch<{ data: unknown[] }>(
        `${base}/${igUserId}/insights?metric=follower_demographics&period=lifetime&timeframe=this_month&metric_type=total_value&breakdown=${breakdown}&access_token=${encodeURIComponent(
          accessToken
        )}`
      );
      if (demoRes.data?.[0]) {
        demographics[breakdown] = demoRes.data[0];
      }
    } catch (err) {
      warnings.push(
        `Demographics (${breakdown}): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  db.prepare(
    `INSERT INTO ig_insights_snapshots (
      account_id, period, metric_date, reach, views, accounts_engaged,
      total_interactions, profile_views, website_clicks, follower_count,
      demographics_json, raw_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    accountId,
    "28d",
    now.slice(0, 10),
    metricTotals.reach,
    metricTotals.views,
    metricTotals.accounts_engaged,
    metricTotals.total_interactions,
    metricTotals.profile_views,
    metricTotals.website_clicks,
    followersCount,
    JSON.stringify(demographics),
    JSON.stringify(accountMetrics),
    now
  );

  // 4. Fetch Recent Media & Per-Media Insights
  const mediaRes = await graphFetch<{
    data: Array<{
      id: string;
      caption?: string;
      media_type?: string;
      media_product_type?: string;
      permalink?: string;
      media_url?: string;
      thumbnail_url?: string;
      timestamp?: string;
      like_count?: number;
      comments_count?: number;
    }>;
  }>(
    `${base}/${igUserId}/media?fields=id,caption,media_type,media_product_type,permalink,media_url,thumbnail_url,timestamp,like_count,comments_count&limit=30&access_token=${encodeURIComponent(
      accessToken
    )}`
  );

  const items = mediaRes.data || [];
  for (const item of items) {
    let views = 0;
    let reach = 0;
    let saved = 0;
    let shares = 0;
    let totalInteractions = 0;
    let avgWatchTimeMs = 0;

    const isReel = item.media_product_type === "REELS" || item.media_type === "VIDEO";
    const metricList = isReel
      ? "views,reach,saved,shares,total_interactions,ig_reels_avg_watch_time"
      : "views,reach,saved,shares,total_interactions";

    try {
      const mInsights = await graphFetch<{
        data: Array<{ name: string; values?: Array<{ value: number }> }>;
      }>(
        `${base}/${item.id}/insights?metric=${metricList}&access_token=${encodeURIComponent(
          accessToken
        )}`
      );
      for (const metric of mInsights.data || []) {
        const val = Number(metric.values?.[0]?.value || 0);
        if (metric.name === "views" || metric.name === "plays") views = val;
        if (metric.name === "reach") reach = val;
        if (metric.name === "saved") saved = val;
        if (metric.name === "shares") shares = val;
        if (metric.name === "total_interactions") totalInteractions = val;
        if (metric.name === "ig_reels_avg_watch_time") avgWatchTimeMs = val;
      }
    } catch {
      // Some older/carousel media types do not support all metrics; keep basic counts
    }

    const likes = item.like_count ?? 0;
    const comments = item.comments_count ?? 0;
    const interactions = totalInteractions || likes + comments + saved + shares;
    const denom = reach > 0 ? reach : followersCount > 0 ? followersCount : 0;
    const engagementRate = denom > 0 ? Number(((interactions / denom) * 100).toFixed(2)) : 0;

    db.prepare(
      `INSERT INTO ig_media (
        id, account_id, ig_media_id, caption, media_type, media_product_type,
        permalink, media_url, thumbnail_url, timestamp, like_count, comments_count,
        views, reach, saved, shares, total_interactions, avg_watch_time_ms,
        engagement_rate, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(ig_media_id) DO UPDATE SET
        caption = excluded.caption,
        media_url = excluded.media_url,
        thumbnail_url = excluded.thumbnail_url,
        like_count = excluded.like_count,
        comments_count = excluded.comments_count,
        views = excluded.views,
        reach = excluded.reach,
        saved = excluded.saved,
        shares = excluded.shares,
        total_interactions = excluded.total_interactions,
        avg_watch_time_ms = excluded.avg_watch_time_ms,
        engagement_rate = excluded.engagement_rate,
        last_synced_at = excluded.last_synced_at`
    ).run(
      crypto.randomUUID(),
      accountId,
      item.id,
      item.caption || null,
      item.media_type || null,
      item.media_product_type || null,
      item.permalink || null,
      item.media_url || null,
      item.thumbnail_url || null,
      item.timestamp || null,
      likes,
      comments,
      views,
      reach,
      saved,
      shares,
      interactions,
      avgWatchTimeMs,
      engagementRate,
      now
    );
  }

  logAudit("analytics_synced", "ig_account", accountId, {
    syncedMediaCount: items.length,
    warningsCount: warnings.length,
  });

  return { syncedMediaCount: items.length, insightsWarnings: warnings };
}

export async function analyzeCompetitor(
  accountId: string,
  targetUsername: string
): Promise<Record<string, unknown>> {
  const db = getDb();
  const cleanUser = targetUsername.replace(/^@/, "").trim().toLowerCase();
  if (!cleanUser) {
    throw new Error("Competitor username is required.");
  }

  const { accessToken, authMode, igUserId } = getAccountToken(accountId);
  if (authMode !== "facebook_graph") {
    throw new Error(
      "Official Meta Business Discovery API for competitor analysis requires connecting via Facebook Login for Business (graph.facebook.com)."
    );
  }

  const fields = `business_discovery.username(${cleanUser}){id,ig_id,username,name,biography,profile_picture_url,followers_count,follows_count,media_count,media.limit(12){id,caption,like_count,comments_count,media_type,media_product_type,permalink,timestamp}}`;
  const res = await graphFetch<{
    business_discovery?: {
      id: string;
      ig_id?: string;
      username: string;
      name?: string;
      biography?: string;
      profile_picture_url?: string;
      followers_count?: number;
      follows_count?: number;
      media_count?: number;
      media?: {
        data: Array<{
          id: string;
          caption?: string;
          like_count?: number;
          comments_count?: number;
          media_type?: string;
          media_product_type?: string;
          permalink?: string;
          timestamp?: string;
        }>;
      };
    };
  }>(`${GRAPH_FB_BASE}/${igUserId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(accessToken)}`);

  const bd = res.business_discovery;
  if (!bd) {
    throw new Error(`No Business Discovery profile returned for @${cleanUser}.`);
  }

  const posts = bd.media?.data || [];
  const totalLikes = posts.reduce((acc, p) => acc + (p.like_count || 0), 0);
  const totalComments = posts.reduce((acc, p) => acc + (p.comments_count || 0), 0);
  const avgLikes = posts.length ? Number((totalLikes / posts.length).toFixed(1)) : 0;
  const avgComments = posts.length ? Number((totalComments / posts.length).toFixed(1)) : 0;
  const followers = bd.followers_count || 0;
  const engagementRate =
    followers > 0 && posts.length > 0
      ? Number((((avgLikes + avgComments) / followers) * 100).toFixed(2))
      : 0;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO competitors (
      id, account_id, username, ig_id, name, biography, profile_picture_url,
      followers_count, follows_count, media_count, avg_likes, avg_comments,
      engagement_rate, top_media_json, error_message, last_synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
    ON CONFLICT(account_id, username) DO UPDATE SET
      ig_id = excluded.ig_id,
      name = excluded.name,
      biography = excluded.biography,
      profile_picture_url = excluded.profile_picture_url,
      followers_count = excluded.followers_count,
      follows_count = excluded.follows_count,
      media_count = excluded.media_count,
      avg_likes = excluded.avg_likes,
      avg_comments = excluded.avg_comments,
      engagement_rate = excluded.engagement_rate,
      top_media_json = excluded.top_media_json,
      error_message = NULL,
      last_synced_at = excluded.last_synced_at`
  ).run(
    id,
    accountId,
    bd.username.toLowerCase(),
    bd.ig_id || bd.id,
    bd.name || null,
    bd.biography || null,
    bd.profile_picture_url || null,
    followers,
    bd.follows_count || 0,
    bd.media_count || 0,
    avgLikes,
    avgComments,
    engagementRate,
    JSON.stringify(posts),
    now
  );

  logAudit("competitor_analyzed", "competitor", bd.username, {
    followers,
    engagementRate,
  });

  return {
    username: bd.username,
    followers_count: followers,
    avg_likes: avgLikes,
    avg_comments: avgComments,
    engagement_rate: engagementRate,
    top_media: posts,
  };
}

export function getHashtagQuotaUsage(accountId: string): {
  usedLast7Days: number;
  remaining: number;
  limit: number;
} {
  const db = getDb();
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT LOWER(hashtag)) as cnt
       FROM hashtag_queries
       WHERE account_id = ? AND queried_at >= ?`
    )
    .get(accountId, sevenDaysAgo) as { cnt: number };
  const used = row?.cnt || 0;
  return {
    usedLast7Days: used,
    remaining: Math.max(0, 30 - used),
    limit: 30,
  };
}

export async function searchOfficialHashtag(
  accountId: string,
  rawTag: string
): Promise<{
  hashtag: string;
  igHashtagId: string;
  topMedia: unknown[];
  recentMedia: unknown[];
  quota: ReturnType<typeof getHashtagQuotaUsage>;
}> {
  const db = getDb();
  const tag = rawTag.replace(/^#/, "").trim().toLowerCase();
  if (!tag) {
    throw new Error("Hashtag cannot be empty.");
  }

  const { accessToken, authMode, igUserId } = getAccountToken(accountId);
  if (authMode !== "facebook_graph") {
    throw new Error(
      "Official Instagram Hashtag Search API requires connecting via Facebook Login for Business."
    );
  }

  const sevenDaysAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  const existingRecent = db
    .prepare(
      "SELECT ig_hashtag_id FROM hashtag_queries WHERE account_id = ? AND LOWER(hashtag) = ? AND queried_at >= ? LIMIT 1"
    )
    .get(accountId, tag, sevenDaysAgo) as { ig_hashtag_id: string } | undefined;

  const quota = getHashtagQuotaUsage(accountId);
  if (!existingRecent && quota.remaining <= 0) {
    throw new Error(
      "Meta API policy limit reached: maximum 30 unique hashtags per 7-day rolling window."
    );
  }

  const searchRes = await graphFetch<{ data: Array<{ id: string }> }>(
    `${GRAPH_FB_BASE}/ig_hashtag_search?user_id=${encodeURIComponent(
      igUserId
    )}&q=${encodeURIComponent(tag)}&access_token=${encodeURIComponent(accessToken)}`
  );

  const hashtagId = searchRes.data?.[0]?.id;
  if (!hashtagId) {
    throw new Error(`Hashtag #${tag} was not found via Instagram Graph API.`);
  }

  const fields = "id,caption,comments_count,like_count,media_type,permalink,timestamp";
  const [topRes, recentRes] = await Promise.all([
    graphFetch<{ data: unknown[] }>(
      `${GRAPH_FB_BASE}/${hashtagId}/top_media?user_id=${encodeURIComponent(
        igUserId
      )}&fields=${fields}&access_token=${encodeURIComponent(accessToken)}`
    ).catch(() => ({ data: [] })),
    graphFetch<{ data: unknown[] }>(
      `${GRAPH_FB_BASE}/${hashtagId}/recent_media?user_id=${encodeURIComponent(
        igUserId
      )}&fields=${fields}&access_token=${encodeURIComponent(accessToken)}`
    ).catch(() => ({ data: [] })),
  ]);

  db.prepare(
    `INSERT INTO hashtag_queries (account_id, hashtag, ig_hashtag_id, top_media_json, recent_media_json, queried_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    accountId,
    tag,
    hashtagId,
    JSON.stringify(topRes.data || []),
    JSON.stringify(recentRes.data || []),
    new Date().toISOString()
  );

  return {
    hashtag: tag,
    igHashtagId: hashtagId,
    topMedia: topRes.data || [],
    recentMedia: recentRes.data || [],
    quota: getHashtagQuotaUsage(accountId),
  };
}

const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30

export function toIstParts(date: Date): {
  year: number;
  month: number; // 0..11
  day: number; // 1..31
  dayOfWeek: number; // 0..6
  hour: number; // 0..23
  minute: number; // 0..59
} {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(),
    day: ist.getUTCDate(),
    dayOfWeek: ist.getUTCDay(),
    hour: ist.getUTCHours(),
    minute: ist.getUTCMinutes(),
  };
}

export function fromIstParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0
): Date {
  const utcMs = Date.UTC(year, month, day, hour, minute, 0, 0) - IST_OFFSET_MS;
  return new Date(utcMs);
}

function formatHour12(hour: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const ampm = hour < 12 ? "AM" : "PM";
  return `${h12}:00 ${ampm}`;
}

export function computeBestPostingTimes(accountId: string): {
  insufficientData: boolean;
  totalAnalyzedPosts: number;
  slots: BestTimeSlot[];
} {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT timestamp, engagement_rate, views, reach, like_count, comments_count
       FROM ig_media
       WHERE account_id = ? AND timestamp IS NOT NULL`
    )
    .all(accountId) as Array<{
    timestamp: string;
    engagement_rate: number;
    views: number;
    reach: number;
    like_count: number;
    comments_count: number;
  }>;

  if (rows.length < 3) {
    return {
      insufficientData: true,
      totalAnalyzedPosts: rows.length,
      slots: [],
    };
  }

  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const buckets = new Map<
    string,
    { day: number; hour: number; rates: number[]; views: number[] }
  >();

  for (const row of rows) {
    const dt = new Date(row.timestamp);
    if (Number.isNaN(dt.getTime())) continue;
    const ist = toIstParts(dt);
    const day = ist.dayOfWeek;
    const hour = ist.hour;
    const key = `${day}-${hour}`;
    const entry = buckets.get(key) || { day, hour, rates: [], views: [] };
    entry.rates.push(row.engagement_rate || 0);
    entry.views.push(row.views || row.reach || 0);
    buckets.set(key, entry);
  }

  const maxRate = Math.max(
    1,
    ...Array.from(buckets.values()).map(
      (b) => b.rates.reduce((a, c) => a + c, 0) / b.rates.length
    )
  );

  const slots: BestTimeSlot[] = Array.from(buckets.values())
    .map((b) => {
      const avgRate = b.rates.reduce((a, c) => a + c, 0) / b.rates.length;
      const avgViews = b.views.reduce((a, c) => a + c, 0) / b.views.length;
      const score = Math.min(100, Math.round((avgRate / maxRate) * 85 + Math.min(15, b.rates.length * 5)));
      return {
        dayOfWeek: b.day,
        dayLabel: dayNames[b.day],
        hour: b.hour,
        hourLabel: formatHour12(b.hour),
        score,
        sampleSize: b.rates.length,
        avgEngagementRate: Number(avgRate.toFixed(2)),
        reason: `Based on ${b.rates.length} historical post(s) at ${formatHour12(
          b.hour
        )} IST averaging ${avgRate.toFixed(2)}% engagement and ${Math.round(
          avgViews
        ).toLocaleString()} views/reach.`,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  return {
    insufficientData: false,
    totalAnalyzedPosts: rows.length,
    slots,
  };
}

// India Reels prime engagement priors (IST hours) used as tie-breakers & fallback when no history exists for that hour
const INDIA_PRIME_HOUR_PRIORS: Record<number, number> = {
  19: 75,
  20: 74,
  18: 72,
  21: 70,
  17: 68,
  12: 65,
  16: 64,
  13: 62,
  9: 60,
  11: 59,
  22: 58,
};

export interface SmartSchedulePick {
  scheduledAt: string;
  score: number;
  reason: string;
  isToday: boolean;
  istDisplay: string;
}

/**
 * Picks the smartest upcoming upload slot in IST starting TODAY (dayOffset = 0),
 * blending account best-time analytics with India prime hours and avoiding collisions
 * within ±3 hours of already-scheduled/published Reels.
 */
export function pickNextBestScheduleIso(
  accountId: string,
  opts?: {
    now?: Date;
    minLeadMinutes?: number;
    occupiedIsoList?: string[];
  }
): SmartSchedulePick {
  const now = opts?.now || new Date();
  const minLeadMs = (opts?.minLeadMinutes ?? 15) * 60 * 1000;
  const earliestAllowedMs = now.getTime() + minLeadMs;

  const best = computeBestPostingTimes(accountId);
  const db = getDb();

  const occupiedTimestampsMs: number[] = (
    opts?.occupiedIsoList ??
    (
      db
        .prepare(
          `SELECT scheduled_at FROM calendar_items
           WHERE account_id = ?
             AND publish_status IN ('scheduled', 'uploading', 'processing', 'published')
             AND approval_status != 'rejected'
             AND scheduled_at IS NOT NULL`
        )
        .all(accountId) as Array<{ scheduled_at: string }>
    ).map((r) => r.scheduled_at)
  )
    .map((iso) => new Date(iso).getTime())
    .filter((ms) => Number.isFinite(ms));

  const hasCollision = (candidateMs: number) =>
    occupiedTimestampsMs.some((occMs) => Math.abs(occMs - candidateMs) < 3 * 3600 * 1000);

  // Aggregate best scores by IST hour across the account's synced posts
  const hourBestSlot = new Map<number, BestTimeSlot>();
  for (const s of best.slots) {
    const existing = hourBestSlot.get(s.hour);
    if (!existing || s.score > existing.score) {
      hourBestSlot.set(s.hour, s);
    }
  }

  const candidateHours = Array.from(
    new Set([
      ...best.slots.map((s) => s.hour),
      ...Object.keys(INDIA_PRIME_HOUR_PRIORS).map(Number),
    ])
  ).sort((a, b) => a - b);

  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const nowIst = toIstParts(now);

  // Walk day by day starting TODAY (dayOffset = 0)
  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const dayRefUtc = new Date(
      Date.UTC(nowIst.year, nowIst.month, nowIst.day + dayOffset, 12, 0, 0) - IST_OFFSET_MS
    );
    const dayIst = toIstParts(dayRefUtc);
    const dayLabel = dayOffset === 0 ? "Today" : dayOffset === 1 ? "Tomorrow" : dayNames[dayIst.dayOfWeek];

    const dayCandidates: Array<{
      date: Date;
      score: number;
      reason: string;
      hour: number;
    }> = [];

    for (const hour of candidateHours) {
      // Skip late-night dead hours (midnight..6 AM IST) unless explicitly top-scored in history
      const exactDaySlot = best.slots.find(
        (s) => s.dayOfWeek === dayIst.dayOfWeek && s.hour === hour
      );
      const hourSlot = hourBestSlot.get(hour);
      const primePrior = INDIA_PRIME_HOUR_PRIORS[hour] || 50;
      if (hour < 7 && !exactDaySlot && !hourSlot) continue;

      const candidateDate = fromIstParts(dayIst.year, dayIst.month, dayIst.day, hour, 0);
      const candidateMs = candidateDate.getTime();
      if (candidateMs < earliestAllowedMs) continue;
      if (hasCollision(candidateMs)) continue;

      let score = primePrior;
      let reason = `Prime India Reels window (${dayLabel} ${formatHour12(hour)} IST).`;
      if (exactDaySlot) {
        score = Math.min(100, Math.round(exactDaySlot.score * 0.92 + primePrior * 0.08));
        reason = `${dayLabel} ${formatHour12(hour)} IST — ${exactDaySlot.reason}`;
      } else if (hourSlot) {
        score = Math.min(98, Math.round(hourSlot.score * 0.88 + primePrior * 0.12));
        reason = `${dayLabel} ${formatHour12(hour)} IST — matches your top ${formatHour12(
          hour
        )} IST engagement window (${hourSlot.avgEngagementRate}% avg engagement).`;
      }

      dayCandidates.push({ date: candidateDate, score, reason, hour });
    }

    if (dayCandidates.length > 0) {
      // Pick the highest-scoring slot on this day; break ties by earliest upcoming hour
      dayCandidates.sort((a, b) => b.score - a.score || a.hour - b.hour);
      const winner = dayCandidates[0];
      return {
        scheduledAt: winner.date.toISOString(),
        score: winner.score,
        reason: winner.reason,
        isToday: dayOffset === 0,
        istDisplay: `${dayLabel} ${formatHour12(winner.hour)} IST`,
      };
    }
  }

  // Final safety fallback: 30 minutes from now
  const fallback = new Date(now.getTime() + 30 * 60 * 1000);
  const fIst = toIstParts(fallback);
  return {
    scheduledAt: fallback.toISOString(),
    score: 65,
    reason: `Scheduled for Today ${formatHour12(fIst.hour)} IST (next immediate open slot).`,
    isToday: true,
    istDisplay: `Today ${formatHour12(fIst.hour)} IST`,
  };
}

export async function publishReelToInstagram(calendarItemId: string): Promise<{
  containerId: string;
  mediaId: string;
}> {
  const db = getDb();
  const item = db
    .prepare("SELECT * FROM calendar_items WHERE id = ?")
    .get(calendarItemId) as
    | {
        id: string;
        account_id: string;
        caption: string;
        hashtags_json: string | null;
        video_path: string;
        cover_path: string | null;
        public_video_url: string | null;
        public_cover_url: string | null;
        approval_status: string;
      }
    | undefined;

  if (!item) {
    throw new Error("Calendar item not found.");
  }

  const requireApproval = getSetting("require_approval_before_publish", "true") !== "false";
  if (requireApproval && item.approval_status !== "approved") {
    throw new Error(
      "Instagram publishing policy check failed: Reel must be explicitly approved before publishing."
    );
  }

  const publicBase = resolvePublicMediaBaseUrl();
  const videoUrl =
    item.public_video_url ||
    (publicBase ? `${publicBase}/api/media/${encodeURI(item.video_path)}` : "");
  const coverUrl =
    item.public_cover_url ||
    (publicBase && item.cover_path
      ? `${publicBase}/api/media/${encodeURI(item.cover_path)}`
      : "");

  if (!videoUrl || !videoUrl.startsWith("https://")) {
    throw new Error(
      "Meta Instagram Content Publishing API requires a publicly reachable HTTPS video URL. Configure a Public Media Base URL (e.g. Cloudflare Tunnel / ngrok / production domain) in Settings or provide a public HTTPS video URL on this calendar item."
    );
  }

  const { accessToken, authMode, igUserId } = getAccountToken(item.account_id);
  const base = getApiBase(authMode);

  const hashtags: string[] = item.hashtags_json ? JSON.parse(item.hashtags_json) : [];
  const fullCaption = [
    item.caption.trim(),
    hashtags.length ? hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ") : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  db.prepare(
    "UPDATE calendar_items SET publish_status = 'uploading', publish_error = NULL, updated_at = ? WHERE id = ?"
  ).run(new Date().toISOString(), item.id);

  try {
    // Step 1: Create Reel Media Container
    const createParams = new URLSearchParams({
      media_type: "REELS",
      video_url: videoUrl,
      caption: fullCaption,
      share_to_feed: "true",
      access_token: accessToken,
    });
    if (coverUrl && coverUrl.startsWith("https://")) {
      createParams.set("cover_url", coverUrl);
    }

    const containerRes = await graphFetch<{ id: string }>(
      `${base}/${igUserId}/media`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: createParams.toString(),
      }
    );

    const containerId = containerRes.id;
    db.prepare(
      "UPDATE calendar_items SET ig_container_id = ?, publish_status = 'processing', updated_at = ? WHERE id = ?"
    ).run(containerId, new Date().toISOString(), item.id);

    // Step 2: Poll container processing status (up to ~120s)
    let ready = false;
    for (let attempt = 0; attempt < 24; attempt++) {
      await new Promise((r) => setTimeout(r, 5000));
      const statusRes = await graphFetch<{ status_code?: string; status?: string }>(
        `${base}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(
          accessToken
        )}`
      );
      if (statusRes.status_code === "FINISHED") {
        ready = true;
        break;
      }
      if (statusRes.status_code === "ERROR" || statusRes.status_code === "EXPIRED") {
        throw new Error(
          `Instagram media container failed (${statusRes.status_code}): ${
            statusRes.status || "Unknown media processing error"
          }`
        );
      }
    }

    if (!ready) {
      throw new Error("Timed out waiting for Instagram to finish processing the Reel video.");
    }

    // Step 3: Publish Container
    const publishParams = new URLSearchParams({
      creation_id: containerId,
      access_token: accessToken,
    });
    const publishRes = await graphFetch<{ id: string }>(
      `${base}/${igUserId}/media_publish`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: publishParams.toString(),
      }
    );

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE calendar_items SET
        publish_status = 'published',
        ig_published_media_id = ?,
        published_at = ?,
        publish_error = NULL,
        updated_at = ?
       WHERE id = ?`
    ).run(publishRes.id, now, now, item.id);

    logAudit("reel_published", "calendar_item", item.id, {
      containerId,
      mediaId: publishRes.id,
    });

    return { containerId, mediaId: publishRes.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare(
      "UPDATE calendar_items SET publish_status = 'failed', publish_error = ?, updated_at = ? WHERE id = ?"
    ).run(msg, new Date().toISOString(), item.id);
    logAudit("reel_publish_failed", "calendar_item", item.id, { error: msg });
    throw err;
  }
}

export interface IgMediaComment {
  id: string;
  igMediaId: string;
  mediaCaption: string | null;
  mediaPermalink: string | null;
  mediaViews: number;
  username: string;
  text: string;
  timestamp: string;
  likeCount: number;
  alreadyRepliedByOwner: boolean;
  existingReplies: Array<{ id: string; username: string; text: string; timestamp: string }>;
}

/**
 * Fetches recent comments across the account's latest synced Instagram media
 * using the Meta Graph API. Returns partial results + warnings if any media fails.
 */
export async function fetchRecentMediaComments(
  accountId: string,
  mediaLimit = 8
): Promise<{ comments: IgMediaComment[]; warnings: string[] }> {
  const db = getDb();
  const account = db
    .prepare("SELECT username FROM ig_accounts WHERE id = ?")
    .get(accountId) as { username: string } | undefined;
  const ownerUsername = (account?.username || "").toLowerCase();

  const { accessToken, authMode } = getAccountToken(accountId);
  const base = getApiBase(authMode);

  const mediaRows = db
    .prepare(
      `SELECT ig_media_id, caption, permalink, views
       FROM ig_media
       WHERE account_id = ? AND ig_media_id IS NOT NULL
       ORDER BY timestamp DESC
       LIMIT ?`
    )
    .all(accountId, mediaLimit) as Array<{
    ig_media_id: string;
    caption: string | null;
    permalink: string | null;
    views: number;
  }>;

  const comments: IgMediaComment[] = [];
  const warnings: string[] = [];

  for (const media of mediaRows) {
    // Skip synthetic/mock media IDs if any exist in local DB
    if (!/^\d+$/.test(media.ig_media_id)) continue;

    try {
      const url = `${base}/${media.ig_media_id}/comments?fields=${encodeURIComponent(
        "id,text,username,timestamp,like_count,replies{id,text,username,timestamp}"
      )}&limit=25&access_token=${encodeURIComponent(accessToken)}`;

      const res = await graphFetch<{
        data?: Array<{
          id: string;
          text?: string;
          username?: string;
          timestamp?: string;
          like_count?: number;
          replies?: {
            data?: Array<{
              id: string;
              text?: string;
              username?: string;
              timestamp?: string;
            }>;
          };
        }>;
      }>(url);

      for (const c of res.data || []) {
        const replies = (c.replies?.data || []).map((r) => ({
          id: r.id,
          username: r.username || "user",
          text: r.text || "",
          timestamp: r.timestamp || "",
        }));
        const alreadyRepliedByOwner =
          Boolean(ownerUsername) &&
          replies.some((r) => r.username.toLowerCase() === ownerUsername);

        comments.push({
          id: c.id,
          igMediaId: media.ig_media_id,
          mediaCaption: media.caption,
          mediaPermalink: media.permalink,
          mediaViews: media.views || 0,
          username: c.username || "viewer",
          text: c.text || "",
          timestamp: c.timestamp || new Date().toISOString(),
          likeCount: c.like_count || 0,
          alreadyRepliedByOwner,
          existingReplies: replies,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Media ${media.ig_media_id}: ${msg}`);
      // Stop early if permission/token error applies to all media
      if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("token")) {
        break;
      }
    }
  }

  comments.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return { comments, warnings };
}

/**
 * Posts a reply to a specific Instagram comment using the Meta Graph API.
 */
export async function replyToInstagramComment(
  accountId: string,
  commentId: string,
  message: string
): Promise<{ replyId: string }> {
  const cleanMessage = message.trim();
  if (!cleanMessage) {
    throw new Error("Reply message cannot be empty.");
  }

  const { accessToken, authMode } = getAccountToken(accountId);
  const base = getApiBase(authMode);

  const params = new URLSearchParams({
    message: cleanMessage,
    access_token: accessToken,
  });

  const res = await graphFetch<{ id: string }>(`${base}/${commentId}/replies`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  logAudit("comment_replied", "ig_comment", commentId, {
    replyId: res.id,
    preview: cleanMessage.slice(0, 80),
  });

  return { replyId: res.id };
}
