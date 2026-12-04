# InstaPulse AI — Instagram-Only Credentials & Setup Guide

This guide explains **where to get every key and token** using **Instagram Login only** — **no Facebook account or Facebook Page required**.

> **Security Note:** All keys and tokens you paste in `/settings` are encrypted at rest in SQLite (`data/instapulse.db`) using **AES-256-GCM** and are never sent back to the browser.

---

## 1. Instagram Account Prerequisite (Required)

Your Instagram account must be a **Professional Account** (**Creator** or **Business**):
1. Open the Instagram mobile app → **Profile** → **Menu (☰)** → **Account type and tools**.
2. Tap **Switch to professional account** (choose **Creator** or **Business**).
3. You do **not** need to link a Facebook Page.

---

## 2. Instagram App ID, App Secret & Token (No Facebook Page Needed)

> **Important Note if You Don't Have a Facebook Account:**
> Meta does **not** have a separate `developers.instagram.com` portal — all official Instagram API keys are managed at **[Meta for Developers](https://developers.facebook.com/)**.
> - To **create** an Instagram App ID/Token yourself, Meta requires logging into `developers.facebook.com` with a Meta/Facebook account (you can create a private, empty developer-only account just for this portal, or ask a developer/teammate to generate the App ID/Token for you).
> - Your **Instagram account itself does NOT need to be linked to any Facebook Page** — once the App is created, you connect using **Instagram Login** (`instagram_business_*` scopes) directly.
> - **Never** use unofficial scraping or third-party password-login tools, as those violate Instagram's policies and risk account bans.

### Option A — Quickest: Generate an Instagram User Token Directly
1. Go to **[Meta for Developers](https://developers.facebook.com/)** → **My Apps** → **Create App**.
2. Choose **Other** → **Business** (or select the **Instagram** use case directly).
3. In your App Dashboard, add the **Instagram** product (**API setup with Instagram login**).
4. Open **Instagram → API setup with Instagram login**:
   - Under **Generate access tokens**, click **Add account** and log in with your **Instagram username & password** (no Facebook login).
   - Click **Generate token** and copy the token.
5. Open `https://insta-pulse-studio.vercel.app/settings` in InstaPulse Studio:
   - Keep **Instagram Login Token (No Facebook)** selected.
   - Paste your token and click **Validate & Connect Token**.

### Option B — Full OAuth 2.0 Button ("Connect with Instagram")
1. In **Instagram → API setup with Instagram login**:
   - Copy your **Instagram App ID** and **Instagram App Secret**.
   - Click **Set up Instagram business login** and add this **OAuth Redirect URI**:
     ```text
     https://insta-pulse-studio.vercel.app/api/instagram/oauth/callback
     ```
2. Ensure these official Instagram Login scopes are enabled:
   - `instagram_business_basic`
   - `instagram_business_manage_insights`
   - `instagram_business_content_publish`
   - `instagram_business_manage_comments`
3. In `https://insta-pulse-studio.vercel.app/settings`, paste **Instagram App ID** and **Instagram App Secret**, save, and click **Connect with Instagram (Official OAuth 2.0)**.

> **Note on Competitor Lookups:** Meta only exposes automated `business_discovery` competitor lookups on Facebook-linked endpoints (`graph.facebook.com`). In Instagram-only mode, all of your own profile analytics, demographics, Reels insights, AI strategy, editing, scheduling, and publishing work natively, and you can log competitor benchmarks manually in **Analytics & Competitors** (`/analytics`) for AI strategy context.

---

## 3. Public HTTPS Media Base URL (Required for Publishing Reels)

Meta's official Reels Publishing API (`POST https://graph.instagram.com/v22.0/{ig-user-id}/media`) requires `video_url` and `cover_url` to be publicly reachable over **HTTPS** so Instagram's servers can download your rendered MP4/PNG.

For running on your local Windows PC, create a free HTTPS tunnel to `http://localhost:3000`:

- **Cloudflare Quick Tunnel** (no account needed):
  ```powershell
  cloudflared tunnel --url http://localhost:3000
  ```
  Copy the `https://....trycloudflare.com` URL and paste it into **Settings → Public HTTPS Media Base URL**.

- **ngrok** (alternative):
  ```powershell
  ngrok http 3000
  ```
  Copy the `https://....ngrok-free.app` URL into **Settings → Public HTTPS Media Base URL**.

---

## 4. AI Strategy, Script & SEO Keys (Pick Gemini or OpenAI)

At least one AI key is required for Viral Reel Ideas, Growth Strategy, Script/Scene generation, and SEO Caption Optimization:

- **Google Gemini API Key (Recommended):**
  - Get it at: **[Google AI Studio](https://aistudio.google.com/apikey)** → **Create API key**.
  - Paste into **Settings → Google Gemini API Key**.
- **Pexels / Pixabay API Key (Optional — Free Real HD Vertical B-Roll Videos):**
  - Get a 100% free key (no credit card) at **[Pexels API](https://www.pexels.com/api/)** or **[Pixabay API](https://pixabay.com/api/docs/)**.
  - Paste into **Settings → Pexels API Key / Pixabay API Key** so Auto-Pilot pulls real moving portrait HD videos for each scene automatically.
- **OpenAI API Key (Alternative):**
  - Get it at: **[OpenAI Platform](https://platform.openai.com/api-keys)** → **Create new secret key**.
  - Paste into **Settings → OpenAI API Key**.

---

## 5. AI Voiceover Keys (Optional — Offline Local Fallback Built In)

- **ElevenLabs (Ultra-Realistic Voices):** **[ElevenLabs](https://elevenlabs.io/)** → Profile icon → **API Keys** → **Create API Key** → paste in **Settings → ElevenLabs API Key**.
- **OpenAI TTS:** Automatically works if you added an **OpenAI API Key**.
- **Free Built-In Local Voiceover:** Works immediately with zero API keys using local speech synthesis + FFmpeg MP3 encoding.

---

## 6. Start & Use the Dashboard

```powershell
npm run start
```
1. Open `http://localhost:3000/settings` and connect your Instagram account + Gemini/OpenAI key.
2. Click **Sync** in the sidebar to load your real Instagram insights, demographics, and Reels performance.
3. Generate Reels in **AI Content Studio** (`/studio`), render `1080×1920` videos with subtitles & transitions in **Video Editor** (`/editor`), and explicitly approve before publishing in **Calendar & Approval** (`/calendar`).
