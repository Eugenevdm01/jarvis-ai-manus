# Setup Guide — Building Your Own Jarvis on Manus

This guide walks you through setting up Jarvis from scratch on Manus. Follow every step in order.

---

## Prerequisites

- A [Manus](https://manus.im) account (Pro or higher recommended)
- An [ElevenLabs](https://elevenlabs.io) account (free tier works for testing)
- A [Go High Level](https://www.gohighlevel.com) account (or any GHL white-label like VanX)
- Optional: A Google Cloud project for Calendar integration
- Optional: A cloud server (Ubuntu VM) for background agents

---

## Step 1 — Create a New Manus Project

1. Open Manus and start a new task.
2. Ask Manus to create a new web project with the `web-db-user` template.
3. Wait for the project to initialise — you will get a project URL like `https://yourapp.manus.space`.

---

## Step 2 — Copy the Source Code

1. Clone this repository to your local machine or directly in the Manus sandbox.
2. Copy all files into your Manus project directory (`/home/ubuntu/your-project-name/`).
3. Run `pnpm install` to install dependencies.
4. Run `pnpm db:push` to create the database tables.

---

## Step 3 — Add Your Secrets

In your Manus project, go to **Settings → Secrets** and add:

### Required

| Key | Where to Get It |
|---|---|
| `ELEVENLABS_API_KEY` | [elevenlabs.io](https://elevenlabs.io) → Profile → API Keys |
| `GHL_API_KEY` | GHL → Settings → Private Integrations → Create Key |
| `GHL_LOCATION_ID` | GHL → Settings → Business Info → Location ID |

### Optional — Google Calendar

| Key | Where to Get It |
|---|---|
| `GOOGLE_CLIENT_ID` | Google Cloud Console → APIs & Services → Credentials |
| `GOOGLE_CLIENT_SECRET` | Same as above |
| `GOOGLE_REDIRECT_BASE` | Your deployed Manus domain, e.g. `https://yourapp.manus.space` |

To set up Google Calendar OAuth:
1. Go to [Google Cloud Console](https://console.cloud.google.com).
2. Create a new project.
3. Enable the **Google Calendar API**.
4. Create OAuth 2.0 credentials (Web Application type).
5. Add `https://yourapp.manus.space/api/calendar/callback` as an authorised redirect URI.
6. Copy the Client ID and Client Secret into Manus secrets.

---

## Step 4 — Personalise the System Prompt

Open `server/routers.ts` and find `JARVIS_SYSTEM_PROMPT`. Replace the placeholders:

```typescript
const JARVIS_SYSTEM_PROMPT = `You are J.A.R.V.I.S. — the personal executive AI of YOUR_NAME.

YOUR BUSINESS CONTEXT:
- You run [YOUR BUSINESS NAME] — [what you do in one sentence]
- You use [YOUR CRM NAME] as your core CRM and automation system
- Your audience: [describe your target customer]
- Your offer tiers: [your price points]
- Your focus: [your main revenue activities]
...`
```

The more specific you make this, the better Jarvis performs. Include:
- Your name and business name
- What your business does
- Your CRM/tools
- Your offer structure
- Your content platforms (Instagram, YouTube, etc.)
- Your strategic frameworks (e.g. Alex Hormozi, Russell Brunson)

---

## Step 5 — Update the Quick Action Buttons

Open `client/src/pages/Home.tsx` and find the quick action panel. Update the button labels and prompts to match your business:

```typescript
// Daily Brief section
["DAILY BRIEF", "..."],
["MORNING BRIEF", "..."],

// Live Data section — connect to your actual data sources
["AD PERFORMANCE", "What is my Meta Ads performance this week?"],
["CRM LEADS", "How many new leads came in this week?"],
["CALENDAR TODAY", "What is on my calendar today?"],

// Strategy section
["CONTENT IDEAS", "Give me 5 content ideas for [YOUR NICHE] this week."],
["REVENUE FOCUS", "What is the highest-leverage action I can take today?"],
```

---

## Step 6 — Connect Meta Ads (Optional)

If you run Meta (Facebook/Instagram) ads:

1. In Manus, enable the **Meta Marketing MCP connector**.
2. Connect your Meta Business account.
3. In `server/routers.ts`, find the Meta Ads skill router section and update the account IDs:

```typescript
const accountId = isSecondBusiness 
  ? "act_YOUR_SECOND_AD_ACCOUNT_ID" 
  : "act_YOUR_MAIN_AD_ACCOUNT_ID";
```

> **Important:** If your two ad accounts use different currencies (e.g. USD and ZAR), never mix them. The code handles this — just make sure you label them correctly.

---

## Step 7 — Test Voice

1. Open your Manus project preview URL in **Chrome** (best Web Speech API support).
2. Click the power button to enable listening.
3. Say **"Hey Jarvis"** — you should hear a chime and see the waveform activate.
4. Say a command: "What should I focus on today?"
5. Jarvis should respond in voice.

**If voice gets stuck in LISTENING:**
- This is the most common deployment issue. See `docs/VOICE_BUGS_FIXED.md` Bug #1.
- The safety timeout and watchdog timer in `useJarvisVoice.ts` handle this automatically.
- Check your browser console for `[Jarvis Watchdog]` messages.

**If you hear no audio:**
- Check that `ELEVENLABS_API_KEY` is set correctly in Manus secrets.
- The browser TTS fallback will activate if ElevenLabs fails — you should still hear something.
- On Safari, Web Speech API is limited. Use Chrome for best results.

---

## Step 8 — Deploy

1. In Manus, click **Publish** to deploy to your live domain.
2. If you have a custom domain, add it in **Settings → Domains**.
3. Test on the live domain — voice behaviour can differ from localhost (see Bug #1 in voice docs).

---

## Troubleshooting

### "Mic blocked — allow in browser settings"
- Click the lock icon in your browser address bar.
- Set Microphone to "Allow".
- Refresh the page.

### Jarvis responds but voice is very slow
- Check your ElevenLabs API key is valid.
- The model should be `eleven_turbo_v2_5` (fastest). Check `server/routers.ts` in the `jarvis.tts` procedure.
- Voice responses are capped at 60 words to keep them fast.

### Tasks are being created automatically
- This was a major bug in early versions. It is fixed in v4.0+.
- The system prompt explicitly forbids task creation unless the user says "add this to my tasks", "log this", "remind me", etc.
- If you see auto-tasks, check that your system prompt includes the TASK CREATION RULES section.

### GHL / CRM data not loading in VANX tab
- Verify `GHL_API_KEY` and `GHL_LOCATION_ID` are set in Manus secrets.
- Test the API key in GHL directly.
- Check the browser console for API errors.

### Google Calendar not connecting
- Verify the redirect URI in Google Cloud Console matches exactly: `https://yourapp.manus.space/api/calendar/callback`
- The callback URL must use HTTPS.
- Make sure the Google Calendar API is enabled in your Google Cloud project.

---

## Voice Model Options

The default voice is **Adam** from ElevenLabs. To change it:

1. Go to [elevenlabs.io](https://elevenlabs.io) and browse voices.
2. Find the voice ID of your preferred voice.
3. In `server/routers.ts`, find the `jarvis.tts` procedure and update `voice_id`.

Popular options:
- `pNInz6obpgDQGcFmaJgB` — Adam (default, deep and authoritative)
- `21m00Tcm4TlvDq8ikWAM` — Rachel (clear and professional)
- `AZnzlk1XvdvUeBnXmlld` — Domi (strong and confident)

---

## Customising the Waveform

The AI face visualiser is in `client/src/components/AIFaceCanvas.tsx`. It is a lightweight circular waveform that reacts to voice state:

- **Cyan** = listening
- **Green** = speaking
- **Purple** = processing/thinking
- **White** = wake word detected
- **Dim** = offline/sleep mode

To change colours, find the `getStateColor()` function and update the RGB values.

To change the animation style, the key parameters are:
- `WAVE_RINGS` — number of concentric rings
- `ORBIT_PARTICLES` — number of orbiting dots
- `PULSE_SPEED` — breathing speed of the core orb
