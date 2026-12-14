/**
 * Browser half of dsh-strata-dashboard.
 *
 * Lives in the sidebar foot (`sidebar.footer.action`, beside Settings). Everything is drawn with
 * DSH's own design tokens (`--dsw-alias-*`), so the widget follows the app's light and dark themes
 * instead of carrying its own palette: the label tokens are white-on-dark and near-black-on-light,
 * and the borders, fills and radii are the ones the rest of the UI uses.
 *
 * Cost: one poll for the whole widget (the panel reuses the pill's snapshot), a slower interval
 * while collapsed, no polling in a hidden tab, and backoff while no engine answers.
 */

const zh = () => /^zh/i.test((typeof navigator !== 'undefined' && navigator.language) || '');
const tx = (cn, en) => (zh() ? cn : en);

// Basalt palette: white surfaces, dark text, ember accent.
const T = {
  text: '#1A2026',
  sub: '#4A5560',
  dim: '#7E8993',
  bg: '#FFFFFF',
  bgSoft: '#F4F6F8',
  border: 'rgba(26,32,38,.12)',
  borderStrong: 'rgba(26,32,38,.20)',
  hover: 'rgba(26,32,38,.06)',
  track: 'rgba(26,32,38,.10)',
  radius: 'var(--dsw-radius-md, 10px)',
  radiusLg: 'var(--dsw-radius-lg, 12px)',
};

const GREEN = '#2E9E6B';
const CYAN = '#1E9BD1';
const AMBER = '#C77A18';
const RED = '#D0453B';
const GREY = '#7E8993';
const ACCENT = '#FF7A3D';

const tone = (v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return GREY;
  if (v >= 0.92) return RED;
  if (v >= 0.72) return AMBER;
  return GREEN;
};

function rate(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (v >= 10000) return `${Math.round(v / 100) / 10}k`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (v >= 100) return String(Math.round(v));
  return v.toFixed(1);
}

const gb = (bytes) => (typeof bytes === 'number' && Number.isFinite(bytes) ? (bytes / 1024 ** 3).toFixed(1) : '—');

/** MB/s -> automatic B/KB/MB/GB/TB per second: 1100 reads as "1.1 GB/s", not "1.1k MB/s".
 * Two decimals max, trailing zeros stripped, values >= 100 rounded to whole units. */
function rateUnits(mbs) {
  if (typeof mbs !== 'number' || !Number.isFinite(mbs)) return { value: '—', unit: '' };
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = Math.max(0, mbs) * 1024 * 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  const text = v >= 100 ? String(Math.round(v)) : String(parseFloat(v.toFixed(2)));
  return { value: text, unit: `${units[i]}/s` };
}

function Ring({ value, size = 56, stroke = 5, label, color }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  const text = label !== undefined ? label : typeof value === 'number' ? `${Math.round(v * 100)}` : '—';
  return React.createElement(
    'svg',
    { width: size, height: size, viewBox: `0 0 ${size} ${size}`, style: { display: 'block', flex: '0 0 auto' } },
    React.createElement('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: T.track, strokeWidth: stroke }),
    React.createElement('circle', {
      cx: size / 2, cy: size / 2, r, fill: 'none',
      stroke: color || CYAN, strokeWidth: stroke, strokeLinecap: 'round',
      strokeDasharray: `${c * v} ${c}`,
      transform: `rotate(-90 ${size / 2} ${size / 2})`,
      style: { transition: 'stroke-dasharray .4s ease' },
    }),
    React.createElement(
      'text',
      { x: '50%', y: '50%', dy: '0.35em', textAnchor: 'middle', fill: T.text, style: { fontSize: Math.round(size * (String(text).length > 3 ? 0.24 : 0.3)), fontWeight: 650, fontVariantNumeric: 'tabular-nums' } },
      text,
    ),
  );
}

/** Two arcs on one ring: the prompt being read (outer) and the reply being written (inner). */
function DualRing({ outer, inner, size = 46, stroke = 3.4, label }) {
  const clamp = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
  const v1 = clamp(outer);
  const v2 = clamp(inner);
  const r1 = (size - stroke) / 2;
  const r2 = Math.max(4, r1 - stroke - 2);
  const c1 = 2 * Math.PI * r1;
  const c2 = 2 * Math.PI * r2;
  const mid = size / 2;
  const arc = (r, c, v, color) =>
    React.createElement('circle', {
      cx: mid, cy: mid, r, fill: 'none',
      stroke: color, strokeWidth: stroke, strokeLinecap: 'round',
      strokeDasharray: `${c * v} ${c}`,
      transform: `rotate(-90 ${mid} ${mid})`,
      style: { transition: 'stroke-dasharray .4s ease' },
    });
  return React.createElement(
    'svg',
    { width: size, height: size, viewBox: `0 0 ${size} ${size}`, style: { display: 'block', flex: '0 0 auto' } },
    React.createElement('circle', { cx: mid, cy: mid, r: r1, fill: 'none', stroke: T.track, strokeWidth: stroke }),
    React.createElement('circle', { cx: mid, cy: mid, r: r2, fill: 'none', stroke: T.track, strokeWidth: stroke }),
    arc(r1, c1, v1, CYAN),
    arc(r2, c2, v2, AMBER),
    React.createElement(
      'text',
      { x: '50%', y: '50%', dy: '0.35em', textAnchor: 'middle', fill: T.text, style: { fontSize: Math.round(size * 0.28), fontWeight: 650, fontVariantNumeric: 'tabular-nums' } },
      label,
    ),
  );
}

function Bar({ value, color, height = 6 }) {
  const v = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return React.createElement(
    'div',
    { style: { height, borderRadius: height, background: T.track, overflow: 'hidden', flex: 1, minWidth: 24 } },
    React.createElement('div', {
      style: { width: `${v * 100}%`, height: '100%', borderRadius: height, background: color || tone(v), transition: 'width .35s ease, background .35s' },
    }),
  );
}

/* ------------------------------------------------------------ expert hot-grid (Basalt) */

/** Group experts into hexagon cells: mean/peak activity + residency tier per cell. */
function aggregateExperts(routed, tier, group) {
  const n = Array.isArray(routed) ? routed.length : 0;
  const g = Math.max(1, Math.min(group || 40, n || 1));
  const cells = [];
  for (let start = 0; start < n; start += g) {
    let sum = 0;
    let peak = 0;
    let count = 0;
    let tierSum = 0;
    let tierCount = 0;
    for (let i = start; i < Math.min(n, start + g); i += 1) {
      const r = typeof routed[i] === 'number' && Number.isFinite(routed[i]) ? routed[i] : 0;
      sum += r;
      if (r > peak) peak = r;
      count += 1;
      const t = Array.isArray(tier) ? tier[i] : undefined;
      if (typeof t === 'number' && Number.isFinite(t)) {
        tierSum += t;
        tierCount += 1;
      }
    }
    cells.push({ start, count, mean: count ? sum / count : 0, peak, tier: tierCount ? tierSum / tierCount : 0 });
  }
  return cells;
}

/** Stable colour ramp from engine activity: dark -> ember -> hot yellow. */
function heatColor(value, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || typeof max !== 'number' || !Number.isFinite(max) || max <= 0) return '#1E252B';
  const t = Math.max(0, Math.min(1, value / max));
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
  const g = Math.round(a[2] + (b[2] - a[2]) * k);
  const bl = Math.round(a[3] + (b[3] - a[3]) * k);
  return `rgb(${r},${g},${bl})`;
}

/** Hexagon polygon points centred at (cx, cy) with radius r. */
function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 6;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}

/**
 * The Basalt expert hot-grid. Larger hexagons than the reference (default 40 experts per cell) so the
 * map stays readable in a sidebar. `compact` renders a tiny thumbnail for the collapsed pill.
 */
function ExpertHeat({ snap, compact }) {
  const [ref, w] = usePixelWidth(compact ? 60 : 300);
  const routed = Array.isArray(snap?.expertRouted) ? snap.expertRouted : [];
  const tier = Array.isArray(snap?.expertTier) ? snap.expertTier : [];
  const group = compact ? 80 : 40;
  const cells = aggregateExperts(routed, tier, group);
  if (!cells.length) {
    return React.createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: compact ? 24 : 120, color: T.dim, fontSize: compact ? 8 : 10 } },
      tx('无专家数据', 'no expert data'),
    );
  }
  const max = Math.max(1, ...cells.map((c) => c.peak));
  const cols = compact ? 12 : 24;
  const rows = Math.ceil(cells.length / cols);
  const cell = compact ? 5 : 11;
  const gap = compact ? 1 : 2;
  const hexR = (cell - gap) / 2;
  const hexW = hexR * Math.sqrt(3);
  const hexH = hexR * 2;
  const stepX = hexW + gap;
  const stepY = (hexH * 3) / 4 + gap;
  const width = cols * stepX + hexW / 2;
  const height = rows * stepY + hexH / 4;
  const polys = cells.map((c, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = hexW / 2 + col * stepX + (row % 2 ? stepX / 2 : 0);
    const cy = hexH / 2 + row * stepY;
    const fill = heatColor(c.mean, max);
    const stroke = c.tier > 0 ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.35)';
    return React.createElement('polygon', {
      key: i,
      points: hexPoints(cx, cy, hexR),
      fill,
      stroke,
      strokeWidth: compact ? 0.4 : 0.6,
    });
  });
  return React.createElement(
    'div',
    { ref, style: { width: '100%', minWidth: 0 } },
    React.createElement(
      'svg',
      { viewBox: `0 0 ${width.toFixed(1)} ${height.toFixed(1)}`, preserveAspectRatio: 'xMidYMid meet', style: { display: 'block', width: '100%', height: compact ? 24 : 120 } },
      polys,
    ),
  );
}

/* ------------------------------------------------------------ layout sizing (S1–S3) */

/**
 * True pixel width of an element via ResizeObserver — the measurement every adaptive decision here
 * rides on (pure JS on purpose: container queries are absent from older embedded WebViews). Before
 * the first callback it returns `fallback`, so a failed observer degrades to the old behaviour.
 */
function usePixelWidth(fallback = 100) {
  const ref = React.useRef(null);
  const [width, setWidth] = React.useState(fallback);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect?.width ?? el.getBoundingClientRect().width);
      if (next > 0) setWidth((old) => (old === next ? old : next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * Layout tier from the widget's own width: compact < 300 (narrow sidebar), standard 300–420,
 * roomy > 420. `null` until measured — callers treat null as standard.
 */
function useLayoutSize(ref) {
  const [size, setSize] = React.useState(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const width = Math.round(entries[0]?.contentRect?.width ?? el.getBoundingClientRect().width);
      const tier = width < 300 ? 'compact' : width <= 420 ? 'standard' : 'roomy';
      setSize((old) => (old && old.width === width && old.tier === tier ? old : { width, tier }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * Single-curve sparkline. The viewBox tracks the element's measured pixel width (1:1), so the curve
 * never stretches when the sidebar resizes — the old fixed `0 0 100` box + preserveAspectRatio:none
 * distorted every polyline horizontally at any width other than 100px.
 */
function Spark({ data, color }) {
  const [ref, w] = usePixelWidth(100);
  const rows = Array.isArray(data) && data.length > 1 ? data : [0, 0];
  const top = Math.max(1, ...rows);
  const h = 18;
  const step = w / (rows.length - 1);
  const points = rows
    .map((v, i) => `${(i * step).toFixed(1)},${(h - Math.min(1, (v || 0) / top) * (h - 3) - 1.5).toFixed(1)}`)
    .join(' ');
  return React.createElement(
    'svg',
    { ref, viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', style: { display: 'block', width: '100%', height: 18, marginTop: 5 } },
    React.createElement('polyline', { points, fill: 'none', stroke: color, strokeWidth: 1.4, strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' }),
  );
}

/** Two curves on one chart, each scaled to its own maximum so both stay readable. Each curve gets a
 * soft translucent fill under it so overlapping lines stay distinguishable. ViewBox is 1:1 with the
 * measured pixel width (see Spark). */
function DualSpark({ a, b, colorA, colorB }) {
  const [ref, w] = usePixelWidth(100);
  const rowsA = Array.isArray(a) && a.length > 1 ? a : [0, 0];
  const rowsB = Array.isArray(b) && b.length > 1 ? b : [0, 0];
  const topA = Math.max(1, ...rowsA);
  const topB = Math.max(1, ...rowsB);
  const h = 22;
  const line = (rows, top) => {
    const step = w / (rows.length - 1);
    return rows
      .map((v, i) => `${(i * step).toFixed(1)},${(h - Math.min(1, (v || 0) / top) * (h - 3) - 1.5).toFixed(1)}`)
      .join(' ');
  };
  const area = (rows, top) => {
    const step = w / (rows.length - 1);
    const pts = rows.map((v, i) => `${(i * step).toFixed(1)},${(h - Math.min(1, (v || 0) / top) * (h - 3) - 1.5).toFixed(1)}`);
    return `0,${h} ${pts.join(' ')} ${w},${h}`;
  };
  return React.createElement(
    'svg',
    { ref, viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', style: { display: 'block', width: '100%', height: 22, marginTop: 5 } },
    React.createElement('polygon', { points: area(rowsA, topA), fill: colorA, opacity: 0.14 }),
    React.createElement('polygon', { points: area(rowsB, topB), fill: colorB, opacity: 0.14 }),
    React.createElement('polyline', { points: line(rowsA, topA), fill: 'none', stroke: colorA, strokeWidth: 1.4, strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' }),
    React.createElement('polyline', { points: line(rowsB, topB), fill: 'none', stroke: colorB, strokeWidth: 1.4, strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' }),
  );
}

/** A compact numeric metric card: label, big value, unit. No sparkline (user's request). */
function MetricCard({ label, value, unit, color }) {
  return React.createElement(
    'div',
    { style: { padding: '6px 8px', borderRadius: T.radius, border: `1px solid ${T.border}`, background: T.bgSoft, minWidth: 0 } },
    React.createElement('div', { style: { fontSize: 9, color: T.dim, letterSpacing: '.05em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, label),
    React.createElement(
      'div',
      { style: { display: 'flex', alignItems: 'baseline', gap: 3, fontVariantNumeric: 'tabular-nums', lineHeight: 1.15, whiteSpace: 'nowrap', overflow: 'hidden', marginTop: 2 } },
      React.createElement('span', { style: { fontSize: 15, fontWeight: 650, color: color || T.text } }, value),
      unit ? React.createElement('span', { style: { fontSize: 9, fontWeight: 400, color: T.dim } }, unit) : null,
    ),
  );
}

/** One poll for the widget: slower while collapsed, paused in a hidden tab, backed off when offline.
 * `paused` (user pressed the power button) stops ALL polling — the cheapest possible idle. */
function useSnapshot(interval, paused) {
  const [snap, setSnap] = React.useState(null);
  const [peak, setPeak] = React.useState(64); // longest reply seen: the reply ring's full scale
  const [history, setHistory] = React.useState({ decode: [], prefill: [], disk: [], pcie: [], ram: [], cpu: [], gpu: [], power: [] });

  const push = (list, value) => list.concat(typeof value === 'number' && Number.isFinite(value) ? value : 0).slice(-40);

  React.useEffect(() => {
    let alive = true;
    let timer = null;
    let misses = 0;

    const schedule = (ms) => {
      if (alive) timer = setTimeout(tick, ms);
    };

    const tick = async () => {
      if (paused) return schedule(3000); // wake-up probe only; no fetch, no history growth
      if (typeof document !== 'undefined' && document.hidden) return schedule(4000);
      try {
        const response = await fetch('/dsh-strata-dashboard/state', { cache: 'no-store' });
        const body = await response.json();
        if (!alive) return;
        setSnap(body);
        if (body && body.ok) {
          misses = 0;
          if (typeof body.generated === 'number' && body.generated > 0) setPeak((old) => Math.max(old, body.generated));
          setHistory((old) => ({
            decode: push(old.decode, body.decode),
            prefill: push(old.prefill, body.prefill),
            disk: push(old.disk, body.diskRead),
            pcie: push(old.pcie, body.pcieRx),
            ram: push(old.ram, body.ramUsed ? body.ramUsed / 1024 ** 3 : undefined),
            cpu: push(old.cpu, body.cpu),
            gpu: push(old.gpu, body.gpu?.util),
            power: push(old.power, body.gpu?.power),
          }));
          schedule(interval);
        } else {
          misses += 1;
          schedule(Math.min(15000, interval * Math.min(8, 2 ** misses)));
        }
      } catch {
        if (alive) setSnap({ at: new Date().toISOString(), ok: false });
        misses += 1;
        schedule(Math.min(15000, interval * Math.min(8, 2 ** misses)));
      }
    };

    tick();
    const wake = () => {
      if (!document.hidden && alive) {
        if (timer) clearTimeout(timer);
        tick();
      }
    };
    document.addEventListener('visibilitychange', wake);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [interval, paused]);

  return { snap, history, peak };
}

const divider = { height: 1, background: T.border, margin: '8px 0' };
const kvRow = { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, lineHeight: '15px', minWidth: 0 };

/** A key/value detail row. The value is the long part (e.g. `4,720/10,240 (46%)`), so when the
 * column gets narrow it is this value that ellipsises — never the whole panel. The full text stays
 * in the tooltip, and the label keeps its natural width. `tip` adds context to the tooltip. */
function kv(key, value, tip) {
  const text = typeof value === 'number' ? String(value) : value;
  return React.createElement(
    'div',
    { style: kvRow },
    React.createElement('span', { style: { color: T.dim, whiteSpace: 'nowrap', flex: '0 0 auto' } }, key),
    React.createElement(
      'span',
      {
        title: tip ? `${text} · ${tip}` : text,
        style: {
          color: T.sub, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
          overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 1 auto', textAlign: 'right',
        },
      },
      text,
    ),
  );
}

/**
 * Footer with engine-port switching (0.5.5): the live endpoint, a rescan button, and the ports the
 * host discovered — one click switches the dashboard to a discovered engine. When every configured
 * endpoint is dead but the scan found engines, an amber hint offers the first one directly. The
 * discovered list rides along with the regular /state poll (body.scanned), so this adds no traffic.
 */
function EnginePorts({ snap }) {
  const s = snap && snap.ok ? snap : null;
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const scanned = Array.isArray(snap?.scanned) ? snap.scanned : [];
  const activeUrl = s && s.url ? s.url : null;
  const age = snap?.at ? Math.max(0, Math.round((Date.now() - new Date(snap.at).getTime()) / 1000)) : null;

  const post = async (path, body) => {
    setBusy(true);
    try {
      await fetch(`/dsh-strata-dashboard/${path}`, {
        method: 'POST',
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      /* host unreachable — the next poll will tell */
    }
    setBusy(false);
  };
  const switchTo = (port) => {
    setOpen(false);
    void post('config', { endpoints: [{ id: port.kind || 'strata', label: port.label || port.kind, url: port.url }] }).then(() => post('probe'));
  };

  const iconBtn = {
    width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center',
    borderRadius: 4, border: 'none', background: 'transparent', color: T.dim,
    cursor: 'pointer', font: 'inherit', fontSize: 10, padding: 0, lineHeight: 1,
  };

  return React.createElement(
    'div',
    { style: { marginTop: 8, paddingTop: 6, borderTop: `1px solid ${T.border}`, minWidth: 0 } },
    React.createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 9, color: T.dim, minWidth: 0 } },
      React.createElement('i', { style: { width: 5, height: 5, borderRadius: 3, background: s ? GREEN : RED, flex: '0 0 auto' } }),
      React.createElement(
        'span',
        { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } },
        s ? `${s.label} · ${String(s.url || '').replace(/^https?:\/\//, '')}` : tx('没有引擎应答 /metrics', 'no engine answering /metrics'),
      ),
      snap?.autoSwitched ? React.createElement('span', { style: { color: GREEN, whiteSpace: 'nowrap', flex: '0 0 auto' } }, tx('已自动切换', 'auto-switched')) : null,
      React.createElement(
        'span',
        { style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 3, flex: '0 0 auto' } },
        age !== null ? React.createElement('span', { style: { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, `${age}s`) : null,
        React.createElement(
          'button',
          {
            type: 'button', title: tx('重新扫描引擎端口', 'rescan engine ports'), disabled: busy || Boolean(snap?.scanRunning),
            onClick: () => void post('scan'), style: { ...iconBtn, opacity: busy || snap?.scanRunning ? 0.4 : 1 },
          },
          snap?.scanRunning ? '…' : '⟳',
        ),
        scanned.length
          ? React.createElement(
              'button',
              { type: 'button', title: tx('切换引擎端口', 'switch engine port'), onClick: () => setOpen((v) => !v), style: iconBtn },
              open ? '▾' : '▴',
            )
          : null,
      ),
    ),
    !s && scanned.length
      ? React.createElement(
          'button',
          {
            type: 'button', onClick: () => switchTo(scanned[0]), disabled: busy,
            title: scanned[0].url,
            style: {
              marginTop: 4, width: '100%', display: 'flex', alignItems: 'center', gap: 5, padding: '3px 6px',
              borderRadius: 6, border: `1px solid ${AMBER}`, background: 'transparent', color: AMBER,
              fontSize: 9, cursor: 'pointer', font: 'inherit', textAlign: 'left', minWidth: 0,
            },
          },
          React.createElement('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            `⚡ ${tx('发现引擎', 'engine found')} :${scanned[0].port} ${scanned[0].label || ''} — ${tx('点击切换', 'click to switch')}`),
        )
      : null,
    open && scanned.length
      ? React.createElement(
          'div',
          { style: { marginTop: 4, display: 'flex', flexDirection: 'column', gap: 2 } },
          scanned.map((port) => {
            const active = port.url === activeUrl;
            return React.createElement(
              'button',
              {
                key: port.url, type: 'button', disabled: busy, title: port.url,
                onClick: () => (active ? undefined : switchTo(port)),
                style: {
                  display: 'flex', alignItems: 'center', gap: 6, padding: '3px 6px', borderRadius: 6,
                  border: `1px solid ${active ? T.borderStrong : T.border}`, background: active ? T.hover : 'transparent',
                  color: active ? T.text : T.sub, fontSize: 10, cursor: active ? 'default' : 'pointer',
                  font: 'inherit', textAlign: 'left', minWidth: 0, opacity: busy ? 0.5 : 1,
                },
              },
              React.createElement('span', { style: { fontVariantNumeric: 'tabular-nums', flex: '0 0 auto' } }, `:${port.port}`),
              React.createElement('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } }, port.label || port.kind),
              React.createElement('span', { style: { marginLeft: 'auto', color: active ? GREEN : T.dim, flex: '0 0 auto' } }, active ? '✓' : tx('切换', 'use')),
            );
          }),
        )
      : null,
  );
}

function Panel({ snap, history, peak, hub }) {
  const [modelShown, setModelShown] = React.useState(false);
  const s = snap && snap.ok ? snap : null;
  const gpu = (s && s.gpu) || {};
  const cards = Array.isArray(gpu.cards) ? gpu.cards : [];
  // how many routed experts are resident in VRAM, out of the model's total — shown as a percentage
  // only; the raw counts stay in the tooltip so the number is still reachable when it matters
  const slots = typeof s?.expertSlots === 'number' ? s.expertSlots : undefined;
  const expertsTotal = typeof s?.experts === 'number' ? s.experts : undefined;
  const residentPct = slots !== undefined && expertsTotal ? Math.round((100 * slots) / expertsTotal) : undefined;
  const residentText = residentPct !== undefined ? `${residentPct}%` : '—';
  const residentTip =
    residentPct !== undefined ? tx(`驻留 ${slots.toLocaleString('en-US')} / ${expertsTotal.toLocaleString('en-US')} 个专家`, `${slots.toLocaleString('en-US')} of ${expertsTotal.toLocaleString('en-US')} experts resident`) : '';
  // The reply arc: DSH asks for whatever is left of the context, so generated / max_tokens is always
  // ~0 (a 3k reply against a 670k cap). A normal turn is a few thousand tokens, so the arc is drawn
  // against an 8K soft budget and saturates at 100% for a longer one.
  const generated = typeof s?.generated === 'number' ? s.generated : undefined;
  const replyCap = Math.min(8192, typeof s?.maxTokens === 'number' && s.maxTokens > 0 ? s.maxTokens : 8192);
  const replyProgress = generated === undefined ? undefined : Math.min(1, generated / replyCap);
  // and how far the prompt read is: prompt_read / prompt_total, the outer arc while reading
  const reading = s?.state === 'reading';
  const prefillProgress = typeof s?.prefillProgress === 'number' ? s.prefillProgress : undefined;
  const activeProgress = reading ? prefillProgress : replyProgress;
  const dot = !s ? RED : s.state === 'generating' ? GREEN : s.state === 'reading' ? CYAN : AMBER;

  return React.createElement(
    'div',
    {
      style: {
        width: '100%', minWidth: 0, boxSizing: 'border-box', padding: '10px 12px 9px', borderRadius: T.radiusLg,
        border: `1px solid ${T.borderStrong}`, background: T.bg, color: T.text,
        boxShadow: '0 14px 38px rgba(0,0,0,.42)', fontSize: 12, lineHeight: 1.35,
      },
    },
    // S8: the model name stays hidden until the pointer enters the header row — pure React hover
    // state (no injected CSS), maxWidth collapse avoids reserving space while invisible.
    React.createElement(
      'div',
      {
        style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 },
        onMouseEnter: () => setModelShown(true),
        onMouseLeave: () => setModelShown(false),
      },
      React.createElement('i', { style: { width: 6, height: 6, borderRadius: 3, background: dot, flex: '0 0 auto' } }),
      React.createElement('span', { style: { fontSize: 12, fontWeight: 600, color: T.text, whiteSpace: 'nowrap' } }, tx('Strata 仪表盘', 'Strata dashboard')),
      React.createElement(
        'span',
        { style: { marginLeft: 'auto', fontSize: 10, color: T.dim, whiteSpace: 'nowrap' } },
        s ? s.state || (s.active ? 'idle' : 'off') : tx('未连接', 'offline'),
      ),
      s && s.model
        ? React.createElement(
            'span',
            {
              title: s.model,
              style: {
                fontSize: 10, color: T.dim, maxWidth: modelShown ? 140 : 0, opacity: modelShown ? 1 : 0,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                transition: 'max-width .12s, opacity .12s',
              },
            },
            s.model,
          )
        : null,
    ),

    cards.length <= 1
      ? React.createElement(
          'div',
          { style: { display: 'flex', gap: 10, alignItems: 'center' } },
          React.createElement(
            'div',
            { style: { display: 'flex', gap: 4, flex: '0 0 auto' } },
            React.createElement(
              'div',
              { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 } },
              React.createElement(Ring, { value: typeof gpu.util === 'number' ? gpu.util / 100 : undefined, size: 42, stroke: 4 }),
              React.createElement('span', { style: { fontSize: 8.5, color: T.dim, letterSpacing: '.05em' } }, 'GPU'),
            ),
            React.createElement(
              'div',
              { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 } },
              React.createElement(DualRing, {
                outer: reading ? prefillProgress : 1,
                inner: replyProgress,
                size: 46,
                label: typeof activeProgress === 'number' ? `${Math.round(activeProgress * 100)}` : '—',
              }),
              React.createElement('span', { style: { fontSize: 8.5, color: T.dim, letterSpacing: '.05em' } }, reading ? tx('预填', 'prefill') : tx('回复', 'reply')),
            ),
          ),
          React.createElement(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 } },
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 } }, React.createElement('span', { style: { width: 30, color: T.dim } }, 'VRAM'), React.createElement(Bar, { value: gpu.memUsed && gpu.memTotal ? gpu.memUsed / gpu.memTotal : undefined }), React.createElement('span', { style: { width: 64, textAlign: 'right', color: T.sub, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, `${gb(gpu.memUsed)}/${gb(gpu.memTotal)}G`)),
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 } }, React.createElement('span', { style: { width: 30, color: T.dim } }, 'KV'), React.createElement(Bar, { value: s?.kv }), React.createElement('span', { style: { width: 64, textAlign: 'right', color: T.sub, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, typeof s?.kv === 'number' ? `${Math.round(s.kv * 100)}%` : '—')),
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 } }, React.createElement('span', { style: { width: 30, color: T.dim } }, 'RAM'), React.createElement(Bar, { value: s?.ramTotal ? s.ramUsed / s.ramTotal : undefined }), React.createElement('span', { style: { width: 64, textAlign: 'right', color: T.sub, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, `${gb(s?.ramUsed)}/${gb(s?.ramTotal)}G`)),
          ),
        )
      : React.createElement(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
          React.createElement(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 9, color: T.dim, letterSpacing: '.05em' } },
            React.createElement('span', null, `${cards.length} × GPU`),
            React.createElement(DualRing, { outer: reading ? prefillProgress : 1, inner: replyProgress, size: 22, stroke: 2.2, label: typeof activeProgress === 'number' ? `${Math.round(activeProgress * 100)}` : '—' }),
            React.createElement('span', { style: { marginLeft: 'auto', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, `KV ${typeof s?.kv === 'number' ? Math.round(s.kv * 100) + '%' : '—'} · RAM ${gb(s?.ramUsed)}G`),
          ),
          cards.map((card) =>
            React.createElement(
              'div',
              { key: card.index, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 } },
              React.createElement('span', { style: { width: 34, color: T.dim, whiteSpace: 'nowrap' } }, `GPU${card.index}`),
              React.createElement(Bar, { value: typeof card.util === 'number' ? card.util / 100 : undefined }),
              React.createElement(
                'span',
                { style: { width: 96, textAlign: 'right', color: T.sub, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } },
                `${typeof card.util === 'number' ? Math.round(card.util) + '%' : '—'} · ${gb(card.memUsed)}G`,
              ),
            ),
          ),
        ),

    React.createElement('div', { style: divider }),

    // Basalt expert hot-grid: the main visual. Larger hexagons (40 experts/cell) than the reference.
    React.createElement(
      'div',
      { style: { padding: '6px 8px', borderRadius: T.radius, border: `1px solid ${T.border}`, background: T.bgSoft, minWidth: 0 } },
      React.createElement(
        'div',
        { style: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 } },
        React.createElement('span', { style: { fontSize: 10, color: T.dim, letterSpacing: '.05em' } }, tx('专家热点图', 'expert hot-grid')),
        React.createElement('span', { style: { marginLeft: 'auto', fontSize: 10, color: T.sub, fontVariantNumeric: 'tabular-nums' } }, residentText),
      ),
      React.createElement(ExpertHeat, { snap: s }),
      React.createElement(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', marginTop: 6, fontSize: 9, color: T.dim } },
        React.createElement('span', null, tx('每格 40 个专家', '40 experts per cell')),
        React.createElement('span', null, tx('颜色：更忙', 'colour: busier')),
      ),
    ),

    React.createElement('div', { style: divider }),

    // Numeric metric cards replace the old sparkline charts (user's request, 2026-12-13).
    React.createElement(
      'div',
      { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } },
      React.createElement(MetricCard, { label: tx('预填', 'prefill'), value: rate(s?.prefill), unit: 'tok/s', color: CYAN }),
      React.createElement(MetricCard, { label: tx('生成', 'decode'), value: rate(s?.decode), unit: 'tok/s', color: GREEN }),
      React.createElement(MetricCard, { label: 'CPU', value: typeof s?.cpu === 'number' ? String(Math.round(s.cpu)) : '—', unit: '%', color: ACCENT }),
      React.createElement(MetricCard, { label: 'RAM', value: gb(s?.ramUsed), unit: `/${gb(s?.ramTotal)}G`, color: '#60a5fa' }),
      React.createElement(MetricCard, { label: tx('硬盘读取', 'disk read'), value: rateUnits(s?.diskRead).value, unit: rateUnits(s?.diskRead).unit, color: AMBER }),
      React.createElement(MetricCard, { label: tx('PCIe 读取', 'PCIe read'), value: rateUnits(s?.pcieRx).value, unit: rateUnits(s?.pcieRx).unit, color: CYAN }),
    ),

    React.createElement('div', { style: divider }),

    React.createElement(
      'div',
      { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '3px 10px' } },
      kv('TTFT', typeof s?.ttft === 'number' ? `${s.ttft.toFixed(2)} s` : '—'),
      kv(tx('队列', 'queue'), `${s?.running ?? '—'} + ${s?.waiting ?? '—'}`),
      kv('MTP', typeof s?.mtp === 'number' ? `${Math.round(s.mtp * 100)}%` : '—'),
      kv(tx('专家命中', 'expert hit'), typeof s?.hitRate === 'number' ? `${Math.round(s.hitRate * 100)}%` : '—'),
      kv(tx('专家驻留', 'experts in VRAM'), residentText, residentTip),
      kv(
        tx('功耗/温度', 'power/temp'),
        `${gpu.power ? `${Math.round(gpu.power)} W` : '—'}${gpu.temp ? ` · ${Math.round(gpu.temp)}°` : ''}`,
        s?.powerLimit ? tx(`上限 ${Math.round(s.powerLimit)} W`, `limit ${Math.round(s.powerLimit)} W`) : '',
      ),
    ),

    hub && (hub.projects || hub.queue)
      ? React.createElement(
          React.Fragment,
          null,
          React.createElement('div', { style: divider }),
          React.createElement(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 } },
            React.createElement('span', { style: { fontSize: 9, color: T.dim, letterSpacing: '.05em' } }, tx('会话队列', 'session queue')),
            React.createElement('span', { style: { marginLeft: 'auto', fontSize: 9, color: T.dim } }, `${hub.counts?.running ?? 0} run · ${hub.counts?.waiting ?? 0} wait`),
          ),
          (hub.projects || [])
            .filter((project) => ['queued', 'needs-decision', 'error', 'running'].includes(project.status))
            .slice(0, 4)
            .map((project) =>
              React.createElement(
                'div',
                { key: project.id, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, padding: '1px 0', minWidth: 0 } },
                React.createElement('i', {
                  style: {
                    width: 5,
                    height: 5,
                    borderRadius: 3,
                    flex: '0 0 auto',
                    background:
                      project.status === 'running' ? GREEN
                        : project.status === 'queued' ? AMBER
                          : project.status === 'needs-decision' ? AMBER
                            : RED,
                  },
                }),
                React.createElement('span', { style: { color: T.sub, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, project.title),
                React.createElement('span', { style: { marginLeft: 'auto', color: T.dim, whiteSpace: 'nowrap' } }, project.status === 'running' ? tx('运行', 'run') : project.status === 'queued' ? tx('排队', 'queue') : project.status === 'needs-decision' ? tx('待决策', 'decide') : tx('出错', 'error')),
              ),
            ),
          !(hub.projects || []).some((project) => ['queued', 'needs-decision', 'error', 'running'].includes(project.status))
            ? React.createElement('div', { style: { fontSize: 9, color: T.dim } }, tx('没有活跃会话', 'no active session'))
            : null,
        )
      : null,

    React.createElement(EnginePorts, { snap }),
  );
}

/** Read the project hub's public state; absent hub simply hides the section. */
function useHub(interval, paused) {
  const [hub, setHub] = React.useState(null);
  React.useEffect(() => {
    let alive = true;
    let timer = null;
    const tick = async () => {
      if (paused) return schedule(interval);
      if (typeof document !== 'undefined' && document.hidden) {
        timer = setTimeout(tick, interval);
        return;
      }
      try {
        const response = await fetch('/dsh-project-hub/state', { cache: 'no-store' });
        if (response.ok && alive) setHub(await response.json());
      } catch {
        /* hub not installed */
      }
      if (alive) timer = setTimeout(tick, interval);
    };
    const schedule = (ms) => {
      if (alive) timer = setTimeout(tick, ms);
    };
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [interval, paused]);
  return hub;
}

const PAUSE_KEY = 'dsh-strata:paused';
const readPaused = () => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(PAUSE_KEY) === '1';
  } catch {
    return false;
  }
};
const writePaused = (on) => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(PAUSE_KEY, on ? '1' : '0');
  } catch {
    /* private mode — pause simply will not persist */
  }
};

function StrataWidget() {
  const [open, setOpen] = React.useState(false);
  const [paused, setPaused] = React.useState(readPaused);
  const rootRef = React.useRef(null);
  const { snap, history, peak } = useSnapshot(open ? 1200 : 2500, paused);
  const hub = useHub(open ? 4000 : 12000, paused);
  const size = useLayoutSize(rootRef);
  // Paused renders as "off": no stale numbers, hollow dot, dimmed pill (S7).
  const s = paused ? null : snap && snap.ok ? snap : null;
  const util = s && typeof s.gpu?.util === 'number' ? s.gpu.util / 100 : undefined;
  const cards = s && s.gpu && Array.isArray(s.gpu.cards) ? s.gpu.cards.length : 0;
  const dot = !s ? RED : s.state === 'generating' ? GREEN : s.state === 'reading' ? CYAN : AMBER;
  // The panel always opens on click — even in a collapsed (narrow) sidebar. It stays INSIDE the
  // sidebar column (absolute, left/right -2) at every width — the user's rule: adapt to the sidebar,
  // never spill over the workspace. The three charts stack vertically at every width (user's layout,
  // 2026-12-12), so each curve gets the full card width; narrow sidebars only collapse the long
  // titles (ellipsis) while values, rings and curves keep full size (S2/S3, revised 2026-12-12).
  const pillCompact = Boolean(size && size.width < 240);
  const expanded = open;

  React.useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return React.createElement(
    'div',
    { 'data-sd-root': '1', ref: rootRef, style: { position: 'relative', display: 'flex', flexDirection: 'column', gap: 6, width: '100%', minWidth: 0 } },
    expanded
      ? React.createElement(
          'div',
          {
            style: {
              position: 'absolute', left: -2, right: -2, bottom: 'calc(100% + 6px)', zIndex: 30,
              maxWidth: 'min(480px, calc(100vw - 16px))',
              maxHeight: '70vh', overflowY: 'auto', overflowX: 'hidden', boxSizing: 'border-box',
            },
          },
          React.createElement(Panel, { snap, history, peak, hub }),
        )
      : null,
    React.createElement(
      'div',
      { style: { position: 'relative', width: '100%' } },
      React.createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            if (paused) {
              setPaused(false);
              writePaused(false);
              setOpen(true);
              return;
            }
            setOpen((v) => !v);
          },
          title: paused
            ? tx('已暂停 — 点击加载', 'paused — click to load')
            : s
              ? `${s.label} · ${s.model || ''}\n${cards > 1 ? `${cards} GPUs · ` : ''}GPU ${typeof s.gpu?.util === 'number' ? Math.round(s.gpu.util) + '%' : '—'} · decode ${rate(s.decode)} tok/s · encode ${rate(s.prefill)} tok/s`
              : tx('Strata 仪表盘：没有引擎应答', 'Strata dashboard: no engine'),
          style: {
            display: 'flex', alignItems: 'center', gap: 7, height: 38, width: '100%',
            padding: '0 24px 0 8px', boxSizing: 'border-box', borderRadius: T.radius,
            border: `1px solid ${expanded ? T.borderStrong : T.border}`,
            background: expanded ? T.hover : 'transparent', color: T.sub,
            cursor: 'pointer', font: 'inherit', lineHeight: 1, textAlign: 'left',
            opacity: paused ? 0.45 : 1, transition: 'opacity .12s',
          },
        },
        // Collapsed thumbnail: a miniature expert hot-grid instead of the utilisation ring.
        React.createElement(
          'span',
          { style: { flex: '0 0 auto', width: 40, height: 24, display: 'block' } },
          React.createElement(ExpertHeat, { snap: s, compact: true }),
        ),
        React.createElement(
          'span',
          { style: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 } },
          React.createElement(
            'span',
            { style: { display: 'flex', alignItems: 'baseline', gap: 3 } },
            React.createElement('span', { style: { fontSize: 9, color: GREEN } }, '↓'),
            React.createElement('span', { style: { fontSize: 12, fontWeight: 650, color: T.text, fontVariantNumeric: 'tabular-nums' } }, rate(s?.decode)),
            React.createElement('span', { style: { fontSize: 8, color: T.dim } }, 'tok/s'),
          ),
          // Narrow sidebar (< 240px pill): the encode row is the first thing to go — decode alone
          // still answers "is it working", and the panel carries the full picture (S4).
          pillCompact
            ? null
            : React.createElement(
                'span',
                { style: { display: 'flex', alignItems: 'baseline', gap: 3 } },
                React.createElement('span', { style: { fontSize: 9, color: CYAN } }, '↑'),
                React.createElement('span', { style: { fontSize: 10, fontWeight: 600, color: CYAN, fontVariantNumeric: 'tabular-nums' } }, rate(s?.prefill)),
                React.createElement('span', { style: { fontSize: 8, color: T.dim } }, 'tok/s'),
              ),
        ),
        React.createElement(
          'span',
          { style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4, flex: '0 0 auto' } },
          cards > 1 ? React.createElement('span', { style: { fontSize: 8, color: T.dim, border: `1px solid ${T.border}`, borderRadius: 4, padding: '0 3px' } }, `×${cards}`) : null,
          React.createElement('i', {
            style: {
              width: 5, height: 5, borderRadius: 3,
              background: paused ? 'transparent' : dot,
              border: paused ? `1px solid ${GREY}` : 'none',
            },
          }),
          React.createElement('span', { style: { fontSize: 9, color: T.dim, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, typeof s?.gpu?.util === 'number' ? `${Math.round(s.gpu.util)}%` : ''),
        ),
      ),
      // S7 power button: control-level pause/resume (stops every poll), NOT a plugin uninstall —
      // real uninstall stays in Settings → Plugins. Persisted so a refresh keeps the choice.
      React.createElement(
        'button',
        {
          type: 'button',
          'aria-pressed': paused,
          title: paused ? tx('加载仪表盘', 'load dashboard') : tx('暂停仪表盘（停止轮询）', 'pause dashboard (stop polling)'),
          onClick: () => {
            const next = !paused;
            setPaused(next);
            writePaused(next);
            if (next) setOpen(false);
          },
          style: {
            position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)',
            width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center',
            borderRadius: 4, border: 'none', background: 'transparent',
            color: paused ? AMBER : T.dim, cursor: 'pointer', padding: 0, font: 'inherit', lineHeight: 1,
          },
        },
        React.createElement(
          'svg',
          { viewBox: '0 0 10 10', width: 10, height: 10, style: { display: 'block' } },
          React.createElement('path', { d: 'M5 0.9 V4.3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', fill: 'none' }),
          React.createElement('path', { d: 'M2.7 2.3 a3.3 3.3 0 1 0 4.6 0', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', fill: 'none' }),
        ),
      ),
    ),
  );
}

const inject = ['slots'];

function apply(ctx) {
  ctx.slots.inject('sidebar.footer.action', () =>
    ctx.slots.register(
      {
        name: 'sidebar.footer.action',
        id: 'strata-basalt',
        order: 90,
        label: () => tx('Strata 仪表盘', 'Strata dashboard'),
      },
      StrataWidget,
    ),
  );
}

exports.apply = apply;
exports.inject = inject;
