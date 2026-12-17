import { uuid } from "@/lib/uuid";
import type { StrokePoint } from "./smooth-stroke";

export type DrawingStroke = {
  id: string;
  points: StrokePoint[];
  color: string;
  width: number;
  brush: "pen" | "crayon" | "wash" | "eraser";
  author: string;
};
export type DuetDrawing = { strokes: DrawingStroke[]; paper: boolean; base?: string };

export function normalizeDuetDrawing(raw: unknown): DuetDrawing {
  const value = raw && typeof raw === "object" ? raw as Partial<DuetDrawing> : {};
  const strokes: DrawingStroke[] = [];
  for (const item of Array.isArray(value.strokes) ? value.strokes : []) {
    if (!item || !Array.isArray(item.points)) continue;
    const points = item.points.filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))
      .map(p => ({ x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) }));
    if (!points.length) continue;
    strokes.push({
      id: typeof item.id === "string" && /^[\w-]+$/.test(item.id) ? item.id : uuid(),
      points,
      color: typeof item.color === "string" && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : "#bb9af7",
      width: Number.isFinite(item.width) ? Math.max(1, Math.min(24, item.width)) : 4,
      brush: ["crayon", "wash", "eraser"].includes(item.brush) ? item.brush : "pen",
      author: typeof item.author === "string" ? item.author.slice(0, 80) : "我",
    });
  }
  return { strokes, paper: value.paper === true, ...(typeof value.base === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(value.base) ? {base:value.base} : {}) };
}

export function parseDuetDrawingResponse(raw: string, author: string): { strokes: DrawingStroke[]; summary: string } {
  const data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  const candidates = Array.isArray(data.elements) ? data.elements : [];
  const strokes = normalizeDuetDrawing({ strokes: candidates.slice(0, 8).filter((s: { kind?: string }) => s?.kind === "stroke").map((s: Record<string, unknown>) => ({
    ...s, id: uuid(), author,
    brush: s.brush === "wash" || s.brush === "crayon" ? s.brush : "pen",
    points: Array.isArray(s.points) ? s.points.slice(0, 64) : [],
  })) }).strokes.filter(s => s.points.length >= 3);
  if (!strokes.length) throw new Error("TA没有返回有效笔迹，请重试。");
  return { strokes, summary: typeof data.summary === "string" ? data.summary.slice(0, 300) : "" };
}
