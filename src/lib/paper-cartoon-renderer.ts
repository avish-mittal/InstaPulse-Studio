import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { MEDIA_DIRS, ensureDataDirs } from "./storage";
import type {
  CartoonAction,
  CartoonBeat,
  CartoonCharacterSpec,
  CartoonEmotion,
  CartoonEnvironment,
  CartoonFx,
  CartoonHairHeadwear,
  CartoonProp,
  SceneItem,
  WordTiming,
} from "./types";

const WIDTH = 1080;
const HEIGHT = 1920;
const RENDER_WIDTH = 720;
const RENDER_HEIGHT = 1280;
const FPS = 24;
const GROUND_Y = 1525;

// Keep libvips/sharp memory footprint tiny inside constrained containers (e.g., Railway 512MB)
sharp.cache(false);
sharp.concurrency(1);

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function easeOutBack(t: number): number {
  const x = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

// Deterministic pseudo-random for paper grain & splash placement
function seededRand(seed: number): () => number {
  let s = (seed % 2147483647) || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Creates/caches a subtle 1080x1920 paper grain overlay PNG (low alpha warm paper fiber noise)
 * so every frame has the signature tactile paper-cutout cardstock look.
 */
async function ensurePaperGrainOverlay(): Promise<string> {
  ensureDataDirs();
  const grainPath = path.join(MEDIA_DIRS.temp, "paper-grain-1080x1920-v1.png");
  if (fs.existsSync(grainPath) && fs.statSync(grainPath).size > 10_000) {
    return grainPath;
  }

  // Generate 540x960 procedural grain buffer and upscale smoothly to 1080x1920
  const gw = 540;
  const gh = 960;
  const buf = Buffer.alloc(gw * gh * 4);
  const rand = seededRand(42077);
  for (let i = 0; i < gw * gh; i++) {
    const r = rand();
    const offset = i * 4;
    if (r < 0.16) {
      // Warm dark fiber speck
      buf[offset] = 48;
      buf[offset + 1] = 36;
      buf[offset + 2] = 24;
      buf[offset + 3] = Math.round(14 + rand() * 14);
    } else if (r > 0.88) {
      // Light paper fiber speck
      buf[offset] = 248;
      buf[offset + 1] = 242;
      buf[offset + 2] = 228;
      buf[offset + 3] = Math.round(12 + rand() * 14);
    } else {
      buf[offset] = 180;
      buf[offset + 1] = 165;
      buf[offset + 2] = 140;
      buf[offset + 3] = 6;
    }
  }

  await sharp(buf, { raw: { width: gw, height: gh, channels: 4 } })
    .resize(WIDTH, HEIGHT, { kernel: sharp.kernel.cubic })
    .png()
    .toFile(grainPath);

  return grainPath;
}

/**
 * Fallback/Auto-choreographer when a scene doesn't carry an explicit `cartoonBeat` from the LLM.
 */
export function inferCartoonBeatFromScene(
  scene: SceneItem,
  index: number,
  totalScenes: number
): CartoonBeat {
  if (scene.cartoonBeat && scene.cartoonBeat.characters?.length > 0) {
    return scene.cartoonBeat;
  }

  const text = `${scene.narration || ""} ${scene.visualPrompt || ""} ${scene.onScreenText || ""}`.toLowerCase();
  const isLast = index === totalScenes - 1;
  const isNearEnd = index >= Math.max(1, totalScenes - 2);

  const brightEnvs: CartoonEnvironment[] = [
    "sunset_street",
    "chai_tapri",
    "cafe_date",
    "construction_day",
    "classroom_exam",
    "gym_floor",
  ];
  let seed = 0;
  for (let i = 0; i < text.length; i++) seed = (seed * 31 + text.charCodeAt(i)) >>> 0;

  let env: CartoonEnvironment = brightEnvs[seed % brightEnvs.length];
  if (isLast && /night|raat|dark|shadow|bewafa/.test(text)) {
    env = "night_dramatic";
  } else if (/mistri|plaster|brick|deewar|painter|paint|wall/.test(text)) {
    env = "construction_day";
  } else if (/office|boss|salary|meeting|hr|manager|appraisal/.test(text)) {
    env = "office_desk";
  } else if (/chai|tapri|dost|tea|sutta|dukandar/.test(text)) {
    env = "chai_tapri";
  } else if (/gym|workout|protein|dumbbell|body|fat/.test(text)) {
    env = "gym_floor";
  } else if (/exam|school|college|teacher|class|padhai|marks/.test(text)) {
    env = "classroom_exam";
  } else if (/date|cafe|coffee|girlfriend|crush|bill/.test(text)) {
    env = "cafe_date";
  } else if (/sofa|bed|ghar|bedroom/.test(text)) {
    env = "living_room";
  }

  let wallAction: CartoonBeat["wallAction"] = "none";
  if (env === "construction_day") {
    if (/plaster/.test(text) && !/nahi/.test(text)) wallAction = "brick_to_plaster";
    else if (/rang|paint/.test(text) && !/nahi/.test(text)) wallAction = "plaster_to_yellow";
    else if (/crack|nahi|fail|galti/.test(text)) wallAction = "paint_crack_fail";
    else if (/milkar|dono/.test(text)) wallAction = "half_split";
  }

  let emotion: CartoonEmotion = "happy";
  let action: CartoonAction = "talk";
  const fx: CartoonFx[] = [];

  if (/nahi|fail|confused|kya|kyu|kaise|\?/.test(text)) {
    emotion = "confused";
    action = "head_scratch";
    fx.push("question_bubble");
  } else if (/shock|hairan|wtf|arey|choona|dhokha/.test(text)) {
    emotion = isLast ? "sad" : "shocked";
    action = isLast ? "slump_sad" : "jump_shock";
    if (/choona|dhokha/.test(text)) fx.push("handprint_choona");
    else fx.push("exclamation_bubble");
  } else if (/gussa|angry|boss|milkar|dono/.test(text)) {
    emotion = "angry";
    action = "shake_angry";
    fx.push("anger_veins");
  } else if (/paisa|money|emi|bill|salary|rupee|kharch/.test(text)) {
    emotion = "worried" as CartoonEmotion;
    emotion = "shocked";
    action = "raise_prop";
    fx.push("money_fly");
  } else {
    emotion = "happy";
    action = wallAction === "brick_to_plaster" ? "plaster_wall" : wallAction === "plaster_to_yellow" ? "paint_wall" : "walk_across";
    fx.push("sparkles");
  }

  let prop: CartoonProp = "none";
  let headwear: CartoonHairHeadwear = "short_black";
  if (/mistri|plaster/.test(text)) {
    prop = "trowel";
    headwear = "headlamp_cap";
  } else if (/painter|rang/.test(text)) {
    prop = "paint_roller";
    headwear = "yellow_cap";
  } else if (/phone|scroll|reel|message/.test(text)) {
    prop = "phone";
  } else if (/chai|tea/.test(text)) {
    prop = "chai_cup";
  } else if (/laptop|office|work/.test(text)) {
    prop = "laptop";
    headwear = "glasses";
  } else if (/money|paisa|emi|salary|bill/.test(text)) {
    prop = "money_note";
  } else if (/gym|dumbbell/.test(text)) {
    prop = "dumbbell";
  }

  const shirtPalette = ["#2563EB", "#E11D48", "#0D9488", "#D97706", "#7C3AED", "#5D7B4A"];
  const pickedShirt = shirtPalette[(seed + index) % shirtPalette.length];

  const primaryChar: CartoonCharacterSpec = {
    id: "char-1",
    skinTone: index % 2 === 0 ? "#A66B49" : "#B57853",
    shirtColor: index % 2 === 0 ? pickedShirt : "#ECEBE4",
    pantsColor: index % 2 === 0 ? "#D8CFC0" : "#2D5F91",
    shirtPattern: prop === "paint_roller" ? "paint_splatters" : "plain",
    headwear,
    prop,
    emotion,
    action,
    startX: action === "walk_across" || action === "plaster_wall" || action === "paint_wall" ? 260 : 540,
    endX: action === "walk_across" || action === "plaster_wall" || action === "paint_wall" ? 760 : 540,
    scale: 1.0,
  };

  const characters: CartoonCharacterSpec[] = [primaryChar];
  if (/dono|milkar|friend|dost|boss|two/.test(text) && !isLast) {
    primaryChar.startX = 330;
    primaryChar.endX = 330;
    characters.push({
      id: "char-2",
      skinTone: "#9C6142",
      shirtColor: "#ECEBE4",
      pantsColor: "#2D5F91",
      shirtPattern: "paint_splatters",
      headwear: "yellow_cap",
      prop: "paintbrush",
      emotion,
      action: "shake_angry",
      startX: 750,
      endX: 750,
      scale: 1.0,
    });
  } else if (isLast && env === "night_dramatic") {
    characters.push({
      id: "shadow-ex",
      shadowOnly: true,
      emotion: "deadpan",
      action: "peek_shadow",
      startX: 930,
      endX: 910,
      scale: 0.72,
    });
  }

  return {
    environment: env,
    wallAction,
    characters,
    fx,
    transitionStyle: isLast || isNearEnd ? "torn_paper_left" : "cut",
    cameraShake: isLast && fx.includes("handprint_choona"),
  };
}

function renderBrickWall(
  x0: number,
  y0: number,
  w: number,
  h: number
): string {
  const bricks: string[] = [];
  bricks.push(`<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#CBBAA5" />`);
  const brickH = 38;
  const brickW = 92;
  const gap = 7;
  const palette = ["#A84227", "#B84C2E", "#993B22", "#B2482B", "#A23E25"];
  const rows = Math.ceil(h / (brickH + gap));
  for (let r = 0; r < rows; r++) {
    const by = y0 + r * (brickH + gap);
    const offset = r % 2 === 0 ? 0 : -Math.round(brickW / 2);
    const cols = Math.ceil(w / (brickW + gap)) + 2;
    for (let c = 0; c < cols; c++) {
      const bx = x0 + offset + c * (brickW + gap);
      const col = palette[(r * 7 + c * 3) % palette.length];
      bricks.push(
        `<rect x="${bx}" y="${by}" width="${brickW}" height="${brickH}" rx="4" fill="${col}" />`
      );
    }
  }
  return `<g>${bricks.join("")}</g>`;
}

function renderEnvironment(
  env: CartoonEnvironment,
  wallAction: CartoonBeat["wallAction"],
  tLocal: number,
  sceneDur: number,
  sweepX: number
): string {
  const p = clamp(tLocal / Math.max(0.2, sceneDur), 0, 1);
  const cloudDrift = tLocal * 12;

  if (env === "night_dramatic") {
    const stars = Array.from({ length: 28 }, (_, idx) => {
      const rand = seededRand(900 + idx * 17);
      const sx = Math.round(40 + rand() * 1000);
      const sy = Math.round(50 + rand() * 980);
      const sr = 2 + Math.round(rand() * 2.5);
      const twinkle = (0.45 + 0.55 * Math.sin(tLocal * 3 + idx)).toFixed(2);
      return `<circle cx="${sx}" cy="${sy}" r="${sr}" fill="#E6EEF8" opacity="${twinkle}" />`;
    }).join("");

    const houses = [
      { x: 0, w: 120, h: 170 },
      { x: 130, w: 135, h: 210 },
      { x: 280, w: 110, h: 155 },
      { x: 690, w: 125, h: 175 },
      { x: 830, w: 115, h: 205 },
      { x: 960, w: 120, h: 165 },
    ]
      .map(
        (b) => `
      <rect x="${b.x}" y="${GROUND_Y - b.h}" width="${b.w}" height="${b.h}" fill="#071222" />
      <polygon points="${b.x - 10},${GROUND_Y - b.h} ${b.x + b.w / 2},${GROUND_Y - b.h - 55} ${b.x + b.w + 10},${GROUND_Y - b.h}" fill="#050D1A" />
      <rect x="${b.x + 26}" y="${GROUND_Y - b.h + 45}" width="24" height="32" rx="3" fill="#F2C864" opacity="0.72" />
      <rect x="${b.x + b.w - 50}" y="${GROUND_Y - b.h + 45}" width="24" height="32" rx="3" fill="#F2C864" opacity="0.55" />`
      )
      .join("");

    return `
    <defs>
      <linearGradient id="nightSky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#071224" />
        <stop offset="65%" stop-color="#132746" />
        <stop offset="100%" stop-color="#1D3659" />
      </linearGradient>
    </defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#nightSky)" />
    ${stars}
    <circle cx="540" cy="490" r="350" fill="#DDE8F8" opacity="0.06" />
    <circle cx="540" cy="490" r="275" fill="#DDE8F8" opacity="0.10" />
    <circle cx="540" cy="490" r="210" fill="#EEF3FA" opacity="0.18" />
    <circle cx="540" cy="490" r="168" fill="#F2F5FA" />
    <circle cx="485" cy="445" r="28" fill="#DCE2EB" opacity="0.65" />
    <circle cx="605" cy="525" r="36" fill="#DCE2EB" opacity="0.55" />
    <circle cx="515" cy="565" r="19" fill="#DCE2EB" opacity="0.55" />
    ${houses}
    <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="${HEIGHT - GROUND_Y}" fill="#0D192B" />
    <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="10" fill="#223757" />`;
  }

  if (env === "construction_day" || env === "sunset_street" || env === "split_comparison") {
    const isSunset = env === "sunset_street";
    const skyTop = isSunset ? "#C97542" : "#5B7D99";
    const skyBot = isSunset ? "#EBC58E" : "#C4BFA2";
    const sunColor = isSunset ? "#FFF1C2" : "#F3E5AB";

    const skyline = `
      <rect x="55" y="250" width="95" height="310" fill="#777982" opacity="0.72" />
      <rect x="170" y="290" width="85" height="270" fill="#8A898B" opacity="0.68" />
      <rect x="275" y="210" width="110" height="350" fill="#6D727D" opacity="0.74" />
      <rect x="415" y="310" width="90" height="250" fill="#8D8B86" opacity="0.64" />
      <rect x="740" y="270" width="105" height="290" fill="#7B7E84" opacity="0.72" />
      <rect x="865" y="235" width="95" height="325" fill="#676D77" opacity="0.76" />
      <rect x="975" y="300" width="80" height="260" fill="#838282" opacity="0.68" />`;

    const clouds = `
      <g opacity="0.72" transform="translate(${(cloudDrift % 120).toFixed(1)},0)">
        <ellipse cx="180" cy="180" rx="95" ry="38" fill="#EAE6D8" />
        <ellipse cx="230" cy="155" rx="65" ry="36" fill="#EAE6D8" />
        <ellipse cx="135" cy="165" rx="52" ry="30" fill="#EAE6D8" />
        <ellipse cx="670" cy="240" rx="80" ry="30" fill="#EAE6D8" />
        <ellipse cx="715" cy="222" rx="55" ry="26" fill="#EAE6D8" />
      </g>`;

    let wallSvg = "";
    const wallTop = 555;
    const wallH = GROUND_Y - wallTop;

    if (env === "construction_day") {
      if (wallAction === "brick_to_plaster") {
        const split = clamp(sweepX, 60, WIDTH - 60);
        wallSvg = `
          ${renderBrickWall(0, wallTop, WIDTH, wallH)}
          <clipPath id="plasterClip"><rect x="0" y="${wallTop}" width="${split}" height="${wallH}" /></clipPath>
          <g clip-path="url(#plasterClip)">
            <rect x="0" y="${wallTop}" width="${WIDTH}" height="${wallH}" fill="#D1C7B2" />
          </g>
          <path d="M ${split - 8} ${wallTop} L ${split + 12} ${wallTop + 180} L ${split - 6} ${wallTop + 370} L ${split + 14} ${wallTop + 560} L ${split - 4} ${wallTop + 780} L ${split + 8} ${GROUND_Y}" stroke="#B8AE98" stroke-width="14" fill="none" />`;
      } else if (wallAction === "plaster_to_yellow") {
        const split = clamp(sweepX, 60, WIDTH - 60);
        wallSvg = `
          <rect x="0" y="${wallTop}" width="${WIDTH}" height="${wallH}" fill="#D1C7B2" />
          <clipPath id="yellowClip"><rect x="0" y="${wallTop}" width="${split}" height="${wallH}" /></clipPath>
          <g clip-path="url(#yellowClip)">
            <rect x="0" y="${wallTop}" width="${WIDTH}" height="${wallH}" fill="#DDA82D" />
          </g>
          <path d="M ${split - 6} ${wallTop} L ${split + 10} ${wallTop + 210} L ${split - 8} ${wallTop + 440} L ${split + 10} ${wallTop + 700} L ${split - 4} ${GROUND_Y}" stroke="#C79221" stroke-width="12" fill="none" />`;
      } else if (wallAction === "paint_crack_fail") {
        wallSvg = `
          ${renderBrickWall(0, wallTop, WIDTH, wallH)}
          <g opacity="0.92">
            <rect x="520" y="640" width="90" height="170" rx="8" fill="#E0AB2F" />
            <rect x="615" y="690" width="110" height="220" rx="8" fill="#E0AB2F" />
            <rect x="460" y="790" width="140" height="240" rx="8" fill="#D59D24" />
            <rect x="605" y="920" width="95" height="185" rx="8" fill="#E0AB2F" />
            <path d="M 670 610 L 650 740 L 685 835 L 645 960 L 675 1090" stroke="#221912" stroke-width="5" fill="none" stroke-linecap="round" />
            <path d="M 555 740 L 620 820 L 580 940" stroke="#221912" stroke-width="4" fill="none" stroke-linecap="round" />
          </g>`;
      } else if (wallAction === "half_split") {
        wallSvg = `
          ${renderBrickWall(0, wallTop, WIDTH, wallH)}
          <rect x="0" y="${wallTop}" width="540" height="${wallH}" fill="#D1C7B2" />
          <path d="M 538 ${wallTop} L 548 ${wallTop + 180} L 532 ${wallTop + 370} L 548 ${wallTop + 570} L 534 ${wallTop + 770} L 544 ${GROUND_Y}" stroke="#B8AE98" stroke-width="10" fill="none" />`;
      } else {
        wallSvg = `<rect x="0" y="${wallTop}" width="${WIDTH}" height="${wallH}" fill="#D1C7B2" />`;
      }

      // Wall top cap + scaffolding poles + paint buckets
      wallSvg += `
        <rect x="0" y="${wallTop - 16}" width="${WIDTH}" height="22" fill="#868582" />
        <rect x="18" y="340" width="20" height="${GROUND_Y - 340}" rx="4" fill="#9A7957" stroke="#6E5238" stroke-width="2" />
        <rect x="1042" y="340" width="20" height="${GROUND_Y - 340}" rx="4" fill="#9A7957" stroke="#6E5238" stroke-width="2" />`;
    } else if (env === "split_comparison") {
      wallSvg = `
        <rect x="0" y="${wallTop}" width="540" height="${wallH}" fill="#E6DFCF" />
        <rect x="540" y="${wallTop}" width="540" height="${wallH}" fill="#1C2738" />
        <polygon points="540,${wallTop} 556,${wallTop + 160} 526,${wallTop + 330} 555,${wallTop + 510} 528,${wallTop + 700} 550,${GROUND_Y} 534,${GROUND_Y} 516,${wallTop + 700} 540,${wallTop + 510} 514,${wallTop + 330} 542,${wallTop + 160}" fill="#F6F2EA" />`;
    }

    const groundColor = isSunset ? "#644D3D" : "#7A5A42";
    const buckets =
      env === "construction_day"
        ? `
      <!-- Left Cement Bucket -->
      <polygon points="75,1520 145,1520 135,1630 85,1630" fill="#8C99A6" stroke="#2B2118" stroke-width="3" />
      <ellipse cx="110" cy="1520" rx="35" ry="10" fill="#B5C0C9" stroke="#2B2118" stroke-width="3" />
      <!-- Right Paint Bucket -->
      <polygon points="935,1545 1005,1545 995,1648 945,1648" fill="#C97828" stroke="#2B2118" stroke-width="3" />
      <ellipse cx="970" cy="1545" rx="35" ry="10" fill="#E3A530" stroke="#2B2118" stroke-width="3" />`
        : "";

    return `
    <defs>
      <linearGradient id="daySky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${skyTop}" />
        <stop offset="100%" stop-color="${skyBot}" />
      </linearGradient>
    </defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#daySky)" />
    <circle cx="835" cy="245" r="220" fill="${sunColor}" opacity="0.14" />
    <circle cx="835" cy="245" r="155" fill="${sunColor}" opacity="0.22" />
    <circle cx="835" cy="245" r="95" fill="${sunColor}" opacity="0.48" />
    ${clouds}
    ${skyline}
    ${wallSvg}
    <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="${HEIGHT - GROUND_Y}" fill="${groundColor}" />
    <ellipse cx="290" cy="1690" rx="220" ry="65" fill="#5D412E" opacity="0.32" />
    <ellipse cx="780" cy="1750" rx="240" ry="70" fill="#5D412E" opacity="0.28" />
    ${buckets}`;
  }

  // Indoor & lifestyle 2D flat environments
  if (env === "office_desk") {
    return `
      <rect width="${WIDTH}" height="${HEIGHT}" fill="#DDD5C2" />
      <!-- Window -->
      <rect x="120" y="210" width="440" height="390" rx="12" fill="#8FB4CC" stroke="#5A4B3C" stroke-width="14" />
      <ellipse cx="260" cy="340" rx="70" ry="26" fill="#F2F0E6" opacity="0.85" />
      <rect x="332" y="210" width="12" height="390" fill="#5A4B3C" />
      <rect x="120" y="395" width="440" height="12" fill="#5A4B3C" />
      <!-- Wall Clock -->
      <circle cx="820" cy="320" r="88" fill="#F6F2EA" stroke="#3D352E" stroke-width="10" />
      <line x1="820" y1="320" x2="820" y2="265" stroke="#3D352E" stroke-width="7" stroke-linecap="round" />
      <line x1="820" y1="320" x2="865" y2="335" stroke="#C91D1D" stroke-width="5" stroke-linecap="round" />
      <!-- Floor & Desk -->
      <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="${HEIGHT - GROUND_Y}" fill="#6F5B4B" />
      <rect x="680" y="1280" width="350" height="35" rx="8" fill="#8D613E" stroke="#2B2118" stroke-width="3" />
      <rect x="720" y="1315" width="24" height="215" fill="#6E492B" />
      <rect x="965" y="1315" width="24" height="215" fill="#6E492B" />
      <polygon points="750,1280 860,1280 885,1205 775,1205" fill="#3B424D" stroke="#2B2118" stroke-width="3" />
      <rect x="915" y="1235" width="38" height="45" rx="6" fill="#F2EFE8" stroke="#2B2118" stroke-width="3" />`;
  }

  if (env === "chai_tapri") {
    return `
      <rect width="${WIDTH}" height="${HEIGHT}" fill="#DF9B5C" />
      <rect x="0" y="650" width="${WIDTH}" height="${GROUND_Y - 650}" fill="#C7B69B" />
      <!-- Striped Tapri Awning -->
      <rect x="80" y="370" width="920" height="110" rx="10" fill="#C93228" stroke="#2B2118" stroke-width="4" />
      <rect x="190" y="370" width="110" height="110" fill="#F5EFE2" />
      <rect x="410" y="370" width="110" height="110" fill="#F5EFE2" />
      <rect x="630" y="370" width="110" height="110" fill="#F5EFE2" />
      <rect x="850" y="370" width="110" height="110" fill="#F5EFE2" />
      <!-- Counter -->
      <rect x="140" y="1250" width="800" height="275" rx="8" fill="#7D5234" stroke="#2B2118" stroke-width="4" />
      <rect x="120" y="1225" width="840" height="36" rx="6" fill="#9A6844" stroke="#2B2118" stroke-width="4" />
      <!-- Kettle & Chai Glasses -->
      <ellipse cx="260" cy="1185" rx="45" ry="42" fill="#B5BCC4" stroke="#2B2118" stroke-width="3" />
      <path d="M ${250 + Math.sin(tLocal * 4) * 5} 1125 Q 260 1090 250 1060" stroke="#FFF8EE" stroke-width="5" fill="none" opacity="0.65" />
      <rect x="760" y="1180" width="32" height="44" rx="4" fill="#B87032" stroke="#2B2118" stroke-width="3" />
      <rect x="815" y="1180" width="32" height="44" rx="4" fill="#B87032" stroke="#2B2118" stroke-width="3" />
      <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="${HEIGHT - GROUND_Y}" fill="#5F4A3B" />`;
  }

  if (env === "gym_floor") {
    return `
      <rect width="${WIDTH}" height="${HEIGHT}" fill="#324154" />
      <rect x="110" y="260" width="860" height="860" rx="12" fill="#465970" stroke="#212B38" stroke-width="14" />
      <line x1="170" y1="360" x2="380" y2="570" stroke="#7B93B0" stroke-width="14" opacity="0.28" stroke-linecap="round" />
      <line x1="230" y1="350" x2="360" y2="480" stroke="#7B93B0" stroke-width="8" opacity="0.24" stroke-linecap="round" />
      <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="${HEIGHT - GROUND_Y}" fill="#1E222A" />
      <rect x="110" y="1430" width="230" height="95" rx="8" fill="#2A303B" stroke="#14171D" stroke-width="3" />`;
  }

  if (env === "classroom_exam") {
    return `
      <rect width="${WIDTH}" height="${HEIGHT}" fill="#E3DAC3" />
      <rect x="110" y="250" width="860" height="540" rx="10" fill="#28523A" stroke="#7E5738" stroke-width="18" />
      <text x="540" y="420" text-anchor="middle" font-family="Bahnschrift, Arial, sans-serif" font-size="52" font-weight="700" fill="#E8EFEA" opacity="0.72">EXAM = 100% TENSION</text>
      <text x="540" y="510" text-anchor="middle" font-family="Bahnschrift, Arial, sans-serif" font-size="40" fill="#E8EFEA" opacity="0.5">2 + 2 = ???</text>
      <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="${HEIGHT - GROUND_Y}" fill="#7D5C43" />`;
  }

  if (env === "cafe_date") {
    return `
      <rect width="${WIDTH}" height="${HEIGHT}" fill="#D6B59C" />
      <line x1="280" y1="0" x2="280" y2="260" stroke="#362C25" stroke-width="6" />
      <polygon points="220,260 340,260 315,205 245,205" fill="#F2C96B" stroke="#2B2118" stroke-width="3" />
      <line x1="800" y1="0" x2="800" y2="260" stroke="#362C25" stroke-width="6" />
      <polygon points="740,260 860,260 835,205 765,205" fill="#F2C96B" stroke="#2B2118" stroke-width="3" />
      <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="${HEIGHT - GROUND_Y}" fill="#6E4E3B" />
      <rect x="380" y="1280" width="320" height="24" rx="8" fill="#8C593A" stroke="#2B2118" stroke-width="3" />
      <rect x="526" y="1304" width="28" height="225" fill="#473327" />`;
  }

  // Default: living_room
  return `
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#E2D5BE" />
    <rect x="140" y="250" width="340" height="340" rx="12" fill="#8EB0CA" stroke="#5E4A39" stroke-width="14" />
    <ellipse cx="260" cy="370" rx="60" ry="24" fill="#F4F1E8" opacity="0.82" />
    <rect x="580" y="280" width="350" height="250" rx="12" fill="#C9A882" stroke="#5E4A39" stroke-width="10" />
    <rect x="0" y="${GROUND_Y}" width="${WIDTH}" height="${HEIGHT - GROUND_Y}" fill="#7A5A42" />
    <ellipse cx="540" cy="1675" rx="340" ry="70" fill="#B55242" opacity="0.65" />`;
}

function renderProp(prop: CartoonProp | undefined): string {
  if (!prop || prop === "none") return "";
  switch (prop) {
    case "trowel":
      return `
        <g transform="translate(0,-12)">
          <rect x="-8" y="-18" width="16" height="32" rx="6" fill="#7D4E2D" stroke="#2B2118" stroke-width="3" />
          <rect x="-42" y="-32" width="84" height="18" rx="6" fill="#CBD4DC" stroke="#2B2118" stroke-width="3" />
        </g>`;
    case "paint_roller":
      return `
        <g transform="translate(10,-16)">
          <rect x="-10" y="-12" width="18" height="44" rx="6" fill="#5A3C28" stroke="#2B2118" stroke-width="3" />
          <path d="M 0 -12 L 0 -34 L 46 -34" stroke="#363B42" stroke-width="7" fill="none" stroke-linecap="round" />
          <rect x="12" y="-58" width="110" height="44" rx="14" fill="#E3AA2E" stroke="#2B2118" stroke-width="3" />
        </g>`;
    case "paintbrush":
      return `
        <g transform="translate(0,-10)">
          <rect x="-9" y="-12" width="18" height="58" rx="6" fill="#8B5A34" stroke="#2B2118" stroke-width="3" />
          <rect x="-14" y="-34" width="28" height="24" rx="4" fill="#C5CCD4" stroke="#2B2118" stroke-width="3" />
          <path d="M -18 -34 L 18 -34 L 15 -72 Q 0 -84 -15 -72 Z" fill="#D93629" stroke="#2B2118" stroke-width="3" />
        </g>`;
    case "phone":
      return `<rect x="-20" y="-42" width="40" height="72" rx="8" fill="#1F242D" stroke="#0F1115" stroke-width="3" />
              <rect x="-14" y="-33" width="28" height="50" rx="4" fill="#65B8F5" />`;
    case "chai_cup":
      return `<rect x="-18" y="-26" width="36" height="42" rx="6" fill="#C97435" stroke="#2B2118" stroke-width="3" />
              <path d="M -12 -32 Q 0 -54 -8 -70" stroke="#FFF7EC" stroke-width="4" fill="none" opacity="0.7" />`;
    case "money_note":
      return `<rect x="-36" y="-22" width="72" height="40" rx="5" fill="#4BA35C" stroke="#2B2118" stroke-width="3" />
              <circle cx="0" cy="-2" r="10" fill="#8CD499" />
              <text x="0" y="4" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" font-weight="900" fill="#1E5229">₹</text>`;
    case "dumbbell":
      return `<rect x="-44" y="-8" width="88" height="16" rx="6" fill="#8A94A0" stroke="#2B2118" stroke-width="3" />
              <rect x="-52" y="-24" width="18" height="48" rx="5" fill="#2C323B" stroke="#111" stroke-width="3" />
              <rect x="34" y="-24" width="18" height="48" rx="5" fill="#2C323B" stroke="#111" stroke-width="3" />`;
    case "book":
      return `<rect x="-28" y="-36" width="56" height="68" rx="6" fill="#3B6DA8" stroke="#2B2118" stroke-width="3" />
              <rect x="-18" y="-24" width="36" height="14" rx="2" fill="#F2EFE7" />`;
    case "clipboard":
      return `<rect x="-26" y="-40" width="52" height="72" rx="6" fill="#9E6E44" stroke="#2B2118" stroke-width="3" />
              <rect x="-20" y="-30" width="40" height="54" rx="3" fill="#F6F2EA" />`;
    case "laptop":
      return `<rect x="-38" y="-32" width="76" height="48" rx="6" fill="#3A424E" stroke="#111" stroke-width="3" />`;
    case "bag":
      return `<rect x="-26" y="-12" width="52" height="48" rx="8" fill="#B54935" stroke="#2B2118" stroke-width="3" />`;
  }
}

function renderCharacter(
  spec: CartoonCharacterSpec,
  tLocal: number,
  sceneDur: number,
  charIdx: number
): string {
  const p = clamp(tLocal / Math.max(0.2, sceneDur), 0, 1);
  const startX = spec.startX ?? 540;
  const endX = spec.endX ?? startX;
  const moveProgress = easeOutCubic(clamp(p / 0.85, 0, 1));
  let cx = lerp(startX, endX, moveProgress);
  const scale = spec.scale ?? 1.0;

  if (spec.shadowOnly) {
    // Distant mysterious silhouette figure (like in night twist scene)
    const peekBob = Math.sin(tLocal * 2.4) * 4;
    return `
      <g transform="translate(${cx.toFixed(1)}, ${(GROUND_Y + peekBob).toFixed(1)}) scale(${scale})">
        <rect x="-26" y="-130" width="22" height="120" rx="10" fill="#0E1520" />
        <rect x="4" y="-130" width="22" height="120" rx="10" fill="#0E1520" />
        <rect x="-42" y="-275" width="84" height="155" rx="28" fill="#101826" />
        <circle cx="0" cy="-325" r="44" fill="#101826" />
        <circle cx="-15" cy="-330" r="8" fill="#F5F7FA" />
        <circle cx="15" cy="-330" r="8" fill="#F5F7FA" />
        <circle cx="-15" cy="-330" r="3.5" fill="#0B111A" />
        <circle cx="15" cy="-330" r="3.5" fill="#0B111A" />
      </g>`;
  }

  const action = spec.action || "talk";
  const emotion = spec.emotion || "happy";
  const skin = spec.skinTone || "#A86E4B";
  const shirt = spec.shirtColor || "#5B7B48";
  const pants = spec.pantsColor || "#D6CEC0";

  const isWalking =
    action === "walk_in" ||
    action === "walk_across" ||
    action === "plaster_wall" ||
    action === "paint_wall";
  const walkSpeed = isWalking && Math.abs(endX - startX) > 20 && p < 0.85 ? Math.sin(tLocal * 10) : 0;
  const bodyBob =
    action === "jump_shock"
      ? -Math.abs(Math.sin(clamp(p * 3, 0, Math.PI))) * 34
      : action === "shake_angry"
      ? Math.sin(tLocal * 36) * 4
      : Math.abs(walkSpeed) * -5;
  if (action === "shake_angry") {
    cx += Math.sin(tLocal * 42) * 5;
  }

  const leftLegRot = walkSpeed * 16;
  const rightLegRot = -walkSpeed * 16;

  // Arm angles
  let leftArmRot = 12 + Math.sin(tLocal * 3.5 + charIdx) * 4;
  let rightArmRot = -14 - Math.sin(tLocal * 3.5 + charIdx) * 4;
  if (action === "plaster_wall" || action === "paint_wall") {
    rightArmRot = -112 + Math.sin(tLocal * 8) * 18;
    leftArmRot = 16;
  } else if (action === "head_scratch") {
    leftArmRot = 135 + Math.sin(tLocal * 6) * 8;
    rightArmRot = -115 + Math.sin(tLocal * 4) * 6;
  } else if (action === "raise_prop") {
    rightArmRot = -128 + Math.sin(tLocal * 5) * 10;
  } else if (action === "shake_angry") {
    leftArmRot = 24 + Math.sin(tLocal * 22) * 8;
    rightArmRot = -24 - Math.sin(tLocal * 22) * 8;
  } else if (action === "jump_shock") {
    leftArmRot = 120;
    rightArmRot = -120;
  } else if (action === "slump_sad") {
    leftArmRot = 6;
    rightArmRot = -6;
  }

  // Blinking every 3.1s
  const blinkPhase = (tLocal + charIdx * 1.3) % 3.1;
  const isBlinking = blinkPhase > 2.96;

  // Shirt details
  let shirtDetails = "";
  if (spec.shirtPattern === "paint_splatters") {
    shirtDetails = `
      <circle cx="-38" cy="-290" r="9" fill="#D93B2B" />
      <circle cx="42" cy="-315" r="7" fill="#2A6AC2" />
      <circle cx="28" cy="-245" r="8" fill="#EBB42D" />
      <circle cx="-25" cy="-220" r="6" fill="#3B9B54" />`;
  } else if (spec.shirtPattern === "tie") {
    shirtDetails = `<polygon points="-10,-372 10,-372 14,-265 0,-245 -14,-265" fill="#B8292F" stroke="#2B2118" stroke-width="2" />`;
  } else if (spec.shirtPattern === "apron") {
    shirtDetails = `<rect x="-54" y="-330" width="108" height="145" rx="12" fill="#F2EDE2" stroke="#2B2118" stroke-width="3" />`;
  } else {
    shirtDetails = `
      <path d="M -22 -375 L 0 -345 L 22 -375" fill="none" stroke="#2B2118" stroke-width="3" />
      <line x1="0" y1="-345" x2="0" y2="-285" stroke="#2B2118" stroke-width="2.5" />`;
  }

  // Headwear / Hair
  let headTop = "";
  const hw = spec.headwear || "short_black";
  if (hw === "headlamp_cap") {
    headTop = `
      <path d="M -76 -484 A 78 68 0 0 1 76 -484 Z" fill="#F2EFE8" stroke="#2B2118" stroke-width="3" />
      <rect x="-76" y="-492" width="152" height="12" rx="5" fill="#C9332A" stroke="#2B2118" stroke-width="2" />
      <circle cx="-48" cy="-496" r="20" fill="#FFFFFF" stroke="#2B2118" stroke-width="3" />`;
  } else if (hw === "yellow_cap") {
    headTop = `
      <path d="M -76 -488 A 76 68 0 0 1 76 -488 Z" fill="#EBBA2E" stroke="#2B2118" stroke-width="3" />
      <path d="M -82 -488 Q 0 -512 92 -486 L 76 -474 Q 0 -486 -82 -478 Z" fill="#DDA11E" stroke="#2B2118" stroke-width="3" />`;
  } else if (hw === "red_cap") {
    headTop = `
      <path d="M -76 -488 A 76 68 0 0 1 76 -488 Z" fill="#D4332C" stroke="#2B2118" stroke-width="3" />
      <path d="M -82 -488 Q 0 -512 92 -486 L 76 -474 Q 0 -486 -82 -478 Z" fill="#B0251F" stroke="#2B2118" stroke-width="3" />`;
  } else if (hw === "bald_white_side") {
    headTop = `
      <ellipse cx="-72" cy="-465" rx="14" ry="26" fill="#E8E4DA" stroke="#2B2118" stroke-width="2" />
      <ellipse cx="72" cy="-465" rx="14" ry="26" fill="#E8E4DA" stroke="#2B2118" stroke-width="2" />`;
  } else if (hw === "spiky_black") {
    headTop = `
      <path d="M -76 -465 L -65 -530 L -32 -505 L 0 -545 L 34 -505 L 68 -530 L 76 -465 Q 0 -490 -76 -465 Z" fill="#1F2127" stroke="#111" stroke-width="3" />`;
  } else if (hw === "ponytail") {
    headTop = `
      <path d="M -78 -460 A 78 76 0 0 1 78 -460 Q 0 -492 -78 -460 Z" fill="#1F2127" />
      <ellipse cx="-82" cy="-440" rx="22" ry="44" fill="#1F2127" />`;
  } else {
    headTop = `<path d="M -76 -466 A 76 70 0 0 1 76 -466 Q 0 -490 -76 -466 Z" fill="#1F2127" />`;
  }

  const glassesSvg =
    hw === "glasses"
      ? `<circle cx="-26" cy="-450" r="22" fill="none" stroke="#1F2127" stroke-width="5" />
         <circle cx="26" cy="-450" r="22" fill="none" stroke="#1F2127" stroke-width="5" />
         <line x1="-4" y1="-450" x2="4" y2="-450" stroke="#1F2127" stroke-width="5" />`
      : "";

  const beardSvg =
    hw === "beard"
      ? `<path d="M -52 -420 Q 0 -370 52 -420 L 42 -395 Q 0 -362 -42 -395 Z" fill="#23252C" opacity="0.88" />`
      : "";

  // Facial expressions
  let browsSvg = "";
  let mouthSvg = "";
  const pupilDx = emotion === "confused" ? 4 : action === "plaster_wall" || action === "paint_wall" ? 5 : 0;

  if (emotion === "happy" || emotion === "smug") {
    browsSvg = `
      <path d="M -42 -482 Q -26 -492 -12 -482" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M 12 -482 Q 26 -492 42 -482" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />`;
    mouthSvg =
      emotion === "smug"
        ? `<path d="M -20 -408 Q 5 -396 26 -414" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />`
        : `<path d="M -24 -412 Q 0 -390 24 -412" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />`;
  } else if (emotion === "angry") {
    browsSvg = `
      <line x1="-44" y1="-486" x2="-10" y2="-470" stroke="#1A1613" stroke-width="8" stroke-linecap="round" />
      <line x1="44" y1="-486" x2="10" y2="-470" stroke="#1A1613" stroke-width="8" stroke-linecap="round" />`;
    mouthSvg = `<path d="M -22 -402 Q 0 -416 22 -402" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />`;
  } else if (emotion === "confused") {
    browsSvg = `
      <path d="M -42 -476 Q -26 -490 -10 -482" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M 10 -482 Q 26 -490 42 -476" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />`;
    mouthSvg = `<path d="M -18 -402 Q 0 -414 18 -402" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />`;
  } else if (emotion === "shocked") {
    browsSvg = `
      <path d="M -42 -492 Q -26 -504 -12 -492" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M 12 -492 Q 26 -504 42 -492" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />`;
    mouthSvg = `<ellipse cx="0" cy="-404" rx="15" ry="20" fill="#2A1412" stroke="#1F1C18" stroke-width="4" />`;
  } else if (emotion === "sad") {
    browsSvg = `
      <line x1="-42" y1="-474" x2="-12" y2="-486" stroke="#1A1613" stroke-width="6" stroke-linecap="round" />
      <line x1="42" y1="-474" x2="12" y2="-486" stroke="#1A1613" stroke-width="6" stroke-linecap="round" />`;
    mouthSvg = `<path d="M -22 -398 Q 0 -418 22 -398" stroke="#1F1C18" stroke-width="6" fill="none" stroke-linecap="round" />`;
  } else {
    browsSvg = `
      <line x1="-40" y1="-478" x2="-12" y2="-478" stroke="#1A1613" stroke-width="6" stroke-linecap="round" />
      <line x1="12" y1="-478" x2="40" y2="-478" stroke="#1A1613" stroke-width="6" stroke-linecap="round" />`;
    mouthSvg = `<line x1="-18" y1="-404" x2="18" y2="-404" stroke="#1F1C18" stroke-width="6" stroke-linecap="round" />`;
  }

  const eyesSvg = isBlinking
    ? `<line x1="-40" y1="-450" x2="-12" y2="-450" stroke="#1F1C18" stroke-width="5" stroke-linecap="round" />
       <line x1="12" y1="-450" x2="40" y2="-450" stroke="#1F1C18" stroke-width="5" stroke-linecap="round" />`
    : `<circle cx="-26" cy="-450" r="17" fill="#FFFFFF" stroke="#2B2118" stroke-width="2" />
       <circle cx="26" cy="-450" r="17" fill="#FFFFFF" stroke="#2B2118" stroke-width="2" />
       <circle cx="${-25 + pupilDx}" cy="-450" r="9" fill="#18181B" />
       <circle cx="${27 + pupilDx}" cy="-450" r="9" fill="#18181B" />
       <circle cx="${-28 + pupilDx}" cy="-453" r="2.8" fill="#FFFFFF" />
       <circle cx="${24 + pupilDx}" cy="-453" r="2.8" fill="#FFFFFF" />`;

  return `
    <g transform="translate(${cx.toFixed(1)}, ${(GROUND_Y + bodyBob).toFixed(1)}) scale(${scale})">
      <!-- Shadow on ground -->
      <ellipse cx="0" cy="8" rx="95" ry="18" fill="#000000" opacity="0.22" />

      <!-- Left Leg -->
      <g transform="translate(-32,-170) rotate(${leftLegRot.toFixed(1)})">
        <rect x="-22" y="0" width="44" height="150" rx="18" fill="${pants}" stroke="#2B2118" stroke-width="3" />
        <ellipse cx="-4" cy="156" rx="34" ry="16" fill="#3C291C" stroke="#1E140E" stroke-width="3" />
      </g>

      <!-- Right Leg -->
      <g transform="translate(32,-170) rotate(${rightLegRot.toFixed(1)})">
        <rect x="-22" y="0" width="44" height="150" rx="18" fill="${pants}" stroke="#2B2118" stroke-width="3" />
        <ellipse cx="4" cy="156" rx="34" ry="16" fill="#3C291C" stroke="#1E140E" stroke-width="3" />
      </g>

      <!-- Left Arm -->
      <g transform="translate(-74,-342) rotate(${leftArmRot.toFixed(1)})">
        <rect x="-17" y="0" width="34" height="145" rx="17" fill="${shirt}" stroke="#2B2118" stroke-width="3" />
        <circle cx="0" cy="148" r="18" fill="${skin}" stroke="#2B2118" stroke-width="3" />
      </g>

      <!-- Torso -->
      <rect x="-82" y="-375" width="164" height="225" rx="44" fill="${shirt}" stroke="#2B2118" stroke-width="3.5" />
      ${shirtDetails}

      <!-- Right Arm + Prop -->
      <g transform="translate(74,-342) rotate(${rightArmRot.toFixed(1)})">
        <rect x="-17" y="0" width="34" height="145" rx="17" fill="${shirt}" stroke="#2B2118" stroke-width="3" />
        <circle cx="0" cy="148" r="18" fill="${skin}" stroke="#2B2118" stroke-width="3" />
        <g transform="translate(0, 152) rotate(${(-rightArmRot).toFixed(1)})">
          ${renderProp(spec.prop)}
        </g>
      </g>

      <!-- Neck -->
      <rect x="-22" y="-402" width="44" height="36" rx="12" fill="${skin}" />

      <!-- Ears -->
      <circle cx="-78" cy="-450" r="16" fill="${skin}" stroke="#2B2118" stroke-width="2.5" />
      <circle cx="78" cy="-450" r="16" fill="${skin}" stroke="#2B2118" stroke-width="2.5" />

      <!-- Head -->
      <circle cx="0" cy="-452" r="78" fill="${skin}" stroke="#2B2118" stroke-width="3.5" />
      ${beardSvg}
      ${headTop}
      ${eyesSvg}
      ${glassesSvg}
      ${browsSvg}
      ${mouthSvg}
    </g>`;
}

function renderFxLayer(
  fxList: CartoonFx[] | undefined,
  tLocal: number,
  primaryCharX: number
): string {
  if (!fxList || fxList.length === 0) return "";
  const parts: string[] = [];

  if (fxList.includes("paint_splashes")) {
    const splashes = [
      { x: 185, y: 800, color: "#D93A2B", r: 78, delay: 0.08 },
      { x: 895, y: 760, color: "#2764BC", r: 84, delay: 0.16 },
      { x: 165, y: 1120, color: "#EBB634", r: 72, delay: 0.24 },
      { x: 910, y: 1090, color: "#7B45A8", r: 75, delay: 0.32 },
      { x: 540, y: 1210, color: "#D93A2B", r: 44, delay: 0.4 },
    ];
    for (const sp of splashes) {
      const s = easeOutBack((tLocal - sp.delay) / 0.28);
      if (s <= 0.02) continue;
      parts.push(`
        <g transform="translate(${sp.x},${sp.y}) scale(${s.toFixed(3)})">
          <path d="M 0 ${-sp.r} L ${sp.r * 0.28} ${-sp.r * 0.34} L ${sp.r * 0.88} ${-sp.r * 0.52} L ${sp.r * 0.42} 0 L ${sp.r * 0.92} ${sp.r * 0.46} L ${sp.r * 0.28} ${sp.r * 0.36} L 0 ${sp.r} L ${-sp.r * 0.28} ${sp.r * 0.36} L ${-sp.r * 0.92} ${sp.r * 0.46} L ${-sp.r * 0.42} 0 L ${-sp.r * 0.88} ${-sp.r * 0.52} L ${-sp.r * 0.28} ${-sp.r * 0.34} Z" fill="${sp.color}" opacity="0.92" />
        </g>`);
    }
  }

  if (fxList.includes("question_bubble")) {
    const s = easeOutBack((tLocal - 0.15) / 0.28);
    if (s > 0.02) {
      const bx = clamp(primaryCharX + 145, 220, 890);
      parts.push(`
        <g transform="translate(${bx}, 885) scale(${s.toFixed(3)})">
          <circle cx="0" cy="0" r="64" fill="#F8F5EE" stroke="#221C16" stroke-width="5" />
          <polygon points="-38,48 -58,82 -14,56" fill="#F8F5EE" stroke="#221C16" stroke-width="5" />
          <circle cx="0" cy="0" r="59" fill="#F8F5EE" />
          <text x="0" y="28" text-anchor="middle" font-family="Arial Black, Impact, sans-serif" font-size="88" font-weight="900" fill="#C92222">?</text>
        </g>`);
    }
  }

  if (fxList.includes("exclamation_bubble")) {
    const s = easeOutBack((tLocal - 0.12) / 0.25);
    if (s > 0.02) {
      const bx = clamp(primaryCharX + 145, 220, 890);
      parts.push(`
        <g transform="translate(${bx}, 885) scale(${s.toFixed(3)})">
          <circle cx="0" cy="0" r="62" fill="#FFF7D6" stroke="#221C16" stroke-width="5" />
          <text x="0" y="28" text-anchor="middle" font-family="Arial Black, Impact, sans-serif" font-size="88" font-weight="900" fill="#D42222">!</text>
        </g>`);
    }
  }

  if (fxList.includes("sparkles")) {
    const pts = [
      { x: 260, y: 740, ph: 0 },
      { x: 760, y: 790, ph: 1.4 },
      { x: 640, y: 1020, ph: 2.3 },
      { x: 380, y: 980, ph: 0.7 },
    ];
    for (const pt of pts) {
      const sc = 0.55 + 0.45 * Math.sin(tLocal * 5.5 + pt.ph);
      parts.push(`
        <g transform="translate(${pt.x},${pt.y}) scale(${sc.toFixed(2)})">
          <path d="M 0 -22 L 5 -5 L 22 0 L 5 5 L 0 22 L -5 5 L -22 0 L -5 -5 Z" fill="#FFF5C8" />
        </g>`);
    }
  }

  if (fxList.includes("money_fly")) {
    for (let i = 0; i < 4; i++) {
      const mx = 240 + i * 190 + Math.sin(tLocal * 3 + i) * 28;
      const my = 960 - ((tLocal * 130 + i * 110) % 360);
      const rot = Math.sin(tLocal * 4 + i) * 18;
      parts.push(`
        <g transform="translate(${mx.toFixed(1)}, ${my.toFixed(1)}) rotate(${rot.toFixed(1)})">
          <rect x="-34" y="-18" width="68" height="36" rx="4" fill="#4BA35C" stroke="#2B2118" stroke-width="2.5" />
          <text x="0" y="7" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" font-weight="900" fill="#184722">₹</text>
        </g>`);
    }
  }

  if (fxList.includes("heart_break")) {
    const s = easeOutBack((tLocal - 0.1) / 0.3);
    const sep = clamp((tLocal - 0.35) * 30, 0, 18);
    if (s > 0.02) {
      parts.push(`
        <g transform="translate(540, 860) scale(${s.toFixed(3)})">
          <path d="M ${-sep} -10 C -35 -55, -85 -35, -75 15 C -65 55, ${-sep} 85, ${-sep} 95 L ${-sep - 8} 45 L ${-sep + 10} 20 Z" fill="#D92B38" stroke="#2B2118" stroke-width="4" />
          <path d="M ${sep} -10 C 35 -55, 85 -35, 75 15 C 65 55, ${sep} 85, ${sep} 95 L ${sep + 8} 45 L ${sep - 10} 20 Z" fill="#D92B38" stroke="#2B2118" stroke-width="4" />
        </g>`);
    }
  }

  if (fxList.includes("handprint_choona")) {
    const s = easeOutBack((tLocal - 0.12) / 0.22);
    const drip = clamp((tLocal - 0.25) * 90, 0, 110);
    if (s > 0.02) {
      parts.push(`
        <g transform="translate(${primaryCharX.toFixed(1)}, 1215) scale(${(s * 0.92).toFixed(3)})">
          <!-- White Choona Handprint + Drips -->
          <rect x="-52" y="-18" width="104" height="106" rx="28" fill="#F2EFE8" />
          <rect x="-56" y="-110" width="22" height="98" rx="11" fill="#F2EFE8" />
          <rect x="-26" y="-128" width="22" height="116" rx="11" fill="#F2EFE8" />
          <rect x="4" y="-124" width="22" height="112" rx="11" fill="#F2EFE8" />
          <rect x="34" y="-102" width="20" height="90" rx="10" fill="#F2EFE8" />
          <rect x="-92" y="-22" width="46" height="22" rx="11" transform="rotate(-35 -70 -10)" fill="#F2EFE8" />
          <!-- Drips -->
          <rect x="-36" y="75" width="12" height="${22 + drip * 0.7}" rx="6" fill="#F2EFE8" />
          <rect x="14" y="75" width="14" height="${30 + drip}" rx="7" fill="#F2EFE8" />
          <rect x="44" y="65" width="10" height="${16 + drip * 0.5}" rx="5" fill="#F2EFE8" />
          <circle cx="-115" cy="-40" r="10" fill="#F2EFE8" />
          <circle cx="110" cy="-25" r="12" fill="#F2EFE8" />
          <circle cx="95" cy="55" r="8" fill="#F2EFE8" />
        </g>`);
    }
  }

  if (fxList.includes("anger_veins")) {
    const pulse = 0.9 + 0.15 * Math.sin(tLocal * 18);
    parts.push(`
      <g transform="translate(${(primaryCharX + 95).toFixed(1)}, 970) scale(${pulse.toFixed(2)})" stroke="#DC2626" stroke-width="6" fill="none" stroke-linecap="round">
        <path d="M -18 -6 Q -6 -6 -6 -18" />
        <path d="M 18 -6 Q 6 -6 6 -18" />
        <path d="M -18 6 Q -6 6 -6 18" />
        <path d="M 18 6 Q 6 6 6 18" />
      </g>`);
  }

  if (fxList.includes("sweat_drops")) {
    const dropY = 980 + ((tLocal * 90) % 45);
    parts.push(`
      <path d="M ${primaryCharX - 95} ${dropY} C ${primaryCharX - 105} ${dropY + 20}, ${primaryCharX - 85} ${dropY + 20}, ${primaryCharX - 95} ${dropY} Z" fill="#67C2F5" stroke="#1E3A5F" stroke-width="2" />`);
  }

  return `<g>${parts.join("")}</g>`;
}

interface SubtitleChunk {
  startSec: number;
  endSec: number;
  words: string[];
  activeWordIdx: number;
  tiltDeg: number;
}

function buildSubtitleEvents(
  scenes: SceneItem[],
  wordTimings: WordTiming[],
  totalDur: number,
  wordsPerChunk = 3
): SubtitleChunk[] {
  const chunks: SubtitleChunk[] = [];
  const tilts = [-1.4, 1.1, -0.9, 1.3, -1.2];

  const cleanWord = (w: string) => w.replace(/[.,!?;:]+$/g, "").trim();

  if (wordTimings.length > 0) {
    const step = clamp(wordsPerChunk, 2, 4);
    const groups: WordTiming[][] = [];
    let cur: WordTiming[] = [];
    for (const wt of wordTimings) {
      if (
        cur.length > 0 &&
        wt.sceneIndex !== undefined &&
        cur[0].sceneIndex !== undefined &&
        wt.sceneIndex !== cur[0].sceneIndex
      ) {
        groups.push(cur);
        cur = [];
      }
      cur.push(wt);
      const endsSentence = /[.!?]$/.test(wt.word.trim());
      if (cur.length >= step || endsSentence) {
        groups.push(cur);
        cur = [];
      }
    }
    if (cur.length > 0) groups.push(cur);

    let chunkNum = 0;
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const group = groups[gIdx];
      const nextGroupFirst = groups[gIdx + 1]?.[0];
      const tiltDeg = tilts[chunkNum % tilts.length];
      chunkNum++;
      const displayWords = group.map((g) => cleanWord(g.word).toUpperCase()).filter(Boolean);
      if (displayWords.length === 0) continue;

      for (let activeIdx = 0; activeIdx < group.length; activeIdx++) {
        const w = group[activeIdx];
        const nextInSameGroup = group[activeIdx + 1];
        const nextW = nextInSameGroup || nextGroupFirst;
        const sameSceneNext =
          Boolean(nextInSameGroup) ||
          (Boolean(nextGroupFirst) &&
            (nextGroupFirst!.sceneIndex === undefined ||
              w.sceneIndex === undefined ||
              nextGroupFirst!.sceneIndex === w.sceneIndex));
        const maxTail = sameSceneNext ? 0.18 : 0.10;
        const startSec = w.startSec;
        const endSec = nextW
          ? Math.max(startSec + 0.08, Math.min(nextW.startSec, w.endSec + maxTail))
          : Math.max(startSec + 0.15, Math.min(totalDur, w.endSec + 0.14));
        chunks.push({
          startSec,
          endSec,
          words: displayWords,
          activeWordIdx: activeIdx,
          tiltDeg,
        });
      }
    }
    return chunks;
  }

  // Fallback from scene narrations
  const rawTotal = scenes.reduce((a, s) => a + Math.max(1, s.durationSec || 3), 0) || 1;
  const scale = totalDur > 0 ? totalDur / rawTotal : 1;
  let cursor = 0;
  let chunkNum = 0;
  for (const sc of scenes) {
    const sDur = Math.max(1, (sc.durationSec || 3) * scale);
    const words = (sc.narration || "").trim().split(/\s+/).filter(Boolean);
    const step = clamp(wordsPerChunk, 2, 4);
    const numChunks = Math.max(1, Math.ceil(words.length / step));
    const cDur = sDur / numChunks;
    for (let i = 0; i < words.length; i += step) {
      const group = words.slice(i, i + step).map((w) => cleanWord(w).toUpperCase()).filter(Boolean);
      const tiltDeg = tilts[chunkNum % tilts.length];
      const wDur = cDur / Math.max(1, group.length);
      const cIdx = Math.floor(i / step);
      for (let k = 0; k < group.length; k++) {
        const startSec = cursor + cIdx * cDur + k * wDur;
        chunks.push({
          startSec,
          endSec: startSec + wDur,
          words: group,
          activeWordIdx: k,
          tiltDeg,
        });
      }
      chunkNum++;
    }
    cursor += sDur;
  }
  return chunks;
}

/**
 * Renders the iconic tilted torn-white-paper subtitle banner at bottom center,
 * with bold condensed black words and crimson-red active word highlight.
 */
function renderTornPaperSubtitle(
  chunk: SubtitleChunk | undefined,
  tGlobal: number
): string {
  if (!chunk || chunk.words.length === 0) return "";
  const fullStr = chunk.words.join(" ");
  const estCharW = 36;
  const boxW = clamp(fullStr.length * estCharW + 130, 400, 940);
  const boxH = 128;
  const halfW = boxW / 2;
  const halfH = boxH / 2;

  // Ragged torn paper edges (left/right jagged teeth)
  const tornPath = `
    M ${-halfW + 10} ${-halfH}
    L ${halfW - 12} ${-halfH + 4}
    L ${halfW} ${-halfH + 22}
    L ${halfW - 14} ${-halfH + 46}
    L ${halfW + 4} ${-halfH + 74}
    L ${halfW - 12} ${-halfH + 100}
    L ${halfW - 2} ${halfH}
    L ${-halfW + 12} ${halfH - 4}
    L ${-halfW - 4} ${halfH - 28}
    L ${-halfW + 10} ${halfH - 54}
    L ${-halfW - 6} ${halfH - 82}
    L ${-halfW + 8} ${-halfH + 22}
    Z`;

  const popScale = easeOutCubic(clamp((tGlobal - chunk.startSec) / 0.08, 0.35, 1));
  const scale = 0.96 + 0.04 * popScale;

  const tspans = chunk.words
    .map((w, idx) => {
      const fill = idx === chunk.activeWordIdx ? "#C91D1D" : "#151515";
      const sep = idx > 0 ? `<tspan dx="16" fill="${fill}">` : `<tspan fill="${fill}">`;
      return `${sep}${esc(w)}</tspan>`;
    })
    .join("");

  return `
    <g transform="translate(540, 1620) rotate(${chunk.tiltDeg.toFixed(2)}) scale(${scale.toFixed(3)})">
      <path d="${tornPath}" fill="#000000" opacity="0.34" transform="translate(6, 12)" />
      <path d="${tornPath}" fill="#F6F2EA" stroke="#E2DCD0" stroke-width="2" />
      <text x="0" y="21" text-anchor="middle" font-family="Impact, Bahnschrift, 'Arial Black', 'DejaVu Sans', 'Noto Sans', sans-serif" font-size="58" font-weight="900" letter-spacing="1.2">
        ${tspans}
      </text>
    </g>`;
}

function renderSceneLayerSvg(
  scene: SceneItem,
  beat: CartoonBeat,
  tLocal: number,
  sceneDur: number
): string {
  const mainChar = beat.characters[0] || { id: "char-1", startX: 540, endX: 540 };
  const p = clamp(tLocal / Math.max(0.2, sceneDur), 0, 1);
  const moveProgress = easeOutCubic(clamp(p / 0.85, 0, 1));
  const primaryX = lerp(mainChar.startX ?? 540, mainChar.endX ?? mainChar.startX ?? 540, moveProgress);

  const shakeX =
    beat.cameraShake && tLocal > 0.1 && tLocal < 0.45 ? Math.sin(tLocal * 75) * 9 : 0;
  const shakeY =
    beat.cameraShake && tLocal > 0.1 && tLocal < 0.45 ? Math.cos(tLocal * 63) * 7 : 0;

  const envSvg = renderEnvironment(beat.environment, beat.wallAction, tLocal, sceneDur, primaryX);
  const charsSvg = beat.characters
    .map((c, idx) => renderCharacter(c, tLocal, sceneDur, idx))
    .join("");
  const fxSvg = renderFxLayer(beat.fx, tLocal, primaryX);

  return `
    <g transform="translate(${shakeX.toFixed(1)}, ${shakeY.toFixed(1)})">
      ${envSvg}
      ${charsSvg}
      ${fxSvg}
    </g>`;
}

function buildFrameSvg(input: {
  scene: SceneItem;
  beat: CartoonBeat;
  tLocal: number;
  sceneDur: number;
  prevScene?: { scene: SceneItem; beat: CartoonBeat; dur: number } | null;
  subChunk?: SubtitleChunk;
  tGlobal: number;
}): string {
  const transDur = 0.42;
  const transStyle = input.beat.transitionStyle || "cut";
  const inTornTransition =
    Boolean(input.prevScene) &&
    (transStyle === "torn_paper_left" || transStyle === "torn_paper_right") &&
    input.tLocal < transDur;

  let bodySvg = "";
  if (inTornTransition && input.prevScene) {
    const tp = easeOutCubic(input.tLocal / transDur);
    const tearX =
      transStyle === "torn_paper_right" ? Math.round((1 - tp) * WIDTH) : Math.round(tp * WIDTH);
    const prevSvg = renderSceneLayerSvg(
      input.prevScene.scene,
      input.prevScene.beat,
      input.prevScene.dur,
      input.prevScene.dur
    );
    const curSvg = renderSceneLayerSvg(input.scene, input.beat, input.tLocal, input.sceneDur);

    const teeth: string[] = [];
    for (let y = 0; y <= HEIGHT; y += 64) {
      const zig = (y / 64) % 2 === 0 ? 18 : -16;
      teeth.push(`${tearX + zig},${y}`);
    }
    const edgeLine = teeth.join(" ");
    const clipX = transStyle === "torn_paper_right" ? tearX : 0;
    const clipW = transStyle === "torn_paper_right" ? WIDTH - tearX : tearX;

    bodySvg = `
      ${prevSvg}
      <clipPath id="tornRevealClip"><rect x="${clipX}" y="0" width="${clipW}" height="${HEIGHT}" /></clipPath>
      <g clip-path="url(#tornRevealClip)">${curSvg}</g>
      <polyline points="${edgeLine}" fill="none" stroke="#000000" stroke-opacity="0.28" stroke-width="26" transform="translate(8,0)" />
      <polyline points="${edgeLine}" fill="none" stroke="#F5F1E8" stroke-width="18" />`;
  } else {
    bodySvg = renderSceneLayerSvg(input.scene, input.beat, input.tLocal, input.sceneDur);
  }

  const subSvg = renderTornPaperSubtitle(input.subChunk, input.tGlobal);

  return `<svg width="${RENDER_WIDTH}" height="${RENDER_HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" xmlns="http://www.w3.org/2000/svg">
    ${bodySvg}
    ${subSvg}
  </svg>`;
}

export interface PaperCartoonRenderResult {
  stitchedVideoPath: string;
  durationSec: number;
  cutTimestampsSec: number[];
  tornTransitionTimestampsSec: number[];
  fxTimestampsSec: number[];
}

/**
 * Renders an entire 1080x1920 30fps 2D Paper-Cutout Cartoon Animation video directly via Sharp -> FFmpeg rawvideo pipe,
 * complete with articulated animated characters, interactive backgrounds, torn-paper transitions,
 * craft paper grain overlay, and tilted torn-white-paper word-highlighted subtitles.
 */
export async function renderPaperCartoonVideo(input: {
  projectId: string;
  scenes: SceneItem[];
  sceneDurations: number[];
  wordTimings: WordTiming[];
  subtitlesEnabled: boolean;
  wordsPerLine: number;
  outVideoPath: string;
}): Promise<PaperCartoonRenderResult> {
  ensureDataDirs();
  const grainPath = await ensurePaperGrainOverlay();

  const beats = input.scenes.map((sc, idx) =>
    inferCartoonBeatFromScene(sc, idx, input.scenes.length)
  );
  const totalDur = input.sceneDurations.reduce((a, b) => a + b, 0);
  const totalFrames = Math.max(FPS, Math.round(totalDur * FPS));

  const subChunks = input.subtitlesEnabled
    ? buildSubtitleEvents(input.scenes, input.wordTimings, totalDur, input.wordsPerLine || 3)
    : [];

  // Build scene timeline offsets
  const timeline: Array<{
    index: number;
    scene: SceneItem;
    beat: CartoonBeat;
    startSec: number;
    endSec: number;
    dur: number;
  }> = [];
  const cutTimestampsSec: number[] = [];
  const tornTransitionTimestampsSec: number[] = [];
  const fxTimestampsSec: number[] = [];

  let cursor = 0;
  for (let i = 0; i < input.scenes.length; i++) {
    const dur = Math.max(0.8, input.sceneDurations[i] || 3.0);
    if (i > 0) {
      cutTimestampsSec.push(cursor);
      if (
        beats[i].transitionStyle === "torn_paper_left" ||
        beats[i].transitionStyle === "torn_paper_right"
      ) {
        tornTransitionTimestampsSec.push(cursor);
      }
    }
    if ((beats[i].fx || []).length > 0) {
      fxTimestampsSec.push(cursor + 0.14);
    }
    timeline.push({
      index: i,
      scene: input.scenes[i],
      beat: beats[i],
      startSec: cursor,
      endSec: cursor + dur,
      dur,
    });
    cursor += dur;
  }

  // Spawn FFmpeg receiving raw RGBA 720x1280@24fps on stdin, upscaling cleanly to 1080x1920@30fps + paper grain overlay
  await new Promise<void>((resolve, reject) => {
    const ff = spawn(
      "ffmpeg",
      [
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        `${RENDER_WIDTH}x${RENDER_HEIGHT}`,
        "-r",
        String(FPS),
        "-i",
        "pipe:0",
        "-loop",
        "1",
        "-i",
        grainPath,
        "-filter_complex",
        "[0:v]scale=1080:1920:flags=lanczos[up];[up][1:v]overlay=0:0:shortest=1,fps=30,format=yuv420p[v]",
        "-map",
        "[v]",
        "-t",
        totalDur.toFixed(3),
        "-threads",
        "2",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        input.outVideoPath,
      ],
      { stdio: ["pipe", "ignore", "pipe"] }
    );

    let settled = false;
    const renderTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ff.kill("SIGKILL");
        reject(new Error("Paper cartoon render timed out after 120s."));
      }
    }, 120_000);

    let stderrBuf = "";
    ff.stderr?.on("data", (d) => {
      stderrBuf += d.toString();
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });
    ff.on("error", (err) => {
      clearTimeout(renderTimer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    ff.on("close", (code) => {
      clearTimeout(renderTimer);
      if (settled) return;
      settled = true;
      if (code === 0) resolve();
      else reject(new Error(`Paper cartoon FFmpeg failed (${code}): ${stderrBuf.slice(-400)}`));
    });

    (async () => {
      try {
        for (let frame = 0; frame < totalFrames; frame++) {
          if (settled) break;
          const tGlobal = frame / FPS;
          const active =
            timeline.find((s) => tGlobal >= s.startSec && tGlobal < s.endSec) ||
            timeline[timeline.length - 1];
          const prev = active.index > 0 ? timeline[active.index - 1] : null;
          const tLocal = Math.max(0, tGlobal - active.startSec);

          const subChunk = subChunks.find(
            (c) => tGlobal >= c.startSec && tGlobal < c.endSec
          );

          const svg = buildFrameSvg({
            scene: active.scene,
            beat: active.beat,
            tLocal,
            sceneDur: active.dur,
            prevScene: prev
              ? { scene: prev.scene, beat: prev.beat, dur: prev.dur }
              : null,
            subChunk,
            tGlobal,
          });

          const rawBuf = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
          if (!ff.stdin.write(rawBuf)) {
            await new Promise<void>((r) => ff.stdin.once("drain", r));
          }
          // Yield to Node event loop periodically so API health/status polls never stall
          if (frame % 12 === 11) {
            await new Promise<void>((r) => setImmediate(r));
          }
        }
        ff.stdin.end();
      } catch (err) {
        clearTimeout(renderTimer);
        if (!settled) {
          settled = true;
          ff.kill("SIGKILL");
          reject(err);
        }
      }
    })();
  });

  return {
    stitchedVideoPath: input.outVideoPath,
    durationSec: Number(totalDur.toFixed(3)),
    cutTimestampsSec,
    tornTransitionTimestampsSec,
    fxTimestampsSec,
  };
}
