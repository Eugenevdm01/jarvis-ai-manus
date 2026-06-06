/**
 * Google Calendar integration for Jarvis
 * - OAuth2 flow (server-side)
 * - Token storage/refresh via DB
 * - Read/write calendar events
 */

import { google } from "googleapis";
import { ENV } from "./_core/env";
import { getDb } from "./db";
import { googleOAuthTokens, jarvisCalendarEvents } from "../drizzle/schema";
import { eq } from "drizzle-orm";

const OWNER_USER_ID = "owner";

// ── OAuth2 client factory ──────────────────────────────────────────────────

export function createOAuth2Client(redirectUri?: string) {
  return new google.auth.OAuth2(
    ENV.googleClientId,
    ENV.googleClientSecret,
    redirectUri ?? `${ENV.googleRedirectBase}/api/calendar/callback`
  );
}

// ── Generate auth URL ──────────────────────────────────────────────────────

export function getAuthUrl(redirectUri: string): string {
  const oauth2Client = createOAuth2Client(redirectUri);
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: [
      "https://www.googleapis.com/auth/calendar",
      "https://www.googleapis.com/auth/calendar.events",
    ],
    prompt: "consent",
  });
}

// ── Exchange code for tokens ───────────────────────────────────────────────

export async function exchangeCodeForTokens(
  code: string,
  redirectUri: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const oauth2Client = createOAuth2Client(redirectUri);
    const { tokens } = await oauth2Client.getToken(code);
    if (!tokens.access_token) return { success: false, error: "No access token returned" };

    const db = await getDb();
    if (!db) return { success: false, error: "Database unavailable" };

    const now = Date.now();
    const expiresAt = tokens.expiry_date ?? now + 3600 * 1000;

    const existing = await db
      .select()
      .from(googleOAuthTokens)
      .where(eq(googleOAuthTokens.userId, OWNER_USER_ID))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(googleOAuthTokens)
        .set({
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token ?? existing[0].refreshToken ?? "",
          expiresAt,
          scope: tokens.scope ?? "",
          updatedAt: now,
        })
        .where(eq(googleOAuthTokens.userId, OWNER_USER_ID));
    } else {
      await db.insert(googleOAuthTokens).values({
        userId: OWNER_USER_ID,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? "",
        expiresAt,
        scope: tokens.scope ?? "",
        createdAt: now,
        updatedAt: now,
      });
    }

    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "OAuth error" };
  }
}

// ── Get authenticated OAuth2 client ───────────────────────────────────────

export async function getAuthenticatedClient(): Promise<{
  client: InstanceType<typeof google.auth.OAuth2> | null;
  error?: string;
}> {
  const db = await getDb();
  if (!db) return { client: null, error: "Database unavailable" };

  const rows = await db
    .select()
    .from(googleOAuthTokens)
    .where(eq(googleOAuthTokens.userId, OWNER_USER_ID))
    .limit(1);

  if (rows.length === 0) return { client: null, error: "Google Calendar not connected" };

  const tokenRow = rows[0];
  const oauth2Client = createOAuth2Client();
  oauth2Client.setCredentials({
    access_token: tokenRow.accessToken,
    refresh_token: tokenRow.refreshToken ?? undefined,
    expiry_date: tokenRow.expiresAt,
  });

  // Auto-refresh if token expires in < 5 minutes
  if (tokenRow.expiresAt < Date.now() + 5 * 60 * 1000 && tokenRow.refreshToken) {
    try {
      const { credentials } = await oauth2Client.refreshAccessToken();
      const now = Date.now();
      await db
        .update(googleOAuthTokens)
        .set({
          accessToken: credentials.access_token ?? tokenRow.accessToken,
          expiresAt: credentials.expiry_date ?? now + 3600 * 1000,
          updatedAt: now,
        })
        .where(eq(googleOAuthTokens.userId, OWNER_USER_ID));
      oauth2Client.setCredentials(credentials);
    } catch {
      // Refresh failed — return existing client
    }
  }

  return { client: oauth2Client };
}

// ── Check if calendar is connected ────────────────────────────────────────

export async function isCalendarConnected(): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db
    .select()
    .from(googleOAuthTokens)
    .where(eq(googleOAuthTokens.userId, OWNER_USER_ID))
    .limit(1);
  return rows.length > 0;
}

// ── Calendar event type ────────────────────────────────────────────────────

export interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  location?: string;
  startTime: number;
  endTime: number;
  isAllDay: boolean;
  attendees: string[];
  status: string;
  calendarId: string;
}

// ── List events ───────────────────────────────────────────────────────────

export async function listEvents(
  daysAhead = 7,
  maxResults = 50
): Promise<{ events: CalendarEvent[]; error?: string }> {
  const { client, error } = await getAuthenticatedClient();
  if (!client) return { events: [], error };

  try {
    const calendar = google.calendar({ version: "v3", auth: client });
    const now = new Date();
    const timeMax = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);

    const response = await calendar.events.list({
      calendarId: "primary",
      timeMin: now.toISOString(),
      timeMax: timeMax.toISOString(),
      maxResults,
      singleEvents: true,
      orderBy: "startTime",
    });

    const items = response.data.items ?? [];
    const events: CalendarEvent[] = items.map(item => {
      const isAllDay = !item.start?.dateTime;
      const startMs = isAllDay
        ? new Date(item.start?.date ?? "").getTime()
        : new Date(item.start?.dateTime ?? "").getTime();
      const endMs = isAllDay
        ? new Date(item.end?.date ?? "").getTime()
        : new Date(item.end?.dateTime ?? "").getTime();

      return {
        id: item.id ?? "",
        title: item.summary ?? "Untitled",
        description: item.description ?? undefined,
        location: item.location ?? undefined,
        startTime: startMs,
        endTime: endMs,
        isAllDay,
        attendees: (item.attendees ?? []).map(a => a.email ?? "").filter(Boolean),
        status: item.status ?? "confirmed",
        calendarId: "primary",
      };
    });

    await cacheEvents(events);
    return { events };
  } catch (err) {
    return { events: [], error: err instanceof Error ? err.message : "Calendar API error" };
  }
}

// ── Create event ──────────────────────────────────────────────────────────

export async function createEvent(params: {
  title: string;
  description?: string;
  location?: string;
  startTime: number;
  endTime: number;
  attendeeEmails?: string[];
}): Promise<{ event: CalendarEvent | null; error?: string }> {
  const { client, error } = await getAuthenticatedClient();
  if (!client) return { event: null, error };

  try {
    const calendar = google.calendar({ version: "v3", auth: client });
    const response = await calendar.events.insert({
      calendarId: "primary",
      requestBody: {
        summary: params.title,
        description: params.description,
        location: params.location,
        start: { dateTime: new Date(params.startTime).toISOString() },
        end: { dateTime: new Date(params.endTime).toISOString() },
        attendees: params.attendeeEmails?.map(email => ({ email })),
      },
    });

    const item = response.data;
    const event: CalendarEvent = {
      id: item.id ?? "",
      title: item.summary ?? params.title,
      description: item.description ?? undefined,
      location: item.location ?? undefined,
      startTime: new Date(item.start?.dateTime ?? "").getTime(),
      endTime: new Date(item.end?.dateTime ?? "").getTime(),
      isAllDay: false,
      attendees: (item.attendees ?? []).map(a => a.email ?? "").filter(Boolean),
      status: item.status ?? "confirmed",
      calendarId: "primary",
    };

    return { event };
  } catch (err) {
    return { event: null, error: err instanceof Error ? err.message : "Failed to create event" };
  }
}

// ── Delete event ──────────────────────────────────────────────────────────

export async function deleteEvent(eventId: string): Promise<{ success: boolean; error?: string }> {
  const { client, error } = await getAuthenticatedClient();
  if (!client) return { success: false, error };

  try {
    const calendar = google.calendar({ version: "v3", auth: client });
    await calendar.events.delete({ calendarId: "primary", eventId });

    const db = await getDb();
    if (db) {
      await db
        .delete(jarvisCalendarEvents)
        .where(eq(jarvisCalendarEvents.googleEventId, eventId));
    }

    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Failed to delete event" };
  }
}

// ── Cache events in DB ────────────────────────────────────────────────────

async function cacheEvents(events: CalendarEvent[]): Promise<void> {
  const db = await getDb();
  if (!db || events.length === 0) return;

  const now = Date.now();
  for (const event of events) {
    if (!event.id) continue;
    try {
      const existing = await db
        .select()
        .from(jarvisCalendarEvents)
        .where(eq(jarvisCalendarEvents.googleEventId, event.id))
        .limit(1);

      if (existing.length > 0) {
        await db
          .update(jarvisCalendarEvents)
          .set({
            title: event.title,
            description: event.description,
            location: event.location,
            startTime: event.startTime,
            endTime: event.endTime,
            isAllDay: event.isAllDay ? 1 : 0,
            attendees: JSON.stringify(event.attendees),
            status: event.status,
            syncedAt: now,
          })
          .where(eq(jarvisCalendarEvents.googleEventId, event.id));
      } else {
        await db.insert(jarvisCalendarEvents).values({
          googleEventId: event.id,
          calendarId: event.calendarId,
          title: event.title,
          description: event.description,
          location: event.location,
          startTime: event.startTime,
          endTime: event.endTime,
          isAllDay: event.isAllDay ? 1 : 0,
          attendees: JSON.stringify(event.attendees),
          status: event.status,
          syncedAt: now,
          createdAt: now,
        });
      }
    } catch {
      // Non-critical
    }
  }
}

// ── Get today's events summary (for daily brief) ──────────────────────────

export async function getTodayEventsSummary(): Promise<string> {
  const db = await getDb();
  if (!db) return "Calendar not available.";

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  try {
    const events = await db
      .select()
      .from(jarvisCalendarEvents)
      .limit(50);

    const todayEvents = events.filter(
      e => e.startTime >= todayStart.getTime() && e.startTime <= todayEnd.getTime()
    );

    if (todayEvents.length === 0) return "No calendar events scheduled today.";

    return todayEvents
      .sort((a, b) => a.startTime - b.startTime)
      .map(e => {
        const time = e.isAllDay
          ? "All day"
          : new Date(e.startTime).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });
        return `${time}: ${e.title}${e.location ? ` @ ${e.location}` : ""}`;
      })
      .join("\n");
  } catch {
    return "Calendar data unavailable.";
  }
}
