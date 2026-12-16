"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import AppShell from "@/components/AppShell";
import { PillBadge, StatusAlert } from "@/components/ui";
import {
  Clapperboard,
  Image as ImageIcon,
  Layers,
  Mic,
  Music,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Wand2,
} from "lucide-react";

interface SceneItem {
  id: string;
  durationSec: number;
  sceneStyle?: "cinematic" | "cream_break" | "dramatic_slam";
  narration: string;
  onScreenText: string;
  visualPrompt: string;
  stockKeywords?: string;
  clipPath?: string;
  transition?: string;
}

interface ReelProject {
  id: string;
  title: string;
  topic: string | null;
  hook: string;
  script: string;
  scenes: SceneItem[];
  caption: string;
  hashtags: string[];
  seo_keywords: string[];
  audio_recommendation: {
    mood?: string;
    genre?: string;
    bpmRange?: string;
    styleNotes?: string;
    voiceoverStyle?: string;
  };
  selected_audio_id: string | null;
  voiceover_path: string | null;
  voiceover_engine: string | null;
  voiceover_duration_sec: number;
  cover_path: string | null;
  cover_config: {
    template: "paper_cutout" | "gradient_bold" | "editorial_glass" | "neon_pulse" | "split_frame";
    headline: string;
    subheadline: string;
    badgeText: string;
    accentColor: string;
    backgroundColor: string;
  };
  rendered_video_path: string | null;
  series_id?: string | null;
  part_number?: number | null;
  character_ids_json?: string | null;
}

interface CharacterPersonaItem {
  id: string;
  name: string;
  role_description: string;
  visual_appearance: {
    skinTone: string;
    shirtColor: string;
    pantsColor: string;
    shirtPattern: string;
    headwear: string;
    defaultProp?: string;
    visualPromptPrefix?: string;
  };
  voice_engine: string;
  voice_id: string;
}

interface ContentSeriesItem {
  id: string;
  title: string;
  premise: string;
  visual_style: string;
  default_character_ids: string[];
  narrator_voice_engine: string;
  narrator_voice_id: string;
  tag_prefix: string;
  total_parts_planned: number;
  parts_count?: number;
  next_part_number?: number;
}

interface AudioTrack {
  id: string;
  title: string;
  artist: string | null;
  mood: string | null;
  bpm: number | null;
  source_type: string;
  file_path: string | null;
  instagram_audio_ref: string | null;
}

export default function StudioPage() {
  const [projects, setProjects] = useState<ReelProject[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [project, setProject] = useState<ReelProject | null>(null);
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);
  const [seriesList, setSeriesList] = useState<ContentSeriesItem[]>([]);
  const [characters, setCharacters] = useState<CharacterPersonaItem[]>([]);
  const [selectedSeriesId, setSelectedSeriesId] = useState<string>("");
  const [partNumberInput, setPartNumberInput] = useState<number>(1);
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
  const [showNewSeries, setShowNewSeries] = useState(false);
  const [newSeriesTitle, setNewSeriesTitle] = useState("");
  const [newSeriesPremise, setNewSeriesPremise] = useState("");
  const [newSeriesVoice, setNewSeriesVoice] = useState("hi-IN-MadhurNeural");
  const [showNewChar, setShowNewChar] = useState(false);
  const [newCharName, setNewCharName] = useState("");
  const [newCharRole, setNewCharRole] = useState("");
  const [newCharShirt, setNewCharShirt] = useState("#5D7B4A");
  const [newCharPants, setNewCharPants] = useState("#D8CFC0");
  const [newCharHeadwear, setNewCharHeadwear] = useState("short_black");
  const [newCharVoice, setNewCharVoice] = useState("hi-IN-MadhurNeural");

  // Generator Form
  const [topicInput, setTopicInput] = useState("");
  const [angleInput, setAngleInput] = useState("");
  const [durationSec, setDurationSec] = useState(16);
  const [visualStyle, setVisualStyle] = useState<
    "paper_cartoon_2d" | "cartoon_3d" | "cartoon_2d" | "anime" | "cinematic_realistic"
  >("paper_cartoon_2d");
  const [genBusy, setGenBusy] = useState(false);

  // Tabs
  const [leftTab, setLeftTab] = useState<"script" | "seo">("script");
  const [rightTab, setRightTab] = useState<"audio" | "cover">("audio");

  // Studio Actions
  const [saveBusy, setSaveBusy] = useState(false);
  const [voBusy, setVoBusy] = useState(false);
  const [voEngine, setVoEngine] = useState<
    "auto" | "edge_tts" | "gemini" | "elevenlabs" | "openai" | "local_sapi"
  >("auto");
  const [coverBusy, setCoverBusy] = useState(false);
  const [seoBusy, setSeoBusy] = useState(false);

  // Audio Log Form
  const [newAudioTitle, setNewAudioTitle] = useState("");
  const [newAudioMood] = useState("Upbeat Electronic");
  const [newAudioRef, setNewAudioRef] = useState("");
  const [showRefForm, setShowRefForm] = useState(false);

  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadData = async (preferredId?: string) => {
    const [pRes, aRes, sRes, serRes, charRes] = await Promise.all([
      fetch("/api/projects", { cache: "no-store" }),
      fetch("/api/audio", { cache: "no-store" }),
      fetch("/api/settings", { cache: "no-store" }),
      fetch("/api/series", { cache: "no-store" }),
      fetch("/api/characters", { cache: "no-store" }),
    ]);
    if (serRes.ok) {
      const serData = await serRes.json();
      setSeriesList(serData.series || []);
    }
    if (charRes.ok) {
      const charData = await charRes.json();
      setCharacters(charData.characters || []);
    }
    if (sRes.ok) {
      const sData = await sRes.json();
      const defStyle = sData.settings?.default_visual_style;
      if (
        defStyle === "paper_cartoon_2d" ||
        defStyle === "cartoon_3d" ||
        defStyle === "cartoon_2d" ||
        defStyle === "anime" ||
        defStyle === "cinematic_realistic"
      ) {
        setVisualStyle(defStyle);
      }
    }
    if (aRes.ok) {
      const aData = await aRes.json();
      setAudioTracks(aData.tracks || []);
    }
    if (pRes.ok) {
      const pData = await pRes.json();
      const list: ReelProject[] = pData.projects || [];
      setProjects(list);
      const targetId = preferredId || selectedId || list[0]?.id || "";
      if (targetId) {
        setSelectedId(targetId);
        const found = list.find((p) => p.id === targetId) || list[0] || null;
        setProject(found);
      }
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedTopic = [params.get("topic"), params.get("title"), params.get("text"), params.get("url")]
      .filter(Boolean)
      .join(" ")
      .trim();
    if (sharedTopic) {
      setTopicInput(sharedTopic.replace(/^web\+instapulse:\/?\/?/, ""));
    }
    void loadData(params.get("project") || undefined);
  }, []);

  const handleSelectProject = (id: string) => {
    setSelectedId(id);
    setProject(projects.find((p) => p.id === id) || null);
  };

  const handleGenerateReel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicInput.trim()) return;
    setGenBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/ai/generate-reel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: topicInput,
          angle: angleInput,
          durationSec,
          visualStyle,
          seriesId: selectedSeriesId || null,
          partNumber: selectedSeriesId ? partNumberInput : undefined,
          characterIds: selectedCharIds,
          saveProject: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "AI generation failed" });
      } else {
        setTopicInput("");
        setAngleInput("");
        setStatusMsg({
          type: "ok",
          text: `Drafted full Reel package (${json.package?.provider || "AI"}).`,
        });
        if (json.project) {
          setSelectedId(json.project.id);
          setProject(json.project);
          setProjects((prev) => [
            json.project,
            ...prev.filter((p) => p.id !== json.project.id),
          ]);
          if (selectedSeriesId) {
            setPartNumberInput((n) => n + 1);
            const serRes = await fetch("/api/series", { cache: "no-store" });
            if (serRes.ok) {
              const serData = await serRes.json();
              setSeriesList(serData.series || []);
            }
          }
        } else {
          await loadData(json.projectId);
        }
      }
    } finally {
      setGenBusy(false);
    }
  };

  const handleCreateBlankProject = async () => {
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Custom Reel Draft",
        hook: "Stop doing this one mistake...",
        script: "Here is the faster way to level up your workflow in under 30 seconds.",
        scenes: [
          {
            id: "scene-1",
            durationSec: 4,
            sceneStyle: "cinematic",
            narration: "Stop doing this one mistake when building your daily routine.",
            onScreenText: "STOP DOING THIS",
            visualPrompt: "Close-up creator hook",
            transition: "fade",
          },
          {
            id: "scene-2",
            durationSec: 5,
            sceneStyle: "cream_break",
            narration: "Here is the faster way to level up your workflow in under 30 seconds.",
            onScreenText: "Here is the faster way to level up your workflow in under 30 seconds.",
            visualPrompt: "Cream card text",
            transition: "slideleft",
          },
        ],
      }),
    });
    const json = await res.json();
    if (res.ok && json.project) {
      await loadData(json.project.id);
    }
  };

  const handleSaveProject = async () => {
    if (!project) return;
    setSaveBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: project.title,
          hook: project.hook,
          script: project.script,
          scenes: project.scenes,
          caption: project.caption,
          hashtags: project.hashtags,
          seo_keywords: project.seo_keywords,
          selected_audio_id: project.selected_audio_id,
          cover_config: project.cover_config,
        }),
      });
      if (res.ok) {
        setStatusMsg({ type: "ok", text: "Project saved." });
        await loadData(project.id);
      }
    } finally {
      setSaveBusy(false);
    }
  };

  const handleOptimizeSeo = async () => {
    if (!project) return;
    setSeoBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/ai/optimize-seo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: project.topic || project.title,
          draftCaption: project.caption || project.script,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "SEO optimization failed" });
      } else {
        setProject({
          ...project,
          caption: json.optimizedCaption,
          hashtags: json.hashtags || [],
          seo_keywords: json.seoKeywords || [],
        });
        setStatusMsg({ type: "ok", text: "Caption, hashtags & SEO keywords updated." });
      }
    } finally {
      setSeoBusy(false);
    }
  };

  const handleGenerateVoiceover = async () => {
    if (!project) return;
    setVoBusy(true);
    setStatusMsg(null);
    try {
      await handleSaveProject();
      const res = await fetch(`/api/projects/${project.id}/voiceover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: project.script,
          scenes: project.scenes,
          engine: voEngine,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "Voiceover failed" });
      } else {
        setStatusMsg({
          type: "ok",
          text: `Voiceover ready (${json.voiceover.durationSec}s · ${json.voiceover.engine}).`,
        });
        await loadData(project.id);
      }
    } finally {
      setVoBusy(false);
    }
  };

  const handleGenerateCover = async () => {
    if (!project) return;
    setCoverBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/cover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(project.cover_config),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "Cover design failed" });
      } else {
        setStatusMsg({ type: "ok", text: "1080×1920 cover rendered." });
        await loadData(project.id);
      }
    } finally {
      setCoverBusy(false);
    }
  };

  const handleUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", "audio");
    const upRes = await fetch("/api/upload", { method: "POST", body: fd });
    const upJson = await upRes.json();
    if (upRes.ok) {
      await fetch("/api/audio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: file.name.replace(/\.[^.]+$/, ""),
          mood: newAudioMood,
          durationSec: upJson.durationSec,
          sourceType: "local_royalty_free",
          filePath: upJson.relativePath,
        }),
      });
      await loadData(project?.id);
      setStatusMsg({ type: "ok", text: `Uploaded audio: ${file.name}` });
    }
  };

  const handleAddTrendingRef = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAudioTitle.trim()) return;
    await fetch("/api/audio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: newAudioTitle.trim(),
        mood: newAudioMood,
        sourceType: "instagram_trending_ref",
        instagramAudioRef: newAudioRef.trim(),
      }),
    });
    setNewAudioTitle("");
    setNewAudioRef("");
    setShowRefForm(false);
    await loadData(project?.id);
  };

  return (
    <AppShell
      title="Reel Studio"
      subtitle="Draft Hinglish scripts, scene beats, Gemini voiceovers, covers & SEO"
      actions={
        project && (
          <>
            <button
              onClick={handleSaveProject}
              disabled={saveBusy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#17171C] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5 text-zinc-400" />
              {saveBusy ? "Saving..." : "Save"}
            </button>
            <Link
              href={`/editor?project=${project.id}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-600"
            >
              <Clapperboard className="h-3.5 w-3.5" />
              Open Video Editor
            </Link>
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

      {/* Top Prompt Bar + Project Switcher */}
      <div className="mb-6 grid gap-4 lg:grid-cols-12">
        <form onSubmit={handleGenerateReel} className="studio-card p-4 lg:col-span-8">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Sparkles className="h-3.5 w-3.5 text-rose-400" />
              New AI Reel Draft
            </span>
            <button
              type="button"
              onClick={handleCreateBlankProject}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-white"
            >
              <Plus className="h-3 w-3" />
              Blank Draft
            </button>
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              type="text"
              placeholder="Topic (e.g. 10 lakh ki car lene se pehle ye 3 kharche dekh lo)"
              value={topicInput}
              onChange={(e) => setTopicInput(e.target.value)}
              className="studio-input flex-1 px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Angle (optional)"
              value={angleInput}
              onChange={(e) => setAngleInput(e.target.value)}
              className="studio-input w-full px-3 py-2 text-xs sm:w-36"
            />
            <select
              value={visualStyle}
              onChange={(e) =>
                setVisualStyle(
                  e.target.value as
                    | "paper_cartoon_2d"
                    | "cartoon_3d"
                    | "cartoon_2d"
                    | "anime"
                    | "cinematic_realistic"
                )
              }
              className="studio-input px-3 py-2 text-xs"
            >
              <option value="paper_cartoon_2d">2D Paper-Cutout Story</option>
              <option value="cartoon_3d">3D Pixar Cartoon</option>
              <option value="cartoon_2d">2D Cartoon</option>
              <option value="anime">Anime Art</option>
              <option value="cinematic_realistic">Realistic</option>
            </select>
            <select
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
              className="studio-input px-3 py-2 text-xs"
            >
              <option value={16}>16s (Story)</option>
              <option value={26}>26s</option>
              <option value={45}>45s</option>
              <option value={60}>60s</option>
            </select>
            <button
              type="submit"
              disabled={genBusy || !topicInput.trim()}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
            >
              {genBusy ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              {genBusy ? "Drafting..." : selectedSeriesId ? `Generate Part ${partNumberInput}` : "Generate"}
            </button>
          </div>

          {/* Series Mode & Locked Character Personas */}
          <div className="mt-3 space-y-2.5 border-t border-white/[0.06] pt-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-zinc-300">
                <Layers className="h-3.5 w-3.5 text-rose-400" />
                Series Mode:
              </span>
              <select
                value={selectedSeriesId}
                onChange={(e) => {
                  const sid = e.target.value;
                  setSelectedSeriesId(sid);
                  const found = seriesList.find((s) => s.id === sid);
                  if (found) {
                    setPartNumberInput(found.next_part_number || 1);
                    if (found.default_character_ids?.length) {
                      setSelectedCharIds(found.default_character_ids);
                    }
                  }
                }}
                className="studio-input px-2.5 py-1.5 text-xs"
              >
                <option value="">Standalone Reel (No Series)</option>
                {seriesList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.parts_count || 0} parts — next {s.tag_prefix} {s.next_part_number || 1})
                  </option>
                ))}
              </select>
              {selectedSeriesId && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-zinc-400">Part #</span>
                  <input
                    type="number"
                    min={1}
                    value={partNumberInput}
                    onChange={(e) => setPartNumberInput(Math.max(1, Number(e.target.value) || 1))}
                    className="studio-input w-16 px-2 py-1 text-xs"
                  />
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowNewSeries((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.08]"
              >
                <Plus className="h-3 w-3" />
                New Series
              </button>
              <button
                type="button"
                onClick={() => setShowNewChar((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.08]"
              >
                <UserCheck className="h-3 w-3" />
                New Character
              </button>
            </div>

            {/* Locked Character Personas */}
            {characters.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-500">Locked Characters & Voice:</span>
                {characters.map((c) => {
                  const active = selectedCharIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setSelectedCharIds((prev) =>
                          prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                        )
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition ${
                        active
                          ? "border-rose-500/60 bg-rose-500/15 text-white"
                          : "border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full border border-white/20"
                        style={{ backgroundColor: c.visual_appearance.shirtColor }}
                      />
                      <span>{c.name}</span>
                      {c.voice_id && (
                        <span className="text-[10px] text-zinc-500">({c.voice_id})</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Inline New Series Creator */}
            {showNewSeries && (
              <div className="grid gap-2 rounded-xl border border-white/[0.08] bg-black/25 p-3 sm:grid-cols-4">
                <input
                  type="text"
                  placeholder="Series Title (e.g. Mistri & Painter)"
                  value={newSeriesTitle}
                  onChange={(e) => setNewSeriesTitle(e.target.value)}
                  className="studio-input px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  placeholder="Premise / Story Arc"
                  value={newSeriesPremise}
                  onChange={(e) => setNewSeriesPremise(e.target.value)}
                  className="studio-input px-2.5 py-1.5 text-xs sm:col-span-2"
                />
                <div className="flex gap-1.5">
                  <select
                    value={newSeriesVoice}
                    onChange={(e) => setNewSeriesVoice(e.target.value)}
                    className="studio-input flex-1 px-2 py-1.5 text-xs"
                  >
                    <option value="hi-IN-MadhurNeural">Madhur (Hinglish)</option>
                    <option value="en-IN-PrabhatNeural">Prabhat (Indian EN)</option>
                    <option value="hi-IN-SwaraNeural">Swara (Hindi Female)</option>
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newSeriesTitle.trim()) return;
                      const res = await fetch("/api/series", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          title: newSeriesTitle.trim(),
                          premise: newSeriesPremise.trim(),
                          visual_style: visualStyle,
                          default_character_ids: selectedCharIds,
                          narrator_voice_engine: "edge_tts",
                          narrator_voice_id: newSeriesVoice,
                        }),
                      });
                      const json = await res.json();
                      if (res.ok && json.series) {
                        setSeriesList((prev) => [json.series, ...prev]);
                        setSelectedSeriesId(json.series.id);
                        setPartNumberInput(1);
                        setNewSeriesTitle("");
                        setNewSeriesPremise("");
                        setShowNewSeries(false);
                      }
                    }}
                    className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-600"
                  >
                    Save
                  </button>
                </div>
              </div>
            )}

            {/* Inline New Character Creator */}
            {showNewChar && (
              <div className="grid gap-2 rounded-xl border border-white/[0.08] bg-black/25 p-3 sm:grid-cols-6">
                <input
                  type="text"
                  placeholder="Name (e.g. Bunty)"
                  value={newCharName}
                  onChange={(e) => setNewCharName(e.target.value)}
                  className="studio-input px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  placeholder="Role / Personality"
                  value={newCharRole}
                  onChange={(e) => setNewCharRole(e.target.value)}
                  className="studio-input px-2.5 py-1.5 text-xs sm:col-span-2"
                />
                <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                  <label className="flex items-center gap-1">
                    Shirt
                    <input
                      type="color"
                      value={newCharShirt}
                      onChange={(e) => setNewCharShirt(e.target.value)}
                      className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    Pants
                    <input
                      type="color"
                      value={newCharPants}
                      onChange={(e) => setNewCharPants(e.target.value)}
                      className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                </div>
                <select
                  value={newCharHeadwear}
                  onChange={(e) => setNewCharHeadwear(e.target.value)}
                  className="studio-input px-2 py-1.5 text-xs"
                >
                  <option value="short_black">Short Hair</option>
                  <option value="spiky_black">Spiky Hair</option>
                  <option value="yellow_cap">Yellow Cap</option>
                  <option value="red_cap">Red Cap</option>
                  <option value="headlamp_cap">Headlamp Cap</option>
                  <option value="glasses">Glasses</option>
                  <option value="beard">Beard</option>
                  <option value="hoodie_up">Hoodie Up</option>
                </select>
                <div className="flex gap-1.5">
                  <select
                    value={newCharVoice}
                    onChange={(e) => setNewCharVoice(e.target.value)}
                    className="studio-input flex-1 px-2 py-1.5 text-xs"
                  >
                    <option value="hi-IN-MadhurNeural">Madhur</option>
                    <option value="en-IN-PrabhatNeural">Prabhat</option>
                    <option value="hi-IN-SwaraNeural">Swara</option>
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newCharName.trim()) return;
                      const res = await fetch("/api/characters", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          name: newCharName.trim(),
                          role_description: newCharRole.trim(),
                          visual_appearance: {
                            shirtColor: newCharShirt,
                            pantsColor: newCharPants,
                            headwear: newCharHeadwear,
                            visualPromptPrefix: `Consistent character ${newCharName.trim()}: ${newCharRole.trim()}`,
                          },
                          voice_engine: "edge_tts",
                          voice_id: newCharVoice,
                        }),
                      });
                      const json = await res.json();
                      if (res.ok && json.character) {
                        setCharacters((prev) => [...prev, json.character]);
                        setSelectedCharIds((prev) => [...prev, json.character.id]);
                        setNewCharName("");
                        setNewCharRole("");
                        setShowNewChar(false);
                      }
                    }}
                    className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-600"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}
          </div>
        </form>

        <div className="studio-card flex flex-col justify-between p-4 lg:col-span-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">Active Project</span>
            <span className="tabular-nums text-[11px] text-zinc-500">
              {projects.length} saved
            </span>
          </div>
          <select
            value={selectedId}
            onChange={(e) => handleSelectProject(e.target.value)}
            className="studio-input mt-2.5 w-full px-3 py-2 text-xs"
          >
            {projects.length === 0 && <option value="">No projects yet</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.part_number ? `[PART ${p.part_number}] ` : ""}
                {p.title}
              </option>
            ))}
          </select>
          {project?.series_id && (
            <button
              type="button"
              onClick={() => {
                setSelectedSeriesId(project.series_id || "");
                setPartNumberInput((project.part_number || 1) + 1);
                if (project.character_ids_json) {
                  try {
                    const parsed = JSON.parse(project.character_ids_json) as string[];
                    if (Array.isArray(parsed)) setSelectedCharIds(parsed);
                  } catch {
                    // ignore
                  }
                }
                setTopicInput(
                  `Continue from Part ${project.part_number || 1}: ${project.title}`
                );
              }}
              className="mt-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20"
            >
              <Sparkles className="h-3 w-3" />
              Draft Next Part (Part {(project.part_number || 1) + 1})
            </button>
          )}
        </div>
      </div>

      {project && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Workspace (Script & Scenes / SEO) */}
          <div className="space-y-4 lg:col-span-8">
            <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#111115] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setLeftTab("script")}
                className={`rounded-md px-3.5 py-1.5 font-medium transition ${
                  leftTab === "script"
                    ? "bg-white/[0.1] text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Script & Storyboard ({project.scenes.length})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("seo")}
                className={`rounded-md px-3.5 py-1.5 font-medium transition ${
                  leftTab === "seo"
                    ? "bg-white/[0.1] text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Caption & SEO
              </button>
            </div>

            {leftTab === "script" ? (
              <div className="studio-card space-y-5 p-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                      Project Title
                    </label>
                    <input
                      type="text"
                      value={project.title}
                      onChange={(e) => setProject({ ...project, title: e.target.value })}
                      className="studio-input w-full px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                      2s Scroll-Stop Hook
                    </label>
                    <input
                      type="text"
                      value={project.hook || ""}
                      onChange={(e) => setProject({ ...project, hook: e.target.value })}
                      className="studio-input w-full px-3 py-2 text-xs text-amber-200"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                    Full Voiceover Script
                  </label>
                  <textarea
                    rows={3}
                    value={project.script || ""}
                    onChange={(e) => setProject({ ...project, script: e.target.value })}
                    className="studio-input w-full p-3 text-xs leading-relaxed"
                  />
                </div>

                {/* Scene Cards */}
                <div>
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Scene Beats</span>
                    <button
                      type="button"
                      onClick={() =>
                        setProject({
                          ...project,
                          scenes: [
                            ...project.scenes,
                            {
                              id: `scene-${project.scenes.length + 1}`,
                              durationSec: 4,
                              sceneStyle: "cinematic",
                              narration: "",
                              onScreenText: "Key Point",
                              visualPrompt: "Modern Indian city visual",
                              transition: "fade",
                            },
                          ],
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#17171C] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                    >
                      <Plus className="h-3 w-3" />
                      Add Scene
                    </button>
                  </div>

                  <div className="space-y-3">
                    {project.scenes.map((sc, idx) => (
                      <div key={sc.id || idx} className="studio-card-elevated space-y-2.5 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold text-rose-400">
                              #{String(idx + 1).padStart(2, "0")}
                            </span>
                            <select
                              value={sc.sceneStyle || "cinematic"}
                              onChange={(e) => {
                                const next = [...project.scenes];
                                next[idx] = {
                                  ...sc,
                                  sceneStyle: e.target.value as SceneItem["sceneStyle"],
                                };
                                setProject({ ...project, scenes: next });
                              }}
                              className="studio-input px-2 py-1 text-[11px]"
                            >
                              <option value="cinematic">Cinematic B-Roll</option>
                              <option value="cream_break">Cream Text Card</option>
                              <option value="dramatic_slam">Dramatic Impact</option>
                            </select>
                            <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                              <input
                                type="number"
                                min={1}
                                max={30}
                                value={sc.durationSec}
                                onChange={(e) => {
                                  const next = [...project.scenes];
                                  next[idx] = {
                                    ...sc,
                                    durationSec: Number(e.target.value) || 4,
                                  };
                                  setProject({ ...project, scenes: next });
                                }}
                                className="studio-input tabular-nums w-12 px-2 py-1 text-center text-[11px]"
                              />
                              <span>sec</span>
                            </div>
                          </div>
                          {project.scenes.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = project.scenes.filter((_, i) => i !== idx);
                                setProject({ ...project, scenes: next });
                              }}
                              className="rounded p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-rose-400"
                              title="Remove scene"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="grid gap-2.5 sm:grid-cols-5">
                          <input
                            type="text"
                            placeholder="On-screen overlay / stamp"
                            value={sc.onScreenText}
                            onChange={(e) => {
                              const next = [...project.scenes];
                              next[idx] = { ...sc, onScreenText: e.target.value };
                              setProject({ ...project, scenes: next });
                            }}
                            className="studio-input px-2.5 py-1.5 text-xs sm:col-span-2"
                          />
                          <input
                            type="text"
                            placeholder="Spoken voiceover line"
                            value={sc.narration}
                            onChange={(e) => {
                              const next = [...project.scenes];
                              next[idx] = { ...sc, narration: e.target.value };
                              setProject({ ...project, scenes: next });
                            }}
                            className="studio-input px-2.5 py-1.5 text-xs sm:col-span-3"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="studio-card space-y-5 p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-white">Instagram Caption & SEO</h3>
                    <p className="text-xs text-zinc-400">
                      Search-indexed caption, keywords & niche hashtags
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleOptimizeSeo}
                    disabled={seoBusy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {seoBusy ? "Optimizing..." : "AI Optimize SEO"}
                  </button>
                </div>

                <textarea
                  rows={5}
                  value={project.caption || ""}
                  onChange={(e) => setProject({ ...project, caption: e.target.value })}
                  className="studio-input w-full p-3 text-xs leading-relaxed"
                />

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                      Hashtags (comma separated)
                    </label>
                    <input
                      type="text"
                      value={(project.hashtags || []).join(", ")}
                      onChange={(e) =>
                        setProject({
                          ...project,
                          hashtags: e.target.value
                            .split(",")
                            .map((s) => s.trim().replace(/^#/, ""))
                            .filter(Boolean),
                        })
                      }
                      className="studio-input w-full px-3 py-2 text-xs text-zinc-200"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                      SEO Search Keywords
                    </label>
                    <input
                      type="text"
                      value={(project.seo_keywords || []).join(", ")}
                      onChange={(e) =>
                        setProject({
                          ...project,
                          seo_keywords: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="studio-input w-full px-3 py-2 text-xs text-emerald-300"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Inspector (Audio & Voice / 9:16 Cover) */}
          <div className="space-y-4 lg:col-span-4">
            <div className="inline-flex w-full rounded-lg border border-white/[0.08] bg-[#111115] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setRightTab("audio")}
                className={`flex-1 rounded-md px-3 py-1.5 font-medium transition ${
                  rightTab === "audio"
                    ? "bg-white/[0.1] text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Voice & Music
              </button>
              <button
                type="button"
                onClick={() => setRightTab("cover")}
                className={`flex-1 rounded-md px-3 py-1.5 font-medium transition ${
                  rightTab === "cover"
                    ? "bg-white/[0.1] text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                9:16 Cover
              </button>
            </div>

            {rightTab === "audio" ? (
              <div className="space-y-4">
                <div className="studio-card space-y-3 p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <Mic className="h-3.5 w-3.5 text-rose-400" />
                      AI Voiceover
                    </h3>
                    {project.voiceover_path && (
                      <PillBadge tone="success">{project.voiceover_duration_sec}s</PillBadge>
                    )}
                  </div>
                  <select
                    value={voEngine}
                    onChange={(e) =>
                      setVoEngine(
                        e.target.value as
                          | "auto"
                          | "edge_tts"
                          | "gemini"
                          | "elevenlabs"
                          | "openai"
                          | "local_sapi"
                      )
                    }
                    className="studio-input w-full px-3 py-2 text-xs"
                  >
                    <option value="auto">Auto (Gemini Hindi Storyteller → Madhur)</option>
                    <option value="gemini">Gemini Human Hindi Voice (Charon)</option>
                    <option value="edge_tts">Edge Neural Hindi (Madhur)</option>
                    <option value="elevenlabs">ElevenLabs</option>
                    <option value="openai">OpenAI TTS</option>
                    <option value="local_sapi">Local Offline TTS</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleGenerateVoiceover}
                    disabled={voBusy}
                    className="w-full rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
                  >
                    {voBusy ? "Synthesizing..." : "Generate Per-Scene Voiceover"}
                  </button>
                  {project.voiceover_path && (
                    <div className="rounded-lg border border-white/[0.06] bg-[#0C0C0F] p-2.5">
                      <div className="mb-1.5 text-[11px] text-zinc-400">
                        Engine: {project.voiceover_engine}
                      </div>
                      <audio
                        controls
                        src={`/api/media/${project.voiceover_path}`}
                        className="h-8 w-full"
                      />
                    </div>
                  )}
                </div>

                <div className="studio-card space-y-3 p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <Music className="h-3.5 w-3.5 text-zinc-400" />
                      Background Audio
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowRefForm(!showRefForm)}
                      className="text-[11px] text-zinc-400 hover:text-white"
                    >
                      {showRefForm ? "Hide ref" : "+ IG Ref"}
                    </button>
                  </div>

                  {project.audio_recommendation?.mood && (
                    <div className="rounded-lg border border-white/[0.06] bg-[#0C0C0F] p-3 text-[11px]">
                      <div className="font-medium text-zinc-200">
                        Match: {project.audio_recommendation.mood} ·{" "}
                        {project.audio_recommendation.bpmRange}
                      </div>
                      <p className="mt-1 text-zinc-500">
                        {project.audio_recommendation.styleNotes}
                      </p>
                    </div>
                  )}

                  <select
                    value={project.selected_audio_id || ""}
                    onChange={(e) =>
                      setProject({ ...project, selected_audio_id: e.target.value || null })
                    }
                    className="studio-input w-full px-3 py-2 text-xs"
                  >
                    <option value="">Auto background music / Voiceover only</option>
                    {audioTracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} ({t.source_type === "local_royalty_free" ? "MP3" : "IG Ref"})
                      </option>
                    ))}
                  </select>

                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-white/[0.12] bg-[#0C0C0F] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-white/[0.24]">
                    <Upload className="h-3.5 w-3.5" />
                    Upload MP3 / WAV
                    <input
                      type="file"
                      accept="audio/*"
                      onChange={handleUploadAudio}
                      className="hidden"
                    />
                  </label>

                  {showRefForm && (
                    <form
                      onSubmit={handleAddTrendingRef}
                      className="space-y-2 border-t border-white/[0.06] pt-3"
                    >
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Sound name"
                          value={newAudioTitle}
                          onChange={(e) => setNewAudioTitle(e.target.value)}
                          className="studio-input w-1/2 px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="IG audio link"
                          value={newAudioRef}
                          onChange={(e) => setNewAudioRef(e.target.value)}
                          className="studio-input w-1/2 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        className="w-full rounded-lg bg-[#17171C] py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                      >
                        Save Reference
                      </button>
                    </form>
                  )}
                </div>
              </div>
            ) : (
              <div className="studio-card space-y-3 p-5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <ImageIcon className="h-3.5 w-3.5 text-zinc-400" />
                  Cover Designer (1080×1920)
                </h3>
                <input
                  type="text"
                  placeholder="Cover headline"
                  value={project.cover_config?.headline || ""}
                  onChange={(e) =>
                    setProject({
                      ...project,
                      cover_config: { ...project.cover_config, headline: e.target.value },
                    })
                  }
                  className="studio-input w-full px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  placeholder="Subheadline"
                  value={project.cover_config?.subheadline || ""}
                  onChange={(e) =>
                    setProject({
                      ...project,
                      cover_config: { ...project.cover_config, subheadline: e.target.value },
                    })
                  }
                  className="studio-input w-full px-3 py-2 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={project.cover_config?.template || "paper_cutout"}
                    onChange={(e) =>
                      setProject({
                        ...project,
                        cover_config: {
                          ...project.cover_config,
                          template: e.target.value as ReelProject["cover_config"]["template"],
                        },
                      })
                    }
                    className="studio-input px-2.5 py-2 text-xs"
                  >
                    <option value="paper_cutout">2D Paper Cutout</option>
                    <option value="gradient_bold">Gradient Bold</option>
                    <option value="editorial_glass">Editorial Glass</option>
                    <option value="neon_pulse">Neon Pulse</option>
                  </select>
                  <input
                    type="color"
                    value={project.cover_config?.accentColor || "#F43F5E"}
                    onChange={(e) =>
                      setProject({
                        ...project,
                        cover_config: { ...project.cover_config, accentColor: e.target.value },
                      })
                    }
                    className="studio-input h-9 w-full cursor-pointer p-1"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleGenerateCover}
                  disabled={coverBusy}
                  className="w-full rounded-lg bg-rose-500 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
                >
                  {coverBusy ? "Rendering Cover..." : "Render 1080×1920 Cover"}
                </button>
                {project.cover_path && (
                  <div className="studio-stage-bg flex justify-center rounded-xl border border-white/[0.06] p-3">
                    <img
                      src={`/api/media/${project.cover_path}`}
                      alt="Reel cover"
                      className="aspect-[9/16] max-h-72 rounded-lg object-cover shadow-xl"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
