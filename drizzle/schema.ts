import { int, mysqlEnum, mysqlTable, text, timestamp, varchar, bigint, tinyint } from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Jarvis persistent memory — stores key decisions, campaigns, client notes
 */
export const jarvisMemory = mysqlTable("jarvis_memory", {
  id: int("id").autoincrement().primaryKey(),
  category: varchar("category", { length: 64 }).notNull().default("general"),
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content").notNull(),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
});

export type JarvisMemory = typeof jarvisMemory.$inferSelect;
export type InsertJarvisMemory = typeof jarvisMemory.$inferInsert;

/**
 * Jarvis task system — tasks Jarvis creates and tracks on YOUR behalf
 */
export const jarvisTasks = mysqlTable("jarvis_tasks", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  status: mysqlEnum("status", ["pending", "in-progress", "complete", "delegated"]).default("pending").notNull(),
  priority: mysqlEnum("priority", ["high", "medium", "low"]).default("medium").notNull(),
  category: varchar("category", { length: 64 }).notNull().default("general"),
  dueDate: bigint("dueDate", { mode: "number" }),
  completedAt: bigint("completedAt", { mode: "number" }),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
  source: varchar("source", { length: 64 }).default("manual"), // "chat" | "manual" | "jarvis"
  notes: text("notes"),
});

export type JarvisTask = typeof jarvisTasks.$inferSelect;
export type InsertJarvisTask = typeof jarvisTasks.$inferInsert;

/**
 * Jarvis conversation log — auto-saves all chat sessions
 */
export const jarvisConversations = mysqlTable("jarvis_conversations", {
  id: int("id").autoincrement().primaryKey(),
  sessionId: varchar("sessionId", { length: 64 }).notNull(),
  role: mysqlEnum("role", ["user", "assistant"]).notNull(),
  content: text("content").notNull(),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
});

export type JarvisConversation = typeof jarvisConversations.$inferSelect;
export type InsertJarvisConversation = typeof jarvisConversations.$inferInsert;

/**
 * Jarvis people registry — team members, clients, and contacts detected from voice/meetings
 */
export const jarvisPeople = mysqlTable("jarvis_people", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  type: mysqlEnum("type", ["team", "client", "lead", "partner", "other"]).notNull().default("other"),
  role: varchar("role", { length: 255 }), // e.g. "Marketing Manager", "Funnel Builder"
  company: varchar("company", { length: 255 }),
  notes: text("notes"), // extracted context about this person
  lastMentioned: bigint("lastMentioned", { mode: "number" }),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
});

export type JarvisPerson = typeof jarvisPeople.$inferSelect;
export type InsertJarvisPerson = typeof jarvisPeople.$inferInsert;

/**
 * Jarvis meeting log — structured records from background-captured meetings
 */
export const jarvisMeetings = mysqlTable("jarvis_meetings", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  rawTranscript: text("rawTranscript").notNull(),
  summary: text("summary"),
  actionItems: text("actionItems"), // JSON array of action items
  attendees: text("attendees"), // JSON array of person names
  clientRequests: text("clientRequests"), // JSON array of client requests
  projectPlan: text("projectPlan"), // AI-generated project plan
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
});

export type JarvisMeeting = typeof jarvisMeetings.$inferSelect;
export type InsertJarvisMeeting = typeof jarvisMeetings.$inferInsert;

/**
 * Google OAuth tokens — stores access/refresh tokens for Google Calendar
 */
export const googleOAuthTokens = mysqlTable("google_oauth_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: varchar("userId", { length: 64 }).notNull().unique(),
  accessToken: text("accessToken").notNull(),
  refreshToken: text("refreshToken"),
  expiresAt: bigint("expiresAt", { mode: "number" }).notNull(),
  scope: text("scope"),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
});
export type GoogleOAuthToken = typeof googleOAuthTokens.$inferSelect;
export type InsertGoogleOAuthToken = typeof googleOAuthTokens.$inferInsert;

/**
 * Jarvis calendar events cache — local copy of Google Calendar events
 */
export const jarvisCalendarEvents = mysqlTable("jarvis_calendar_events", {
  id: int("id").autoincrement().primaryKey(),
  googleEventId: varchar("googleEventId", { length: 255 }).notNull().unique(),
  calendarId: varchar("calendarId", { length: 255 }).notNull().default("primary"),
  title: varchar("title", { length: 500 }).notNull(),
  description: text("description"),
  location: varchar("location", { length: 500 }),
  startTime: bigint("startTime", { mode: "number" }).notNull(),
  endTime: bigint("endTime", { mode: "number" }).notNull(),
  isAllDay: int("isAllDay").notNull().default(0),
  attendees: text("attendees"),
  status: varchar("status", { length: 32 }).default("confirmed"),
  syncedAt: bigint("syncedAt", { mode: "number" }).notNull(),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
});
export type JarvisCalendarEvent = typeof jarvisCalendarEvents.$inferSelect;
export type InsertJarvisCalendarEvent = typeof jarvisCalendarEvents.$inferInsert;

/**
 * Jarvis skills registry — all installed skills with enable/disable and config
 */
export const jarvisSkills = mysqlTable("jarvis_skills", {
  id: int("id").primaryKey().autoincrement(),
  name: varchar("name", { length: 100 }).notNull().unique(),
  category: varchar("category", { length: 50 }).notNull(),
  description: text("description").notNull(),
  enabled: tinyint("enabled").notNull().default(1),
  config: text("config"),
  lastUsed: bigint("lastUsed", { mode: "number" }),
  usageCount: int("usageCount").notNull().default(0),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
});
export type JarvisSkill = typeof jarvisSkills.$inferSelect;
export type InsertJarvisSkill = typeof jarvisSkills.$inferInsert;

/**
 * Project bridges — external Manus project data endpoints Jarvis can poll
 */
export const projectBridges = mysqlTable("project_bridges", {
  id: int("id").primaryKey().autoincrement(),
  name: varchar("name", { length: 100 }).notNull(),
  url: varchar("url", { length: 500 }).notNull(),
  apiKey: varchar("apiKey", { length: 500 }),
  lastSync: bigint("lastSync", { mode: "number" }),
  dataSnapshot: text("dataSnapshot"),
  enabled: tinyint("enabled").notNull().default(1),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
});
export type ProjectBridge = typeof projectBridges.$inferSelect;
export type InsertProjectBridge = typeof projectBridges.$inferInsert;
