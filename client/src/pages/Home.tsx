import { useState, useRef, useEffect, useCallback } from "react";
import { trpc } from "@/lib/trpc";
import { Streamdown } from "streamdown";
import AIFaceCanvas from "@/components/AIFaceCanvas";
import ListeningIndicator from "@/components/ListeningIndicator";
import { useJarvisVoice } from "@/hooks/useJarvisVoice";
import { CalendarTab } from "@/components/CalendarTab";
import { SkillsTab } from "@/components/SkillsTab";
import { AgentsTab } from "@/components/AgentsTab";

interface Message {
  role: "user" | "assistant";
  content: string;
  ts: number;
}

interface Task {
  id: number;
  title: string;
  description: string | null;
  status: "pending" | "in-progress" | "complete" | "delegated";
  priority: "high" | "medium" | "low";
  category: string;
  source: string | null;
  notes: string | null;
  dueDate: number | null;
  createdAt: number;
}

const SESSION_ID = `session-${Date.now()}`;

const PRIORITY_COLOR: Record<string, string> = {
  high: "border-red-500/40 text-red-400",
  medium: "border-yellow-500/30 text-yellow-400",
  low: "border-cyan-500/30 text-cyan-400",
};

const STATUS_ICON: Record<string, string> = {
  pending: "○",
  "in-progress": "◑",
  complete: "●",
  delegated: "◈",
};

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([{
    role: "assistant",
    content: "**J.A.R.V.I.S. ONLINE.**\n\nGood day, Sir. All systems operational. Neural pathways calibrated.\n\nSay **\"Hey Jarvis\"** to activate voice mode, or type your command below.",
    ts: Date.now(),
  }]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"chat" | "tasks" | "memory" | "meetings" | "vanx" | "calendar" | "skills" | "agents">("chat");
  const [expandedMeeting, setExpandedMeeting] = useState<number | null>(null);
  const [bootDone, setBootDone] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());

  // Task form state
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [newTask, setNewTask] = useState({ title: "", priority: "medium" as Task["priority"], category: "general" });

  // Memory form state
  const [showMemoryForm, setShowMemoryForm] = useState(false);
  const [newMemory, setNewMemory] = useState({ title: "", content: "", category: "general" });
  const [memoryFilter, setMemoryFilter] = useState<"all" | "passive-log" | "people">("all");

  // Meeting mode
  const [meetingMode, setMeetingMode] = useState(false);

  // Meeting summary email modal
  const [emailModal, setEmailModal] = useState<{
    open: boolean;
    meetingId: number | null;
    subject: string;
    body: string;
    clientName: string;
    generating: boolean;
    sending: boolean;
    sent: boolean;
    error: string | null;
  }>({
    open: false,
    meetingId: null,
    subject: "",
    body: "",
    clientName: "",
    generating: false,
    sending: false,
    sent: false,
    error: null,
  });

  // YOUR_CRM state
  const [ghlSearch, setGhlSearch] = useState("");
  const [showContactForm, setShowContactForm] = useState(false);
  const [newContact, setNewContact] = useState({ firstName: "", lastName: "", email: "", phone: "" });

  const chatEndRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<Array<{ role: "user" | "assistant"; content: string }>>([]);

  // Intent classification (declared early — used inside sendMessage)
  const [intentBadge, setIntentBadge] = useState<string | null>(null);
  const classifyMutation = trpc.jarvis.classifyIntent.useMutation({
    onSuccess: (data) => { setIntentBadge(data.intent); setTimeout(() => setIntentBadge(null), 8000); },
  });

  // tRPC
  const chatMutation = trpc.jarvis.chat.useMutation();
  const dailyBriefMutation = trpc.jarvis.dailyBrief.useMutation();
  const triggerScheduledBriefMutation = trpc.jarvis.triggerScheduledBrief.useMutation({ onSuccess: () => refetchMemory() });
  const saveConvMutation = trpc.jarvis.conversation.save.useMutation();

  const { data: tasksData, refetch: refetchTasks } = trpc.jarvis.tasks.list.useQuery(undefined, { refetchInterval: 30000 });
  const createTaskMutation = trpc.jarvis.tasks.create.useMutation({ onSuccess: () => refetchTasks() });
  const updateTaskMutation = trpc.jarvis.tasks.updateStatus.useMutation({ onSuccess: () => refetchTasks() });
  const deleteTaskMutation = trpc.jarvis.tasks.delete.useMutation({ onSuccess: () => refetchTasks() });

  const { data: memoryData, refetch: refetchMemory } = trpc.jarvis.memory.list.useQuery();
  const addMemoryMutation = trpc.jarvis.memory.add.useMutation({ onSuccess: () => refetchMemory() });
  const deleteMemoryMutation = trpc.jarvis.memory.delete.useMutation({ onSuccess: () => refetchMemory() });

  const extractContextMutation = trpc.jarvis.extractContext.useMutation({ onSuccess: () => { refetchMemory(); refetchTasks(); } });
  const summarizeSessionMutation = trpc.jarvis.summarizeSession.useMutation({ onSuccess: () => refetchMemory() });
  const { data: peopleData, refetch: refetchPeople } = trpc.jarvis.people.list.useQuery();
  const deletePersonMutation = trpc.jarvis.people.delete.useMutation({ onSuccess: () => refetchPeople() });
  const { data: meetingsData, refetch: refetchMeetings } = trpc.jarvis.meetings.list.useQuery(undefined, { enabled: activeTab === "meetings" || emailModal.open });
  const generateEmailMutation = trpc.jarvis.meetings.generateEmail.useMutation();
  const sendEmailMutation = trpc.jarvis.meetings.sendEmail.useMutation();
  const upsertPersonMutation = trpc.jarvis.people.upsert.useMutation({ onSuccess: () => refetchPeople() });
  const [vanxSyncStatus, setVanxSyncStatus] = useState<Record<number, "idle" | "syncing" | "done" | "error">>({});
  const pushToYOUR_CRMMutation = trpc.jarvis.people.pushToYOUR_CRM.useMutation({
    onSuccess: (data, variables) => {
      setVanxSyncStatus(s => ({ ...s, [variables.id]: "done" }));
      setTimeout(() => setVanxSyncStatus(s => ({ ...s, [variables.id]: "idle" })), 3000);
    },
    onError: (_err, variables) => {
      setVanxSyncStatus(s => ({ ...s, [variables.id]: "error" }));
      setTimeout(() => setVanxSyncStatus(s => ({ ...s, [variables.id]: "idle" })), 3000);
    },
  });

  const { data: ghlData, refetch: refetchContacts } = trpc.jarvis.ghl.getContacts.useQuery(
    { query: ghlSearch || undefined, limit: 20 },
    { enabled: activeTab === "vanx" }
  );
  const { data: vanxDashboard, isLoading: vanxDashboardLoading, refetch: refetchVanxDashboard } = trpc.jarvis.ghl.dashboard.useQuery(
    undefined,
    { enabled: activeTab === "vanx", staleTime: 60000 }
  );
  const createContactMutation = trpc.jarvis.ghl.createContact.useMutation({ onSuccess: () => refetchContacts() });

  // Boot + clock
  useEffect(() => { const t = setTimeout(() => setBootDone(true), 1800); return () => clearTimeout(t); }, []);
  useEffect(() => { const t = setInterval(() => setCurrentTime(new Date()), 1000); return () => clearInterval(t); }, []);

  // Auto-scroll
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const getMemoryContext = useCallback(() => {
    if (!memoryData?.length) return undefined;
    return memoryData.slice(0, 8).map(m => `[${m.category}] ${m.title}: ${m.content}`).join("\n");
  }, [memoryData]);

  const autoSaveMemory = useCallback((userMsg: string, reply: string) => {
    const count = historyRef.current.filter(m => m.role === "user").length;
    if (count > 0 && count % 3 === 0) {
      addMemoryMutation.mutate({
        category: "conversation",
        title: `${new Date().toLocaleDateString()} — ${userMsg.slice(0, 55)}`,
        content: `Q: ${userMsg.slice(0, 200)}\nA: ${reply.slice(0, 400)}`,
      });
    }
  }, [addMemoryMutation]);

  // Track recently created task titles to prevent duplicates within a session
  const recentTaskTitlesRef = useRef<Set<string>>(new Set());

  const detectAndCreateTask = useCallback((reply: string) => {
    // ONLY create a task when Jarvis explicitly confirms an explicit user request.
    // Jarvis's new system prompt forbids it from saying "Logged, Sir" unless the user explicitly requests it
    // explicitly asked to log a task — so this is a safety net, not a trigger.
    const explicitConfirmPatterns = [
      /logged,?\s+sir[.,]/i,
      /task logged[.,]/i,
      /added to your task list[.,]/i,
    ];
    if (!explicitConfirmPatterns.some(p => p.test(reply))) return;
    // Extract the task title from the confirmation phrase
    const titleMatch = reply.match(/logged,?\s+sir[.,]\s*([^.\n]{5,100})/i)
      || reply.match(/task logged[.,]\s*([^.\n]{5,100})/i);
    if (!titleMatch) return;
    const raw = titleMatch[1].replace(/[*#`_]/g, "").trim().slice(0, 120);
    if (raw.length < 5) return;
    const key = raw.toLowerCase().replace(/[^a-z0-9 ]/g, "").slice(0, 60);
    if (recentTaskTitlesRef.current.has(key)) return;
    recentTaskTitlesRef.current.add(key);
    if (recentTaskTitlesRef.current.size > 50) recentTaskTitlesRef.current.clear();
    createTaskMutation.mutate({ title: raw, source: "chat", priority: "medium", category: "explicit-request" });
  }, [createTaskMutation]);

  // speakRef — updated synchronously every render to avoid stale closure
  const speakRef = useRef<((text: string) => Promise<void>) | null>(null);

  const meetingModeRef = useRef(false);
  meetingModeRef.current = meetingMode;

  const handlePassiveSpeech = useCallback((text: string) => {
    // Fire-and-forget: extract people, tasks, meeting intel from background speech
    if (text.length > 30) {
      const source = meetingModeRef.current ? "meeting" : "passive";
      extractContextMutation.mutate({ transcript: text, source });
    }
  }, [extractContextMutation]);

  // voiceRef — keeps voice.resetProcessing accessible inside sendMessage without stale closure
  const voiceResetRef = useRef<(() => void) | null>(null);

  // Get last 3 session summaries for memory-aware context injection
  const getSessionSummaries = useCallback(() => {
    if (!memoryData?.length) return undefined;
    const summaries = (memoryData as any[])
      .filter((m: any) => m.category === "session-summary")
      .slice(0, 3)
      .map((m: any) => m.content ?? "");
    return summaries.length > 0 ? summaries : undefined;
  }, [memoryData]);

  const sendMessage = useCallback(async (text: string, fromVoice?: boolean) => {
    const trimmed = text.trim();
    // Voice commands bypass isLoading guard (voice has its own pipeline lock)
    if (!trimmed) return;
    if (isLoading && !fromVoice) return;

    // ── Task prioritisation voice command ──
    if (fromVoice) {
      const lower = trimmed.toLowerCase();
      const isPriorityQuery = [
        "what are my priorities", "top priorities", "top tasks", "what should i focus on",
        "what's most important", "highest priority", "priority tasks", "what do i need to do",
        "what are my top", "my priorities",
      ].some(p => lower.includes(p));

      if (isPriorityQuery) {
        const userMsg: Message = { role: "user", content: trimmed, ts: Date.now() };
        setMessages(prev => [...prev, userMsg]);
        setInput("");
        if (activeTab !== "chat") setActiveTab("chat");
        const allTasks = (tasksData as any[] | undefined) ?? [];
        const topTasks = allTasks
          .filter((t: any) => t.status !== "complete" && t.status !== "done")
          .sort((a: any, b: any) => {
            const order: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
            return (order[a.priority] ?? 2) - (order[b.priority] ?? 2);
          })
          .slice(0, 3);

        let reply: string;
        if (topTasks.length === 0) {
          reply = "Your task list is clear, Sir. No pending priorities at this time.";
        } else if (topTasks.length === 1) {
          reply = `Your top priority is: ${topTasks[0].title}. Shall we work on that now, Sir?`;
        } else {
          const taskList = topTasks.map((t: any, i: number) => `${i + 1}. ${t.title}`).join(". ");
          reply = `Your top ${topTasks.length} priorities are: ${taskList}. Which one shall we work on first, Sir?`;
        }

        const assistantMsg: Message = { role: "assistant", content: reply, ts: Date.now() };
        setMessages(prev => [...prev, assistantMsg]);
        if (speakRef.current) await speakRef.current(reply);
        voiceResetRef.current?.();
        return;
      }
    }

    const userMsg: Message = { role: "user", content: trimmed, ts: Date.now() };
    setMessages(prev => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);
    if (activeTab !== "chat") setActiveTab("chat");
    // Classify intent in background (non-blocking)
    if (!fromVoice) classifyMutation.mutate({ message: trimmed });

    // INSTANT ACKNOWLEDGEMENT: speak immediately while LLM processes in parallel (reduces perceived latency)
    // We run the ack AND the LLM call simultaneously; when LLM returns we await the ack to finish naturally
    let ackPromise: Promise<void> = Promise.resolve();
    if (fromVoice && speakRef.current) {
      const acks = ["On it, Sir.", "Understood, Sir.", "One moment, Sir.", "Right away, Sir.", "Processing, Sir."];
      const ack = acks[Math.floor(Date.now() / 10000) % acks.length];
      ackPromise = speakRef.current(ack).catch(() => {});
    }

    try {
      // Run LLM call in parallel with the ack speech
      const [result] = await Promise.all([
        chatMutation.mutateAsync({
          message: trimmed,
          history: historyRef.current.slice(-10),
          memoryContext: getMemoryContext(),
          fromVoice: fromVoice === true,
          sessionSummaries: getSessionSummaries(),
        }),
        // Wait for ack to finish before we speak the main response
        ackPromise,
      ]);
      const history = historyRef.current.slice(-10);

      const assistantMsg: Message = { role: "assistant", content: result.reply, ts: Date.now() };
      setMessages(prev => [...prev, assistantMsg]);
      historyRef.current = [...history, { role: "user", content: trimmed }, { role: "assistant", content: result.reply }];

      // Auto-save conversation
      saveConvMutation.mutate({ sessionId: SESSION_ID, messages: [{ role: "user", content: trimmed }, { role: "assistant", content: result.reply }] });
      autoSaveMemory(trimmed, result.reply);

      // Auto-create task from voice command if server extracted one
      if (fromVoice && result.extractedTask) {
        const taskKey = result.extractedTask.toLowerCase().replace(/[^a-z0-9 ]/g, "").slice(0, 60);
        if (!recentTaskTitlesRef.current.has(taskKey)) {
          recentTaskTitlesRef.current.add(taskKey);
          if (recentTaskTitlesRef.current.size > 50) recentTaskTitlesRef.current.clear();
          createTaskMutation.mutate({
            title: result.extractedTask,
            source: "voice",
            priority: "medium",
            category: "voice-command",
          });
        }
      } else {
        // Fallback: detect tasks from typed chat replies
        detectAndCreateTask(result.reply);
      }

      // Speak the main reply
      if (speakRef.current) {
        await speakRef.current(result.reply);
      }
    } catch {
      setMessages(prev => [...prev, { role: "assistant", content: "Systems temporarily offline, Sir. Please try again.", ts: Date.now() }]);
    } finally {
      setIsLoading(false);
      // CRITICAL: release voice pipeline lock so next command can be processed
      voiceResetRef.current?.();
    }
  }, [isLoading, chatMutation, getMemoryContext, saveConvMutation, autoSaveMemory, detectAndCreateTask, createTaskMutation, activeTab, getSessionSummaries, tasksData, classifyMutation]);

  const [autoMeetingNotif, setAutoMeetingNotif] = useState<string | null>(null);

  // Handle meeting mode toggle — auto-generate email when turning OFF
  const handleMeetingModeToggle = useCallback(async () => {
    const wasActive = meetingModeRef.current;
    setMeetingMode(m => !m);
    meetingModeRef.current = !wasActive;

    if (wasActive) {
      // Meeting mode just turned OFF — find the most recent meeting and generate email
      // Use the refetch return value directly to avoid stale closure
      const refetchResult = await refetchMeetings();
      const freshMeetings = (refetchResult.data as any[]) ?? [];
      setTimeout(async () => {
        const latest = freshMeetings[0]; // already sorted by desc createdAt
        if (!latest) return;

        setEmailModal(prev => ({
          ...prev,
          open: true,
          meetingId: latest.id,
          subject: "",
          body: "",
          clientName: "",
          generating: true,
          sending: false,
          sent: false,
          error: null,
        }));

        try {
          const result = await generateEmailMutation.mutateAsync({ meetingId: latest.id });
          setEmailModal(prev => ({
            ...prev,
            subject: result.subject,
            body: result.body,
            clientName: result.clientName,
            generating: false,
          }));
        } catch (err: any) {
          setEmailModal(prev => ({
            ...prev,
            generating: false,
            error: err?.message ?? "Failed to generate email",
          }));
        }
      }, 600);
    }
  }, [meetingModeRef, refetchMeetings, meetingsData, generateEmailMutation]);

  const handleMeetingDetected = useCallback((transcript: string) => {
    // Auto-enable meeting mode when a meeting phrase is detected
    if (!meetingModeRef.current) {
      setMeetingMode(true);
      meetingModeRef.current = true;
      // Show notification
      const notif = `Meeting mode auto-activated: "${transcript.slice(0, 60)}${transcript.length > 60 ? '...' : ''}"` ;
      setAutoMeetingNotif(notif);
      setTimeout(() => setAutoMeetingNotif(null), 5000);
      // Log to memory
      extractContextMutation.mutate({ transcript, source: "meeting" });
    }
  }, [extractContextMutation]);

  // Delegation tracker
  const delegateMutation = trpc.jarvis.delegation.delegate.useMutation({ onSuccess: () => refetchTasks() });
  const delegateCompleteMutation = trpc.jarvis.delegation.complete.useMutation({ onSuccess: () => refetchTasks() });
  const [showDelegateForm, setShowDelegateForm] = useState(false);
  const [delegateForm, setDelegateForm] = useState({ title: '', delegatedTo: '', priority: 'medium' as 'high' | 'medium' | 'low' });
  const [tasksSubView, setTasksSubView] = useState<'active' | 'delegated'>('active');

  // Proactive status — poll every 5 minutes
  const { data: proactiveData } = trpc.jarvis.proactiveStatus.useQuery(undefined, { refetchInterval: 5 * 60 * 1000 });
  const [proactiveDismissed, setProactiveDismissed] = useState(false);

  const pushTaskToYOUR_CRMMutation = trpc.jarvis.pushTaskToYOUR_CRM.useMutation();
  const [taskVanxStatus, setTaskVanxStatus] = useState<Record<number, "idle" | "syncing" | "done" | "error">>({});

  // Cloud Memory Feed — polls health every 2 minutes, brief on demand
  const { data: cloudHealth } = trpc.cloudMemoryFeed.health.useQuery(undefined, { refetchInterval: 2 * 60 * 1000, staleTime: 90000 });
  const { data: cloudBriefData, refetch: refetchCloudBrief, isFetching: cloudBriefFetching } = trpc.cloudMemoryFeed.brief.useQuery(
    undefined, { enabled: false, staleTime: 5 * 60 * 1000 }
  );

  // handleDailyBrief ref — allows voice hook to call it before it's declared
  const handleDailyBriefRef = useRef<(() => void) | null>(null);
  // handleMorningBrief ref — same pattern for morning brief
  const handleMorningBriefRef = useRef<(() => void) | null>(null);

  // handleGoOffline ref — triggers session summary when Jarvis goes to sleep
  const handleGoOfflineRef = useRef<(() => void) | null>(null);

  const voice = useJarvisVoice({
    onTranscript: sendMessage,
    onPassiveSpeech: handlePassiveSpeech,
    onMeetingDetected: handleMeetingDetected,
    onDailyBrief: () => handleDailyBriefRef.current?.(),
    onMorningBrief: () => handleMorningBriefRef.current?.(),
    onGoOffline: () => handleGoOfflineRef.current?.(),
  });
  // Derive listenEnabled from mode for reactive UI
  const listenEnabled = voice.mode !== "offline";

  // Update speakRef and voiceResetRef synchronously every render — never stale
  speakRef.current = voice.speak;
  voiceResetRef.current = voice.resetProcessing;

  const handleDailyBrief = async () => {
    if (isLoading) return;
    setIsLoading(true);
    setActiveTab("chat");
    // Show GENERATING DAILY BRIEF in voice status while running
    voice.setStatus("processing");
    try {
      const result = await dailyBriefMutation.mutateAsync();
      const msg: Message = { role: "assistant", content: result.brief, ts: Date.now() };
      setMessages(prev => [...prev, msg]);
      await voice.speak(result.brief);
    } catch {
      setMessages(prev => [...prev, { role: "assistant", content: "Unable to generate briefing. Please try again.", ts: Date.now() }]);
      // Reset voice status back to listening if awake
      if (voice.mode === "awake") voice.setStatus("listening");
      else if (voice.mode === "passive") voice.setStatus("passive");
    } finally {
      setIsLoading(false);
    }
  };

  // Keep handleDailyBriefRef in sync every render
  handleDailyBriefRef.current = handleDailyBrief;

  // Morning brief — greets the owner, pulls cloud agent data + daily brief
  const handleMorningBrief = async () => {
    if (isLoading) return;
    setIsLoading(true);
    setActiveTab("chat");
    voice.setStatus("processing");
    try {
      const hour = new Date().getHours();
      const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
      const greetMsg = `${greeting}, Sir. Pulling your full intelligence brief now.`;
      setMessages(prev => [...prev, { role: "assistant", content: greetMsg, ts: Date.now() }]);
      await voice.speak(greetMsg);

      // Pull cloud feed and daily brief in parallel
      const [cloudResult, briefResult] = await Promise.allSettled([
        refetchCloudBrief(),
        dailyBriefMutation.mutateAsync(),
      ]);

      // Cloud agent status section
      let cloudSection = "";
      if (cloudResult.status === "fulfilled" && cloudResult.value.data?.brief) {
        cloudSection = `\n\n**Agent Status Report:**\n${cloudResult.value.data.brief}`;
      }

      const dailyBriefText = briefResult.status === "fulfilled" ? briefResult.value.brief : "Daily brief unavailable.";
      const fullBrief = dailyBriefText + cloudSection;

      setMessages(prev => [...prev, { role: "assistant", content: fullBrief, ts: Date.now() }]);
      await voice.speak(dailyBriefText + (cloudSection ? " Agent status: " + (cloudResult.status === "fulfilled" && cloudResult.value.data?.brief ? cloudResult.value.data.brief : "") : ""));
    } catch {
      const fallback = "Good morning, Sir. I'm ready when you are.";
      setMessages(prev => [...prev, { role: "assistant", content: fallback, ts: Date.now() }]);
      await voice.speak(fallback);
    } finally {
      setIsLoading(false);
      voice.resetProcessing();
      if (voice.mode === "awake") voice.setStatus("listening");
    }
  };

  // Keep handleMorningBriefRef in sync every render
  handleMorningBriefRef.current = handleMorningBrief;

  // Session memory summary — triggered when Jarvis goes offline or after 30min inactivity
  const handleGoOffline = useCallback(() => {
    const sessionMessages = messages.filter(m => m.role === "user" || m.role === "assistant");
    if (sessionMessages.length < 2) return; // Nothing to summarise
    const dateLabel = new Date().toLocaleDateString("en-ZA", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    summarizeSessionMutation.mutate({
      messages: sessionMessages.slice(-50).map(m => ({ role: m.role as "user" | "assistant", content: m.content })),
      sessionDate: dateLabel,
    });
  }, [messages, summarizeSessionMutation]);

  // Keep handleGoOfflineRef in sync every render
  handleGoOfflineRef.current = handleGoOffline;

  // 30-minute inactivity timer — auto-summarise session if no messages for 30 min
  const inactivityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const INACTIVITY_MS = 30 * 60 * 1000;
  useEffect(() => {
    if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
    if (messages.length < 2) return;
    inactivityTimerRef.current = setTimeout(() => {
      handleGoOfflineRef.current?.();
    }, INACTIVITY_MS);
    return () => { if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current); };
  }, [messages]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(input); }
  };

  // Force Awake — bypass wake word, go straight to listening
  const handleForceAwake = useCallback(() => {
    if (voice.isOff) { voice.toggleListen(); setTimeout(() => voice.startListening(), 400); }
    else voice.startListening();
  }, [voice]);

  const tasks = (tasksData as Task[] | undefined) ?? [];
  const delegatedTasks = tasks.filter(t => t.status === 'delegated');
  const pendingTasks = tasks.filter(t => t.status !== "complete");
  const completedTasks = tasks.filter(t => t.status === "complete");

  return (
    <div className="jarvis-root min-h-screen bg-black text-white overflow-hidden relative select-none" style={{ fontFamily: "'Orbitron', monospace" }}>
      <div className="scanlines pointer-events-none" />

      {/* Boot overlay */}
      {!bootDone && (
        <div className="fixed inset-0 z-50 bg-black flex flex-col items-center justify-center gap-4">
          <div className="text-cyan-400 text-2xl tracking-[0.4em] animate-pulse">J.A.R.V.I.S.</div>
          <div className="text-blue-400/50 text-[10px] tracking-[0.3em]">INITIALIZING SYSTEMS...</div>
          <div className="w-64 h-px bg-gradient-to-r from-transparent via-cyan-400 to-transparent animate-pulse" />
        </div>
      )}

      {/* Listening overlay */}
      <ListeningIndicator isListening={voice.isListening} audioLevel={voice.audioLevel} />

      {/* Auto-meeting mode notification */}
      {autoMeetingNotif && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-yellow-900/90 border border-yellow-500/50 rounded px-4 py-2 text-[9px] text-yellow-300 tracking-wider flex items-center gap-2 shadow-lg shadow-yellow-900/30 animate-pulse">
          <span className="text-yellow-400">⬡</span>
          <span>{autoMeetingNotif}</span>
        </div>
      )}

      {/* ── HEADER ── */}
      <div className="relative z-10 flex items-center justify-between px-5 py-2.5 border-b border-cyan-500/15">
        <div className="flex items-center gap-3">
          <span className="text-cyan-400 text-base tracking-[0.3em] font-bold">J.A.R.V.I.S.</span>
          <span className="text-blue-400/40 text-[8px] tracking-widest hidden md:block">JUST A RATHER VERY INTELLIGENT SYSTEM</span>
        </div>
        <div className="flex items-center gap-5 text-[9px] text-blue-400/50">
          <span>{currentTime.toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" })}</span>
          <span className="tabular-nums">{currentTime.toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
          <span className={`flex items-center gap-1.5 ${voice.isListening ? "text-green-400" : voice.isAwake ? "text-yellow-300" : voice.isPassive ? "text-cyan-400" : voice.isSpeaking ? "text-blue-300" : voice.isOff ? "text-red-400/50" : "text-blue-400/40"}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${voice.isListening ? "bg-green-400 animate-ping" : voice.isAwake ? "bg-yellow-300 animate-pulse" : voice.isPassive ? "bg-cyan-400 animate-pulse" : voice.isSpeaking ? "bg-blue-300" : voice.isOff ? "bg-red-400/50" : "bg-blue-400/30"}`} />
            {voice.wakeWordDetected ? "WAKE WORD" : voice.isListening ? "LISTENING" : voice.isSpeaking ? "SPEAKING" : voice.isProcessing ? "PROCESSING" : voice.isAwake ? "AWAKE" : voice.isPassive ? "STANDBY" : "OFFLINE"}
          </span>
          <span className="text-green-400/60">● ONLINE</span>
        </div>
      </div>

      {/* ── MAIN 3-COLUMN ── */}
      <div className="relative z-10 flex" style={{ height: "calc(100vh - 48px)" }}>

        {/* ── LEFT PANEL ── */}
        <div className="w-52 flex-shrink-0 border-r border-cyan-500/10 flex flex-col gap-3 p-3 overflow-y-auto">
          {/* Mic button + Listen toggle */}
          <div className="flex flex-col items-center gap-2 pt-1">
            {/* Listen ON/OFF power toggle */}
            <button
              onClick={() => voice.toggleListen()}
              title={listenEnabled ? "Turn off listening" : "Turn on listening"}
              className={`relative w-10 h-10 rounded-full border-2 flex items-center justify-center transition-all duration-300 ${
                listenEnabled
                  ? "border-cyan-400/60 text-cyan-400/80 hover:border-cyan-300 hover:text-cyan-200"
                  : "border-red-500/50 text-red-400/60 hover:border-red-400 hover:text-red-300"
              }`}
            >
              {/* Power icon */}
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round">
                <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
                <line x1="12" y1="2" x2="12" y2="12" />
              </svg>
              {listenEnabled && <span className="absolute inset-0 rounded-full border border-cyan-400/20 animate-ping" style={{ animationDuration: "3s" }} />}
            </button>
            <span className={`text-[7px] tracking-widest ${listenEnabled ? "text-cyan-400/50" : "text-red-400/40"}`}>
              {listenEnabled ? "LISTENING ON" : "LISTENING OFF"}
            </span>

            {/* Mic button (active record) */}
            <button
              onClick={voice.startListening}
              disabled={!listenEnabled}
              className={`relative w-14 h-14 rounded-full border-2 flex items-center justify-center transition-all duration-300 ${
                voice.isListening
                  ? "border-green-400 text-green-400 shadow-[0_0_24px_rgba(0,255,100,0.4)]"
                  : voice.isAwake
                    ? "border-yellow-400/80 text-yellow-300/90 shadow-[0_0_16px_rgba(255,200,0,0.3)] hover:shadow-[0_0_24px_rgba(255,200,0,0.5)]"
                    : voice.isPassive
                      ? "border-cyan-400/50 text-cyan-400/70 hover:border-cyan-400 hover:text-cyan-300"
                      : "border-blue-500/20 text-blue-400/30 cursor-not-allowed"
              }`}
            >
              {voice.isListening && (
                <>
                  <span className="absolute inset-0 rounded-full border border-green-400/30 animate-ping" />
                  <span className="absolute inset-[-10px] rounded-full border border-green-400/15 animate-ping" style={{ animationDelay: "0.25s" }} />
                </>
              )}
              <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm-1-9c0-.55.45-1 1-1s1 .45 1 1v6c0 .55-.45 1-1 1s-1-.45-1-1V5zm6 6c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
              </svg>
            </button>
            <span className={`text-[8px] tracking-widest ${
              voice.isListening ? "text-green-400" :
              voice.isAwake ? "text-yellow-300/80" :
              voice.isPassive ? "text-cyan-400/60" :
              voice.isOff ? "text-red-400/40" :
              "text-blue-400/40"
            }`}>
              {voice.isListening ? "RECORDING" : voice.isAwake ? "AWAKE" : voice.isPassive ? "WAKE WORD ACTIVE" : voice.isOff ? "OFFLINE" : "STANDBY"}
            </span>
            {voice.isPassive && (
              <span className="text-[7px] text-center flex items-center gap-1 justify-center">
                <span className={`w-1 h-1 rounded-full ${voice.recognitionActive ? "bg-green-400 animate-pulse" : "bg-yellow-400/60 animate-pulse"}`} />
                <span className={voice.recognitionActive ? "text-cyan-400/50" : "text-yellow-400/60"}>
                  {voice.recognitionActive ? 'Say "Hey Jarvis"' : 'Starting mic...'}
                </span>
              </span>
            )}
            {voice.isAwake && !voice.isListening && <span className="text-[7px] text-yellow-300/50 text-center">Say "go offline" to sleep</span>}
            {voice.micPermission === "denied" && (
              <span className="text-red-400/70 text-[7px] text-center leading-tight">Mic blocked — allow in browser settings</span>
            )}
            {(voice.micPermission === "prompt" || voice.micPermission === "unknown") && !voice.isOff && (
              <button
                onClick={() => voice.requestMic()}
                className="text-[7px] text-yellow-300/80 text-center border border-yellow-500/30 rounded px-2 py-1 hover:border-yellow-400/60 hover:text-yellow-200 transition-all animate-pulse"
              >
                🎙 CLICK TO ENABLE MIC
              </button>
            )}
          </div>

          {/* Audio bars */}
          {(voice.isListening || voice.isPassive) && listenEnabled && (
            <div className="flex items-end justify-center gap-0.5 h-6">
              {Array.from({ length: 10 }).map((_, i) => (
                <div
                  key={i}
                  className="w-1 rounded-sm transition-all duration-75"
                  style={{
                    height: `${Math.max(3, voice.audioLevel * 24 * (0.4 + Math.abs(Math.sin(i * 1.2))))}px`,
                    background: voice.isListening ? "rgba(0,255,100,0.7)" : "rgba(0,200,255,0.4)",
                  }}
                />
              ))}
            </div>
          )}

          {/* Interim transcript */}
          {voice.interimTranscript && (
            <div className="text-[8px] text-cyan-400/60 italic text-center border border-cyan-500/15 rounded p-1.5 leading-tight">
              "{voice.interimTranscript}"
            </div>
          )}

          {voice.micError && voice.micPermission !== "granted" && (
            <div className="text-[7px] text-red-400/60 text-center border border-red-500/15 rounded p-1.5 leading-tight">
              {voice.micError}
            </div>
          )}

          <div className="border-t border-cyan-500/10" />

            {/* Force Awake */}
            <button
              onClick={handleForceAwake}
              disabled={voice.isListening}
              className={`w-full py-1.5 text-[8px] tracking-wider border rounded transition-all ${
                voice.isListening
                  ? 'border-green-400/50 text-green-300 bg-green-500/8 animate-pulse'
                  : 'border-yellow-500/30 text-yellow-400/70 hover:border-yellow-400/60 hover:text-yellow-300'
              }`}
            >
              {voice.isListening ? '● LISTENING...' : '⚡ FORCE AWAKE'}
            </button>

            {/* Quick commands */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[7px] tracking-widest text-blue-400/30 uppercase">Executive PA</span>
            <button onClick={handleDailyBrief} disabled={isLoading} className="w-full py-1.5 text-[8px] tracking-wider border border-cyan-500/25 text-cyan-400/70 rounded hover:border-cyan-400/60 hover:text-cyan-300 transition-all disabled:opacity-30">
              📋 DAILY BRIEF
            </button>
            <button
              onClick={handleMorningBrief}
              disabled={isLoading || cloudBriefFetching}
              className="w-full py-1.5 text-[8px] tracking-wider border border-amber-500/30 text-amber-400/70 rounded hover:border-amber-400/60 hover:text-amber-300 transition-all disabled:opacity-30 relative"
            >
              {cloudBriefFetching ? "⚡ FETCHING..." : "☀️ MORNING BRIEF"}
              {cloudHealth?.online && (
                <span className="absolute top-0.5 right-1 w-1 h-1 rounded-full bg-green-400 shadow-[0_0_4px_rgba(0,255,100,0.8)]" />
              )}
            </button>
            {/* Meeting mode toggle */}
            <button
              onClick={handleMeetingModeToggle}
              className={`w-full py-1.5 text-[8px] tracking-wider border rounded transition-all ${
                meetingMode
                  ? "border-yellow-400/60 text-yellow-300 bg-yellow-500/8 shadow-[0_0_8px_rgba(255,200,0,0.15)]"
                  : "border-blue-500/15 text-blue-400/50 hover:border-yellow-400/30 hover:text-yellow-300/60"
              }`}
            >
              {meetingMode ? "🔴 MEETING ACTIVE" : "🎤 MEETING MODE"}
            </button>
            <div className="border-t border-cyan-500/8 my-0.5" />
            <span className="text-[7px] tracking-widest text-blue-400/25 uppercase">Live Data</span>
            {[
              ["AD PERFORMANCE", "What is my Meta Ads performance this week? Include spend, CTR, and impressions for both YOUR_BUSINESS.", "text-green-400/60 border-green-500/20 hover:border-green-400/50 hover:text-green-300"],
              ["VANX LEADS", "Show me my recent leads and pipeline status in YOUR_CRM", "text-cyan-400/60 border-cyan-500/20 hover:border-cyan-400/50 hover:text-cyan-300"],
              ["CALENDAR TODAY", "What do I have on my calendar today?", "text-blue-400/60 border-blue-500/20 hover:border-blue-400/50 hover:text-blue-300"],
            ].map(([label, cmd, cls]) => (
              <button key={label} onClick={() => sendMessage(cmd)} disabled={isLoading}
                className={`w-full py-1.5 px-2 text-[7px] tracking-wider border rounded transition-all disabled:opacity-30 text-left ${cls}`}>
                {label}
              </button>
            ))}
            <div className="border-t border-cyan-500/8 my-0.5" />
            <span className="text-[7px] tracking-widest text-blue-400/25 uppercase">Strategy</span>
            {[
              ["PRE-CALL BRIEF", "I have a sales call coming up. Brief me on what to focus on, the key objections to handle, and the best close for a high-ticket offer."],
              ["CONTENT IDEAS", "Give me 5 high-converting Instagram content ideas for YOUR_BUSINESS this week, with hooks and CTAs."],
              ["REVENUE FOCUS", "What is the single highest-leverage action I can take today to increase revenue for YOUR_BUSINESS?"],
              ["FUNNEL AUDIT", "Audit my current funnel and identify the biggest conversion leak and how to fix it in YOUR_CRM."],
              ["WEEKLY REVIEW", "Run a weekly business review: what worked, what didn't, and what to focus on next week for YOUR_BUSINESS."],
              ["DELEGATION LIST", "What are the top 3 tasks I should delegate to a VA this week, with brief SOPs for each?"],
            ].map(([label, cmd]) => (
              <button key={label} onClick={() => sendMessage(cmd)} disabled={isLoading}
                className="w-full py-1.5 px-2 text-[7px] tracking-wider border border-blue-500/15 text-blue-400/50 rounded hover:border-blue-400/40 hover:text-blue-300/80 transition-all disabled:opacity-30 text-left">
                {label}
              </button>
            ))}
          </div>

          <div className="border-t border-cyan-500/10" />

          {/* Stats */}
          <div className="flex flex-col gap-1">
            <span className="text-[7px] tracking-widest text-blue-400/30 uppercase">System</span>
            {[
              ["TASKS", `${pendingTasks.length} pending`],
              ["MEMORY", `${memoryData?.length ?? 0} entries`],
              ["SESSION", `${messages.length} msgs`],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between text-[7px]">
                <span className="text-blue-400/40">{k}</span>
                <span className="text-cyan-400/70">{v}</span>
              </div>
            ))}
            <div className="flex justify-between text-[7px] items-center">
              <span className="text-blue-400/40">CLOUD</span>
              <span className={`flex items-center gap-1 ${cloudHealth?.online ? "text-green-400/80" : "text-red-400/60"}`}>
                <span className={`w-1 h-1 rounded-full ${cloudHealth?.online ? "bg-green-400 shadow-[0_0_4px_rgba(0,255,100,0.8)]" : "bg-red-400/60"}`} />
                {cloudHealth?.online ? "ONLINE" : "OFFLINE"}
              </span>
            </div>
          </div>
        </div>

        {/* ── CENTER — AI FACE ── */}
        <div className="flex-1 flex flex-col relative overflow-hidden" style={{ minHeight: 0 }}>
          {/* Background glow */}
          <div className={`absolute inset-0 pointer-events-none transition-opacity duration-700 ${voice.isListening ? "opacity-100" : "opacity-0"}`}
            style={{ background: "radial-gradient(ellipse at center, rgba(0,200,100,0.04) 0%, transparent 65%)" }} />
          <div className={`absolute inset-0 pointer-events-none transition-opacity duration-700 ${voice.isSpeaking ? "opacity-100" : "opacity-0"}`}
            style={{ background: "radial-gradient(ellipse at center, rgba(0,150,255,0.05) 0%, transparent 65%)" }} />

          {/* AI Face — fills the entire center panel */}
          <div className="flex-1 relative" style={{ minHeight: 0, width: "100%" }}>
            <AIFaceCanvas
              isListening={voice.isListening}
              isSpeaking={voice.isSpeaking}
              isProcessing={voice.isProcessing || isLoading}
              audioLevel={voice.audioLevel}
              wakeWordDetected={voice.wakeWordDetected}
              isOff={voice.isOff}
            />

            {/* Wake word detected banner */}
            {voice.wakeWordDetected && (
              <div className="absolute top-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 pointer-events-none" style={{ zIndex: 10 }}>
                <div className="flex items-center gap-2 px-4 py-1.5 rounded border border-white/30 bg-black/60 backdrop-blur-sm"
                  style={{ animation: "pulse 0.4s ease-in-out infinite alternate" }}>
                  <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                  <span className="text-[10px] tracking-[0.35em] text-white font-medium" style={{ fontFamily: "'Orbitron', monospace" }}>WAKE WORD DETECTED</span>
                  <span className="w-2 h-2 rounded-full bg-white animate-ping" style={{ animationDelay: "0.2s" }} />
                </div>
                <span className="text-[8px] tracking-widest text-cyan-300/70">Listening for your command...</span>
              </div>
            )}

            {/* Status label */}
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[9px] tracking-[0.3em] transition-all duration-300" style={{
              color: voice.isListening ? "#00ff88" : voice.isSpeaking ? "#00d4ff" : voice.isProcessing || isLoading ? "#ffaa00" : voice.isPassive ? "rgba(0,200,255,0.5)" : "rgba(0,100,200,0.3)"
            }}>
              {voice.wakeWordDetected ? "◉ WAKE WORD" : voice.isListening ? "● LISTENING" : voice.isSpeaking ? "◈ SPEAKING" : voice.isProcessing || isLoading ? "◑ PROCESSING" : voice.isAwake ? "◉ AWAKE" : voice.isPassive ? "○ STANDBY" : voice.isOff ? "○ OFFLINE" : "○ IDLE"}
            </div>
          </div>

          {/* Speaking waveform */}
          {voice.isSpeaking && (
            <div className="flex items-center gap-0.5 mt-3">
              {Array.from({ length: 24 }).map((_, i) => (
                <div key={i} className="w-0.5 rounded-full bg-cyan-400/70"
                  style={{ height: `${6 + Math.abs(Math.sin(i * 0.6)) * 18}px`, animationDelay: `${i * 0.04}s` }} />
              ))}
            </div>
          )}

          {/* Processing dots */}
          {(voice.isProcessing || isLoading) && !voice.isSpeaking && (
            <div className="flex items-center gap-2 mt-3 text-yellow-400/60 text-[9px] tracking-widest">
              <span className="animate-spin">◑</span>
              {dailyBriefMutation.isPending ? "GENERATING DAILY BRIEF..." : "PROCESSING"}
            </div>
          )}

          {/* HUD corners */}
          <div className="absolute top-3 left-3 w-6 h-6 border-t border-l border-cyan-500/25" />
          <div className="absolute top-3 right-3 w-6 h-6 border-t border-r border-cyan-500/25" />
          <div className="absolute bottom-3 left-3 w-6 h-6 border-b border-l border-cyan-500/25" />
          <div className="absolute bottom-3 right-3 w-6 h-6 border-b border-r border-cyan-500/25" />
        </div>

        {/* ── RIGHT PANEL ── */}
        <div className="w-[400px] flex-shrink-0 border-l border-cyan-500/10 flex flex-col">
          {/* Tabs */}
          <div className="flex border-b border-cyan-500/10 flex-shrink-0">
            {(["chat", "tasks", "memory", "meetings", "vanx", "calendar", "skills", "agents"] as const).map(tab => (
              <button key={tab} onClick={() => { setActiveTab(tab); if (tab === "meetings") refetchMeetings(); }}
                className={`flex-1 py-2 text-[8px] tracking-widest uppercase transition-all ${activeTab === tab ? "text-cyan-400 border-b-2 border-cyan-400" : "text-blue-400/35 hover:text-blue-400/60"}`}>
                {tab === "tasks" && pendingTasks.length > 0 ? `TASKS (${pendingTasks.length})` :
                 tab === "meetings" && meetingsData && meetingsData.length > 0 ? `MTG (${meetingsData.length})` :
                 tab === "calendar" ? "CAL" :
                 tab.toUpperCase()}
              </button>
            ))}
          </div>

          {/* ── CHAT ── */}
          {activeTab === "chat" && (
            <>
              {/* Proactive status banner */}
              {proactiveData && (proactiveData.overdueCount > 0 || proactiveData.urgentCount > 0) && !proactiveDismissed && (
                <div className="mx-3 mt-2 border border-yellow-500/30 rounded p-2 bg-yellow-900/10 flex items-start gap-2">
                  <span className="text-yellow-400/70 text-[9px] flex-shrink-0 mt-0.5">⚠</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[7px] text-yellow-300/70 tracking-wider mb-0.5">ATTENTION REQUIRED</div>
                    <div className="text-[7px] text-yellow-200/50 leading-relaxed">
                      {proactiveData.overdueCount > 0 && <span>{proactiveData.overdueCount} overdue · </span>}
                      {proactiveData.urgentCount > 0 && <span>{proactiveData.urgentCount} high priority · </span>}
                      {(proactiveData.delegatedCount ?? 0) > 0 && <span>{proactiveData.delegatedCount} delegated open</span>}
                    </div>
                  </div>
                  <button onClick={() => setProactiveDismissed(true)} className="text-blue-400/30 hover:text-blue-400/60 text-[10px] flex-shrink-0">×</button>
                </div>
              )}

              {/* Intent badge */}
              {intentBadge && (
                <div className="mx-3 mt-1 flex items-center gap-1.5">
                  <span className={`text-[6px] tracking-widest px-2 py-0.5 rounded border uppercase ${
                    intentBadge === 'urgent' ? 'border-red-500/40 text-red-400/70 bg-red-500/5' :
                    intentBadge === 'strategic' ? 'border-purple-500/40 text-purple-400/70 bg-purple-500/5' :
                    intentBadge === 'business' ? 'border-cyan-500/30 text-cyan-400/60 bg-cyan-500/5' :
                    'border-blue-500/20 text-blue-400/50'
                  }`}>{intentBadge}</span>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {messages.map((msg, i) => (
                  <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[92%] rounded px-3 py-2 text-[10px] leading-relaxed ${
                      msg.role === "user"
                        ? "bg-cyan-500/8 border border-cyan-500/25 text-cyan-100"
                        : "bg-blue-900/15 border border-blue-500/15 text-blue-100"
                    }`}>
                      {msg.role === "assistant" ? <Streamdown>{msg.content}</Streamdown> : msg.content}
                    </div>
                  </div>
                ))}
                {isLoading && (
                  <div className="flex justify-start">
                    <div className="bg-blue-900/15 border border-blue-500/15 rounded px-3 py-2 flex gap-1">
                      {[0, 1, 2].map(i => (
                        <span key={i} className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce" style={{ animationDelay: `${i * 150}ms` }} />
                      ))}
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="p-3 border-t border-cyan-500/10 flex-shrink-0">
                <div className="flex gap-2">
                  <textarea
                    value={input}
                    onChange={e => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Type a command or say 'Hey Jarvis'..."
                    rows={2}
                    className="flex-1 bg-black/50 border border-cyan-500/15 rounded px-3 py-2 text-[10px] text-cyan-100 placeholder-blue-400/25 resize-none focus:outline-none focus:border-cyan-400/40 transition-colors"
                    style={{ fontFamily: "'Orbitron', monospace" }}
                  />
                  <button
                    onClick={() => sendMessage(input)}
                    disabled={!input.trim() || isLoading}
                    className="px-3 border border-cyan-500/30 text-cyan-400/70 text-[9px] rounded hover:border-cyan-400/60 hover:text-cyan-300 transition-all disabled:opacity-25"
                  >
                    SEND
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ── TASKS ── */}
          {activeTab === "tasks" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {/* Sub-tabs: Active / Delegated */}
              <div className="flex gap-1">
                {(['active', 'delegated'] as const).map(v => (
                  <button key={v} onClick={() => setTasksSubView(v)}
                    className={`flex-1 py-1 text-[7px] tracking-widest uppercase border rounded transition-all ${
                      tasksSubView === v ? 'border-cyan-400/50 text-cyan-400 bg-cyan-500/5' : 'border-blue-500/10 text-blue-400/30 hover:border-blue-400/30'
                    }`}>
                    {v === 'active' ? `ACTIVE (${pendingTasks.length})` : `DELEGATED (${delegatedTasks.length})`}
                  </button>
                ))}
              </div>

              {tasksSubView === 'active' && (
              <div className="flex justify-between items-center">
                <span className="text-[8px] tracking-widest text-blue-400/40 uppercase">Tasks ({pendingTasks.length} active)</span>
                <button onClick={() => setShowTaskForm(!showTaskForm)}
                  className="text-[8px] text-cyan-400/60 border border-cyan-500/25 px-2 py-1 rounded hover:border-cyan-400/50 transition-all">
                  + NEW
                </button>
              </div>
              )}

              {tasksSubView === 'delegated' && (
              <div className="flex justify-between items-center">
                <span className="text-[8px] tracking-widest text-blue-400/40 uppercase">Delegated ({delegatedTasks.length})</span>
                <button onClick={() => setShowDelegateForm(!showDelegateForm)}
                  className="text-[8px] text-cyan-400/60 border border-cyan-500/25 px-2 py-1 rounded hover:border-cyan-400/50 transition-all">
                  + DELEGATE
                </button>
              </div>
              )}

              {/* Delegate form */}
              {tasksSubView === 'delegated' && showDelegateForm && (
                <div className="border border-cyan-500/15 rounded p-2.5 space-y-2 bg-black/30">
                  <input value={delegateForm.title} onChange={e => setDelegateForm(p => ({ ...p, title: e.target.value }))}
                    placeholder="Task title..." className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none"
                    style={{ fontFamily: "'Orbitron', monospace" }} />
                  <input value={delegateForm.delegatedTo} onChange={e => setDelegateForm(p => ({ ...p, delegatedTo: e.target.value }))}
                    placeholder="Delegate to (VA name, team member...)" className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none"
                    style={{ fontFamily: "'Orbitron', monospace" }} />
                  <select value={delegateForm.priority} onChange={e => setDelegateForm(p => ({ ...p, priority: e.target.value as 'high' | 'medium' | 'low' }))}
                    className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 focus:outline-none"
                    style={{ fontFamily: "'Orbitron', monospace" }}>
                    <option value="high">HIGH</option>
                    <option value="medium">MEDIUM</option>
                    <option value="low">LOW</option>
                  </select>
                  <button onClick={() => {
                    if (!delegateForm.title.trim() || !delegateForm.delegatedTo.trim()) return;
                    delegateMutation.mutate({ title: delegateForm.title, delegatedTo: delegateForm.delegatedTo, priority: delegateForm.priority });
                    setDelegateForm({ title: '', delegatedTo: '', priority: 'medium' });
                    setShowDelegateForm(false);
                  }} className="w-full py-1 text-[8px] tracking-wider border border-cyan-500/30 text-cyan-400/70 rounded hover:bg-cyan-500/8 transition-all">
                    DELEGATE TASK
                  </button>
                </div>
              )}

              {/* Delegated tasks list */}
              {tasksSubView === 'delegated' && (
                <div className="space-y-1.5">
                  {delegatedTasks.length === 0 ? (
                    <div className="text-center text-blue-400/25 text-[9px] py-8">No delegated tasks. Use + DELEGATE to assign work to VAs.</div>
                  ) : delegatedTasks.map(task => (
                    <div key={task.id} className="border border-purple-500/20 rounded p-2 bg-black/20 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[9px] text-white/85 leading-tight flex-1">{task.title}</span>
                        <button onClick={() => delegateCompleteMutation.mutate({ id: task.id })} className="text-green-400/50 hover:text-green-400 text-[9px] flex-shrink-0" title="Mark complete">✓</button>
                      </div>
                      {task.notes && <div className="text-[7px] text-purple-300/50 leading-tight">{task.notes}</div>}
                      <div className="flex gap-2 text-[6px] text-blue-400/30 uppercase">
                        <span className="text-purple-400/50">◈ DELEGATED</span>
                        <span>{task.priority.toUpperCase()}</span>
                        {task.dueDate && <span>DUE {new Date(task.dueDate).toLocaleDateString()}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {showTaskForm && tasksSubView === 'active' && (
                <div className="border border-cyan-500/15 rounded p-2.5 space-y-2 bg-black/30">
                  <input value={newTask.title} onChange={e => setNewTask(p => ({ ...p, title: e.target.value }))}
                    placeholder="Task title..." className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none focus:border-cyan-400/40"
                    style={{ fontFamily: "'Orbitron', monospace" }} />
                  <div className="flex gap-2">
                    <select value={newTask.priority} onChange={e => setNewTask(p => ({ ...p, priority: e.target.value as Task["priority"] }))}
                      className="flex-1 bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 focus:outline-none"
                      style={{ fontFamily: "'Orbitron', monospace" }}>
                      <option value="high">HIGH</option>
                      <option value="medium">MEDIUM</option>
                      <option value="low">LOW</option>
                    </select>
                    <input value={newTask.category} onChange={e => setNewTask(p => ({ ...p, category: e.target.value }))}
                      placeholder="Category" className="flex-1 bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none"
                      style={{ fontFamily: "'Orbitron', monospace" }} />
                  </div>
                  <button onClick={() => { if (!newTask.title.trim()) return; createTaskMutation.mutate({ title: newTask.title, priority: newTask.priority, category: newTask.category, source: "manual" }); setNewTask({ title: "", priority: "medium", category: "general" }); setShowTaskForm(false); }}
                    className="w-full py-1 text-[8px] tracking-wider border border-cyan-500/30 text-cyan-400/70 rounded hover:bg-cyan-500/8 transition-all">
                    CREATE TASK
                  </button>
                </div>
              )}

              {tasksSubView === 'active' && pendingTasks.map(task => (
                <div key={task.id} className={`border rounded p-2 space-y-1 bg-black/20 ${PRIORITY_COLOR[task.priority]}`}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[9px] text-white/85 leading-tight flex-1">{task.title}</span>
                    <div className="flex gap-1.5 flex-shrink-0 text-[9px]">
                      <button onClick={() => updateTaskMutation.mutate({ id: task.id, status: "complete" })} className="text-green-400/50 hover:text-green-400 transition-colors" title="Complete">✓</button>
                      <button onClick={() => updateTaskMutation.mutate({ id: task.id, status: "in-progress" })} className="text-yellow-400/50 hover:text-yellow-400 transition-colors" title="In Progress">◑</button>
                      <button onClick={() => deleteTaskMutation.mutate({ id: task.id })} className="text-red-400/30 hover:text-red-400 transition-colors" title="Delete">✕</button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex gap-3 text-[7px] opacity-50">
                      <span>{STATUS_ICON[task.status]} {task.status.toUpperCase()}</span>
                      <span>{task.priority.toUpperCase()}</span>
                      <span>{task.category}</span>
                      {task.source === "chat" && <span className="text-cyan-400">AI</span>}
                    </div>
                    {/* Push to YOUR_CRM Pipeline */}
                    <button
                      onClick={() => {
                        setTaskVanxStatus(s => ({ ...s, [task.id]: "syncing" }));
                        pushTaskToYOUR_CRMMutation.mutate({ id: task.id }, {
                          onSuccess: () => {
                            setTaskVanxStatus(s => ({ ...s, [task.id]: "done" }));
                            setTimeout(() => setTaskVanxStatus(s => ({ ...s, [task.id]: "idle" })), 3000);
                          },
                          onError: () => {
                            setTaskVanxStatus(s => ({ ...s, [task.id]: "error" }));
                            setTimeout(() => setTaskVanxStatus(s => ({ ...s, [task.id]: "idle" })), 3000);
                          },
                        });
                      }}
                      disabled={taskVanxStatus[task.id] === "syncing"}
                      className={`text-[6px] tracking-widest px-1.5 py-0.5 rounded border transition-all flex-shrink-0 ${
                        taskVanxStatus[task.id] === "done" ? "border-green-500/50 text-green-400" :
                        taskVanxStatus[task.id] === "error" ? "border-red-500/50 text-red-400" :
                        taskVanxStatus[task.id] === "syncing" ? "border-yellow-500/40 text-yellow-400 animate-pulse" :
                        "border-cyan-500/20 text-cyan-400/40 hover:border-cyan-400/50 hover:text-cyan-400"
                      }`}
                      title="Push to YOUR_CRM Pipeline"
                    >
                      {taskVanxStatus[task.id] === "done" ? "PUSHED" :
                       taskVanxStatus[task.id] === "error" ? "FAILED" :
                       taskVanxStatus[task.id] === "syncing" ? "PUSHING..." :
                       "→ VANX"}
                    </button>
                  </div>
                </div>
              ))}

              {tasksSubView === 'active' && completedTasks.length > 0 && (
                <>
                  <div className="text-[7px] tracking-widest text-blue-400/25 uppercase pt-1">Completed ({completedTasks.length})</div>
                  {completedTasks.slice(0, 5).map(task => (
                    <div key={task.id} className="border border-green-500/8 rounded p-2 opacity-35 flex justify-between items-center">
                      <span className="text-[8px] text-white/50 line-through">{task.title}</span>
                      <button onClick={() => deleteTaskMutation.mutate({ id: task.id })} className="text-red-400/30 hover:text-red-400 text-[8px]">✕</button>
                    </div>
                  ))}
                </>
              )}

              {tasksSubView === 'active' && tasks.length === 0 && <div className="text-center text-blue-400/25 text-[9px] py-8">No tasks. Ask Jarvis to create one.</div>}
            </div>
          )}

          {/* ── MEMORY ── */}
          {activeTab === "memory" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              <div className="flex justify-between items-center">
                <div className="flex items-center gap-1.5">
                  <span className="text-[8px] tracking-widest text-blue-400/40 uppercase">Memory ({memoryData?.length ?? 0})</span>
                  {/* Sub-filter tabs */}
                  <div className="flex gap-1 ml-1">
                    {(["all", "passive-log", "people"] as const).map(f => (
                      <button key={f} onClick={() => setMemoryFilter(f as typeof memoryFilter)}
                        className={`text-[6px] tracking-widest px-1.5 py-0.5 rounded border transition-all ${
                          memoryFilter === f
                            ? "border-cyan-400/50 text-cyan-400"
                            : "border-blue-500/15 text-blue-400/30 hover:border-blue-400/30"
                        }`}>
                        {f === "all" ? "ALL" : f === "passive-log" ? "LOGS" : "PEOPLE"}
                      </button>
                    ))}
                  </div>
                </div>
                <button onClick={() => setShowMemoryForm(!showMemoryForm)}
                  className="text-[8px] text-cyan-400/60 border border-cyan-500/25 px-2 py-1 rounded hover:border-cyan-400/50 transition-all">
                  + ADD
                </button>
              </div>

              {showMemoryForm && (
                <div className="border border-cyan-500/15 rounded p-2.5 space-y-2 bg-black/30">
                  <input value={newMemory.title} onChange={e => setNewMemory(p => ({ ...p, title: e.target.value }))}
                    placeholder="Memory title..." className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none"
                    style={{ fontFamily: "'Orbitron', monospace" }} />
                  <textarea value={newMemory.content} onChange={e => setNewMemory(p => ({ ...p, content: e.target.value }))}
                    placeholder="Content..." rows={3} className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none resize-none"
                    style={{ fontFamily: "'Orbitron', monospace" }} />
                  <input value={newMemory.category} onChange={e => setNewMemory(p => ({ ...p, category: e.target.value }))}
                    placeholder="Category (client, campaign, decision...)" className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none"
                    style={{ fontFamily: "'Orbitron', monospace" }} />
                  <button onClick={() => { if (!newMemory.title.trim() || !newMemory.content.trim()) return; addMemoryMutation.mutate(newMemory); setNewMemory({ title: "", content: "", category: "general" }); setShowMemoryForm(false); }}
                    className="w-full py-1 text-[8px] tracking-wider border border-cyan-500/30 text-cyan-400/70 rounded hover:bg-cyan-500/8 transition-all">
                    SAVE TO MEMORY
                  </button>
                </div>
              )}

              {(memoryFilter === "all" ? memoryData : memoryData?.filter(m => m.category === "passive-log"))?.map(mem => (
                <div key={mem.id} className={`border rounded p-2 bg-black/20 space-y-1 ${
                  mem.category === "passive-log" ? "border-purple-500/10" : "border-blue-500/10"
                }`}>
                  <div className="flex justify-between items-start">
                    <span className="text-[9px] text-cyan-300/80 font-medium leading-tight">{mem.title}</span>
                    <button onClick={() => deleteMemoryMutation.mutate({ id: mem.id })} className="text-red-400/25 hover:text-red-400 text-[8px] ml-2 flex-shrink-0">✕</button>
                  </div>
                  <div className="text-[8px] text-blue-300/50 leading-relaxed">{mem.content.slice(0, 120)}{mem.content.length > 120 ? "..." : ""}</div>
                  <div className="flex gap-2 text-[7px] text-blue-400/25 uppercase">
                    <span className={mem.category === "passive-log" ? "text-purple-400/40" : ""}>{mem.category}</span>
                    {mem.category === "passive-log" && <span className="text-purple-400/30">● BACKGROUND</span>}
                  </div>
                </div>
              ))}

              {memoryFilter === "passive-log" && !memoryData?.filter(m => m.category === "passive-log").length && (
                <div className="text-center text-blue-400/25 text-[9px] py-8 space-y-1">
                  <div>No background logs yet.</div>
                  <div className="text-[7px] text-purple-400/30">Jarvis silently captures speech in passive mode.</div>
                </div>
              )}

              {memoryFilter === "all" && !memoryData?.length && (
                <div className="text-center text-blue-400/25 text-[9px] py-8">
                  No memories. Jarvis auto-saves every 3 exchanges.
                </div>
              )}

              {/* ── PEOPLE VIEW ── */}
              {memoryFilter === "people" && (
                <div className="space-y-2">
                  <div className="text-[7px] tracking-widest text-blue-400/25 uppercase">People Registry ({peopleData?.length ?? 0})</div>
                  {peopleData && peopleData.length > 0 ? peopleData.map(person => (
                    <div key={person.id} className={`border rounded p-2 bg-black/20 space-y-1 ${
                      person.type === "team" ? "border-green-500/20" :
                      person.type === "client" ? "border-yellow-500/20" :
                      person.type === "lead" ? "border-cyan-500/20" :
                      "border-blue-500/10"
                    }`}>
                      <div className="flex justify-between items-start">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] text-white/80 font-medium">{person.name}</span>
                          <span className={`text-[6px] tracking-widest px-1 py-0.5 rounded ${
                            person.type === "team" ? "text-green-400/70 border border-green-500/20" :
                            person.type === "client" ? "text-yellow-400/70 border border-yellow-500/20" :
                            person.type === "lead" ? "text-cyan-400/70 border border-cyan-500/20" :
                            "text-blue-400/40 border border-blue-500/15"
                          }`}>{person.type.toUpperCase()}</span>
                        </div>
                        <button onClick={() => deletePersonMutation.mutate({ id: person.id })} className="text-red-400/25 hover:text-red-400 text-[8px] ml-2">✕</button>
                      </div>
                      {person.role && <div className="text-[8px] text-blue-300/50">{person.role}</div>}
                      {person.company && <div className="text-[7px] text-blue-400/30">{person.company}</div>}
                      {person.notes && <div className="text-[7px] text-blue-300/40 leading-relaxed">{person.notes.slice(0, 100)}{person.notes.length > 100 ? "..." : ""}</div>}
                      {person.lastMentioned && <div className="text-[6px] text-blue-400/20">Last mentioned: {new Date(person.lastMentioned).toLocaleDateString()}</div>}
                      {/* Push to YOUR_CRM button */}
                      <button
                        onClick={() => {
                          setVanxSyncStatus(s => ({ ...s, [person.id]: "syncing" }));
                          pushToYOUR_CRMMutation.mutate({ id: person.id });
                        }}
                        disabled={vanxSyncStatus[person.id] === "syncing"}
                        className={`mt-1 w-full py-1 text-[7px] tracking-wider border rounded transition-all ${
                          vanxSyncStatus[person.id] === "done" ? "border-green-500/40 text-green-400/70 bg-green-500/5" :
                          vanxSyncStatus[person.id] === "error" ? "border-red-500/40 text-red-400/60" :
                          vanxSyncStatus[person.id] === "syncing" ? "border-cyan-500/20 text-cyan-400/40 animate-pulse" :
                          "border-blue-500/15 text-blue-400/40 hover:border-cyan-400/30 hover:text-cyan-300/70"
                        }`}
                      >
                        {vanxSyncStatus[person.id] === "syncing" ? "⟳ SYNCING..." :
                         vanxSyncStatus[person.id] === "done" ? "✓ PUSHED TO VANX" :
                         vanxSyncStatus[person.id] === "error" ? "✗ SYNC FAILED" :
                         "↑ PUSH TO VANX"}
                      </button>
                    </div>
                  )) : (
                    <div className="text-center text-blue-400/25 text-[9px] py-8 space-y-1">
                      <div>No people detected yet.</div>
                      <div className="text-[7px] text-cyan-400/30">Jarvis auto-detects team &amp; clients from your conversations.</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── MEETINGS ── */}
          {activeTab === "meetings" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-[8px] tracking-widest text-blue-400/40 uppercase">Meeting Intelligence ({meetingsData?.length ?? 0})</span>
                {meetingMode && (
                  <span className="text-[7px] text-yellow-400/70 border border-yellow-500/25 px-2 py-0.5 rounded animate-pulse">● RECORDING</span>
                )}
              </div>

              {!meetingsData || meetingsData.length === 0 ? (
                <div className="text-center py-12 space-y-2">
                  <div className="text-[9px] text-blue-400/25">No meetings captured yet.</div>
                  <div className="text-[7px] text-cyan-400/20 leading-relaxed">
                    Enable <span className="text-yellow-400/50">Meeting Mode</span> before a client call.<br />
                    Jarvis will auto-extract attendees, requests &amp; build a project plan.
                  </div>
                </div>
              ) : meetingsData.map((mtg: any) => (
                <div key={mtg.id} className="border border-yellow-500/15 rounded bg-black/20 overflow-hidden">
                  {/* Meeting header */}
                  <button
                    onClick={() => setExpandedMeeting(expandedMeeting === mtg.id ? null : mtg.id)}
                    className="w-full flex justify-between items-start p-2.5 text-left hover:bg-yellow-500/5 transition-all"
                  >
                    <div className="space-y-0.5">
                      <div className="text-[9px] text-yellow-300/80 font-medium">
                        {mtg.title || `Meeting — ${new Date(mtg.createdAt).toLocaleDateString()}`}
                      </div>
                      <div className="text-[7px] text-blue-400/40">
                        {new Date(mtg.createdAt).toLocaleString()}
                      </div>
                      {mtg.attendees && mtg.attendees.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {mtg.attendees.map((a: string, i: number) => (
                            <span key={i} className="text-[6px] px-1 py-0.5 border border-cyan-500/20 text-cyan-400/60 rounded">{a}</span>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="text-[8px] text-blue-400/30 ml-2 flex-shrink-0">{expandedMeeting === mtg.id ? "▲" : "▼"}</span>
                  </button>

                  {/* Expanded detail */}
                  {expandedMeeting === mtg.id && (
                    <div className="border-t border-yellow-500/10 p-2.5 space-y-3">
                      {/* Summary */}
                      {mtg.summary && (
                        <div className="space-y-1">
                          <div className="text-[7px] tracking-widest text-yellow-400/40 uppercase">Summary</div>
                          <div className="text-[8px] text-blue-200/60 leading-relaxed">{mtg.summary}</div>
                        </div>
                      )}

                      {/* Client requests */}
                      {mtg.clientRequests && mtg.clientRequests.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[7px] tracking-widest text-yellow-400/40 uppercase">Client Requests ({mtg.clientRequests.length})</div>
                          {mtg.clientRequests.map((req: string, i: number) => (
                            <div key={i} className="flex items-start gap-1.5 border-l-2 border-yellow-500/25 pl-2">
                              <span className="text-[8px] text-yellow-200/60 leading-relaxed">{req}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Action items */}
                      {mtg.actionItems && mtg.actionItems.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[7px] tracking-widest text-cyan-400/40 uppercase">Action Items ({mtg.actionItems.length})</div>
                          {mtg.actionItems.map((item: string, i: number) => (
                            <div key={i} className="flex items-start gap-1.5">
                              <span className="text-cyan-400/40 text-[8px] flex-shrink-0 mt-0.5">›</span>
                              <span className="text-[8px] text-blue-200/55 leading-relaxed">{item}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Project plan */}
                      {mtg.projectPlan && (
                        <div className="space-y-1">
                          <div className="text-[7px] tracking-widest text-green-400/40 uppercase">Project Plan</div>
                          <div className="text-[8px] text-blue-200/55 leading-relaxed whitespace-pre-wrap border border-green-500/10 rounded p-2 bg-green-500/3">{mtg.projectPlan}</div>
                        </div>
                      )}

                      {/* Transcript snippet */}
                      {mtg.transcript && (
                        <details className="group">
                          <summary className="text-[7px] tracking-widest text-blue-400/25 uppercase cursor-pointer hover:text-blue-400/50">Raw Transcript ▸</summary>
                          <div className="mt-1 text-[7px] text-blue-400/35 leading-relaxed border border-blue-500/10 rounded p-2 max-h-32 overflow-y-auto">{mtg.transcript}</div>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* ── VANX ── */}
          {activeTab === "vanx" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">

              {/* Dashboard Stats */}
              <div className="flex justify-between items-center">
                <span className="text-[8px] tracking-widest text-blue-400/40 uppercase">YOUR_CRM Dashboard</span>
                <button onClick={() => refetchVanxDashboard()}
                  className="text-[7px] text-cyan-400/50 border border-cyan-500/20 px-1.5 py-0.5 rounded hover:border-cyan-400/40 transition-all">
                  ↻ REFRESH
                </button>
              </div>

              {vanxDashboardLoading && (
                <div className="text-center text-blue-400/25 text-[8px] py-3">Loading pipeline data...</div>
              )}

              {vanxDashboard && !vanxDashboardLoading && (
                <div className="space-y-2">
                  {/* Total leads stat */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="border border-cyan-500/15 rounded p-2 bg-black/30 text-center">
                      <div className="text-[16px] font-bold text-cyan-400" style={{ fontFamily: "'Orbitron', monospace" }}>
                        {vanxDashboard.totalLeads ?? 0}
                      </div>
                      <div className="text-[7px] text-blue-400/40 tracking-wider uppercase mt-0.5">Total Leads</div>
                    </div>
                    <div className="border border-purple-500/15 rounded p-2 bg-black/30 text-center">
                      <div className="text-[16px] font-bold text-purple-400" style={{ fontFamily: "'Orbitron', monospace" }}>
                        {vanxDashboard.pipelines?.length ?? 0}
                      </div>
                      <div className="text-[7px] text-blue-400/40 tracking-wider uppercase mt-0.5">Pipelines</div>
                    </div>
                  </div>

                  {/* Pipeline breakdown */}
                  {vanxDashboard.pipelines?.map((pipeline: any) => (
                    <div key={pipeline.id} className="border border-blue-500/10 rounded p-2 bg-black/20">
                      <div className="flex justify-between items-center mb-1.5">
                        <span className="text-[8px] text-cyan-300/70 tracking-wider">{pipeline.name}</span>
                        <div className="flex gap-2">
                          <span className="text-[7px] text-blue-400/50">{pipeline.opportunityCount} leads</span>
                          {pipeline.totalValue > 0 && (
                            <span className="text-[7px] text-green-400/60">R{pipeline.totalValue.toLocaleString()}</span>
                          )}
                        </div>
                      </div>
                      {/* Stage breakdown bars */}
                      {Object.entries(pipeline.stageBreakdown ?? {}).slice(0, 5).map(([stage, count]: [string, any]) => (
                        <div key={stage} className="flex items-center gap-1.5 mb-0.5">
                          <div className="text-[6px] text-blue-400/40 w-20 truncate">{stage}</div>
                          <div className="flex-1 bg-blue-900/20 rounded-full h-1">
                            <div
                              className="bg-cyan-500/50 h-1 rounded-full transition-all"
                              style={{ width: `${Math.min(100, (count / Math.max(1, pipeline.opportunityCount)) * 100)}%` }}
                            />
                          </div>
                          <div className="text-[6px] text-cyan-400/50 w-4 text-right">{count}</div>
                        </div>
                      ))}
                    </div>
                  ))}

                  {/* Recent leads from dashboard */}
                  {vanxDashboard.recentLeads?.length > 0 && (
                    <div className="border border-blue-500/10 rounded p-2 bg-black/20">
                      <div className="text-[7px] text-blue-400/40 tracking-wider uppercase mb-1.5">Recent Leads</div>
                      {vanxDashboard.recentLeads.slice(0, 5).map((lead: any) => (
                        <div key={lead.id} className="flex justify-between items-center py-0.5 border-b border-blue-500/5 last:border-0">
                          <span className="text-[8px] text-cyan-300/70">{lead.firstName} {lead.lastName}</span>
                          <span className="text-[6px] text-blue-400/40">{lead.source ?? 'direct'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {vanxDashboard?.error && (
                <div className="text-amber-400/50 text-[7px] border border-amber-500/10 rounded p-1.5">
                  ⚠ {vanxDashboard.error}
                </div>
              )}

              <div className="border-t border-blue-500/10 pt-2">
              <div className="flex justify-between items-center">
                <span className="text-[8px] tracking-widest text-blue-400/40 uppercase">YOUR_CRM CRM</span>
                <button onClick={() => setShowContactForm(!showContactForm)}
                  className="text-[8px] text-cyan-400/60 border border-cyan-500/25 px-2 py-1 rounded hover:border-cyan-400/50 transition-all">
                  + LEAD
                </button>
              </div>

              <input value={ghlSearch} onChange={e => setGhlSearch(e.target.value)}
                placeholder="Search contacts..." className="w-full bg-black/50 border border-cyan-500/15 rounded px-2 py-1.5 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none focus:border-cyan-400/40"
                style={{ fontFamily: "'Orbitron', monospace" }} />

               {showTaskForm && tasksSubView === 'active' && (
                <div className="border border-cyan-500/15 rounded p-2.5 space-y-2 bg-black/30">
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["firstName", "lastName", "email", "phone"] as const).map(f => (
                      <input key={f} value={newContact[f]} onChange={e => setNewContact(p => ({ ...p, [f]: e.target.value }))}
                        placeholder={f.replace(/([A-Z])/g, " $1").toLowerCase()}
                        className="bg-black/50 border border-cyan-500/15 rounded px-2 py-1 text-[9px] text-cyan-100 placeholder-blue-400/25 focus:outline-none"
                        style={{ fontFamily: "'Orbitron', monospace" }} />
                    ))}
                  </div>
                  <button onClick={() => { createContactMutation.mutate({ ...newContact, source: "jarvis", tags: ["jarvis-created"] }); setNewContact({ firstName: "", lastName: "", email: "", phone: "" }); setShowContactForm(false); }}
                    className="w-full py-1 text-[8px] tracking-wider border border-cyan-500/30 text-cyan-400/70 rounded hover:bg-cyan-500/8 transition-all">
                    CREATE CONTACT
                  </button>
                </div>
              )}

              {ghlData?.contacts?.map((c: any) => (
                <div key={c.id} className="border border-blue-500/10 rounded p-2 bg-black/20 space-y-1">
                  <div className="text-[9px] text-cyan-300/80">{c.firstName} {c.lastName}</div>
                  <div className="text-[7px] text-blue-400/40 space-y-0.5">
                    {c.email && <div>{c.email}</div>}
                    {c.phone && <div>{c.phone}</div>}
                    {c.tags?.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-0.5">
                        {c.tags.slice(0, 3).map((tag: string) => (
                          <span key={tag} className="border border-cyan-500/15 text-cyan-400/50 px-1 rounded text-[6px]">{tag}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {ghlData?.error && (
                <div className="text-red-400/50 text-[8px] text-center py-4 border border-red-500/10 rounded p-2">
                  GHL: {ghlData.error}
                </div>
              )}

              {!ghlData?.contacts?.length && !ghlData?.error && (
                <div className="text-center text-blue-400/25 text-[9px] py-6">Loading YOUR_CRM contacts...</div>
              )}
              </div>
            </div>
          )}

          {/* ── CALENDAR ── */}
          {activeTab === "calendar" && (
            <CalendarTab />
          )}

          {/* ── SKILLS ── */}
          {activeTab === "skills" && (
            <SkillsTab />
          )}

          {/* ── AGENTS TAB ── */}
          {activeTab === "agents" && (
            <AgentsTab />
          )}
        </div>
      </div>
      {/* ── MEETING SUMMARY EMAIL MODAL ── */}
      {emailModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-2xl mx-4 bg-[#030d18] border border-cyan-500/30 rounded-lg shadow-[0_0_60px_rgba(0,200,255,0.15)] overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-cyan-500/20 bg-cyan-500/5">
              <div className="flex items-center gap-2">
                <span className="text-cyan-400 text-[10px] tracking-[0.3em] font-bold">✉ MEETING FOLLOW-UP SUMMARY</span>
                {emailModal.generating && (
                  <span className="text-[8px] text-yellow-300/70 animate-pulse tracking-wider">GENERATING...</span>
                )}
                {emailModal.sent && (
                  <span className="text-[8px] text-green-400/80 tracking-wider">✓ SAVED TO VANX</span>
                )}
              </div>
              <button
                onClick={() => setEmailModal(prev => ({ ...prev, open: false }))}
                className="text-blue-400/40 hover:text-cyan-300 text-lg leading-none transition-colors"
              >×</button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4">
              {emailModal.generating ? (
                <div className="flex flex-col items-center justify-center py-12 gap-3">
                  <div className="w-8 h-8 border-2 border-cyan-400/30 border-t-cyan-400 rounded-full animate-spin" />
                  <div className="text-[9px] text-cyan-400/60 tracking-widest animate-pulse">ANALYSING MEETING TRANSCRIPT...</div>
                  <div className="text-[8px] text-blue-400/30 tracking-wider">Generating client-ready follow-up email</div>
                </div>
              ) : emailModal.error ? (
                <div className="text-red-400/70 text-[9px] text-center py-8 border border-red-500/20 rounded p-4">
                  {emailModal.error}
                  <div className="mt-2 text-[8px] text-blue-400/40">No meeting data captured yet. Start a meeting, speak, then toggle off.</div>
                </div>
              ) : (
                <>
                  {emailModal.clientName && (
                    <div className="text-[8px] text-blue-400/50 tracking-wider">
                      TO: <span className="text-cyan-300/70">{emailModal.clientName}</span>
                    </div>
                  )}

                  {/* Subject */}
                  <div className="space-y-1">
                    <label className="text-[7px] text-blue-400/40 tracking-widest uppercase">Subject</label>
                    <input
                      value={emailModal.subject}
                      onChange={e => setEmailModal(prev => ({ ...prev, subject: e.target.value }))}
                      className="w-full bg-black/40 border border-cyan-500/20 rounded px-3 py-2 text-[10px] text-cyan-300/90 focus:outline-none focus:border-cyan-400/50 tracking-wide"
                      placeholder="Email subject..."
                    />
                  </div>

                  {/* Body */}
                  <div className="space-y-1">
                    <label className="text-[7px] text-blue-400/40 tracking-widest uppercase">Email Body</label>
                    <textarea
                      value={emailModal.body}
                      onChange={e => setEmailModal(prev => ({ ...prev, body: e.target.value }))}
                      rows={12}
                      className="w-full bg-black/40 border border-cyan-500/20 rounded px-3 py-2 text-[9px] text-blue-300/80 focus:outline-none focus:border-cyan-400/50 leading-relaxed resize-none font-mono"
                      placeholder="Email body..."
                    />
                  </div>
                </>
              )}

              {/* Actions */}
              {!emailModal.generating && !emailModal.error && (
                <div className="flex items-center gap-2 pt-1">
                  {/* Send via GHL */}
                  <button
                    disabled={emailModal.sending || emailModal.sent}
                    onClick={async () => {
                      setEmailModal(prev => ({ ...prev, sending: true, error: null }));
                      try {
                        const result = await sendEmailMutation.mutateAsync({
                          meetingId: emailModal.meetingId!,
                          subject: emailModal.subject,
                          body: emailModal.body,
                          contactName: emailModal.clientName || undefined,
                        });
                        setEmailModal(prev => ({ ...prev, sending: false, sent: true, error: result.success ? null : result.message }));
                        if (result.success) setTimeout(() => setEmailModal(prev => ({ ...prev, open: false })), 2500);
                      } catch (err: any) {
                        setEmailModal(prev => ({ ...prev, sending: false, error: err?.message ?? "Send failed" }));
                      }
                    }}
                    className="flex-1 py-2 text-[8px] tracking-wider border border-cyan-500/40 text-cyan-300/80 rounded hover:border-cyan-400/70 hover:text-cyan-200 transition-all disabled:opacity-40 bg-cyan-500/5"
                  >
                    {emailModal.sending ? "SAVING..." : emailModal.sent ? "✓ SAVED TO VANX" : "→ SAVE NOTE TO VANX"}
                  </button>

                  {/* Copy to clipboard */}
                  <button
                    onClick={() => {
                      const text = `Subject: ${emailModal.subject}\n\n${emailModal.body}`;
                      navigator.clipboard.writeText(text).then(() => {
                        setEmailModal(prev => ({ ...prev, error: null }));
                        // Brief visual feedback
                        const btn = document.getElementById('email-copy-btn');
                        if (btn) { btn.textContent = '✓ COPIED'; setTimeout(() => { if (btn) btn.textContent = '⧉ COPY'; }, 1500); }
                      });
                    }}
                    id="email-copy-btn"
                    className="px-4 py-2 text-[8px] tracking-wider border border-blue-500/25 text-blue-400/60 rounded hover:border-blue-400/50 hover:text-blue-300 transition-all"
                  >
                    ⧉ COPY
                  </button>

                  {/* Dismiss */}
                  <button
                    onClick={() => setEmailModal(prev => ({ ...prev, open: false }))}
                    className="px-4 py-2 text-[8px] tracking-wider border border-red-500/20 text-red-400/50 rounded hover:border-red-400/40 hover:text-red-300/70 transition-all"
                  >
                    DISMISS
                  </button>
                </div>
              )}

              {emailModal.error && !emailModal.generating && (
                <div className="text-[8px] text-yellow-300/60 border border-yellow-500/20 rounded p-2 text-center">
                  {emailModal.error}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
