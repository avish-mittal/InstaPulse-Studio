import fs from "node:fs";
import sharp from "sharp";
import { getSetting, getVaultSecret } from "./db";
import { ensureDataDirs } from "./storage";
import type { SceneItem, VisualStyle } from "./types";

const BASE_BLOCKED_META_TEXT_RE =
  /\b(19[0-8]\d|vintage|antique|retro|classic\s+ford|model\s+t|california\s+plate|boat|marine|yacht|harbor|chevron|texaco|newspaper|magazine|article|manicure|latte|poster|meme|bullying|protest)\b/i;

const REALISTIC_ONLY_BLOCKED_RE = /\b(cartoon|comic)\b/i;

const STYLE_PROMPT_PREFIXES: Record<VisualStyle, string> = {
  paper_cartoon_2d:
    "2D flat paper-cutout cartoon illustration with textured kraft paper grain, clean geometric Indian characters, vertical 9:16 composition, NO text, NO letters, NO watermark.",
  cartoon_3d:
    "3D Pixar-style animated cartoon movie still, expressive modern Indian characters, vibrant colorful lighting, smooth stylized 3D rendering, vertical 9:16 composition, NO text, NO letters, NO watermark.",
  cartoon_2d:
    "Vibrant 2D animated cartoon illustration, bold clean outlines, expressive modern Indian characters, colorful stylized art, vertical 9:16 composition, NO text, NO letters, NO watermark.",
  anime:
    "High-detail cel-shaded anime illustration, expressive modern Indian character art, dramatic colorful lighting, vertical 9:16 composition, NO text, NO letters, NO watermark.",
  cinematic_realistic:
    "Modern contemporary Indian lifestyle cinematic vertical 9:16 scene, dramatic lighting, NO text, NO watermark.",
};

function resolveVisualStyle(style?: VisualStyle): VisualStyle {
  if (style && style in STYLE_PROMPT_PREFIXES) return style;
  const saved = getSetting("default_visual_style", "paper_cartoon_2d") as VisualStyle;
  return saved in STYLE_PROMPT_PREFIXES ? saved : "paper_cartoon_2d";
}

const SCENE_PALETTES = [
  { sky1: "#0B1622", sky2: "#192D3E", keyLight: "#F59E0B", rim: "#38BDF8", accent: "#E11D48" },
  { sky1: "#140E24", sky2: "#261844", keyLight: "#FB7185", rim: "#22D3EE", accent: "#FACC15" },
  { sky1: "#09171A", sky2: "#11333A", keyLight: "#34D399", rim: "#F59E0B", accent: "#F43F5E" },
  { sky1: "#1A0D10", sky2: "#33141B", keyLight: "#EF4444", rim: "#FBBF24", accent: "#38BDF8" },
];

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = (cur + " " + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

/**
 * Strict Gemini Vision Gate: rejects vintage/pre-2000s vehicles, foreign US/California plates,
 * boats/marine docks, American gas brands, newspapers/articles, and any text-heavy images.
 */
async function verifyVisualRelevance(
  imagePath: string,
  expectedVisual: string,
  visualStyle: VisualStyle = "cartoon_3d"
): Promise<boolean> {
  const geminiKey = getVaultSecret("gemini_api_key", "GEMINI_API_KEY");
  if (!geminiKey || !fs.existsSync(imagePath)) return true;

  const isCartoon = visualStyle !== "cinematic_realistic";
  const styleInstruction = isCartoon
    ? `Evaluate strictly whether this image is a clean, vibrant cartoon/illustrated visual suitable for an Indian Instagram Reel scene: "${expectedVisual}".
You MUST REJECT (relevant: false) if ANY of these apply:
1) Plain real-world photograph when a cartoon/illustration was requested, or vintage/antique clutter,
2) Newspaper page, printed article, book page, poster, meme, or prominent readable text/watermarks,
3) Off-topic subject that does NOT depict "${expectedVisual}".`
    : `Evaluate strictly whether this image is clean, modern B-roll for a contemporary Indian Instagram Reel scene: "${expectedVisual}".
You MUST REJECT (relevant: false) if ANY of these apply:
1) Vintage, antique, or pre-2000s vehicle (e.g. 1920s–1980s old car) or clearly visible US/California license plate,
2) Boat, yacht, ship, or marine fuel dock,
3) US/foreign gas station signage (Chevron, Texaco, Shell USA, etc.),
4) Newspaper page, printed article, book page, poster, meme, or prominent readable English text/signs,
5) Off-topic subject that does NOT depict "${expectedVisual}".`;

  try {
    const resizedBuf = await sharp(imagePath)
      .resize(512, 512, { fit: "inside" })
      .jpeg({ quality: 75 })
      .toBuffer();
    const b64 = resizedBuf.toString("base64");
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(
      geminiKey
    )}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inlineData: { mimeType: "image/jpeg", data: b64 } },
              {
                text: `${styleInstruction}
Return ONLY JSON: {"relevant": true|false, "reason": "short"}`,
              },
            ],
          },
        ],
        generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) return true;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = JSON.parse(raw) as { relevant?: boolean };
    return parsed.relevant !== false;
  } catch {
    return true;
  }
}

/**
 * Tier 2A: Pexels HD vertical (portrait) B-roll MP4 videos when PEXELS_API_KEY is configured.
 */
export async function fetchPexelsVerticalVideo(
  query: string,
  outMp4Path: string,
  usedAssetIds: Set<string>
): Promise<string | null> {
  const pexelsKey = getVaultSecret("pexels_api_key", "PEXELS_API_KEY");
  if (!pexelsKey || !query.trim()) return null;

  const cleanQuery = query.replace(/[,;|]/g, " ").trim();
  try {
    const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(
      cleanQuery
    )}&orientation=portrait&size=medium&per_page=10`;
    const res = await fetch(url, {
      headers: { Authorization: pexelsKey },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      videos?: Array<{
        id: number;
        video_files?: Array<{
          link?: string;
          width?: number;
          height?: number;
          file_type?: string;
        }>;
      }>;
    };

    for (const v of json.videos || []) {
      const assetKey = `pexels:${v.id}`;
      if (usedAssetIds.has(assetKey)) continue;
      const files = (v.video_files || []).filter(
        (f) => f.link && f.file_type === "video/mp4" && (f.height || 0) >= (f.width || 0)
      );
      const preferred =
        files.find((f) => (f.width || 0) >= 720 && (f.width || 0) <= 1200) || files[0];
      if (preferred?.link) {
        const vidRes = await fetch(preferred.link, { signal: AbortSignal.timeout(20_000) });
        if (vidRes.ok) {
          const buf = Buffer.from(await vidRes.arrayBuffer());
          if (buf.length > 50_000) {
            fs.writeFileSync(outMp4Path, buf);
            usedAssetIds.add(assetKey);
            return assetKey;
          }
        }
      }
    }
  } catch {
    // Fallback cleanly
  }
  return null;
}

/**
 * Tier 2B: Pixabay Free HD Stock Video API when PIXABAY_API_KEY is configured.
 */
export async function fetchPixabayStockVideo(
  query: string,
  outMp4Path: string,
  usedAssetIds: Set<string>
): Promise<string | null> {
  const pixabayKey = getVaultSecret("pixabay_api_key", "PIXABAY_API_KEY");
  if (!pixabayKey || !query.trim()) return null;

  const cleanQuery = query.replace(/[,;|]/g, " ").trim();
  try {
    const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(
      pixabayKey
    )}&q=${encodeURIComponent(cleanQuery)}&per_page=8&safesearch=true`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      hits?: Array<{
        id: number;
        videos?: { medium?: { url?: string }; large?: { url?: string } };
      }>;
    };

    for (const h of json.hits || []) {
      const assetKey = `pixabay:${h.id}`;
      if (usedAssetIds.has(assetKey)) continue;
      const link = h.videos?.medium?.url || h.videos?.large?.url;
      if (!link) continue;
      const vidRes = await fetch(link, { signal: AbortSignal.timeout(20_000) });
      if (vidRes.ok) {
        const buf = Buffer.from(await vidRes.arrayBuffer());
        if (buf.length > 50_000) {
          fs.writeFileSync(outMp4Path, buf);
          usedAssetIds.add(assetKey);
          return assetKey;
        }
      }
    }
  } catch {
    // Fallback cleanly
  }
  return null;
}

/**
 * Fetches a unique, modern, Vision-verified portrait photograph from Openverse (Creative Commons).
 * Filters out vintage/foreign/newspaper/text-heavy images both by metadata and Gemini Vision.
 */
export async function fetchOpenversePortraitPhoto(
  keywords: string,
  visualPrompt: string,
  outPngPath: string,
  usedAssetIds: Set<string>,
  visualStyle?: VisualStyle
): Promise<string | null> {
  const style = resolveVisualStyle(visualStyle);
  const isCartoon = style !== "cinematic_realistic";
  const cleanKw = keywords.replace(/[,;|]/g, " ").trim();
  const shortKw = cleanKw.split(/\s+/).slice(0, 2).join(" ");
  const queries = (
    isCartoon
      ? [
          `3d cartoon ${cleanKw}`,
          `cartoon illustration ${shortKw}`,
          `vector cartoon ${shortKw}`,
        ]
      : [`modern ${cleanKw}`, cleanKw, `india ${shortKw}`]
  ).filter((q) => q.trim().length > 3);

  for (const q of queries) {
    try {
      const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(
        q
      )}&aspect_ratio=tall&page_size=14`;
      const res = await fetch(url, {
        headers: { "User-Agent": "InstaPulseAI/1.0" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        results?: Array<{
          id?: string;
          url?: string;
          title?: string;
          tags?: Array<{ name?: string }>;
        }>;
      };
      for (const item of json.results || []) {
        if (!item.url) continue;
        const metaText = `${item.title || ""} ${(item.tags || [])
          .map((t) => t.name || "")
          .join(" ")} ${item.url}`;
        if (BASE_BLOCKED_META_TEXT_RE.test(metaText)) continue;
        if (!isCartoon && REALISTIC_ONLY_BLOCKED_RE.test(metaText)) continue;

        const assetKey = `openverse:${item.id || item.url}`;
        if (usedAssetIds.has(assetKey)) continue;

        const tmpCheck = `${outPngPath}.chk.jpg`;
        try {
          const imgRes = await fetch(item.url, {
            headers: { "User-Agent": "InstaPulseAI/1.0" },
            signal: AbortSignal.timeout(10_000),
          });
          if (!imgRes.ok) continue;
          const buf = Buffer.from(await imgRes.arrayBuffer());
          if (buf.length < 25_000) continue;

          await sharp(buf).resize(720, 1280, { fit: "cover" }).jpeg().toFile(tmpCheck);
          const relevant = await verifyVisualRelevance(tmpCheck, visualPrompt || cleanKw, style);
          if (!relevant) {
            usedAssetIds.add(assetKey);
            continue;
          }

          await sharp(buf)
            .resize(1320, 2346, { fit: "cover" })
            .modulate({ brightness: isCartoon ? 0.94 : 0.78, saturation: isCartoon ? 1.18 : 1.15 })
            .png()
            .toFile(outPngPath);
          usedAssetIds.add(assetKey);
          return assetKey;
        } catch {
          // Next candidate
        } finally {
          try {
            if (fs.existsSync(tmpCheck)) fs.unlinkSync(tmpCheck);
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // Next query
    }
  }
  return null;
}

export async function generateAiSceneBackground(
  prompt: string,
  outPath: string,
  visualStyle?: VisualStyle
): Promise<boolean> {
  const style = resolveVisualStyle(visualStyle);
  const fullPrompt = `${STYLE_PROMPT_PREFIXES[style]} Scene: ${prompt}`;
  const isCartoon = style !== "cinematic_realistic";
  const savePng = async (rawBuf: Buffer) => {
    await sharp(rawBuf)
      .resize(1320, 2346, { fit: "cover" })
      .modulate({ brightness: isCartoon ? 0.96 : 0.88, saturation: isCartoon ? 1.16 : 1.12 })
      .png()
      .toFile(outPath);
  };

  const geminiKey = getVaultSecret("gemini_api_key", "GEMINI_API_KEY");
  if (geminiKey) {
    const imageModels = [
      "gemini-3.1-flash-lite-image",
      "gemini-3.1-flash-image",
      "gemini-2.5-flash-image",
    ];
    for (const model of imageModels) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          geminiKey
        )}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: fullPrompt }],
              },
            ],
            generationConfig: {
              responseModalities: ["TEXT", "IMAGE"],
              imageConfig: { aspectRatio: "9:16" },
            },
          }),
          signal: AbortSignal.timeout(25_000),
        });

        if (!res.ok) continue;
        const json = (await res.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{ inlineData?: { data?: string } }>;
            };
          }>;
        };
        const imgPart = (json.candidates?.[0]?.content?.parts || []).find(
          (p) => p.inlineData?.data
        );
        if (imgPart?.inlineData?.data) {
          await savePng(Buffer.from(imgPart.inlineData.data, "base64"));
          return true;
        }
      } catch {
        // Try next model
      }
    }
  }

  const openaiKey = getVaultSecret("openai_api_key", "OPENAI_API_KEY");
  if (openaiKey) {
    const openAiSpecs: Array<{ model: string; size: string; extra: Record<string, unknown> }> = [
      { model: "gpt-image-1", size: "1024x1536", extra: { quality: "medium" } },
      { model: "dall-e-3", size: "1024x1792", extra: { response_format: "b64_json" } },
    ];
    for (const spec of openAiSpecs) {
      try {
        const res = await fetch("https://api.openai.com/v1/images/generations", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${openaiKey}`,
          },
          body: JSON.stringify({
            model: spec.model,
            prompt: fullPrompt,
            n: 1,
            size: spec.size,
            ...spec.extra,
          }),
          signal: AbortSignal.timeout(35_000),
        });
        if (!res.ok) continue;
        const json = (await res.json()) as {
          data?: Array<{ b64_json?: string; url?: string }>;
        };
        const first = json.data?.[0];
        if (first?.b64_json) {
          await savePng(Buffer.from(first.b64_json, "base64"));
          return true;
        }
        if (first?.url) {
          const dl = await fetch(first.url, { signal: AbortSignal.timeout(20_000) });
          if (dl.ok) {
            await savePng(Buffer.from(await dl.arrayBuffer()));
            return true;
          }
        }
      } catch {
        // Fallback cleanly
      }
    }
  }

  return false;
}

/**
 * Cream Editorial Break Card: displays the EXACT spoken narration so screen text & voiceover match 100%.
 */
export async function generateCreamBreakCard(
  scene: SceneItem,
  _index: number,
  outPath: string
): Promise<string> {
  ensureDataDirs();
  const w = 1080;
  const h = 1920;
  const rawBadge = (scene.stampText || scene.stampTitle || "KEY RULE").toUpperCase();
  const badge = /^RULE\s+[2-9]/.test(rawBadge) ? "KEY RULE" : rawBadge.slice(0, 22);
  // Use exact spoken narration so screen text & voiceover are 100% synchronized!
  const headline = (scene.narration || scene.onScreenText || "KEY INSIGHT")
    .replace(/scene\s*\d+/gi, "")
    .trim();
  const lines = wrapText(headline, 20, 5);
  const lineH = 88;
  const totalHeight = lines.length * lineH;
  const startY = Math.round(980 - totalHeight / 2);

  const tspans = lines
    .map(
      (line, idx) =>
        `<tspan x="540" dy="${idx === 0 ? 0 : lineH}">${escapeXml(line)}</tspan>`
    )
    .join("");

  const badgeW = Math.max(210, Math.min(460, badge.length * 22 + 70));
  const badgeX = Math.round((w - badgeW) / 2);
  const badgeY = startY - 135;

  const svg = `
<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${w}" height="${h}" fill="#EFEAD8" />
  <rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="56" rx="28" fill="#DC2626" />
  <text x="540" y="${badgeY + 37}" text-anchor="middle" font-family="Bahnschrift, Arial, sans-serif" font-size="26" font-weight="800" fill="#FFFFFF" letter-spacing="3">
    ${escapeXml(badge)}
  </text>
  <text x="540" y="${startY}" text-anchor="middle" font-family="Bahnschrift, Arial Black, sans-serif" font-size="76" font-weight="900" fill="#0F1115" letter-spacing="-0.5">
    ${tspans}
  </text>
</svg>`;

  await sharp(Buffer.from(svg)).png().toFile(outPath);
  return outPath;
}

export async function generateUniqueSceneBackdrop(
  scene: SceneItem,
  index: number,
  outPath: string,
  usedAssetIds: Set<string>,
  visualStyle?: VisualStyle
): Promise<{ sourceType: "ai_image" | "openverse_photo" | "atmospheric_fallback"; assetKey: string }> {
  ensureDataDirs();
  const style = resolveVisualStyle(visualStyle);

  const gotAi = await generateAiSceneBackground(
    scene.visualPrompt || scene.onScreenText || "Modern Indian city night lifestyle",
    outPath,
    style
  );
  if (gotAi && fs.existsSync(outPath)) {
    const assetKey = `ai:${style}:${index}:${Date.now()}`;
    usedAssetIds.add(assetKey);
    return { sourceType: "ai_image", assetKey };
  }

  const photoKey = await fetchOpenversePortraitPhoto(
    scene.stockKeywords || scene.visualPrompt || "modern indian city lifestyle",
    scene.visualPrompt || scene.onScreenText || "",
    outPath,
    usedAssetIds,
    style
  );
  if (photoKey && fs.existsSync(outPath)) {
    return { sourceType: "openverse_photo", assetKey: photoKey };
  }

  const pal = SCENE_PALETTES[index % SCENE_PALETTES.length];
  const w = 1320;
  const h = 2346;
  const orbX = index % 2 === 0 ? 320 : 980;
  const orbY = 640 + (index % 3) * 260;

  const svg = `
<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="mesh" cx="${index % 2 === 0 ? "30%" : "70%"}" cy="35%" r="80%">
      <stop offset="0%" stop-color="${pal.keyLight}" stop-opacity="0.34" />
      <stop offset="50%" stop-color="${pal.sky2}" />
      <stop offset="100%" stop-color="#04070E" />
    </radialGradient>
    <filter id="blur">
      <feGaussianBlur stdDeviation="80" />
    </filter>
  </defs>
  <rect width="${w}" height="${h}" fill="#04070E" />
  <rect width="${w}" height="${h}" fill="url(#mesh)" />
  <circle cx="${orbX}" cy="${orbY}" r="360" fill="${pal.rim}" opacity="0.24" filter="url(#blur)" />
  <circle cx="${w - orbX}" cy="${h - 600}" r="300" fill="${pal.accent}" opacity="0.20" filter="url(#blur)" />
</svg>`;

  await sharp(Buffer.from(svg)).png().toFile(outPath);
  const fallbackKey = `offline_mesh:${index}`;
  usedAssetIds.add(fallbackKey);
  return { sourceType: "atmospheric_fallback", assetKey: fallbackKey };
}

export async function generateSceneGfxOverlay(
  scene: SceneItem,
  index: number,
  totalScenes: number,
  outPath: string
): Promise<string> {
  ensureDataDirs();
  if (scene.sceneStyle === "cream_break") {
    await sharp({
      create: {
        width: 1080,
        height: 1920,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toFile(outPath);
    return outPath;
  }

  const labelText = (scene.seriesTag || `PART ${index + 1} / ${totalScenes}`)
    .toUpperCase()
    .slice(0, 26);
  const pillW = Math.max(240, Math.min(480, labelText.length * 17 + 56));

  const svg = `
<svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.55" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0" />
    </linearGradient>
    <linearGradient id="botFade" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0.68" />
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="1080" height="320" fill="url(#topFade)" />
  <rect x="0" y="1280" width="1080" height="640" fill="url(#botFade)" />
  <rect x="54" y="132" width="${pillW}" height="48" rx="24" fill="#0B0F19" fill-opacity="0.78" stroke="#F43F5E" stroke-opacity="0.75" stroke-width="2" />
  <circle cx="80" cy="156" r="6" fill="#F43F5E" />
  <text x="100" y="164" font-family="Bahnschrift, Arial, sans-serif" font-size="22" font-weight="800" fill="#FFFFFF" letter-spacing="1.8">
    ${escapeXml(labelText)}
  </text>
</svg>`;

  await sharp(Buffer.from(svg)).png().toFile(outPath);
  return outPath;
}
