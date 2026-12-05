import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { MEDIA_DIRS, ensureDataDirs, resolveSafeMediaPath, toRelativeDataPath } from "./storage";
import type { CoverConfig } from "./types";

const execFileAsync = promisify(execFile);

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapLines(text: string, maxCharsPerLine: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length > maxCharsPerLine && current) {
      lines.push(current);
      current = word;
    } else {
      current = (current + " " + word).trim();
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 4);
}

export async function generateReelCover(input: {
  projectId: string;
  config: CoverConfig;
}): Promise<{ relativePath: string }> {
  ensureDataDirs();
  const width = 1080;
  const height = 1920;
  const outPath = path.join(MEDIA_DIRS.covers, `cover-${input.projectId}-${Date.now()}.png`);

  const cfg = input.config;
  const accent = cfg.accentColor || "#F43F5E";
  const bg = cfg.backgroundColor || "#0F172A";
  const headlineLines = wrapLines(cfg.headline || "STOP SCROLLING", 14);
  const subLines = wrapLines(cfg.subheadline || "", 26);

  let backgroundBuffer: Buffer | null = null;
  if (cfg.sourceFramePath) {
    const safeSrc = resolveSafeMediaPath(cfg.sourceFramePath);
    if (safeSrc && fs.existsSync(safeSrc)) {
      let imageInputPath = safeSrc;
      if (/\.(mp4|mov|webm|mkv)$/i.test(safeSrc)) {
        const extractedFrame = path.join(MEDIA_DIRS.temp, `frame-${Date.now()}.png`);
        await execFileAsync("ffmpeg", [
          "-y",
          "-ss",
          "00:00:01",
          "-i",
          safeSrc,
          "-frames:v",
          "1",
          extractedFrame,
        ]);
        imageInputPath = extractedFrame;
      }
      backgroundBuffer = await sharp(imageInputPath)
        .resize(width, height, { fit: "cover" })
        .modulate({ brightness: 0.72, saturation: 1.15 })
        .toBuffer();
    }
  }

  const headlineTspans = headlineLines
    .map(
      (line, idx) =>
        `<tspan x="540" dy="${idx === 0 ? 0 : 108}">${escapeXml(line.toUpperCase())}</tspan>`
    )
    .join("");

  const subStartY = 890 + headlineLines.length * 108;
  const subTspans = subLines
    .map(
      (line, idx) =>
        `<tspan x="540" dy="${idx === 0 ? 0 : 54}">${escapeXml(line)}</tspan>`
    )
    .join("");

  const gradientBg =
    cfg.template === "neon_pulse"
      ? `<linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
           <stop offset="0%" stop-color="#09090B" />
           <stop offset="50%" stop-color="${escapeXml(bg)}" />
           <stop offset="100%" stop-color="${escapeXml(accent)}" stop-opacity="0.7" />
         </linearGradient>`
      : `<linearGradient id="bgGrad" x1="0%" y1="0%" x2="0%" y2="100%">
           <stop offset="0%" stop-color="${escapeXml(bg)}" />
           <stop offset="60%" stop-color="#090D16" />
           <stop offset="100%" stop-color="${escapeXml(accent)}" stop-opacity="0.45" />
         </linearGradient>`;

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    ${gradientBg}
    <linearGradient id="scrim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.45" />
      <stop offset="45%" stop-color="#000000" stop-opacity="0.65" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0.82" />
    </linearGradient>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="120%">
      <feDropShadow dx="0" dy="8" stdDeviation="16" flood-color="#000000" flood-opacity="0.75"/>
    </filter>
  </defs>

  ${backgroundBuffer ? `<rect width="${width}" height="${height}" fill="url(#scrim)" />` : `<rect width="${width}" height="${height}" fill="url(#bgGrad)" />`}

  ${
    backgroundBuffer
      ? ""
      : `<!-- Decorative glow & frame only when no photo/video frame background -->
         <circle cx="540" cy="760" r="420" fill="${escapeXml(accent)}" opacity="0.16" />
         <rect x="70" y="420" width="940" height="1080" rx="48" fill="#0B0F19" fill-opacity="${
           cfg.template === "editorial_glass" ? "0.52" : "0.28"
         }" stroke="${escapeXml(accent)}" stroke-opacity="0.45" stroke-width="3" />`
  }

  ${
    cfg.badgeText
      ? `<g>
           <rect x="330" y="540" width="420" height="68" rx="34" fill="${escapeXml(accent)}" />
           <text x="540" y="585" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="800" fill="#FFFFFF" letter-spacing="2">${escapeXml(
             cfg.badgeText.toUpperCase()
           )}</text>
         </g>`
      : ""
  }

  <text x="540" y="830" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="94" font-weight="900" fill="#FFFFFF" filter="url(#shadow)">
    ${headlineTspans}
  </text>

  ${
    subLines.length > 0
      ? `<text x="540" y="${subStartY}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="40" font-weight="600" fill="#E2E8F0">
           ${subTspans}
         </text>`
      : ""
  }

  <rect x="440" y="1390" width="200" height="8" rx="4" fill="${escapeXml(accent)}" />
</svg>`;

  if (backgroundBuffer) {
    await sharp(backgroundBuffer)
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .png()
      .toFile(outPath);
  } else {
    await sharp(Buffer.from(svg)).png().toFile(outPath);
  }

  return { relativePath: toRelativeDataPath(outPath) };
}
