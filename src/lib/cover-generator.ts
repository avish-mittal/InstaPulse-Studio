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

function renderTornPaperTitleBanner(headline: string): string {
  const words = (headline || "DESI TWIST STORY")
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  const line1 = words.slice(0, Math.ceil(words.length / 2));
  const line2 = words.length > 2 ? words.slice(Math.ceil(words.length / 2)) : [];
  const lines = line2.length > 0 ? [line1, line2] : [line1];

  const maxChars = Math.max(...lines.map((l) => l.join(" ").length), 6);
  const boxW = Math.max(460, Math.min(920, maxChars * 44 + 130));
  const boxH = lines.length === 2 ? 196 : 132;
  const halfW = boxW / 2;
  const halfH = boxH / 2;

  const tornPath = `
    M ${-halfW + 12} ${-halfH}
    L ${halfW - 14} ${-halfH + 4}
    L ${halfW} ${-halfH + 26}
    L ${halfW - 14} ${-halfH + 54}
    L ${halfW + 4} ${-halfH + 86}
    L ${halfW - 12} ${halfH - 22}
    L ${halfW - 2} ${halfH}
    L ${-halfW + 12} ${halfH - 4}
    L ${-halfW - 5} ${halfH - 28}
    L ${-halfW + 10} ${halfH - 60}
    L ${-halfW - 6} ${-halfH + 34}
    L ${-halfW + 10} ${-halfH + 14}
    Z`;

  const lastLineIdx = lines.length - 1;
  const textEls = lines
    .map((lineWords, lIdx) => {
      const y = lines.length === 2 ? (lIdx === 0 ? -18 : 56) : 22;
      const tspans = lineWords
        .map((w, wIdx) => {
          const isHighlight = lIdx === lastLineIdx && wIdx === lineWords.length - 1;
          const fill = isHighlight ? "#C91D1D" : "#151515";
          const sep = wIdx > 0 ? `<tspan dx="18" fill="${fill}">` : `<tspan fill="${fill}">`;
          return `${sep}${escapeXml(w)}</tspan>`;
        })
        .join("");
      return `<text x="0" y="${y}" text-anchor="middle" font-family="Impact, Bahnschrift, 'Arial Black', 'DejaVu Sans', 'Noto Sans', sans-serif" font-size="66" font-weight="900" letter-spacing="1.4">${tspans}</text>`;
    })
    .join("");

  return `
    <g transform="translate(540, 400) rotate(-1.5)">
      <path d="${tornPath}" fill="#000000" opacity="0.32" transform="translate(7, 14)" />
      <path d="${tornPath}" fill="#F6F2EA" stroke="#E2DCD0" stroke-width="2.5" />
      ${textEls}
    </g>`;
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
  const isPaperCutout = cfg.template === "paper_cutout";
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
        .modulate({
          brightness: isPaperCutout ? 1.04 : 0.92,
          saturation: isPaperCutout ? 1.08 : 1.15,
        })
        .toBuffer();
    }
  }

  if (isPaperCutout) {
    const fallbackPaperBg = `
      <defs>
        <linearGradient id="pSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#5B7D99" />
          <stop offset="100%" stop-color="#C4BFA2" />
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#pSky)" />
      <circle cx="835" cy="245" r="180" fill="#F3E5AB" opacity="0.28" />
      <rect x="0" y="1525" width="${width}" height="395" fill="#7A5A42" />
      <!-- Friendly 2D Mascot Character if no sourceFramePath -->
      <g transform="translate(540, 1525)">
        <rect x="-82" y="-375" width="164" height="225" rx="44" fill="#5D7B4A" stroke="#2B2118" stroke-width="4" />
        <rect x="-54" y="-170" width="44" height="150" rx="18" fill="#D8CFC0" stroke="#2B2118" stroke-width="4" />
        <rect x="10" y="-170" width="44" height="150" rx="18" fill="#D8CFC0" stroke="#2B2118" stroke-width="4" />
        <circle cx="0" cy="-452" r="78" fill="#A86E4B" stroke="#2B2118" stroke-width="4" />
        <path d="M -76 -466 A 76 70 0 0 1 76 -466 Q 0 -490 -76 -466 Z" fill="#1F2127" />
        <circle cx="-26" cy="-450" r="17" fill="#FFFFFF" />
        <circle cx="26" cy="-450" r="17" fill="#FFFFFF" />
        <circle cx="-25" cy="-450" r="9" fill="#18181B" />
        <circle cx="27" cy="-450" r="9" fill="#18181B" />
        <path d="M -24 -412 Q 0 -390 24 -412" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />
      </g>`;

    const paperSvg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  ${backgroundBuffer ? "" : fallbackPaperBg}
  ${renderTornPaperTitleBanner(cfg.headline || "DESI TWIST STORY")}
</svg>`;

    if (backgroundBuffer) {
      await sharp(backgroundBuffer)
        .composite([{ input: Buffer.from(paperSvg), top: 0, left: 0 }])
        .png()
        .toFile(outPath);
    } else {
      await sharp(Buffer.from(paperSvg)).png().toFile(outPath);
    }
    return { relativePath: toRelativeDataPath(outPath) };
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
      <stop offset="0%" stop-color="#000000" stop-opacity="0.18" />
      <stop offset="45%" stop-color="#000000" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0.62" />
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
