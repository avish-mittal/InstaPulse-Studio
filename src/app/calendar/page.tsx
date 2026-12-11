"use client";

import React, { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { PillBadge, StatusAlert } from "@/components/ui";
import {
  CalendarCheck2,
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";

interface CalendarItem {
  id: string;
  title: string;
  caption: string;
  hashtags: string[];
  video_path: string;
  cover_path: string | null;
  public_video_url: string | null;
  scheduled_at: string;
  quality_score?: number;
  quality_report?: {
    overallScore: number;
    passed: boolean;
    regeneratedSections: string[];
    dimensions: Record<string, { score: number; passed: boolean; issues: string[] }>;
  } | null;
  approval_status: "pending_approval" | "approved" | "rejected";
  publish_status: "scheduled" | "uploading" | "processing" | "published" | "failed";
  ig_published_media_id: string | null;
  publish_error: string | null;
}

interface BestTimeSlot {
  dayLabel: string;
  hourLabel: string;
  score: number;
  reason: string;
}

interface NextBestSlot {
  scheduledAt: string;
  score: number;
  reason: string;
  isToday: boolean;
  istDisplay: string;
}

export default function CalendarPage() {
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [bestSlots, setBestSlots] = useState<BestTimeSlot[]>([]);
  const [nextBestSlot, setNextBestSlot] = useState<NextBestSlot | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const [filter, setFilter] = useState<"all" | "pending_approval" | "approved" | "published">(
    "all"
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadCalendar = async () => {
    const res = await fetch("/api/calendar", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setItems(json.items || []);
      setBestSlots(json.bestPostingTimes?.slots || []);
      setNextBestSlot(json.nextBestSlot || null);
    }
  };

  const handleSmartReschedule = async () => {
    setRescheduling(true);
    setBanner(null);
    try {
      const res = await fetch("/api/calendar", { method: "PATCH" });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: json.error || "Smart reschedule failed" });
      } else {
        setBanner({
          type: "ok",
          text:
            json.rescheduledCount > 0
              ? `Smart-scheduled ${json.rescheduledCount} queued Reel(s) to best upload times starting today!`
              : "No pending/scheduled Reels in queue to reschedule.",
        });
        await loadCalendar();
      }
    } finally {
      setRescheduling(false);
    }
  };

  useEffect(() => {
    void loadCalendar();
  }, []);

  const handleApproval = async (id: string, action: "approve" | "reject") => {
    setBusyId(id);
    setBanner(null);
    try {
      const res = await fetch(`/api/calendar/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        setBanner({
          type: "ok",
          text:
            action === "approve"
              ? "Reel approved for publishing."
              : "Reel rejected and blocked from publishing.",
        });
        await loadCalendar();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handlePublishNow = async (id: string) => {
    setBusyId(id);
    setBanner(null);
    try {
      const res = await fetch(`/api/calendar/${id}/publish`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: json.error || "Publishing failed" });
      } else {
        setBanner({
          type: "ok",
          text: `Published to Instagram! Media ID: ${json.mediaId}`,
        });
      }
      await loadCalendar();
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateUrl = async (id: string, publicVideoUrl: string) => {
    await fetch(`/api/calendar/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ publicVideoUrl }),
    });
    await loadCalendar();
  };

  const filteredItems = items.filter((item) => {
    if (filter === "all") return true;
    if (filter === "published") return item.publish_status === "published";
    return item.approval_status === filter;
  });

  return (
    <AppShell
      title="Queue & Publish"
      subtitle="Preview rendered Reels, verify Quality Gate scores & approve before Instagram upload"
      actions={
        <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#111115] p-0.5 text-xs">
          {(
            [
              { id: "all", label: `All (${items.length})` },
              {
                id: "pending_approval",
                label: `Pending (${items.filter((i) => i.approval_status === "pending_approval").length})`,
              },
              {
                id: "approved",
                label: `Approved (${items.filter((i) => i.approval_status === "approved").length})`,
              },
              {
                id: "published",
                label: `Published (${items.filter((i) => i.publish_status === "published").length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`tabular-nums rounded-md px-3 py-1.5 font-medium transition ${
                filter === tab.id
                  ? "bg-white/[0.1] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      }
    >
      {banner && (
        <StatusAlert
          type={banner.type}
          message={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      {/* Subtle Policy & Best Slot Strip */}
      <div className="studio-card mb-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
        <div className="flex items-center gap-2 text-zinc-300">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          <span>Human approval is required before any Reel uploads to Meta Graph API.</span>
        </div>
        {(nextBestSlot || bestSlots.length > 0) && (
          <div className="flex flex-wrap items-center gap-3 text-zinc-400">
            <div className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-zinc-500" />
              <span>Next best upload:</span>
              <span className="font-medium text-white">
                {nextBestSlot
                  ? nextBestSlot.istDisplay
                  : `${bestSlots[0].dayLabel} ${bestSlots[0].hourLabel}`}
              </span>
              <span className="tabular-nums rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                {nextBestSlot ? nextBestSlot.score : bestSlots[0].score}/100
              </span>
            </div>
            <button
              type="button"
              onClick={handleSmartReschedule}
              disabled={rescheduling}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${rescheduling ? "animate-spin" : ""}`} />
              {rescheduling ? "Scheduling..." : "Smart Schedule From Today"}
            </button>
          </div>
        )}
      </div>

      {filteredItems.length === 0 ? (
        <div className="studio-card p-12 text-center">
          <CalendarCheck2 className="mx-auto mb-3 h-7 w-7 text-zinc-600" />
          <p className="text-sm font-medium text-zinc-300">No Reels in this queue</p>
          <p className="mt-1 text-xs text-zinc-500">
            Render a Reel in Video Editor or run AI Auto-Pilot from Overview.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredItems.map((item) => (
            <div
              key={item.id}
              className="studio-card flex flex-col gap-6 p-5 md:flex-row"
            >
              {/* Video Preview Frame */}
              <div className="studio-stage-bg flex shrink-0 items-center justify-center rounded-xl border border-white/[0.06] p-3 md:w-[210px]">
                <div className="aspect-[9/16] w-full max-w-[180px] overflow-hidden rounded-xl border border-zinc-800 bg-black shadow-lg">
                  {item.video_path && (
                    <video
                      src={`/api/media/${item.video_path}`}
                      poster={item.cover_path ? `/api/media/${item.cover_path}` : undefined}
                      controls
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
              </div>

              {/* Details & Controls */}
              <div className="flex min-w-0 flex-1 flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-white">{item.title}</h3>
                      <div className="mt-0.5 text-xs text-zinc-500">
                        Scheduled · {new Date(item.scheduled_at).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <PillBadge
                        tone={
                          item.approval_status === "approved"
                            ? "success"
                            : item.approval_status === "rejected"
                            ? "danger"
                            : "warning"
                        }
                      >
                        {item.approval_status === "pending_approval"
                          ? "Pending Approval"
                          : item.approval_status === "approved"
                          ? "Approved"
                          : "Rejected"}
                      </PillBadge>
                      <PillBadge
                        tone={item.publish_status === "published" ? "success" : "neutral"}
                      >
                        {item.publish_status}
                      </PillBadge>
                    </div>
                  </div>

                  <p className="max-h-28 overflow-y-auto whitespace-pre-line rounded-xl border border-white/[0.06] bg-[#0C0C0F] p-3.5 text-xs leading-relaxed text-zinc-300">
                    {item.caption}
                  </p>

                  {item.hashtags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {item.hashtags.map((h) => (
                        <span
                          key={h}
                          className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] text-zinc-400"
                        >
                          #{h.replace(/^#/, "")}
                        </span>
                      ))}
                    </div>
                  )}

                  {item.quality_report && (
                    <div className="rounded-xl border border-white/[0.06] bg-[#0C0C0F] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-white">
                          Quality Gate{" "}
                          <span className="tabular-nums font-mono text-emerald-400">
                            {item.quality_report.overallScore}/100
                          </span>
                        </span>
                        {item.quality_report.regeneratedSections?.length > 0 && (
                          <span className="text-[11px] text-zinc-400">
                            Auto-refined: {item.quality_report.regeneratedSections.join(", ")}
                          </span>
                        )}
                      </div>
                      <div className="mt-2.5 grid grid-cols-3 gap-2 sm:grid-cols-6">
                        {Object.entries(item.quality_report.dimensions || {}).map(([k, dim]) => (
                          <div
                            key={k}
                            className="rounded-lg border border-white/[0.06] bg-[#111115] px-2 py-1.5 text-center"
                          >
                            <div
                              className={`tabular-nums font-mono text-xs font-semibold ${
                                dim.passed ? "text-emerald-400" : "text-amber-400"
                              }`}
                            >
                              {dim.score}
                            </div>
                            <div className="mt-0.5 text-[10px] uppercase tracking-wider text-zinc-500">
                              {k}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {item.publish_error && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                      Publish Error: {item.publish_error}
                    </div>
                  )}

                  {item.ig_published_media_id && (
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                      <ExternalLink className="h-3.5 w-3.5" />
                      Instagram Media ID: {item.ig_published_media_id}
                    </div>
                  )}
                </div>

                {/* Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
                  <input
                    type="url"
                    placeholder="Optional public HTTPS video URL override"
                    defaultValue={item.public_video_url || ""}
                    onBlur={(e) => {
                      if (e.target.value !== (item.public_video_url || "")) {
                        void handleUpdateUrl(item.id, e.target.value);
                      }
                    }}
                    className="studio-input min-w-[220px] flex-1 px-3 py-2 text-xs"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    {item.approval_status !== "approved" && (
                      <button
                        onClick={() => handleApproval(item.id, "approve")}
                        disabled={busyId === item.id}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </button>
                    )}
                    {item.approval_status !== "rejected" &&
                      item.publish_status !== "published" && (
                        <button
                          onClick={() => handleApproval(item.id, "reject")}
                          disabled={busyId === item.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#17171C] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-rose-500/40 hover:text-rose-300"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      )}

                    <button
                      onClick={() => handlePublishNow(item.id)}
                      disabled={
                        busyId === item.id ||
                        item.approval_status !== "approved" ||
                        item.publish_status === "published"
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-40"
                    >
                      {busyId === item.id ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      Publish
                    </button>

                    <button
                      onClick={async () => {
                        await fetch(`/api/calendar/${item.id}`, { method: "DELETE" });
                        await loadCalendar();
                      }}
                      className="rounded-lg p-2 text-zinc-500 transition hover:bg-white/[0.06] hover:text-rose-400"
                      title="Delete queued item"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </AppShell>
  );
}
