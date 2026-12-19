import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DATA_DIR, ensureDataDirs } from "./storage";
import { decryptSecret, encryptSecret } from "./crypto";

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureDataDirs();
  const dbPath = path.join(DATA_DIR, "instapulse.db");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  initSchema(db);
  seedDefaults(db);
  dbInstance = db;
  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vault_secrets (
      key TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ig_accounts (
      id TEXT PRIMARY KEY,
      ig_user_id TEXT UNIQUE NOT NULL,
      username TEXT NOT NULL,
      name TEXT,
      biography TEXT,
      website TEXT,
      profile_picture_url TEXT,
      account_type TEXT,
      auth_mode TEXT NOT NULL,
      followers_count INTEGER DEFAULT 0,
      follows_count INTEGER DEFAULT 0,
      media_count INTEGER DEFAULT 0,
      token_ciphertext TEXT NOT NULL,
      token_iv TEXT NOT NULL,
      token_tag TEXT NOT NULL,
      token_expires_at TEXT,
      page_id TEXT,
      page_name TEXT,
      niche TEXT,
      target_audience TEXT,
      last_synced_at TEXT,
      is_active INTEGER DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ig_insights_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      period TEXT NOT NULL,
      metric_date TEXT NOT NULL,
      reach INTEGER DEFAULT 0,
      views INTEGER DEFAULT 0,
      accounts_engaged INTEGER DEFAULT 0,
      total_interactions INTEGER DEFAULT 0,
      profile_views INTEGER DEFAULT 0,
      website_clicks INTEGER DEFAULT 0,
      follower_count INTEGER DEFAULT 0,
      demographics_json TEXT,
      raw_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ig_media (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      ig_media_id TEXT UNIQUE NOT NULL,
      caption TEXT,
      media_type TEXT,
      media_product_type TEXT,
      permalink TEXT,
      media_url TEXT,
      thumbnail_url TEXT,
      timestamp TEXT,
      like_count INTEGER DEFAULT 0,
      comments_count INTEGER DEFAULT 0,
      views INTEGER DEFAULT 0,
      reach INTEGER DEFAULT 0,
      saved INTEGER DEFAULT 0,
      shares INTEGER DEFAULT 0,
      total_interactions INTEGER DEFAULT 0,
      avg_watch_time_ms INTEGER DEFAULT 0,
      engagement_rate REAL DEFAULT 0,
      last_synced_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS competitors (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      username TEXT NOT NULL,
      ig_id TEXT,
      name TEXT,
      biography TEXT,
      profile_picture_url TEXT,
      followers_count INTEGER DEFAULT 0,
      follows_count INTEGER DEFAULT 0,
      media_count INTEGER DEFAULT 0,
      avg_likes REAL DEFAULT 0,
      avg_comments REAL DEFAULT 0,
      engagement_rate REAL DEFAULT 0,
      top_media_json TEXT,
      error_message TEXT,
      last_synced_at TEXT NOT NULL,
      UNIQUE(account_id, username)
    );

    CREATE TABLE IF NOT EXISTS hashtag_queries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      hashtag TEXT NOT NULL,
      ig_hashtag_id TEXT,
      top_media_json TEXT,
      recent_media_json TEXT,
      queried_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audio_tracks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      artist TEXT,
      mood TEXT,
      bpm INTEGER,
      genre TEXT,
      duration_sec REAL DEFAULT 0,
      source_type TEXT NOT NULL,
      file_path TEXT,
      instagram_audio_ref TEXT,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reel_projects (
      id TEXT PRIMARY KEY,
      account_id TEXT,
      title TEXT NOT NULL,
      topic TEXT,
      niche_angle TEXT,
      viral_score_reason TEXT,
      hook TEXT,
      script TEXT,
      scenes_json TEXT,
      caption TEXT,
      hashtags_json TEXT,
      seo_keywords_json TEXT,
      audio_recommendation_json TEXT,
      selected_audio_id TEXT,
      voiceover_path TEXT,
      voiceover_engine TEXT,
      voiceover_voice TEXT,
      voiceover_duration_sec REAL DEFAULT 0,
      cover_path TEXT,
      cover_config_json TEXT,
      editor_config_json TEXT,
      source_clips_json TEXT,
      rendered_video_path TEXT,
      render_status TEXT DEFAULT 'idle',
      render_progress INTEGER DEFAULT 0,
      render_error TEXT,
      quality_score INTEGER DEFAULT 0,
      quality_report_json TEXT,
      status TEXT DEFAULT 'draft',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS calendar_items (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      project_id TEXT,
      title TEXT NOT NULL,
      caption TEXT NOT NULL,
      hashtags_json TEXT,
      video_path TEXT NOT NULL,
      cover_path TEXT,
      public_video_url TEXT,
      public_cover_url TEXT,
      scheduled_at TEXT NOT NULL,
      best_time_score INTEGER DEFAULT 0,
      best_time_reason TEXT,
      quality_score INTEGER DEFAULT 0,
      quality_report_json TEXT,
      approval_status TEXT NOT NULL DEFAULT 'pending_approval',
      approved_by TEXT,
      approved_at TEXT,
      approval_notes TEXT,
      publish_status TEXT NOT NULL DEFAULT 'scheduled',
      ig_container_id TEXT,
      ig_published_media_id TEXT,
      publish_error TEXT,
      published_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS strategy_reports (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      niche_analysis TEXT,
      audience_insights TEXT,
      content_pillars_json TEXT,
      viral_ideas_json TEXT,
      best_posting_times_json TEXT,
      growth_recommendations_json TEXT,
      feedback_loop_notes TEXT,
      ai_provider TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Safe migrations for existing databases
  const addColumnIfMissing = (table: string, colDef: string) => {
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef};`);
    } catch {
      // Column already exists
    }
  };
  addColumnIfMissing("reel_projects", "quality_score INTEGER DEFAULT 0");
  addColumnIfMissing("reel_projects", "quality_report_json TEXT");
  addColumnIfMissing("reel_projects", "series_id TEXT");
  addColumnIfMissing("reel_projects", "part_number INTEGER");
  addColumnIfMissing("reel_projects", "character_ids_json TEXT");
  addColumnIfMissing("reel_projects", "previous_part_summary TEXT");
  addColumnIfMissing("calendar_items", "quality_score INTEGER DEFAULT 0");
  addColumnIfMissing("calendar_items", "quality_report_json TEXT");

  db.exec(`
    CREATE TABLE IF NOT EXISTS character_personas (
      id TEXT PRIMARY KEY,
      account_id TEXT,
      name TEXT NOT NULL,
      role_description TEXT,
      visual_appearance_json TEXT NOT NULL,
      voice_engine TEXT DEFAULT 'auto',
      voice_id TEXT,
      voice_style_notes TEXT,
      is_default INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_series (
      id TEXT PRIMARY KEY,
      account_id TEXT,
      title TEXT NOT NULL,
      premise TEXT,
      visual_style TEXT DEFAULT 'paper_cartoon_2d',
      default_character_ids_json TEXT,
      narrator_voice_engine TEXT DEFAULT 'auto',
      narrator_voice_id TEXT,
      tag_prefix TEXT DEFAULT 'PART',
      total_parts_planned INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reel_learnings (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      ig_media_id TEXT,
      calendar_item_id TEXT,
      title TEXT,
      topic TEXT,
      hook_used TEXT,
      views INTEGER DEFAULT 0,
      reach INTEGER DEFAULT 0,
      saved INTEGER DEFAULT 0,
      shares INTEGER DEFAULT 0,
      avg_watch_time_ms INTEGER DEFAULT 0,
      engagement_rate REAL DEFAULT 0,
      what_worked TEXT NOT NULL,
      avoid_next_time_json TEXT NOT NULL,
      next_reel_directives TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_manager_reports (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      report_json TEXT NOT NULL,
      ai_provider TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS comment_replies (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      ig_media_id TEXT NOT NULL,
      comment_id TEXT NOT NULL UNIQUE,
      commenter_username TEXT,
      comment_text TEXT NOT NULL,
      reply_text TEXT NOT NULL,
      tone TEXT DEFAULT 'chill_hinglish',
      status TEXT NOT NULL DEFAULT 'draft',
      ig_reply_id TEXT,
      error_message TEXT,
      replied_at TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

export function resolveDefaultAppUrl(): string {
  if (process.env.APP_BASE_URL?.trim()) return process.env.APP_BASE_URL.trim().replace(/\/+$/, "");
  if (process.env.RAILWAY_PUBLIC_DOMAIN?.trim()) {
    return `https://${process.env.RAILWAY_PUBLIC_DOMAIN.trim().replace(/^https?:\/\//, "")}`;
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`;
  }
  if (process.env.VERCEL_URL?.trim()) {
    return `https://${process.env.VERCEL_URL.trim()}`;
  }
  return "https://instapulse-studio-production.up.railway.app";
}

export function resolvePublicMediaBaseUrl(): string {
  const saved = getSetting("public_media_base_url", "").trim();
  if (saved && saved.startsWith("https://") && !saved.includes("localhost")) {
    return saved.replace(/\/+$/, "");
  }
  if (process.env.PUBLIC_MEDIA_BASE_URL?.trim()) {
    return process.env.PUBLIC_MEDIA_BASE_URL.trim().replace(/\/+$/, "");
  }
  if (process.env.RAILWAY_PUBLIC_DOMAIN?.trim()) {
    return `https://${process.env.RAILWAY_PUBLIC_DOMAIN.trim().replace(/^https?:\/\//, "")}`;
  }
  const fallback = resolveDefaultAppUrl();
  return fallback.startsWith("https://") ? fallback : "";
}

function seedDefaults(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const defaultAppUrl = resolveDefaultAppUrl();
  const defaultPublicMedia =
    process.env.PUBLIC_MEDIA_BASE_URL?.trim() ||
    (process.env.RAILWAY_PUBLIC_DOMAIN?.trim()
      ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN.trim().replace(/^https?:\/\//, "")}`
      : process.env.VERCEL === "1"
      ? defaultAppUrl
      : "");
  const defaults: Record<string, string> = {
    require_approval_before_publish: "true",
    auto_publish_approved: "false",
    autopilot_auto_publish: "false",
    autopilot_content_mode: "trending_all",
    autopilot_enabled: "true",
    autopilot_interval_hours: "24",
    autopilot_target_queue: "2",
    autopilot_last_run_at: "",
    autopilot_last_status: "idle",
    autopilot_last_step: "",
    autopilot_last_error: "",
    analytics_sync_interval_hours: "6",
    preferred_ai_provider: "auto",
    preferred_tts_provider: "auto",
    default_visual_style: "paper_cartoon_2d",
    media_auto_cleanup_enabled: "true",
    media_temp_max_age_hours: "24",
    media_orphan_grace_hours: "6",
    media_published_retention_days: "30",
    app_base_url: defaultAppUrl,
    public_media_base_url: defaultPublicMedia,
  };

  const stmt = db.prepare(
    "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)"
  );
  for (const [k, v] of Object.entries(defaults)) {
    stmt.run(k, v, now);
  }

  // Refresh stale localhost/vercel URLs automatically when running on Railway or explicit APP_BASE_URL
  if (process.env.RAILWAY_PUBLIC_DOMAIN?.trim() || process.env.APP_BASE_URL?.trim()) {
    const existingAppBase = db
      .prepare("SELECT value FROM app_settings WHERE key = 'app_base_url'")
      .get() as { value: string } | undefined;
    if (
      existingAppBase &&
      (existingAppBase.value.includes("localhost") ||
        (process.env.VERCEL !== "1" && existingAppBase.value.includes("vercel.app")))
    ) {
      db.prepare("UPDATE app_settings SET value = ?, updated_at = ? WHERE key = 'app_base_url'").run(
        defaultAppUrl,
        now
      );
    }
  }
  if (defaultPublicMedia) {
    const existingPublicMedia = db
      .prepare("SELECT value FROM app_settings WHERE key = 'public_media_base_url'")
      .get() as { value: string } | undefined;
    if (existingPublicMedia && !existingPublicMedia.value.trim()) {
      db.prepare(
        "UPDATE app_settings SET value = ?, updated_at = ? WHERE key = 'public_media_base_url'"
      ).run(defaultPublicMedia, now);
    }
  }
}

export function getSetting(key: string, fallback = ""): string {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, new Date().toISOString());
}

export function setVaultSecret(key: string, plaintext: string): void {
  const db = getDb();
  if (!plaintext.trim()) {
    db.prepare("DELETE FROM vault_secrets WHERE key = ?").run(key);
    return;
  }
  const enc = encryptSecret(plaintext.trim());
  db.prepare(
    `INSERT INTO vault_secrets (key, ciphertext, iv, auth_tag, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       ciphertext = excluded.ciphertext,
       iv = excluded.iv,
       auth_tag = excluded.auth_tag,
       updated_at = excluded.updated_at`
  ).run(key, enc.ciphertext, enc.iv, enc.authTag, new Date().toISOString());
}

export function getVaultSecret(key: string, envFallbackName?: string): string | null {
  const db = getDb();
  const row = db
    .prepare("SELECT ciphertext, iv, auth_tag FROM vault_secrets WHERE key = ?")
    .get(key) as { ciphertext: string; iv: string; auth_tag: string } | undefined;

  if (row) {
    try {
      return decryptSecret({
        ciphertext: row.ciphertext,
        iv: row.iv,
        authTag: row.auth_tag,
      });
    } catch {
      return null;
    }
  }
  if (envFallbackName && process.env[envFallbackName]) {
    return process.env[envFallbackName]!.trim();
  }
  return null;
}

export function logAudit(
  action: string,
  entityType: string,
  entityId: string | null,
  details: unknown
): void {
  const db = getDb();
  db.prepare(
    "INSERT INTO audit_logs (action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(
    action,
    entityType,
    entityId,
    typeof details === "string" ? details : JSON.stringify(details),
    new Date().toISOString()
  );
}
