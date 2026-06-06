import { useEffect, useRef } from "react";

interface Props {
  isListening: boolean;
  isSpeaking: boolean;
  isProcessing: boolean;
  size?: number;
}

export default function ArcReactorRings({ isListening, isSpeaking, isProcessing, size = 220 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const timeRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = size;
    canvas.height = size;

    const cx = size / 2;
    const cy = size / 2;

    const animate = () => {
      timeRef.current += 0.016;
      const t = timeRef.current;

      ctx.clearRect(0, 0, size, size);

      const actMult = isListening ? 2 : isSpeaking ? 2.5 : isProcessing ? 1.8 : 1;
      const baseAlpha = isListening ? 0.9 : isSpeaking ? 1.0 : isProcessing ? 0.85 : 0.6;

      // Outer ring — slow clockwise
      drawRing(ctx, cx, cy, size * 0.46, 3, t * 0.3, 12, baseAlpha * 0.7, "#00d4ff");

      // Second ring — counterclockwise, segmented
      drawSegmentedRing(ctx, cx, cy, size * 0.38, 2, -t * 0.5, 16, baseAlpha * 0.8, "#00aaff");

      // Third ring — fast clockwise
      drawRing(ctx, cx, cy, size * 0.30, 1.5, t * 0.8, 8, baseAlpha * 0.9, "#0088ff");

      // Inner ring — counterclockwise
      drawSegmentedRing(ctx, cx, cy, size * 0.22, 1.5, -t * 1.2, 6, baseAlpha, "#00d4ff");

      // Core glow
      const coreRadius = size * 0.10 + Math.sin(t * 3 * actMult) * size * 0.015;
      const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreRadius * 2.5);
      const coreAlpha = 0.5 + Math.sin(t * 3 * actMult) * 0.3;
      coreGrad.addColorStop(0, `rgba(220, 245, 255, ${coreAlpha})`);
      coreGrad.addColorStop(0.3, `rgba(0, 212, 255, ${coreAlpha * 0.8})`);
      coreGrad.addColorStop(0.7, `rgba(0, 100, 200, ${coreAlpha * 0.3})`);
      coreGrad.addColorStop(1, "rgba(0, 50, 150, 0)");

      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius * 2.5, 0, Math.PI * 2);
      ctx.fillStyle = coreGrad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(200, 240, 255, ${coreAlpha})`;
      ctx.fill();

      // Scanning beam when listening
      if (isListening || isProcessing) {
        const scanAngle = t * 2 * actMult;
        // scan beam gradient setup

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(scanAngle);
        const beamGrad = ctx.createLinearGradient(0, 0, size * 0.45, 0);
        beamGrad.addColorStop(0, `rgba(0, 212, 255, ${0.4 * baseAlpha})`);
        beamGrad.addColorStop(0.5, `rgba(0, 212, 255, ${0.15 * baseAlpha})`);
        beamGrad.addColorStop(1, "rgba(0, 212, 255, 0)");
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, size * 0.45, -0.25, 0.25);
        ctx.closePath();
        ctx.fillStyle = beamGrad;
        ctx.fill();
        ctx.restore();
      }

      animRef.current = requestAnimationFrame(animate);
    };

    animRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animRef.current);
  }, [isListening, isSpeaking, isProcessing, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{ width: size, height: size }}
    />
  );
}

function drawRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  lineWidth: number,
  rotation: number,
  dashes: number,
  alpha: number,
  color: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);

  const dashLen = (Math.PI * 2 * radius) / (dashes * 2);
  ctx.setLineDash([dashLen, dashLen]);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.strokeStyle = color.replace(")", `, ${alpha})`).replace("rgb(", "rgba(").replace("#", "").length > 7
    ? `${color}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`
    : hexToRgba(color, alpha);
  ctx.lineWidth = lineWidth;
  ctx.shadowBlur = 8;
  ctx.shadowColor = color;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawSegmentedRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  lineWidth: number,
  rotation: number,
  segments: number,
  alpha: number,
  color: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);

  const segAngle = (Math.PI * 2) / segments;
  for (let i = 0; i < segments; i++) {
    const startAngle = i * segAngle;
    const endAngle = startAngle + segAngle * 0.7;
    const segAlpha = alpha * (0.6 + (i % 3 === 0 ? 0.4 : 0));

    ctx.beginPath();
    ctx.arc(0, 0, radius, startAngle, endAngle);
    ctx.strokeStyle = hexToRgba(color, segAlpha);
    ctx.lineWidth = lineWidth;
    ctx.shadowBlur = 6;
    ctx.shadowColor = color;
    ctx.stroke();
  }

  ctx.restore();
}

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
