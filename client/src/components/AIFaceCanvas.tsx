import { useEffect, useRef } from "react";

interface AIFaceCanvasProps {
  isListening?: boolean;
  isSpeaking?: boolean;
  isProcessing?: boolean;
  isOff?: boolean;
  audioLevel?: number;
  wakeWordDetected?: boolean;
}

/**
 * AIFaceCanvas v3.10 — Lightweight Circular Waveform + Thinking Animation
 *
 * Replaces the heavy hologram (v3.8) with a minimal circular waveform
 * that uses ~70% less CPU/GPU. Single RAF loop throttled to 30fps.
 *
 * Visual elements:
 *  - Outer static ring with glow
 *  - Rotating dashed arc (state-aware speed)
 *  - Circular sine waveform reacting to audioLevel
 *  - Pulsing core orb (colour shifts per state)
 *  - 8 lightweight orbiting particles
 *  - State label (STANDBY / LISTENING / SPEAKING / PROCESSING)
 *
 * THINKING state (isProcessing) adds:
 *  - Fast-spinning bright sweep arc (comet tail)
 *  - 3 dot-chase dots orbiting at different radii
 *  - Expanding ripple rings that fade out from the core
 *  - Waveform breathes in/out with a slow sine envelope
 *  - Outer ring pulses brighter
 */
export default function AIFaceCanvas({
  isListening = false,
  isSpeaking = false,
  isProcessing = false,
  isOff = false,
  audioLevel = 0,
  wakeWordDetected = false,
}: AIFaceCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number>(0);
  const tRef = useRef<number>(0);
  const lastFrameRef = useRef<number>(0);
  const stateRef = useRef({ isListening, isSpeaking, isProcessing, isOff, audioLevel, wakeWordDetected });
  stateRef.current = { isListening, isSpeaking, isProcessing, isOff, audioLevel, wakeWordDetected };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const TARGET_FPS = 30;
    const FRAME_MS = 1000 / TARGET_FPS;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      if (!w || !h) return;
      canvas.width = w;
      canvas.height = h;
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const draw = (timestamp: number) => {
      rafRef.current = requestAnimationFrame(draw);
      if (timestamp - lastFrameRef.current < FRAME_MS) return;
      lastFrameRef.current = timestamp;
      tRef.current += 1;
      const t = tRef.current;

      const s = stateRef.current;
      const W = canvas.width;
      const H = canvas.height;
      if (!W || !H) return;

      const cx = W / 2;
      const cy = H / 2;
      const R = Math.min(W, H) * 0.42;

      ctx.clearRect(0, 0, W, H);

      // ── Sleep / Off mode ──────────────────────────────────────────
      if (s.isOff) {
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(0,200,255,0.10)";
        ctx.lineWidth = 1;
        ctx.stroke();
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.20);
        g.addColorStop(0, "rgba(0,120,180,0.07)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.20, 0, Math.PI * 2);
        ctx.fillStyle = g;
        ctx.fill();
        // SLEEP MODE label
        ctx.font = `bold ${Math.max(9, W * 0.025)}px 'Orbitron', monospace`;
        ctx.textAlign = "center";
        ctx.fillStyle = "rgba(0,180,255,0.25)";
        ctx.fillText("SLEEP MODE", cx, cy + R * 0.72);
        return;
      }

      // ── State colours ─────────────────────────────────────────────
      let primary: string;
      let glow: string;
      let waveAmp: number;

      if (s.wakeWordDetected) {
        primary = "rgba(255,255,255,1)";
        glow = "rgba(255,255,255,0.5)";
        waveAmp = 0.14;
      } else if (s.isSpeaking) {
        primary = "rgba(0,255,180,1)";
        glow = "rgba(0,255,180,0.35)";
        waveAmp = 0.10 + s.audioLevel * 0.22;
      } else if (s.isListening) {
        primary = "rgba(0,220,255,1)";
        glow = "rgba(0,220,255,0.30)";
        waveAmp = 0.05 + s.audioLevel * 0.18;
      } else if (s.isProcessing) {
        primary = "rgba(160,100,255,1)";
        glow = "rgba(160,100,255,0.30)";
        waveAmp = 0.06 + Math.sin(t * 0.12) * 0.02;
      } else {
        primary = "rgba(0,180,255,1)";
        glow = "rgba(0,180,255,0.20)";
        waveAmp = 0.03 + Math.sin(t * 0.03) * 0.015;
      }

      const dim = (alpha: number) => primary.replace(",1)", `,${alpha})`);

      // ── Outer glow ring ───────────────────────────────────────────
      // Thinking: outer ring pulses in brightness
      const outerAlpha = s.isProcessing
        ? 0.30 + 0.25 * Math.sin(t * 0.07)
        : 0.40;
      const outerBlur = s.isProcessing ? 28 : 20;
      ctx.save();
      ctx.shadowBlur = outerBlur;
      ctx.shadowColor = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = dim(outerAlpha);
      ctx.lineWidth = s.isProcessing ? 2 : 1.5;
      ctx.stroke();
      ctx.restore();

      // ── Rotating dashed arcs ──────────────────────────────────────
      const dashR = R * 0.82;
      const rotSpeed = s.isProcessing ? 0.045 : s.isListening ? 0.022 : 0.012;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((t * rotSpeed) % (Math.PI * 2));
      ctx.setLineDash([14, 9]);
      ctx.beginPath();
      ctx.arc(0, 0, dashR, 0, Math.PI * 1.7);
      ctx.strokeStyle = dim(0.28);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((-t * rotSpeed * 0.6) % (Math.PI * 2));
      ctx.setLineDash([6, 20]);
      ctx.beginPath();
      ctx.arc(0, 0, dashR * 0.94, 0, Math.PI * 0.9);
      ctx.strokeStyle = dim(0.18);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // ── THINKING: comet sweep arc ─────────────────────────────────
      if (s.isProcessing) {
        const sweepAngle = (t * 0.09) % (Math.PI * 2);
        const sweepLen = Math.PI * 0.55;
        const sweepR = R * 0.88;
        // Comet tail gradient: bright head → transparent tail
        ctx.save();
        ctx.translate(cx, cy);
        // Draw arc segment as a thick bright stroke with a conic-style fade
        const SWEEP_SEGS = 30;
        for (let si = 0; si < SWEEP_SEGS; si++) {
          const frac = si / SWEEP_SEGS;
          const a0 = sweepAngle - sweepLen * frac;
          const a1 = sweepAngle - sweepLen * (frac + 1 / SWEEP_SEGS);
          const headAlpha = (1 - frac) * (1 - frac) * 0.85;
          ctx.beginPath();
          ctx.arc(0, 0, sweepR, a1, a0);
          ctx.strokeStyle = dim(headAlpha);
          ctx.lineWidth = 2.5 * (1 - frac * 0.7);
          ctx.stroke();
        }
        // Bright head dot
        const hx = Math.cos(sweepAngle) * sweepR;
        const hy = Math.sin(sweepAngle) * sweepR;
        ctx.shadowBlur = 16;
        ctx.shadowColor = glow;
        ctx.beginPath();
        ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = dim(1.0);
        ctx.fill();
        ctx.restore();

        // ── THINKING: 3 dot-chase dots at different radii ─────────────
        const dotRadii = [R * 0.70, R * 0.76, R * 0.82];
        const dotSpeeds = [0.07, -0.055, 0.04];
        const dotOffsets = [0, Math.PI * 0.66, Math.PI * 1.33];
        for (let di = 0; di < 3; di++) {
          const da = dotOffsets[di] + t * dotSpeeds[di];
          const dpx = cx + Math.cos(da) * dotRadii[di];
          const dpy = cy + Math.sin(da) * dotRadii[di];
          ctx.save();
          ctx.shadowBlur = 10;
          ctx.shadowColor = glow;
          ctx.beginPath();
          ctx.arc(dpx, dpy, 3, 0, Math.PI * 2);
          ctx.fillStyle = dim(0.90);
          ctx.fill();
          ctx.restore();
        }

        // ── THINKING: expanding ripple rings ─────────────────────────
        const RIPPLE_COUNT = 3;
        const ripplePeriod = 60; // frames per ripple cycle
        for (let ri = 0; ri < RIPPLE_COUNT; ri++) {
          const phase = ((t + ri * (ripplePeriod / RIPPLE_COUNT)) % ripplePeriod) / ripplePeriod;
          const rippleR = R * 0.15 + phase * R * 0.55;
          const rippleAlpha = (1 - phase) * 0.30;
          ctx.beginPath();
          ctx.arc(cx, cy, rippleR, 0, Math.PI * 2);
          ctx.strokeStyle = dim(rippleAlpha);
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // ── Circular waveform ─────────────────────────────────────────
      const waveR = R * 0.62;
      const POINTS = 120;
      const wFreq = s.isSpeaking ? 7 : s.isListening ? 5 : 4;
      const wSpeed = s.isSpeaking ? 0.20 : s.isListening ? 0.11 : 0.05;
      // Thinking: waveform breathes in/out with a slow sine envelope
      const thinkEnvelope = s.isProcessing
        ? 0.5 + 0.5 * Math.sin(t * 0.045)
        : 1.0;
      const effectiveAmp = waveAmp * thinkEnvelope;

      ctx.save();
      ctx.shadowBlur = s.isProcessing ? 18 : 12;
      ctx.shadowColor = glow;
      ctx.beginPath();
      for (let i = 0; i <= POINTS; i++) {
        const angle = (i / POINTS) * Math.PI * 2 - Math.PI / 2;
        const n1 = Math.sin(angle * wFreq + t * wSpeed) * effectiveAmp;
        const n2 = Math.sin(angle * (wFreq + 2) * 1.4 + t * wSpeed * 0.65) * effectiveAmp * 0.35;
        const r = waveR * (1 + n1 + n2);
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();
      // Thinking: waveform strokes slightly brighter during active envelope
      ctx.strokeStyle = dim(s.isProcessing ? 0.70 + thinkEnvelope * 0.20 : 0.80);
      ctx.lineWidth = s.isProcessing ? 1.5 + thinkEnvelope * 0.5 : 1.5;
      ctx.stroke();
      ctx.restore();

      // Inner fill
      const innerG = ctx.createRadialGradient(cx, cy, 0, cx, cy, waveR * 0.9);
      innerG.addColorStop(0, glow.replace(",0.35)", ",0.10)").replace(",0.30)", ",0.10)").replace(",0.20)", ",0.06)").replace(",0.50)", ",0.14)"));
      innerG.addColorStop(1, "rgba(0,0,0,0)");
      ctx.beginPath();
      ctx.arc(cx, cy, waveR * 0.9, 0, Math.PI * 2);
      ctx.fillStyle = innerG;
      ctx.fill();

      // ── Core orb ─────────────────────────────────────────────────
      // Thinking: orb pulses faster and slightly larger
      const orbPulseSpeed = s.isProcessing ? 0.22 : s.isSpeaking ? 0.28 : 0.08;
      const orbPulseAmt = s.isProcessing ? 0.22 : 0.14;
      const pulse = 1 + Math.sin(t * orbPulseSpeed) * orbPulseAmt;
      const orbR = R * 0.13 * pulse;
      const orbG = ctx.createRadialGradient(cx, cy, 0, cx, cy, orbR);
      orbG.addColorStop(0, "rgba(255,255,255,0.95)");
      orbG.addColorStop(0.35, primary);
      orbG.addColorStop(1, "rgba(0,0,0,0)");
      ctx.save();
      ctx.shadowBlur = 28;
      ctx.shadowColor = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, orbR, 0, Math.PI * 2);
      ctx.fillStyle = orbG;
      ctx.fill();
      ctx.restore();

      // ── Orbiting particles ────────────────────────────────────────
      for (let i = 0; i < 8; i++) {
        const base = (i / 8) * Math.PI * 2;
        const speed = 0.008 + (i % 3) * 0.003;
        const angle = base + t * speed;
        const oR = R * (0.52 + (i % 3) * 0.08);
        const px = cx + Math.cos(angle) * oR;
        const py = cy + Math.sin(angle) * oR;
        ctx.save();
        ctx.shadowBlur = 8;
        ctx.shadowColor = glow;
        ctx.beginPath();
        ctx.arc(px, py, 1.5 + (i % 2), 0, Math.PI * 2);
        ctx.fillStyle = dim(0.80);
        ctx.fill();
        ctx.restore();
      }

      // ── State label ───────────────────────────────────────────────
      const label = s.wakeWordDetected
        ? "WAKE WORD"
        : s.isSpeaking
        ? "SPEAKING"
        : s.isListening
        ? "LISTENING"
        : s.isProcessing
        ? "THINKING..."
        : "STANDBY";

      // Thinking: label fades in/out with the envelope
      const labelAlpha = s.isProcessing
        ? 0.40 + thinkEnvelope * 0.35
        : 0.55;
      ctx.font = `bold ${Math.max(10, W * 0.028)}px 'Orbitron', monospace`;
      ctx.textAlign = "center";
      ctx.fillStyle = dim(labelAlpha);
      ctx.fillText(label, cx, cy + R * 0.72);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafRef.current);
      ro.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full"
      style={{ display: "block" }}
    />
  );
}
