import { useState, useRef, useCallback, useEffect } from "react";
import { trpc } from "@/lib/trpc";

/**
 * useJarvisVoice v3.0 — Web Speech API-First Architecture
 *
 * ── KEY INSIGHT FROM RESEARCH ────────────────────────────────────────────────
 * Previous architecture used MediaRecorder + custom VAD to detect end-of-speech.
 * This is fundamentally unreliable in browsers. The correct approach (used by all
 * production Jarvis systems) is:
 *
 *   Web Speech API handles EVERYTHING for active commands:
 *   - Wake word detection (interim results)
 *   - Command capture (final results)
 *   - End-of-speech detection (browser's built-in VAD via isFinal)
 *
 *   MediaRecorder is ONLY used for passive background logging (Whisper).
 *
 * ── THREE STATES ──────────────────────────────────────────────────────────────
 *
 * OFFLINE: All recognition stopped. Power button resumes.
 *
 * PASSIVE: Recognition runs continuously. All speech logged to memory.
 *   Wake word "Hey Jarvis" → AWAKE.
 *   Meeting triggers → auto-enable meeting mode.
 *
 * AWAKE: Jarvis responds to every final transcript.
 *   After response: 5s follow-up window (no wake word needed).
 *   "Go to sleep" → OFFLINE.
 *   Power button → OFFLINE.
 *
 * ── END-OF-SPEECH DETECTION ───────────────────────────────────────────────────
 * We rely entirely on Web Speech API's isFinal flag. The browser's built-in VAD
 * is far more reliable than any JavaScript-level audio analysis.
 * We do NOT use MediaRecorder or analyser nodes for command detection.
 *
 * ── ECHO DETECTION ────────────────────────────────────────────────────────────
 * After Jarvis speaks, we store the last spoken text. If the recognition returns
 * a transcript that matches (Levenshtein-like), we discard it as echo.
 */

export type VoiceMode = "offline" | "passive" | "awake";
export type VoiceStatus = "offline" | "passive" | "listening" | "processing" | "speaking";

export interface UseJarvisVoiceOptions {
  /** Called with the final transcript when in AWAKE mode */
  onTranscript: (text: string, fromVoice: true) => void;
  /** Called with passive background speech for context extraction */
  onPassiveSpeech?: (text: string) => void;
  onStatusChange?: (status: VoiceStatus) => void;
  /** Called when a meeting trigger phrase is detected in passive mode */
  onMeetingDetected?: (transcript: string) => void;
  /** Called when a daily brief voice command is detected */
  onDailyBrief?: () => void;
  /** Called when user says a morning brief should auto-trigger (first wake of day) */
  onMorningBrief?: () => void;
  /** Called when Jarvis goes offline ("go to sleep", "standby") — triggers session summary */
  onGoOffline?: () => void;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const WAKE_WORDS = [
  "hey jarvis", "hi jarvis", "hello jarvis", "ok jarvis", "okay jarvis",
  "yo jarvis", "jarvis", "hey travis", "hi travis", "hey davis",
  "hey harris", "hi harris", "hey paris", "hey marcus", "hey service",
  "hey jervis", "hi jervis", "hello jervis",
];

const SLEEP_COMMANDS = [
  "go offline", "standby", "go to sleep", "sleep mode", "go to standby",
  "stop listening", "pause jarvis", "jarvis sleep", "shutdown",
];

const DAILY_BRIEF_COMMANDS = [
  "summarise my day", "summarize my day", "daily brief", "daily briefing",
  "daily report", "what happened today", "give me my briefing",
  "give me a briefing", "morning briefing", "what's my day look like",
  "what does my day look like", "brief me", "run my briefing",
  "run the briefing", "intelligence report", "status report",
];

const INTERRUPT_COMMANDS = [
  "stop", "shut up", "quiet", "cancel", "enough", "pause",
  "hold on", "wait", "silence", "mute", "that's enough", "thats enough",
  "stop talking", "be quiet", "cut it", "cut it out",
];

const MEETING_TRIGGERS = [
  "i'm in a meeting", "i am in a meeting", "meeting with", "on a call with",
  "i'm on a call", "i am on a call", "call with", "client call",
  "client meeting", "team meeting", "we're meeting", "we are meeting",
  "starting a meeting", "starting the meeting", "let's start the meeting",
  "let's begin", "good morning everyone", "good afternoon everyone",
];

// Follow-up window after Jarvis responds (ms) — no wake word needed
const FOLLOWUP_WINDOW_MS = 5000;

// ── Helpers ───────────────────────────────────────────────────────────────────

function hasWakeWord(text: string): boolean {
  const t = text.toLowerCase().trim();
  for (const w of WAKE_WORDS) {
    if (w === "jarvis") {
      if (t === "jarvis" || t.startsWith("jarvis ") || t.endsWith(" jarvis") || t.includes(" jarvis ")) return true;
    } else {
      if (t.includes(w)) return true;
    }
  }
  return false;
}

function stripWakeWord(text: string): string {
  let t = text.toLowerCase().trim();
  for (const w of WAKE_WORDS) {
    t = t.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "").trim();
  }
  return t.replace(/^[,.\s]+/, "").trim();
}

function isEcho(transcript: string, lastSpoken: string): boolean {
  if (!lastSpoken) return false;
  const a = transcript.toLowerCase().trim();
  const b = lastSpoken.toLowerCase().trim().slice(0, 80);
  if (a.length < 5) return false;
  // Simple containment check — if the transcript is a substring of what Jarvis said
  if (b.includes(a) || a.includes(b.slice(0, 30))) return true;
  return false;
}

export function cleanForSpeech(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/#{1,6}\s/g, "")
    .replace(/`{1,3}[^`]*`{1,3}/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*[-*+]\s/gm, "")
    .replace(/^\s*\d+\.\s/gm, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .trim()
    .slice(0, 600);
}

function getBestVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  const voices = synth.getVoices();
  if (!voices.length) return null;
  const priorities = [
    (v: SpeechSynthesisVoice) => v.name === "Google UK English Male",
    (v: SpeechSynthesisVoice) => v.name.toLowerCase().includes("daniel") && v.lang.startsWith("en"),
    (v: SpeechSynthesisVoice) => v.name.toLowerCase().includes("oliver") && v.lang.startsWith("en"),
    (v: SpeechSynthesisVoice) => v.lang === "en-GB" && v.name.toLowerCase().includes("male"),
    (v: SpeechSynthesisVoice) => v.lang === "en-GB",
    (v: SpeechSynthesisVoice) => v.name.toLowerCase().includes("google") && v.lang.startsWith("en"),
    (v: SpeechSynthesisVoice) => v.lang.startsWith("en"),
  ];
  for (const test of priorities) {
    const found = voices.find(test);
    if (found) return found;
  }
  return voices[0] ?? null;
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useJarvisVoice({
  onTranscript,
  onPassiveSpeech,
  onStatusChange,
  onMeetingDetected,
  onDailyBrief,
  onMorningBrief,
  onGoOffline,
}: UseJarvisVoiceOptions) {
  const [mode, setModeState] = useState<VoiceMode>("passive");
  const [status, setStatusState] = useState<VoiceStatus>("passive");
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [micError, setMicError] = useState<string | null>(null);
  const [micPermission, setMicPermission] = useState<"unknown" | "granted" | "denied" | "prompt">("unknown");
  const [wakeWordDetected, setWakeWordDetected] = useState(false);
  const [recognitionRunning, setRecognitionRunning] = useState(false);

  // Refs — never stale in callbacks
  const modeRef = useRef<VoiceMode>("passive");
  const statusRef = useRef<VoiceStatus>("passive");
  const speakingRef = useRef(false);
  const processingRef = useRef(false);
  const inFollowUpRef = useRef(false);
  const followUpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // ECHO FIX: muted while Jarvis speaks + post-speech cooldown
  const mutedForSpeechRef = useRef(false);
  const speechCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);
  const recognitionRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // INTERRUPT: separate lightweight recognition instance running only during TTS
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const interruptRecRef = useRef<any>(null);

  const synthRef = useRef<SpeechSynthesis | null>(null);
  const speakTokenRef = useRef(0);
  const lastSpokenTextRef = useRef<string>("");
  // ELEVENLABS: current HTMLAudioElement for ElevenLabs TTS (so interrupt can kill it)
  const elevenLabsAudioRef = useRef<HTMLAudioElement | null>(null);

  // Passive logging
  const passiveBufferRef = useRef<string[]>([]);
  const passiveFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // WATCHDOG: detects stuck LISTENING/RECORDING state and force-resets mic
  const watchdogTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSpeechActivityRef = useRef<number>(Date.now());

  // Audio analyser for face animation only (not VAD)
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const analyserFrameRef = useRef<number>(0);

  // Callback refs — always fresh
  const onTranscriptRef = useRef(onTranscript);
  const onPassiveSpeechRef = useRef(onPassiveSpeech);
  const onStatusChangeRef = useRef(onStatusChange);
  const onMeetingDetectedRef = useRef(onMeetingDetected);
  const onDailyBriefRef = useRef(onDailyBrief);
  const onMorningBriefRef = useRef(onMorningBrief);
  const onGoOfflineRef = useRef(onGoOffline);

  // Keep callback refs fresh every render
  onTranscriptRef.current = onTranscript;
  onPassiveSpeechRef.current = onPassiveSpeech;
  onStatusChangeRef.current = onStatusChange;
  onMeetingDetectedRef.current = onMeetingDetected;
  onDailyBriefRef.current = onDailyBrief;
  onMorningBriefRef.current = onMorningBrief;
  onGoOfflineRef.current = onGoOffline;

  // ── Status / mode setters ──────────────────────────────────────────────────

  const setStatus = useCallback((s: VoiceStatus) => {
    statusRef.current = s;
    setStatusState(s);
    onStatusChangeRef.current?.(s);
    // Reset watchdog activity timestamp on any status change
    lastSpeechActivityRef.current = Date.now();
  }, []);

  const setMode = useCallback((m: VoiceMode) => {
    modeRef.current = m;
    setModeState(m);
  }, []);

  // ── Wake word flash + chime ────────────────────────────────────────────────

  const playWakeChime = useCallback(() => {
    try {
      const ctx = new AudioContext();
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.18, ctx.currentTime);
      master.connect(ctx.destination);
      const tones = [
        { freq: 880, start: 0, dur: 0.12 },
        { freq: 1320, start: 0.14, dur: 0.18 },
      ];
      tones.forEach(({ freq, start, dur }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
        gain.gain.setValueAtTime(0, ctx.currentTime + start);
        gain.gain.linearRampToValueAtTime(1, ctx.currentTime + start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
        osc.connect(gain);
        gain.connect(master);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + dur + 0.01);
      });
      setTimeout(() => ctx.close(), 600);
    } catch { /* ignore */ }
  }, []);

  const triggerWakeFlash = useCallback(() => {
    playWakeChime();
    setWakeWordDetected(true);
    if (wakeFlashTimerRef.current) clearTimeout(wakeFlashTimerRef.current);
    wakeFlashTimerRef.current = setTimeout(() => setWakeWordDetected(false), 2200);
  }, [playWakeChime]);

  // ── Audio analyser (for face animation only) ───────────────────────────────

  const startAnalyser = useCallback((stream: MediaStream) => {
    try {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      const tick = () => {
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        const level = data.reduce((a, b) => a + b, 0) / data.length / 128;
        setAudioLevel(level);
        analyserFrameRef.current = requestAnimationFrame(tick);
      };
      analyserFrameRef.current = requestAnimationFrame(tick);
    } catch { /* ignore */ }
  }, []);

  const stopAnalyser = useCallback(() => {
    cancelAnimationFrame(analyserFrameRef.current);
    try { audioCtxRef.current?.close(); } catch { /* ignore */ }
    audioCtxRef.current = null;
    analyserRef.current = null;
  }, []);

  // ── Passive buffer flush ───────────────────────────────────────────────────

  const flushPassiveBuffer = useCallback(() => {
    if (passiveBufferRef.current.length === 0) return;
    const text = passiveBufferRef.current.join(" ");
    passiveBufferRef.current = [];
    if (passiveFlushTimerRef.current) clearTimeout(passiveFlushTimerRef.current);
    onPassiveSpeechRef.current?.(text);
  }, []);

  // ELEVENLABS: tts mutation — called from speak() to get audio from server
  const ttsMutation = trpc.jarvis.tts.useMutation();

  // ── Kill audio / speech synthesis ─────────────────────────────────────────────────────────────────────────────────────────────────

  const killAudio = useCallback(() => {
    speakTokenRef.current++;
    speakingRef.current = false;
    // Kill browser TTS
    if (synthRef.current) {
      try { synthRef.current.cancel(); } catch { /* ignore */ }
    }
    // Kill ElevenLabs HTMLAudioElement
    if (elevenLabsAudioRef.current) {
      try {
        elevenLabsAudioRef.current.pause();
        elevenLabsAudioRef.current.src = "";
      } catch { /* ignore */ }
      elevenLabsAudioRef.current = null;
    }
  }, []);

  // ── Interrupt listener (runs ONLY during TTS playback) ───────────────────────────────
  // A lightweight, separate SpeechRecognition instance that ONLY listens for
  // interrupt commands while Jarvis is speaking. It does NOT pick up TTS audio
  // because it only fires onresult when a human voice triggers it.

  // Ref to the interrupt callback so it can call speak() after stopping
  const speakRef = useRef<((text: string) => Promise<void>) | null>(null);

  const stopInterruptListener = useCallback(() => {
    if (interruptRecRef.current) {
      try { interruptRecRef.current.abort(); } catch { /* ignore */ }
      interruptRecRef.current = null;
    }
  }, []);

  const startInterruptListener = useCallback(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) return;
    if (interruptRecRef.current) return; // already running

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rec = new SpeechRecognition() as any;
      rec.continuous = false; // single shot — restarts if still speaking
      rec.interimResults = false;
      rec.lang = "en-US";
      rec.maxAlternatives = 1;
      interruptRecRef.current = rec;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rec.onresult = (event: any) => {
        const transcript = (event.results[0]?.[0]?.transcript ?? "").toLowerCase().trim();
        const isInterrupt = INTERRUPT_COMMANDS.some(cmd => transcript.includes(cmd));
        if (isInterrupt && speakingRef.current) {
          // Kill TTS immediately
          killAudio();
          stopInterruptListener();
          // Clear muted state right away (no cooldown needed — user interrupted)
          if (speechCooldownTimerRef.current) clearTimeout(speechCooldownTimerRef.current);
          mutedForSpeechRef.current = false;
          lastSpokenTextRef.current = "";
          // Enter listening mode immediately
          if (modeRef.current === "awake") {
            inFollowUpRef.current = true;
            setStatus("listening");
            if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
            followUpTimerRef.current = setTimeout(() => {
              inFollowUpRef.current = false;
              if (modeRef.current === "awake") setStatus("listening");
            }, FOLLOWUP_WINDOW_MS);
          }
          // Restart main recognition immediately
          if (!recognitionRef.current && modeRef.current !== "offline") {
            startRecognitionRef.current?.();
          }
          // Brief acknowledgement
          setTimeout(() => {
            if (!speakingRef.current) {
              speakRef.current?.("Standing by, Sir.");
            }
          }, 200);
        }
      };

      rec.onend = () => {
        interruptRecRef.current = null;
        // If still speaking, restart interrupt listener
        if (speakingRef.current) {
          setTimeout(() => startInterruptListener(), 100);
        }
      };

      rec.onerror = () => {
        interruptRecRef.current = null;
        // Restart on error if still speaking
        if (speakingRef.current) {
          setTimeout(() => startInterruptListener(), 300);
        }
      };

      rec.start();
    } catch { /* ignore — interrupt listener is best-effort */ }
  }, [killAudio, stopInterruptListener, setStatus]);

  // ── Speak ──────────────────────────────────────────────────────────────────

  // ECHO FIX: stop recognition + set muted flag when Jarvis speaks
  const muteForSpeech = useCallback(() => {
    mutedForSpeechRef.current = true;
    // Clear any pending cooldown timer
    if (speechCooldownTimerRef.current) clearTimeout(speechCooldownTimerRef.current);
    // Abort recognition immediately so mic doesn't pick up TTS audio
    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch { /* ignore */ }
      recognitionRef.current = null;
      setRecognitionRunning(false);
    }
    if (recognitionRestartTimerRef.current) {
      clearTimeout(recognitionRestartTimerRef.current);
      recognitionRestartTimerRef.current = null;
    }
  }, []);

  // ECHO FIX: restart recognition after cooldown when speech ends
  // Uses a ref to avoid circular dependency with startRecognition
  const startRecognitionRef = useRef<(() => void) | null>(null);
  const unmuteAfterSpeech = useCallback(() => {
    speakingRef.current = false;
    // Hard 1500ms cooldown before re-enabling recognition
    // This ensures any TTS audio that leaked into the mic is fully cleared
    if (speechCooldownTimerRef.current) clearTimeout(speechCooldownTimerRef.current);
    speechCooldownTimerRef.current = setTimeout(() => {
      mutedForSpeechRef.current = false;
      lastSpokenTextRef.current = ""; // clear echo buffer after cooldown
      if (modeRef.current !== "offline" && !recognitionRef.current) {
        startRecognitionRef.current?.();
      }
    }, 1500);
  }, []);

  const speak = useCallback((text: string): Promise<void> => {
    return new Promise((resolve) => {
      if (!text?.trim()) { resolve(); return; }
      const cleaned = cleanForSpeech(text);
      if (!cleaned) { resolve(); return; }

      const token = ++speakTokenRef.current;
      speakingRef.current = true;
      // Store FULL cleaned text for echo detection (not just 100 chars)
      lastSpokenTextRef.current = cleaned;
      setStatus("speaking");

      // ECHO FIX: stop recognition immediately before speaking
      muteForSpeech();
      // INTERRUPT: start lightweight interrupt listener so user can say "stop"
      stopInterruptListener(); // ensure no stale instance
      startInterruptListener();

      // ── Shared finish handler (called by both ElevenLabs and browser TTS) ──
      const onSpeakEnd = () => {
        if (token !== speakTokenRef.current) { resolve(); return; }
        stopInterruptListener();
        if (modeRef.current === "awake") {
          inFollowUpRef.current = true;
          setStatus("listening");
          if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
          followUpTimerRef.current = setTimeout(() => {
            inFollowUpRef.current = false;
            if (modeRef.current === "awake") setStatus("listening");
          }, FOLLOWUP_WINDOW_MS);
        } else {
          setStatus(modeRef.current === "offline" ? "offline" : "passive");
        }
        unmuteAfterSpeech();
        resolve();
      };

      const onSpeakError = () => {
        stopInterruptListener();
        unmuteAfterSpeech();
        resolve();
      };

      // ── Safety timeout: if audio never fires onended (autoplay blocked, network fail),
      // force unmuteAfterSpeech after max 15 seconds so mic never stays locked forever
      const safetyTimeoutMs = Math.max(8000, cleaned.length * 80); // ~80ms per char, min 8s
      const safetyTimer = setTimeout(() => {
        if (token !== speakTokenRef.current) return;
        // Force cleanup — audio is stuck
        if (elevenLabsAudioRef.current) {
          try { elevenLabsAudioRef.current.pause(); } catch { /* ignore */ }
          elevenLabsAudioRef.current = null;
        }
        stopInterruptListener();
        unmuteAfterSpeech();
        resolve();
      }, safetyTimeoutMs);

      // Wrap the original onSpeakEnd to also clear the safety timer
      const onSpeakEndSafe = () => {
        clearTimeout(safetyTimer);
        onSpeakEnd();
      };

      // ── Browser TTS fallback ──
      const doSpeakBrowser = () => {
        if (token !== speakTokenRef.current) { resolve(); return; }
        const synth = synthRef.current || window.speechSynthesis;
        synthRef.current = synth;
        synth.cancel();
        const utter = new SpeechSynthesisUtterance(cleaned);
        utter.rate = 1.15;
        utter.pitch = 0.9;
        utter.volume = 1.0;
        const voice = getBestVoice(synth);
        if (voice) utter.voice = voice;
        utter.onend = onSpeakEndSafe;
        utter.onerror = () => { clearTimeout(safetyTimer); onSpeakError(); };
        synth.speak(utter);
        setTimeout(() => { if (synth.paused) synth.resume(); }, 100);
      };

      // ── ElevenLabs TTS (primary) ──
      // Truncate to 500 chars for ElevenLabs (server limit); browser TTS handles longer
      const el11Text = cleaned.slice(0, 500);
      ttsMutation.mutateAsync({ text: el11Text })
        .then(result => {
          if (token !== speakTokenRef.current) { resolve(); return; }
          if (!result.audioBase64) {
            // No audio returned (key not set or error) — fall back to browser TTS
            doSpeakBrowser();
            return;
          }
          // Decode base64 audio and play via HTMLAudioElement
          const binary = atob(result.audioBase64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          const blob = new Blob([bytes], { type: "audio/mpeg" });
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          elevenLabsAudioRef.current = audio;
          audio.onended = () => {
            clearTimeout(safetyTimer);
            URL.revokeObjectURL(url);
            elevenLabsAudioRef.current = null;
            onSpeakEndSafe();
          };
          audio.onerror = () => {
            clearTimeout(safetyTimer);
            URL.revokeObjectURL(url);
            elevenLabsAudioRef.current = null;
            // Fallback to browser TTS on audio error
            doSpeakBrowser();
          };
          audio.play().catch(() => {
            clearTimeout(safetyTimer);
            URL.revokeObjectURL(url);
            elevenLabsAudioRef.current = null;
            doSpeakBrowser();
          });
        })
        .catch(() => {
          // Network error or server error — fall back to browser TTS
          clearTimeout(safetyTimer);
          if (token !== speakTokenRef.current) { resolve(); return; }
          doSpeakBrowser();
        });
    });
  }, [setStatus, muteForSpeech, unmuteAfterSpeech, stopInterruptListener, startInterruptListener, ttsMutation]);

  // Keep speakRef in sync so interrupt listener can call speak() for acknowledgement
  speakRef.current = speak;

  // ── Stop recognition ──────────────────────────────────────────────────────

  const stopRecognition = useCallback(() => {
    if (recognitionRestartTimerRef.current) {
      clearTimeout(recognitionRestartTimerRef.current);
      recognitionRestartTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch { /* ignore */ }
      recognitionRef.current = null;
    }
    setRecognitionRunning(false);
  }, []);

  // ── Start recognition ─────────────────────────────────────────────────────
  // This is the core of the new architecture. Web Speech API handles ALL command
  // detection. isFinal = true means the browser detected end-of-speech.

  const startRecognition = useCallback(() => {
    if (modeRef.current === "offline") return;
    if (recognitionRef.current) return; // already running

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMicError("Speech recognition not supported in this browser. Please use Chrome.");
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rec = new SpeechRecognition() as any;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      rec.maxAlternatives = 3; // More alternatives = better wake word matching
      recognitionRef.current = rec;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rec.onresult = (event: any) => {
        if (modeRef.current === "offline") return;
        // ECHO FIX: discard ALL results while muted (Jarvis is speaking or in cooldown)
        if (mutedForSpeechRef.current) return;

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const isFinal = result.isFinal;

          // Collect all alternatives for better wake word detection
          const transcripts: string[] = [];
          for (let j = 0; j < result.length; j++) {
            transcripts.push((result[j].transcript as string).toLowerCase().trim());
          }
          const primary = transcripts[0] ?? "";

          // Show interim in UI
          if (!isFinal) {
            setInterimTranscript(primary);

            // Check wake word in INTERIM results too — faster response
            if (modeRef.current === "passive") {
              const anyHasWake = transcripts.some(t => hasWakeWord(t));
              if (anyHasWake && !processingRef.current && !speakingRef.current) {
                // Wake word detected in interim — switch to awake immediately
                triggerWakeFlash();
                setMode("awake");
                setStatus("listening");
                setInterimTranscript("");
                // Don't process yet — wait for isFinal to get the full command
              }
            }
            continue;
          }

          // ── FINAL RESULT ─────────────────────────────────────────────────────────────────
          setInterimTranscript("");

          // Skip empty
          if (!primary || primary.length < 2) continue;

          // Echo detection — ignore if this matches what Jarvis just said
          if (isEcho(primary, lastSpokenTextRef.current)) {
            continue;
          }

          // ── AWAKE MODE ────────────────────────────────────────────────────
          if (modeRef.current === "awake") {
            if (speakingRef.current) {
              // User interrupted — stop speaking
              killAudio();
              continue;
            }

            // Check for sleep command
            const isSleep = SLEEP_COMMANDS.some(cmd => primary.includes(cmd));
            if (isSleep) {
              inFollowUpRef.current = false;
              if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
              killAudio();
              setMode("offline");
              setStatus("offline");
              setInterimTranscript("");
              // MEMORY: trigger session summary save
              onGoOfflineRef.current?.();
              flushPassiveBuffer();
              continue;
            }

            // Skip if processing previous command
            if (processingRef.current) continue;

            // Check for daily brief command
            const isDailyBrief = DAILY_BRIEF_COMMANDS.some(cmd => primary.includes(cmd));
            if (isDailyBrief) {
              processingRef.current = true;
              setStatus("processing");
              inFollowUpRef.current = false;
              if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
              onDailyBriefRef.current?.();
              setTimeout(() => { processingRef.current = false; }, 3000);
              continue;
            }

            // Normal command — send to chat
            processingRef.current = true;
            setStatus("processing");
            inFollowUpRef.current = false;
            if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
            onTranscriptRef.current(primary, true);
            // processingRef is reset by Home.tsx after response + speak completes
            continue;
          }

          // ── PASSIVE MODE ──────────────────────────────────────────────────
          if (modeRef.current === "passive") {
            const anyHasWake = transcripts.some(t => hasWakeWord(t));

            if (anyHasWake && !processingRef.current && !speakingRef.current) {
              triggerWakeFlash();
              setMode("awake");
              setStatus("listening");

              // MORNING BRIEF: check if this is the first wake of the day
              const todayKey = new Date().toDateString();
              const lastBriefDate = localStorage.getItem("jarvis_last_brief_date");
              if (lastBriefDate !== todayKey && onMorningBriefRef.current) {
                localStorage.setItem("jarvis_last_brief_date", todayKey);
                processingRef.current = true;
                setStatus("processing");
                onMorningBriefRef.current();
                continue;
              }

              // Extract inline command after wake word
              const cmd = stripWakeWord(primary);
              if (cmd.length > 3) {
                // Inline command — send immediately
                processingRef.current = true;
                setStatus("processing");
                onTranscriptRef.current(cmd, true);
              }
              // Otherwise just stay in AWAKE mode and wait for next utterance
              continue;
            }

            // No wake word — log to passive memory
            if (primary.length > 10) {
              // Check for meeting triggers
              const hasMeetingTrigger = MEETING_TRIGGERS.some(t => primary.includes(t));
              if (hasMeetingTrigger) {
                onMeetingDetectedRef.current?.(primary);
              }
              passiveBufferRef.current.push(primary);
              if (passiveFlushTimerRef.current) clearTimeout(passiveFlushTimerRef.current);
              passiveFlushTimerRef.current = setTimeout(flushPassiveBuffer, 30000);
            }
          }
        }
      };

      rec.onerror = (event: { error: string }) => {
        const err = event.error;
        if (err === "not-allowed" || err === "denied") {
          setMicPermission("denied");
          setMicError("Mic blocked — allow in browser settings");
          setMode("offline");
          setStatus("offline");
          return;
        }
        // no-speech and aborted are normal — just restart
        if (err === "no-speech" || err === "aborted" || err === "audio-capture") {
          // Will restart via onend
          return;
        }
        // Other errors — restart after delay
        recognitionRef.current = null;
        setRecognitionRunning(false);
        if (modeRef.current !== "offline") {
          recognitionRestartTimerRef.current = setTimeout(() => {
            if (modeRef.current !== "offline") startRecognition();
          }, 1500);
        }
      };

      rec.onend = () => {
        recognitionRef.current = null;
        setRecognitionRunning(false);
        if (modeRef.current === "offline") return;
        // ECHO FIX: if muted (speaking or in cooldown), don't restart — unmuteAfterSpeech will do it
        if (mutedForSpeechRef.current) return;
        // Normal restart after short delay
        recognitionRestartTimerRef.current = setTimeout(() => {
          if (modeRef.current !== "offline" && !mutedForSpeechRef.current) startRecognition();
        }, 300);
      };

      rec.onstart = () => {
        setRecognitionRunning(true);
      };

      rec.start();
    } catch (err) {
      setMicError(`Speech recognition failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [triggerWakeFlash, setMode, setStatus, killAudio, flushPassiveBuffer]);

  // ECHO FIX: keep startRecognitionRef in sync so unmuteAfterSpeech can call it
  startRecognitionRef.current = startRecognition;

  // ── Initialize microphone ─────────────────────────────────────────────────────────────────

  const initMic = useCallback(async () => {
    if (streamRef.current) {
      // Already have stream — just start recognition if not running
      if (!recognitionRef.current && modeRef.current !== "offline") {
        startRecognition();
      }
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 16000,
        },
      });
      streamRef.current = stream;
      setMicPermission("granted");
      setMicError(null);
      startAnalyser(stream);
      if (modeRef.current !== "offline") {
        startRecognition();
      }
    } catch (err) {
      setMicPermission("denied");
      const msg = err instanceof Error ? err.message : "Microphone access denied";
      setMicError(
        msg.includes("denied") || (err as Error)?.name === "NotAllowedError"
          ? "Mic blocked — allow in browser settings"
          : `Mic error: ${msg}`
      );
      setMode("offline");
      setStatus("offline");
    }
  }, [startAnalyser, startRecognition, setMode, setStatus]);

  // ── Toggle power (offline ↔ passive) ──────────────────────────────────────

  const toggleListen = useCallback(async () => {
    if (modeRef.current !== "offline") {
      // Turn OFF
      inFollowUpRef.current = false;
      if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
      stopRecognition();
      killAudio();
      processingRef.current = false;
      setMode("offline");
      setStatus("offline");
      setInterimTranscript("");
      flushPassiveBuffer();
    } else {
      // Turn ON → passive
      setMode("passive");
      setStatus("passive");
      await initMic();
    }
  }, [stopRecognition, killAudio, setMode, setStatus, flushPassiveBuffer, initMic]);

  // ── Manual mic button ─────────────────────────────────────────────────────

  const startListening = useCallback(async () => {
    if (modeRef.current === "offline") return;
    if (speakingRef.current) killAudio();
    if (modeRef.current !== "awake") {
      setMode("awake");
      setStatus("listening");
    }
    if (!streamRef.current) await initMic();
    // Recognition is already running continuously — just set awake mode
  }, [killAudio, setMode, setStatus, initMic]);

  // ── Stop speaking ─────────────────────────────────────────────────────────

  const stopSpeaking = useCallback(() => {
    killAudio();
    if (statusRef.current === "speaking") {
      setStatus(modeRef.current === "awake" ? "listening" : modeRef.current === "offline" ? "offline" : "passive");
    }
  }, [killAudio, setStatus]);

  // ── Reset processing lock (called by Home.tsx after speak completes) ───────

  const resetProcessing = useCallback(() => {
    processingRef.current = false;
  }, []);

  // ── Watchdog: reset stuck LISTENING/MUTED state ─────────────────────────
  // Runs every 20 seconds. If mutedForSpeechRef has been true for > 15s with no
  // activity, it means audio.onended never fired. Force-reset the mic.
  useEffect(() => {
    const WATCHDOG_INTERVAL = 20000; // check every 20s
    const STUCK_THRESHOLD = 15000;   // stuck if muted > 15s with no activity

    const watchdog = setInterval(() => {
      if (modeRef.current === "offline") return;
      const now = Date.now();
      const timeSinceActivity = now - lastSpeechActivityRef.current;

      // Case 1: muted for too long (audio.onended never fired)
      if (mutedForSpeechRef.current && timeSinceActivity > STUCK_THRESHOLD) {
        console.warn("[Jarvis Watchdog] Mic stuck muted — force-resetting");
        mutedForSpeechRef.current = false;
        speakingRef.current = false;
        if (speechCooldownTimerRef.current) clearTimeout(speechCooldownTimerRef.current);
        if (elevenLabsAudioRef.current) {
          try { elevenLabsAudioRef.current.pause(); } catch { /* ignore */ }
          elevenLabsAudioRef.current = null;
        }
        if (!recognitionRef.current && (modeRef.current as string) !== "offline") {
          startRecognitionRef.current?.();
        }
        lastSpeechActivityRef.current = now;
      }

      // Case 2: processingRef stuck true for > 30s (LLM call hung)
      if (processingRef.current && timeSinceActivity > 30000) {
        console.warn("[Jarvis Watchdog] Processing stuck — force-resetting");
        processingRef.current = false;
        if (modeRef.current === "awake") setStatus("listening");
        lastSpeechActivityRef.current = now;
      }
    }, WATCHDOG_INTERVAL);

    watchdogTimerRef.current = watchdog as unknown as ReturnType<typeof setTimeout>;
    return () => clearInterval(watchdog);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setStatus]);

  // ── Auto-init on mount ────────────────────────────────────────────────────

  const initMicRef = useRef(initMic);
  useEffect(() => { initMicRef.current = initMic; }, [initMic]);

  useEffect(() => {
    synthRef.current = window.speechSynthesis;

    const tryInit = () => setTimeout(() => initMicRef.current(), 800);

    if (navigator.permissions) {
      navigator.permissions.query({ name: "microphone" as PermissionName }).then(result => {
        setMicPermission(result.state as "granted" | "denied" | "prompt");
        result.onchange = () => {
          setMicPermission(result.state as "granted" | "denied" | "prompt");
          if (result.state === "granted" && !streamRef.current) {
            initMicRef.current();
          }
        };
        if (result.state !== "denied") tryInit();
      }).catch(tryInit);
    } else {
      tryInit();
    }

    // Restart recognition when tab becomes visible again
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && modeRef.current !== "offline") {
        if (!recognitionRef.current) {
          setTimeout(() => startRecognition(), 500);
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopRecognition();
      streamRef.current?.getTracks().forEach(t => t.stop());
      streamRef.current = null;
      stopAnalyser();
      killAudio();
      if (passiveFlushTimerRef.current) clearTimeout(passiveFlushTimerRef.current);
      if (wakeFlashTimerRef.current) clearTimeout(wakeFlashTimerRef.current);
      if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
      if (speechCooldownTimerRef.current) clearTimeout(speechCooldownTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    mode,
    status,
    isOff: mode === "offline",
    isPassive: mode === "passive",
    isAwake: mode === "awake",
    isListening: status === "listening",
    isProcessing: status === "processing",
    isSpeaking: status === "speaking",
    listenEnabled: mode !== "offline",
    recognitionActive: recognitionRunning,
    wakeWordDetected,
    audioLevel,
    interimTranscript,
    micError,
    micSupported: !!(navigator.mediaDevices?.getUserMedia),
    micPermission,
    startListening,
    stopListening: stopSpeaking,
    toggleListen,
    requestMic: initMic,
    speak,
    stopSpeaking,
    setStatus,
    resetProcessing,
  };
}
