export type StrokePoint = { x: number; y: number };

/** Catmull–Rom interpolation expressed as cubic Bézier segments. */
export function smoothStrokePath(points: StrokePoint[], width = 100, height = 100): string {
  if (!points.length) return "";
  const p = points.map(p => ({ x: p.x * width, y: p.y * height }));
  let path = `M ${p[0].x} ${p[0].y}`;
  if (p.length === 1) return `${path} l 0.01 0`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
    path += ` C ${b.x + (c.x - a.x) / 6} ${b.y + (c.y - a.y) / 6} ${c.x - (d.x - b.x) / 6} ${c.y - (d.y - b.y) / 6} ${c.x} ${c.y}`;
  }
  return path;
}
