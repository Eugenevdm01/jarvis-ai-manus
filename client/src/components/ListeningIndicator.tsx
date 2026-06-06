import { useEffect, useRef, useState } from "react";

interface ListeningIndicatorProps {
  isListening: boolean;
  audioLevel: number; // 0–1
}

/**
 * Full-screen listening state visual system:
 * - Subtle green-tinted overlay pulse on the screen edges
 * - Animated "LISTENING..." banner at the top
 * - Equalizer audio bars that scale with real microphone amplitude
 * - Sonar rings (rendered in the mic button area via CSS classes)
 */
export default function ListeningIndicator({ isListening, audioLevel }: ListeningIndicatorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animFrameRef = useRef<number>(0);
  const levelRef = useRef(audioLevel);
  // visible = true while listening OR during the 400ms fade-out after stopping
  const [visible, setVisible] = useState(false);
  const [fading, setFading] = useState(false);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isListening) {
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
      setFading(false);
      setVisible(true);
    } else if (visible) {
      // Start fade-out
      setFading(true);
      fadeTimerRef.current = setTimeout(() => {
        setVisible(false);
        setFading(false);
      }, 400);
    }
    return () => { if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current); };
  }, [isListening]);

  // Keep levelRef in sync without re-triggering the canvas loop
  useEffect(() => {
    levelRef.current = audioLevel;
  }, [audioLevel]);

  // Canvas-based waveform that reacts to real audio level
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let phase = 0;

    const draw = () => {
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);

      if (!isListening) return;

      const level = levelRef.current;
      const amplitude = 8 + level * 28; // 8px base, up to 36px at full volume
      const freq = 0.04;
      phase += 0.06 + level * 0.04;

      // Draw 3 layered waveforms
      const waves = [
        { color: "rgba(0,255,136,0.55)", phaseOffset: 0,    yOffset: H / 2 },
        { color: "rgba(0,212,255,0.35)", phaseOffset: 1.2,  yOffset: H / 2 },
        { color: "rgba(0,180,255,0.20)", phaseOffset: 2.4,  yOffset: H / 2 },
      ];

      waves.forEach(({ color, phaseOffset, yOffset }) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;

        for (let x = 0; x <= W; x++) {
          const y = yOffset + Math.sin(x * freq + phase + phaseOffset) * amplitude
                            + Math.sin(x * freq * 2.3 + phase * 1.4 + phaseOffset) * (amplitude * 0.4);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      });

      animFrameRef.current = requestAnimationFrame(draw);
    };

    if (isListening) {
      animFrameRef.current = requestAnimationFrame(draw);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    return () => {
      cancelAnimationFrame(animFrameRef.current);
    };
  }, [isListening]);

  if (!visible) return null;

  const opacity = fading ? 0 : 1;

  // Dynamic bar heights based on audio level (12 bars, symmetric)
  const barHeights = Array.from({ length: 12 }, (_, i) => {
    const center = 5.5;
    const dist = Math.abs(i - center) / center; // 0 at center, 1 at edges
    const base = 0.2 + (1 - dist) * 0.5;
    return base + audioLevel * (1 - dist) * 0.5;
  });

  return (
    <>
      {/* ── Full-screen edge glow overlay ── */}
      <div
        className="listening-overlay pointer-events-none"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 15,
          background: "radial-gradient(ellipse at center, transparent 50%, rgba(0,255,136,0.06) 100%)",
          boxShadow: "inset 0 0 80px rgba(0,255,136,0.08)",
          opacity,
          transition: "opacity 0.4s ease",
        }}
      />

      {/* ── Top listening banner ── */}
      <div
        className={fading ? undefined : "listening-banner"}
        style={{
          position: "fixed",
          top: 0,
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 50,
          opacity,
          transition: "opacity 0.4s ease",
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.35rem 1.4rem",
          background: "rgba(0,20,10,0.92)",
          border: "1px solid rgba(0,255,136,0.45)",
          borderTop: "none",
          borderRadius: "0 0 12px 12px",
          backdropFilter: "blur(12px)",
          boxShadow: "0 4px 24px rgba(0,255,136,0.15)",
        }}
      >
        {/* Pulsing dot */}
        <span
          className="listening-dot"
          style={{
            display: "inline-block",
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: "#00ff88",
            boxShadow: "0 0 8px #00ff88, 0 0 16px rgba(0,255,136,0.5)",
          }}
        />
        <span
          style={{
            fontFamily: "'Orbitron', monospace",
            fontSize: "0.7rem",
            letterSpacing: "0.2em",
            color: "#00ff88",
            textShadow: "0 0 8px rgba(0,255,136,0.7)",
          }}
        >
          LISTENING
        </span>
        {/* Audio level bars — mini equalizer in banner */}
        <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 14, marginLeft: 6 }}>
          {barHeights.slice(0, 6).map((h, i) => (
            <div
              key={i}
              className="audio-bar"
              style={{
                width: 3,
                height: `${Math.round(h * 14)}px`,
                background: "rgba(0,255,136,0.8)",
                borderRadius: 2,
                boxShadow: "0 0 4px rgba(0,255,136,0.5)",
              }}
            />
          ))}
        </div>
      </div>

      {/* ── Waveform canvas at bottom of screen ── */}
      <canvas
        ref={canvasRef}
        width={window.innerWidth}
        height={60}
        style={{
          position: "fixed",
          bottom: 56,
          left: 0,
          width: "100%",
          height: 60,
          zIndex: 20,
          pointerEvents: "none",
          opacity: 0.85,
        }}
      />

      {/* ── Left + right edge accent bars ── */}
      {[0, 1].map(side => (
        <div
          key={side}
          className="listening-overlay"
          style={{
            position: "fixed",
            top: "10%",
            bottom: "10%",
            [side === 0 ? "left" : "right"]: 0,
            width: 3,
            zIndex: 20,
            background: "linear-gradient(to bottom, transparent, rgba(0,255,136,0.5) 40%, rgba(0,255,136,0.5) 60%, transparent)",
            borderRadius: side === 0 ? "0 2px 2px 0" : "2px 0 0 2px",
            pointerEvents: "none",
          }}
        />
      ))}
    </>
  );
}
