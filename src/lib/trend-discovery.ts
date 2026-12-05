export interface LiveTrendItem {
  title: string;
  source: "google_trends_in" | "google_news_tech" | "google_news_ent" | "google_news_sports" | "gemini_search";
  category: string;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

async function fetchRssTitles(
  url: string,
  source: LiveTrendItem["source"],
  category: string,
  skipCount = 1,
  maxItems = 8
): Promise<LiveTrendItem[]> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "InstaPulseStudio/1.0" },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const rawMatches = [...xml.matchAll(/<title>([\s\S]*?)<\/title>/gi)]
      .map((m) => decodeXmlEntities(m[1]))
      .slice(skipCount);

    // Prefer readable Latin/English/Hinglish titles and drop violent/sensitive political spam
    const blockedRe = /\b(killed|murder|rape|terror|militant|hostage|dead|death|war|bomb|blast|election|modi|rahul|congress|bjp|parliament)\b/i;
    const clean: LiveTrendItem[] = [];
    for (const t of rawMatches) {
      if (t.length < 4 || t.length > 120) continue;
      if (!/[A-Za-z]{3,}/.test(t)) continue;
      if (blockedRe.test(t)) continue;
      clean.push({
        title: t.replace(/\s+-\s+[^-]+$/, "").trim(),
        source,
        category,
      });
      if (clean.length >= maxItems) break;
    }
    return clean;
  } catch {
    return [];
  }
}

export async function fetchLiveIndiaTrends(): Promise<LiveTrendItem[]> {
  const [gtrends, tech, ent, sports] = await Promise.all([
    fetchRssTitles(
      "https://trends.google.com/trending/rss?geo=IN",
      "google_trends_in",
      "Trending in India Now",
      1,
      8
    ),
    fetchRssTitles(
      "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-IN&gl=IN&ceid=IN:en",
      "google_news_tech",
      "Tech & AI Buzz",
      2,
      5
    ),
    fetchRssTitles(
      "https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=en-IN&gl=IN&ceid=IN:en",
      "google_news_ent",
      "Cinema, Creators & Pop Culture",
      2,
      5
    ),
    fetchRssTitles(
      "https://news.google.com/rss/headlines/section/topic/SPORTS?hl=en-IN&gl=IN&ceid=IN:en",
      "google_news_sports",
      "Cricket & Sports",
      2,
      4
    ),
  ]);

  const seen = new Set<string>();
  const combined: LiveTrendItem[] = [];
  for (const item of [...gtrends, ...tech, ...ent, ...sports]) {
    const key = item.title.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(item);
    }
  }
  return combined.slice(0, 18);
}
