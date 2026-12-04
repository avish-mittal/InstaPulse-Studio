import fs from "node:fs";
import path from "node:path";

const ROOT_DIR = process.cwd();
export const DATA_DIR = path.join(ROOT_DIR, "data");
export const MEDIA_DIRS = {
  uploads: path.join(DATA_DIR, "uploads"),
  voiceovers: path.join(DATA_DIR, "voiceovers"),
  covers: path.join(DATA_DIR, "covers"),
  renders: path.join(DATA_DIR, "renders"),
  audio: path.join(DATA_DIR, "audio"),
  temp: path.join(DATA_DIR, "temp"),
} as const;

export function ensureDataDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  for (const dir of Object.values(MEDIA_DIRS)) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function resolveSafeMediaPath(relativeOrAbs: string): string | null {
  ensureDataDirs();
  const resolved = path.isAbsolute(relativeOrAbs)
    ? path.resolve(relativeOrAbs)
    : path.resolve(DATA_DIR, relativeOrAbs);

  const normalizedData = path.resolve(DATA_DIR) + path.sep;
  if (!resolved.startsWith(normalizedData) && resolved !== path.resolve(DATA_DIR)) {
    return null;
  }
  return resolved;
}

export function toRelativeDataPath(absPath: string): string {
  return path.relative(DATA_DIR, absPath).replace(/\\/g, "/");
}

export function getMediaServingUrl(relativeDataPath: string, baseUrl?: string): string {
  const clean = relativeDataPath.replace(/^\/+/, "").replace(/\\/g, "/");
  const encoded = clean
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  const prefix = baseUrl ? baseUrl.replace(/\/+$/, "") : "";
  return `${prefix}/api/media/${encoded}`;
}
