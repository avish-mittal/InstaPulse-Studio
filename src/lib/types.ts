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

export type VisualStyle = "cartoon_3d" | "cartoon_2d" | "anime" | "cinematic_realistic";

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
  template: "gradient_bold" | "editorial_glass" | "neon_pulse" | "split_frame";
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
