/**
 * CalendarTab — Google Calendar integration panel for Jarvis
 * Handles OAuth connect/disconnect, event listing, and event creation
 */

import { useState } from "react";
import { trpc } from "@/lib/trpc";

interface NewEventForm {
  title: string;
  description: string;
  location: string;
  date: string;
  startHour: string;
  startMin: string;
  endHour: string;
  endMin: string;
  attendees: string;
}

const EMPTY_FORM: NewEventForm = {
  title: "",
  description: "",
  location: "",
  date: new Date().toISOString().slice(0, 10),
  startHour: "09",
  startMin: "00",
  endHour: "10",
  endMin: "00",
  attendees: "",
};

export function CalendarTab() {
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<NewEventForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [daysAhead, setDaysAhead] = useState(7);

  const { data: connData, refetch: refetchConn } = trpc.jarvis.calendar.isConnected.useQuery();
  const isConnected = connData?.connected ?? false;

  const { data: eventsData, isLoading: eventsLoading, refetch: refetchEvents } = trpc.jarvis.calendar.listEvents.useQuery(
    { daysAhead },
    { enabled: isConnected, refetchInterval: 5 * 60 * 1000 }
  );

  const getAuthUrlMutation = trpc.jarvis.calendar.getAuthUrl.useMutation();
  const handleCallbackMutation = trpc.jarvis.calendar.handleCallback.useMutation({
    onSuccess: () => { refetchConn(); refetchEvents(); },
  });
  const disconnectMutation = trpc.jarvis.calendar.disconnect.useMutation({
    onSuccess: () => refetchConn(),
  });
  const createEventMutation = trpc.jarvis.calendar.createEvent.useMutation({
    onSuccess: () => { refetchEvents(); setShowForm(false); setForm(EMPTY_FORM); },
  });
  const deleteEventMutation = trpc.jarvis.calendar.deleteEvent.useMutation({
    onSuccess: () => refetchEvents(),
  });

  // Handle OAuth connect
  const handleConnect = async () => {
    const redirectUri = `${window.location.origin}/calendar-callback`;
    const { url } = await getAuthUrlMutation.mutateAsync({ redirectUri });
    // Open in popup
    const popup = window.open(url, "google-calendar-auth", "width=500,height=600");
    if (!popup) { window.location.href = url; return; }

    // Listen for callback
    const handler = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === "google-calendar-callback" && e.data.code) {
        window.removeEventListener("message", handler);
        popup.close();
        handleCallbackMutation.mutate({ code: e.data.code, redirectUri });
      }
    };
    window.addEventListener("message", handler);
  };

  // Build event timestamps from form
  const buildTimestamps = () => {
    const start = new Date(`${form.date}T${form.startHour}:${form.startMin}:00`);
    const end = new Date(`${form.date}T${form.endHour}:${form.endMin}:00`);
    return { startTime: start.getTime(), endTime: end.getTime() };
  };

  const handleCreateEvent = () => {
    setFormError(null);
    if (!form.title.trim()) { setFormError("Title is required"); return; }
    const { startTime, endTime } = buildTimestamps();
    if (endTime <= startTime) { setFormError("End time must be after start time"); return; }
    const attendeeEmails = form.attendees
      .split(",")
      .map(e => e.trim())
      .filter(e => e.includes("@"));
    createEventMutation.mutate({
      title: form.title.trim(),
      description: form.description.trim() || undefined,
      location: form.location.trim() || undefined,
      startTime,
      endTime,
      attendeeEmails: attendeeEmails.length > 0 ? attendeeEmails : undefined,
    });
  };

  const formatEventTime = (ts: number, isAllDay: boolean) => {
    if (isAllDay) return "All day";
    return new Date(ts).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });
  };

  const formatEventDate = (ts: number) => {
    const d = new Date(ts);
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    if (d.toDateString() === today.toDateString()) return "Today";
    if (d.toDateString() === tomorrow.toDateString()) return "Tomorrow";
    return d.toLocaleDateString("en-ZA", { weekday: "short", month: "short", day: "numeric" });
  };

  const events = eventsData?.events ?? [];

  // Group events by date
  const grouped: Record<string, typeof events> = {};
  for (const ev of events) {
    const key = new Date(ev.startTime).toDateString();
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(ev);
  }

  if (!isConnected) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 space-y-4">
        <div className="text-cyan-400/40 text-[8px] tracking-widest uppercase">Google Calendar</div>
        <div className="w-12 h-12 border border-cyan-500/20 rounded-full flex items-center justify-center">
          <svg className="w-6 h-6 text-cyan-400/30" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>
        <div className="text-center space-y-1">
          <div className="text-blue-100/60 text-[9px]">Connect Google Calendar</div>
          <div className="text-blue-400/30 text-[8px]">Jarvis will read and manage your calendar</div>
        </div>
        <button
          onClick={handleConnect}
          disabled={getAuthUrlMutation.isPending}
          className="px-4 py-2 text-[8px] tracking-widest border border-cyan-500/40 text-cyan-400/80 rounded hover:bg-cyan-500/10 transition-all disabled:opacity-40"
        >
          {getAuthUrlMutation.isPending ? "CONNECTING..." : "CONNECT CALENDAR"}
        </button>
        {handleCallbackMutation.data?.error && (
          <div className="text-red-400/60 text-[8px]">{handleCallbackMutation.data.error}</div>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-2">
      {/* Header */}
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-2">
          <span className="text-[8px] tracking-widest text-blue-400/40 uppercase">Calendar</span>
          <span className="w-1.5 h-1.5 rounded-full bg-green-400/60 inline-block" title="Connected" />
        </div>
        <div className="flex gap-1">
          <select
            value={daysAhead}
            onChange={e => setDaysAhead(Number(e.target.value))}
            className="bg-black/50 border border-cyan-500/15 rounded px-1 py-0.5 text-[8px] text-cyan-100 focus:outline-none"
          >
            <option value={3}>3 days</option>
            <option value={7}>7 days</option>
            <option value={14}>14 days</option>
            <option value={30}>30 days</option>
          </select>
          <button
            onClick={() => setShowForm(!showForm)}
            className="text-[8px] text-cyan-400/60 border border-cyan-500/25 px-2 py-1 rounded hover:border-cyan-400/50 transition-all"
          >
            + EVENT
          </button>
          <button
            onClick={() => disconnectMutation.mutate()}
            className="text-[7px] text-red-400/40 border border-red-500/15 px-1.5 py-1 rounded hover:border-red-400/30 transition-all"
            title="Disconnect Google Calendar"
          >
            ✕
          </button>
        </div>
      </div>

      {/* New Event Form */}
      {showForm && (
        <div className="border border-cyan-500/15 rounded p-2.5 space-y-2 bg-black/30">
          <div className="text-[8px] tracking-widest text-cyan-400/40 uppercase">New Event</div>
          {formError && <div className="text-red-400/60 text-[8px]">{formError}</div>}
          <input
            value={form.title}
            onChange={e => setForm(p => ({ ...p, title: e.target.value }))}
            placeholder="Event title"
            className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none focus:border-cyan-400/40"
          />
          <input
            type="date"
            value={form.date}
            onChange={e => setForm(p => ({ ...p, date: e.target.value }))}
            className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 focus:outline-none focus:border-cyan-400/40"
          />
          <div className="grid grid-cols-2 gap-1.5">
            <div className="space-y-0.5">
              <div className="text-[7px] text-blue-400/30">Start</div>
              <div className="flex gap-1">
                <input
                  type="number" min="0" max="23" value={form.startHour}
                  onChange={e => setForm(p => ({ ...p, startHour: e.target.value.padStart(2, "0") }))}
                  className="w-12 bg-black/50 border border-cyan-500/15 rounded px-1 py-1 text-[9px] text-cyan-100 focus:outline-none text-center"
                />
                <span className="text-cyan-400/40 self-center">:</span>
                <input
                  type="number" min="0" max="59" step="15" value={form.startMin}
                  onChange={e => setForm(p => ({ ...p, startMin: e.target.value.padStart(2, "0") }))}
                  className="w-12 bg-black/50 border border-cyan-500/15 rounded px-1 py-1 text-[9px] text-cyan-100 focus:outline-none text-center"
                />
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[7px] text-blue-400/30">End</div>
              <div className="flex gap-1">
                <input
                  type="number" min="0" max="23" value={form.endHour}
                  onChange={e => setForm(p => ({ ...p, endHour: e.target.value.padStart(2, "0") }))}
                  className="w-12 bg-black/50 border border-cyan-500/15 rounded px-1 py-1 text-[9px] text-cyan-100 focus:outline-none text-center"
                />
                <span className="text-cyan-400/40 self-center">:</span>
                <input
                  type="number" min="0" max="59" step="15" value={form.endMin}
                  onChange={e => setForm(p => ({ ...p, endMin: e.target.value.padStart(2, "0") }))}
                  className="w-12 bg-black/50 border border-cyan-500/15 rounded px-1 py-1 text-[9px] text-cyan-100 focus:outline-none text-center"
                />
              </div>
            </div>
          </div>
          <input
            value={form.location}
            onChange={e => setForm(p => ({ ...p, location: e.target.value }))}
            placeholder="Location (optional)"
            className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none focus:border-cyan-400/40"
          />
          <input
            value={form.attendees}
            onChange={e => setForm(p => ({ ...p, attendees: e.target.value }))}
            placeholder="Attendees: email1@x.com, email2@x.com"
            className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none focus:border-cyan-400/40"
          />
          <div className="flex gap-1">
            <button
              onClick={handleCreateEvent}
              disabled={createEventMutation.isPending}
              className="flex-1 py-1 text-[8px] tracking-wider border border-cyan-500/30 text-cyan-400/70 rounded hover:bg-cyan-500/8 transition-all disabled:opacity-40"
            >
              {createEventMutation.isPending ? "CREATING..." : "CREATE EVENT"}
            </button>
            <button
              onClick={() => { setShowForm(false); setForm(EMPTY_FORM); setFormError(null); }}
              className="px-3 py-1 text-[8px] border border-blue-500/15 text-blue-400/40 rounded hover:border-blue-400/30 transition-all"
            >
              CANCEL
            </button>
          </div>
          {createEventMutation.data?.error && (
            <div className="text-red-400/60 text-[8px]">{createEventMutation.data.error}</div>
          )}
        </div>
      )}

      {/* Events list */}
      {eventsLoading && (
        <div className="text-center text-blue-400/25 text-[9px] py-6">Loading calendar...</div>
      )}

      {!eventsLoading && events.length === 0 && (
        <div className="text-center text-blue-400/25 text-[9px] py-6">
          No events in the next {daysAhead} days
        </div>
      )}

      {eventsData?.error && (
        <div className="text-red-400/50 text-[8px] text-center py-4 border border-red-500/10 rounded p-2">
          {eventsData.error}
        </div>
      )}

      {Object.entries(grouped).map(([dateKey, dayEvents]) => (
        <div key={dateKey} className="space-y-1">
          <div className="text-[7px] tracking-widest text-cyan-400/30 uppercase pt-1">
            {formatEventDate(dayEvents[0].startTime)}
          </div>
          {dayEvents.map(ev => (
            <div key={ev.id} className="border border-blue-500/10 rounded p-2 bg-black/20 group">
              <div className="flex justify-between items-start">
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="text-[9px] text-cyan-300/80 truncate">{ev.title}</div>
                  <div className="text-[7px] text-blue-400/40">
                    {formatEventTime(ev.startTime, ev.isAllDay)}
                    {!ev.isAllDay && ` – ${formatEventTime(ev.endTime, false)}`}
                  </div>
                  {ev.location && (
                    <div className="text-[7px] text-blue-400/30 truncate">📍 {ev.location}</div>
                  )}
                  {ev.attendees.length > 0 && (
                    <div className="text-[7px] text-blue-400/30 truncate">
                      {ev.attendees.slice(0, 2).join(", ")}
                      {ev.attendees.length > 2 && ` +${ev.attendees.length - 2}`}
                    </div>
                  )}
                </div>
                <button
                  onClick={() => deleteEventMutation.mutate({ eventId: ev.id })}
                  disabled={deleteEventMutation.isPending}
                  className="opacity-0 group-hover:opacity-100 text-red-400/40 hover:text-red-400/70 text-[8px] ml-2 transition-all"
                  title="Delete event"
                >
                  ✕
                </button>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
