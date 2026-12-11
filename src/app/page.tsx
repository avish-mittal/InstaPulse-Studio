"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AppShell from "@/components/AppShell";
import { PillBadge, StatusAlert, ToggleSwitch } from "@/components/ui";
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  Flame,
  Heart,
  Layers,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Users,
  Video,
} from "lucide-react";

interface DashboardData {
  connected: boolean;
  account: {
    id: string;
    username: string;
    name: string | null;
    biography: string | null;
    followers_count: number;
    follows_count: number;
    media_count: number;
    niche: string | null;
    last_synced_at: string | null;
  } | null;
  latestInsights: {
    reach: number;
    views: number;
    accounts_engaged: number;
    total_interactions: number;
    profile_views: number;
    website_clicks: number;
  } | null;
  media: Array<{
    id: string;
    caption: string | null;
    media_product_type: string | null;
    media_type: string | null;
    timestamp: string | null;
    like_count: number;
    comments_count: number;
    views: number;
    reach: number;
    saved: number;
    shares: number;
    engagement_rate: number;
    permalink: string | null;
  }>;
  bestPostingTimes: {
    insufficientData: boolean;
    totalAnalyzedPosts: number;
    slots: Array<{
      dayLabel: string;
      hourLabel: string;
      score: number;
      avgEngagementRate: number;
      reason: string;
    }>;
  };
  latestStrategy: {
    summary: string;
    niche_analysis: string;
    feedback_loop_notes: string;
    viral_ideas: Array<{
      title: string;
      topic: string;
      hook: string;
      angle: string;
      format: string;
      whyItWorks: string;
    }>;
    growth_recommendations: Array<{
      priority: string;
      area: string;
      action: string;
      expectedImpact: string;
    }>;
    ai_provider: string;
    created_at: string;
  } | null;
  competitorsCount: number;
  projectsCount: number;
  calendarStats: {
    total: number;
    pendingApproval: number;
    approved: number;
    published: number;
  };
  learnings?: Array<{
    id: string;
    title: string;
    views: number;
    saved: number;
    engagementRate: number;
    whatWorked: string;
    avoidNextTime: string[];
    nextReelDirectives: string;
    createdAt: string;
  }>;
}

export default function CommandCenterPage() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [strategyBusy, setStrategyBusy] = useState(false);
  const [ideaBusyTitle, setIdeaBusyTitle] = useState<string | null>(null);
  const [autopilot, setAutopilot] = useState<{
    enabled: boolean;
    autoPublish: boolean;
    contentMode?: "trending_all" | "niche";
    running: boolean;
    intervalHours: number;
    targetQueue: number;
    lastRunAt: string;
    lastStatus: string;
    lastStep: string;
    lastError: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAutopilot = async () => {
    try {
      const res = await fetch("/api/autopilot", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setAutopilot(json.autopilot || null);
      }
    } catch {
      // ignore
    }
  };

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const [res] = await Promise.all([
        fetch("/api/dashboard", { cache: "no-store" }),
        loadAutopilot(),
      ]);
      if (res.ok) {
        setData(await res.json());
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
    const handler = () => void loadDashboard();
    window.addEventListener("instapulse:synced", handler);
    return () => window.removeEventListener("instapulse:synced", handler);
  }, []);

  useEffect(() => {
    if (!autopilot?.running) return;
    const timer = setInterval(() => {
      void loadAutopilot();
    }, 2000);
    return () => clearInterval(timer);
  }, [autopilot?.running]);

  const handleRunAutopilot = async () => {
    setErrorMsg(null);
    const res = await fetch("/api/autopilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "run_now" }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || "Could not start Auto-Pilot");
    } else {
      setAutopilot(json.autopilot);
      setTimeout(() => void loadDashboard(), 2500);
    }
  };

  const handleToggleAutopilot = async (enabled: boolean) => {
    const res = await fetch("/api/autopilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_config", enabled }),
    });
    if (res.ok) {
      const json = await res.json();
      setAutopilot(json.autopilot);
    }
  };

  const handleToggleAutoPublish = async (autoPublish: boolean) => {
    const res = await fetch("/api/autopilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_config", autoPublish }),
    });
    if (res.ok) {
      const json = await res.json();
      setAutopilot(json.autopilot);
    }
  };

  const handleToggleContentMode = async (trendingAll: boolean) => {
    const res = await fetch("/api/autopilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update_config",
        contentMode: trendingAll ? "trending_all" : "niche",
      }),
    });
    if (res.ok) {
      const json = await res.json();
      setAutopilot(json.autopilot);
    }
  };

  const handleGenerateStrategy = async () => {
    setStrategyBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/ai/strategy", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to generate strategy");
      } else {
        await loadDashboard();
      }
    } catch {
      setErrorMsg("Network error generating strategy");
    } finally {
      setStrategyBusy(false);
    }
  };

  const handleTurnIdeaIntoReel = async (idea: {
    title: string;
    topic: string;
    angle: string;
  }) => {
    setIdeaBusyTitle(idea.title);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/ai/generate-reel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: idea.topic || idea.title,
          angle: idea.angle,
          durationSec: 28,
          saveProject: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to generate Reel project");
      } else if (json.projectId) {
        router.push(`/studio?project=${encodeURIComponent(json.projectId)}`);
      }
    } catch {
      setErrorMsg("Network error creating Reel project");
    } finally {
      setIdeaBusyTitle(null);
    }
  };

  const avgEngagement =
    data?.media && data.media.length > 0
      ? (
          data.media.reduce((acc, m) => acc + (m.engagement_rate || 0), 0) / data.media.length
        ).toFixed(2)
      : null;

  return (
    <AppShell
      title="Overview"
      subtitle="Instagram Graph performance, AI Auto-Pilot production & creative pipeline"
      actions={
        <>
          <Link
            href="/studio"
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#17171C] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/[0.18] hover:bg-zinc-800"
          >
            <Video className="h-3.5 w-3.5 text-rose-400" />
            New Reel Project
          </Link>
          {data?.connected && (
            <button
              onClick={handleGenerateStrategy}
              disabled={strategyBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
            >
              {strategyBusy ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {strategyBusy ? "Analyzing..." : "Refresh AI Strategy"}
            </button>
          )}
        </>
      }
    >
      {errorMsg && (
        <StatusAlert type="err" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="studio-card h-28 animate-pulse" />
          ))}
        </div>
      ) : !data?.connected ? (
        <div className="space-y-6">
          <div className="studio-card p-8">
            <div className="max-w-2xl space-y-4">
              <PillBadge tone="warning">
                <ShieldAlert className="h-3 w-3" />
                Official Meta Graph API Required
              </PillBadge>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Connect your Instagram Business or Creator account
              </h2>
              <p className="text-sm leading-relaxed text-zinc-400">
                InstaPulse Studio never simulates followers or engagement numbers. Link your official
                Instagram Login or Meta Business token to analyze real Reels retention, audience
                demographics, and automate production safely.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Link
                  href="/settings"
                  className="inline-flex items-center gap-2 rounded-lg bg-rose-500 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-600"
                >
                  Connect Instagram
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href="/studio"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#17171C] px-4 py-2.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
                >
                  Open Reel Studio
                </Link>
              </div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {[
              {
                step: "01",
                title: "Graph Sync & Benchmarks",
                desc: "Pull verified reach, watch time, saves, and competitor positioning.",
                href: "/settings",
              },
              {
                step: "02",
                title: "Hinglish AI Reels Studio",
                desc: "Write hook-first scripts, natural Gemini voiceovers, B-roll, and ASS captions.",
                href: "/studio",
              },
              {
                step: "03",
                title: "Human-Approved Publishing",
                desc: "Preview every 1080×1920 render with Quality Gate scores before publishing.",
                href: "/calendar",
              },
            ].map((card) => (
              <Link
                key={card.step}
                href={card.href}
                className="studio-card group p-5 transition hover:border-white/[0.16]"
              >
                <div className="font-mono text-[11px] font-medium text-rose-400">
                  STEP {card.step}
                </div>
                <h3 className="mt-2 text-sm font-semibold text-white group-hover:text-rose-200">
                  {card.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{card.desc}</p>
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Auto-Pilot Control Strip */}
          <div className="studio-card flex flex-col justify-between gap-4 p-5 md:flex-row md:items-center">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      autopilot?.running
                        ? "animate-pulse bg-rose-500"
                        : autopilot?.enabled
                        ? "bg-emerald-400"
                        : "bg-zinc-600"
                    }`}
                  />
                  AI Auto-Pilot Pipeline
                </div>
                <div className="flex items-center gap-2 border-l border-white/[0.08] pl-3">
                  <ToggleSwitch
                    checked={Boolean(autopilot?.enabled)}
                    onChange={handleToggleAutopilot}
                    label="Toggle 24/7 Automation"
                  />
                  <span className="text-xs text-zinc-400">
                    24h Loop {autopilot?.enabled ? "Active" : "Paused"}
                  </span>
                </div>
                <div className="flex items-center gap-2 border-l border-white/[0.08] pl-3">
                  <ToggleSwitch
                    checked={Boolean(autopilot?.autoPublish)}
                    onChange={handleToggleAutoPublish}
                    label="Toggle Hands-Free Auto-Publish"
                  />
                  <span className="text-xs text-zinc-400">
                    Hands-Free Auto-Post {autopilot?.autoPublish ? "ON" : "OFF"}
                  </span>
                </div>
                <div className="flex items-center gap-2 border-l border-white/[0.08] pl-3">
                  <ToggleSwitch
                    checked={(autopilot?.contentMode || "trending_all") === "trending_all"}
                    onChange={handleToggleContentMode}
                    label="Toggle Live Trending Reach Mode"
                  />
                  <span className="text-xs text-zinc-400">
                    {(autopilot?.contentMode || "trending_all") === "trending_all"
                      ? "Live India Trends (Max Reach)"
                      : "Niche Only"}
                  </span>
                </div>
              </div>
              <p className="text-xs text-zinc-400">
                {autopilot?.lastStep
                  ? autopilot.lastStep
                  : "Generates Hinglish scripts, runs 6-pillar Quality Gate, renders beat-synced Reels, and queues for review."}
              </p>
              {autopilot?.lastError && (
                <p className="text-xs text-rose-400">Error: {autopilot.lastError}</p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              <Link
                href="/calendar"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#17171C] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
              >
                Queue
                <span className="tabular-nums rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  {data.calendarStats.pendingApproval}
                </span>
              </Link>
              {autopilot?.running && (
                <button
                  onClick={async () => {
                    const res = await fetch("/api/autopilot", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "reset" }),
                    });
                    if (res.ok) {
                      const json = await res.json();
                      setAutopilot(json.autopilot);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#17171C] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
                >
                  Reset
                </button>
              )}
              <button
                onClick={handleRunAutopilot}
                disabled={Boolean(autopilot?.running)}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
              >
                {autopilot?.running ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                {autopilot?.running ? "Producing Reel..." : "Produce Reel Now"}
              </button>
            </div>
          </div>

          {/* 4-Column Metric Strip */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="studio-card p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Followers</span>
                <Users className="h-4 w-4 text-zinc-500" />
              </div>
              <div className="tabular-nums mt-2 text-2xl font-semibold tracking-tight text-white">
                {data.account!.followers_count.toLocaleString()}
              </div>
              <div className="tabular-nums mt-1 text-xs text-zinc-500">
                {data.account!.follows_count.toLocaleString()} following ·{" "}
                {data.account!.media_count.toLocaleString()} posts
              </div>
            </div>

            <div className="studio-card p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>28-Day Reach</span>
                <Eye className="h-4 w-4 text-zinc-500" />
              </div>
              <div className="tabular-nums mt-2 text-2xl font-semibold tracking-tight text-white">
                {(data.latestInsights?.reach ?? 0).toLocaleString()}
              </div>
              <div className="tabular-nums mt-1 text-xs text-zinc-500">
                {(data.latestInsights?.views ?? 0).toLocaleString()} views ·{" "}
                {(data.latestInsights?.profile_views ?? 0).toLocaleString()} visits
              </div>
            </div>

            <div className="studio-card p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Avg Engagement</span>
                <Heart className="h-4 w-4 text-zinc-500" />
              </div>
              <div className="tabular-nums mt-2 text-2xl font-semibold tracking-tight text-white">
                {avgEngagement !== null ? `${avgEngagement}%` : "—"}
              </div>
              <div className="tabular-nums mt-1 text-xs text-zinc-500">
                {(data.latestInsights?.total_interactions ?? 0).toLocaleString()} interactions (28d)
              </div>
            </div>

            <div className="studio-card p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Review Queue</span>
                <CalendarClock className="h-4 w-4 text-zinc-500" />
              </div>
              <div className="tabular-nums mt-2 flex items-baseline gap-2 text-2xl font-semibold tracking-tight text-white">
                {data.calendarStats.pendingApproval}
                <span className="text-xs font-normal text-amber-400">pending</span>
              </div>
              <div className="tabular-nums mt-1 text-xs text-zinc-500">
                {data.calendarStats.approved} approved · {data.calendarStats.published} published
              </div>
            </div>
          </div>

          {/* Main Grid */}
          <div className="grid gap-6 lg:grid-cols-3">
            {/* Left 2 Columns: Strategy & Topics */}
            <div className="space-y-6 lg:col-span-2">
              <div className="studio-card p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      AI Growth Strategy & Topic Ideas
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Grounded in @{data.account!.username} insights & {data.competitorsCount}{" "}
                      benchmark(s)
                    </p>
                  </div>
                  {data.latestStrategy && (
                    <PillBadge>{data.latestStrategy.ai_provider}</PillBadge>
                  )}
                </div>

                {!data.latestStrategy ? (
                  <div className="mt-5 rounded-xl border border-dashed border-white/[0.1] bg-[#0C0C0F] p-8 text-center">
                    <p className="text-xs text-zinc-400">
                      No strategy generated yet for @{data.account!.username}.
                    </p>
                    <button
                      onClick={handleGenerateStrategy}
                      disabled={strategyBusy}
                      className="mt-3 inline-flex items-center gap-2 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Generate Strategy
                    </button>
                  </div>
                ) : (
                  <div className="mt-5 space-y-5">
                    <p className="rounded-xl border border-white/[0.06] bg-[#0C0C0F] p-4 text-xs leading-relaxed text-zinc-300">
                      {data.latestStrategy.summary}
                    </p>

                    {data.latestStrategy.feedback_loop_notes && (
                      <div className="border-l-2 border-rose-500/60 pl-3.5 text-xs leading-relaxed text-zinc-400">
                        <span className="font-medium text-zinc-200">Feedback loop: </span>
                        {data.latestStrategy.feedback_loop_notes}
                      </div>
                    )}

                    <div>
                      <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                        <Flame className="h-3.5 w-3.5 text-rose-400" />
                        Recommended Reel Angles
                      </div>
                      <div className="grid gap-3 md:grid-cols-2">
                        {(data.latestStrategy.viral_ideas || []).slice(0, 4).map((idea, idx) => (
                          <div
                            key={idx}
                            className="studio-card-elevated flex flex-col justify-between p-4"
                          >
                            <div>
                              <span className="inline-block rounded bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                                {idea.format || "Reel"}
                              </span>
                              <div className="mt-2 text-sm font-medium text-white">
                                {idea.title}
                              </div>
                              <p className="mt-1 text-xs text-amber-300/90">
                                &ldquo;{idea.hook}&rdquo;
                              </p>
                              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                                {idea.whyItWorks}
                              </p>
                            </div>
                            <button
                              onClick={() => handleTurnIdeaIntoReel(idea)}
                              disabled={ideaBusyTitle === idea.title}
                              className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#111115] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-rose-500/40 hover:bg-rose-500 hover:text-white disabled:opacity-50"
                            >
                              {ideaBusyTitle === idea.title ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Sparkles className="h-3.5 w-3.5" />
                              )}
                              {ideaBusyTitle === idea.title
                                ? "Drafting Reel..."
                                : "Draft in Studio"}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 24h Self-Learning Post-Mortem Memory */}
              <div className="studio-card p-6">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      24h Self-Learning Memory
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Past Reel metrics analyzed automatically after 24h — guides what NOT to
                      repeat next
                    </p>
                  </div>
                  <PillBadge tone={data.learnings?.length ? "success" : "neutral"}>
                    {data.learnings?.length || 0} logged
                  </PillBadge>
                </div>

                {!data.learnings?.length ? (
                  <p className="mt-4 text-xs text-zinc-500">
                    No post-mortem learnings logged yet. Auto-Pilot records insights automatically
                    before generating each new 24h Reel.
                  </p>
                ) : (
                  <div className="mt-4 space-y-3">
                    {data.learnings.slice(0, 3).map((l) => (
                      <div key={l.id} className="studio-card-elevated space-y-2 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-white">{l.title}</span>
                          <span className="tabular-nums text-[11px] text-zinc-400">
                            {l.views.toLocaleString()} views · {l.saved} saves · {l.engagementRate}% eng
                          </span>
                        </div>
                        <p className="text-xs text-zinc-300">{l.whatWorked}</p>
                        {l.avoidNextTime?.length > 0 && (
                          <div className="rounded-lg border border-rose-500/20 bg-rose-500/[0.06] p-2.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                              Avoid Next Reel
                            </div>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-zinc-300">
                              {l.avoidNextTime.map((rule, idx) => (
                                <li key={idx}>{rule}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        <div className="text-[11px] text-emerald-300/90">
                          Next Directive: {l.nextReelDirectives}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Posting Windows + Checklist */}
            <div className="space-y-6">
              <div className="studio-card p-5">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Clock className="h-4 w-4 text-zinc-400" />
                    Best Posting Windows
                  </h2>
                </div>
                {data.bestPostingTimes.insufficientData ? (
                  <p className="mt-3 text-xs leading-relaxed text-zinc-400">
                    Sync at least 3 posts with timestamps to compute windows (currently{" "}
                    {data.bestPostingTimes.totalAnalyzedPosts}).
                  </p>
                ) : (
                  <div className="mt-4 divide-y divide-white/[0.06]">
                    {data.bestPostingTimes.slots.slice(0, 5).map((slot, i) => (
                      <div key={i} className="py-2.5 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-white">
                            {slot.dayLabel} · {slot.hourLabel}
                          </span>
                          <span className="tabular-nums rounded bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
                            {slot.score}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-zinc-500">{slot.reason}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="studio-card p-5">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <TrendingUp className="h-4 w-4 text-zinc-400" />
                  Growth Checklist
                </h2>
                {data.latestStrategy?.growth_recommendations?.length ? (
                  <div className="mt-4 space-y-3">
                    {data.latestStrategy.growth_recommendations.slice(0, 4).map((rec, i) => (
                      <div
                        key={i}
                        className="rounded-lg border border-white/[0.06] bg-[#0C0C0F] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-xs font-medium text-white">
                            <CheckCircle2 className="h-3.5 w-3.5 text-rose-400" />
                            {rec.area}
                          </span>
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] uppercase text-zinc-400">
                            {rec.priority}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                          {rec.action}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-zinc-500">
                    Refresh AI Strategy to generate action items.
                  </p>
                )}
              </div>

              <div className="studio-card p-5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                    <Layers className="h-3.5 w-3.5 text-zinc-400" />
                    Workspace Totals
                  </span>
                  <Link href="/analytics" className="text-rose-400 hover:underline">
                    Analytics →
                  </Link>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-white/[0.06] bg-[#0C0C0F] p-3">
                    <div className="tabular-nums text-lg font-semibold text-white">
                      {data.projectsCount}
                    </div>
                    <div className="text-[11px] text-zinc-500">Reel Drafts</div>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#0C0C0F] p-3">
                    <div className="tabular-nums text-lg font-semibold text-white">
                      {data.competitorsCount}
                    </div>
                    <div className="text-[11px] text-zinc-500">Benchmarks</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
