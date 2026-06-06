/**
 * Jarvis Skills Engine
 * Inspired by: OpenJarvis/OpenJarvis, microsoft/JARVIS, JARVIS-ChatGPT, JARVIS-AGI,
 * kishanrajput23/Jarvis, AlexandreSajus/JARVIS, kalliope-project/kalliope,
 * QwenPaw, mattmaas/Jarvis-Assistant-for-HASS, isair/jarvis
 */

import { getDb } from "./db";
import { jarvisSkills } from "../drizzle/schema";
import { eq, sql } from "drizzle-orm";
import { invokeLLM } from "./_core/llm";
import { ENV } from "./_core/env";

// ── Skill Catalog (15 core skills from OpenJarvis/Hermes + custom) ────────────

export const SKILL_CATALOG = [
  {
    name: "web-search",
    category: "search",
    description: "Search the web using DuckDuckGo and return summarised results. Use for current events, facts, prices, news.",
  },
  {
    name: "news-digest",
    category: "search",
    description: "Fetch latest news headlines from RSS feeds. Returns top 5 stories from BBC, TechCrunch, and marketing news sources.",
  },
  {
    name: "weather",
    category: "search",
    description: "Get current weather and 3-day forecast for any city using Open-Meteo (no API key required).",
  },
  {
    name: "calendar-summary",
    category: "business",
    description: "Summarise today's calendar events from Google Calendar and return a spoken briefing.",
  },
  {
    name: "email-draft",
    category: "business",
    description: "Draft a professional email given context, recipient, and intent. Returns subject + body.",
  },
  {
    name: "task-create",
    category: "business",
    description: "Create a new task in the Jarvis task system with title, priority, and category.",
  },
  {
    name: "memory-search",
    category: "business",
    description: "Search Jarvis memory bank for relevant past decisions, notes, and context.",
  },
  {
    name: "research-papers",
    category: "search",
    description: "Search academic papers and research via Semantic Scholar API. Returns top 5 relevant papers.",
  },
  {
    name: "image-analysis",
    category: "media",
    description: "Analyse an image URL using LLM vision. Returns detailed description, objects, text, and insights.",
  },
  {
    name: "youtube-summary",
    category: "media",
    description: "Summarise a YouTube video by extracting transcript via yt-dlp and running LLM summarisation.",
  },
  {
    name: "pdf-extract",
    category: "media",
    description: "Extract and summarise text from a PDF URL. Returns key points and action items.",
  },
  {
    name: "rss-feed",
    category: "automation",
    description: "Fetch and parse any RSS feed URL. Returns latest 10 items with title, summary, and link.",
  },
  {
    name: "url-reader",
    category: "search",
    description: "Fetch and extract main content from any URL. Strips ads/nav and returns clean article text.",
  },
  {
    name: "home-assistant",
    category: "home",
    description: "Control Home Assistant entities (lights, switches, scenes). Requires HASS_URL and HASS_TOKEN secrets.",
  },
  {
    name: "project-bridge",
    category: "automation",
    description: "Fetch data from registered external Manus project endpoints and return latest snapshot.",
  },
] as const;

// ── Seed skills into DB (idempotent) ─────────────────────────────────────────

export async function seedSkills() {
  const db = await getDb();
  if (!db) return;
  const now = Date.now();
  for (const skill of SKILL_CATALOG) {
    const existing = await db.select().from(jarvisSkills).where(eq(jarvisSkills.name, skill.name)).limit(1);
    if (existing.length === 0) {
      await db.insert(jarvisSkills).values({
        name: skill.name,
        category: skill.category,
        description: skill.description,
        enabled: 1,
        usageCount: 0,
        createdAt: now,
      });
    }
  }
}

// ── Skill Implementations ─────────────────────────────────────────────────────

/** Web search via DuckDuckGo Instant Answer API */
export async function skillWebSearch(query: string): Promise<string> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(url, { headers: { "User-Agent": "Jarvis-AI/3.5" } });
    const data = await res.json() as {
      AbstractText?: string;
      Answer?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };

    const parts: string[] = [];
    if (data.AbstractText) parts.push(data.AbstractText);
    if (data.Answer) parts.push(`Answer: ${data.Answer}`);
    if (data.RelatedTopics?.length) {
      const topics = data.RelatedTopics.slice(0, 3)
        .filter(t => t.Text)
        .map(t => `• ${t.Text}`);
      if (topics.length) parts.push("Related:\n" + topics.join("\n"));
    }

    if (parts.length === 0) {
      // Fallback: use LLM with web knowledge
      const llmRes = await invokeLLM({
        messages: [
          { role: "system", content: "You are a web search assistant. Answer the query concisely with facts." },
          { role: "user", content: `Search query: ${query}` },
        ],
      });
      return llmRes.choices[0]?.message?.content as string || "No results found.";
    }

    return parts.join("\n\n");
  } catch {
    return `Search failed for: ${query}`;
  }
}

/** News digest via RSS (BBC + TechCrunch + Marketing news) */
export async function skillNewsDigest(): Promise<string> {
  const feeds = [
    "https://feeds.bbci.co.uk/news/rss.xml",
    "https://techcrunch.com/feed/",
    "https://feeds.feedburner.com/entrepreneur/latest",
  ];

  const allItems: string[] = [];

  for (const feedUrl of feeds) {
    try {
      const res = await fetch(feedUrl, { signal: AbortSignal.timeout(5000) });
      const xml = await res.text();
      // Simple XML title extraction
      const titles = Array.from(xml.matchAll(/<title><!\[CDATA\[(.*?)\]\]><\/title>|<title>(.*?)<\/title>/g))
        .slice(1, 4)
        .map(m => m[1] || m[2])
        .filter(Boolean);
      allItems.push(...titles);
    } catch {
      // Skip failed feeds
    }
  }

  if (allItems.length === 0) return "Unable to fetch news at this time.";
  return `Latest Headlines:\n${allItems.slice(0, 8).map((t, i) => `${i + 1}. ${t}`).join("\n")}`;
}

/** Weather via Open-Meteo (no API key required) */
export async function skillWeather(city: string): Promise<string> {
  try {
    // Geocode city
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`
    );
    const geoData = await geoRes.json() as { results?: Array<{ latitude: number; longitude: number; name: string; country: string }> };
    if (!geoData.results?.length) return `Could not find weather data for ${city}.`;

    const { latitude, longitude, name, country } = geoData.results[0];

    const weatherRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weathercode,windspeed_10m&daily=temperature_2m_max,temperature_2m_min,weathercode&timezone=auto&forecast_days=3`
    );
    const w = await weatherRes.json() as {
      current: { temperature_2m: number; weathercode: number; windspeed_10m: number };
      daily: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; weathercode: number[] };
    };

    const wmoCode: Record<number, string> = {
      0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
      45: "Foggy", 51: "Light drizzle", 61: "Slight rain", 63: "Moderate rain",
      71: "Slight snow", 80: "Rain showers", 95: "Thunderstorm",
    };

    const condition = wmoCode[w.current.weathercode] || "Unknown";
    const lines = [
      `Weather in ${name}, ${country}:`,
      `Now: ${w.current.temperature_2m}°C, ${condition}, Wind ${w.current.windspeed_10m} km/h`,
    ];

    for (let i = 0; i < 3; i++) {
      const day = new Date(w.daily.time[i]).toLocaleDateString("en-US", { weekday: "short" });
      lines.push(`${day}: ${w.daily.temperature_2m_min[i]}–${w.daily.temperature_2m_max[i]}°C, ${wmoCode[w.daily.weathercode[i]] || "Mixed"}`);
    }

    return lines.join("\n");
  } catch {
    return `Weather lookup failed for ${city}.`;
  }
}

/** RSS feed reader */
export async function skillRssFeed(feedUrl: string): Promise<string> {
  try {
    const res = await fetch(feedUrl, { signal: AbortSignal.timeout(8000) });
    const xml = await res.text();

    const items = Array.from(xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/g)).slice(0, 10);
    const parsed = items.map(item => {
      const titleMatch = item[1].match(/<title><!\[CDATA\[(.*?)\]\]><\/title>|<title>(.*?)<\/title>/);
      const linkMatch = item[1].match(/<link>(.*?)<\/link>/);
      const title = titleMatch ? (titleMatch[1] || titleMatch[2]) : "No title";
      const link = linkMatch ? linkMatch[1].trim() : "";
      return `• ${title}${link ? ` — ${link}` : ""}`;
    });

    return parsed.length ? `RSS Feed (${feedUrl}):\n${parsed.join("\n")}` : "No items found in feed.";
  } catch {
    return `Failed to fetch RSS feed: ${feedUrl}`;
  }
}

/** URL content reader */
export async function skillReadUrl(url: string): Promise<string> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      headers: { "User-Agent": "Jarvis-AI/3.5" },
    });
    const html = await res.text();

    // Strip HTML tags and extract text
    const text = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 3000);

    // Summarise with LLM
    const summary = await invokeLLM({
      messages: [
        { role: "system", content: "Extract and summarise the key information from this web page content. Be concise." },
        { role: "user", content: text },
      ],
    });

    return summary.choices[0]?.message?.content as string || text.slice(0, 500);
  } catch {
    return `Failed to read URL: ${url}`;
  }
}

/** Image analysis via LLM vision */
export async function skillAnalyzeImage(imageUrl: string, question?: string): Promise<string> {
  try {
    const prompt = question || "Describe this image in detail. What do you see? What is the context? Any text visible?";
    const res = await invokeLLM({
      messages: [
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: imageUrl, detail: "high" } },
            { type: "text", text: prompt },
          ],
        },
      ],
    });
    return res.choices[0]?.message?.content as string || "Could not analyse image.";
  } catch {
    return "Image analysis failed.";
  }
}

/** YouTube video summariser */
export async function skillYoutubeSummary(videoUrl: string): Promise<string> {
  try {
    // Extract video ID
    const idMatch = videoUrl.match(/(?:v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    if (!idMatch) return "Invalid YouTube URL.";

    const videoId = idMatch[1];

    // Try to get transcript via YouTube's timedtext API
    const transcriptUrl = `https://www.youtube.com/api/timedtext?v=${videoId}&lang=en&fmt=json3`;
    const res = await fetch(transcriptUrl, { signal: AbortSignal.timeout(8000) });

    let transcriptText = "";
    if (res.ok) {
      const data = await res.json() as { events?: Array<{ segs?: Array<{ utf8?: string }> }> };
      transcriptText = data.events
        ?.flatMap(e => e.segs?.map(s => s.utf8 || "") || [])
        .join(" ")
        .replace(/\n/g, " ")
        .slice(0, 4000) || "";
    }

    if (!transcriptText) {
      return `Could not extract transcript for ${videoUrl}. Please provide the video content directly.`;
    }

    const summary = await invokeLLM({
      messages: [
        { role: "system", content: "Summarise this YouTube video transcript. Extract key points, insights, and action items." },
        { role: "user", content: `Video: ${videoUrl}\n\nTranscript:\n${transcriptText}` },
      ],
    });

    return summary.choices[0]?.message?.content as string || "Could not summarise video.";
  } catch {
    return `YouTube summary failed for: ${videoUrl}`;
  }
}

/** Email draft generator */
export async function skillDraftEmail(context: string, recipient: string, intent: string): Promise<{ subject: string; body: string }> {
  const res = await invokeLLM({
    messages: [
      {
        role: "system",
        content: `You are a professional email writer for YOUR_NAME, founder of YOUR_BUSINESS. 
Write concise, action-oriented emails. YOUR style: direct, value-first, no fluff.
Return JSON with "subject" and "body" fields only.`,
      },
      {
        role: "user",
        content: `Write an email to: ${recipient}\nIntent: ${intent}\nContext: ${context}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "email_draft",
        strict: true,
        schema: {
          type: "object",
          properties: {
            subject: { type: "string" },
            body: { type: "string" },
          },
          required: ["subject", "body"],
          additionalProperties: false,
        },
      },
    },
  });

  const content = res.choices[0]?.message?.content;
  if (typeof content === "string") {
    return JSON.parse(content);
  }
  return { subject: "Follow-up", body: "Please follow up on our previous conversation." };
}

/** Home Assistant entity control */
export async function skillHomeAssistant(action: string, entityId: string): Promise<string> {
  const hassUrl = (ENV as unknown as Record<string, string>)["HASS_URL"];
  const hassToken = (ENV as unknown as Record<string, string>)["HASS_TOKEN"];

  if (!hassUrl || !hassToken) {
    return "Home Assistant is not configured. Please add HASS_URL and HASS_TOKEN secrets.";
  }

  try {
    const domain = entityId.split(".")[0];
    const service = action === "toggle" ? "toggle" : action === "on" ? "turn_on" : "turn_off";

    const res = await fetch(`${hassUrl}/api/services/${domain}/${service}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${hassToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ entity_id: entityId }),
    });

    if (res.ok) return `${entityId} ${service} executed successfully.`;
    return `Home Assistant command failed: ${res.statusText}`;
  } catch {
    return "Home Assistant connection failed.";
  }
}

/** Update skill usage stats */
export async function trackSkillUsage(skillName: string) {
  try {
    const db = await getDb();
    if (!db) return;
    await db
      .update(jarvisSkills)
      .set({ lastUsed: Date.now(), usageCount: sql`usageCount + 1` })
      .where(eq(jarvisSkills.name, skillName));
  } catch {
    // Non-critical
  }
}

// ── Spotify Skill ──────────────────────────────────────────────────────────────

/** Get Spotify OAuth token from env or stored token */
async function getSpotifyToken(): Promise<string | null> {
  const clientId = (ENV as unknown as Record<string, string>)["SPOTIFY_CLIENT_ID"];
  const clientSecret = (ENV as unknown as Record<string, string>)["SPOTIFY_CLIENT_SECRET"];
  if (!clientId || !clientSecret) return null;

  try {
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      },
      body: "grant_type=client_credentials",
    });
    if (!res.ok) return null;
    const data = await res.json() as { access_token?: string };
    return data.access_token ?? null;
  } catch {
    return null;
  }
}

/** Search Spotify for a track or artist */
export async function skillSpotifySearch(query: string): Promise<string> {
  const token = await getSpotifyToken();
  if (!token) return "Spotify is not configured. Please add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET secrets.";

  try {
    const res = await fetch(
      `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track,artist&limit=5`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return `Spotify search failed: ${res.statusText}`;
    const data = await res.json() as {
      tracks?: { items?: Array<{ name: string; artists: Array<{ name: string }>; uri: string }> };
      artists?: { items?: Array<{ name: string; uri: string }> };
    };

    const tracks = data.tracks?.items?.map(t => `"${t.name}" by ${t.artists.map(a => a.name).join(", ")} (${t.uri})`).join("\n") || "No tracks found";
    return `Spotify search results for "${query}":\n${tracks}`;
  } catch {
    return "Spotify search failed.";
  }
}

/** Get currently playing track on Spotify (requires user OAuth token) */
export async function skillSpotifyNowPlaying(accessToken: string): Promise<string> {
  try {
    const res = await fetch("https://api.spotify.com/v1/me/player/currently-playing", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 204) return "Nothing is currently playing on Spotify.";
    if (!res.ok) return `Spotify error: ${res.statusText}`;
    const data = await res.json() as {
      item?: { name: string; artists: Array<{ name: string }> };
      is_playing?: boolean;
    };
    if (!data.item) return "Nothing is currently playing.";
    const state = data.is_playing ? "▶ Playing" : "⏸ Paused";
    return `${state}: "${data.item.name}" by ${data.item.artists.map(a => a.name).join(", ")}`;
  } catch {
    return "Could not retrieve Spotify playback status.";
  }
}

/** Control Spotify playback (requires user OAuth token) */
export async function skillSpotifyControl(action: "play" | "pause" | "next" | "previous", accessToken: string): Promise<string> {
  const endpoints: Record<string, { method: string; path: string }> = {
    play: { method: "PUT", path: "/me/player/play" },
    pause: { method: "PUT", path: "/me/player/pause" },
    next: { method: "POST", path: "/me/player/next" },
    previous: { method: "POST", path: "/me/player/previous" },
  };

  const endpoint = endpoints[action];
  if (!endpoint) return `Unknown Spotify action: ${action}`;

  try {
    const res = await fetch(`https://api.spotify.com/v1${endpoint.path}`, {
      method: endpoint.method,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.ok || res.status === 204) return `Spotify: ${action} executed.`;
    return `Spotify control failed: ${res.statusText}`;
  } catch {
    return "Spotify control failed.";
  }
}
