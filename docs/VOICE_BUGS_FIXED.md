# Voice Bugs Fixed — Complete Troubleshooting Guide

This document covers every voice and microphone bug encountered while building Jarvis, the root cause of each, and the exact fix applied. Read this before modifying `useJarvisVoice.ts`.

---

## The Architecture That Works

After 10+ rebuilds, the voice system that works reliably is:

1. **Web Speech API** for continuous wake word detection and command transcription
2. **ElevenLabs TTS** via `HTMLAudioElement` for voice output
3. **Mute/unmute pattern** — mic is stopped during TTS, restarted after with a cooldown
4. **Safety timeout + watchdog timer** — two-layer protection against stuck states

**What does NOT work reliably:**
- MediaRecorder + Whisper for active commands (too slow, VAD unreliable)
- Keeping the mic open while TTS plays (echo loop)
- Relying on `audio.onended` alone to unmute (never fires on some deployed domains)

---

## Bug 1 — Jarvis Gets Stuck in LISTENING, Never Processes

**Symptom:** The waveform shows LISTENING permanently. Speaking does nothing. Jarvis never transitions to PROCESSING.

**Root Cause:** On deployed domains (not localhost), browsers enforce an autoplay policy that can prevent `HTMLAudioElement` from playing. When audio fails silently, `audio.onended` never fires. The code was relying on `audio.onended` to call `unmuteAfterSpeech()` — which re-enables the mic. Without it, `mutedForSpeechRef` stays `true` forever and all transcripts are discarded.

**Fix — Two Layers:**

**Layer 1: Safety timeout in `speak()`**
```typescript
// After starting audio playback, set a fallback timer
const safetyMs = Math.max(8000, text.length * 80);
const cappedMs = Math.min(safetyMs, 15000);
const safetyTimer = setTimeout(() => {
  if (mutedForSpeechRef.current) {
    console.warn('[Jarvis] Safety timeout: forcing unmuteAfterSpeech');
    unmuteAfterSpeech();
  }
}, cappedMs);

audio.onended = () => {
  clearTimeout(safetyTimer);
  unmuteAfterSpeech();
};
```

**Layer 2: Watchdog timer (polls every 20s)**
```typescript
useEffect(() => {
  const watchdog = setInterval(() => {
    const now = Date.now();
    // Stuck muted for > 15s
    if (mutedForSpeechRef.current && mutedSinceRef.current && (now - mutedSinceRef.current) > 15000) {
      console.warn('[Jarvis Watchdog] Stuck muted — forcing reset');
      mutedForSpeechRef.current = false;
      mutedSinceRef.current = null;
      startRecognitionRef.current?.();
    }
    // Stuck processing for > 30s
    if (processingRef.current && processingSinceRef.current && (now - processingSinceRef.current) > 30000) {
      console.warn('[Jarvis Watchdog] Stuck processing — forcing reset');
      processingRef.current = false;
      processingSinceRef.current = null;
    }
  }, 20000);
  return () => clearInterval(watchdog);
}, []);
```

**Key:** Track `mutedSinceRef` and `processingSinceRef` timestamps when you set those flags, so the watchdog knows how long they have been stuck.

---

## Bug 2 — Echo Loop (Jarvis Hears Itself)

**Symptom:** Jarvis speaks, then immediately processes its own voice as a new command. Creates an infinite loop.

**Root Cause:** The microphone was open while ElevenLabs audio was playing. Web Speech API was transcribing the TTS output and sending it back as a user command.

**Fix:**
```typescript
// 1. Stop recognition completely when Jarvis starts speaking
const speak = async (text: string) => {
  // Abort and null the recognition instance
  recognitionRef.current?.abort();
  recognitionRef.current = null;
  mutedForSpeechRef.current = true;
  mutedSinceRef.current = Date.now();
  
  // ... play audio ...
};

// 2. After TTS ends, enforce a hard cooldown before restarting
const unmuteAfterSpeech = () => {
  mutedForSpeechRef.current = false;
  mutedSinceRef.current = null;
  setTimeout(() => {
    startRecognitionRef.current?.();
  }, 1500); // 1500ms cooldown — enough for audio to fully stop
};

// 3. In onresult handler, discard everything while muted
recognition.onresult = (event) => {
  if (mutedForSpeechRef.current) return; // ← This is critical
  // ... process transcript ...
};
```

**Also:** Store the full text of what Jarvis just said in `lastSpokenTextRef`. In `onresult`, check if the transcript matches — if it does, discard it.

---

## Bug 3 — Wake Word Activates But Jarvis Doesn't Respond

**Symptom:** "Hey Jarvis" is detected (the UI shows WAKE WORD DETECTED), but no response comes. Jarvis just sits there.

**Root Cause:** The pipeline lock (`processingRef.current = true`) was being set immediately on wake word detection, before the LLM call was made. If anything went wrong in the pipeline setup, the lock was never released and all subsequent commands were silently dropped.

**Fix:** Use a `try/finally` pattern and only set the lock right before the actual LLM call:
```typescript
const processCommand = async (transcript: string) => {
  if (processingRef.current) return; // Guard
  processingRef.current = true;
  processingSinceRef.current = Date.now();
  try {
    const response = await chatMutation.mutateAsync({ message: transcript, fromVoice: true });
    await speak(response.reply);
  } finally {
    processingRef.current = false;
    processingSinceRef.current = null;
  }
};
```

**Also:** Export a `resetProcessing` function from the hook and call it in the `finally` block of your `sendMessage` function in the UI component.

---

## Bug 4 — VAD Never Detects Speech (Voice Activity Detection)

**Symptom:** You speak clearly but the silence detector never triggers. The recording runs until timeout.

**Root Cause:** `audioLevelRef` was being set inside a `requestAnimationFrame` loop, but the VAD was reading it from a closure that captured a stale value. The VAD was always reading zero.

**Fix:** Sample the `AnalyserNode` directly inside the VAD interval, not via a shared ref:
```typescript
// VAD polling — sample analyser directly, not via stale ref
const vadInterval = setInterval(() => {
  if (!analyserRef.current) return;
  const dataArray = new Uint8Array(analyserRef.current.frequencyBinCount);
  analyserRef.current.getByteFrequencyData(dataArray);
  const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length / 255;
  
  if (avg > VAD_THRESHOLD) {
    speechDetectedRef.current = true;
    lastSpeechTimeRef.current = Date.now();
  }
}, 100); // Sample every 100ms
```

**Tuned thresholds that work:**
- `VAD_THRESHOLD = 0.008` (very sensitive — detects quiet speech)
- Minimum recording floor: `1500ms` before VAD kicks in
- Silence window after speech: `2500ms`
- No-speech timeout: `6000ms` (handles pauses before speaking)

---

## Bug 5 — Double-Talking / Overlapping TTS

**Symptom:** Jarvis starts speaking a new response before finishing the previous one. Two voices overlap.

**Root Cause:** Multiple `speak()` calls were queued. Each created a new `HTMLAudioElement` and started playing independently.

**Fix — Token-based invalidation:**
```typescript
const speakTokenRef = useRef(0);

const speak = async (text: string) => {
  const token = ++speakTokenRef.current;
  
  // Kill any existing audio
  killAudio();
  
  // ... fetch ElevenLabs audio ...
  
  // Check if this speak() call is still the current one
  if (token !== speakTokenRef.current) return; // Stale — abort
  
  const audio = new Audio(audioUrl);
  elevenLabsAudioRef.current = audio;
  audio.play();
};

const killAudio = () => {
  speakTokenRef.current++; // Invalidate any pending speak()
  elevenLabsAudioRef.current?.pause();
  elevenLabsAudioRef.current = null;
  window.speechSynthesis.cancel();
};
```

---

## Bug 6 — Recognition Never Restarts After Tab Focus

**Symptom:** You switch tabs, come back, and Jarvis is completely unresponsive. No wake word detection.

**Root Cause:** Web Speech API stops automatically when a tab loses focus. There was no handler to restart it when focus returned.

**Fix:**
```typescript
useEffect(() => {
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible' && voiceModeRef.current !== 'offline') {
      // Tab regained focus — restart recognition
      setTimeout(() => startRecognitionRef.current?.(), 500);
    }
  };
  document.addEventListener('visibilitychange', handleVisibilityChange);
  return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
}, []);
```

---

## Bug 7 — Mic Permission Never Requested on New Tab

**Symptom:** On first load, the mic button shows "blocked" even though the user hasn't denied permission yet. Clicking it does nothing.

**Root Cause:** The mic init was only running if `navigator.permissions.query` returned `granted`. On first visit, the state is `prompt` — the code was skipping init entirely.

**Fix:** Always attempt mic init on mount. The browser will show the permission dialog automatically:
```typescript
useEffect(() => {
  // Always try — browser handles the permission dialog
  initMic().catch(() => {
    // Permission denied or unavailable
    setMicError('Microphone access denied');
  });
  
  // Also listen for permission changes (user clicks Allow after initial load)
  navigator.permissions?.query({ name: 'microphone' as PermissionName })
    .then(status => {
      status.onchange = () => {
        if (status.state === 'granted') initMic();
      };
    });
}, []);
```

---

## Bug 8 — Wake Word False Positives

**Symptom:** Random words trigger Jarvis. "Hey Paris", "Hey Marcus", "Hey Service" all activate it.

**Root Cause:** Web Speech API mishears the wake word. "Hey Jarvis" sounds similar to several other phrases.

**Fix:** Expand the wake word list to include common mishearings, so Jarvis responds to all of them:
```typescript
const WAKE_WORDS = [
  'hey jarvis', 'hi jarvis', 'hello jarvis', 'ok jarvis', 'okay jarvis',
  // Common mishearings:
  'hey harris', 'hi harris',
  'hey paris', 'hey marcus',
  'hey service', 'hey services',
];
```

---

## Bug 9 — Jarvis Creates Tasks on Every Response

**Symptom:** Every single chat response creates a new task in the task list. After 10 minutes, there are 50 junk tasks.

**Root Cause:** The server was returning `extractedTask` in every response, and the frontend was creating a DB task for every non-null value. The LLM was generating task titles even for conversational responses.

**Fix — Three layers:**

1. **System prompt rule:** Add explicit instruction: "ONLY say 'I've logged that as a task, Sir' when the user EXPLICITLY requests task creation with phrases like 'add this to my tasks', 'log this', 'remind me', 'create a task for'."

2. **Server-side guard:** Only return `extractedTask` if the response contains the exact phrase "I've logged that as a task":
```typescript
const extractedTask = reply.includes("I've logged that as a task") 
  ? extractTaskTitle(reply) 
  : null;
```

3. **Frontend dedup:** Track recent task titles in a `Set` with a 60-second TTL. Reject duplicates:
```typescript
const recentTaskTitlesRef = useRef<Set<string>>(new Set());
// Before creating: if (recentTaskTitlesRef.current.has(title)) return;
```

---

## Bug 10 — SpeechRecognition `onend` Fires Mid-Speech

**Symptom:** Web Speech API stops listening while you are still talking. You have to trigger it again manually.

**Root Cause:** Web Speech API has a built-in timeout (varies by browser, typically 5–10s of silence). It fires `onend` and stops. The `onend` handler was not restarting recognition in awake mode.

**Fix:**
```typescript
recognition.onend = () => {
  if (mutedForSpeechRef.current) return; // Don't restart while Jarvis is speaking
  if (voiceModeRef.current === 'awake' || voiceModeRef.current === 'passive') {
    // Auto-restart in continuous modes
    setTimeout(() => startRecognitionRef.current?.(), 100);
  }
};
```

---

## The `startRecognitionRef` Pattern

Many bugs were caused by circular dependencies between `unmuteAfterSpeech`, `startRecognition`, and `speak`. The solution is to store `startRecognition` in a ref so it can be called from anywhere without creating a closure dependency:

```typescript
const startRecognitionRef = useRef<(() => void) | null>(null);

// Define startRecognition as a stable function
const startRecognition = useCallback(() => {
  // ... create and start SpeechRecognition ...
}, []);

// Store in ref so other functions can call it
useEffect(() => {
  startRecognitionRef.current = startRecognition;
}, [startRecognition]);
```

---

## Checklist Before Deploying Voice Features

- [ ] Test on the deployed domain, not just localhost (autoplay policy differs)
- [ ] Test with browser tab switching (recognition restart on focus)
- [ ] Test with slow network (ElevenLabs TTS may time out — fallback to browser TTS?)
- [ ] Test "go to sleep" and wake word cycle 5+ times in a row
- [ ] Check browser console for `[Jarvis Watchdog]` messages — if you see them often, something upstream is broken
- [ ] Verify `mutedForSpeechRef` is `false` in normal listening state (add a debug indicator)
- [ ] Test on Chrome (best), Firefox (good), Safari (limited — Web Speech API support varies)
