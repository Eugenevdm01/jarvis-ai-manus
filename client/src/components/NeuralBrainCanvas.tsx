import { useEffect, useRef, useCallback } from "react";

interface Node {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ox: number; // origin x
  oy: number; // origin y
  radius: number;
  pulsePhase: number;
  pulseSpeed: number;
  brightness: number;
  connections: number[];
  type: "core" | "mid" | "outer";
}

interface Pulse {
  fromNode: number;
  toNode: number;
  progress: number;
  speed: number;
  alpha: number;
  color: string;
}

interface Props {
  isListening: boolean;
  isSpeaking: boolean;
  isProcessing: boolean;
  audioLevel?: number;
}

function buildBrainNodes(width: number, height: number): Node[] {
  const nodes: Node[] = [];
  const cx = width / 2;
  const cy = height / 2;

  const addNode = (x: number, y: number, type: "core" | "mid" | "outer") => {
    const jx = x + (Math.random() - 0.5) * 18;
    const jy = y + (Math.random() - 0.5) * 18;
    nodes.push({
      x: jx, y: jy, ox: jx, oy: jy,
      vx: (Math.random() - 0.5) * 0.2,
      vy: (Math.random() - 0.5) * 0.2,
      radius: type === "core" ? 2.8 + Math.random() * 1.8 : type === "mid" ? 2 + Math.random() * 1.4 : 1.3 + Math.random() * 1.1,
      pulsePhase: Math.random() * Math.PI * 2,
      pulseSpeed: 0.015 + Math.random() * 0.025,
      brightness: 0.55 + Math.random() * 0.45,
      connections: [],
      type,
    });
  };

  // Core cluster
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    const r = 30 + Math.random() * 55;
    addNode(cx + Math.cos(a) * r * 1.2, cy + Math.sin(a) * r * 0.8, "core");
  }
  addNode(cx, cy, "core"); // center node

  // Left frontal lobe
  for (let i = 0; i < 32; i++) {
    const a = Math.PI * 0.2 + (i / 32) * Math.PI * 1.6;
    const r = 80 + Math.random() * 80;
    addNode(cx - 25 + Math.cos(a) * r * 1.15, cy + Math.sin(a) * r * 0.88, "mid");
  }

  // Right frontal lobe
  for (let i = 0; i < 32; i++) {
    const a = -Math.PI * 0.2 + (i / 32) * Math.PI * 1.6;
    const r = 80 + Math.random() * 80;
    addNode(cx + 25 + Math.cos(a) * r * 1.15, cy + Math.sin(a) * r * 0.88, "mid");
  }

  // Cerebellum (bottom)
  for (let i = 0; i < 18; i++) {
    const a = Math.PI * 0.1 + (i / 18) * Math.PI * 0.8;
    const r = 60 + Math.random() * 50;
    addNode(cx + (Math.random() - 0.5) * 60 + Math.cos(a) * r * 0.8, cy + 80 + Math.sin(a) * r * 0.6, "mid");
  }

  // Outer scattered neurons
  for (let i = 0; i < 50; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 170 + Math.random() * 100;
    const x = cx + Math.cos(a) * r * 1.35;
    const y2 = cy + Math.sin(a) * r * 0.88;
    if (x > 30 && x < width - 30 && y2 > 30 && y2 < height - 30) {
      addNode(x, y2, "outer");
    }
  }

  // Build connections
  const maxDist: Record<string, number> = { core: 130, mid: 110, outer: 85 };
  nodes.forEach((node, i) => {
    const dist = maxDist[node.type];
    nodes.forEach((other, j) => {
      if (i === j || node.connections.includes(j)) return;
      const dx = node.x - other.x;
      const dy = node.y - other.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < dist && node.connections.length < 6) {
        node.connections.push(j);
        if (!other.connections.includes(i) && other.connections.length < 6) {
          other.connections.push(i);
        }
      }
    });
  });

  return nodes;
}

export default function NeuralBrainCanvas({ isListening, isSpeaking, isProcessing, audioLevel = 0 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animFrameRef = useRef<number>(0);
  const nodesRef = useRef<Node[]>([]);
  const pulsesRef = useRef<Pulse[]>([]);
  const timeRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
      nodesRef.current = buildBrainNodes(canvas.width, canvas.height);
      pulsesRef.current = [];
    };

    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const animate = () => {
      timeRef.current += 0.016;
      const t = timeRef.current;
      const W = canvas.width;
      const H = canvas.height;
      const nodes = nodesRef.current;
      const pulses = pulsesRef.current;

      const actMult = isListening ? 2.8 : isSpeaking ? 3.2 : isProcessing ? 2.2 : 1.0;
      const audioBoost = Math.min(audioLevel * 2.5, 2);

      // Clear with deep space bg
      ctx.clearRect(0, 0, W, H);
      const bgGrad = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
      bgGrad.addColorStop(0, "rgba(0, 6, 24, 1)");
      bgGrad.addColorStop(0.4, "rgba(0, 3, 14, 1)");
      bgGrad.addColorStop(1, "rgba(0, 0, 6, 1)");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Scanlines
      for (let y = 0; y < H; y += 4) {
        ctx.fillStyle = "rgba(0,0,0,0.07)";
        ctx.fillRect(0, y, W, 1);
      }

      // Update nodes
      nodes.forEach(node => {
        node.pulsePhase += node.pulseSpeed * actMult;

        // Gentle drift
        node.x += node.vx * actMult;
        node.y += node.vy * actMult;

        // Spring back toward origin
        const dox = node.ox - node.x;
        const doy = node.oy - node.y;
        node.vx += dox * 0.0008;
        node.vy += doy * 0.0008;

        // Damping
        node.vx *= 0.995;
        node.vy *= 0.995;

        // Audio reactivity — push outward from center
        if (audioBoost > 0.1) {
          const dcx = node.x - W / 2;
          const dcy = node.y - H / 2;
          const d = Math.sqrt(dcx * dcx + dcy * dcy) || 1;
          node.vx += (dcx / d) * audioBoost * 0.08;
          node.vy += (dcy / d) * audioBoost * 0.08;
        }
      });

      // Draw connections
      nodes.forEach((node, i) => {
        node.connections.forEach(j => {
          if (j <= i) return; // draw each connection once
          const other = nodes[j];
          if (!other) return;
          const dx = node.x - other.x;
          const dy = node.y - other.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const maxD = node.type === "core" ? 130 : node.type === "mid" ? 110 : 85;
          const baseAlpha = (1 - dist / maxD) * 0.3 * node.brightness;
          if (baseAlpha <= 0.01) return;

          const pulseBoost = 1 + Math.sin(t * 1.5 + i * 0.3) * 0.25 * (actMult - 1);
          const alpha = Math.min(baseAlpha * pulseBoost, 0.65);

          const grad = ctx.createLinearGradient(node.x, node.y, other.x, other.y);
          grad.addColorStop(0, `rgba(0, 160, 255, ${alpha})`);
          grad.addColorStop(0.5, `rgba(0, 212, 255, ${alpha * 1.4})`);
          grad.addColorStop(1, `rgba(0, 80, 200, ${alpha})`);

          ctx.beginPath();
          ctx.moveTo(node.x, node.y);
          ctx.lineTo(other.x, other.y);
          ctx.strokeStyle = grad;
          ctx.lineWidth = node.type === "core" ? 0.9 : 0.55;
          ctx.stroke();
        });
      });

      // Spawn pulses
      const spawnRate = 0.05 * actMult;
      if (Math.random() < spawnRate) {
        const fromIdx = Math.floor(Math.random() * nodes.length);
        const fromNode = nodes[fromIdx];
        if (fromNode && fromNode.connections.length > 0) {
          const toIdx = fromNode.connections[Math.floor(Math.random() * fromNode.connections.length)];
          const colors = ["#00d4ff", "#0088ff", "#00aaff", "#40e0ff"];
          pulses.push({
            fromNode: fromIdx,
            toNode: toIdx,
            progress: 0,
            speed: 0.018 + Math.random() * 0.025,
            alpha: 0.75 + Math.random() * 0.25,
            color: colors[Math.floor(Math.random() * colors.length)],
          });
        }
      }

      // Draw pulses
      for (let i = pulses.length - 1; i >= 0; i--) {
        const pulse = pulses[i];
        const from = nodes[pulse.fromNode];
        const to = nodes[pulse.toNode];
        if (!from || !to) { pulses.splice(i, 1); continue; }

        pulse.progress += pulse.speed * actMult;
        if (pulse.progress >= 1) { pulses.splice(i, 1); continue; }

        const px = from.x + (to.x - from.x) * pulse.progress;
        const py = from.y + (to.y - from.y) * pulse.progress;

        const pulseGrad = ctx.createRadialGradient(px, py, 0, px, py, 7);
        pulseGrad.addColorStop(0, `rgba(220, 245, 255, ${pulse.alpha})`);
        pulseGrad.addColorStop(0.35, `rgba(0, 212, 255, ${pulse.alpha * 0.8})`);
        pulseGrad.addColorStop(1, "rgba(0, 80, 200, 0)");

        ctx.beginPath();
        ctx.arc(px, py, 7, 0, Math.PI * 2);
        ctx.fillStyle = pulseGrad;
        ctx.fill();

        // Trail
        const trailLen = 0.08;
        const tx = from.x + (to.x - from.x) * Math.max(0, pulse.progress - trailLen);
        const ty = from.y + (to.y - from.y) * Math.max(0, pulse.progress - trailLen);
        const trailGrad = ctx.createLinearGradient(tx, ty, px, py);
        trailGrad.addColorStop(0, "rgba(0, 212, 255, 0)");
        trailGrad.addColorStop(1, `rgba(0, 212, 255, ${pulse.alpha * 0.4})`);
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(px, py);
        ctx.strokeStyle = trailGrad;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Draw nodes
      nodes.forEach(node => {
        const pulseFactor = Math.sin(node.pulsePhase) * 0.5 + 0.5;
        const boost = 1 + audioBoost * 0.4;
        const r = node.radius * (1 + pulseFactor * 0.5 * actMult) * boost;
        const alpha = (0.45 + pulseFactor * 0.55) * node.brightness;

        // Outer glow
        const glowR = r * (node.type === "core" ? 5.5 : 4);
        const glow = ctx.createRadialGradient(node.x, node.y, 0, node.x, node.y, glowR);
        glow.addColorStop(0, `rgba(0, 212, 255, ${alpha * (node.type === "core" ? 0.45 : 0.28)})`);
        glow.addColorStop(0.5, `rgba(0, 120, 220, ${alpha * 0.12})`);
        glow.addColorStop(1, "rgba(0, 60, 180, 0)");
        ctx.beginPath();
        ctx.arc(node.x, node.y, glowR, 0, Math.PI * 2);
        ctx.fillStyle = glow;
        ctx.fill();

        // Core dot
        const dotGrad = ctx.createRadialGradient(
          node.x - r * 0.3, node.y - r * 0.3, 0,
          node.x, node.y, r
        );
        dotGrad.addColorStop(0, `rgba(220, 248, 255, ${alpha})`);
        dotGrad.addColorStop(0.4, `rgba(0, 212, 255, ${alpha * 0.95})`);
        dotGrad.addColorStop(1, `rgba(0, 60, 180, ${alpha * 0.5})`);
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.fillStyle = dotGrad;
        ctx.fill();
      });

      // Global brain glow when active
      if (isListening || isSpeaking || isProcessing) {
        const cx = W / 2;
        const cy = H / 2;
        const base = isListening ? 0.1 : isSpeaking ? 0.13 : 0.08;
        const intensity = base * (1 + Math.sin(t * 3.5) * 0.35);
        const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 240);
        glow.addColorStop(0, `rgba(0, 212, 255, ${intensity})`);
        glow.addColorStop(0.5, `rgba(0, 80, 200, ${intensity * 0.4})`);
        glow.addColorStop(1, "rgba(0, 30, 120, 0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, W, H);
      }

      // Subtle vignette
      const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.85);
      vignette.addColorStop(0, "rgba(0,0,0,0)");
      vignette.addColorStop(1, "rgba(0,0,0,0.55)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, W, H);

      animFrameRef.current = requestAnimationFrame(animate);
    };

    animFrameRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animFrameRef.current);
  }, [isListening, isSpeaking, isProcessing, audioLevel]);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full"
      style={{ display: "block" }}
    />
  );
}
