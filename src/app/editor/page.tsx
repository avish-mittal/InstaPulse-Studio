"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AppShell from "@/components/AppShell";
import { PillBadge, StatusAlert, ToggleSwitch } from "@/components/ui";
import {
  CalendarPlus,
  Clapperboard,
  Film,
  Layers,
  RefreshCw,
  Save,
  Sliders,
  Sparkles,
  Upload,
} from "lucide-react";

interface SceneItem {
  id: string;
  durationSec: number;
  sceneStyle?: "cinematic" | "cream_break" | "dramatic_slam";
  narration: string;
  onScreenText: string;
  visualPrompt: string;
  clipPath?: string;
  transition?: "fade" | "slideleft" | "slideright" | "wipeup" | "zoomin" | "none";
}

interface EditorConfig {
  visualStyle?:
    | "paper_cartoon_2d"
    | "cartoon_3d"
    | "cartoon_2d"
    | "anime"
    | "cinematic_realistic";
  colorFilter: "none" | "cinematic" | "vibrant" | "warm" | "cool";
  vignette: boolean;
  kenBurns: boolean;
  voiceoverVolume: number;
  musicVolume: number;
  defaultTransition: "fade" | "slideleft" | "slideright" | "wipeup" | "none";
  transitionDurationSec: number;
  subtitles: {
    preset: "viral_bold" | "clean_minimal" | "neon_pop" | "boxed_dark";
    fontSize: number;
    primaryColor: string;
    highlightColor: string;
    position: "bottom" | "center" | "top";
    wordsPerLine: number;
    enabled: boolean;
  };
}

interface ReelProject {
  id: string;
  title: string;
  caption: string;
  hashtags: string[];
  scenes: SceneItem[];
  source_clips: string[];
  editor_config: EditorConfig;
  voiceover_path: string | null;
  cover_path: string | null;
  rendered_video_path: string | null;
  render_status: string;
  render_error: string | null;
}

export default function VideoEditorPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<ReelProject[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [project, setProject] = useState<ReelProject | null>(null);
  const [showSafeZones, setShowSafeZones] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<"style" | "audio">("style");
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scheduleAt, setScheduleAt] = useState(() => {
    const dt = new Date(Date.now() + 3600 * 1000);
    return dt.toISOString().slice(0, 16);
  });
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadProjects = async (preferredId?: string) => {
    const res = await fetch("/api/projects", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      const list: ReelProject[] = json.projects || [];
      setProjects(list);
      const targetId = preferredId || selectedId || list[0]?.id || "";
      if (targetId) {
        setSelectedId(targetId);
        setProject(list.find((p) => p.id === targetId) || list[0] || null);
      }
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    void loadProjects(params.get("project") || undefined);
    void (async () => {
      try {
        const res = await fetch("/api/calendar", { cache: "no-store" });
        if (res.ok) {
          const j = await res.json();
          if (j.nextBestSlot?.scheduledAt) {
            const d = new Date(j.nextBestSlot.scheduledAt);
            const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
              .toISOString()
              .slice(0, 16);
            setScheduleAt(localIso);
          }
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  const saveProjectEdits = async (p: ReelProject) => {
    setSaving(true);
    try {
      await fetch(`/api/projects/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenes: p.scenes,
          source_clips: p.source_clips,
          editor_config: p.editor_config,
        }),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUploadClip = async (
    e: React.ChangeEvent<HTMLInputElement>,
    sceneIndex?: number
  ) => {
    if (!project) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", "clip");
    const res = await fetch("/api/upload", { method: "POST", body: fd });
    const json = await res.json();
    if (!res.ok) {
      setStatusMsg({ type: "err", text: json.error || "Upload failed" });
      return;
    }

    const updatedClips = [...(project.source_clips || []), json.relativePath];
    const updatedScenes = [...project.scenes];
    if (typeof sceneIndex === "number" && updatedScenes[sceneIndex]) {
      updatedScenes[sceneIndex] = {
        ...updatedScenes[sceneIndex],
        clipPath: json.relativePath,
      };
    }

    const nextProj = {
      ...project,
      source_clips: updatedClips,
      scenes: updatedScenes,
    };
    setProject(nextProj);
    await saveProjectEdits(nextProj);
    setStatusMsg({ type: "ok", text: `Attached ${file.name} to timeline.` });
  };

  const handleRenderVideo = async () => {
    if (!project) return;
    setRendering(true);
    setStatusMsg(null);
    try {
      await saveProjectEdits(project);
      const res = await fetch(`/api/projects/${project.id}/render`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "FFmpeg render failed" });
      } else {
        setStatusMsg({
          type: "ok",
          text: `Rendered 1080×1920 Reel (${json.durationSec}s) with subtitles & mix.`,
        });
        await loadProjects(project.id);
      }
    } finally {
      setRendering(false);
    }
  };

  const handleSendToCalendar = async () => {
    if (!project || !project.rendered_video_path) return;
    const res = await fetch("/api/calendar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        scheduledAt: new Date(scheduleAt).toISOString(),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setStatusMsg({ type: "err", text: json.error || "Failed to schedule Reel" });
    } else {
      router.push("/calendar");
    }
  };

  return (
    <AppShell
      title="Video Editor"
      subtitle="Timeline assembly, color grade, ASS captions & 1080×1920 FFmpeg render"
      actions={
        project && (
          <>
            <button
              onClick={() => saveProjectEdits(project)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#17171C] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5 text-zinc-400" />
              {saving ? "Saving..." : "Save Timeline"}
            </button>
            <button
              onClick={handleRenderVideo}
              disabled={rendering}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
            >
              {rendering ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Clapperboard className="h-3.5 w-3.5" />
              )}
              {rendering ? "Rendering..." : "Render 1080×1920"}
            </button>
          </>
        )
      }
    >
      {statusMsg && (
        <StatusAlert
          type={statusMsg.type}
          message={statusMsg.text}
          onDismiss={() => setStatusMsg(null)}
        />
      )}

      {/* Project Toolbar */}
      <div className="studio-card mb-6 flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <Film className="h-4 w-4 text-rose-400" />
          <select
            value={selectedId}
            onChange={(e) => {
              setSelectedId(e.target.value);
              setProject(projects.find((p) => p.id === e.target.value) || null);
            }}
            className="studio-input min-w-[240px] px-3 py-2 text-xs"
          >
            {projects.length === 0 && <option value="">Create a Reel in Studio first</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/[0.1] bg-[#17171C] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800">
          <Upload className="h-3.5 w-3.5 text-rose-400" />
          Upload B-Roll Clip
          <input
            type="file"
            accept="video/*,image/*"
            onChange={(e) => handleUploadClip(e)}
            className="hidden"
          />
        </label>
      </div>

      {project && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left 7 cols: Settings + Timeline */}
          <div className="space-y-6 lg:col-span-7">
            {/* Compact Effects & Audio Tabs */}
            <div className="studio-card p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Sliders className="h-4 w-4 text-zinc-400" />
                  Render Settings
                </h2>
                <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0C0C0F] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setInspectorTab("style")}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      inspectorTab === "style"
                        ? "bg-white/[0.1] text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Visuals & Captions
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorTab("audio")}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      inspectorTab === "audio"
                        ? "bg-white/[0.1] text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Audio Mix
                  </button>
                </div>
              </div>

              {inspectorTab === "style" ? (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[11px] text-zinc-400">Visual Style</label>
                      <select
                        value={project.editor_config.visualStyle || "paper_cartoon_2d"}
                        onChange={(e) =>
                          setProject({
                            ...project,
                            editor_config: {
                              ...project.editor_config,
                              visualStyle: e.target.value as EditorConfig["visualStyle"],
                            },
                          })
                        }
                        className="studio-input w-full px-2.5 py-2 text-xs"
                      >
                        <option value="paper_cartoon_2d">2D Paper-Cutout Story</option>
                        <option value="cartoon_3d">3D Pixar Cartoon</option>
                        <option value="cartoon_2d">2D Cartoon / Comic</option>
                        <option value="anime">Anime Illustration</option>
                        <option value="cinematic_realistic">Realistic B-Roll</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-zinc-400">Color Grade</label>
                      <select
                        value={project.editor_config.colorFilter}
                        onChange={(e) =>
                          setProject({
                            ...project,
                            editor_config: {
                              ...project.editor_config,
                              colorFilter: e.target.value as EditorConfig["colorFilter"],
                            },
                          })
                        }
                        className="studio-input w-full px-2.5 py-2 text-xs"
                      >
                        <option value="vibrant">Vibrant Pop</option>
                        <option value="cinematic">Cinematic Contrast</option>
                        <option value="warm">Warm Creator</option>
                        <option value="cool">Cool Tech</option>
                        <option value="none">Original</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-zinc-400">
                        Subtitle Preset
                      </label>
                      <select
                        value={project.editor_config.subtitles.preset}
                        onChange={(e) =>
                          setProject({
                            ...project,
                            editor_config: {
                              ...project.editor_config,
                              subtitles: {
                                ...project.editor_config.subtitles,
                                preset: e.target.value as EditorConfig["subtitles"]["preset"],
                              },
                            },
                          })
                        }
                        className="studio-input w-full px-2.5 py-2 text-xs"
                      >
                        <option value="viral_bold">Bold Karaoke Highlight</option>
                        <option value="neon_pop">Rose Pop</option>
                        <option value="boxed_dark">Boxed Dark</option>
                        <option value="clean_minimal">Minimal Clean</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-zinc-400">Position</label>
                      <select
                        value={project.editor_config.subtitles.position}
                        onChange={(e) =>
                          setProject({
                            ...project,
                            editor_config: {
                              ...project.editor_config,
                              subtitles: {
                                ...project.editor_config.subtitles,
                                position: e.target.value as "bottom" | "center" | "top",
                              },
                            },
                          })
                        }
                        className="studio-input w-full px-2.5 py-2 text-xs"
                      >
                        <option value="bottom">Safe Bottom</option>
                        <option value="center">Center Focus</option>
                        <option value="top">Upper Safe</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0C0C0F] px-3 py-2 text-xs text-zinc-300">
                      <span>Word Subtitles</span>
                      <ToggleSwitch
                        checked={project.editor_config.subtitles.enabled}
                        onChange={(checked) =>
                          setProject({
                            ...project,
                            editor_config: {
                              ...project.editor_config,
                              subtitles: { ...project.editor_config.subtitles, enabled: checked },
                            },
                          })
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0C0C0F] px-3 py-2 text-xs text-zinc-300">
                      <span>Motion Zoom</span>
                      <ToggleSwitch
                        checked={project.editor_config.kenBurns}
                        onChange={(checked) =>
                          setProject({
                            ...project,
                            editor_config: { ...project.editor_config, kenBurns: checked },
                          })
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0C0C0F] px-3 py-2 text-xs text-zinc-300">
                      <span>Vignette</span>
                      <ToggleSwitch
                        checked={project.editor_config.vignette}
                        onChange={(checked) =>
                          setProject({
                            ...project,
                            editor_config: { ...project.editor_config, vignette: checked },
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-lg border border-white/[0.06] bg-[#0C0C0F] p-3">
                    <div className="flex justify-between text-xs text-zinc-400">
                      <span>Voiceover Level</span>
                      <span className="tabular-nums font-medium text-white">
                        {Math.round(project.editor_config.voiceoverVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1.5}
                      step={0.05}
                      value={project.editor_config.voiceoverVolume}
                      onChange={(e) =>
                        setProject({
                          ...project,
                          editor_config: {
                            ...project.editor_config,
                            voiceoverVolume: Number(e.target.value),
                          },
                        })
                      }
                      className="mt-2 w-full accent-rose-500"
                    />
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#0C0C0F] p-3">
                    <div className="flex justify-between text-xs text-zinc-400">
                      <span>Music Bed Level</span>
                      <span className="tabular-nums font-medium text-white">
                        {Math.round(project.editor_config.musicVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.6}
                      step={0.02}
                      value={project.editor_config.musicVolume}
                      onChange={(e) =>
                        setProject({
                          ...project,
                          editor_config: {
                            ...project.editor_config,
                            musicVolume: Number(e.target.value),
                          },
                        })
                      }
                      className="mt-2 w-full accent-rose-500"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Scene Timeline */}
            <div className="studio-card p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Layers className="h-4 w-4 text-zinc-400" />
                  Scene Timeline
                </h2>
                <span className="tabular-nums text-xs text-zinc-500">
                  {project.scenes.length} cuts
                </span>
              </div>

              <div className="space-y-2.5">
                {project.scenes.map((sc, idx) => (
                  <div
                    key={sc.id || idx}
                    className="studio-card-elevated flex flex-wrap items-center justify-between gap-3 p-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-mono font-semibold text-rose-400">
                          #{String(idx + 1).padStart(2, "0")}
                        </span>
                        <span className="tabular-nums text-zinc-500">{sc.durationSec}s</span>
                        {sc.sceneStyle && (
                          <PillBadge tone={sc.sceneStyle === "cream_break" ? "warning" : "neutral"}>
                            {sc.sceneStyle === "cream_break"
                              ? "Cream Card"
                              : sc.sceneStyle === "dramatic_slam"
                              ? "Impact"
                              : "B-Roll"}
                          </PillBadge>
                        )}
                        {sc.clipPath && <PillBadge tone="success">Custom Clip</PillBadge>}
                      </div>
                      <div className="mt-1 truncate text-xs font-medium text-white">
                        {sc.onScreenText}
                      </div>
                      <div className="truncate text-[11px] text-zinc-400">{sc.narration}</div>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={sc.transition || "fade"}
                        onChange={(e) => {
                          const next = [...project.scenes];
                          next[idx] = {
                            ...sc,
                            transition: e.target.value as SceneItem["transition"],
                          };
                          setProject({ ...project, scenes: next });
                        }}
                        className="studio-input px-2.5 py-1.5 text-[11px]"
                      >
                        <option value="fade">Fade</option>
                        <option value="slideleft">Slide Left</option>
                        <option value="slideright">Slide Right</option>
                        <option value="wipeup">Wipe Up</option>
                        <option value="zoomin">Zoom In</option>
                      </select>

                      <label className="cursor-pointer rounded-lg border border-white/[0.08] bg-[#0C0C0F] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/[0.06]">
                        Replace Clip
                        <input
                          type="file"
                          accept="video/*,image/*"
                          onChange={(e) => handleUploadClip(e, idx)}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right 5 cols: 9:16 Stage Preview */}
          <div className="lg:col-span-5">
            <div className="studio-card sticky top-24 p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-white">9:16 Monitor</span>
                <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                  <span>IG Safe Zones</span>
                  <ToggleSwitch checked={showSafeZones} onChange={setShowSafeZones} />
                </div>
              </div>

              <div className="studio-stage-bg flex justify-center rounded-xl border border-white/[0.06] py-5">
                <div className="relative aspect-[9/16] w-[260px] overflow-hidden rounded-[26px] border-4 border-zinc-800 bg-black shadow-2xl">
                  {project.rendered_video_path ? (
                    <video
                      key={project.rendered_video_path}
                      src={`/api/media/${project.rendered_video_path}`}
                      controls
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center p-6 text-center text-xs text-zinc-500">
                      <Sparkles className="mb-2 h-5 w-5 text-rose-400" />
                      Click &ldquo;Render 1080×1920&rdquo; to preview your edited Reel.
                    </div>
                  )}

                  {showSafeZones && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3">
                      <div className="h-10 rounded border border-dashed border-amber-400/35 bg-amber-400/5" />
                      <div className="h-20 rounded border border-dashed border-rose-400/35 bg-rose-400/5" />
                    </div>
                  )}
                </div>
              </div>

              {project.render_error && (
                <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-300">
                  Last render error: {project.render_error}
                </div>
              )}

              {project.rendered_video_path && (
                <div className="mt-4 space-y-2.5 border-t border-white/[0.06] pt-4">
                  <div className="flex items-center justify-between">
                    <label className="block text-[11px] font-medium text-zinc-400">
                      Schedule for Human Review (Best Time)
                    </label>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch("/api/calendar", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            projectId: project.id,
                            scheduledAt: "auto_best",
                          }),
                        });
                        if (res.ok) router.push("/calendar");
                      }}
                      className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300"
                    >
                      Auto-Pick Best Today →
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="datetime-local"
                      value={scheduleAt}
                      onChange={(e) => setScheduleAt(e.target.value)}
                      className="studio-input flex-1 px-2.5 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleSendToCalendar}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                    >
                      <CalendarPlus className="h-3.5 w-3.5" />
                      Queue
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
