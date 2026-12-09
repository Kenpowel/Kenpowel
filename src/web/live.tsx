// Always-on motion: an ambient neuron field behind the app and a live pipeline
// strip whose packets speed up when real jobs are running.
import { useEffect, useRef } from "react";

const PLATFORM_COLORS = ["#38f2c4", "#ff5c9d", "#e8eaf2", "#ff6a4a", "#5d8cff", "#ffb547"];
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function fit(canvas: HTMLCanvasElement) {
  const d = Math.min(2, devicePixelRatio || 1);
  canvas.width = canvas.clientWidth * d;
  canvas.height = canvas.clientHeight * d;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  return ctx;
}

export function NeuronField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    let ctx = fit(c);
    const speed = reduce() ? 0.3 : 1;
    let W = c.clientWidth, H = c.clientHeight;
    type N = { x: number; y: number; vx: number; vy: number };
    let nodes: N[] = [];
    const seed = () => {
      W = c.clientWidth; H = c.clientHeight;
      nodes = Array.from({ length: Math.round(Math.min(90, (W * H) / 16000)) }, () => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.25 }));
    };
    seed();
    let pulses: { a: N; b: N; p: number; c: string }[] = [];
    const onResize = () => { ctx = fit(c); seed(); };
    addEventListener("resize", onResize);
    let raf = 0;
    const frame = () => {
      ctx.clearRect(0, 0, W, H);
      for (const n of nodes) {
        n.x += n.vx * speed; n.y += n.vy * speed;
        if (n.x < 0 || n.x > W) n.vx *= -1;
        if (n.y < 0 || n.y > H) n.vy *= -1;
      }
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < 150) {
          ctx.strokeStyle = `rgba(120,140,255,${(1 - d / 150) * 0.13})`;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          if (Math.random() < 0.0009 * speed) pulses.push({ a, b, p: 0, c: PLATFORM_COLORS[Math.floor(Math.random() * 6)] });
        }
      }
      ctx.fillStyle = "rgba(180,190,255,0.45)";
      for (const n of nodes) { ctx.beginPath(); ctx.arc(n.x, n.y, 1.4, 0, 7); ctx.fill(); }
      pulses = pulses.filter((p) => p.p < 1);
      for (const p of pulses) {
        p.p += 0.02 * speed;
        ctx.shadowBlur = 12; ctx.shadowColor = p.c; ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.arc(p.a.x + (p.b.x - p.a.x) * p.p, p.a.y + (p.b.y - p.a.y) * p.p, 2.2, 0, 7); ctx.fill();
        ctx.shadowBlur = 0;
      }
      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => { cancelAnimationFrame(raf); removeEventListener("resize", onResize); };
  }, []);
  return <canvas ref={ref} className="neuron-field" aria-hidden="true" />;
}

export interface FlowAgent { key: string; name: string; color: string; active: number }

/** Seven agents in a row; packets flow continuously, faster and denser while real jobs run. */
export function LiveFlow({ agents }: { agents: FlowAgent[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  useEffect(() => {
    const c = ref.current!;
    let ctx = fit(c);
    const speed = reduce() ? 0.35 : 1;
    let packets: { i: number; p: number }[] = [];
    let t = 0, raf = 0;
    const onResize = () => (ctx = fit(c));
    addEventListener("resize", onResize);
    const frame = () => {
      const W = c.clientWidth, H = c.clientHeight;
      const list = agentsRef.current;
      const busy = list.reduce((n, a) => n + a.active, 0);
      t += 0.016 * speed;
      ctx.clearRect(0, 0, W, H);
      const pad = 40, y = H / 2;
      const xs = list.map((_, i) => pad + (i * (W - pad * 2)) / Math.max(1, list.length - 1));
      ctx.strokeStyle = "rgba(255,255,255,0.08)"; ctx.lineWidth = 2; ctx.setLineDash([3, 7]);
      ctx.beginPath(); ctx.moveTo(xs[0], y); ctx.lineTo(xs[xs.length - 1], y); ctx.stroke(); ctx.setLineDash([]);
      if (Math.random() < (busy ? 0.16 : 0.05) * speed) packets.push({ i: 0, p: 0 });
      packets = packets.filter((k) => k.i < list.length - 1);
      for (const k of packets) {
        k.p += (busy ? 0.035 : 0.018) * speed;
        if (k.p >= 1) { k.p = 0; k.i++; if (k.i >= list.length - 1) continue; }
        const x = xs[k.i] + (xs[k.i + 1] - xs[k.i]) * k.p;
        const col = list[k.i].color;
        ctx.shadowBlur = 16; ctx.shadowColor = col; ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x, y + Math.sin((x + t * 60) / 18) * 3, 3.6, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
      }
      list.forEach((a, i) => {
        const r = 24 + (a.active ? Math.sin(t * 6 + i) * 3 : Math.sin(t * 2 + i) * 1.2);
        if (a.active) {
          ctx.strokeStyle = a.color; ctx.globalAlpha = 0.5;
          ctx.beginPath(); ctx.arc(xs[i], y, r + 8 + ((t * 40) % 16), 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
        }
        const g = ctx.createRadialGradient(xs[i], y, 0, xs[i], y, r * 2.2);
        g.addColorStop(0, a.color + (a.active ? "aa" : "44")); g.addColorStop(1, a.color + "00");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(xs[i], y, r * 2.2, 0, 7); ctx.fill();
        ctx.fillStyle = a.color; ctx.beginPath(); ctx.arc(xs[i], y, r * 0.62, 0, 7); ctx.fill();
        ctx.fillStyle = "#0a0a12"; ctx.font = "800 12px Unbounded, Inter, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(i + 1).padStart(2, "0"), xs[i], y + 0.5);
        ctx.fillStyle = "rgba(246,242,234,0.85)"; ctx.font = "600 11px Inter, sans-serif";
        if (W > 520 || i % 2 === 0) ctx.fillText(a.name, xs[i], y + r + 16);
      });
      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => { cancelAnimationFrame(raf); removeEventListener("resize", onResize); };
  }, []);
  return <canvas ref={ref} className="live-flow" aria-label="Live agent pipeline" role="img" />;
}
