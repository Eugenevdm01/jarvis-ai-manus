# J.A.R.V.I.S. — Just A Rather Very Intelligent System

> A voice-first AI executive assistant built on [Manus](https://manus.im). Inspired by Tony Stark's Jarvis from Iron Man. Built for founders, coaches, and entrepreneurs who want a real AI chief of staff — not a chatbot.

![Jarvis UI](https://img.shields.io/badge/version-4.5.2-cyan) ![Tests](https://img.shields.io/badge/tests-38%2F38-brightgreen) ![Stack](https://img.shields.io/badge/stack-React%2019%20%2B%20tRPC%20%2B%20Express-blue)

---

## What This Is

This is the **full production source code** of a Jarvis AI assistant built and battle-tested on Manus. It was built over dozens of iterations by a real founder, fixing real bugs — especially around voice recognition, microphone management, and the wake word pipeline.

If you are building your own Jarvis on Manus, this repo saves you weeks of debugging.

**What Jarvis does:**

- Wakes up on "Hey Jarvis" and stays awake until you say "go to sleep"
- Responds in voice using ElevenLabs TTS (fast, natural, Iron Man personality)
- Connects to your CRM (Go High Level / VanX), Meta Ads, Google Calendar
- Runs background cloud agents (Meta Ads Agent, Social Media Agent, Video Editor Agent)
- Classifies every request: Personal / Business / Strategic / Urgent
- Creates tasks only when you explicitly ask — never auto-spams your task list
- Reads aloud a morning brief with live ad spend, lead counts, and agent status
- Delegates tasks to cloud agents and reports back

---

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 19 + Tailwind CSS 4 + Vite |
| Backend | Express 4 + tRPC 11 |
| Database | MySQL (TiDB via Drizzle ORM) |
| Voice Input | Web Speech API (continuous, wake-word detection) |
| Voice Output | ElevenLabs TTS (`eleven_turbo_v2_5`, Adam voice) + browser TTS fallback |
| AI Brain | Manus built-in LLM (`invokeLLM`) |
| CRM | Go High Level (GHL) native API |
| Ads | Meta Marketing API (via Manus MCP connector) |
| Calendar | Google Calendar OAuth |
| Cloud Agents | FastAPI + PM2 + Nginx on a persistent Ubuntu VM |
| Auth | Manus OAuth |

---

## Quick Start on Manus

1. **Fork or clone this repo** into your Manus project.
2. **Create a new Manus web project** using the `web-db-user` template.
3. **Copy the source files** from this repo into your project directory.
4. **Add your secrets** in Manus project settings (see [Environment Variables](#environment-variables) below).
5. **Run `pnpm db:push`** to create the database tables.
6. **Start the dev server** — Manus handles the rest.

> This project is designed to run natively on Manus. It uses Manus OAuth, Manus built-in LLM, Manus storage, and Manus MCP connectors. Running it outside Manus requires replacing those integrations.

---

## Environment Variables

Add these in your Manus project Secrets panel. **Never put real values in code.**

```
# Required — provided automatically by Manus
DATABASE_URL          # MySQL/TiDB connection string
JWT_SECRET            # Session cookie signing
VITE_APP_ID           # Manus OAuth app ID
OAUTH_SERVER_URL      # Manus OAuth backend
BUILT_IN_FORGE_API_URL  # Manus LLM + storage API
BUILT_IN_FORGE_API_KEY  # Manus API key (server-side)
OWNER_OPEN_ID         # Your Manus user ID
OWNER_NAME            # Your name

# Voice — ElevenLabs
ELEVENLABS_API_KEY    # Get from elevenlabs.io

# CRM — Go High Level / VanX
GHL_API_KEY           # GHL private integration API key
GHL_LOCATION_ID       # Your GHL location/sub-account ID

# Google Calendar (optional)
GOOGLE_CLIENT_ID      # Google Cloud Console OAuth client ID
GOOGLE_CLIENT_SECRET  # Google Cloud Console OAuth client secret
GOOGLE_REDIRECT_BASE  # Your deployed domain, e.g. https://yourapp.manus.space

# Cloud Agents (optional — only if you run the cloud agent server)
# Set CLOUD_API_URL in server/routers.ts to your cloud server's /jarvis-feed endpoint
```

---

## Personalising Jarvis for Your Business

The system prompt in `server/routers.ts` (constant `JARVIS_SYSTEM_PROMPT`) is where Jarvis gets its personality and business context. Replace the placeholder values with your own:

```typescript
const JARVIS_SYSTEM_PROMPT = `You are J.A.R.V.I.S. — the personal executive AI of YOUR_NAME, founder of YOUR_BUSINESS.
...
YOUR BUSINESS CONTEXT:
- Runs YOUR_BUSINESS — [describe what you do]
- Uses YOUR_CRM as core CRM/funnel/automation system
- Offer tiers: [your price points]
...`
```

Similarly, update the quick-action buttons in `client/src/pages/Home.tsx` to match your business:

```typescript
["AD PERFORMANCE", "What is my Meta Ads performance this week?"],
["CONTENT IDEAS", "Give me 5 content ideas for [YOUR NICHE] this week."],
["REVENUE FOCUS", "What is the highest-leverage action I can take today to increase revenue?"],
```

---

## Project Structure

```
jarvis-ai/
├── client/
│   └── src/
│       ├── pages/Home.tsx          ← Main Jarvis UI (voice, chat, all tabs)
│       ├── hooks/useJarvisVoice.ts ← Core voice state machine (READ THIS FIRST)
│       ├── components/
│       │   ├── AIFaceCanvas.tsx    ← Circular waveform visualiser
│       │   └── AgentsTab.tsx       ← Cloud agent control panel
│       └── index.css               ← Global styles (dark HUD theme)
├── server/
│   ├── routers.ts                  ← All tRPC procedures (chat, voice, GHL, Meta, agents)
│   ├── scheduler.ts                ← 7am daily brief cron job
│   ├── skills.ts                   ← Skill registry (web search, weather, YouTube, etc.)
│   ├── ghl.ts                      ← Go High Level API helpers
│   └── calendar.ts                 ← Google Calendar OAuth + CRUD
├── drizzle/
│   └── schema.ts                   ← Database tables
└── docs/
    ├── VOICE_BUGS_FIXED.md         ← Every voice bug we hit and how we fixed it
    ├── SETUP_GUIDE.md              ← Step-by-step setup on Manus
    └── CLOUD_AGENTS.md             ← How to set up the cloud agent server
```

---

## Tabs in the UI

| Tab | What It Does |
|---|---|
| CHAT | Main conversation interface with Jarvis |
| TASKS | Task list with Active / Delegated sub-views |
| MEMORY | Persistent memory bank — session summaries, people, passive logs |
| MEETINGS | Meeting recorder with AI-generated project plans and follow-up emails |
| VANX | Live CRM dashboard — pipelines, leads, opportunities |
| CAL | Google Calendar — view and create events |
| SKILLS | Skill registry — enable/disable web search, weather, YouTube, Spotify, etc. |
| AGENTS | Cloud agent control panel — status, pause, resume, assign tasks |

---

## Voice System Overview

The voice system (`client/src/hooks/useJarvisVoice.ts`) is the most complex part of this project. It went through 10+ rebuilds. Read `docs/VOICE_BUGS_FIXED.md` before touching it.

**Three modes:**

```
OFFLINE → (say "Hey Jarvis") → AWAKE → (say "go to sleep") → OFFLINE
                                  ↕
                            PASSIVE (background logging)
```

**Key design decisions:**
- Uses **Web Speech API** for wake word detection and command transcription (not MediaRecorder + Whisper — that approach failed)
- ElevenLabs TTS plays via `HTMLAudioElement` — mic is muted while audio plays, then unmuted after
- Echo detection prevents Jarvis from hearing its own voice
- Safety timeout + watchdog timer prevent the mic from getting permanently stuck

---

## The Bugs We Fixed (So You Don't Have To)

See `docs/VOICE_BUGS_FIXED.md` for the full breakdown. Summary:

| Bug | Root Cause | Fix |
|---|---|---|
| Jarvis gets stuck in LISTENING, never processes | `audio.onended` never fires on deployed domain (autoplay policy) | Safety timeout forces mic reset after 8–15s |
| Mic permanently muted after speaking | `mutedForSpeechRef` never cleared | Watchdog timer polls every 20s, force-resets stuck states |
| Jarvis hears itself (echo loop) | TTS playing while mic was open | Stop SpeechRecognition completely during TTS, 1500ms cooldown after |
| Wake word activates but Jarvis doesn't respond | Pipeline lock set before LLM call completed | Moved lock to after wake word, released in `finally` block |
| VAD never detects speech | `audioLevelRef` stale in RAF loop | Sample analyser directly every 100ms |
| Double-talking / overlapping TTS | Multiple `speak()` calls queued | Token-based invalidation, single audio instance |
| Recognition never restarts after tab focus | No visibility change handler | Added `document.addEventListener('visibilitychange', ...)` |

---

## Cloud Agents (Optional Advanced Setup)

Jarvis can connect to and control background agents running on a cloud server. See `docs/CLOUD_AGENTS.md` for the full setup guide.

The cloud agent architecture:
- **Meta Ads Agent** — runs daily at 5am UTC, pulls ad performance, saves reports
- **Social Media Agent** — runs Sundays at 6am UTC, generates weekly content drafts
- **Video Editor Agent** — processes video review queue

The cloud API (`jarvis-cloud-api/main.py`) is a FastAPI service that aggregates agent data and exposes control endpoints. It runs via PM2 behind Nginx on your cloud server.

---

## Tests

```bash
pnpm test
```

38 tests covering:
- Auth (logout, session)
- Jarvis chat (intent classification, task creation rules, voice mode, skill routing, GHL integration, agent status)

---

## Contributing

This repo is shared as a learning resource for the Funnel Junkies community. If you build something on top of it, share it back.

---

## License

MIT — use it, modify it, build on it.

---

## Credits

Built by the Funnel Junkies community. Powered by [Manus](https://manus.im).
