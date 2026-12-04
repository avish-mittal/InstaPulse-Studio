"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import AppShell from "@/components/AppShell";
import { PillBadge, StatusAlert } from "@/components/ui";
import {
  BarChart3,
  ExternalLink,
  Hash,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
} from "lucide-react";

interface MediaRow {
  id: string;
  caption: string | null;
  media_type: string | null;
  media_product_type: string | null;
  permalink: string | null;
  timestamp: string | null;
  like_count: number;
  comments_count: number;
  views: number;
  reach: number;
  saved: number;
  shares: number;
  avg_watch_time_ms: number;
  engagement_rate: number;
}

interface CompetitorRow {
  id: string;
  username: string;
  name: string | null;
  biography: string | null;
  profile_picture_url: string | null;
  followers_count: number;
  media_count: number;
  avg_likes: number;
  avg_comments: number;
  engagement_rate: number;
  last_synced_at: string;
}

interface HashtagQueryRow {
  id: number;
  hashtag: string;
  ig_hashtag_id: string;
  top_media: Array<{
    id: string;
    caption?: string;
    like_count?: number;
    comments_count?: number;
    permalink?: string;
  }>;
  queried_at: string;
}

export default function AnalyticsPage() {
  const [connected, setConnected] = useState(false);
  const [authMode, setAuthMode] = useState<string>("");
  const [media, setMedia] = useState<MediaRow[]>([]);
  const [demographics, setDemographics] = useState<Record<string, unknown>>({});
  const [competitors, setCompetitors] = useState<CompetitorRow[]>([]);
  const [compInput, setCompInput] = useState("");
  const [compFollowers, setCompFollowers] = useState("");
  const [compAvgLikes, setCompAvgLikes] = useState("");
  const [compNotes, setCompNotes] = useState("");
  const [compBusy, setCompBusy] = useState(false);

  const [hashtagInput, setHashtagInput] = useState("");
  const [hashtagQueries, setHashtagQueries] = useState<HashtagQueryRow[]>([]);
  const [quota, setQuota] = useState<{
    usedLast7Days: number;
    remaining: number;
    limit: number;
  } | null>(null);
  const [hashBusy, setHashBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"performance" | "competitors">("performance");

  const loadAll = async () => {
    const [dRes, cRes, hRes] = await Promise.all([
      fetch("/api/dashboard", { cache: "no-store" }),
      fetch("/api/instagram/competitors", { cache: "no-store" }),
      fetch("/api/instagram/hashtags", { cache: "no-store" }),
    ]);

    if (dRes.ok) {
      const d = await dRes.json();
      setConnected(Boolean(d.connected));
      setAuthMode(d.account?.auth_mode || "");
      setMedia(d.media || []);
      setDemographics(d.latestInsights?.demographics || {});
    }
    if (cRes.ok) {
      const c = await cRes.json();
      setCompetitors(c.competitors || []);
    }
    if (hRes.ok) {
      const h = await hRes.json();
      setHashtagQueries(h.queries || []);
      setQuota(h.quota || null);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleAnalyzeCompetitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compInput.trim()) return;
    setCompBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/instagram/competitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: compInput.trim(),
          manual: authMode !== "facebook_graph",
          followersCount: Number(compFollowers || 0),
          avgLikes: Number(compAvgLikes || 0),
          notes: compNotes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to analyze competitor");
      } else {
        setCompInput("");
        setCompFollowers("");
        setCompAvgLikes("");
        setCompNotes("");
        await loadAll();
      }
    } finally {
      setCompBusy(false);
    }
  };

  const handleSearchHashtag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hashtagInput.trim()) return;
    setHashBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/instagram/hashtags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hashtag: hashtagInput.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Hashtag lookup failed");
      } else {
        setHashtagInput("");
        await loadAll();
      }
    } finally {
      setHashBusy(false);
    }
  };

  const extractBreakdownRows = (key: string): Array<{ label: string; value: number }> => {
    const entry = demographics[key] as
      | {
          total_value?: {
            breakdowns?: Array<{ results?: Array<{ dimension_values: string[]; value: number }> }>;
          };
        }
      | undefined;
    const results = entry?.total_value?.breakdowns?.[0]?.results || [];
    return results
      .map((r) => ({
        label: r.dimension_values.join(", "),
        value: r.value,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  };

  const ageRows = extractBreakdownRows("age");
  const countryRows = extractBreakdownRows("country");

  return (
    <AppShell
      title="Analytics"
      subtitle="Post retention metrics, audience breakdown & competitor benchmarks"
      actions={
        connected && (
          <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#111115] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("performance")}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                activeTab === "performance"
                  ? "bg-white/[0.1] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Posts & Audience
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("competitors")}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                activeTab === "competitors"
                  ? "bg-white/[0.1] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Competitors & Tags ({competitors.length})
            </button>
          </div>
        )
      }
    >
      {errorMsg && (
        <StatusAlert type="err" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      )}

      {!connected ? (
        <div className="studio-card p-10 text-center">
          <p className="text-sm text-zinc-400">
            Connect your Instagram Business or Creator account to inspect post analytics and
            competitor benchmarks.
          </p>
          <Link
            href="/settings"
            className="mt-4 inline-block rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-600"
          >
            Go to Connections
          </Link>
        </div>
      ) : activeTab === "performance" ? (
        <div className="space-y-6">
          {/* Demographics */}
          <div className="grid gap-6 md:grid-cols-2">
            <div className="studio-card p-6">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Users className="h-4 w-4 text-zinc-400" />
                Audience Age Breakdown
              </h2>
              {ageRows.length === 0 ? (
                <p className="mt-3 text-xs leading-relaxed text-zinc-500">
                  Demographics require ≥100 followers and{" "}
                  <code className="text-zinc-400">instagram_manage_insights</code>.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {ageRows.map((row) => {
                    const max = Math.max(1, ageRows[0].value);
                    return (
                      <div key={row.label} className="space-y-1">
                        <div className="flex justify-between text-xs text-zinc-300">
                          <span>{row.label}</span>
                          <span className="tabular-nums text-zinc-400">
                            {row.value.toLocaleString()}
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            className="h-full rounded-full bg-rose-500"
                            style={{ width: `${Math.round((row.value / max) * 100)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="studio-card p-6">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <BarChart3 className="h-4 w-4 text-zinc-400" />
                Top Countries
              </h2>
              {countryRows.length === 0 ? (
                <p className="mt-3 text-xs leading-relaxed text-zinc-500">
                  Country breakdown unlocks after reaching ≥100 followers.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {countryRows.map((row) => {
                    const max = Math.max(1, countryRows[0].value);
                    return (
                      <div key={row.label} className="space-y-1">
                        <div className="flex justify-between text-xs text-zinc-300">
                          <span>{row.label}</span>
                          <span className="tabular-nums text-zinc-400">
                            {row.value.toLocaleString()}
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            className="h-full rounded-full bg-zinc-300"
                            style={{ width: `${Math.round((row.value / max) * 100)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Media Table */}
          <div className="studio-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
              <h2 className="text-sm font-semibold text-white">
                Synced Content ({media.length})
              </h2>
              <span className="text-xs text-zinc-500">Verified Meta Graph metrics</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.06] bg-[#0C0C0F] text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="py-3 pl-6 pr-4">Post</th>
                    <th className="py-3 pr-4">Format</th>
                    <th className="py-3 pr-4 text-right">Views / Reach</th>
                    <th className="py-3 pr-4 text-right">Likes / Cmt</th>
                    <th className="py-3 pr-4 text-right">Saves / Shares</th>
                    <th className="py-3 pr-4 text-right">Watch</th>
                    <th className="py-3 pr-4 text-right">Eng Rate</th>
                    <th className="py-3 pl-2 pr-6 text-right">Open</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-zinc-300">
                  {media.map((m) => (
                    <tr key={m.id} className="transition hover:bg-white/[0.02]">
                      <td className="max-w-xs truncate py-3.5 pl-6 pr-4 font-medium text-white">
                        {m.caption || "(No caption)"}
                      </td>
                      <td className="py-3.5 pr-4">
                        <PillBadge>{m.media_product_type || m.media_type}</PillBadge>
                      </td>
                      <td className="tabular-nums py-3.5 pr-4 text-right">
                        {m.views.toLocaleString()} / {m.reach.toLocaleString()}
                      </td>
                      <td className="tabular-nums py-3.5 pr-4 text-right">
                        {m.like_count.toLocaleString()} / {m.comments_count.toLocaleString()}
                      </td>
                      <td className="tabular-nums py-3.5 pr-4 text-right">
                        {m.saved} / {m.shares}
                      </td>
                      <td className="tabular-nums py-3.5 pr-4 text-right text-zinc-400">
                        {m.avg_watch_time_ms > 0
                          ? `${(m.avg_watch_time_ms / 1000).toFixed(1)}s`
                          : "—"}
                      </td>
                      <td className="tabular-nums py-3.5 pr-4 text-right font-semibold text-emerald-400">
                        {m.engagement_rate}%
                      </td>
                      <td className="py-3.5 pl-2 pr-6 text-right">
                        {m.permalink && (
                          <a
                            href={m.permalink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-zinc-400 hover:text-white"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Competitor Benchmarking */}
          <div className="studio-card p-6">
            <div className="flex flex-col justify-between gap-4 border-b border-white/[0.06] pb-5 lg:flex-row lg:items-center">
              <div>
                <h2 className="text-sm font-semibold text-white">Competitor Benchmarking</h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {authMode === "facebook_graph"
                    ? "Auto-lookup public Business/Creator accounts via Business Discovery API."
                    : "Record observed competitor stats and positioning notes for AI script context."}
                </p>
              </div>
              <form onSubmit={handleAnalyzeCompetitor} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  placeholder="@competitor"
                  value={compInput}
                  onChange={(e) => setCompInput(e.target.value)}
                  className="studio-input px-3 py-2 text-xs"
                />
                {authMode !== "facebook_graph" && (
                  <>
                    <input
                      type="number"
                      placeholder="Followers"
                      value={compFollowers}
                      onChange={(e) => setCompFollowers(e.target.value)}
                      className="studio-input w-24 px-3 py-2 text-xs"
                    />
                    <input
                      type="number"
                      placeholder="Avg Likes"
                      value={compAvgLikes}
                      onChange={(e) => setCompAvgLikes(e.target.value)}
                      className="studio-input w-24 px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Content angle notes"
                      value={compNotes}
                      onChange={(e) => setCompNotes(e.target.value)}
                      className="studio-input w-44 px-3 py-2 text-xs"
                    />
                  </>
                )}
                <button
                  type="submit"
                  disabled={compBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
                >
                  {compBusy ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {authMode === "facebook_graph" ? "Analyze" : "Save"}
                </button>
              </form>
            </div>

            {competitors.length === 0 ? (
              <p className="mt-5 text-xs text-zinc-500">
                No competitors added yet. Save a creator above to ground AI strategy.
              </p>
            ) : (
              <div className="mt-5 grid gap-4 md:grid-cols-3">
                {competitors.map((c) => (
                  <div key={c.id} className="studio-card-elevated p-4">
                    <div className="flex items-center gap-3">
                      {c.profile_picture_url && (
                        <img
                          src={c.profile_picture_url}
                          alt={c.username}
                          className="h-9 w-9 rounded-full object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-white">
                          @{c.username}
                        </div>
                        <div className="tabular-nums text-xs text-zinc-400">
                          {c.followers_count.toLocaleString()} followers
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          await fetch(`/api/instagram/competitors?id=${c.id}`, {
                            method: "DELETE",
                          });
                          await loadAll();
                        }}
                        className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-white/[0.06] hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                      <div className="rounded-lg bg-[#0C0C0F] p-2">
                        <div className="tabular-nums font-semibold text-white">
                          {c.engagement_rate}%
                        </div>
                        <div className="text-[10px] text-zinc-500">Eng Rate</div>
                      </div>
                      <div className="rounded-lg bg-[#0C0C0F] p-2">
                        <div className="tabular-nums font-semibold text-white">{c.avg_likes}</div>
                        <div className="text-[10px] text-zinc-500">Avg Likes</div>
                      </div>
                      <div className="rounded-lg bg-[#0C0C0F] p-2">
                        <div className="tabular-nums font-semibold text-white">
                          {c.avg_comments}
                        </div>
                        <div className="text-[10px] text-zinc-500">Avg Cmt</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hashtag Explorer */}
          <div className="studio-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Hash className="h-4 w-4 text-zinc-400" />
                  Hashtag Explorer
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {authMode === "facebook_graph"
                    ? `Tracked ig_hashtag_search (${
                        quota ? `${quota.remaining}/${quota.limit} tags remaining in 7d window` : ""
                      })`
                    : "In Instagram-only mode, Reel Studio SEO generates niche-targeted tags automatically."}
                </p>
              </div>
              {authMode === "facebook_graph" && (
                <form onSubmit={handleSearchHashtag} className="flex gap-2">
                  <input
                    type="text"
                    placeholder="e.g. productivity"
                    value={hashtagInput}
                    onChange={(e) => setHashtagInput(e.target.value)}
                    className="studio-input px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={hashBusy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
                  >
                    <Search className="h-3.5 w-3.5" />
                    Search
                  </button>
                </form>
              )}
            </div>

            {hashtagQueries.length > 0 && (
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {hashtagQueries.slice(0, 4).map((hq) => (
                  <div key={hq.id} className="studio-card-elevated p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-rose-400">#{hq.hashtag}</span>
                      <span className="tabular-nums text-[11px] text-zinc-500">
                        {hq.top_media.length} top posts
                      </span>
                    </div>
                    <div className="mt-2 space-y-1.5">
                      {hq.top_media.slice(0, 2).map((m) => (
                        <div key={m.id} className="truncate text-xs text-zinc-300">
                          ♥ {m.like_count ?? 0} · {m.caption || "No caption"}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
