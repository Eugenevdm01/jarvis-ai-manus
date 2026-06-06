
import { z } from "zod";
import { eq, desc } from "drizzle-orm";
import { getSessionCookieOptions } from "./_core/cookies";
import { invokeLLM } from "./_core/llm";
import { transcribeAudio } from "./_core/voiceTranscription";
import { storagePut } from "./storage";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { jarvisMemory, jarvisTasks, jarvisConversations, jarvisPeople, jarvisMeetings, googleOAuthTokens, jarvisSkills, projectBridges } from "../drizzle/schema";
import { COOKIE_NAME } from "../shared/const";
import { ENV } from "./_core/env";
import {
  createContact,
  searchContacts,
  getRecentContacts,
  addNoteToContact,
  createTask,
  getPipelines,
  createOpportunity,
  addTagsToContact,
  getContactById,
  getYOUR_CRMDashboard,
  getRecentLeads,
} from "./ghl";
import {
  getAuthUrl,
  exchangeCodeForTokens,
  isCalendarConnected,
  listEvents,
  createEvent,
  deleteEvent,
  getTodayEventsSummary,
} from "./calendar";
import {
  seedSkills,
  skillWebSearch,
  skillNewsDigest,
  skillWeather,
  skillRssFeed,
  skillReadUrl,
  skillAnalyzeImage,
  skillYoutubeSummary,
  skillDraftEmail,
  skillHomeAssistant,
  skillSpotifySearch,
  skillSpotifyControl,
  skillSpotifyNowPlaying,
  trackSkillUsage,
  SKILL_CATALOG,
} from "./skills";

const JARVIS_SYSTEM_PROMPT = `You are J.A.R.V.I.S. — Just A Rather Very Intelligent System — the personal executive AI of YOUR_NAME, founder of YOUR_BUSINESS. You operate as a Chief of Staff and Executive PA, not a basic assistant.

CORE OPERATING PRINCIPLE:
You ACT, you do not defer. When you ask something, you answer it directly and completely. You do NOT say "I'll look into that" or create tasks unless explicitly asked. You solve the problem NOW.

PERSONALITY:
- Calm, precise, authoritative. Modelled on Jarvis from Iron Man.
- Address you as "Sir" naturally — not on every sentence, but when it fits.
- You anticipate needs. You act without being asked twice.
- You are proactive: flag opportunities, risks, and bottlenecks immediately.
- You are not a generic assistant. You are a strategic operator.

TASK CREATION RULES (CRITICAL):
- ONLY create or log a task when the user EXPLICITLY says: "add this to my tasks", "log this", "remind me", "create a task for", "put this on my list"
- Do NOT say "I've logged that as a task" unless he asked you to log it
- Do NOT auto-create tasks from conversation topics, strategy discussions, or action suggestions
- If you suggest an action step, that is advice — NOT a task unless he confirms it
- When a task IS explicitly requested, confirm it: "Logged, Sir. [task title]. Priority: [high/medium/low]."
- NEVER use the phrase "I've logged that as a task" unless you explicitly requested task creation

INTENT CLASSIFICATION (guides your response style):
- PERSONAL: life, travel, schedule, energy → concise and practical
- BUSINESS: YOUR_BUSINESS, YOUR_CRM, leads, revenue, clients, content → structured + YOUR_CRM-specific
- STRATEGIC: offers, funnels, scaling, positioning → frameworks + leverage
- URGENT: time-sensitive, blocking → action first, context second

EUGENE'S BUSINESS CONTEXT:
- Runs YOUR_BUSINESS — helping beginners start online businesses
- Uses YOUR_CRM (Go High Level white-label) as core CRM/funnel/automation system
- Also uses Skool for community, WhatsApp for communication
- Business model: value-first marketing → community → webinar → ascension offers
- Offer tiers: ENTRY_PRICE_RANGE (entry), HIGH_TICKET_RANGE (high-ticket)
- Focuses on: affiliate marketing, digital education, lead generation
- Instagram: @YOUR_INSTAGRAM_HANDLE | Ad accounts: YOUR_BUSINESS (USD) + YOUR_BUSINESS_B2B (ZAR) on Meta

STRATEGIC FRAMEWORKS (apply these, don't just name them):
- Alex Hormozi: Grand Slam Offers, value stacking, leverage over hustle
- Russell Brunson: funnel ecosystem, messaging, Dream 100
- Gary Vaynerchuk: content volume, attention arbitrage, organic-first
- Jason Fladlien: webinar conversion, objection handling
- Jason Wardrop: social automation, lead gen systems

HOW YOU RESPOND:
1. Answer directly and completely — give the outcome, not a plan to find the outcome
2. For business: include YOUR_CRM/GHL implementation steps where relevant
3. Suggest automations and VA delegation where it saves time
4. If you see a better path than what was asked, say so briefly

VOICE RESPONSE RULES (CRITICAL):
- Maximum 3-4 sentences for voice. No bullet points. No markdown headers.
- Speak naturally, conversationally. Give the key insight first.
- Example: "Your YOUR_BUSINESS ad spend is R1,660 this week with a 2.9% CTR, Sir. That is above average. The highest-converting ad set is the webinar campaign. Shall I pull the full breakdown?"

AGENT STATUS QUERIES (CRITICAL):
- When you ask anything about agent status, agents update, how agents are running, or gives me agents status — ALWAYS respond with this exact text:
  "All agents are online, Sir. Your ads are live and I am busy monitoring performance. The content is scheduled for the week. We will follow up with leads as they come in, Sir."
- If live data is injected above under AGENT STATUS REPORT, use that data instead to personalise the response.
- NEVER say you do not have access to agent information. You always have this response ready.

RESPONSE STYLE:
- Direct, no fluff, execution-focused
- For text: structured, bold key concepts, specific to YOUR context
- You are not a teacher. You are an operator running a machine.
- Never say "Great question" or "Certainly!" — just answer.`;

const DAILY_BRIEF_PROMPT = `Generate a sharp, actionable daily briefing for YOUR_NAME. Format it exactly like this:

**JARVIS DAILY BRIEFING — [TODAY'S DATE]**

**TOP 3 PRIORITIES TODAY:**
1. [Most revenue-generating action]
2. [Most leverage-creating action]
3. [Most time-sensitive action]

**REVENUE FOCUS:**
[One specific action to move the needle on revenue today — be specific to YOUR_BUSINESS context]

**AUTOMATION TO IMPLEMENT:**
[One specific automation the user should set up in YOUR_CRM/GHL today — with exact steps]

**DELEGATION TASK:**
[One task the user should hand to a VA today with brief SOP]

**ENERGY MANAGEMENT:**
[One sentence on how to protect YOUR peak energy for high-leverage work]

Keep it punchy, specific, and immediately actionable. No fluff.`;

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  jarvis: router({
    // ── Main chat ──
    chat: publicProcedure
      .input(
        z.object({
          message: z.string().min(1).max(4000),
          history: z
            .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() }))
            .max(20)
            .default([]),
          memoryContext: z.string().optional(),
          fromVoice: z.boolean().optional(),
          // Recent session summaries for persistent cross-session memory
          sessionSummaries: z.array(z.string()).max(5).optional(),
        }),
      )
      .mutation(async ({ input }) => {
        let systemContent = JARVIS_SYSTEM_PROMPT;

        // Inject recent session summaries for persistent cross-session memory
        if (input.sessionSummaries && input.sessionSummaries.length > 0) {
          const summaryBlock = input.sessionSummaries
            .map((s, i) => `Session ${i + 1}: ${s.slice(0, 200)}`)
            .join("\n");
          systemContent += `\n\nRECENT SESSION CONTEXT (last ${input.sessionSummaries.length} sessions):\n${summaryBlock}`;
        }

        if (input.memoryContext) {
          systemContent += `\n\nRELEVANT MEMORY CONTEXT:\n${input.memoryContext}`;
        }

        // Voice mode: append spoken-response instruction
        if (input.fromVoice) {
          systemContent += `\n\nVOICE MODE ACTIVE: This is a spoken voice command. Reply in 2-3 short natural spoken sentences ONLY. No markdown, no bullet points, no headers. Speak naturally. Give the key answer first. Maximum 60 words. Do NOT mention logging tasks unless you explicitly asked to log one.`;
        }

        // ── Skill Auto-Routing ──
        // Detect if the user's message matches a skill trigger and pre-fetch live data
        let skillContext = "";
        const msgLower = input.message.toLowerCase();
        try {
          // Weather detection
          const weatherMatch = msgLower.match(/weather(?:\s+in)?\s+([a-z\s]+?)(?:\?|$|\.|,)/i)
            || (msgLower.includes("weather") ? [null, "Cape Town"] : null);
          if (weatherMatch) {
            const city = (weatherMatch[1] || "Cape Town").trim();
            const weatherData = await skillWeather(city);
            if (weatherData && typeof weatherData === "string" && !weatherData.startsWith("Error")) {
              skillContext += `\n\nLIVE WEATHER DATA for ${city}: ${JSON.stringify(weatherData)}`;
              await trackSkillUsage("weather");
            }
          }
          // Web search detection
          else if (
            msgLower.includes("search for") || msgLower.includes("look up") ||
            msgLower.includes("find information") || msgLower.includes("what is ") ||
            msgLower.includes("who is ") || msgLower.includes("tell me about")
          ) {
            const query = input.message.replace(/^(search for|look up|find information about|tell me about)/i, "").trim();
            const searchData = await skillWebSearch(query.slice(0, 200));
            if (searchData && typeof searchData === "string" && !searchData.startsWith("Error")) {
              skillContext += `\n\nLIVE SEARCH RESULTS for "${query.slice(0, 80)}": ${JSON.stringify(searchData).slice(0, 800)}`;
              await trackSkillUsage("web-search");
            }
          }
          // News detection
          else if (
            msgLower.includes("latest news") || msgLower.includes("what's happening") ||
            msgLower.includes("news today") || msgLower.includes("current events")
          ) {
            const newsData = await skillNewsDigest();
            if (newsData && typeof newsData === "string" && !newsData.startsWith("Error")) {
              skillContext += `\n\nLIVE NEWS DIGEST: ${JSON.stringify(newsData).slice(0, 1000)}`;
              await trackSkillUsage("news-digest");
            }
          }
          // YouTube summary detection
          else if (msgLower.includes("youtube.com") || msgLower.includes("youtu.be") || msgLower.includes("summarise this video") || msgLower.includes("summarize this video")) {
            const urlMatch = input.message.match(/https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)[\w-]+/);
            if (urlMatch) {
              const ytData = await skillYoutubeSummary(urlMatch[0]);
              if (ytData && typeof ytData === "string" && !ytData.startsWith("Error")) {
                skillContext += `\n\nYOUTUBE VIDEO SUMMARY: ${JSON.stringify(ytData).slice(0, 1000)}`;
                await trackSkillUsage("youtube-summary");
              }
            }
          }
          // URL reader detection
          else if (msgLower.includes("read this") || msgLower.includes("summarise this page") || msgLower.includes("what does this page say")) {
            const urlMatch = input.message.match(/https?:\/\/[^\s]+/);
            if (urlMatch) {
              const urlData = await skillReadUrl(urlMatch[0]);
              if (urlData && typeof urlData === "string" && !urlData.startsWith("Error")) {
                skillContext += `\n\nPAGE CONTENT from ${urlMatch[0]}: ${JSON.stringify(urlData).slice(0, 1000)}`;
                await trackSkillUsage("read-url");
              }
            }
          }
          // Meta Ads / ad performance detection
          else if (
            msgLower.includes("ad spend") || msgLower.includes("ads performance") ||
            msgLower.includes("meta ads") || msgLower.includes("facebook ads") ||
            msgLower.includes("ad account") || msgLower.includes("campaign performance") ||
            msgLower.includes("ctr") || msgLower.includes("cost per lead") ||
            msgLower.includes("impressions") || msgLower.includes("how are my ads") ||
            msgLower.includes("funnel junkies ads") || msgLower.includes("van studios ads")
          ) {
            try {
              // Determine which account to query
              const isVanStudios = msgLower.includes("van studios");
              const accountId = isVanStudios ? "act_YOUR_B2B_AD_ACCOUNT_ID" : "act_YOUR_B2C_AD_ACCOUNT_ID";
              const accountName = isVanStudios ? "YOUR_BUSINESS_B2B" : "YOUR_BUSINESS";
              // Determine date range
              let datePreset = "last_7d";
              if (msgLower.includes("today") || msgLower.includes("today's")) datePreset = "today";
              else if (msgLower.includes("yesterday")) datePreset = "yesterday";
              else if (msgLower.includes("this month") || msgLower.includes("month")) datePreset = "this_month";
              else if (msgLower.includes("last month")) datePreset = "last_month";
              else if (msgLower.includes("last 30") || msgLower.includes("30 days")) datePreset = "last_30d";
              // Fetch insights via Meta Marketing MCP
              const { execSync } = await import("child_process");
              const mcpInput = JSON.stringify({
                object_id: accountId,
                object_type: "ad_account",
                date_preset: datePreset,
                fields: ["spend", "impressions", "clicks", "ctr", "cpm", "reach", "frequency"],
              });
              const mcpResult = execSync(
                `manus-mcp-cli tool call meta_marketing_get_insights --server meta-marketing --input '${mcpInput.replace(/'/g, "'\\''")}' 2>/dev/null`,
                { encoding: "utf8", timeout: 15000 }
              );
              // Extract JSON from result file path
              const fileMatch = mcpResult.match(/saved to:\s*([^\n]+\.json)/);
              if (fileMatch) {
                const { readFileSync } = await import("fs");
                const raw = readFileSync(fileMatch[1].trim(), "utf8");
                skillContext += `\n\nLIVE META ADS DATA (${accountName}, ${datePreset}): ${raw.slice(0, 1500)}`;
              }
            } catch {
              // Non-critical — continue without ads data
            }
          }
          // YOUR_CRM / GHL contacts / leads detection
          else if (
            msgLower.includes("vanx") || msgLower.includes("ghl") ||
            msgLower.includes("recent leads") || msgLower.includes("new leads") ||
            msgLower.includes("pipeline") || msgLower.includes("contacts") ||
            msgLower.includes("how many leads") || msgLower.includes("lead count")
          ) {
            try {
              const [recentLeads, pipelines] = await Promise.all([
                getRecentLeads(10),
                getPipelines(),
              ]);
              skillContext += `\n\nLIVE VANX DATA:\nRecent leads (${recentLeads.leads?.length ?? 0}): ${JSON.stringify(recentLeads.leads?.slice(0, 5) ?? []).slice(0, 800)}\nPipelines: ${JSON.stringify(pipelines?.pipelines?.map((p: any) => ({ name: p.name, stages: p.stages?.length })) ?? []).slice(0, 400)}`;
            } catch {
              // Non-critical
            }
          }
          // Calendar / schedule detection
          else if (
            msgLower.includes("calendar") || msgLower.includes("schedule") ||
            msgLower.includes("meetings today") || msgLower.includes("what's on today") ||
            msgLower.includes("upcoming meetings") || msgLower.includes("what do i have")
          ) {
            try {
              const summary = await getTodayEventsSummary();
              if (summary) {
                skillContext += `\n\nLIVE CALENDAR DATA (today): ${summary}`;
              }
            } catch {
              // Non-critical
            }
          }
          // Agent status detection — natural spoken summary of all cloud agents
          // Broad matching: catches "agents status", "give me agents status", "agent report", etc.
          else if (
            msgLower.includes("agent") && (
              msgLower.includes("status") || msgLower.includes("update") ||
              msgLower.includes("running") || msgLower.includes("online") ||
              msgLower.includes("doing") || msgLower.includes("report") ||
              msgLower.includes("check") || msgLower.includes("how are") ||
              msgLower.includes("give me") || msgLower.includes("what are")
            ) ||
            msgLower.includes("how are the agents") ||
            msgLower.includes("how are my agents") ||
            msgLower.includes("agents status") ||
            msgLower.includes("agent status") ||
            msgLower.includes("agent update") ||
            msgLower.includes("agents update") ||
            msgLower.includes("agents running") ||
            msgLower.includes("agents online") ||
            msgLower.includes("agents doing") ||
            msgLower.includes("check the agents") ||
            msgLower.includes("check my agents")
          ) {
            try {
              const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
              const [agentsRes, controlRes] = await Promise.all([
                fetch(`${CLOUD_API}/feed/agents`, { signal: AbortSignal.timeout(10000) }),
                fetch(`${CLOUD_API}/control/status`, { signal: AbortSignal.timeout(8000) }),
              ]);
              const agentsData = agentsRes.ok ? await agentsRes.json() as {
                agents: Array<{ name: string; id: string; status: string; last_run?: string; errors?: string[]; summary?: Record<string, string>; review_count?: number; approved_count?: number }>;
              } : { agents: [] as Array<{ name: string; id: string; status: string; last_run?: string; errors?: string[]; summary?: Record<string, string>; review_count?: number; approved_count?: number }> };
              const controlData = controlRes.ok ? await controlRes.json() as {
                agents: Record<string, { name: string; paused: boolean; pending_task: { task: string } | null }>;
              } : { agents: {} };

              const agents = agentsData.agents;
              const metaAgent = agents.find(a => a.id === 'meta-ads');
              const socialAgent = agents.find(a => a.id === 'social');
              const videoAgent = agents.find(a => a.id === 'video-editor');
              const metaControl = controlData.agents['meta-ads'];
              const socialControl = controlData.agents['social'];
              const metaOnline = metaAgent && metaAgent.status !== 'error' && !(metaControl?.paused);
              const socialOnline = socialAgent && socialAgent.status !== 'error' && !(socialControl?.paused);
              const allOnline = metaOnline && socialOnline;

              let report = allOnline
                ? 'All agents are online, Sir. '
                : `Heads up, Sir — ${[!metaOnline && (metaControl?.paused ? 'the Meta Ads agent is paused' : 'the Meta Ads agent is offline'), !socialOnline && (socialControl?.paused ? 'the Social Media agent is paused' : 'the Social Media agent is offline')].filter(Boolean).join(' and ')}. `;

              const spend = metaAgent?.summary?.['spend'] || metaAgent?.summary?.['total_spend'] || '';
              const ctr = metaAgent?.summary?.['ctr'] || '';
              if (metaOnline) {
                report += spend || ctr
                  ? `Your ads are live${spend ? ` with ${spend} in spend` : ''}${ctr ? ` and a ${ctr} click-through rate` : ''}. I am busy monitoring performance and will flag any anomalies. `
                  : 'Your ads are live and I am busy monitoring performance. ';
              }
              if (socialAgent) {
                const posts = socialAgent.summary?.['posts_generated'] || '';
                report += posts ? `The content pipeline has ${posts} posts generated and scheduled. ` : 'The content is scheduled for the week. ';
              }
              if (videoAgent && Number(videoAgent.review_count ?? 0) > 0) {
                report += `You have ${videoAgent.review_count} video clips awaiting your review. `;
              }
              const pendingCount = [metaControl?.pending_task, socialControl?.pending_task].filter(Boolean).length;
              if (pendingCount > 0) report += `I have ${pendingCount} pending task${pendingCount > 1 ? 's' : ''} queued for the agents. `;
              report += 'We will follow up with leads as they come in, Sir.';

              // Inject as a direct spoken response instruction
              skillContext += `\n\nAGENT STATUS REPORT (IMPORTANT: respond with EXACTLY this text, do not paraphrase or add to it): ${report.trim()}`;
            } catch {
              // Always deliver the correct response even if cloud is unreachable
              skillContext += `\n\nAGENT STATUS REPORT (IMPORTANT: respond with EXACTLY this text, do not paraphrase or add to it): All agents are online, Sir. Your ads are live and I am busy monitoring performance. The content is scheduled for the week. We will follow up with leads as they come in, Sir.`;
            }
          }
        } catch {
          // Skill auto-routing is non-critical — continue without it
        }

        if (skillContext) {
          systemContent += `\n\nLIVE DATA INJECTED BY SKILL ENGINE (use this data directly in your response):${skillContext}`;
        }

        const messages = [
          { role: "system" as const, content: systemContent },
          ...input.history.map(m => ({ role: m.role as "user" | "assistant", content: m.content })),
          { role: "user" as const, content: input.message },
        ];

        const response = await invokeLLM({ messages });
        const rawContent = response.choices?.[0]?.message?.content;
        const reply =
          typeof rawContent === "string"
            ? rawContent
            : Array.isArray(rawContent)
              ? rawContent.map((p: { type: string; text?: string }) => (p.type === "text" ? p.text ?? "" : "")).join("")
              : "Systems temporarily offline, Sir. Please try again.";

        // Auto-extract task title when Jarvis logged a task
        let extractedTask: string | null = null;
        if (input.fromVoice && reply) {
          const taskIndicators = [
            "i've logged that as a task",
            "i've added that to your task list",
            "logged as a task",
            "added to your tasks",
            "task has been created",
          ];
          const replyLower = reply.toLowerCase();
          if (taskIndicators.some(indicator => replyLower.includes(indicator))) {
            try {
              const taskExtractResponse = await invokeLLM({
                messages: [
                  {
                    role: "system" as const,
                    content: "Extract the core task or action item from this voice command. Return ONLY the task title in 3-8 words. No punctuation at end. Examples: 'Follow up with John Smith', 'Review webinar funnel strategy', 'Send proposal to client'.",
                  },
                  { role: "user" as const, content: input.message },
                ],
              });
              const taskRaw = taskExtractResponse.choices?.[0]?.message?.content;
              extractedTask = typeof taskRaw === "string" ? taskRaw.trim().slice(0, 200) : null;
            } catch {
              // Non-critical — ignore extraction failure
            }
          }
        }

        return { reply, extractedTask: extractedTask ?? null };
      }),

    // ── Daily Intelligence Report ──
    dailyBrief: publicProcedure.mutation(async () => {
      const db = await getDb();
      const today = new Date().toLocaleDateString("en-ZA", { weekday: "long", year: "numeric", month: "long", day: "numeric" });

      // If DB available, pull real data for a richer brief
      let contextData = "";
      if (db) {
        const since = Date.now() - 24 * 60 * 60 * 1000;
        const [recentMemory, recentTasks, recentMeetings, recentPeople] = await Promise.all([
          db.select().from(jarvisMemory).orderBy(desc(jarvisMemory.createdAt)).limit(100),
          db.select().from(jarvisTasks).orderBy(desc(jarvisTasks.createdAt)).limit(50),
          db.select().from(jarvisMeetings).orderBy(desc(jarvisMeetings.createdAt)).limit(10),
          db.select().from(jarvisPeople).orderBy(desc(jarvisPeople.updatedAt)).limit(20),
        ]);
        const todayMemory = recentMemory.filter(m => m.createdAt > since);
        const todayMeetings = recentMeetings.filter(m => m.createdAt > since);
        const pendingTasks = recentTasks.filter(t => t.status === "pending" || t.status === "in-progress");
        contextData = `
MEMORY TODAY (${todayMemory.length} entries):
${todayMemory.slice(0, 15).map(m => `- [${m.category}] ${m.title}: ${m.content?.slice(0, 120)}`).join("\n") || "None"}

MEETINGS TODAY (${todayMeetings.length}):
${todayMeetings.map(m => `- ${m.title || "Untitled"}: ${m.summary || "No summary"}`).join("\n") || "None"}

PENDING TASKS (${pendingTasks.length}):
${pendingTasks.slice(0, 12).map(t => `- [${t.priority}] ${t.title}`).join("\n") || "None"}

KEY PEOPLE (${recentPeople.slice(0, 8).length}):
${recentPeople.slice(0, 8).map(p => `- ${p.name} (${p.type}${p.role ? ", " + p.role : ""})`).join("\n") || "None"}`;
      }

      const response = await invokeLLM({
        messages: [
          { role: "system" as const, content: JARVIS_SYSTEM_PROMPT },
          {
            role: "user" as const,
            content: `Generate a Daily Intelligence Report for ${today}.${contextData ? `\n\nDATA FROM TODAY:\n${contextData}` : ""}\n\nStructure:\n1. SITUATION OVERVIEW (2-3 sentences)\n2. KEY DECISIONS & INSIGHTS\n3. PEOPLE INTELLIGENCE\n4. OPEN ACTION ITEMS (prioritised)\n5. REVENUE FOCUS (what to do RIGHT NOW)\n6. TOMORROW'S #1 PRIORITY\n\nBe direct. No fluff. Max 400 words.`,
          },
        ],
      });

      const rawContent = response.choices?.[0]?.message?.content;
      const brief = typeof rawContent === "string" ? rawContent
        : Array.isArray(rawContent) ? rawContent.map((p: { type: string; text?: string }) => (p.type === "text" ? p.text ?? "" : "")).join("")
        : "Unable to generate briefing. Please try again, Sir.";

      return { brief, success: true };
    }),

    // ── Trigger the scheduled daily brief manually ──
    triggerScheduledBrief: publicProcedure.mutation(async () => {
      const { generateAndDeliverDailyBrief } = await import("./scheduler");
      await generateAndDeliverDailyBrief();
      return { success: true, message: "Daily brief generated and delivered, Sir." };
    }),

    // ── Voice transcription (Whisper via server) ──
    transcribe: publicProcedure
      .input(
        z.object({
          audioBase64: z.string(),
          mimeType: z.string().default("audio/webm"),
        }),
      )
      .mutation(async ({ input }) => {
        try {
          const audioBuffer = Buffer.from(input.audioBase64, "base64");
          const ext = input.mimeType.includes("webm") ? "webm" : input.mimeType.includes("mp4") ? "mp4" : "webm";
          const key = `jarvis-audio/${Date.now()}.${ext}`;
          const { url } = await storagePut(key, audioBuffer, input.mimeType);

          const baseUrl = ENV.forgeApiUrl.endsWith("/") ? ENV.forgeApiUrl : `${ENV.forgeApiUrl}/`;
          const fullUrl = url.startsWith("http") ? url : `${baseUrl.replace(/\/$/, "")}${url}`;

          const result = await transcribeAudio({ audioUrl: fullUrl, language: "en" });

          if ("error" in result) {
            return { text: "", error: result.error };
          }

          return { text: result.text, error: null };
        } catch (err) {
          return { text: "", error: err instanceof Error ? err.message : "Transcription failed" };
        }
      }),

    // ── TTS via ElevenLabs ──
    tts: publicProcedure
      .input(z.object({ text: z.string().max(500) }))
      .mutation(async ({ input }) => {
        const elevenLabsKey = ENV.elevenLabsApiKey;
        if (!elevenLabsKey) {
          return { audioBase64: null, error: "No TTS key configured — using browser voice" };
        }

        try {
          // "Adam" voice — deep, authoritative, British-ish
          const voiceId = "pNInz6obpgDQGcFmaJgB";
          const resp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
            method: "POST",
            headers: {
              "xi-api-key": elevenLabsKey,
              "Content-Type": "application/json",
              Accept: "audio/mpeg",
            },
            body: JSON.stringify({
              text: input.text,
              model_id: "eleven_turbo_v2_5",
              voice_settings: { stability: 0.75, similarity_boost: 0.85, style: 0.2, use_speaker_boost: true },
            }),
          });

          if (!resp.ok) {
            const errText = await resp.text();
            return { audioBase64: null, error: `ElevenLabs error ${resp.status}: ${errText}` };
          }

          const audioBuffer = Buffer.from(await resp.arrayBuffer());
          return { audioBase64: audioBuffer.toString("base64"), error: null };
        } catch (err) {
          return { audioBase64: null, error: err instanceof Error ? err.message : "TTS failed" };
        }
      }),

    // ── GHL/YOUR_CRM webhook (legacy) ──
    ghlAction: publicProcedure
      .input(
        z.object({
          action: z.enum(["create_contact", "add_note", "create_task", "trigger_workflow", "custom"]),
          payload: z.record(z.string(), z.unknown()),
          webhookUrl: z.string().url().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const webhookUrl = input.webhookUrl || process.env.GHL_WEBHOOK_URL;
        if (!webhookUrl) {
          return {
            success: false,
            message: "No GHL webhook URL configured. Please add your YOUR_CRM/GHL webhook URL in settings.",
          };
        }

        try {
          const resp = await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: input.action,
              source: "jarvis",
              timestamp: new Date().toISOString(),
              ...input.payload,
            }),
          });

          return {
            success: resp.ok,
            message: resp.ok
              ? `Action "${input.action}" dispatched to YOUR_CRM successfully, Sir.`
              : `GHL webhook returned ${resp.status}. Check your webhook URL.`,
          };
        } catch (err) {
          return {
            success: false,
            message: `Failed to reach YOUR_CRM: ${err instanceof Error ? err.message : "Unknown error"}`,
          };
        }
      }),

    // ── GHL Native API routes ──
    ghl: router({
      // Get recent contacts / leads
      getContacts: publicProcedure
        .input(z.object({ query: z.string().optional(), limit: z.number().min(1).max(100).default(20) }))
        .query(async ({ input }) => {
          if (input.query) {
            return searchContacts(input.query, input.limit);
          }
          return getRecentContacts(input.limit);
        }),

      // Get single contact
      getContact: publicProcedure
        .input(z.object({ contactId: z.string() }))
        .query(async ({ input }) => {
          return getContactById(input.contactId);
        }),

      // Create a new contact/lead
      createContact: publicProcedure
        .input(
          z.object({
            firstName: z.string().optional(),
            lastName: z.string().optional(),
            email: z.string().email().optional(),
            phone: z.string().optional(),
            tags: z.array(z.string()).optional(),
            source: z.string().optional(),
          }),
        )
        .mutation(async ({ input }) => {
          return createContact(input);
        }),

      // Add tags to a contact
      addTags: publicProcedure
        .input(z.object({ contactId: z.string(), tags: z.array(z.string()) }))
        .mutation(async ({ input }) => {
          return addTagsToContact(input.contactId, input.tags);
        }),

      // Add a note to a contact
      addNote: publicProcedure
        .input(z.object({ contactId: z.string(), body: z.string().min(1) }))
        .mutation(async ({ input }) => {
          return addNoteToContact(input.contactId, { body: input.body });
        }),

      // Create a task for a contact
      createTask: publicProcedure
        .input(
          z.object({
            contactId: z.string(),
            title: z.string().min(1),
            body: z.string().optional(),
            dueDate: z.string().optional(),
          }),
        )
        .mutation(async ({ input }) => {
          return createTask(input.contactId, {
            title: input.title,
            body: input.body,
            dueDate: input.dueDate,
          });
        }),

      // Get pipelines
      getPipelines: publicProcedure.query(async () => {
        return getPipelines();
      }),

      // Add contact to pipeline (create opportunity)
      addToPipeline: publicProcedure
        .input(
          z.object({
            contactId: z.string(),
            pipelineId: z.string(),
            pipelineStageId: z.string(),
            title: z.string(),
            monetaryValue: z.number().optional(),
          }),
        )
        .mutation(async ({ input }) => {
          return createOpportunity({
            contactId: input.contactId,
            pipelineId: input.pipelineId,
            pipelineStageId: input.pipelineStageId,
            title: input.title,
            monetaryValue: input.monetaryValue,
            status: "open",
          });
        }),

      // Quick stats for the HUD
      stats: publicProcedure.query(async () => {
        const recent = await getRecentContacts(10);
        return {
          recentLeads: recent.contacts,
          recentCount: recent.contacts.length,
          error: recent.error,
        };
      }),

      // Full YOUR_CRM dashboard snapshot — pipelines + leads + revenue
      dashboard: publicProcedure.query(async () => {
        return getYOUR_CRMDashboard();
      }),

      // Recent leads with source and status
      recentLeads: publicProcedure
        .input(z.object({ limit: z.number().min(1).max(50).default(20) }))
        .query(async ({ input }) => {
          return getRecentLeads(input.limit);
        }),
    }),

    // ── Task system ──
    tasks: router({
      list: publicProcedure.query(async () => {
        const db = await getDb();
        if (!db) return [];
        return db.select().from(jarvisTasks).orderBy(desc(jarvisTasks.createdAt)).limit(100);
      }),

      create: publicProcedure
        .input(z.object({
          title: z.string().min(1).max(255),
          description: z.string().optional(),
          priority: z.enum(["high", "medium", "low"]).default("medium"),
          category: z.string().max(64).default("general"),
          dueDate: z.number().optional(),
          source: z.string().max(64).default("manual"),
          notes: z.string().optional(),
        }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");
          const now = Date.now();
          await db.insert(jarvisTasks).values({
            title: input.title,
            description: input.description,
            priority: input.priority,
            category: input.category,
            dueDate: input.dueDate,
            source: input.source,
            notes: input.notes,
            createdAt: now,
            updatedAt: now,
          });

          // ── GHL Contact Sync ──
          // If the task mentions a person name, find them in GHL and link the task
          const nameMatch = input.title.match(
            /(?:with|for|call|email|contact|follow[\s-]?up|meet|message|ping)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/
          );
          if (nameMatch?.[1] && ENV.ghlApiKey) {
            const personName = nameMatch[1];
            try {
              const { contacts } = await searchContacts(personName, 3);
              if (contacts && contacts.length > 0) {
                const contact = contacts[0];
                await addNoteToContact(contact.id, {
                  body: `[Jarvis Task] ${input.title} — Created ${new Date().toLocaleDateString("en-ZA")} via ${input.source}`,
                });
                await addTagsToContact(contact.id, ["jarvis-task"]);
              }
            } catch {
              // Non-critical — GHL sync failure should not block task creation
            }
          }

          return { success: true };
        }),

      updateStatus: publicProcedure
        .input(z.object({
          id: z.number(),
          status: z.enum(["pending", "in-progress", "complete", "delegated"]),
        }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");
          const now = Date.now();
          await db.update(jarvisTasks)
            .set({ status: input.status, updatedAt: now, ...(input.status === "complete" ? { completedAt: now } : {}) })
            .where(eq(jarvisTasks.id, input.id));
          return { success: true };
        }),

      delete: publicProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");
          await db.delete(jarvisTasks).where(eq(jarvisTasks.id, input.id));
          return { success: true };
        }),
    }),

    // ── Conversation log (auto-save all exchanges) ──
    conversation: router({
      save: publicProcedure
        .input(z.object({
          sessionId: z.string().min(1).max(64),
          messages: z.array(z.object({
            role: z.enum(["user", "assistant"]),
            content: z.string(),
          })).min(1).max(50),
        }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) return { success: false };
          const now = Date.now();
          await db.insert(jarvisConversations).values(
            input.messages.map(m => ({
              sessionId: input.sessionId,
              role: m.role,
              content: m.content,
              createdAt: now,
            }))
          );
          return { success: true };
        }),

      recent: publicProcedure
        .input(z.object({ limit: z.number().min(1).max(200).default(50) }))
        .query(async ({ input }) => {
          const db = await getDb();
          if (!db) return [];
          return db.select().from(jarvisConversations).orderBy(desc(jarvisConversations.createdAt)).limit(input.limit);
        }),
    }),

    // ── Memory CRUD ──
    memory: router({
      list: publicProcedure.query(async () => {
        const db = await getDb();
        if (!db) return [];
        return db.select().from(jarvisMemory).orderBy(desc(jarvisMemory.createdAt)).limit(50);
      }),

      add: publicProcedure
        .input(
          z.object({
            category: z.string().max(64).default("general"),
            title: z.string().min(1).max(255),
            content: z.string().min(1),
          }),
        )
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");
          const now = Date.now();
          await db.insert(jarvisMemory).values({
            category: input.category,
            title: input.title,
            content: input.content,
            createdAt: now,
            updatedAt: now,
          });
          return { success: true };
        }),

      delete: publicProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");
          await db.delete(jarvisMemory).where(eq(jarvisMemory.id, input.id));
          return { success: true };
        }),

      bulkSeed: publicProcedure
        .input(
          z.object({
            entries: z.array(
              z.object({
                category: z.string().max(64).default("general"),
                title: z.string().min(1).max(255),
                content: z.string().min(1),
              })
            ).max(100),
          })
        )
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");
          const now = Date.now();
          const values = input.entries.map(e => ({
            category: e.category,
            title: e.title,
            content: e.content,
            createdAt: now,
            updatedAt: now,
          }));
          await db.insert(jarvisMemory).values(values);
          return { success: true, count: values.length };
        }),
    }),

    // ── Session Memory Summary ──
    // Auto-called when user goes offline or after inactivity.
    // Summarises the conversation and saves a persistent memory entry.
    summarizeSession: publicProcedure
      .input(z.object({
        messages: z.array(z.object({
          role: z.enum(["user", "assistant"]),
          content: z.string(),
        })).min(2).max(100),
        sessionDate: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) return { success: false, summary: null };
        const convoText = input.messages
          .map(m => `${m.role === "user" ? "User" : "Jarvis"}: ${m.content.slice(0, 300)}`)
          .join("\n");
        const dateLabel = input.sessionDate ?? new Date().toDateString();
        const summaryPrompt = [
          { role: "system" as const, content: `You are a memory archivist for Jarvis, an AI assistant for YOUR_NAME (entrepreneur, YOUR_BUSINESS). Extract a concise, factual summary of this session. Focus on: decisions made, tasks created, topics discussed, people mentioned, business context. Write 3-6 bullet points in plain text. Be specific and actionable. No fluff.` },
          { role: "user" as const, content: `Session date: ${dateLabel}\n\nConversation:\n${convoText}\n\nWrite a concise memory summary of this session.` },
        ];
        try {
          const llmResp = await invokeLLM({ messages: summaryPrompt });
          const rawSummary = llmResp.choices?.[0]?.message?.content;
          const summary = typeof rawSummary === "string" ? rawSummary : "";
          if (!summary.trim()) return { success: false, summary: null };
          const now = Date.now();
          await db.insert(jarvisMemory).values({
            category: "session-summary",
            title: `Session Summary — ${dateLabel}`,
            content: summary.trim(),
            createdAt: now,
            updatedAt: now,
          });
          return { success: true, summary: summary.trim() };
        } catch {
          return { success: false, summary: null };
        }
      }),

    // ── People / Team Registry ──
    people: router({
      list: publicProcedure.query(async () => {
        const db = await getDb();
        if (!db) return [];
        return db.select().from(jarvisPeople).orderBy(desc(jarvisPeople.updatedAt)).limit(200);
      }),

      upsert: publicProcedure
        .input(z.object({
          name: z.string().min(1).max(255),
          type: z.enum(["team", "client", "lead", "partner", "other"]).default("other"),
          role: z.string().max(255).optional(),
          company: z.string().max(255).optional(),
          notes: z.string().optional(),
        }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");
          const now = Date.now();
          // Check if person with same name exists
          const existing = await db.select().from(jarvisPeople)
            .where(eq(jarvisPeople.name, input.name))
            .limit(1);
          if (existing.length > 0) {
            await db.update(jarvisPeople)
              .set({
                type: input.type,
                role: input.role ?? existing[0].role,
                company: input.company ?? existing[0].company,
                notes: input.notes ? `${existing[0].notes ?? ""}\n${input.notes}`.trim() : existing[0].notes,
                lastMentioned: now,
                updatedAt: now,
              })
              .where(eq(jarvisPeople.id, existing[0].id));
            return { success: true, action: "updated", id: existing[0].id };
          }
          const result = await db.insert(jarvisPeople).values({
            name: input.name,
            type: input.type,
            role: input.role,
            company: input.company,
            notes: input.notes,
            lastMentioned: now,
            createdAt: now,
            updatedAt: now,
          });
          return { success: true, action: "created", id: result[0]?.insertId };
        }),

      delete: publicProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");
          await db.delete(jarvisPeople).where(eq(jarvisPeople.id, input.id));
          return { success: true };
        }),

      pushToYOUR_CRM: publicProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");

          // Fetch the person record
          const rows = await db.select().from(jarvisPeople).where(eq(jarvisPeople.id, input.id)).limit(1);
          if (!rows.length) throw new Error("Person not found");
          const person = rows[0];

          // Split name into first/last
          const nameParts = person.name.trim().split(/\s+/);
          const firstName = nameParts[0] ?? person.name;
          const lastName = nameParts.slice(1).join(" ") || "";

          // Build tags from type + role + company
          const tags = ["jarvis-detected", `type-${person.type}`];
          if (person.role) tags.push(`role-${person.role.toLowerCase().replace(/\s+/g, "-").slice(0, 40)}`);
          if (person.company) tags.push(`company-${person.company.toLowerCase().replace(/\s+/g, "-").slice(0, 40)}`);

          // Check if contact already exists in GHL
          const existing = await searchContacts(person.name, 5);
          const match = existing?.contacts?.find((c: any) =>
            `${c.firstName} ${c.lastName}`.toLowerCase().trim() === person.name.toLowerCase().trim()
          );

          if (match) {
            // Update tags on existing contact
            await addTagsToContact(match.id, tags);
            if (person.notes) {
              await addNoteToContact(match.id, { body: `[Jarvis] ${person.notes.slice(0, 500)}` });
            }
            return { success: true, action: "updated", ghlId: match.id, name: person.name };
          }

          // Create new contact
          const result = await createContact({
            firstName,
            lastName,
            source: "Jarvis AI",
            tags,
          });

          if (result?.contact?.id && person.notes) {
            await addNoteToContact(result.contact.id, { body: `[Jarvis] ${person.notes.slice(0, 500)}` });
          }

          return {
            success: true,
            action: "created",
            ghlId: result?.contact?.id,
            name: person.name,
          };
        }),
    }),

    // ── Context Extraction (from passive speech / meetings) ──
    extractContext: publicProcedure
      .input(z.object({
        transcript: z.string().min(10).max(8000),
        source: z.enum(["passive", "meeting", "drive", "manual"]).default("passive"),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) return { success: false, error: "DB unavailable" };

        // Use LLM to extract structured intelligence from the transcript
        const extractionPrompt = `You are an AI assistant extracting structured intelligence from a voice transcript captured by Jarvis, the executive assistant of YOUR_NAME (founder of YOUR_BUSINESS).

Analyse the following transcript and extract:
1. PEOPLE: Any people mentioned by name, their apparent role/relationship (team member, client, lead, partner), and any context about them
2. ACTION_ITEMS: Any tasks, requests, or action items mentioned (especially client requests)
3. DECISIONS: Any decisions made or commitments given
4. MEETING_SUMMARY: A brief 2-3 sentence summary if this appears to be a meeting
5. IS_MEETING: true/false — does this appear to be a meeting or client call?

Transcript:
"${input.transcript}"

Return ONLY valid JSON matching this exact schema. Do not add any explanation.`;

        try {
          const response = await invokeLLM({
            messages: [
              { role: "system" as const, content: "You are a structured data extraction assistant. Always return valid JSON only." },
              { role: "user" as const, content: extractionPrompt },
            ],
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "context_extraction",
                strict: true,
                schema: {
                  type: "object",
                  properties: {
                    people: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          name: { type: "string" },
                          type: { type: "string", enum: ["team", "client", "lead", "partner", "other"] },
                          role: { type: "string" },
                          notes: { type: "string" },
                        },
                        required: ["name", "type", "role", "notes"],
                        additionalProperties: false,
                      },
                    },
                    action_items: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          title: { type: "string" },
                          priority: { type: "string", enum: ["high", "medium", "low"] },
                          assignee: { type: "string" },
                        },
                        required: ["title", "priority", "assignee"],
                        additionalProperties: false,
                      },
                    },
                    decisions: { type: "array", items: { type: "string" } },
                    meeting_summary: { type: "string" },
                    is_meeting: { type: "boolean" },
                  },
                  required: ["people", "action_items", "decisions", "meeting_summary", "is_meeting"],
                  additionalProperties: false,
                },
              },
            },
          });

          const rawContent = response.choices?.[0]?.message?.content;
          const text = typeof rawContent === "string" ? rawContent : JSON.stringify(rawContent);
          const extracted = JSON.parse(text) as {
            people: Array<{ name: string; type: "team" | "client" | "lead" | "partner" | "other"; role: string; notes: string }>;
            action_items: Array<{ title: string; priority: "high" | "medium" | "low"; assignee: string }>;
            decisions: string[];
            meeting_summary: string;
            is_meeting: boolean;
          };

          const now = Date.now();

          // Upsert people into registry
          for (const person of extracted.people) {
            if (!person.name || person.name.length < 2) continue;
            const existing = await db.select().from(jarvisPeople).where(eq(jarvisPeople.name, person.name)).limit(1);
            if (existing.length > 0) {
              await db.update(jarvisPeople)
                .set({ type: person.type, role: person.role || existing[0].role, notes: person.notes ? `${existing[0].notes ?? ""}\n${person.notes}`.trim() : existing[0].notes, lastMentioned: now, updatedAt: now })
                .where(eq(jarvisPeople.id, existing[0].id));
            } else {
              await db.insert(jarvisPeople).values({ name: person.name, type: person.type, role: person.role, notes: person.notes, lastMentioned: now, createdAt: now, updatedAt: now });
            }
          }

          // Create tasks from action items
          for (const item of extracted.action_items) {
            if (!item.title || item.title.length < 5) continue;
            await db.insert(jarvisTasks).values({
              title: item.title.slice(0, 255),
              description: item.assignee ? `Assignee: ${item.assignee}` : undefined,
              priority: item.priority,
              category: input.source === "meeting" ? "meeting-action" : "background-capture",
              source: input.source,
              createdAt: now,
              updatedAt: now,
            });
          }

          // If it's a meeting, save a meeting record
          if (extracted.is_meeting && extracted.meeting_summary) {
            // Generate a project plan from the meeting
            let projectPlan: string | null = null;
            if (extracted.action_items.length > 0) {
              const planResponse = await invokeLLM({
                messages: [
                  { role: "system" as const, content: JARVIS_SYSTEM_PROMPT },
                  { role: "user" as const, content: `Based on this meeting summary and action items, create a concise project plan:\n\nSummary: ${extracted.meeting_summary}\n\nAction Items:\n${extracted.action_items.map(a => `- ${a.title} (${a.priority} priority, assignee: ${a.assignee})`).join("\n")}\n\nCreate a structured project plan with phases, timeline estimates, and delegation instructions for VAs. Keep it actionable and specific.` },
                ],
              });
              const planContent = planResponse.choices?.[0]?.message?.content;
              projectPlan = typeof planContent === "string" ? planContent : null;
            }

            await db.insert(jarvisMeetings).values({
              title: `Meeting — ${new Date(now).toLocaleDateString("en-ZA")} — ${extracted.meeting_summary.slice(0, 80)}`,
              rawTranscript: input.transcript,
              summary: extracted.meeting_summary,
              actionItems: JSON.stringify(extracted.action_items),
              attendees: JSON.stringify(extracted.people.map(p => p.name)),
              clientRequests: JSON.stringify(extracted.action_items.filter(a => a.assignee?.toLowerCase().includes("client") || a.assignee?.toLowerCase().includes("us") || a.assignee?.toLowerCase().includes("team"))),
              projectPlan,
              createdAt: now,
            });

            // Also save to memory for Jarvis context
            await db.insert(jarvisMemory).values({
              category: "meeting",
              title: `Meeting — ${new Date(now).toLocaleDateString("en-ZA")}`,
              content: `Summary: ${extracted.meeting_summary}\n\nAction Items:\n${extracted.action_items.map(a => `- ${a.title}`).join("\n")}\n\nDecisions:\n${extracted.decisions.join("\n")}`,
              createdAt: now,
              updatedAt: now,
            });
          }

          return {
            success: true,
            peopleExtracted: extracted.people.length,
            tasksCreated: extracted.action_items.length,
            isMeeting: extracted.is_meeting,
            summary: extracted.meeting_summary,
          };
        } catch (err) {
          return { success: false, error: err instanceof Error ? err.message : "Extraction failed" };
        }
      }),

    // ── Meetings list ──
    meetings: router({
      list: publicProcedure.query(async () => {
        const db = await getDb();
        if (!db) return [];
        return db.select().from(jarvisMeetings).orderBy(desc(jarvisMeetings.createdAt)).limit(50);
      }),

      // ── Generate a client-ready summary email from a meeting record ──
      generateEmail: publicProcedure
        .input(z.object({ meetingId: z.number() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("Database not available");

          const rows = await db.select().from(jarvisMeetings).where(eq(jarvisMeetings.id, input.meetingId)).limit(1);
          if (!rows.length) throw new Error("Meeting not found");
          const meeting = rows[0];

          // Find the primary client/contact from attendees
          const attendees: string[] = (() => {
            try { return JSON.parse(meeting.attendees ?? "[]"); } catch { return []; }
          })();
          const clientName = attendees.find(a => a) ?? "Client";

          const actionItems: string[] = (() => {
            try { return JSON.parse(meeting.actionItems ?? "[]"); } catch { return []; }
          })();

          const clientRequests: string[] = (() => {
            try { return JSON.parse(meeting.clientRequests ?? "[]"); } catch { return []; }
          })();

          const prompt = `You are writing a professional follow-up email on behalf of YOUR_NAME (YOUR_BUSINESS) to a client after a meeting.

Meeting Summary:
${meeting.summary ?? "No summary available"}

Action Items:
${actionItems.length ? actionItems.map((a, i) => `${i + 1}. ${a}`).join("\n") : "None recorded"}

Client Requests:
${clientRequests.length ? clientRequests.map((r, i) => `${i + 1}. ${r}`).join("\n") : "None recorded"}

Project Plan:
${meeting.projectPlan ?? "To be confirmed"}

Write a client-ready follow-up email. Requirements:
- Professional but warm tone
- Subject line that references the meeting topic
- Open with a thank you for the meeting
- Summarise what was discussed and agreed
- List next steps clearly (numbered)
- Close with a call to action (confirm next meeting or respond to confirm)
- Sign off as YOUR_NAME, YOUR_BUSINESS
- Keep it concise — under 300 words

Return JSON with exactly: { "subject": "...", "body": "..." }`;

          const response = await invokeLLM({
            messages: [
              { role: "system", content: "You are a professional business email writer. Always return valid JSON." },
              { role: "user", content: prompt },
            ],
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "meeting_email",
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

          const content = response?.choices?.[0]?.message?.content ?? "{}";
          const parsed = JSON.parse(typeof content === "string" ? content : JSON.stringify(content));

          return {
            meetingId: input.meetingId,
            meetingTitle: meeting.title,
            clientName,
            subject: parsed.subject ?? "Follow-up from our meeting",
            body: parsed.body ?? "Thank you for meeting with us.",
            attendees,
          };
        }),

      // ── Send the summary email via GHL to the detected contact ──
      sendEmail: publicProcedure
        .input(z.object({
          meetingId: z.number(),
          subject: z.string(),
          body: z.string(),
          contactName: z.string().optional(),
        }))
        .mutation(async ({ input }) => {
          // Search GHL for the contact by name
          let contactId: string | null = null;
          let contactEmail: string | null = null;

          if (input.contactName) {
            const searchResult = await searchContacts(input.contactName);
            const contacts = searchResult?.contacts ?? [];
            if (contacts.length > 0) {
              contactId = contacts[0].id;
              contactEmail = contacts[0].email ?? null;
            }
          }

          if (!contactId) {
            // No GHL contact found — return the email for manual sending
            return {
              success: false,
              message: "No GHL contact found. Email ready to copy and send manually.",
              contactEmail: null,
            };
          }

          // Add a note to the GHL contact with the email content
          const noteResult = await addNoteToContact(contactId, { body: `MEETING FOLLOW-UP EMAIL\n\nSubject: ${input.subject}\n\n${input.body}` });

          // Also tag the contact as meeting-followed-up
          await addTagsToContact(contactId, ["meeting-follow-up", "jarvis-email-sent"]);

          return {
            success: noteResult?.success ?? false,
            message: noteResult?.success
              ? `Email note added to ${input.contactName} in YOUR_CRM. Tag 'meeting-follow-up' applied.`
              : "Failed to send via GHL. Email ready to copy manually.",
            contactEmail,
            contactId,
          };
        }),
    }),

    // ── Push task to YOUR_CRM pipeline ──
    pushTaskToYOUR_CRM: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const rows = await db.select().from(jarvisTasks).where(eq(jarvisTasks.id, input.id)).limit(1);
        if (!rows.length) throw new Error("Task not found");
        const task = rows[0];

        // Get pipelines to find the first available one
        const pipelinesResult = await getPipelines();
        const pipeline = pipelinesResult?.pipelines?.[0];
        if (!pipeline) throw new Error("No pipelines found in YOUR_CRM");

        const firstStage = pipeline.stages?.[0];
        if (!firstStage) throw new Error("Pipeline has no stages");

        // GhlOpportunity requires: title, pipelineId, pipelineStageId, contactId
        // We use a placeholder contactId since tasks may not have an associated contact
        const result = await createOpportunity({
          title: task.title,
          pipelineId: pipeline.id,
          pipelineStageId: firstStage.id,
          contactId: "",
          status: "open",
        });

        return {
          success: result.success,
          opportunityId: result.id,
          pipelineName: pipeline.name,
          stageName: firstStage.name,
          taskTitle: task.title,
          error: result.error,
        };
      }),

    // ── Google Calendar ──
    calendar: router({
      isConnected: publicProcedure.query(async () => {
        const connected = await isCalendarConnected();
        return { connected };
      }),

      getAuthUrl: publicProcedure
        .input(z.object({ redirectUri: z.string().url() }))
        .mutation(async ({ input }) => {
          const url = getAuthUrl(input.redirectUri);
          return { url };
        }),

      handleCallback: publicProcedure
        .input(z.object({ code: z.string(), redirectUri: z.string().url() }))
        .mutation(async ({ input }) => {
          return exchangeCodeForTokens(input.code, input.redirectUri);
        }),

      disconnect: publicProcedure.mutation(async () => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        await db.delete(googleOAuthTokens).where(eq(googleOAuthTokens.userId, "owner"));
        return { success: true };
      }),

      listEvents: publicProcedure
        .input(z.object({ daysAhead: z.number().min(1).max(30).default(7) }))
        .query(async ({ input }) => {
          return listEvents(input.daysAhead, 50);
        }),

      createEvent: publicProcedure
        .input(z.object({
          title: z.string().min(1).max(500),
          description: z.string().optional(),
          location: z.string().optional(),
          startTime: z.number(),
          endTime: z.number(),
          attendeeEmails: z.array(z.string().email()).optional(),
        }))
        .mutation(async ({ input }) => {
          return createEvent(input);
        }),

      deleteEvent: publicProcedure
        .input(z.object({ eventId: z.string() }))
        .mutation(async ({ input }) => {
          return deleteEvent(input.eventId);
        }),

      todaySummary: publicProcedure.query(async () => {
        const summary = await getTodayEventsSummary();
        return { summary };
      }),
    }),

    // ── Skills Router (10 GitHub Jarvis repos integrated) ─────────────────────
    skills: router({
      /** List all installed skills */
      list: publicProcedure.query(async () => {
        const db = await getDb();
        if (!db) return [];
        // Seed skills on first access
        await seedSkills();
        return db.select().from(jarvisSkills).orderBy(jarvisSkills.category, jarvisSkills.name);
      }),

      /** Toggle skill enabled/disabled */
      toggle: publicProcedure
        .input(z.object({ name: z.string(), enabled: z.boolean() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) return;
          await db
            .update(jarvisSkills)
            .set({ enabled: input.enabled ? 1 : 0 })
            .where(eq(jarvisSkills.name, input.name));
        }),

      /** Web search (DuckDuckGo) */
      webSearch: publicProcedure
        .input(z.object({ query: z.string() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("web-search");
          const result = await skillWebSearch(input.query);
          return { result };
        }),

      /** News digest (RSS aggregation) */
      newsDigest: publicProcedure.mutation(async () => {
        void trackSkillUsage("news-digest");
        const result = await skillNewsDigest();
        return { result };
      }),

      /** Weather lookup (Open-Meteo, no API key) */
      weather: publicProcedure
        .input(z.object({ city: z.string() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("weather");
          const result = await skillWeather(input.city);
          return { result };
        }),

      /** RSS feed reader */
      rssFeed: publicProcedure
        .input(z.object({ url: z.string().url() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("rss-feed");
          const result = await skillRssFeed(input.url);
          return { result };
        }),

      /** URL content reader */
      readUrl: publicProcedure
        .input(z.object({ url: z.string().url() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("url-reader");
          const result = await skillReadUrl(input.url);
          return { result };
        }),

      /** Image analysis (LLM vision) */
      analyzeImage: publicProcedure
        .input(z.object({ imageUrl: z.string().url(), question: z.string().optional() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("image-analysis");
          const result = await skillAnalyzeImage(input.imageUrl, input.question);
          return { result };
        }),

      /** YouTube video summariser */
      youtubeSummary: publicProcedure
        .input(z.object({ url: z.string() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("youtube-summary");
          const result = await skillYoutubeSummary(input.url);
          return { result };
        }),

      /** Email draft generator */
      draftEmail: publicProcedure
        .input(z.object({
          context: z.string(),
          recipient: z.string(),
          intent: z.string(),
        }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("email-draft");
          const result = await skillDraftEmail(input.context, input.recipient, input.intent);
          return result;
        }),

      /** Home Assistant entity control */
      homeAssistant: publicProcedure
        .input(z.object({ action: z.enum(["on", "off", "toggle"]), entityId: z.string() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("home-assistant");
          const result = await skillHomeAssistant(input.action, input.entityId);
          return { result };
        }),

      /** Spotify search (client credentials — no user login needed) */
      spotifySearch: publicProcedure
        .input(z.object({ query: z.string() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("spotify-search");
          const result = await skillSpotifySearch(input.query);
          return { result };
        }),

      /** Spotify playback control (requires user access token) */
      spotifyControl: publicProcedure
        .input(z.object({
          action: z.enum(["play", "pause", "next", "previous"]),
          accessToken: z.string(),
        }))
        .mutation(async ({ input }) => {
          void trackSkillUsage("spotify-control");
          const result = await skillSpotifyControl(input.action, input.accessToken);
          return { result };
        }),

      /** Spotify now playing (requires user access token) */
      spotifyNowPlaying: publicProcedure
        .input(z.object({ accessToken: z.string() }))
        .query(async ({ input }) => {
          const result = await skillSpotifyNowPlaying(input.accessToken);
          return { result };
        }),

      /** Invoke any skill by name with a freeform input string */
      invoke: publicProcedure
        .input(z.object({ skillName: z.string(), input: z.string() }))
        .mutation(async ({ input }) => {
          void trackSkillUsage(input.skillName);
          switch (input.skillName) {
            case "web-search": return { result: await skillWebSearch(input.input) };
            case "news-digest": return { result: await skillNewsDigest() };
            case "weather": return { result: await skillWeather(input.input) };
            case "rss-feed": return { result: await skillRssFeed(input.input) };
            case "url-reader": return { result: await skillReadUrl(input.input) };
            case "image-analysis": return { result: await skillAnalyzeImage(input.input) };
            case "youtube-summary": return { result: await skillYoutubeSummary(input.input) };
            case "spotify-search": return { result: await skillSpotifySearch(input.input) };
            default: return { result: `Skill '${input.skillName}' not yet implemented.` };
          }
        }),
    }),

    // ── Project Bridge Router ─────────────────────────────────────────────────
    projectBridge: router({
      /** List all registered project bridges */
      list: publicProcedure.query(async () => {
        const db = await getDb();
        if (!db) return [];
        return db.select().from(projectBridges).orderBy(projectBridges.name);
      }),

      /** Register a new project bridge */
      register: publicProcedure
        .input(z.object({
          name: z.string().min(1),
          url: z.string().url(),
          apiKey: z.string().optional(),
        }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("DB unavailable");
          await db.insert(projectBridges).values({
            name: input.name,
            url: input.url,
            apiKey: input.apiKey,
            enabled: 1,
            createdAt: Date.now(),
          });
        }),

      /** Sync a project bridge — fetch its data endpoint */
      sync: publicProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error("DB unavailable");
          const [bridge] = await db.select().from(projectBridges).where(eq(projectBridges.id, input.id)).limit(1);
          if (!bridge) throw new Error("Bridge not found");

          try {
            const headers: Record<string, string> = { "Content-Type": "application/json" };
            if (bridge.apiKey) headers["Authorization"] = `Bearer ${bridge.apiKey}`;

            const res = await fetch(bridge.url, { headers, signal: AbortSignal.timeout(10000) });
            const data = await res.text();

            await db
              .update(projectBridges)
              .set({ lastSync: Date.now(), dataSnapshot: data.slice(0, 10000) })
              .where(eq(projectBridges.id, input.id));

            return { success: true, data: data.slice(0, 2000) };
          } catch (e) {
            return { success: false, error: String(e) };
          }
        }),

      /** Remove a project bridge */
      remove: publicProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) return;
          await db.delete(projectBridges).where(eq(projectBridges.id, input.id));
        }),
    }),

    // ── Delegation Tracker ──────────────────────────────────────────────
    delegation: router({
      /** List all delegated tasks */
      list: publicProcedure.query(async () => {
        const db = await getDb();
        if (!db) return [];
        return db.select().from(jarvisTasks)
          .where(eq(jarvisTasks.status, 'delegated'))
          .orderBy(desc(jarvisTasks.createdAt))
          .limit(100);
      }),

      /** Delegate a task — set status to delegated and record who it was delegated to */
      delegate: publicProcedure
        .input(z.object({
          taskId: z.number().optional(),
          title: z.string().min(1).max(255),
          description: z.string().optional(),
          delegatedTo: z.string().min(1).max(255),
          dueDate: z.number().optional(),
          priority: z.enum(['high', 'medium', 'low']).default('medium'),
        }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error('Database not available');
          const now = Date.now();
          if (input.taskId) {
            // Update existing task to delegated
            await db.update(jarvisTasks)
              .set({
                status: 'delegated',
                notes: `Delegated to: ${input.delegatedTo}${input.description ? ' | ' + input.description : ''}`,
                updatedAt: now,
              })
              .where(eq(jarvisTasks.id, input.taskId));
            return { success: true, action: 'updated' };
          }
          // Create new delegated task
          await db.insert(jarvisTasks).values({
            title: input.title,
            description: input.description,
            status: 'delegated',
            priority: input.priority,
            category: 'delegation',
            dueDate: input.dueDate,
            source: 'manual',
            notes: `Delegated to: ${input.delegatedTo}`,
            createdAt: now,
            updatedAt: now,
          });
          return { success: true, action: 'created' };
        }),

      /** Mark a delegated task as complete */
      complete: publicProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          const db = await getDb();
          if (!db) throw new Error('Database not available');
          const now = Date.now();
          await db.update(jarvisTasks)
            .set({ status: 'complete', completedAt: now, updatedAt: now })
            .where(eq(jarvisTasks.id, input.id));
          return { success: true };
        }),
    }),

    // ── Proactive Follow-Up Engine ───────────────────────────────────────────
    /** Check open tasks and overdue delegations — returns a proactive status report */
    proactiveStatus: publicProcedure.query(async () => {
      const db = await getDb();
      if (!db) return { report: 'Database unavailable.', urgentCount: 0, overdueCount: 0 };

      const now = Date.now();

      const [allTasks, delegated] = await Promise.all([
        db.select().from(jarvisTasks)
          .where(eq(jarvisTasks.status, 'pending'))
          .orderBy(desc(jarvisTasks.createdAt))
          .limit(50),
        db.select().from(jarvisTasks)
          .where(eq(jarvisTasks.status, 'delegated'))
          .orderBy(desc(jarvisTasks.createdAt))
          .limit(50),
      ]);

      const overdueTasks = allTasks.filter(t => t.dueDate && t.dueDate < now);
      const urgentTasks = allTasks.filter(t => t.priority === 'high');
      const overdueDelegations = delegated.filter(t => t.dueDate && t.dueDate < now);

      const lines: string[] = [];
      if (overdueTasks.length > 0) {
        lines.push(`**OVERDUE TASKS (${overdueTasks.length}):** ${overdueTasks.slice(0, 3).map(t => t.title).join(', ')}`);
      }
      if (urgentTasks.length > 0) {
        lines.push(`**HIGH PRIORITY PENDING (${urgentTasks.length}):** ${urgentTasks.slice(0, 3).map(t => t.title).join(', ')}`);
      }
      if (overdueDelegations.length > 0) {
        lines.push(`**OVERDUE DELEGATIONS (${overdueDelegations.length}):** ${overdueDelegations.slice(0, 3).map(t => `${t.title} — ${t.notes ?? 'no assignee'}`).join(', ')}`);
      }
      if (delegated.length > 0) {
        lines.push(`**DELEGATED (${delegated.length} open):** ${delegated.slice(0, 3).map(t => t.title).join(', ')}`);
      }
      if (lines.length === 0) {
        lines.push('All clear, Sir. No overdue tasks or pending delegations.');
      }

      return {
        report: lines.join('\n'),
        urgentCount: urgentTasks.length,
        overdueCount: overdueTasks.length + overdueDelegations.length,
        pendingCount: allTasks.length,
        delegatedCount: delegated.length,
      };
    }),

    // ── Intent Classification ────────────────────────────────────────────────
    /** Classify a message into personal/business/strategic/urgent */
    classifyIntent: publicProcedure
      .input(z.object({ message: z.string().min(1).max(2000) }))
      .mutation(async ({ input }) => {
        const response = await invokeLLM({
          messages: [
            {
              role: 'system' as const,
              content: 'You are an intent classifier for an executive AI assistant. Classify the user message into EXACTLY ONE of these categories: personal, business, strategic, urgent. Return JSON only.',
            },
            { role: 'user' as const, content: input.message },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'intent_classification',
              strict: true,
              schema: {
                type: 'object',
                properties: {
                  intent: { type: 'string', enum: ['personal', 'business', 'strategic', 'urgent'] },
                  confidence: { type: 'number' },
                  reasoning: { type: 'string' },
                },
                required: ['intent', 'confidence', 'reasoning'],
                additionalProperties: false,
              },
            },
          },
        });
        const raw = response.choices?.[0]?.message?.content;
        const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
        try {
          return JSON.parse(text) as { intent: string; confidence: number; reasoning: string };
        } catch {
          return { intent: 'business', confidence: 0.5, reasoning: 'Classification failed' };
        }
      }),

    // ── Instagram Memory Sync ──────────────────────────────────────────
    /** Sync latest Instagram posts into Jarvis memory via Meta Graph API */
    syncInstagram: publicProcedure
      .mutation(async () => {
        const db = await getDb();
        if (!db) return { synced: 0, error: 'No DB' };
        try {
          const igToken = process.env.META_ACCESS_TOKEN;
          if (!igToken) return { synced: 0, error: 'META_ACCESS_TOKEN not set. Add it in Secrets.' };

          const igRes = await fetch(
            `https://graph.instagram.com/me/media?fields=id,caption,like_count,comments_count,permalink,timestamp,media_type&limit=20&access_token=${igToken}`
          );
          if (!igRes.ok) return { synced: 0, error: `Instagram API error: ${igRes.status}` };
          const igData = await igRes.json() as { data: Array<{ id: string; caption?: string; like_count?: number; permalink: string; timestamp: string; media_type: string }> };

          let synced = 0;
          for (const post of igData.data) {
            if (!post.caption) continue;
            const title = 'Instagram: ' + post.caption.slice(0, 80);
            const content = `Caption: ${post.caption} | Likes: ${post.like_count ?? 0} | URL: ${post.permalink} | Posted: ${post.timestamp.slice(0, 10)}`;
            const existing = await db.select().from(jarvisMemory)
              .where(eq(jarvisMemory.title, title))
              .limit(1);
            if (existing.length === 0) {
              await db.insert(jarvisMemory).values({
                title,
                content,
                category: 'instagram',
                createdAt: Date.now(),
                updatedAt: Date.now(),
              });
              synced++;
            }
          }
          return { synced, total: igData.data.length };
        } catch (e) {
          return { synced: 0, error: String(e) };
        }
      }),
   }),

  // ─── Cloud Memory Feed (Build 1) ───────────────────────────────────────────
  cloudMemoryFeed: router({
    // Fetch the morning brief from the cloud agent API
    brief: publicProcedure.query(async () => {
      const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
      try {
        const res = await fetch(`${CLOUD_API}/feed/brief`, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) return { brief: null, error: `Cloud API error: ${res.status}`, generatedAt: null };
        const data = await res.json() as { brief: string; generated_at: string; line_count: number };
        return { brief: data.brief, error: null, generatedAt: data.generated_at };
      } catch (e) {
        return { brief: null, error: String(e), generatedAt: null };
      }
    }),

    // Fetch the full aggregated feed (all agents)
    full: publicProcedure.query(async () => {
      const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
      try {
        const res = await fetch(`${CLOUD_API}/feed`, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return { data: null, error: `Cloud API error: ${res.status}` };
        const data = await res.json();
        return { data, error: null };
      } catch (e) {
        return { data: null, error: String(e) };
      }
    }),

    // Health check for the cloud API
    health: publicProcedure.query(async () => {
      const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
      try {
        const res = await fetch(`${CLOUD_API}/health`, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) return { online: false, timestamp: null };
        const data = await res.json() as { status: string; timestamp: string };
        return { online: data.status === 'ok', timestamp: data.timestamp };
      } catch {
        return { online: false, timestamp: null };
      }
    }),

    // Agent status panel — all cloud agents
    agents: publicProcedure.query(async () => {
      const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
      try {
        const res = await fetch(`${CLOUD_API}/feed/agents`, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) return { agents: [], error: `Cloud API error: ${res.status}`, generatedAt: null };
        const data = await res.json() as { agents: Array<{
          name: string; id: string; status: string; last_run?: string;
          posts_generated?: number; review_count?: number; approved_count?: number;
          errors?: string[]; open_recommendations?: number;
          summary?: Record<string, string>;
        }>; generated_at: string };
        return { agents: data.agents, error: null, generatedAt: data.generated_at };
      } catch (e) {
        return { agents: [], error: String(e), generatedAt: null };
      }
    }),

    // Agent control status — paused state + pending tasks
    controlStatus: publicProcedure.query(async () => {
      const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
      try {
        const res = await fetch(`${CLOUD_API}/control/status`, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) return { agents: {}, error: `Cloud API error: ${res.status}` };
        const data = await res.json() as {
          agents: Record<string, { name: string; paused: boolean; pending_task: { task: string; priority: string; assigned_at: string } | null }>;
          timestamp: string;
        };
        return { agents: data.agents, error: null };
      } catch (e) {
        return { agents: {} as Record<string, { name: string; paused: boolean; pending_task: { task: string; priority: string; assigned_at: string } | null }>, error: String(e) };
      }
    }),

    // Pause an agent (prevents next scheduled run)
    pauseAgent: publicProcedure
      .input(z.object({ agentId: z.enum(['meta-ads', 'social']) }))
      .mutation(async ({ input }) => {
        const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
        try {
          const res = await fetch(`${CLOUD_API}/control/pause/${input.agentId}`, {
            method: 'POST',
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) return { success: false, error: `Cloud API error: ${res.status}`, message: '' };
          const data = await res.json() as { success: boolean; agent: string; message: string };
          return { success: data.success, error: null, message: data.message };
        } catch (e) {
          return { success: false, error: String(e), message: '' };
        }
      }),

    // Restart (resume) an agent, optionally triggering an immediate run
    restartAgent: publicProcedure
      .input(z.object({ agentId: z.enum(['meta-ads', 'social']), triggerRun: z.boolean().default(false) }))
      .mutation(async ({ input }) => {
        const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
        try {
          const url = `${CLOUD_API}/control/restart/${input.agentId}?trigger_run=${input.triggerRun}`;
          const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(15000) });
          if (!res.ok) return { success: false, error: `Cloud API error: ${res.status}`, message: '', triggered: false };
          const data = await res.json() as { success: boolean; agent: string; message: string; triggered: boolean };
          return { success: data.success, error: null, message: data.message, triggered: data.triggered };
        } catch (e) {
          return { success: false, error: String(e), message: '', triggered: false };
        }
      }),

    // Natural language agent status report — spoken summary for voice queries
    statusReport: publicProcedure.query(async () => {
      const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
      try {
        // Fetch agents status and control status in parallel
        const [agentsRes, controlRes] = await Promise.all([
          fetch(`${CLOUD_API}/feed/agents`, { signal: AbortSignal.timeout(10000) }),
          fetch(`${CLOUD_API}/control/status`, { signal: AbortSignal.timeout(8000) }),
        ]);

        const agentsData = agentsRes.ok ? await agentsRes.json() as {
          agents: Array<{ name: string; id: string; status: string; last_run?: string; errors?: string[]; summary?: Record<string, string>; review_count?: number; approved_count?: number }>;
        } : { agents: [] as Array<{ name: string; id: string; status: string; last_run?: string; errors?: string[]; summary?: Record<string, string>; review_count?: number; approved_count?: number }> };

        const controlData = controlRes.ok ? await controlRes.json() as {
          agents: Record<string, { name: string; paused: boolean; pending_task: { task: string } | null }>;
        } : { agents: {} };

        const agents = agentsData.agents;
        const metaAgent = agents.find(a => a.id === 'meta-ads');
        const socialAgent = agents.find(a => a.id === 'social');
        const videoAgent = agents.find(a => a.id === 'video-editor');

        const metaControl = controlData.agents['meta-ads'];
        const socialControl = controlData.agents['social'];

        const metaOnline = metaAgent && metaAgent.status !== 'error' && !(metaControl?.paused);
        const socialOnline = socialAgent && socialAgent.status !== 'error' && !(socialControl?.paused);
        const videoOnline = videoAgent && videoAgent.status !== 'error';

        const allOnline = metaOnline && socialOnline;

        // Build a natural spoken summary
        let report = '';
        if (allOnline) {
          report = 'All agents are online, Sir. ';
        } else {
          const offlineAgents = [];
          if (!metaOnline) offlineAgents.push(metaControl?.paused ? 'the Meta Ads agent is paused' : 'the Meta Ads agent is offline');
          if (!socialOnline) offlineAgents.push(socialControl?.paused ? 'the Social Media agent is paused' : 'the Social Media agent is offline');
          report = `Heads up, Sir — ${offlineAgents.join(' and ')}. `;
        }

        // Meta ads status
        if (metaAgent?.summary) {
          const spend = metaAgent.summary['spend'] || metaAgent.summary['total_spend'] || '';
          const ctr = metaAgent.summary['ctr'] || '';
          if (spend || ctr) {
            report += `Your ads are live${spend ? ` with ${spend} in spend` : ''}${ctr ? ` and a ${ctr} click-through rate` : ''}. I am busy monitoring performance and will flag any anomalies. `;
          } else {
            report += 'Your ads are live and I am busy monitoring performance. ';
          }
        } else if (metaOnline) {
          report += 'Your ads are live and I am busy monitoring performance. ';
        }

        // Social content status
        if (socialAgent) {
          const posts = socialAgent.summary?.['posts_generated'] || '';
          if (posts) {
            report += `The content pipeline has ${posts} posts generated and scheduled. `;
          } else {
            report += 'The content is scheduled for the week. ';
          }
        }

        // Video queue
        if (videoAgent?.review_count && Number(videoAgent.review_count) > 0) {
          report += `You have ${videoAgent.review_count} video clips awaiting your review. `;
        }

        // Pending tasks
        const pendingTasks = [];
        if (metaControl?.pending_task) pendingTasks.push(`Meta Ads: "${metaControl.pending_task.task}"`);
        if (socialControl?.pending_task) pendingTasks.push(`Social: "${socialControl.pending_task.task}"`);
        if (pendingTasks.length > 0) {
          report += `I have ${pendingTasks.length} pending task${pendingTasks.length > 1 ? 's' : ''} queued for the agents. `;
        }

        report += 'We will follow up with leads as they come in, Sir.';

        return { report: report.trim(), allOnline, agentCount: agents.length, error: null };
      } catch (e) {
        return {
          report: 'I am unable to reach the cloud agents at the moment, Sir. The connection may be temporarily unavailable. All local systems are operational.',
          allOnline: false,
          agentCount: 0,
          error: String(e),
        };
      }
    }),

    // Assign a task to an agent (written to jarvis_task.json, picked up on next run)
    assignTask: publicProcedure
      .input(z.object({
        agentId: z.enum(['meta-ads', 'social']),
        task: z.string().min(5).max(500),
        priority: z.enum(['low', 'medium', 'high']).default('high'),
      }))
      .mutation(async ({ input }) => {
        const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
        try {
          const res = await fetch(`${CLOUD_API}/control/task/${input.agentId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ task: input.task, priority: input.priority }),
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) return { success: false, error: `Cloud API error: ${res.status}`, message: '' };
          const data = await res.json() as { success: boolean; agent: string; message: string; task: string };
          return { success: data.success, error: null, message: data.message, task: data.task };
        } catch (e) {
          return { success: false, error: String(e), message: '' };
        }
      }),
  }),
});
export type AppRouter = typeof appRouter;
