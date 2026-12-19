"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import AppShell from "@/components/AppShell";
import { PillBadge, StatusAlert, ToggleSwitch } from "@/components/ui";
import {
  Bot,
  Clock,
  Copy,
  Flame,
  MessageCircle,
  RefreshCw,
  Rocket,
  Send,
  Share2,
  Sparkles,
  TrendingUp,
  Users,
  Video,
  Wand2,
  Zap,
} from "lucide-react";

type TabId = "trends" | "playbook" | "comments";
type CommentReplyTone = "chill_hinglish" | "witty_playful" | "warm_friendly" | "hype_bro";

interface BottleneckSnapshot {
  totalMediaAnalyzed: number;
  avgViews: number;
  maxViews: number;
  avgWatchTimeSec: number;
  avgShares: number;
  avgComments: number;
  avgSaves: number;
  weakCaptionCount: number;
  bestTimes: {
    slots: Array<{ dayName: string; hourIst: number; label: string; score: number }>;
    confidence: string;
    reason: string;
  };
}

interface BreakoutNiche24h {
  nicheName: string;
  breakoutScore: number;
  whyBlowingUp24h: string;
  reelFormat: string;
  scrollStoppingHook: string;
  dmShareTrigger: string;
  commentTrigger: string;
  seoCaptionExample: string;
  hashtags: string[];
}

interface SmartManagerReport {
  id: string;
  aiProvider: string;
  createdAt: string;
  diagnosis: {
    currentTierSummary: string;
    primaryBottleneck: string;
    tenKUnlockSummary: string;
  };
  breakoutNiches24h: BreakoutNiche24h[];
  postingSchedule: {
    bestWindowsIst: Array<{ day: string; timeIst: string; reason: string }>;
    recommendedFrequency: string;
    trialReelsStrategy: string;
    first30MinRoutine: string[];
  };
  reelBlueprint: {
    idealLengthSec: string;
    hookRule: string;
    pacingRule: string;
    loopEndingTip: string;
    audioAndSubtitleRule: string;
    captionFormula: string;
  };
  blowUpPlaybook: Array<{
    phase: string;
    targetMetric: string;
    action: string;
  }>;
  commentTriggers: Array<{
    type: string;
    promptText: string;
    pinnedCommentIdea: string;
  }>;
  shareTriggers: Array<{
    angle: string;
    onScreenText: string;
    whyPeopleDmShare: string;
  }>;
  followerGrowthPlan?: {
    dailyTargetFollows: string;
    seriesLoopIdea: string;
    followConversionHooks: string[];
    profileFunnelChecklist: string[];
  };
}

interface AutonomousState {
  fullyAutonomous: boolean;
  autopilotEnabled: boolean;
  autoPublishEnabled: boolean;
  autoCommentReplyEnabled: boolean;
  followerGrowthMode: boolean;
  lastCommentAutoreplyAt: string;
}

interface LiveTrendItem {
  title: string;
  source: string;
  category: string;
}

interface IgMediaComment {
  id: string;
  igMediaId: string;
  mediaCaption: string | null;
  mediaPermalink: string | null;
  mediaViews: number;
  username: string;
  text: string;
  timestamp: string;
  likeCount: number;
  alreadyRepliedByOwner: boolean;
}

const TONE_OPTIONS: Array<{ value: CommentReplyTone; label: string; desc: string }> = [
  { value: "chill_hinglish", label: "Chill Hinglish", desc: "Natural dost-jaisa casual reply" },
  { value: "witty_playful", label: "Witty & Playful", desc: "Light humor & banter" },
  { value: "warm_friendly", label: "Warm & Friendly", desc: "Genuine appreciation + follow-up" },
  { value: "hype_bro", label: "Hype / Bro Vibe", desc: "High-energy creator vibe" },
];

export default function AiManagerPage() {
  const [activeTab, setActiveTab] = useState<TabId>("trends");
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState<{ type: "ok" | "err"; message: string } | null>(null);

  const [account, setAccount] = useState<{
    id: string;
    username: string;
    followers_count: number;
  } | null>(null);
  const [bottlenecks, setBottlenecks] = useState<BottleneckSnapshot | null>(null);
  const [report, setReport] = useState<SmartManagerReport | null>(null);
  const [liveTrends, setLiveTrends] = useState<LiveTrendItem[]>([]);
  const [autonomous, setAutonomous] = useState<AutonomousState | null>(null);
  const [publicMediaBaseConfigured, setPublicMediaBaseConfigured] = useState(true);
  const [togglingAutonomous, setTogglingAutonomous] = useState(false);
  const [runningFullCycle, setRunningFullCycle] = useState(false);

  // Comment manager state
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [comments, setComments] = useState<IgMediaComment[]>([]);
  const [commentWarnings, setCommentWarnings] = useState<string[]>([]);
  const [tone, setTone] = useState<CommentReplyTone>("chill_hinglish");
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [generatingReplies, setGeneratingReplies] = useState(false);
  const [sendingCommentId, setSendingCommentId] = useState<string | null>(null);
  const [autoReplying, setAutoReplying] = useState(false);

  // Simulator state
  const [simUsername, setSimUsername] = useState("rohan_k99");
  const [simComment, setSimComment] = useState("Bhai ye wala edit kaunse app se banaya? 🔥");
  const [simReply, setSimReply] = useState("");
  const [simLoading, setSimLoading] = useState(false);

  const loadManagerData = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/ai/manager", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load AI Manager");
      setAccount(data.account || null);
      setBottlenecks(data.bottlenecks || null);
      setReport(data.report || null);
      setLiveTrends(data.liveTrends || []);
      setAutonomous(data.autonomous || null);
      if (typeof data.publicMediaBaseConfigured === "boolean") {
        setPublicMediaBaseConfigured(data.publicMediaBaseConfigured);
      }
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Could not load AI Manager",
      });
    } finally {
      setLoading(false);
    }
  };

  const loadComments = async () => {
    setCommentsLoading(true);
    try {
      const res = await fetch("/api/instagram/comments", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to fetch comments");
      setComments(data.comments || []);
      setCommentWarnings(data.warnings || []);
      if (data.autoReplyTone) setTone(data.autoReplyTone);
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Failed to load Instagram comments",
      });
    } finally {
      setCommentsLoading(false);
    }
  };

  useEffect(() => {
    void loadManagerData();
    void loadComments();
  }, []);

  const handleToggleAutonomous = async (next: boolean) => {
    setTogglingAutonomous(true);
    setStatus(null);
    try {
      const res = await fetch("/api/ai/manager", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle_autonomous", enabled: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to toggle Autonomous Mode");
      setAutonomous(data.autonomous);
      setStatus({
        type: "ok",
        message: next
          ? "100% Autonomous Mode ON! AI ab khud 24h trending reels banayega, best time pe publish karega, aur comments ka humanistic reply dega."
          : "100% Autonomous Mode paused. Manual approval mode active.",
      });
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Failed to toggle Autonomous Mode",
      });
    } finally {
      setTogglingAutonomous(false);
    }
  };

  const handleRunFullCycle = async () => {
    setRunningFullCycle(true);
    setStatus(null);
    try {
      const res = await fetch("/api/ai/manager", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_full_cycle" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Full autonomous cycle failed");
      if (data.report) setReport(data.report);
      if (data.bottlenecks) setBottlenecks(data.bottlenecks);
      if (data.autonomous) setAutonomous(data.autonomous);
      setStatus({
        type: "ok",
        message: `Full Cycle Complete! Reel "${data.autopilotResult?.title}" scheduled (QC ${data.autopilotResult?.qualityReport?.overallScore}/100) + ${data.commentResult?.repliedCount || 0} comments replied.`,
      });
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Full cycle failed",
      });
    } finally {
      setRunningFullCycle(false);
    }
  };

  const handleRunAnalysis = async () => {
    setGenerating(true);
    setStatus(null);
    try {
      const res = await fetch("/api/ai/manager", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI Manager generation failed");
      setReport(data.report);
      if (data.bottlenecks) setBottlenecks(data.bottlenecks);
      setStatus({
        type: "ok",
        message: `24h Breakout Radar & AI Manager Playbook updated (${data.report.aiProvider}).`,
      });
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Analysis failed",
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleToneChange = async (nextTone: CommentReplyTone) => {
    setTone(nextTone);
    try {
      await fetch("/api/instagram/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_tone", tone: nextTone }),
      });
    } catch {
      // ignore setting save error
    }
  };

  const handleGenerateReplies = async () => {
    const unanswered = comments.filter((c) => !c.alreadyRepliedByOwner);
    if (unanswered.length === 0) {
      setStatus({ type: "ok", message: "No unanswered comments to draft replies for." });
      return;
    }
    setGeneratingReplies(true);
    setStatus(null);
    try {
      const res = await fetch("/api/instagram/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_replies",
          tone,
          comments: unanswered.slice(0, 15).map((c) => ({
            commentId: c.id,
            username: c.username,
            text: c.text,
            mediaCaption: c.mediaCaption,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate replies");
      const nextDrafts = { ...draftReplies };
      for (const r of data.replies || []) {
        nextDrafts[r.commentId] = r.replyText;
      }
      setDraftReplies(nextDrafts);
      setStatus({
        type: "ok",
        message: `Drafted ${data.replies?.length || 0} humanistic replies in ${tone} style.`,
      });
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Failed to draft replies",
      });
    } finally {
      setGeneratingReplies(false);
    }
  };

  const handleSendReply = async (comment: IgMediaComment) => {
    const text = (draftReplies[comment.id] || "").trim();
    if (!text) return;
    setSendingCommentId(comment.id);
    setStatus(null);
    try {
      const res = await fetch("/api/instagram/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send_reply",
          tone,
          commentId: comment.id,
          igMediaId: comment.igMediaId,
          commenterUsername: comment.username,
          commentText: comment.text,
          replyText: text,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send reply");
      setComments((prev) =>
        prev.map((c) => (c.id === comment.id ? { ...c, alreadyRepliedByOwner: true } : c))
      );
      setStatus({ type: "ok", message: `Replied to @${comment.username} on Instagram!` });
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Failed to send reply",
      });
    } finally {
      setSendingCommentId(null);
    }
  };

  const handleAutoReplyAll = async () => {
    setAutoReplying(true);
    setStatus(null);
    try {
      const res = await fetch("/api/instagram/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "auto_reply_unanswered", tone }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Auto-reply failed");
      setStatus({
        type: "ok",
        message:
          data.repliedCount > 0
            ? `Auto-replied to ${data.repliedCount} comments in humanistic style!`
            : data.message || "All recent comments already have replies.",
      });
      await loadComments();
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Auto-reply failed",
      });
    } finally {
      setAutoReplying(false);
    }
  };

  const handleSimulateReply = async () => {
    if (!simComment.trim()) return;
    setSimLoading(true);
    try {
      const res = await fetch("/api/instagram/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_replies",
          tone,
          comments: [
            {
              commentId: "sim-1",
              username: simUsername.trim() || "viewer",
              text: simComment.trim(),
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Simulation failed");
      setSimReply(data.replies?.[0]?.replyText || "");
    } catch (err) {
      setStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Simulation failed",
      });
    } finally {
      setSimLoading(false);
    }
  };

  const copyText = (text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      setStatus({ type: "ok", message: "Copied to clipboard!" });
    }
  };

  return (
    <AppShell
      title="Smart AI Manager & 24h Trend Radar"
      subtitle="24h breakout niches, 10K+ virality playbook, timing, share/comment triggers & humanistic comment replies."
      actions={
        <button
          type="button"
          onClick={handleRunAnalysis}
          disabled={generating || loading}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 to-amber-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-rose-500/20 transition hover:brightness-110 disabled:opacity-60"
        >
          {generating ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {generating ? "Analyzing 24h Trends..." : "Run 24h Breakout Analysis"}
        </button>
      }
    >
      {status && (
        <StatusAlert
          type={status.type}
          message={status.message}
          onDismiss={() => setStatus(null)}
        />
      )}

      {/* 100% Autonomous Hands-Free Control */}
      {autonomous && (
        <div className="mb-6 rounded-2xl border border-emerald-500/25 bg-gradient-to-r from-emerald-500/[0.08] via-zinc-900/70 to-rose-500/[0.06] p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30">
                <Zap className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-sm font-semibold text-white">
                    100% Autonomous AI Manager (Zero-Touch Mode)
                  </h2>
                  <PillBadge tone={autonomous.fullyAutonomous ? "success" : "neutral"}>
                    {autonomous.fullyAutonomous ? "ACTIVE 24/7" : "PAUSED"}
                  </PillBadge>
                </div>
                <p className="mt-1 text-xs text-zinc-300">
                  ON karne par AI khud 24h trending + follower-growth Reels banata hai, best IST time pe auto-publish karta hai, aur har 15 min me comments ka humanistic reply deta hai.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-black/30 px-3 py-2">
                <span className="text-xs font-medium text-zinc-300">Auto-Manage</span>
                <ToggleSwitch
                  checked={autonomous.fullyAutonomous}
                  onChange={handleToggleAutonomous}
                  disabled={togglingAutonomous}
                  label="Toggle 100% Autonomous AI Manager"
                />
              </div>
              <button
                type="button"
                onClick={handleRunFullCycle}
                disabled={runningFullCycle || generating}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <Rocket className={`h-3.5 w-3.5 ${runningFullCycle ? "animate-pulse" : ""}`} />
                {runningFullCycle ? "Running Full Cycle..." : "Run Full Cycle Now"}
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <PillBadge tone={autonomous.autopilotEnabled ? "success" : "neutral"}>
              24h Auto-Reel: {autonomous.autopilotEnabled ? "ON" : "OFF"}
            </PillBadge>
            <PillBadge tone={autonomous.autoPublishEnabled ? "success" : "neutral"}>
              Auto-Publish: {autonomous.autoPublishEnabled ? "ON" : "OFF"}
            </PillBadge>
            <PillBadge tone={autonomous.autoCommentReplyEnabled ? "success" : "neutral"}>
              15m Auto-Comments: {autonomous.autoCommentReplyEnabled ? "ON" : "OFF"}
            </PillBadge>
            <PillBadge tone={autonomous.followerGrowthMode ? "success" : "neutral"}>
              Follower Growth Mode: {autonomous.followerGrowthMode ? "ON" : "OFF"}
            </PillBadge>
          </div>

          {autonomous.fullyAutonomous && !publicMediaBaseConfigured && (
            <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3.5 py-2 text-xs text-amber-200">
              Note: Auto-Publish ke liye{" "}
              <Link href="/settings" className="font-semibold underline">
                Connections
              </Link>{" "}
              me apna Public HTTPS Media Base URL set karo (taaki Instagram rendered MP4 fetch kar sake).
            </div>
          )}
        </div>
      )}

      {/* Account Bottleneck Strip */}
      {bottlenecks && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5">
            <div className="text-[11px] font-medium text-zinc-400">Avg Views</div>
            <div className="mt-1 text-xl font-bold text-white">
              {bottlenecks.avgViews.toLocaleString()}
            </div>
            <div className="mt-0.5 text-[10px] text-zinc-500">
              Peak: {bottlenecks.maxViews.toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5">
            <div className="text-[11px] font-medium text-zinc-400">Avg Watch Time</div>
            <div className="mt-1 text-xl font-bold text-amber-300">
              {bottlenecks.avgWatchTimeSec}s
            </div>
            <div className="mt-0.5 text-[10px] text-zinc-500">Target: 8s+ / 85% loop</div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5">
            <div className="text-[11px] font-medium text-zinc-400">Avg DM Shares</div>
            <div className="mt-1 text-xl font-bold text-rose-400">
              {bottlenecks.avgShares}
            </div>
            <div className="mt-0.5 text-[10px] text-zinc-500">10K+ needs 15+ shares</div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5">
            <div className="text-[11px] font-medium text-zinc-400">Avg Comments</div>
            <div className="mt-1 text-xl font-bold text-rose-400">
              {bottlenecks.avgComments}
            </div>
            <div className="mt-0.5 text-[10px] text-zinc-500">Add opinion CTAs</div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5">
            <div className="text-[11px] font-medium text-zinc-400">Avg Saves</div>
            <div className="mt-1 text-xl font-bold text-zinc-200">
              {bottlenecks.avgSaves}
            </div>
            <div className="mt-0.5 text-[10px] text-zinc-500">Value / checklist hooks</div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5">
            <div className="text-[11px] font-medium text-zinc-400">Weak Captions</div>
            <div className="mt-1 text-xl font-bold text-amber-400">
              {bottlenecks.weakCaptionCount}/{bottlenecks.totalMediaAnalyzed}
            </div>
            <div className="mt-0.5 text-[10px] text-zinc-500">Emoji-only / no SEO</div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("trends")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            activeTab === "trends"
              ? "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30"
              : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
          }`}
        >
          <Flame className="h-3.5 w-3.5" />
          24h Breakout Niches
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("playbook")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            activeTab === "playbook"
              ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
              : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
          }`}
        >
          <Rocket className="h-3.5 w-3.5" />
          AI Manager Playbook (Kab, Kaisi, 10K+)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("comments")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            activeTab === "comments"
              ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
              : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
          }`}
        >
          <MessageCircle className="h-3.5 w-3.5" />
          Humanistic Comment Manager
          {comments.filter((c) => !c.alreadyRepliedByOwner).length > 0 && (
            <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
              {comments.filter((c) => !c.alreadyRepliedByOwner).length}
            </span>
          )}
        </button>
      </div>

      {/* Diagnosis Banner */}
      {report?.diagnosis && (
        <div className="mb-6 rounded-2xl border border-rose-500/20 bg-gradient-to-br from-rose-500/[0.07] via-zinc-900/60 to-amber-500/[0.05] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-rose-400" />
              <span className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                AI Manager Diagnosis {account ? `for @${account.username}` : ""}
              </span>
            </div>
            <PillBadge tone="neutral">{report.aiProvider}</PillBadge>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-[11px] font-semibold text-zinc-400">Current Tier</div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-200">
                {report.diagnosis.currentTierSummary}
              </p>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-[11px] font-semibold text-rose-300">Main Bottleneck</div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-200">
                {report.diagnosis.primaryBottleneck}
              </p>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-[11px] font-semibold text-emerald-300">10K+ Unlock Plan</div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-200">
                {report.diagnosis.tenKUnlockSummary}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: 24H BREAKOUT NICHES */}
      {activeTab === "trends" && (
        <div className="space-y-6">
          {!report ? (
            <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-8 text-center">
              <Flame className="mx-auto h-8 w-8 text-rose-400" />
              <h2 className="mt-3 text-base font-semibold text-white">
                Generate Your 24h Breakout Niche Radar
              </h2>
              <p className="mx-auto mt-1 max-w-lg text-xs text-zinc-400">
                Click &ldquo;Run 24h Breakout Analysis&rdquo; above to scan live India trends +
                your account metrics and get high-velocity niches built to blow up in 24 hours.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {report.breakoutNiches24h.map((niche, idx) => (
                <div
                  key={idx}
                  className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <PillBadge tone="danger">
                            Breakout {niche.breakoutScore}/100
                          </PillBadge>
                          <PillBadge tone="neutral">{niche.reelFormat}</PillBadge>
                        </div>
                        <h3 className="mt-2 text-base font-semibold text-white">
                          {niche.nicheName}
                        </h3>
                      </div>
                    </div>

                    <p className="mt-2 text-xs leading-relaxed text-zinc-300">
                      {niche.whyBlowingUp24h}
                    </p>

                    <div className="mt-4 space-y-2.5 text-xs">
                      <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-3">
                        <div className="font-semibold text-amber-300">
                          &lt;2s Scroll-Stopping Hook
                        </div>
                        <div className="mt-1 text-zinc-100">{niche.scrollStoppingHook}</div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                          <div className="flex items-center gap-1.5 font-semibold text-rose-300">
                            <Share2 className="h-3 w-3" /> DM-Share Trigger
                          </div>
                          <div className="mt-1 text-zinc-300">{niche.dmShareTrigger}</div>
                        </div>
                        <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                          <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                            <MessageCircle className="h-3 w-3" /> Comment Trigger
                          </div>
                          <div className="mt-1 text-zinc-300">{niche.commentTrigger}</div>
                        </div>
                      </div>

                      <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-zinc-300">SEO Caption + Tags</span>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                `${niche.seoCaptionExample}\n\n${niche.hashtags.join(" ")}`
                              )
                            }
                            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
                          >
                            <Copy className="h-3 w-3" /> Copy
                          </button>
                        </div>
                        <p className="mt-1 whitespace-pre-line text-zinc-300">
                          {niche.seoCaptionExample}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {niche.hashtags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] text-zinc-400"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-end gap-2 border-t border-white/[0.06] pt-3">
                    <Link
                      href={`/studio?topic=${encodeURIComponent(
                        niche.nicheName
                      )}&hook=${encodeURIComponent(niche.scrollStoppingHook)}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/30 transition hover:bg-rose-500/25"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      Build Reel in Studio
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Live India Trend Feed */}
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-white">
                  Live India Trends Right Now (RSS Pulse)
                </h3>
              </div>
              <span className="text-[11px] text-zinc-500">{liveTrends.length} live signals</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {liveTrends.map((t, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-300"
                >
                  <span className="text-[10px] font-semibold uppercase text-amber-400">
                    {t.category.split(" ")[0]}
                  </span>
                  {t.title}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AI MANAGER PLAYBOOK */}
      {activeTab === "playbook" && (
        <div className="space-y-6">
          {!report ? (
            <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-8 text-center">
              <Rocket className="mx-auto h-8 w-8 text-amber-400" />
              <h2 className="mt-3 text-base font-semibold text-white">
                AI Manager Playbook Ready to Generate
              </h2>
              <p className="mx-auto mt-1 max-w-lg text-xs text-zinc-400">
                Run the 24h Breakout Analysis to get exact posting times, reel format blueprint,
                10K+ blow-up steps, comment triggers, and DM-share hooks.
              </p>
            </div>
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                {/* Reel Kab Daalni Hai */}
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                  <div className="flex items-center gap-2 text-amber-300">
                    <Clock className="h-4 w-4" />
                    <h3 className="text-sm font-semibold">Reel Kab Daalni Hai (Timing & Routine)</h3>
                  </div>
                  <div className="mt-3 space-y-2">
                    {report.postingSchedule.bestWindowsIst.map((slot, i) => (
                      <div
                        key={i}
                        className="flex items-start justify-between gap-3 rounded-xl bg-black/25 p-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-white">
                            {slot.day} · {slot.timeIst}
                          </div>
                          <div className="mt-0.5 text-zinc-400">{slot.reason}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 text-xs">
                    <div className="font-semibold text-zinc-200">Frequency & Trial Reels</div>
                    <p className="mt-1 text-zinc-400">{report.postingSchedule.recommendedFrequency}</p>
                    <p className="mt-1.5 text-amber-200/90">
                      {report.postingSchedule.trialReelsStrategy}
                    </p>
                  </div>
                  <div className="mt-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      First 30-Min After Posting
                    </div>
                    <ul className="mt-1.5 space-y-1 text-xs text-zinc-300">
                      {report.postingSchedule.first30MinRoutine.map((step, i) => (
                        <li key={i}>• {step}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Reel Kaisi Ho */}
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                  <div className="flex items-center gap-2 text-rose-300">
                    <Video className="h-4 w-4" />
                    <h3 className="text-sm font-semibold">Reel Kaisi Ho (Exact Blueprint)</h3>
                  </div>
                  <div className="mt-3 space-y-2.5 text-xs">
                    <div className="rounded-xl bg-black/25 p-3">
                      <span className="font-semibold text-white">Ideal Length: </span>
                      <span className="text-zinc-300">{report.reelBlueprint.idealLengthSec}</span>
                    </div>
                    <div className="rounded-xl bg-black/25 p-3">
                      <div className="font-semibold text-amber-300">Hook Rule (&lt;2s)</div>
                      <p className="mt-1 text-zinc-300">{report.reelBlueprint.hookRule}</p>
                    </div>
                    <div className="rounded-xl bg-black/25 p-3">
                      <div className="font-semibold text-zinc-200">Pacing & Cuts</div>
                      <p className="mt-1 text-zinc-300">{report.reelBlueprint.pacingRule}</p>
                    </div>
                    <div className="rounded-xl bg-black/25 p-3">
                      <div className="font-semibold text-emerald-300">Loop Ending</div>
                      <p className="mt-1 text-zinc-300">{report.reelBlueprint.loopEndingTip}</p>
                    </div>
                    <div className="rounded-xl bg-black/25 p-3">
                      <div className="font-semibold text-zinc-200">Audio, Subtitles & SEO Caption</div>
                      <p className="mt-1 text-zinc-300">
                        {report.reelBlueprint.audioAndSubtitleRule}
                      </p>
                      <p className="mt-1.5 text-zinc-400">{report.reelBlueprint.captionFormula}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Follower Growth Engine */}
              {report.followerGrowthPlan && (
                <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.04] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-emerald-300">
                      <Users className="h-4 w-4" />
                      <h3 className="text-sm font-semibold">
                        Follower Growth Engine (Views → Followers)
                      </h3>
                    </div>
                    <PillBadge tone="success">
                      {report.followerGrowthPlan.dailyTargetFollows}
                    </PillBadge>
                  </div>

                  <div className="mt-3 rounded-xl bg-black/25 p-3 text-xs">
                    <div className="font-semibold text-white">Recurring Series Loop</div>
                    <p className="mt-1 text-zinc-300">
                      {report.followerGrowthPlan.seriesLoopIdea}
                    </p>
                  </div>

                  <div className="mt-3 grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl bg-black/25 p-3.5 text-xs">
                      <div className="font-semibold text-emerald-300">
                        Follow-Conversion Hooks (Use in Caption / End)
                      </div>
                      <ul className="mt-2 space-y-1.5 text-zinc-300">
                        {report.followerGrowthPlan.followConversionHooks.map((h, i) => (
                          <li key={i} className="flex items-start justify-between gap-2">
                            <span>• {h}</span>
                            <button
                              type="button"
                              onClick={() => copyText(h)}
                              className="shrink-0 text-[11px] text-zinc-400 hover:text-white"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="rounded-xl bg-black/25 p-3.5 text-xs">
                      <div className="font-semibold text-amber-300">
                        Profile Funnel Checklist (Bio + Pinned Reels)
                      </div>
                      <ul className="mt-2 space-y-1.5 text-zinc-300">
                        {report.followerGrowthPlan.profileFunnelChecklist.map((item, i) => (
                          <li key={i}>• {item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Reel Kaise Blow Up Kregi */}
              <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                <div className="flex items-center gap-2 text-emerald-300">
                  <Rocket className="h-4 w-4" />
                  <h3 className="text-sm font-semibold">
                    Reel Kaise Blow Up Kregi (1,500 → 10K+ Checklist)
                  </h3>
                </div>
                <div className="mt-3 grid gap-3 md:grid-cols-3">
                  {report.blowUpPlaybook.map((item, i) => (
                    <div key={i} className="rounded-xl border border-white/[0.06] bg-black/25 p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white">{item.phase}</span>
                        <PillBadge tone="success">{item.targetMetric}</PillBadge>
                      </div>
                      <p className="mt-2 leading-relaxed text-zinc-300">{item.action}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Comments & Shares Triggers */}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                  <div className="flex items-center gap-2 text-emerald-300">
                    <MessageCircle className="h-4 w-4" />
                    <h3 className="text-sm font-semibold">Most Comments Kaise Milege</h3>
                  </div>
                  <div className="mt-3 space-y-2.5 text-xs">
                    {report.commentTriggers.map((c, i) => (
                      <div key={i} className="rounded-xl bg-black/25 p-3">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-emerald-300">{c.type}</span>
                          <button
                            type="button"
                            onClick={() => copyText(c.promptText)}
                            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
                          >
                            <Copy className="h-3 w-3" /> Copy
                          </button>
                        </div>
                        <p className="mt-1 text-zinc-100">{c.promptText}</p>
                        <p className="mt-1.5 text-[11px] text-zinc-400">
                          Pinned Comment: {c.pinnedCommentIdea}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                  <div className="flex items-center gap-2 text-rose-300">
                    <Share2 className="h-4 w-4" />
                    <h3 className="text-sm font-semibold">Shares Kaise Milege (DM Triggers)</h3>
                  </div>
                  <div className="mt-3 space-y-2.5 text-xs">
                    {report.shareTriggers.map((s, i) => (
                      <div key={i} className="rounded-xl bg-black/25 p-3">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-rose-300">{s.angle}</span>
                          <button
                            type="button"
                            onClick={() => copyText(s.onScreenText)}
                            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
                          >
                            <Copy className="h-3 w-3" /> Copy
                          </button>
                        </div>
                        <p className="mt-1 text-zinc-100">{s.onScreenText}</p>
                        <p className="mt-1.5 text-[11px] text-zinc-400">
                          Why DM-shared: {s.whyPeopleDmShare}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: HUMANISTIC COMMENT MANAGER */}
      {activeTab === "comments" && (
        <div className="space-y-6">
          {/* Tone & Bulk Actions Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-zinc-300">Reply Vibe:</span>
              {TONE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleToneChange(opt.value)}
                  title={opt.desc}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    tone === opt.value
                      ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                      : "bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={loadComments}
                disabled={commentsLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.08] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${commentsLoading ? "animate-spin" : ""}`} />
                Refresh Comments
              </button>
              <button
                type="button"
                onClick={handleGenerateReplies}
                disabled={generatingReplies}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200 ring-1 ring-amber-500/30 hover:bg-amber-500/30 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {generatingReplies ? "Drafting..." : "Draft Humanistic Replies"}
              </button>
              <button
                type="button"
                onClick={handleAutoReplyAll}
                disabled={autoReplying}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {autoReplying ? "Auto-Replying..." : "Auto-Reply Unanswered"}
              </button>
            </div>
          </div>

          {commentWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-xs text-amber-200">
              {commentWarnings[0]}
            </div>
          )}

          {/* Live Comments List */}
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
            <h3 className="text-sm font-semibold text-white">
              Recent Reel Comments ({comments.length})
            </h3>
            {comments.length === 0 ? (
              <p className="mt-2 text-xs text-zinc-400">
                Abhi recent reels par koi live comments nahi mile (ya Instagram comment permission sync nahi hui). Neeche Simulator me humanistic AI reply test kar sakte ho!
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {comments.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-white/[0.07] bg-black/25 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white">@{c.username}</span>
                        {c.alreadyRepliedByOwner ? (
                          <PillBadge tone="success">Replied</PillBadge>
                        ) : (
                          <PillBadge tone="warning">Needs Reply</PillBadge>
                        )}
                      </div>
                      <span className="text-[11px] text-zinc-500">
                        {new Date(c.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-zinc-200">{c.text}</p>
                    {c.mediaCaption && (
                      <p className="mt-1 truncate text-[11px] text-zinc-500">
                        Reel: {c.mediaCaption}
                      </p>
                    )}

                    {!c.alreadyRepliedByOwner && (
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          value={draftReplies[c.id] || ""}
                          onChange={(e) =>
                            setDraftReplies((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                          placeholder="Humanistic Hinglish reply..."
                          className="flex-1 rounded-lg border border-white/[0.1] bg-zinc-950 px-3 py-1.5 text-xs text-white placeholder:text-zinc-600 focus:border-emerald-500/50 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSendReply(c)}
                          disabled={sendingCommentId === c.id || !(draftReplies[c.id] || "").trim()}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                        >
                          <Send className="h-3 w-3" />
                          {sendingCommentId === c.id ? "Sending..." : "Send Reply"}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Humanistic Reply Simulator */}
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
            <div className="flex items-center gap-2 text-emerald-300">
              <Bot className="h-4 w-4" />
              <h3 className="text-sm font-semibold">
                Humanistic Reply Simulator (Test Before Live)
              </h3>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Koi bhi sample comment daalo aur dekho AI kaise bilkul human creator jaisa Hinglish reply deta hai.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <input
                type="text"
                value={simUsername}
                onChange={(e) => setSimUsername(e.target.value)}
                placeholder="Commenter username"
                className="rounded-lg border border-white/[0.1] bg-zinc-950 px-3 py-2 text-xs text-white focus:border-emerald-500/50 focus:outline-none"
              />
              <input
                type="text"
                value={simComment}
                onChange={(e) => setSimComment(e.target.value)}
                placeholder="Sample comment..."
                className="sm:col-span-2 rounded-lg border border-white/[0.1] bg-zinc-950 px-3 py-2 text-xs text-white focus:border-emerald-500/50 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSimulateReply}
                disabled={simLoading}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/30 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {simLoading ? "Thinking..." : "Test Reply"}
              </button>
            </div>
            {simReply && (
              <div className="mt-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-xs text-emerald-100">
                <span className="font-semibold text-emerald-300">AI Creator Reply: </span>
                {simReply}
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
