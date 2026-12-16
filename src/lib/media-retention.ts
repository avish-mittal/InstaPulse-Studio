import fs from "node:fs";
import path from "node:path";
import { getDb, getSetting, logAudit } from "./db";
import { DATA_DIR, MEDIA_DIRS, ensureDataDirs, toRelativeDataPath } from "./storage";

export type MediaFolderKey = keyof typeof MEDIA_DIRS;

export interface RetentionPolicy {
  autoCleanupEnabled: boolean;
  tempMaxAgeHours: number;
  orphanGraceHours: number;
  publishedRetentionDays: number;
}

export interface FolderUsage {
  folder: MediaFolderKey;
  files: number;
  bytes: number;
  reclaimableTempFiles: number;
  reclaimableTempBytes: number;
  reclaimableOrphanFiles: number;
  reclaimableOrphanBytes: number;
  reclaimablePublishedFiles: number;
  reclaimablePublishedBytes: number;
}

export interface StorageAuditReport {
  scannedAt: string;
  dataDir: string;
  policy: RetentionPolicy;
  totalFiles: number;
  totalBytes: number;
  protectedFiles: number;
  reclaimableSafeFiles: number;
  reclaimableSafeBytes: number;
  reclaimablePublishedFiles: number;
  reclaimablePublishedBytes: number;
  folders: FolderUsage[];
}

export interface CleanupResult {
  dryRun: boolean;
  mode: "safe_temp_orphans" | "include_published";
  deletedFiles: number;
  freedBytes: number;
  skippedProtected: number;
  deletedPaths: string[];
  errors: string[];
}

interface ScannedFile {
  absPath: string;
  relPath: string;
  folder: MediaFolderKey;
  size: number;
  mtimeMs: number;
}

function normalizeRel(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (path.isAbsolute(trimmed)) {
    return toRelativeDataPath(trimmed);
  }
  return trimmed.replace(/^\/+/, "").replace(/\\/g, "/");
}

export function getRetentionPolicy(): RetentionPolicy {
  const enabled = getSetting("media_auto_cleanup_enabled", "true") !== "false";
  const tempMaxAgeHours = Math.max(1, Number(getSetting("media_temp_max_age_hours", "24")) || 24);
  const orphanGraceHours = Math.max(1, Number(getSetting("media_orphan_grace_hours", "6")) || 6);
  const publishedRetentionDays = Math.max(
    0,
    Number(getSetting("media_published_retention_days", "30")) || 0
  );
  return {
    autoCleanupEnabled: enabled,
    tempMaxAgeHours,
    orphanGraceHours,
    publishedRetentionDays,
  };
}

function collectProtectedAndPublishedSets(publishedRetentionDays: number): {
  activeProtected: Set<string>;
  publishedEligible: Set<string>;
} {
  const db = getDb();
  const activeProtected = new Set<string>();
  const publishedCandidates = new Set<string>();

  const addProtected = (raw: string | null | undefined) => {
    const rel = normalizeRel(raw);
    if (!rel) return;
    activeProtected.add(rel);
    if (rel.endsWith(".mp3")) {
      activeProtected.add(`${rel}.words.json`);
    }
  };

  const addPublishedCandidate = (raw: string | null | undefined) => {
    const rel = normalizeRel(raw);
    if (!rel) return;
    publishedCandidates.add(rel);
    if (rel.endsWith(".mp3")) {
      publishedCandidates.add(`${rel}.words.json`);
    }
  };

  const cutoffMs =
    publishedRetentionDays > 0
      ? Date.now() - publishedRetentionDays * 24 * 60 * 60 * 1000
      : Number.POSITIVE_INFINITY;

  // 1. Protect all audio library tracks
  const tracks = db.prepare("SELECT file_path FROM audio_tracks WHERE file_path IS NOT NULL").all() as Array<{
    file_path: string;
  }>;
  for (const t of tracks) {
    addProtected(t.file_path);
  }

  // 2. Protect all reel_projects that are NOT solely old published items
  const projects = db
    .prepare(
      `SELECT id, status, updated_at, rendered_video_path, voiceover_path, cover_path, source_clips_json
       FROM reel_projects`
    )
    .all() as Array<{
    id: string;
    status: string | null;
    updated_at: string;
    rendered_video_path: string | null;
    voiceover_path: string | null;
    cover_path: string | null;
    source_clips_json: string | null;
  }>;

  const projectCalendarStatuses = new Map<string, Set<string>>();
  const calRows = db
    .prepare(
      `SELECT project_id, publish_status, published_at, updated_at, video_path, cover_path
       FROM calendar_items`
    )
    .all() as Array<{
    project_id: string | null;
    publish_status: string;
    published_at: string | null;
    updated_at: string;
    video_path: string;
    cover_path: string | null;
  }>;

  for (const cal of calRows) {
    if (cal.project_id) {
      if (!projectCalendarStatuses.has(cal.project_id)) {
        projectCalendarStatuses.set(cal.project_id, new Set());
      }
      projectCalendarStatuses.get(cal.project_id)!.add(cal.publish_status);
    }

    const refTime = Date.parse(cal.published_at || cal.updated_at || "");
    const isOldPublished =
      cal.publish_status === "published" &&
      publishedRetentionDays > 0 &&
      Number.isFinite(refTime) &&
      refTime < cutoffMs;

    if (isOldPublished) {
      addPublishedCandidate(cal.video_path);
      addPublishedCandidate(cal.cover_path);
    } else {
      addProtected(cal.video_path);
      addProtected(cal.cover_path);
    }
  }

  for (const proj of projects) {
    const calStatuses = projectCalendarStatuses.get(proj.id);
    const hasPendingCal =
      calStatuses &&
      Array.from(calStatuses).some((s) => s !== "published" && s !== "failed");
    const isPublishedOnly =
      (proj.status === "published" || (calStatuses && calStatuses.has("published") && !hasPendingCal)) &&
      publishedRetentionDays > 0 &&
      Date.parse(proj.updated_at) < cutoffMs;

    const addTarget = isPublishedOnly ? addPublishedCandidate : addProtected;
    addTarget(proj.rendered_video_path);
    addTarget(proj.voiceover_path);
    addTarget(proj.cover_path);

    if (proj.source_clips_json) {
      try {
        const clips = JSON.parse(proj.source_clips_json) as Array<string | { path?: string; clipPath?: string }>;
        if (Array.isArray(clips)) {
          for (const c of clips) {
            if (typeof c === "string") addTarget(c);
            else if (c && typeof c === "object") addTarget(c.path || c.clipPath);
          }
        }
      } catch {
        // Ignore malformed source_clips_json
      }
    }
  }

  // Never mark a file as published-eligible if it is also actively protected by another project/track
  const publishedEligible = new Set<string>();
  for (const rel of publishedCandidates) {
    if (!activeProtected.has(rel)) {
      publishedEligible.add(rel);
    }
  }

  return { activeProtected, publishedEligible };
}

function walkDir(dir: string, folder: MediaFolderKey, out: ScannedFile[]): void {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const absPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(absPath, folder, out);
    } else if (entry.isFile()) {
      try {
        const stat = fs.statSync(absPath);
        out.push({
          absPath,
          relPath: toRelativeDataPath(absPath),
          folder,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      } catch {
        // Skip unreadable file
      }
    }
  }
}

function isProtectedSystemTempFile(relPath: string): boolean {
  const base = path.basename(relPath);
  return base.startsWith("paper-grain-");
}

function classifyFiles(policy: RetentionPolicy) {
  ensureDataDirs();
  const { activeProtected, publishedEligible } = collectProtectedAndPublishedSets(
    policy.publishedRetentionDays
  );

  const now = Date.now();
  const tempCutoffMs = now - policy.tempMaxAgeHours * 60 * 60 * 1000;
  const orphanCutoffMs = now - policy.orphanGraceHours * 60 * 60 * 1000;

  const folderMap = new Map<MediaFolderKey, FolderUsage>();
  for (const key of Object.keys(MEDIA_DIRS) as MediaFolderKey[]) {
    folderMap.set(key, {
      folder: key,
      files: 0,
      bytes: 0,
      reclaimableTempFiles: 0,
      reclaimableTempBytes: 0,
      reclaimableOrphanFiles: 0,
      reclaimableOrphanBytes: 0,
      reclaimablePublishedFiles: 0,
      reclaimablePublishedBytes: 0,
    });
  }

  const tempTargets: ScannedFile[] = [];
  const orphanTargets: ScannedFile[] = [];
  const publishedTargets: ScannedFile[] = [];
  let protectedCount = 0;

  for (const [folder, dir] of Object.entries(MEDIA_DIRS) as Array<[MediaFolderKey, string]>) {
    const files: ScannedFile[] = [];
    walkDir(dir, folder, files);
    const usage = folderMap.get(folder)!;

    for (const f of files) {
      usage.files += 1;
      usage.bytes += f.size;

      if (activeProtected.has(f.relPath) || isProtectedSystemTempFile(f.relPath)) {
        protectedCount += 1;
        continue;
      }

      if (folder === "temp") {
        if (f.mtimeMs < tempCutoffMs) {
          usage.reclaimableTempFiles += 1;
          usage.reclaimableTempBytes += f.size;
          tempTargets.push(f);
        } else {
          protectedCount += 1;
        }
        continue;
      }

      if (publishedEligible.has(f.relPath)) {
        usage.reclaimablePublishedFiles += 1;
        usage.reclaimablePublishedBytes += f.size;
        publishedTargets.push(f);
        continue;
      }

      // Not referenced anywhere -> orphan if older than grace period
      if (f.mtimeMs < orphanCutoffMs) {
        usage.reclaimableOrphanFiles += 1;
        usage.reclaimableOrphanBytes += f.size;
        orphanTargets.push(f);
      } else {
        protectedCount += 1;
      }
    }
  }

  return {
    folderMap,
    tempTargets,
    orphanTargets,
    publishedTargets,
    protectedCount,
  };
}

export function scanMediaStorage(policyOverride?: Partial<RetentionPolicy>): StorageAuditReport {
  const policy = { ...getRetentionPolicy(), ...policyOverride };
  const { folderMap, tempTargets, orphanTargets, publishedTargets, protectedCount } =
    classifyFiles(policy);

  const folders = Array.from(folderMap.values());
  const totalFiles = folders.reduce((acc, f) => acc + f.files, 0);
  const totalBytes = folders.reduce((acc, f) => acc + f.bytes, 0);
  const reclaimableSafeFiles = tempTargets.length + orphanTargets.length;
  const reclaimableSafeBytes =
    tempTargets.reduce((a, f) => a + f.size, 0) + orphanTargets.reduce((a, f) => a + f.size, 0);
  const reclaimablePublishedFiles = publishedTargets.length;
  const reclaimablePublishedBytes = publishedTargets.reduce((a, f) => a + f.size, 0);

  return {
    scannedAt: new Date().toISOString(),
    dataDir: DATA_DIR,
    policy,
    totalFiles,
    totalBytes,
    protectedFiles: protectedCount,
    reclaimableSafeFiles,
    reclaimableSafeBytes,
    reclaimablePublishedFiles,
    reclaimablePublishedBytes,
    folders,
  };
}

export function runMediaCleanup(options?: {
  mode?: "safe_temp_orphans" | "include_published";
  dryRun?: boolean;
  policyOverride?: Partial<RetentionPolicy>;
}): CleanupResult {
  const mode = options?.mode || "safe_temp_orphans";
  const dryRun = Boolean(options?.dryRun);
  const policy = { ...getRetentionPolicy(), ...options?.policyOverride };
  const { tempTargets, orphanTargets, publishedTargets, protectedCount } = classifyFiles(policy);

  const targets =
    mode === "include_published"
      ? [...tempTargets, ...orphanTargets, ...publishedTargets]
      : [...tempTargets, ...orphanTargets];

  const deletedPaths: string[] = [];
  const errors: string[] = [];
  let freedBytes = 0;

  for (const file of targets) {
    if (dryRun) {
      deletedPaths.push(file.relPath);
      freedBytes += file.size;
      continue;
    }

    try {
      if (fs.existsSync(file.absPath)) {
        fs.unlinkSync(file.absPath);
        deletedPaths.push(file.relPath);
        freedBytes += file.size;
      }
    } catch (err) {
      errors.push(`${file.relPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!dryRun && deletedPaths.length > 0) {
    logAudit("media_retention_cleanup", "storage", mode, {
      deletedFiles: deletedPaths.length,
      freedBytes,
      mode,
    });
  }

  return {
    dryRun,
    mode,
    deletedFiles: deletedPaths.length,
    freedBytes,
    skippedProtected: protectedCount,
    deletedPaths,
    errors,
  };
}
