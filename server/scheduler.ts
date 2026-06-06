/**
 * Jarvis Scheduler
 * Runs background cron jobs — currently:
 *   - 7:00 AM SAST (UTC+2 = 05:00 UTC) daily brief auto-generation
 */

import cron from "node-cron";
import { invokeLLM } from "./_core/llm";
import { notifyOwner } from "./_core/notification";
import { getDb } from "./db";
import { jarvisMemory, jarvisTasks } from "../drizzle/schema";
import { desc, eq } from "drizzle-orm";
import { getYOUR_CRMDashboard } from "./ghl";
import { getTodayEventsSummary } from "./calendar";

let schedulerStarted = false;

async function generateAndDeliverDailyBrief() {
  try {
    const db = await getDb();
    if (!db) { console.error("[Scheduler] DB not available"); return; }

    // Fetch context: recent memory, pending tasks, YOUR_CRM stats, calendar
    const [recentMemory, pendingTasks, vanxData, calendarSummary] = await Promise.allSettled([
      db.select().from(jarvisMemory).orderBy(desc(jarvisMemory.createdAt)).limit(5),
      db.select().from(jarvisTasks).where(eq(jarvisTasks.status, "pending")).limit(10),
      getYOUR_CRMDashboard(),
      getTodayEventsSummary(),
    ]);

    const memoryContext = recentMemory.status === "fulfilled"
      ? recentMemory.value.map((m: any) => `- ${m.content}`).join("\n")
      : "";

    const tasksContext = pendingTasks.status === "fulfilled"
      ? pendingTasks.value.map((t: any) => `- [${t.priority}] ${t.title}`).join("\n")
      : "";

    const vanxContext = vanxData.status === "fulfilled" && vanxData.value
      ? `Total leads: ${vanxData.value.totalLeads}, Pipelines: ${vanxData.value.pipelines?.length ?? 0}`
      : "YOUR_CRM data unavailable";

    const calContext = calendarSummary.status === "fulfilled"
      ? calendarSummary.value
      : "No calendar data";

    const now = new Date();
    const dateStr = now.toLocaleDateString("en-ZA", { weekday: "long", year: "numeric", month: "long", day: "numeric" });

    const prompt = `You are Jarvis, the AI executive assistant for YOUR_NAME, a South African entrepreneur running YOUR_BUSINESS and multiple online businesses.

Generate a concise, high-value morning brief for ${dateStr}.

Context:
RECENT MEMORY:
${memoryContext || "No recent memory entries."}

PENDING TASKS:
${tasksContext || "No pending tasks."}

VANX FUNNELS:
${vanxContext}

TODAY'S CALENDAR:
${calContext}

Brief format:
1. Good morning greeting (time-aware, confident Jarvis tone, address as "Sir")
2. Top 3 priorities for today (based on tasks and context)
3. YOUR_CRM pipeline status (1-2 sentences)
4. Today's calendar highlights
5. One strategic recommendation for today
6. Closing line

Keep it sharp, actionable, and under 300 words. No fluff.`;

    const response = await invokeLLM({
      messages: [
        { role: "system" as const, content: "You are Jarvis, an Iron Man-style AI executive assistant. Be direct, confident, and strategic." },
        { role: "user" as const, content: prompt },
      ],
    });

    const rawContent = response?.choices?.[0]?.message?.content;
    const briefContent: string = typeof rawContent === "string" ? rawContent : "Daily brief generation failed.";

    // Save to memory
    const now2 = Date.now();
    await db.insert(jarvisMemory).values({
      title: `Daily Brief — ${dateStr}`,
      content: briefContent,
      category: "daily-brief",
      createdAt: now2,
      updatedAt: now2,
    });

    // Push notification to owner
    await notifyOwner({
      title: `Jarvis Daily Brief — ${dateStr}`,
      content: briefContent.slice(0, 500) + (briefContent.length > 500 ? "..." : ""),
    });

    console.log(`[Scheduler] Daily brief generated and delivered for ${dateStr}`);
    return briefContent;
  } catch (err) {
    console.error("[Scheduler] Daily brief error:", err);
  }
}

export function startScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // 7:00 AM SAST = 05:00 UTC (UTC+2)
  // Cron: second=0, minute=0, hour=5, day=*, month=*, weekday=*
  cron.schedule("0 0 5 * * *", async () => {
    console.log("[Scheduler] Triggering 7am daily brief...");
    await generateAndDeliverDailyBrief();
  }, {
    timezone: "Africa/Johannesburg",
  });

  console.log("[Scheduler] Daily brief scheduled for 07:00 SAST (Africa/Johannesburg)");
}

/** Manually trigger the daily brief (used by the UI toggle or voice command) */
export { generateAndDeliverDailyBrief };
