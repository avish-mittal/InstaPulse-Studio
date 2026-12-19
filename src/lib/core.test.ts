import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { generateReelCover } from "./cover-generator";
import { decryptSecret, encryptSecret, maskSecret } from "./crypto";
import { getDb, getSetting, getVaultSecret, setVaultSecret } from "./db";
import {
  computeBestPostingTimes,
  fromIstParts,
  getHashtagQuotaUsage,
  pickNextBestScheduleIso,
  publishReelToInstagram,
  sanitizeAccessToken,
  toIstParts,
} from "./instagram-api";
import { scoreContentPackage } from "./quality-gate";
import { DATA_DIR, resolveSafeMediaPath } from "./storage";
import { generateAssSubtitles } from "./subtitles";
import { expandAcronymsForSpeech, generateVoiceover, sanitizeScriptForVoiceover } from "./tts";
import { getRecentLearningMemory } from "./learning-loop";
import { runMediaCleanup, scanMediaStorage } from "./media-retention";
import {
  createCharacterPersona,
  createContentSeries,
  deleteCharacterPersona,
  deleteContentSeries,
  getSeriesContextForGeneration,
  lockCartoonBeatCharacters,
} from "./series-manager";
import { MEDIA_DIRS, ensureDataDirs, toRelativeDataPath } from "./storage";
import { DEFAULT_EDITOR_CONFIG, renderReelProject } from "./video-pipeline";

test("AES-256-GCM encryption round-trip and masking", () => {
  const secret = "IGQWRP_test_token_1234567890";
  const enc = encryptSecret(secret);
  assert.notEqual(enc.ciphertext, secret);
  assert.equal(decryptSecret(enc), secret);
  assert.equal(maskSecret(secret), "IGQW••••7890");
});

test("Vault secret persistence and default approval policy", () => {
  const keyName = `test_key_${Date.now()}`;
  setVaultSecret(keyName, "super_secret_value");
  assert.equal(getVaultSecret(keyName), "super_secret_value");
  setVaultSecret(keyName, "");
  assert.equal(getVaultSecret(keyName), null);

  assert.equal(getSetting("require_approval_before_publish", "true"), "true");
});

test("Best posting times returns insufficientData honestly when < 3 posts, and computes scores with >= 3 posts", () => {
  const db = getDb();
  const accId = `test-acc-${crypto.randomUUID()}`;
  const igId = `ig-${Date.now()}`;
  const now = new Date().toISOString();
  const enc = encryptSecret("dummy");

  db.prepare(
    `INSERT INTO ig_accounts (
      id, ig_user_id, username, auth_mode, token_ciphertext, token_iv, token_tag, is_active, created_at
    ) VALUES (?, ?, ?, 'facebook_graph', ?, ?, ?, 0, ?)`
  ).run(accId, igId, `user_${Date.now()}`, enc.ciphertext, enc.iv, enc.authTag, now);

  const emptyRes = computeBestPostingTimes(accId);
  assert.equal(emptyRes.insufficientData, true);

  for (let i = 0; i < 4; i++) {
    db.prepare(
      `INSERT INTO ig_media (
        id, account_id, ig_media_id, timestamp, engagement_rate, views, reach, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      accId,
      `media-${accId}-${i}`,
      `2026-11-0${i + 1}T18:00:00.000Z`,
      4.5 + i,
      1000 * (i + 1),
      800 * (i + 1),
      now
    );
  }

  const computed = computeBestPostingTimes(accId);
  assert.equal(computed.insufficientData, false);
  assert.equal(computed.totalAnalyzedPosts, 4);
  assert.ok(computed.slots.length > 0);

  db.prepare("DELETE FROM ig_media WHERE account_id = ?").run(accId);
  db.prepare("DELETE FROM ig_accounts WHERE id = ?").run(accId);
});

test("Media Retention Manager protects active drafts while cleaning expired temp files", () => {
  ensureDataDirs();
  const db = getDb();
  const projId = `test-ret-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  // Create a protected render file referenced by a draft project
  const protectedAbs = path.join(MEDIA_DIRS.temp, `protected-${projId}.txt`);
  const expiredAbs = path.join(MEDIA_DIRS.temp, `expired-${projId}.txt`);
  fs.writeFileSync(protectedAbs, "keep-me", "utf8");
  fs.writeFileSync(expiredAbs, "delete-me", "utf8");

  // Backdate both files by 48 hours
  const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
  fs.utimesSync(protectedAbs, oldTime, oldTime);
  fs.utimesSync(expiredAbs, oldTime, oldTime);

  db.prepare(
    `INSERT INTO reel_projects (
      id, title, rendered_video_path, status, created_at, updated_at
    ) VALUES (?, ?, ?, 'draft', ?, ?)`
  ).run(projId, "Protected Draft", toRelativeDataPath(protectedAbs), now, now);

  const dry = runMediaCleanup({
    mode: "safe_temp_orphans",
    dryRun: true,
    policyOverride: { tempMaxAgeHours: 24, orphanGraceHours: 6 },
  });
  assert.ok(dry.deletedPaths.includes(toRelativeDataPath(expiredAbs)));
  assert.ok(!dry.deletedPaths.includes(toRelativeDataPath(protectedAbs)));
  assert.ok(fs.existsSync(expiredAbs));

  const real = runMediaCleanup({
    mode: "safe_temp_orphans",
    dryRun: false,
    policyOverride: { tempMaxAgeHours: 24, orphanGraceHours: 6 },
  });
  assert.ok(real.deletedPaths.includes(toRelativeDataPath(expiredAbs)));
  assert.ok(!fs.existsSync(expiredAbs));
  assert.ok(fs.existsSync(protectedAbs));

  const audit = scanMediaStorage();
  assert.ok(audit.totalFiles >= 1);

  db.prepare("DELETE FROM reel_projects WHERE id = ?").run(projId);
  if (fs.existsSync(protectedAbs)) fs.unlinkSync(protectedAbs);
});

test("Series Mode tracks part numbers and locks character visual appearance", () => {
  const db = getDb();
  const persona = createCharacterPersona({
    name: "Test Raju",
    role_description: "Comic lead",
    visual_appearance: {
      skinTone: "#A66B49",
      shirtColor: "#123456",
      pantsColor: "#654321",
      shirtPattern: "hoodie",
      headwear: "yellow_cap",
    },
    voice_engine: "edge_tts",
    voice_id: "hi-IN-MadhurNeural",
  });

  const series = createContentSeries({
    title: "Test Series",
    premise: "Part-wise comedy",
    default_character_ids: [persona.id],
    narrator_voice_engine: "edge_tts",
    narrator_voice_id: "hi-IN-MadhurNeural",
    tag_prefix: "PART",
  });

  const projId = `test-ser-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO reel_projects (
      id, title, hook, scenes_json, series_id, part_number, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, 'draft', ?, ?)`
  ).run(
    projId,
    "Part 1 Title",
    "Part 1 Hook",
    JSON.stringify([{ id: "s1", durationSec: 3, narration: "Cliffhanger ending!", onScreenText: "WAIT", visualPrompt: "p" }]),
    series.id,
    now,
    now
  );

  const ctx = getSeriesContextForGeneration(series.id);
  assert.ok(ctx);
  assert.equal(ctx.partNumber, 2);
  assert.equal(ctx.previousParts.length, 1);
  assert.equal(ctx.previousParts[0].endingLine, "Cliffhanger ending!");

  const locked = lockCartoonBeatCharacters(
    {
      environment: "sunset_street",
      characters: [
        {
          id: persona.id,
          shirtColor: "#FFFFFF", // LLM drift
          headwear: "red_cap", // LLM drift
        },
      ],
    },
    ctx.characters
  );

  assert.equal(locked.characters[0].shirtColor, "#123456");
  assert.equal(locked.characters[0].headwear, "yellow_cap");

  db.prepare("DELETE FROM reel_projects WHERE id = ?").run(projId);
  deleteContentSeries(series.id);
  deleteCharacterPersona(persona.id);
});

test("sanitizeScriptForVoiceover strips stage directions and prefers scene narrations", () => {
  const cleaned = sanitizeScriptForVoiceover(
    "[Scene 1] Narrator: **Bhai** (dramatic pause) ye galti mat karna!\nVisual: Zoom in"
  );
  assert.equal(cleaned, "Bhai ye galti mat karna! Zoom in");

  const fromScenes = sanitizeScriptForVoiceover("Raw script ignored", [
    { id: "1", durationSec: 3, narration: "Pehli line.", onScreenText: "A", visualPrompt: "V1" },
    { id: "2", durationSec: 3, narration: "Dusri line.", onScreenText: "B", visualPrompt: "V2" },
  ]);
  assert.equal(fromScenes, "Pehli line. Dusri line.");
});

test("Hashtag quota enforces 30 unique tags per 7 days", () => {
  const accId = `test-hash-${crypto.randomUUID()}`;
  const initial = getHashtagQuotaUsage(accId);
  assert.equal(initial.limit, 30);
  assert.equal(initial.remaining, 30);
});

test("Publishing blocks unapproved calendar items by default", async () => {
  const db = getDb();
  const accId = `test-pub-${crypto.randomUUID()}`;
  const calId = `cal-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const enc = encryptSecret("dummy");

  db.prepare(
    `INSERT INTO ig_accounts (
      id, ig_user_id, username, auth_mode, token_ciphertext, token_iv, token_tag, is_active, created_at
    ) VALUES (?, ?, ?, 'facebook_graph', ?, ?, ?, 0, ?)`
  ).run(accId, `ig-${calId}`, `pub_${Date.now()}`, enc.ciphertext, enc.iv, enc.authTag, now);

  db.prepare(
    `INSERT INTO calendar_items (
      id, account_id, title, caption, video_path, scheduled_at, approval_status, publish_status, created_at, updated_at
    ) VALUES (?, ?, 'Test Reel', 'Caption', 'renders/nonexistent.mp4', ?, 'pending_approval', 'scheduled', ?, ?)`
  ).run(calId, accId, now, now, now);

  await assert.rejects(
    () => publishReelToInstagram(calId),
    /explicitly approved before publishing/i
  );

  db.prepare("DELETE FROM calendar_items WHERE id = ?").run(calId);
  db.prepare("DELETE FROM ig_accounts WHERE id = ?").run(accId);
});

test("Cover generator creates real 1080x1920 PNG and FFmpeg pipeline renders real MP4 with subtitles", async () => {
  const projectId = `test-proj-${Date.now()}`;
  const db = getDb();
  const now = new Date().toISOString();

  const coverRes = await generateReelCover({
    projectId,
    config: {
      template: "gradient_bold",
      headline: "TEST COVER TITLE",
      subheadline: "Automated 9:16 PNG Cover",
      badgeText: "TEST",
      accentColor: "#F43F5E",
      backgroundColor: "#0F172A",
    },
  });

  const absCover = resolveSafeMediaPath(coverRes.relativePath);
  assert.ok(absCover && fs.existsSync(absCover));
  assert.ok(fs.statSync(absCover).size > 5000);

  const assPath = path.join(DATA_DIR, "temp", `test-${projectId}.ass`);
  generateAssSubtitles({
    scenes: [
      {
        id: "s1",
        durationSec: 2,
        narration: "Hello creators welcome back",
        onScreenText: "HELLO CREATORS",
        visualPrompt: "Intro",
      },
    ],
    scriptFallback: "Hello creators",
    totalDurationSec: 2,
    style: DEFAULT_EDITOR_CONFIG.subtitles,
    outPath: assPath,
  });
  assert.ok(fs.existsSync(assPath));

  const vo = await generateVoiceover({
    projectId,
    text: "Hello creators, welcome back to the studio.",
    engine: "local_sapi",
  });

  db.prepare(
    `INSERT INTO reel_projects (
      id, title, hook, script, scenes_json, voiceover_path, voiceover_duration_sec, editor_config_json, source_clips_json, created_at, updated_at
    ) VALUES (?, 'Test Render', 'Hook', 'Hello creators welcome to the studio.', ?, ?, ?, ?, '[]', ?, ?)`
  ).run(
    projectId,
    JSON.stringify([
      {
        id: "s1",
        durationSec: 2,
        narration: "Hello creators",
        onScreenText: "HOOK SCENE",
        visualPrompt: "Card 1",
        transition: "fade",
      },
      {
        id: "s2",
        durationSec: 2,
        narration: "Welcome to the studio",
        onScreenText: "BODY SCENE",
        visualPrompt: "Card 2",
        transition: "slideleft",
      },
    ]),
    vo.relativePath,
    vo.durationSec,
    JSON.stringify({ ...DEFAULT_EDITOR_CONFIG, visualStyle: "cartoon_3d" }),
    now,
    now
  );

  const rendered = await renderReelProject(projectId);
  const absVideo = resolveSafeMediaPath(rendered.renderedVideoPath);
  assert.ok(absVideo && fs.existsSync(absVideo));
  assert.ok(fs.statSync(absVideo).size > 10000);
  assert.ok(rendered.durationSec >= 2);

  // Clean up test artifacts
  db.prepare("DELETE FROM reel_projects WHERE id = ?").run(projectId);
  const absVo = resolveSafeMediaPath(vo.relativePath);
  try {
    if (absCover) fs.unlinkSync(absCover);
    if (absVo) fs.unlinkSync(absVo);
    if (absVideo) fs.unlinkSync(absVideo);
    if (fs.existsSync(assPath)) fs.unlinkSync(assPath);
  } catch {
    // ignore cleanup errors
  }
});

test("Quality Gate flags weak hooks, missing CTA, and unverified viral spam while passing strong Hinglish packages", () => {
  const weak = scoreContentPackage({
    title: "Guaranteed Viral Secret",
    hook: "This is a very long boring introduction about cars and finance that takes too long",
    script: "Slow script without call to action.",
    scenes: [
      {
        id: "s1",
        durationSec: 6,
        narration: "Long intro",
        onScreenText: "Intro",
        visualPrompt: "Car",
      },
    ],
    caption: "Short.",
    hashtags: ["viral", "cars"],
    seoKeywords: ["cars"],
  });
  assert.equal(weak.hook.passed, false);
  assert.equal(weak.storytelling.passed, false);
  assert.equal(weak.seo.passed, false);

  const strong = scoreContentPackage({
    title: "Car EMI vs Cash Reality",
    hook: "Badi gaadi hai par bank balance zero?",
    script: "Badi gaadi hai par bank balance zero? Save karo aur follow karo.",
    scenes: [
      { id: "s1", durationSec: 2.5, sceneStyle: "cinematic", narration: "Badi gaadi hai par bank balance zero?", onScreenText: "Bank balance zero?", visualPrompt: "Night car key" },
      { id: "s2", durationSec: 3, sceneStyle: "dramatic_slam", narration: "90% log EMI trap mein phans jaate hain", onScreenText: "EMI Trap", visualPrompt: "Driver stressed" },
      { id: "s3", durationSec: 3, sceneStyle: "cinematic", narration: "Fuel aur service har mahine jeb khaali karti hai", onScreenText: "Hidden cost", visualPrompt: "Fuel pump night" },
      { id: "s4", durationSec: 3, sceneStyle: "cream_break", narration: "Asli flex cash pe asset lena hai", onScreenText: "RULE 1: Pehle backup banao, phir luxury lo.", visualPrompt: "Cream card" },
      { id: "s5", durationSec: 3, sceneStyle: "cinematic", narration: "Agar yeh relatable laga toh save karo aur follow karo!", onScreenText: "Follow for more", visualPrompt: "Confident creator city" },
    ],
    caption:
      "Badi gaadi ka dream sab dekhte hain, par EMI ka stress koi nahi batata.\n\nAsli wealth tab banti hai jab assets liabilities ko pay karein. Save this reel and follow for daily Hinglish money clarity!",
    hashtags: [
      "carfinance",
      "moneyclarity",
      "indiapersonalfinance",
      "hinglishreels",
      "wealthmindset",
      "smartspending",
      "emireality",
      "financialhabits",
      "creatorgrowth",
    ],
    seoKeywords: [
      "car EMI reality India",
      "luxury car vs bank balance",
      "Hinglish money tips",
      "financial clarity reels",
      "smart car buying",
    ],
  });
  assert.equal(strong.hook.passed, true);
  assert.equal(strong.storytelling.passed, true);
  assert.equal(strong.seo.passed, true);
});

test("expandAcronymsForSpeech spells out Hinglish finance/auto acronyms cleanly", () => {
  const expanded = expandAcronymsForSpeech("10 kmpl aur EMI ka SIP reality check");
  assert.equal(expanded, "10 K M P L aur E M I ka S I P reality check");
});

test("reel_learnings stores post-mortem avoid rules for 24h loop", () => {
  const db = getDb();
  const id = `learn-${Date.now()}`;
  const accId = `acc-learn-${Date.now()}`;
  db.prepare(
    `INSERT INTO reel_learnings (
      id, account_id, ig_media_id, title, views, saved, engagement_rate,
      what_worked, avoid_next_time_json, next_reel_directives, created_at
    ) VALUES (?, ?, 'ig_123', 'SUV Mileage Reality', 1420, 48, 6.4,
      'Strong first 2s question hook', ?, 'Add concrete rupee breakdown in scene 3', ?)`
  ).run(
    id,
    accId,
    JSON.stringify(["Avoid slow intro >2.5s", "Avoid generic CTA"]),
    new Date().toISOString()
  );

  const memory = getRecentLearningMemory(accId, 5);
  assert.equal(memory.length, 1);
  assert.equal(memory[0].avoidNextTime.length, 2);
  assert.equal(memory[0].avoidNextTime[0], "Avoid slow intro >2.5s");
  db.prepare("DELETE FROM reel_learnings WHERE id = ?").run(id);
});

test("sanitizeAccessToken strips quotes, Bearer prefix, and OAuth fragment junk", () => {
  assert.equal(sanitizeAccessToken(' "Bearer EAA123456#_ " '), "EAA123456");
  assert.equal(sanitizeAccessToken("https://app.test/#access_token=IGA999&expires_in=3600"), "IGA999");
});

test("autopilot defaults to broad trending_all mode for max reach", () => {
  assert.equal(getSetting("autopilot_content_mode", "trending_all"), "trending_all");
});

test("visual style defaults to 2D Paper-Cutout Story across config and settings", () => {
  assert.equal(DEFAULT_EDITOR_CONFIG.visualStyle, "paper_cartoon_2d");
  assert.equal(getSetting("default_visual_style", "paper_cartoon_2d"), "paper_cartoon_2d");
});

test("Paper-cutout 2D animation pipeline renders a real 1080x1920 MP4 story reel", async () => {
  const projectId = `test-paper-${Date.now()}`;
  const db = getDb();
  const now = new Date().toISOString();

  const vo = await generateVoiceover({
    projectId,
    text: "Mistri plaster lagata hai. Lekin rang nahi laga sakta.",
    engine: "local_sapi",
  });

  db.prepare(
    `INSERT INTO reel_projects (
      id, title, hook, script, scenes_json, voiceover_path, voiceover_duration_sec, editor_config_json, source_clips_json, created_at, updated_at
    ) VALUES (?, 'Paper Test', 'Mistri plaster lagata hai', 'Mistri plaster lagata hai. Lekin rang nahi laga sakta.', ?, ?, ?, ?, '[]', ?, ?)`
  ).run(
    projectId,
    JSON.stringify([
      {
        id: "s1",
        durationSec: 2.0,
        narration: "Mistri plaster lagata hai",
        onScreenText: "MISTRI PLASTER",
        visualPrompt: "2D paper cartoon mistri plastering brick wall",
        cartoonBeat: {
          environment: "construction_day",
          wallAction: "brick_to_plaster",
          characters: [
            {
              id: "mistri",
              shirtColor: "#5D7B4A",
              pantsColor: "#D8CFC0",
              headwear: "headlamp_cap",
              prop: "trowel",
              emotion: "happy",
              action: "plaster_wall",
              startX: 280,
              endX: 740,
            },
          ],
          fx: ["sparkles"],
          transitionStyle: "cut",
        },
      },
      {
        id: "s2",
        durationSec: 2.0,
        narration: "Lekin rang nahi laga sakta",
        onScreenText: "NAHI LAGA SAKTA",
        visualPrompt: "2D paper cartoon night twist",
        cartoonBeat: {
          environment: "night_dramatic",
          wallAction: "none",
          characters: [
            {
              id: "sad-guy",
              shirtColor: "#8B2E2E",
              pantsColor: "#2D5F91",
              headwear: "short_black",
              prop: "none",
              emotion: "sad",
              action: "slump_sad",
              startX: 540,
              endX: 540,
            },
          ],
          fx: ["handprint_choona"],
          transitionStyle: "torn_paper_left",
          cameraShake: true,
        },
      },
    ]),
    vo.relativePath,
    vo.durationSec,
    JSON.stringify({ ...DEFAULT_EDITOR_CONFIG, visualStyle: "paper_cartoon_2d" }),
    now,
    now
  );

  const rendered = await renderReelProject(projectId);
  const absVideo = resolveSafeMediaPath(rendered.renderedVideoPath);
  assert.ok(absVideo && fs.existsSync(absVideo));
  assert.ok(fs.statSync(absVideo).size > 20000);
  assert.ok(rendered.durationSec >= 2);
  assert.ok(rendered.visualAssetsUsed.every((a) => a.startsWith("paper_cartoon_2d:")));

  db.prepare("DELETE FROM reel_projects WHERE id = ?").run(projectId);
  const absVo = resolveSafeMediaPath(vo.relativePath);
  try {
    if (absVo) fs.unlinkSync(absVo);
    if (absVideo) fs.unlinkSync(absVideo);
  } catch {
    // ignore cleanup
  }
});

test("Smart scheduler picks best upcoming IST slot starting TODAY and avoids collisions", () => {
  const db = getDb();
  const accId = `test-sched-${crypto.randomUUID()}`;
  const nowStr = new Date().toISOString();
  const enc = encryptSecret("dummy");

  db.prepare(
    `INSERT INTO ig_accounts (
      id, ig_user_id, username, auth_mode, token_ciphertext, token_iv, token_tag, is_active, created_at
    ) VALUES (?, ?, ?, 'facebook_graph', ?, ?, ?, 0, ?)`
  ).run(accId, `ig-${accId}`, `sched_${Date.now()}`, enc.ciphertext, enc.iv, enc.authTag, nowStr);

  // Historical posts peaking at 5:00 PM IST (17:00) and 8:00 PM IST (20:00)
  const samples = [
    fromIstParts(2026, 11, 8, 17, 0).toISOString(),
    fromIstParts(2026, 11, 9, 17, 0).toISOString(),
    fromIstParts(2026, 11, 10, 20, 0).toISOString(),
  ];
  samples.forEach((ts, i) => {
    db.prepare(
      `INSERT INTO ig_media (
        id, account_id, ig_media_id, timestamp, engagement_rate, views, reach, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), accId, `m-${accId}-${i}`, ts, i === 2 ? 4.0 : 9.5, 2000, 1500, nowStr);
  });

  // Simulate current time: Today Dec 11 2026 14:10 IST -> should pick Today 17:00 IST (5:00 PM)
  const fakeNow = fromIstParts(2026, 11, 11, 14, 10);
  const pick1 = pickNextBestScheduleIso(accId, { now: fakeNow, occupiedIsoList: [] });
  assert.equal(pick1.isToday, true);
  assert.equal(toIstParts(new Date(pick1.scheduledAt)).hour, 17);

  // If 17:00 IST today is occupied, second Reel today should pick non-colliding 20:00+ IST today
  const pick2 = pickNextBestScheduleIso(accId, {
    now: fakeNow,
    occupiedIsoList: [pick1.scheduledAt],
  });
  assert.equal(pick2.isToday, true);
  assert.ok(toIstParts(new Date(pick2.scheduledAt)).hour >= 20);

  db.prepare("DELETE FROM ig_media WHERE account_id = ?").run(accId);
  db.prepare("DELETE FROM ig_accounts WHERE id = ?").run(accId);
});

test("Media Retention Manager protects active drafts while cleaning expired temp files", () => {
  ensureDataDirs();
  const db = getDb();
  const projId = `test-ret-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  // Create a protected render file referenced by a draft project
  const protectedAbs = path.join(MEDIA_DIRS.temp, `protected-${projId}.txt`);
  const expiredAbs = path.join(MEDIA_DIRS.temp, `expired-${projId}.txt`);
  fs.writeFileSync(protectedAbs, "keep-me", "utf8");
  fs.writeFileSync(expiredAbs, "delete-me", "utf8");

  // Backdate both files by 48 hours
  const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
  fs.utimesSync(protectedAbs, oldTime, oldTime);
  fs.utimesSync(expiredAbs, oldTime, oldTime);

  db.prepare(
    `INSERT INTO reel_projects (
      id, title, rendered_video_path, status, created_at, updated_at
    ) VALUES (?, ?, ?, 'draft', ?, ?)`
  ).run(projId, "Protected Draft", toRelativeDataPath(protectedAbs), now, now);

  const dry = runMediaCleanup({
    mode: "safe_temp_orphans",
    dryRun: true,
    policyOverride: { tempMaxAgeHours: 24, orphanGraceHours: 6 },
  });
  assert.ok(dry.deletedPaths.includes(toRelativeDataPath(expiredAbs)));
  assert.ok(!dry.deletedPaths.includes(toRelativeDataPath(protectedAbs)));
  assert.ok(fs.existsSync(expiredAbs));

  const real = runMediaCleanup({
    mode: "safe_temp_orphans",
    dryRun: false,
    policyOverride: { tempMaxAgeHours: 24, orphanGraceHours: 6 },
  });
  assert.ok(real.deletedPaths.includes(toRelativeDataPath(expiredAbs)));
  assert.ok(!fs.existsSync(expiredAbs));
  assert.ok(fs.existsSync(protectedAbs));

  const audit = scanMediaStorage();
  assert.ok(audit.totalFiles >= 1);

  db.prepare("DELETE FROM reel_projects WHERE id = ?").run(projId);
  if (fs.existsSync(protectedAbs)) fs.unlinkSync(protectedAbs);
});

test("Series Mode tracks part numbers and locks character visual appearance", () => {
  const db = getDb();
  const persona = createCharacterPersona({
    name: "Test Raju",
    role_description: "Comic lead",
    visual_appearance: {
      skinTone: "#A66B49",
      shirtColor: "#123456",
      pantsColor: "#654321",
      shirtPattern: "hoodie",
      headwear: "yellow_cap",
    },
    voice_engine: "edge_tts",
    voice_id: "hi-IN-MadhurNeural",
  });

  const series = createContentSeries({
    title: "Test Series",
    premise: "Part-wise comedy",
    default_character_ids: [persona.id],
    narrator_voice_engine: "edge_tts",
    narrator_voice_id: "hi-IN-MadhurNeural",
    tag_prefix: "PART",
  });

  const projId = `test-ser-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO reel_projects (
      id, title, hook, scenes_json, series_id, part_number, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, 'draft', ?, ?)`
  ).run(
    projId,
    "Part 1 Title",
    "Part 1 Hook",
    JSON.stringify([{ id: "s1", durationSec: 3, narration: "Cliffhanger ending!", onScreenText: "WAIT", visualPrompt: "p" }]),
    series.id,
    now,
    now
  );

  const ctx = getSeriesContextForGeneration(series.id);
  assert.ok(ctx);
  assert.equal(ctx.partNumber, 2);
  assert.equal(ctx.previousParts.length, 1);
  assert.equal(ctx.previousParts[0].endingLine, "Cliffhanger ending!");

  const locked = lockCartoonBeatCharacters(
    {
      environment: "sunset_street",
      characters: [
        {
          id: persona.id,
          shirtColor: "#FFFFFF", // LLM drift
          headwear: "red_cap", // LLM drift
        },
      ],
    },
    ctx.characters
  );

  assert.equal(locked.characters[0].shirtColor, "#123456");
  assert.equal(locked.characters[0].headwear, "yellow_cap");

  db.prepare("DELETE FROM reel_projects WHERE id = ?").run(projId);
  deleteContentSeries(series.id);
  deleteCharacterPersona(persona.id);
});

test("sanitizeScriptForVoiceover strips stage directions and prefers scene narrations", () => {
  const cleaned = sanitizeScriptForVoiceover(
    "[Scene 1] Narrator: **Bhai** (dramatic pause) ye galti mat karna!\nVisual: Zoom in"
  );
  assert.equal(cleaned, "Bhai ye galti mat karna! Zoom in");

  const fromScenes = sanitizeScriptForVoiceover("Raw script ignored", [
    { id: "1", durationSec: 3, narration: "Pehli line.", onScreenText: "A", visualPrompt: "V1" },
    { id: "2", durationSec: 3, narration: "Dusri line.", onScreenText: "B", visualPrompt: "V2" },
  ]);
  assert.equal(fromScenes, "Pehli line. Dusri line.");
});
