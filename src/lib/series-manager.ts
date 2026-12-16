import crypto from "node:crypto";
import { getDb, logAudit } from "./db";
import type {
  CartoonBeat,
  CartoonCharacterSpec,
  CharacterPersona,
  CharacterVisualAppearance,
  ContentSeries,
  SceneItem,
  SeriesGenerationContext,
  VisualStyle,
} from "./types";

const DEFAULT_APPEARANCE: CharacterVisualAppearance = {
  skinTone: "#A66B49",
  shirtColor: "#5D7B4A",
  pantsColor: "#D8CFC0",
  shirtPattern: "plain",
  headwear: "short_black",
  defaultProp: "none",
  scale: 1.0,
  visualPromptPrefix: "Indian young man in olive green shirt and beige pants, short black hair",
};

function parseCharacterRow(row: Record<string, unknown>): CharacterPersona {
  let visual: CharacterVisualAppearance = { ...DEFAULT_APPEARANCE };
  try {
    if (row.visual_appearance_json) {
      visual = { ...DEFAULT_APPEARANCE, ...JSON.parse(String(row.visual_appearance_json)) };
    }
  } catch {
    // fallback to default
  }

  return {
    id: String(row.id),
    account_id: row.account_id ? String(row.account_id) : null,
    name: String(row.name),
    role_description: row.role_description ? String(row.role_description) : "",
    visual_appearance: visual,
    voice_engine: (String(row.voice_engine || "auto") as CharacterPersona["voice_engine"]),
    voice_id: row.voice_id ? String(row.voice_id) : "",
    voice_style_notes: row.voice_style_notes ? String(row.voice_style_notes) : "",
    is_default: Number(row.is_default || 0) === 1,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function parseSeriesRow(row: Record<string, unknown>, db = getDb()): ContentSeries {
  let charIds: string[] = [];
  try {
    if (row.default_character_ids_json) {
      charIds = JSON.parse(String(row.default_character_ids_json));
    }
  } catch {
    charIds = [];
  }

  const seriesId = String(row.id);
  const stats = db
    .prepare(
      `SELECT COUNT(*) as cnt, COALESCE(MAX(part_number), 0) as max_part
       FROM reel_projects WHERE series_id = ?`
    )
    .get(seriesId) as { cnt: number; max_part: number } | undefined;

  const partsCount = Number(stats?.cnt || 0);
  const maxPart = Number(stats?.max_part || 0);

  return {
    id: seriesId,
    account_id: row.account_id ? String(row.account_id) : null,
    title: String(row.title),
    premise: row.premise ? String(row.premise) : "",
    visual_style: (String(row.visual_style || "paper_cartoon_2d") as VisualStyle),
    default_character_ids: Array.isArray(charIds) ? charIds : [],
    narrator_voice_engine: (String(
      row.narrator_voice_engine || "auto"
    ) as ContentSeries["narrator_voice_engine"]),
    narrator_voice_id: row.narrator_voice_id ? String(row.narrator_voice_id) : "",
    tag_prefix: row.tag_prefix ? String(row.tag_prefix) : "PART",
    total_parts_planned: Number(row.total_parts_planned || 0),
    parts_count: partsCount,
    next_part_number: Math.max(partsCount, maxPart) + 1,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function ensureStarterPersonas(): void {
  const db = getDb();
  const countRow = db.prepare("SELECT COUNT(*) as cnt FROM character_personas").get() as {
    cnt: number;
  };
  if (countRow.cnt > 0) return;

  const now = new Date().toISOString();
  const starters: Array<{
    id: string;
    name: string;
    role: string;
    visual: CharacterVisualAppearance;
    voiceEngine: string;
    voiceId: string;
    voiceNotes: string;
    isDefault: number;
  }> = [
    {
      id: "persona-raju",
      name: "Raju (Desi Narrator)",
      role: "Street-smart, deadpan Hinglish storyteller in olive shirt & beige pants",
      visual: {
        skinTone: "#A66B49",
        shirtColor: "#5D7B4A",
        pantsColor: "#D8CFC0",
        shirtPattern: "plain",
        headwear: "short_black",
        defaultProp: "phone",
        scale: 1.0,
        visualPromptPrefix:
          "Consistent character Raju: Indian guy in olive green shirt, beige pants, short black hair",
      },
      voiceEngine: "edge_tts",
      voiceId: "hi-IN-MadhurNeural",
      voiceNotes: "Dry comic, crisp Hinglish male narrator",
      isDefault: 1,
    },
    {
      id: "persona-chintu",
      name: "Chintu (Curious Friend)",
      role: "Expressive sidekick in yellow cap & glasses who asks relatable questions",
      visual: {
        skinTone: "#B57853",
        shirtColor: "#ECEBE4",
        pantsColor: "#2D5F91",
        shirtPattern: "hoodie",
        headwear: "yellow_cap",
        defaultProp: "chai_cup",
        scale: 0.96,
        visualPromptPrefix:
          "Consistent character Chintu: young Indian guy wearing a yellow cap and off-white hoodie with blue jeans",
      },
      voiceEngine: "edge_tts",
      voiceId: "en-IN-PrabhatNeural",
      voiceNotes: "Energetic, curious friend tone",
      isDefault: 0,
    },
  ];

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO character_personas (
      id, account_id, name, role_description, visual_appearance_json,
      voice_engine, voice_id, voice_style_notes, is_default, created_at, updated_at
    ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const s of starters) {
    stmt.run(
      s.id,
      s.name,
      s.role,
      JSON.stringify(s.visual),
      s.voiceEngine,
      s.voiceId,
      s.voiceNotes,
      s.isDefault,
      now,
      now
    );
  }
}

export function listCharacterPersonas(): CharacterPersona[] {
  ensureStarterPersonas();
  const rows = getDb()
    .prepare("SELECT * FROM character_personas ORDER BY is_default DESC, created_at ASC")
    .all() as Array<Record<string, unknown>>;
  return rows.map(parseCharacterRow);
}

export function getCharacterPersonasByIds(ids: string[]): CharacterPersona[] {
  if (!ids.length) return [];
  ensureStarterPersonas();
  const placeholders = ids.map(() => "?").join(",");
  const rows = getDb()
    .prepare(`SELECT * FROM character_personas WHERE id IN (${placeholders})`)
    .all(...ids) as Array<Record<string, unknown>>;
  const byId = new Map(rows.map((r) => [String(r.id), parseCharacterRow(r)]));
  return ids.map((id) => byId.get(id)).filter((x): x is CharacterPersona => Boolean(x));
}

export function createCharacterPersona(input: {
  name: string;
  role_description?: string;
  visual_appearance?: Partial<CharacterVisualAppearance>;
  voice_engine?: CharacterPersona["voice_engine"];
  voice_id?: string;
  voice_style_notes?: string;
  is_default?: boolean;
  account_id?: string | null;
}): CharacterPersona {
  const db = getDb();
  const id = `persona-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const visual: CharacterVisualAppearance = {
    ...DEFAULT_APPEARANCE,
    ...(input.visual_appearance || {}),
  };

  if (input.is_default) {
    db.prepare("UPDATE character_personas SET is_default = 0").run();
  }

  db.prepare(
    `INSERT INTO character_personas (
      id, account_id, name, role_description, visual_appearance_json,
      voice_engine, voice_id, voice_style_notes, is_default, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.account_id || null,
    input.name.trim(),
    (input.role_description || "").trim(),
    JSON.stringify(visual),
    input.voice_engine || "auto",
    (input.voice_id || "").trim(),
    (input.voice_style_notes || "").trim(),
    input.is_default ? 1 : 0,
    now,
    now
  );

  logAudit("character_persona_created", "character_persona", id, { name: input.name });
  const row = db.prepare("SELECT * FROM character_personas WHERE id = ?").get(id) as Record<
    string,
    unknown
  >;
  return parseCharacterRow(row);
}

export function updateCharacterPersona(
  id: string,
  input: Partial<{
    name: string;
    role_description: string;
    visual_appearance: Partial<CharacterVisualAppearance>;
    voice_engine: CharacterPersona["voice_engine"];
    voice_id: string;
    voice_style_notes: string;
    is_default: boolean;
  }>
): CharacterPersona | null {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM character_personas WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;

  const parsed = parseCharacterRow(existing);
  const now = new Date().toISOString();
  if (input.is_default) {
    db.prepare("UPDATE character_personas SET is_default = 0").run();
  }

  const nextVisual: CharacterVisualAppearance = {
    ...parsed.visual_appearance,
    ...(input.visual_appearance || {}),
  };

  db.prepare(
    `UPDATE character_personas SET
      name = ?,
      role_description = ?,
      visual_appearance_json = ?,
      voice_engine = ?,
      voice_id = ?,
      voice_style_notes = ?,
      is_default = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    input.name?.trim() || parsed.name,
    input.role_description !== undefined ? input.role_description : parsed.role_description,
    JSON.stringify(nextVisual),
    input.voice_engine || parsed.voice_engine,
    input.voice_id !== undefined ? input.voice_id : parsed.voice_id,
    input.voice_style_notes !== undefined ? input.voice_style_notes : parsed.voice_style_notes,
    input.is_default !== undefined ? (input.is_default ? 1 : 0) : parsed.is_default ? 1 : 0,
    now,
    id
  );

  const updated = db.prepare("SELECT * FROM character_personas WHERE id = ?").get(id) as Record<
    string,
    unknown
  >;
  return parseCharacterRow(updated);
}

export function deleteCharacterPersona(id: string): boolean {
  const res = getDb().prepare("DELETE FROM character_personas WHERE id = ?").run(id);
  return Number(res.changes || 0) > 0;
}

export function listContentSeries(): ContentSeries[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM content_series ORDER BY updated_at DESC, created_at DESC")
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => parseSeriesRow(r, db));
}

export function getContentSeries(id: string): ContentSeries | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM content_series WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? parseSeriesRow(row, db) : null;
}

export function createContentSeries(input: {
  title: string;
  premise?: string;
  visual_style?: VisualStyle;
  default_character_ids?: string[];
  narrator_voice_engine?: ContentSeries["narrator_voice_engine"];
  narrator_voice_id?: string;
  tag_prefix?: string;
  total_parts_planned?: number;
  account_id?: string | null;
}): ContentSeries {
  const db = getDb();
  const id = `series-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO content_series (
      id, account_id, title, premise, visual_style, default_character_ids_json,
      narrator_voice_engine, narrator_voice_id, tag_prefix, total_parts_planned,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.account_id || null,
    input.title.trim(),
    (input.premise || "").trim(),
    input.visual_style || "paper_cartoon_2d",
    JSON.stringify(input.default_character_ids || []),
    input.narrator_voice_engine || "auto",
    (input.narrator_voice_id || "").trim(),
    (input.tag_prefix || "PART").trim().toUpperCase(),
    Math.max(0, Number(input.total_parts_planned || 0)),
    now,
    now
  );

  logAudit("content_series_created", "content_series", id, { title: input.title });
  return getContentSeries(id)!;
}

export function deleteContentSeries(id: string): boolean {
  const db = getDb();
  db.prepare("UPDATE reel_projects SET series_id = NULL, part_number = NULL WHERE series_id = ?").run(
    id
  );
  const res = db.prepare("DELETE FROM content_series WHERE id = ?").run(id);
  return Number(res.changes || 0) > 0;
}

export function getSeriesContextForGeneration(
  seriesId: string,
  explicitPartNumber?: number,
  explicitCharacterIds?: string[]
): SeriesGenerationContext | null {
  const series = getContentSeries(seriesId);
  if (!series) return null;

  const db = getDb();
  const prevRows = db
    .prepare(
      `SELECT id, part_number, title, hook, scenes_json, status
       FROM reel_projects
       WHERE series_id = ?
       ORDER BY COALESCE(part_number, 0) ASC, created_at ASC`
    )
    .all(seriesId) as Array<{
    id: string;
    part_number: number | null;
    title: string;
    hook: string | null;
    scenes_json: string | null;
    status: string | null;
  }>;

  const maxPart = prevRows.reduce((m, r) => Math.max(m, Number(r.part_number || 0)), 0);
  const partNumber =
    explicitPartNumber && explicitPartNumber > 0 ? explicitPartNumber : maxPart + 1;

  const previousParts = prevRows
    .filter((r) => (r.part_number || 0) < partNumber)
    .slice(-3)
    .map((r, idx) => {
      let endingLine = "";
      if (r.scenes_json) {
        try {
          const scenes = JSON.parse(r.scenes_json) as SceneItem[];
          endingLine = scenes[scenes.length - 1]?.narration || "";
        } catch {
          endingLine = "";
        }
      }
      return {
        projectId: r.id,
        partNumber: r.part_number || idx + 1,
        title: r.title,
        hook: r.hook || "",
        endingLine,
        status: r.status || "draft",
      };
    });

  const charIds =
    explicitCharacterIds && explicitCharacterIds.length > 0
      ? explicitCharacterIds
      : series.default_character_ids;
  const characters = getCharacterPersonasByIds(charIds);

  return {
    series,
    partNumber,
    previousParts,
    characters,
  };
}

/**
 * Deterministically locks character appearance in a CartoonBeat so the LLM cannot
 * accidentally change a recurring character's colors, headwear, or style across scenes or parts.
 */
export function lockCartoonBeatCharacters(
  beat: CartoonBeat,
  personas: CharacterPersona[]
): CartoonBeat {
  if (!personas.length || !beat.characters?.length) return beat;

  const lockedCharacters: CartoonCharacterSpec[] = beat.characters.map((char, idx) => {
    if (char.shadowOnly) return char;

    const matched =
      personas.find(
        (p) =>
          p.id === char.id ||
          p.name.toLowerCase() === (char.label || "").toLowerCase() ||
          p.name.toLowerCase().includes((char.label || "___").toLowerCase())
      ) || personas[idx];

    if (!matched) return char;

    const v = matched.visual_appearance;
    return {
      ...char,
      id: matched.id,
      label: char.label || matched.name.split(" (")[0],
      skinTone: v.skinTone,
      shirtColor: v.shirtColor,
      pantsColor: v.pantsColor,
      shirtPattern: v.shirtPattern,
      headwear: v.headwear,
      prop: char.prop && char.prop !== "none" ? char.prop : v.defaultProp || "none",
      scale: v.scale ?? char.scale ?? 1.0,
    };
  });

  return {
    ...beat,
    characters: lockedCharacters,
  };
}
