import { describe, expect, it, vi, beforeEach } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

// ── Mocks ──────────────────────────────────────────────────────────────────

// ── Mock GHL helper ─────────────────────────────────────────────────────────
vi.mock("./ghl", () => ({
  createContact: vi.fn().mockResolvedValue({ contact: { id: "ghl-123", firstName: "Test", lastName: "Lead" } }),
  searchContacts: vi.fn().mockResolvedValue({ contacts: [{ id: "ghl-123", firstName: "Test", email: "test@example.com" }] }),
  getRecentContacts: vi.fn().mockResolvedValue({ contacts: [{ id: "ghl-456", firstName: "Recent", email: "recent@example.com", dateAdded: new Date().toISOString() }] }),
  addNoteToContact: vi.fn().mockResolvedValue({ success: true }),
  createTask: vi.fn().mockResolvedValue({ success: true }),
  getPipelines: vi.fn().mockResolvedValue({ pipelines: [{ id: "pipe-1", name: "YOUR_CRM_PIPELINE", stages: [{ id: "stage-1", name: "New Lead" }] }] }),
  createOpportunity: vi.fn().mockResolvedValue({ success: true, id: "opp-123" }),
  addTagsToContact: vi.fn().mockResolvedValue({ success: true }),
  getContactById: vi.fn().mockResolvedValue({ contact: { id: "ghl-123", firstName: "Test", email: "test@example.com" } }),
}));

vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn().mockResolvedValue({
    id: "test-id",
    created: Date.now(),
    model: "gemini-2.5-flash",
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: "Good day, Sir. All systems are operational.",
        },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  }),
}));

vi.mock("./storage", () => ({
  storagePut: vi.fn().mockResolvedValue({
    key: "jarvis-audio/test.webm",
    url: "https://storage.example.com/jarvis-audio/test.webm",
  }),
}));

vi.mock("./_core/voiceTranscription", () => ({
  transcribeAudio: vi.fn().mockResolvedValue({
    text: "What should I focus on today?",
    language: "en",
    duration: 2.5,
    segments: [],
  }),
}));

vi.mock("./db", () => ({
  getDb: vi.fn().mockResolvedValue({
    select: () => ({
      from: () => ({
        orderBy: () => ({
          limit: () =>
            Promise.resolve([
              {
                id: 1,
                category: "campaign",
                title: "Q2 Lead Gen",
                content: "Running Facebook ads for YOUR_BUSINESS",
                createdAt: Date.now(),
                updatedAt: Date.now(),
              },
            ]),
        }),
      }),
    }),
    insert: () => ({ values: () => Promise.resolve() }),
    delete: () => ({ where: () => Promise.resolve() }),
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
  }),
}));

// ── Context factory ────────────────────────────────────────────────────────

function createCtx(): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: vi.fn() } as unknown as TrpcContext["res"],
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe("jarvis.chat", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("returns a reply from the AI", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.chat({ message: "What should I focus on today?", history: [] });
    expect(result).toHaveProperty("reply");
    expect(typeof result.reply).toBe("string");
    expect(result.reply.length).toBeGreaterThan(0);
  });

  it("passes conversation history to the LLM", async () => {
    const { invokeLLM } = await import("./_core/llm");
    const caller = appRouter.createCaller(createCtx());
    await caller.jarvis.chat({
      message: "Follow up question",
      history: [
        { role: "user", content: "Previous question" },
        { role: "assistant", content: "Previous answer" },
      ],
    });
    expect(invokeLLM).toHaveBeenCalledOnce();
    const callArgs = vi.mocked(invokeLLM).mock.calls[0]![0];
    expect(callArgs.messages.length).toBe(4);
    expect(callArgs.messages[0]!.role).toBe("system");
    expect(callArgs.messages[3]!.content).toBe("Follow up question");
  });

  it("handles array content response from LLM", async () => {
    const { invokeLLM } = await import("./_core/llm");
    vi.mocked(invokeLLM).mockResolvedValueOnce({
      id: "test-id",
      created: Date.now(),
      model: "gemini-2.5-flash",
      choices: [{
        index: 0,
        message: { role: "assistant", content: [{ type: "text", text: "Hello, " }, { type: "text", text: "Sir." }] },
        finish_reason: "stop",
      }],
    });
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.chat({ message: "Test", history: [] });
    expect(result.reply).toBe("Hello, Sir.");
  });

  it("returns fallback message when LLM returns empty choices", async () => {
    const { invokeLLM } = await import("./_core/llm");
    vi.mocked(invokeLLM).mockResolvedValueOnce({ id: "test", created: Date.now(), model: "test", choices: [] });
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.chat({ message: "Test", history: [] });
    expect(result.reply).toContain("Systems temporarily offline");
  });

  it("rejects messages over 4000 chars", async () => {
    const caller = appRouter.createCaller(createCtx());
    await expect(caller.jarvis.chat({ message: "x".repeat(4001), history: [] })).rejects.toThrow();
  });

  it("rejects empty messages", async () => {
    const caller = appRouter.createCaller(createCtx());
    await expect(caller.jarvis.chat({ message: "", history: [] })).rejects.toThrow();
  });

  it("accepts memory context", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.chat({
      message: "Update on campaign",
      history: [],
      memoryContext: "[CAMPAIGN] Q2 Lead Gen: Facebook ads running",
    });
    expect(result.reply).toBeTruthy();
  });
});

describe("jarvis.dailyBrief", () => {
  it("returns a daily briefing string", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.dailyBrief();
    expect(result.brief).toBeTruthy();
    expect(typeof result.brief).toBe("string");
  });
});

describe("jarvis.ghlAction", () => {
  it("returns error when no webhook URL is configured", async () => {
    delete process.env.GHL_WEBHOOK_URL;
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghlAction({
      action: "create_contact",
      payload: { name: "Test Lead" },
    });
    expect(result.success).toBe(false);
    expect(result.message).toContain("webhook URL");
  });

  it("dispatches action when webhook URL is provided", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", mockFetch);
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghlAction({
      action: "create_contact",
      payload: { name: "Test Lead" },
      webhookUrl: "https://services.leadconnectorhq.com/hooks/test123",
    });
    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://services.leadconnectorhq.com/hooks/test123",
      expect.objectContaining({ method: "POST" }),
    );
    vi.unstubAllGlobals();
  });
});

describe("jarvis.memory", () => {
  it("lists memories from the database", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.memory.list();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    expect(result[0]).toHaveProperty("title");
    expect(result[0]).toHaveProperty("content");
  });

  it("adds a new memory", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.memory.add({
      category: "decision",
      title: "Pricing decision",
      content: "Launching at R950 entry point",
    });
    expect(result.success).toBe(true);
  });

  it("deletes a memory by id", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.memory.delete({ id: 1 });
    expect(result.success).toBe(true);
  });

  it("rejects memory with empty title", async () => {
    const caller = appRouter.createCaller(createCtx());
    await expect(caller.jarvis.memory.add({ title: "", content: "Some content" })).rejects.toThrow();
  });

  it("rejects memory with empty content", async () => {
    const caller = appRouter.createCaller(createCtx());
    await expect(caller.jarvis.memory.add({ title: "Valid title", content: "" })).rejects.toThrow();
  });
});

describe("jarvis.tts", () => {
  it("returns null audioBase64 when no ElevenLabs key is set", async () => {
    const savedKey = process.env.ELEVENLABS_API_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    // Also clear the ENV module cache so it re-reads the env
    const { ENV } = await import("./_core/env");
    const savedEnvKey = ENV.elevenLabsApiKey;
    (ENV as Record<string, string>).elevenLabsApiKey = "";
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.tts({ text: "Good day, Sir." });
    expect(result.audioBase64).toBeNull();
    expect(result.error).toBeTruthy();
    // Restore
    (ENV as Record<string, string>).elevenLabsApiKey = savedEnvKey;
    if (savedKey) process.env.ELEVENLABS_API_KEY = savedKey;
  });

  it("calls ElevenLabs API when key is configured", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)),
    });
    vi.stubGlobal("fetch", mockFetch);
    const { ENV } = await import("./_core/env");
    (ENV as Record<string, string>).elevenLabsApiKey = "test-key";
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.tts({ text: "Good day, Sir." });
    expect(result.audioBase64).toBeTruthy();
    expect(result.error).toBeNull();
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("elevenlabs.io"),
      expect.objectContaining({ method: "POST" }),
    );
    vi.unstubAllGlobals();
    (ENV as Record<string, string>).elevenLabsApiKey = "";
  });
});

describe("jarvis.tasks", () => {
  it("lists tasks from the database", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.tasks.list();
    expect(Array.isArray(result)).toBe(true);
  });

  it("creates a new task with all fields", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.tasks.create({
      title: "Follow up with webinar leads",
      description: "Call all leads from Tuesday webinar",
      priority: "high",
      category: "sales",
      source: "jarvis-chat",
      notes: "Focus on R9500 offer",
    });
    expect(result.success).toBe(true);
  });

  it("creates a task with minimal fields", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.tasks.create({ title: "Quick task" });
    expect(result.success).toBe(true);
  });

  it("rejects task with empty title", async () => {
    const caller = appRouter.createCaller(createCtx());
    await expect(caller.jarvis.tasks.create({ title: "" })).rejects.toThrow();
  });

  it("updates task status to complete", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.tasks.updateStatus({ id: 1, status: "complete" });
    expect(result.success).toBe(true);
  });

  it("updates task status to delegated", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.tasks.updateStatus({ id: 2, status: "delegated" });
    expect(result.success).toBe(true);
  });

  it("rejects invalid status value", async () => {
    const caller = appRouter.createCaller(createCtx());
    await expect(
      caller.jarvis.tasks.updateStatus({ id: 1, status: "invalid" as "pending" })
    ).rejects.toThrow();
  });

  it("deletes a task by id", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.tasks.delete({ id: 1 });
    expect(result.success).toBe(true);
  });
});

describe("jarvis.conversation", () => {
  it("saves conversation messages to DB", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.conversation.save({
      sessionId: "session-abc123",
      messages: [
        { role: "user", content: "What should I focus on today?" },
        { role: "assistant", content: "Good day, Sir. Here are your top priorities..." },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("retrieves recent conversation messages", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.conversation.recent({ limit: 10 });
    expect(Array.isArray(result)).toBe(true);
  });

  it("rejects save with empty sessionId", async () => {
    const caller = appRouter.createCaller(createCtx());
    await expect(
      caller.jarvis.conversation.save({ sessionId: "", messages: [{ role: "user", content: "test" }] })
    ).rejects.toThrow();
  });

  it("rejects save with empty messages array", async () => {
    const caller = appRouter.createCaller(createCtx());
    await expect(
      caller.jarvis.conversation.save({ sessionId: "session-123", messages: [] })
    ).rejects.toThrow();
  });
});

describe("jarvis.ghl (native API)", () => {
  it("returns recent contacts", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghl.getContacts({ limit: 10 });
    expect(result.contacts).toBeDefined();
    expect(Array.isArray(result.contacts)).toBe(true);
  });

  it("searches contacts by query", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghl.getContacts({ query: "Test", limit: 5 });
    expect(result.contacts).toBeDefined();
    expect(result.contacts.length).toBeGreaterThan(0);
  });

  it("creates a new contact", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghl.createContact({
      firstName: "Test",
      lastName: "Lead",
      email: "test@yourbusiness.com",
      tags: ["funnel-junkies", "webinar"],
    });
    expect(result.contact).toBeDefined();
    expect(result.contact.id).toBe("ghl-123");
  });

  it("adds a note to a contact", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghl.addNote({ contactId: "ghl-123", body: "Interested in high-ticket offer" });
    expect(result.success).toBe(true);
  });

  it("creates a task for a contact", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghl.createTask({
      contactId: "ghl-123",
      title: "Follow up on webinar attendance",
    });
    expect(result.success).toBe(true);
  });

  it("fetches pipelines", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghl.getPipelines();
    expect(result.pipelines).toBeDefined();
    expect(result.pipelines.length).toBeGreaterThan(0);
    expect(result.pipelines[0]?.name).toBe("YOUR_CRM_PIPELINE");
  });

  it("adds a contact to a pipeline", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghl.addToPipeline({
      contactId: "ghl-123",
      pipelineId: "pipe-1",
      pipelineStageId: "stage-1",
      title: "New Lead from Webinar",
      monetaryValue: 9500,
    });
    expect(result.success).toBe(true);
  });

  it("returns live stats", async () => {
    const caller = appRouter.createCaller(createCtx());
    const result = await caller.jarvis.ghl.stats();
    expect(result.recentLeads).toBeDefined();
    expect(typeof result.recentCount).toBe("number");
  });
});
