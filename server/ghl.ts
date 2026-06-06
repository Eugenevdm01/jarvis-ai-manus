/**
 * YOUR_CRM / GoHighLevel API helper
 * Uses the GHL REST API v1 directly with the private integration key.
 * Docs: https://highlevel.stoplight.io/docs/integrations/
 */

import { ENV } from "./_core/env";

const GHL_BASE = "https://services.leadconnectorhq.com";

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${ENV.ghlApiKey}`,
    "Content-Type": "application/json",
    Version: "2021-07-28",
  };
}

// ── Types ──────────────────────────────────────────────────────────────────

export interface GhlContact {
  id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  tags?: string[];
  source?: string;
  dateAdded?: string;
  locationId?: string;
}

export interface GhlContactInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  tags?: string[];
  source?: string;
  customFields?: Array<{ id: string; value: string }>;
}

export interface GhlNote {
  body: string;
  userId?: string;
}

export interface GhlTask {
  title: string;
  body?: string;
  dueDate?: string; // ISO string
  assignedTo?: string;
  status?: "incompleted" | "completed";
}

export interface GhlOpportunity {
  title: string;
  pipelineId: string;
  pipelineStageId: string;
  contactId: string;
  monetaryValue?: number;
  status?: "open" | "won" | "lost" | "abandoned";
}

// ── Contacts ───────────────────────────────────────────────────────────────

export async function createContact(data: GhlContactInput): Promise<{ contact: GhlContact; error?: string }> {
  try {
    const resp = await fetch(`${GHL_BASE}/contacts/`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ ...data, locationId: ENV.ghlLocationId }),
    });
    const json = (await resp.json()) as { contact?: GhlContact; message?: string };
    if (!resp.ok) return { contact: {} as GhlContact, error: json.message ?? `GHL error ${resp.status}` };
    return { contact: json.contact ?? ({} as GhlContact) };
  } catch (err) {
    return { contact: {} as GhlContact, error: err instanceof Error ? err.message : "Unknown error" };
  }
}

export async function searchContacts(query: string, limit = 20): Promise<{ contacts: GhlContact[]; error?: string }> {
  try {
    const params = new URLSearchParams({
      locationId: ENV.ghlLocationId,
      query,
      limit: String(limit),
    });
    const resp = await fetch(`${GHL_BASE}/contacts/?${params}`, { headers: headers() });
    const json = (await resp.json()) as { contacts?: GhlContact[]; message?: string };
    if (!resp.ok) return { contacts: [], error: json.message ?? `GHL error ${resp.status}` };
    return { contacts: json.contacts ?? [] };
  } catch (err) {
    return { contacts: [], error: err instanceof Error ? err.message : "Unknown error" };
  }
}

export async function getRecentContacts(limit = 10): Promise<{ contacts: GhlContact[]; error?: string }> {
  try {
    const params = new URLSearchParams({
      locationId: ENV.ghlLocationId,
      limit: String(limit),
      sortBy: "date_added",
      sortOrder: "desc",
    });
    const resp = await fetch(`${GHL_BASE}/contacts/?${params}`, { headers: headers() });
    const json = (await resp.json()) as { contacts?: GhlContact[]; message?: string };
    if (!resp.ok) return { contacts: [], error: json.message ?? `GHL error ${resp.status}` };
    return { contacts: json.contacts ?? [] };
  } catch (err) {
    return { contacts: [], error: err instanceof Error ? err.message : "Unknown error" };
  }
}

export async function getContactById(contactId: string): Promise<{ contact: GhlContact | null; error?: string }> {
  try {
    const resp = await fetch(`${GHL_BASE}/contacts/${contactId}`, { headers: headers() });
    const json = (await resp.json()) as { contact?: GhlContact; message?: string };
    if (!resp.ok) return { contact: null, error: json.message ?? `GHL error ${resp.status}` };
    return { contact: json.contact ?? null };
  } catch (err) {
    return { contact: null, error: err instanceof Error ? err.message : "Unknown error" };
  }
}

export async function addTagsToContact(contactId: string, tags: string[]): Promise<{ success: boolean; error?: string }> {
  try {
    const resp = await fetch(`${GHL_BASE}/contacts/${contactId}/tags`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ tags }),
    });
    if (!resp.ok) {
      const json = (await resp.json()) as { message?: string };
      return { success: false, error: json.message ?? `GHL error ${resp.status}` };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Unknown error" };
  }
}

// ── Notes ──────────────────────────────────────────────────────────────────

export async function addNoteToContact(contactId: string, note: GhlNote): Promise<{ success: boolean; error?: string }> {
  try {
    const resp = await fetch(`${GHL_BASE}/contacts/${contactId}/notes`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(note),
    });
    if (!resp.ok) {
      const json = (await resp.json()) as { message?: string };
      return { success: false, error: json.message ?? `GHL error ${resp.status}` };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Unknown error" };
  }
}

// ── Tasks ──────────────────────────────────────────────────────────────────

export async function createTask(contactId: string, task: GhlTask): Promise<{ success: boolean; error?: string }> {
  try {
    const resp = await fetch(`${GHL_BASE}/contacts/${contactId}/tasks`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(task),
    });
    if (!resp.ok) {
      const json = (await resp.json()) as { message?: string };
      return { success: false, error: json.message ?? `GHL error ${resp.status}` };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Unknown error" };
  }
}

// ── Pipelines ──────────────────────────────────────────────────────────────

export async function getPipelines(): Promise<{ pipelines: Array<{ id: string; name: string; stages: Array<{ id: string; name: string }> }>; error?: string }> {
  try {
    const params = new URLSearchParams({ locationId: ENV.ghlLocationId });
    const resp = await fetch(`${GHL_BASE}/opportunities/pipelines?${params}`, { headers: headers() });
    const json = (await resp.json()) as { pipelines?: Array<{ id: string; name: string; stages: Array<{ id: string; name: string }> }>; message?: string };
    if (!resp.ok) return { pipelines: [], error: json.message ?? `GHL error ${resp.status}` };
    return { pipelines: json.pipelines ?? [] };
  } catch (err) {
    return { pipelines: [], error: err instanceof Error ? err.message : "Unknown error" };
  }
}

export async function createOpportunity(data: GhlOpportunity): Promise<{ success: boolean; id?: string; error?: string }> {
  try {
    const resp = await fetch(`${GHL_BASE}/opportunities/`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ ...data, locationId: ENV.ghlLocationId }),
    });
    const json = (await resp.json()) as { opportunity?: { id: string }; message?: string };
    if (!resp.ok) return { success: false, error: json.message ?? `GHL error ${resp.status}` };
    return { success: true, id: json.opportunity?.id };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Unknown error" };
  }
}

// ── Location stats ─────────────────────────────────────────────────────────

export async function getLocationStats(): Promise<{
  totalContacts: number;
  recentLeads: GhlContact[];
  error?: string;
}> {
  const recent = await getRecentContacts(5);
  return {
    totalContacts: recent.contacts.length,
    recentLeads: recent.contacts,
    error: recent.error,
  };
}

// ── YOUR_CRM Dashboard ─────────────────────────────────────────────────────────

export interface GhlOpportunityRecord {
  id: string;
  name: string;
  monetaryValue?: number;
  status: string;
  stage?: string;
  pipelineId?: string;
  contactId?: string;
  dateAdded?: string;
}

/** Get all opportunities for a pipeline with stage breakdown */
export async function getPipelineOpportunities(pipelineId: string): Promise<{
  opportunities: GhlOpportunityRecord[];
  stageBreakdown: Record<string, number>;
  totalValue: number;
  error?: string;
}> {
  try {
    const locationId = ENV.ghlLocationId;
    const resp = await fetch(
      `${GHL_BASE}/opportunities/search?location_id=${locationId}&pipeline_id=${pipelineId}&limit=100`,
      { headers: headers() }
    );
    if (!resp.ok) return { opportunities: [], stageBreakdown: {}, totalValue: 0, error: `GHL ${resp.status}` };
    const data = await resp.json() as { opportunities?: GhlOpportunityRecord[] };
    const opps = data.opportunities ?? [];
    const stageBreakdown: Record<string, number> = {};
    let totalValue = 0;
    for (const opp of opps) {
      const stage = opp.stage ?? "Unknown";
      stageBreakdown[stage] = (stageBreakdown[stage] ?? 0) + 1;
      totalValue += opp.monetaryValue ?? 0;
    }
    return { opportunities: opps, stageBreakdown, totalValue };
  } catch (e) {
    return { opportunities: [], stageBreakdown: {}, totalValue: 0, error: String(e) };
  }
}

/** Get recent leads (last 20 contacts sorted by dateAdded) */
export async function getRecentLeads(limit = 20): Promise<{
  leads: GhlContact[];
  total: number;
  error?: string;
}> {
  try {
    const locationId = ENV.ghlLocationId;
    const resp = await fetch(
      `${GHL_BASE}/contacts/?locationId=${locationId}&limit=${limit}&sortBy=dateAdded&sortOrder=desc`,
      { headers: headers() }
    );
    if (!resp.ok) return { leads: [], total: 0, error: `GHL ${resp.status}` };
    const data = await resp.json() as { contacts?: GhlContact[]; total?: number };
    return { leads: data.contacts ?? [], total: data.total ?? 0 };
  } catch (e) {
    return { leads: [], total: 0, error: String(e) };
  }
}

/** Full YOUR_CRM dashboard snapshot: pipelines + leads + stats */
export async function getYOUR_CRMDashboard(): Promise<{
  pipelines: Array<{
    id: string;
    name: string;
    stages: Array<{ id: string; name: string }>;
    stageBreakdown: Record<string, number>;
    totalValue: number;
    opportunityCount: number;
  }>;
  recentLeads: GhlContact[];
  totalLeads: number;
  error?: string;
}> {
  try {
    const [pipelinesResult, leadsResult] = await Promise.all([
      getPipelines(),
      getRecentLeads(20),
    ]);

    const pipelines = [];
    for (const pipeline of (pipelinesResult.pipelines ?? []).slice(0, 5)) {
      const oppResult = await getPipelineOpportunities(pipeline.id);
      pipelines.push({
        id: pipeline.id,
        name: pipeline.name,
        stages: pipeline.stages,
        stageBreakdown: oppResult.stageBreakdown,
        totalValue: oppResult.totalValue,
        opportunityCount: oppResult.opportunities.length,
      });
    }

    return {
      pipelines,
      recentLeads: leadsResult.leads,
      totalLeads: leadsResult.total,
    };
  } catch (e) {
    return { pipelines: [], recentLeads: [], totalLeads: 0, error: String(e) };
  }
}
