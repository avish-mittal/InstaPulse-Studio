import crypto from "node:crypto";
import { getDb, getSetting, getVaultSecret, logAudit } from "./db";
import { computeBestPostingTimes, getActiveAccount } from "./instagram-api";
import { fetchLiveIndiaTrends } from "./trend-discovery";
import {
  getCharacterPersonasByIds,
  getSeriesContextForGeneration,
  lockCartoonBeatCharacters,
} from "./series-manager";
import type { CharacterPersona, SceneItem, SeriesGenerationContext, ViralIdea, VisualStyle } from "./types";

export interface AiProviderInfo {
  provider: "gemini" | "openai";
  apiKey: string;
}

export function resolveAiProvider(): AiProviderInfo {
  const preferred = getSetting("preferred_ai_provider", "auto");
  const geminiKey = getVaultSecret("gemini_api_key", "GEMINI_API_KEY");
  const openaiKey = getVaultSecret("openai_api_key", "OPENAI_API_KEY");

  if (preferred === "gemini" && geminiKey) return { provider: "gemini", apiKey: geminiKey };
  if (preferred === "openai" && openaiKey) return { provider: "openai", apiKey: openaiKey };
  if (geminiKey) return { provider: "gemini", apiKey: geminiKey };
  if (openaiKey) return { provider: "openai", apiKey: openaiKey };

  throw new Error(
    "No AI API key configured. Add a Google Gemini API key or OpenAI API key in Settings to run AI strategy and script generation."
  );
}

function isTransientAiError(status: number, message: string): boolean {
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  const lower = message.toLowerCase();
  return (
    lower.includes("high demand") ||
    lower.includes("overloaded") ||
    lower.includes("try again later") ||
    lower.includes("unavailable") ||
    lower.includes("rate limit") ||
    lower.includes("resource exhausted")
  );
}

async function callGeminiWithFallback<T>(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ data: T; provider: string }> {
  const configured = getSetting("gemini_model", "gemini-3.5-flash-lite") || "gemini-3.5-flash-lite";
  const candidateModels = Array.from(
    new Set([configured, "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"])
  );

  let lastError = "Gemini API request failed";

  for (const model of candidateModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.7,
              responseMimeType: "application/json",
            },
          }),
        });

        const json = (await res.json()) as Record<string, unknown>;
        if (!res.ok) {
          const errMsg =
            ((json.error as Record<string, unknown>)?.message as string) ||
            `Gemini API error (${res.status})`;
          lastError = `${model}: ${errMsg}`;

          // If model isn't available to this key, move immediately to next model
          if (errMsg.toLowerCase().includes("no longer available") || res.status === 404) {
            break;
          }

          if (isTransientAiError(res.status, errMsg) && attempt < 2) {
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
            continue;
          }
          // Try next fallback model on transient error
          if (isTransientAiError(res.status, errMsg)) {
            break;
          }
          throw new Error(errMsg);
        }

        const candidates = json.candidates as Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
        const rawText = candidates?.[0]?.content?.parts?.[0]?.text || "";
        return {
          data: parseJsonSafely<T>(rawText),
          provider: `gemini:${model}`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = `${model}: ${msg}`;
        if (!isTransientAiError(503, msg)) {
          throw err;
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
    }
  }

  throw new Error(lastError);
}

async function callOpenAiJson<T>(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ data: T; provider: string }> {
  const model = "gpt-4o-mini";
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.7,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
  });

  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      ((json.error as Record<string, unknown>)?.message as string) ||
      `OpenAI API error (${res.status})`;
    throw new Error(errMsg);
  }
  const choices = json.choices as Array<{ message?: { content?: string } }>;
  const rawText = choices?.[0]?.message?.content || "";
  return {
    data: parseJsonSafely<T>(rawText),
    provider: `openai:${model}`,
  };
}

export async function callJsonLlm<T>(systemPrompt: string, userPrompt: string): Promise<{
  data: T;
  provider: string;
}> {
  const { provider, apiKey } = resolveAiProvider();
  const openaiKey = getVaultSecret("openai_api_key", "OPENAI_API_KEY");

  if (provider === "gemini") {
    try {
      return await callGeminiWithFallback<T>(apiKey, systemPrompt, userPrompt);
    } catch (geminiErr) {
      if (openaiKey) {
        try {
          return await callOpenAiJson<T>(openaiKey, systemPrompt, userPrompt);
        } catch {
          throw geminiErr;
        }
      }
      throw geminiErr;
    }
  }

  return await callOpenAiJson<T>(apiKey, systemPrompt, userPrompt);
}

function parseJsonSafely<T>(raw: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  return JSON.parse(cleaned) as T;
}

export function buildAccountContext(accountId: string) {
  const db = getDb();
  const account = getActiveAccount();
  if (!account || account.id !== accountId) {
    throw new Error("Active Instagram account not found.");
  }

  const latestInsights = db
    .prepare(
      "SELECT * FROM ig_insights_snapshots WHERE account_id = ? ORDER BY created_at DESC LIMIT 1"
    )
    .get(accountId) as Record<string, unknown> | undefined;

  const recentMedia = db
    .prepare(
      `SELECT caption, media_type, media_product_type, timestamp, like_count, comments_count,
              views, reach, saved, shares, engagement_rate, avg_watch_time_ms
       FROM ig_media WHERE account_id = ? ORDER BY timestamp DESC LIMIT 20`
    )
    .all(accountId) as Array<Record<string, unknown>>;

  const competitors = db
    .prepare(
      `SELECT username, name, followers_count, avg_likes, avg_comments, engagement_rate, top_media_json
       FROM competitors WHERE account_id = ? ORDER BY followers_count DESC LIMIT 10`
    )
    .all(accountId) as Array<Record<string, unknown>>;

  const bestTimes = computeBestPostingTimes(accountId);

  const learnings = db
    .prepare(
      `SELECT title, views, reach, saved, shares, avg_watch_time_ms, engagement_rate,
              what_worked, avoid_next_time_json, next_reel_directives, created_at
       FROM reel_learnings
       WHERE account_id = ?
       ORDER BY created_at DESC
       LIMIT 5`
    )
    .all(accountId) as Array<Record<string, unknown>>;

  const pastReelLearnings = learnings.map((l) => {
    let avoidNextTime: string[] = [];
    try {
      avoidNextTime = JSON.parse(String(l.avoid_next_time_json || "[]"));
    } catch {
      avoidNextTime = [];
    }
    return {
      title: l.title,
      views: l.views,
      saved: l.saved,
      avgWatchTimeSec:
        Number(l.avg_watch_time_ms || 0) > 0
          ? Number((Number(l.avg_watch_time_ms) / 1000).toFixed(1))
          : 0,
      engagementRate: l.engagement_rate,
      whatWorked: l.what_worked,
      avoidNextTime,
      nextReelDirectives: l.next_reel_directives,
    };
  });

  const rawNiche = account.niche?.trim() || "";
  const cleanNiche =
    rawNiche.length >= 4 && rawNiche.toLowerCase() !== account.username.toLowerCase()
      ? rawNiche
      : null;

  return {
    account: {
      username: account.username,
      name: account.name,
      biography: account.biography,
      niche: cleanNiche,
      targetAudience: account.target_audience,
      followersCount: account.followers_count,
      followsCount: account.follows_count,
      mediaCount: account.media_count,
    },
    latestInsights: latestInsights
      ? {
          reach28d: latestInsights.reach,
          views28d: latestInsights.views,
          accountsEngaged28d: latestInsights.accounts_engaged,
          totalInteractions28d: latestInsights.total_interactions,
          profileViews28d: latestInsights.profile_views,
          demographics: latestInsights.demographics_json
            ? JSON.parse(String(latestInsights.demographics_json))
            : {},
        }
      : null,
    recentMedia,
    competitors: competitors.map((c) => ({
      username: c.username,
      followers: c.followers_count,
      avgLikes: c.avg_likes,
      avgComments: c.avg_comments,
      engagementRate: c.engagement_rate,
      sampleCaptions: c.top_media_json
        ? (JSON.parse(String(c.top_media_json)) as Array<{ caption?: string }>)
            .slice(0, 4)
            .map((m) => (m.caption || "").slice(0, 140))
        : [],
    })),
    computedBestPostingTimes: bestTimes,
    pastReelLearnings,
  };
}

export async function generateGrowthStrategy(accountId: string): Promise<{
  id: string;
  summary: string;
  nicheAnalysis: string;
  audienceInsights: string;
  contentPillars: Array<{ name: string; description: string; targetRatioPct: number }>;
  viralIdeas: ViralIdea[];
  growthRecommendations: Array<{
    priority: "high" | "medium";
    area: string;
    action: string;
    expectedImpact: string;
  }>;
  feedbackLoopNotes: string;
  aiProvider: string;
}> {
  const ctx = buildAccountContext(accountId);
  const contentMode = getSetting("autopilot_content_mode", "trending_all");
  const liveTrends = await fetchLiveIndiaTrends();
  const db = getDb();
  const recentProjectTitles = (
    db
      .prepare("SELECT title, topic FROM reel_projects ORDER BY created_at DESC LIMIT 15")
      .all() as Array<{ title: string; topic: string | null }>
  ).map((r) => `${r.title}${r.topic ? ` (${r.topic})` : ""}`);

  const modeDirective =
    contentMode === "trending_all"
      ? `BROAD TRENDING REACH MODE ACTIVE:
- DO NOT lock into the account's old niche or repeat past Reel topics!
- Analyze 'liveIndiaTrends' (real trends in India TODAY) + high-reach Instagram Reels formats (AI/smartphone hacks, trending cinema/cricket/pop-culture takes, viral psychology twists, surprising everyday Indian truths, relatable friend-group debates).
- Pick 5 DIVERSE, mass-appeal Hinglish topics built specifically for DM Shares ("Apne dost ko bhejo"), Saves, and >85% Watch Completion so Reels break out of the 150-200 views plateau into Explore reach.
- STRICT ANTI-REPEAT BAN: NEVER propose any topic similar to 'recentProjectTitles' or 'ctx.recentMedia' captions (e.g., if Car Ownership was already posted recently, DO NOT suggest cars/EMI/ownership again!).`
      : `NICHE MODE ACTIVE:
- Align ideas closely to the creator's synced niche & audience while keeping topics fresh against 'recentProjectTitles'.`;

  const followerDirective =
    getSetting("follower_growth_mode", "true") === "true"
      ? `\nFOLLOWER CONVERSION MODE ACTIVE:
- Don't just chase empty views — every idea MUST give non-followers a concrete reason to tap Follow (e.g., recurring daily series, "Part 2 tomorrow", insider value they can't miss, or relatable creator personality).`
      : "";

  const systemPrompt = `You are a senior Indian Instagram Reels Strategist & Growth Analyst.
Strictly analyze ONLY the real Instagram account metrics, media captions, demographics, pastReelLearnings, liveIndiaTrends, and competitor data provided.
${modeDirective}${followerDirective}
CRITICAL SELF-IMPROVEMENT RULE: Read 'pastReelLearnings' carefully. STRICTLY AVOID any topic, weak hook pattern, pacing mistake, or CTA listed in 'avoidNextTime', and directly apply 'nextReelDirectives' so every new Reel improves over the last 24h post.
Never invent past metrics that were not provided. Never label ideas or content as "viral" without real supporting evidence.
BAN ALL GENERIC CLICHÉS: Do NOT suggest tired hustle clichés like "9 to 5 job", "escape the matrix", "dropshipping", "rat race", or "grind in 2026".
Write all summaries, ideas, hooks, and recommendations in natural, expressive Hinglish (Roman Hindi + English).
Return valid JSON matching this schema:
{
  "summary": "string (Hinglish)",
  "nicheAnalysis": "string (Hinglish)",
  "audienceInsights": "string (Hinglish)",
  "contentPillars": [{"name": "string", "description": "string", "targetRatioPct": 30}],
  "viralIdeas": [{
    "title": "string (catchy Hinglish title — unique, NOT similar to recentProjectTitles)",
    "topic": "string",
    "hook": "string (scroll-stopping Hinglish <2s hook, 4-10 words)",
    "angle": "string",
    "format": "string (e.g. Trending Breakdown, AI/Tech Hack, Pop-Culture Story, Psychology Twist)",
    "whyItWorks": "string (explain why viewers will finish, save, and DM-share this Reel)",
    "targetEmotion": "string",
    "estimatedRetentionDriver": "string"
  }],
  "growthRecommendations": [{"priority": "high" | "medium", "area": "string", "action": "string (Hinglish)", "expectedImpact": "string"}],
  "feedbackLoopNotes": "string"
}`;

  const { data, provider } = await callJsonLlm<{
    summary: string;
    nicheAnalysis: string;
    audienceInsights: string;
    contentPillars: Array<{ name: string; description: string; targetRatioPct: number }>;
    viralIdeas: ViralIdea[];
    growthRecommendations: Array<{
      priority: "high" | "medium";
      area: string;
      action: string;
      expectedImpact: string;
    }>;
    feedbackLoopNotes: string;
  }>(
    systemPrompt,
    `Account, Live India Trends & Recent Ban List:\n${JSON.stringify(
      {
        ...ctx,
        contentMode,
        liveIndiaTrends: liveTrends,
        recentProjectTitlesDoNotRepeat: recentProjectTitles,
      },
      null,
      2
    )}`
  );

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO strategy_reports (
      id, account_id, summary, niche_analysis, audience_insights,
      content_pillars_json, viral_ideas_json, best_posting_times_json,
      growth_recommendations_json, feedback_loop_notes, ai_provider, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    accountId,
    data.summary,
    data.nicheAnalysis,
    data.audienceInsights,
    JSON.stringify(data.contentPillars || []),
    JSON.stringify(data.viralIdeas || []),
    JSON.stringify(ctx.computedBestPostingTimes),
    JSON.stringify(data.growthRecommendations || []),
    data.feedbackLoopNotes || "",
    provider,
    new Date().toISOString()
  );

  logAudit("strategy_generated", "strategy_report", id, { provider });
  return { ...data, id, aiProvider: provider };
}

export async function generateFullReelPackage(input: {
  accountId: string | null;
  topic: string;
  angle?: string;
  durationSec?: number;
  tone?: string;
  visualStyle?: VisualStyle;
  seriesId?: string | null;
  partNumber?: number;
  characterIds?: string[];
}): Promise<{
  title: string;
  hook: string;
  script: string;
  spokenScriptDevanagari?: string;
  scenes: SceneItem[];
  caption: string;
  hashtags: string[];
  seoKeywords: string[];
  audioRecommendation: {
    mood: string;
    genre: string;
    bpmRange: string;
    styleNotes: string;
    voiceoverStyle: string;
  };
  coverHeadline: string;
  coverSubheadline: string;
  provider: string;
  seriesContext?: {
    seriesId: string;
    seriesTitle: string;
    partNumber: number;
    tagPrefix: string;
    previousPartSummary: string;
    characterIds: string[];
  } | null;
}> {
  const ctx = input.accountId ? buildAccountContext(input.accountId) : null;
  const targetSec = input.durationSec || 30;
  const seriesCtx: SeriesGenerationContext | null = input.seriesId
    ? getSeriesContextForGeneration(input.seriesId, input.partNumber, input.characterIds)
    : null;
  const lockedPersonas: CharacterPersona[] = seriesCtx
    ? seriesCtx.characters
    : input.characterIds?.length
    ? getCharacterPersonasByIds(input.characterIds)
    : [];

  const effectiveVisualStyle: VisualStyle =
    input.visualStyle ||
    seriesCtx?.series.visual_style ||
    (getSetting("default_visual_style", "paper_cartoon_2d") as VisualStyle) ||
    "paper_cartoon_2d";

  const seriesDirectiveText = seriesCtx
    ? `\n\nSERIES MODE (PART-WISE UPLOAD — STRICT CONTINUITY):
- Series Title: "${seriesCtx.series.title}"
- Premise: "${seriesCtx.series.premise || input.topic}"
- Current Episode: ${seriesCtx.series.tag_prefix} ${seriesCtx.partNumber}${
        seriesCtx.series.total_parts_planned > 0
          ? ` of ${seriesCtx.series.total_parts_planned}`
          : ""
      }
- Previous Parts Context: ${
        seriesCtx.previousParts.length > 0
          ? JSON.stringify(seriesCtx.previousParts)
          : "None (this is Part 1 — introduce the characters & end with a subtle curiosity hook/cliffhanger for Part 2!)"
      }
- Put "${seriesCtx.series.tag_prefix} ${seriesCtx.partNumber}" in Scene 1's \`seriesTag\` and mention Part ${seriesCtx.partNumber} naturally in the caption!`
    : "";

  const characterDirectiveText =
    lockedPersonas.length > 0
      ? `\n\nLOCKED RECURRING CHARACTERS (DO NOT CHANGE APPEARANCE):
${lockedPersonas
  .map(
    (c, i) =>
      `- Slot ${i + 1} (${c.id} / "${c.name}"): ${c.role_description}. Exact visual: skinTone="${c.visual_appearance.skinTone}", shirtColor="${c.visual_appearance.shirtColor}", pantsColor="${c.visual_appearance.pantsColor}", shirtPattern="${c.visual_appearance.shirtPattern}", headwear="${c.visual_appearance.headwear}", prop="${c.visual_appearance.defaultProp || "none"}". Visual prompt prefix: "${c.visual_appearance.visualPromptPrefix || c.name}"`
  )
  .join("\n")}
Always reuse these exact character \`id\`s and \`label\`s in \`cartoonBeat.characters\` (and include their visualPromptPrefix in \`visualPrompt\`) so every scene and every part looks 100% consistent.`
      : "";

  const applyPostLock = (scenes: SceneItem[]): SceneItem[] => {
    return (scenes || []).map((sc, idx) => {
      let next = { ...sc };
      if (idx === 0 && seriesCtx && !next.seriesTag) {
        next.seriesTag = `${seriesCtx.series.tag_prefix} ${seriesCtx.partNumber}`;
      }
      if (next.cartoonBeat && lockedPersonas.length > 0) {
        next.cartoonBeat = lockCartoonBeatCharacters(next.cartoonBeat, lockedPersonas);
      }
      return next;
    });
  };

  const seriesMetaOut = seriesCtx
    ? {
        seriesId: seriesCtx.series.id,
        seriesTitle: seriesCtx.series.title,
        partNumber: seriesCtx.partNumber,
        tagPrefix: seriesCtx.series.tag_prefix,
        previousPartSummary:
          seriesCtx.previousParts[seriesCtx.previousParts.length - 1]?.endingLine || "",
        characterIds: lockedPersonas.map((c) => c.id),
      }
    : null;

  if (effectiveVisualStyle === "paper_cartoon_2d") {
    const paperTargetSec = Math.min(20, Math.max(13, targetSec > 20 ? 16 : targetSec));
    const systemPrompt = `You are an elite Indian 2D Paper-Cutout Animation Reels writer & director (like @animation_adda77 viral Hinglish storytelling reels).
Write a razor-sharp, relatable, funny or emotionally-punchy **Hinglish** story (14–18 seconds total) with an unforgettable **Setup -> Contrast/Escalation -> Unexpected Twist Punchline**!

STORYTELLING & STYLE RULES:
1. Structure like classic viral Indian 2D animated story reels:
   - Scene 1 & 2 (Setup 1): Introduce Character 1 doing something super well... followed immediately by the ironic/funny limitation ("...lekin wo [X] nahi kar sakta").
   - Scene 3 & 4 (Setup 2): Introduce Character 2 doing that exact other thing super well... followed by their ironic limitation.
   - Scene 5 (Twist Build): Combine them or escalate tension ("Lekin ye dono milkar bhi...").
   - Scene 6 (Punchline Climax): Drop the savage/relatable/emotional plot-twist punchline! (NO preachy corporate lectures, NO "RULE 1" break cards, NO forced "Follow aur comment karo" inside the spoken punchline — put the Save/Share/Tag CTA in the Instagram caption instead!).
2. Keep total spoken script ultra-tight (~32–48 words across 5–6 fast scenes of 2.0s–3.5s each).
3. Every scene MUST include a detailed \`cartoonBeat\` object so the 2D paper-cutout animation engine renders the exact animated characters, props, emotions, environments, and comic FX:
   - \`environment\`: one of "construction_day" | "sunset_street" | "night_dramatic" | "office_desk" | "living_room" | "chai_tapri" | "gym_floor" | "classroom_exam" | "cafe_date" | "split_comparison"
   - \`wallAction\`: one of "none" | "brick_to_plaster" | "plaster_to_yellow" | "paint_crack_fail" | "half_split" (use for construction/wall scenes; else "none")
   - \`characters\`: array of 1–2 characters:
     {
       "id": "char-1",
       "skinTone": "#A66B49",
       "shirtColor": "#5D7B4A" (hex),
       "pantsColor": "#D8CFC0" (hex),
       "shirtPattern": "plain" | "paint_splatters" | "tie" | "apron" | "hoodie",
       "headwear": "short_black" | "spiky_black" | "bald_white_side" | "headlamp_cap" | "yellow_cap" | "red_cap" | "glasses" | "beard" | "ponytail" | "hoodie_up",
       "prop": "none" | "trowel" | "paint_roller" | "paintbrush" | "phone" | "laptop" | "chai_cup" | "money_note" | "dumbbell" | "book" | "clipboard" | "bag",
       "emotion": "happy" | "smug" | "confused" | "shocked" | "angry" | "sad" | "deadpan",
       "action": "walk_in" | "walk_across" | "plaster_wall" | "paint_wall" | "talk" | "head_scratch" | "raise_prop" | "shake_angry" | "slump_sad" | "jump_shock" | "peek_shadow",
       "startX": 260 (0..1080),
       "endX": 760 (0..1080),
       "scale": 1.0,
       "shadowOnly": false (set true for eerie background shadow figure in night twist!)
     }
   - \`fx\`: array from ["paint_splashes", "question_bubble", "exclamation_bubble", "sparkles", "money_fly", "heart_break", "handprint_choona", "sweat_drops", "anger_veins", "lightbulb", "tears"]
   - \`transitionStyle\`: "cut" (or "torn_paper_left" right when switching to the dramatic twist/night climax!)
   - \`cameraShake\`: true on the final punchline impact if dramatic, else false.
4. NEVER use generic hustle clichés ("9 to 5", "dropshipping", "rat race") or unverified "viral" hype tags.${seriesDirectiveText}${characterDirectiveText}

Return valid JSON matching:
{
  "title": "string",
  "hook": "string (4-10 word Hinglish opening hook matching Scene 1)",
  "script": "string (exact concatenation of all scene narrations in Roman Hinglish)",
  "spokenScriptDevanagari": "string (same script rewritten with Hindi words in natural Devanagari e.g. मिस्त्री, दीवार, लेकिन and English words in English, with '...' pauses before twists)",
  "scenes": [
    {
      "id": "scene-1",
      "durationSec": 2.6,
      "sceneStyle": "cinematic",
      "narration": "exact Hinglish spoken line",
      "onScreenText": "2-4 word punchy headline",
      "visualPrompt": "2D paper-cutout cartoon description",
      "stockKeywords": "2d cartoon story",
      "cartoonBeat": { ... },
      "transition": "none"
    }
  ],
  "caption": "Relatable Hinglish caption with Save/Share/Tag-a-friend CTA (no trailing stray dot)",
  "hashtags": ["9 to 12 targeted Hinglish/story/animation hashtags without # prefix"],
  "seoKeywords": ["6 to 10 searchable Instagram SEO keywords"],
  "audioRecommendation": {
    "mood": "emotional acoustic guitar chill lofi",
    "genre": "Acoustic Lofi Storytelling",
    "bpmRange": "85-100 BPM",
    "styleNotes": "Warm emotional guitar/lofi beat under crisp deadpan Hinglish male voiceover",
    "voiceoverStyle": "Hinglish deadpan comic storyteller"
  },
  "coverHeadline": "2-4 word Hinglish story hook",
  "coverSubheadline": "short 3-5 word teaser"
}`;

    const userPrompt = JSON.stringify({
      topic: input.topic,
      angle: input.angle || "Viral 2D paper-cutout Hinglish comedy/twist story",
      targetDurationSec: paperTargetSec,
      tone: input.tone || "Dry comic, relatable, sharp plot-twist",
      visualStyle: effectiveVisualStyle,
      accountContext: ctx,
    });

    const { data, provider } = await callJsonLlm<{
      title: string;
      hook: string;
      script: string;
      spokenScriptDevanagari?: string;
      scenes: SceneItem[];
      caption: string;
      hashtags: string[];
      seoKeywords: string[];
      audioRecommendation: {
        mood: string;
        genre: string;
        bpmRange: string;
        styleNotes: string;
        voiceoverStyle: string;
      };
      coverHeadline: string;
      coverSubheadline: string;
    }>(systemPrompt, userPrompt);

    return { ...data, scenes: applyPostLock(data.scenes), provider, seriesContext: seriesMetaOut };
  }

  const visualDirectionRule =
    effectiveVisualStyle === "cartoon_3d"
      ? `3. VISUAL STYLE IS 3D PIXAR/ANIMATED CARTOON: Every single scene MUST have DIFFERENT, expressive 3D animated Indian character/scene descriptions in 'visualPrompt' (e.g. "3D Pixar-style cartoon young Indian guy looking shocked at a glowing petrol pump meter at night", "3D animated cartoon mechanic holding a giant comical repair bill") AND 2-3 word cartoon-friendly 'stockKeywords' WITHOUT commas (e.g. "3d cartoon character", "animated car illustration", "cartoon shocked man"). NEVER use "vintage", "newspaper", "boat", or US/foreign references.`
      : effectiveVisualStyle === "cartoon_2d"
      ? `3. VISUAL STYLE IS 2D ILLUSTRATED COMIC CARTOON: Every single scene MUST have DIFFERENT, expressive 2D vector/comic Indian character descriptions in 'visualPrompt' AND 2-3 word cartoon illustration 'stockKeywords' WITHOUT commas. NEVER use "vintage", "newspaper", "boat", or US/foreign references.`
      : effectiveVisualStyle === "anime"
      ? `3. VISUAL STYLE IS ANIME / CEL-SHADED ILLUSTRATION: Every single scene MUST have DIFFERENT, expressive anime-style Indian character & dramatic background descriptions in 'visualPrompt' AND 2-3 word anime/illustration 'stockKeywords' WITHOUT commas. NEVER use "vintage", "newspaper", "boat", or US/foreign references.`
      : `3. Every single scene MUST have DIFFERENT, concrete 2-3 word modern Indian-context stockKeywords WITHOUT commas (e.g. "modern indian suv", "indian highway night", "smartphone finance app", "indian petrol pump"). NEVER use "vintage", "newspaper", "boat", or US/foreign references.`;

  const systemPrompt = `You are an elite Hinglish Instagram Reels producer, storyteller, and motion-graphics director.
Write the spoken voiceover script, hook, on-screen stamps, and caption in natural, punchy, conversational **Hinglish** (Roman Hindi + everyday English).
STRICT QUALITY RULES:
1. Scene 1 MUST deliver a specific, fresh, scroll-stopping hook in <= 2.5 seconds (durationSec: 2 or 2.5, 4-10 words). BAN generic clichés ("9 to 5 job", "dropshipping", "rat race", "grind in 2026"). Give real, concrete insights or a specific relatable story!
1b. CHECK 'accountContext.pastReelLearnings': NEVER repeat any hook style, topic angle, or mistake listed in 'avoidNextTime' ("kya nahi karna"), and explicitly apply 'nextReelDirectives' to beat previous watch time and saves!
2. Create 6 fast-paced scenes (2.5s–4.0s each).
${visualDirectionRule}
4. Include exactly 1 "cream_break" scene whose stampText is strictly "KEY RULE" or "RULE 1" (never "RULE 3"!), and whose onScreenText matches its narration cleanly so screen text and voiceover stay 100% aligned.
5. NEVER invent personal brand tags like "FOLLOW AVI" in on-screen text.
6. The FINAL scene MUST have a clear spoken CTA (e.g. "Yeh reel save karo...", "Comment mein apna experience batao aur follow karo!").
7. NEVER use unsubstantiated hype words like "viral" or "#viral" or "#trendingreels". Double-check exact spelling of every English and Hinglish word (STRESS, ONLY, ABHI — zero typos!). Caption must NOT end with a stray dot line.${seriesDirectiveText}${characterDirectiveText}

Return valid JSON matching:
{
  "title": "string",
  "hook": "string (4-10 word Hinglish <2s hook matching Scene 1)",
  "script": "string (exact concatenation of all scene narrations in Roman Hinglish ~${Math.round(targetSec * 2.3)} words)",
  "spokenScriptDevanagari": "string (exact same script rewritten for native Indian TTS with natural dramatic pauses using '...' and '—' and '!' where emphasis belongs: Hindi words in Devanagari e.g. गाड़ी, भाई, पैसा and English words kept in English e.g. bank balance, EMI, kmpl, reel — NO extra commentary)",
  "scenes": [
    {
      "id": "scene-1",
      "durationSec": 2.5,
      "sceneStyle": "cinematic" | "dramatic_slam" | "cream_break",
      "seriesTag": "short 2-4 word red pill tag",
      "stampText": "short badge/callout e.g. RULE 1 or 10:00 PM • REALITY",
      "hudStats": [
        {"label": "STAT1", "value": "VAL", "tone": "white"},
        {"label": "STAT2", "value": "VAL", "tone": "blue"},
        {"label": "STAT3", "value": "VAL", "tone": "red"}
      ],
      "narration": "exact Hinglish spoken line for this scene",
      "onScreenText": "punchy 3-7 word Hinglish headline",
      "visualPrompt": "concrete vertical scene description",
      "stockKeywords": "2-3 unique English photography search words for this scene ONLY",
      "transition": "zoomin" | "wipeup" | "slideleft" | "slideright" | "circleopen"
    }
  ],
  "caption": "SEO-optimized Hinglish caption with strong first line, value summary, and Save/Share/Comment CTA",
  "hashtags": ["9 to 12 targeted niche + India/Hinglish hashtags without # prefix, no generic viral spam"],
  "seoKeywords": ["6 to 10 searchable Instagram SEO keywords"],
  "audioRecommendation": {
    "mood": "short 2-3 word searchable music vibe e.g. energetic hip hop beat, dark synthwave, upbeat electronic pop, cinematic tension",
    "genre": "string",
    "bpmRange": "118-128 BPM",
    "styleNotes": "what kind of Instagram sound fits this pacing",
    "voiceoverStyle": "Hinglish energetic storyteller"
  },
  "coverHeadline": "2-4 word punchy curiosity-gap Hinglish Reel cover title (never generic 'REEL GUIDE')",
  "coverSubheadline": "short supporting 3-6 word Hinglish phrase"
}`;

  const userPrompt = JSON.stringify({
    topic: input.topic,
    angle: input.angle || "High-retention educational/storytelling Reel",
    targetDurationSec: targetSec,
    tone: input.tone || "Confident, crisp, modern creator",
    visualStyle: effectiveVisualStyle,
    accountContext: ctx,
  });

  const { data, provider } = await callJsonLlm<{
    title: string;
    hook: string;
    script: string;
    spokenScriptDevanagari?: string;
    scenes: SceneItem[];
    caption: string;
    hashtags: string[];
    seoKeywords: string[];
    audioRecommendation: {
      mood: string;
      genre: string;
      bpmRange: string;
      styleNotes: string;
      voiceoverStyle: string;
    };
    coverHeadline: string;
    coverSubheadline: string;
  }>(systemPrompt, userPrompt);

  return { ...data, scenes: applyPostLock(data.scenes), provider, seriesContext: seriesMetaOut };
}

export async function optimizeSeoCaption(input: {
  accountId: string | null;
  draftCaption: string;
  topic: string;
}): Promise<{
  optimizedCaption: string;
  hashtags: string[];
  seoKeywords: string[];
  rationale: string;
  provider: string;
}> {
  const ctx = input.accountId ? buildAccountContext(input.accountId) : null;
  const systemPrompt = `You are an Instagram SEO & Copywriting specialist.
Optimize the caption for Instagram Search (keywords in first 2 lines), Saves/Shares CTA, and clean readable formatting.
Return valid JSON:
{
  "optimizedCaption": "string",
  "hashtags": ["10-15 relevant tags without #"],
  "seoKeywords": ["6-10 search keywords"],
  "rationale": "string"
}`;

  const { data, provider } = await callJsonLlm<{
    optimizedCaption: string;
    hashtags: string[];
    seoKeywords: string[];
    rationale: string;
  }>(
    systemPrompt,
    JSON.stringify({
      topic: input.topic,
      draftCaption: input.draftCaption,
      niche: ctx?.account.niche,
      biography: ctx?.account.biography,
    })
  );

  return { ...data, provider };
}

export async function regenerateWeakReelSections(input: {
  title: string;
  hook: string;
  script: string;
  scenes: SceneItem[];
  caption: string;
  hashtags: string[];
  seoKeywords: string[];
  weakFeedback: string[];
  visualStyle?: VisualStyle;
}): Promise<{
  hook: string;
  script: string;
  spokenScriptDevanagari?: string;
  scenes: SceneItem[];
  caption: string;
  hashtags: string[];
  seoKeywords: string[];
}> {
  const effectiveVisualStyle: VisualStyle =
    input.visualStyle ||
    (getSetting("default_visual_style", "paper_cartoon_2d") as VisualStyle) ||
    "paper_cartoon_2d";
  const isPaperStory = effectiveVisualStyle === "paper_cartoon_2d";
  const visualStyleNote =
    isPaperStory
      ? "Keep every scene as a 2D paper-cutout animated story with cartoonBeat choreography, torn_paper_left transition before the twist, and NO cream_break cards."
      : effectiveVisualStyle === "cartoon_3d"
      ? "Keep every scene's visualPrompt in expressive 3D Pixar-style animated cartoon Indian style."
      : effectiveVisualStyle === "cartoon_2d"
      ? "Keep every scene's visualPrompt in vibrant 2D illustrated comic cartoon style."
      : effectiveVisualStyle === "anime"
      ? "Keep every scene's visualPrompt in expressive anime / cel-shaded illustration style."
      : "Keep every scene's visualPrompt in modern realistic cinematic style.";

  const systemPrompt = `You are a Senior Instagram Reels Quality Editor.
Fix ONLY the quality issues reported below while preserving the core topic and natural Hinglish storytelling voice.
Rules:
- Opening hook & Scene 1 must be <= 3.0 seconds (durationSec: 2.5, 4-10 punchy Hinglish words).
- ${
    isPaperStory
      ? "5-6 fast scenes (2.0-3.5s each) preserving cartoonBeat choreography and Setup -> Twist punchline (NO cream_break card, put CTA in caption)."
      : '6 distinct scenes with unique stockKeywords per scene, 2.5-4.0s pacing, at least 1 "cream_break" card, and a strong spoken CTA in the final scene narration.'
  }
- ${visualStyleNote}
- SEO caption with hook + value + CTA (no trailing dot), 6-10 seoKeywords, 9-12 relevant hashtags, NO unverified "viral" hype claims.
Return valid JSON:
{
  "hook": "string",
  "script": "string",
  "spokenScriptDevanagari": "string (same script with Hindi words in Devanagari and English words in English for native voiceover)",
  "scenes": [ ...same SceneItem schema... ],
  "caption": "string",
  "hashtags": ["..."],
  "seoKeywords": ["..."]
}`;

  const { data } = await callJsonLlm<{
    hook: string;
    script: string;
    spokenScriptDevanagari?: string;
    scenes: SceneItem[];
    caption: string;
    hashtags: string[];
    seoKeywords: string[];
  }>(
    systemPrompt,
    JSON.stringify({
      issuesToFix: input.weakFeedback,
      currentDraft: {
        title: input.title,
        hook: input.hook,
        script: input.script,
        scenes: input.scenes,
        caption: input.caption,
        hashtags: input.hashtags,
        seoKeywords: input.seoKeywords,
      },
    })
  );

  return data;
}
