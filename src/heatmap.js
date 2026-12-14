/**
 * Basalt expert-hotmap aggregation for dsh-strata-basalt.
 *
 * The live Strata JSON carries one activity sample per expert (`experts_map.routed`) plus a
 * residency tier (`experts_map.tier`). The dashboard does not need all 10,240 cells: it aggregates
 * groups of experts into larger hexagons so the map stays readable in a sidebar.
 *
 * This module is pure (no DOM, no network) so it can be unit-tested and reused by the host.
 */

export const DEFAULT_GROUP = 40; // experts per hexagon (was 18 in the reference page)
export const MAX_CELLS = 512;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** Group experts into hexagon cells. Each cell carries mean/peak activity and the residency tier. */
export function aggregateExperts(routed, tier, group = DEFAULT_GROUP) {
  const n = Array.isArray(routed) ? routed.length : 0;
  const g = Math.max(1, Math.min(group, n || 1));
  const cells = [];
  for (let start = 0; start < n; start += g) {
    let sum = 0;
    let peak = 0;
    let count = 0;
    let tierSum = 0;
    let tierCount = 0;
    for (let i = start; i < Math.min(n, start + g); i += 1) {
      const r = finite(routed[i]) ? routed[i] : 0;
      sum += r;
      if (r > peak) peak = r;
      count += 1;
      const t = Array.isArray(tier) ? tier[i] : undefined;
      if (finite(t)) {
        tierSum += t;
        tierCount += 1;
      }
    }
    cells.push({
      start,
      count,
      mean: count ? sum / count : 0,
      peak,
      tier: tierCount ? tierSum / tierCount : 0,
    });
  }
  return cells;
}

/** A stable colour ramp from the engine's own activity: dark -> amber -> hot yellow. */
export function heatColor(value, max) {
  if (!finite(value) || !finite(max) || max <= 0) return '#1E252B';
  const t = Math.max(0, Math.min(1, value / max));
  // interpolate through the Basalt ramp
  const stops = [
    [0.0, 30, 37, 43],
    [0.35, 94, 62, 40],
    [0.65, 196, 108, 44],
    [0.85, 233, 160, 60],
    [1.0, 255, 214, 120],
  ];
  let a = stops[0];
  let b = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i += 1) {
    if (t >= stops[i][0] && t <= stops[i + 1][0]) {
      a = stops[i];
      b = stops[i + 1];
      break;
    }
  }
  const span = b[0] - a[0] || 1;
  const k = (t - a[0]) / span;
  const r = Math.round(a[1] + (b[1] - a[1]) * k);
  const gg = Math.round(a[2] + (b[2] - a[2]) * k);
  const bl = Math.round(a[3] + (b[3] - a[3]) * k);
  return `rgb(${r},${gg},${bl})`;
}

/** Hexagon polygon points for a cell centred at (cx, cy) with radius r. */
export function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 6;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}