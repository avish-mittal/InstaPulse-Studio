export type AuthMode = "facebook_graph" | "instagram_login";

export interface IgAccountSummary {
  id: string;
  ig_user_id: string;
  username: string;
  name: string | null;
  biography: string | null;
  website: string | null;
  profile_picture_url: string | null;
  account_type: string | null;
  auth_mode: AuthMode;
  followers_count: number;
  follows_count: number;
  media_count: number;
  token_expires_at: string | null;
  page_id: string | null;
  page_name: string | null;
  niche: string | null;
  target_audience: string | null;
  last_synced_at: string | null;
  is_active: number;
}

export interface IgMediaItem {
  id: string;
  account_id: string;
  ig_media_id: string;
  caption: string | null;
  media_type: string | null;
  media_product_type: string | null;
  permalink: string | null;
  media_url: string | null;
  thumbnail_url: string | null;
  timestamp: string | null;
  like_count: number;
  comments_count: number;
  views: number;
  reach: number;
  saved: number;
  shares: number;
  total_interactions: number;
  avg_watch_time_ms: number;
  engagement_rate: number;
  last_synced_at: string;
}

export interface CompetitorItem {
  id: string;
  account_id: string;
  username: string;
  ig_id: string | null;
  name: string | null;
  biography: string | null;
  profile_picture_url: string | null;
  followers_count: number;
  follows_count: number;
  media_count: number;
  avg_likes: number;
  avg_comments: number;
  engagement_rate: number;
  top_media: Array<{
    id: string;
    caption?: string;
    like_count?: number;
    comments_count?: number;
    media_type?: string;
    media_product_type?: string;
    permalink?: string;
    timestamp?: string;
  }>;
  error_message: string | null;
  last_synced_at: string;
}

export type CartoonEnvironment =
  | "construction_day"
  | "sunset_street"
  | "night_dramatic"
  | "office_desk"
  | "living_room"
  | "chai_tapri"
  | "gym_floor"
  | "classroom_exam"
  | "cafe_date"
  | "split_comparison";

export type CartoonEmotion =
  | "happy"
  | "smug"
  | "confused"
  | "shocked"
  | "angry"
  | "sad"
  | "deadpan";

export type CartoonAction =
  | "walk_in"
  | "walk_across"
  | "plaster_wall"
  | "paint_wall"
  | "talk"
  | "head_scratch"
  | "raise_prop"
  | "shake_angry"
  | "slump_sad"
  | "jump_shock"
  | "peek_shadow";

export type CartoonProp =
  | "none"
  | "trowel"
  | "paint_roller"
  | "paintbrush"
  | "phone"
  | "laptop"
  | "chai_cup"
  | "money_note"
  | "dumbbell"
  | "book"
  | "clipboard"
  | "bag";

export type CartoonHairHeadwear =
  | "short_black"
  | "spiky_black"
  | "bald_white_side"
  | "headlamp_cap"
  | "yellow_cap"
  | "red_cap"
  | "glasses"
  | "beard"
  | "ponytail"
  | "hoodie_up";

export type CartoonFx =
  | "paint_splashes"
  | "question_bubble"
  | "exclamation_bubble"
  | "sparkles"
  | "money_fly"
  | "heart_break"
  | "handprint_choona"
  | "sweat_drops"
  | "anger_veins"
  | "lightbulb"
  | "tears";

export interface CartoonCharacterSpec {
  id: string;
  label?: string;
  skinTone?: string;
  shirtColor?: string;
  pantsColor?: string;
  shirtPattern?: "plain" | "paint_splatters" | "tie" | "apron" | "hoodie";
  headwear?: CartoonHairHeadwear;
  prop?: CartoonProp;
  emotion?: CartoonEmotion;
  action?: CartoonAction;
  startX?: number; // 0..1080
  endX?: number; // 0..1080
  scale?: number;
  shadowOnly?: boolean;
}

export interface CartoonBeat {
  environment: CartoonEnvironment;
  wallAction?: "none" | "brick_to_plaster" | "plaster_to_yellow" | "paint_crack_fail" | "half_split";
  characters: CartoonCharacterSpec[];
  fx?: CartoonFx[];
  transitionStyle?: "cut" | "torn_paper_left" | "torn_paper_right";
  cameraShake?: boolean;
  highlightWords?: string[];
}

export interface SceneItem {
  id: string;
  durationSec: number;
  narration: string;
  onScreenText: string;
  visualPrompt: string;
  stockKeywords?: string;
  sceneStyle?: "cinematic" | "cream_break" | "dramatic_slam";
  stampText?: string;
  stampTitle?: string;
  seriesTag?: string;
  hudStats?: Array<{ label: string; value: string; tone?: "white" | "blue" | "red" | "green" | "amber" }>;
  cartoonBeat?: CartoonBeat;
  clipPath?: string;
  transition?: "fade" | "slideleft" | "slideright" | "wipeup" | "zoomin" | "none";
}

export interface SubtitleStyle {
  preset: "viral_bold" | "clean_minimal" | "neon_pop" | "boxed_dark";
  fontSize: number;
  primaryColor: string;
  highlightColor: string;
  position: "bottom" | "center" | "top";
  wordsPerLine: number;
  enabled: boolean;
}

export type VisualStyle =
  | "paper_cartoon_2d"
  | "cartoon_3d"
  | "cartoon_2d"
  | "anime"
  | "cinematic_realistic";

export interface EditorConfig {
  aspectRatio: "9:16";
  resolution: "1080x1920";
  fps: 30;
  visualStyle?: VisualStyle;
  colorFilter: "none" | "cinematic" | "vibrant" | "warm" | "cool";
  vignette: boolean;
  kenBurns: boolean;
  voiceoverVolume: number;
  musicVolume: number;
  subtitles: SubtitleStyle;
  defaultTransition: "fade" | "slideleft" | "slideright" | "wipeup" | "none";
  transitionDurationSec: number;
}

export interface CoverConfig {
  template: "paper_cutout" | "gradient_bold" | "editorial_glass" | "neon_pulse" | "split_frame";
  headline: string;
  subheadline: string;
  badgeText: string;
  accentColor: string;
  backgroundColor: string;
  sourceFramePath?: string;
}

export interface BestTimeSlot {
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  dayLabel: string;
  hour: number; // 0..23
  hourLabel: string;
  score: number; // 0..100
  sampleSize: number;
  avgEngagementRate: number;
  reason: string;
}

export interface WordTiming {
  startSec: number;
  endSec: number;
  word: string;
  sceneIndex?: number;
}

export interface QualityDimension {
  score: number;
  passed: boolean;
  issues: string[];
}

export interface QualityReport {
  overallScore: number;
  passed: boolean;
  checkedAt: string;
  regeneratedSections: string[];
  dimensions: {
    hook: QualityDimension;
    storytelling: QualityDimension;
    visuals: QualityDimension;
    editing: QualityDimension;
    audio: QualityDimension;
    seo: QualityDimension;
  };
}

export interface ViralIdea {
  title: string;
  topic: string;
  hook: string;
  angle: string;
  format: string;
  whyItWorks: string;
  targetEmotion: string;
  estimatedRetentionDriver: string;
}

export interface CharacterVisualAppearance {
  skinTone: string;
  shirtColor: string;
  pantsColor: string;
  shirtPattern: "plain" | "paint_splatters" | "tie" | "apron" | "hoodie";
  headwear: CartoonHairHeadwear;
  defaultProp?: CartoonProp;
  scale?: number;
  visualPromptPrefix?: string;
}

export interface CharacterPersona {
  id: string;
  account_id: string | null;
  name: string;
  role_description: string;
  visual_appearance: CharacterVisualAppearance;
  voice_engine: "auto" | "edge_tts" | "gemini" | "elevenlabs" | "openai" | "local_sapi";
  voice_id: string;
  voice_style_notes: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface ContentSeries {
  id: string;
  account_id: string | null;
  title: string;
  premise: string;
  visual_style: VisualStyle;
  default_character_ids: string[];
  narrator_voice_engine: "auto" | "edge_tts" | "gemini" | "elevenlabs" | "openai" | "local_sapi";
  narrator_voice_id: string;
  tag_prefix: string;
  total_parts_planned: number;
  parts_count?: number;
  next_part_number?: number;
  created_at: string;
  updated_at: string;
}

export interface SeriesGenerationContext {
  series: ContentSeries;
  partNumber: number;
  previousParts: Array<{
    projectId: string;
    partNumber: number;
    title: string;
    hook: string;
    endingLine: string;
    status: string;
  }>;
  characters: CharacterPersona[];
}
