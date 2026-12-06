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

const T = {
  text: 'var(--dsw-alias-label-primary, #ffffff)',
  sub: 'var(--dsw-alias-label-secondary, #c9d0da)',
  dim: 'var(--dsw-alias-label-tertiary, #98a2b3)',
  bg: 'var(--dsw-alias-bg-layer-2, #1c1f24)',
  bgSoft: 'var(--dsw-alias-bg-layer-1, #23262c)',
  border: 'var(--dsw-alias-border-l1, rgba(255,255,255,.10))',
  borderStrong: 'var(--dsw-alias-border-l2, rgba(255,255,255,.16))',
  hover: 'var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,.07))',
  track: 'var(--dsw-alias-fill-l2, rgba(255,255,255,.10))',
  radius: 'var(--dsw-radius-md, 10px)',
  radiusLg: 'var(--dsw-radius-lg, 12px)',
};

const GREEN = '#34d399';
const CYAN = '#22d3ee';
const AMBER = '#fbbf24';
const RED = '#f87171';
const GREY = '#7c8794';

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

function Spark({ data, color }) {
  const rows = Array.isArray(data) && data.length > 1 ? data : [0, 0];
  const top = Math.max(1, ...rows);
  const w = 100;
  const h = 18;
  const step = w / (rows.length - 1);
  const points = rows
    .map((v, i) => `${(i * step).toFixed(1)},${(h - Math.min(1, (v || 0) / top) * (h - 3) - 1.5).toFixed(1)}`)
    .join(' ');
  return React.createElement(
    'svg',
    { viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', style: { display: 'block', width: '100%', height: 18, marginTop: 5 } },
    React.createElement('polyline', { points, fill: 'none', stroke: color, strokeWidth: 1.4, strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' }),
  );
}

/** One poll for the widget: slower while collapsed, paused in a hidden tab, backed off when offline. */
function useSnapshot(interval) {
  const [snap, setSnap] = React.useState(null);
  const [peak, setPeak] = React.useState(64); // longest reply seen: the reply ring's full scale
  const [history, setHistory] = React.useState({ decode: [], prefill: [], disk: [], pcie: [], ram: [], cpu: [] });

  const push = (list, value) => list.concat(typeof value === 'number' && Number.isFinite(value) ? value : 0).slice(-40);

  React.useEffect(() => {
    let alive = true;
    let timer = null;
    let misses = 0;

    const schedule = (ms) => {
      if (alive) timer = setTimeout(tick, ms);
    };

    const tick = async () => {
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
  }, [interval]);

  return { snap, history, peak };
}

const divider = { height: 1, background: T.border, margin: '8px 0' };
const kvRow = { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, lineHeight: '15px' };

/** A small I/O cell: title, current value, and the last 40 samples as a line. */
function Mini({ label, value, unit, data, color }) {
  return React.createElement(
    'div',
    { style: { padding: '5px 7px 3px', borderRadius: T.radius, border: `1px solid ${T.border}`, background: T.bgSoft, minWidth: 0 } },
    React.createElement('div', { style: { fontSize: 8.5, color: T.dim, letterSpacing: '.04em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, label),
    React.createElement(
      'div',
      { style: { fontSize: 13, fontWeight: 650, color, fontVariantNumeric: 'tabular-nums', lineHeight: 1.25 } },
      value,
      React.createElement('span', { style: { fontSize: 8, fontWeight: 400, color: T.dim, marginLeft: 2 } }, unit),
    ),
    React.createElement(Spark, { data, color }),
  );
}

function Panel({ snap, history, peak }) {
  const s = snap && snap.ok ? snap : null;
  const gpu = (s && s.gpu) || {};
  const cards = Array.isArray(gpu.cards) ? gpu.cards : [];
  const age = snap?.at ? Math.max(0, Math.round((Date.now() - new Date(snap.at).getTime()) / 1000)) : null;
  // how many routed experts are resident in VRAM, out of the model's total
  const slots = typeof s?.expertSlots === 'number' ? s.expertSlots : undefined;
  const expertsTotal = typeof s?.experts === 'number' ? s.experts : undefined;
  const residentText =
    slots !== undefined && expertsTotal
      ? `${slots.toLocaleString('en-US')}/${expertsTotal.toLocaleString('en-US')} (${Math.round((100 * slots) / expertsTotal)}%)`
      : '—';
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

  const kv = (k, v) =>
    React.createElement(
      'div',
      { style: kvRow },
      React.createElement('span', { style: { color: T.dim, whiteSpace: 'nowrap' } }, k),
      React.createElement('span', { style: { color: T.sub, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, v),
    );

  return React.createElement(
    'div',
    {
      style: {
        width: '100%', minWidth: 236, boxSizing: 'border-box', padding: '10px 12px 9px', borderRadius: T.radiusLg,
        border: `1px solid ${T.borderStrong}`, background: T.bg, color: T.text,
        boxShadow: '0 14px 38px rgba(0,0,0,.42)', fontSize: 12, lineHeight: 1.35,
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 } },
      React.createElement('i', { style: { width: 6, height: 6, borderRadius: 3, background: dot, flex: '0 0 auto' } }),
      React.createElement('span', { style: { fontSize: 12, fontWeight: 600, color: T.text } }, tx('Strata 仪表盘', 'Strata dashboard')),
      React.createElement(
        'span',
        { style: { marginLeft: 'auto', fontSize: 10, color: T.dim } },
        s ? s.state || (s.active ? 'idle' : 'off') : tx('未连接', 'offline'),
      ),
      s && s.model ? React.createElement('span', { style: { fontSize: 10, color: T.dim, maxWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s.model) : null,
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
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 } }, React.createElement('span', { style: { width: 30, color: T.dim } }, 'VRAM'), React.createElement(Bar, { value: gpu.memUsed && gpu.memTotal ? gpu.memUsed / gpu.memTotal : undefined }), React.createElement('span', { style: { width: 64, textAlign: 'right', color: T.sub, fontVariantNumeric: 'tabular-nums' } }, `${gb(gpu.memUsed)}/${gb(gpu.memTotal)}G`)),
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 } }, React.createElement('span', { style: { width: 30, color: T.dim } }, 'KV'), React.createElement(Bar, { value: s?.kv }), React.createElement('span', { style: { width: 64, textAlign: 'right', color: T.sub, fontVariantNumeric: 'tabular-nums' } }, typeof s?.kv === 'number' ? `${Math.round(s.kv * 100)}%` : '—')),
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 } }, React.createElement('span', { style: { width: 30, color: T.dim } }, 'RAM'), React.createElement(Bar, { value: s?.ramTotal ? s.ramUsed / s.ramTotal : undefined }), React.createElement('span', { style: { width: 64, textAlign: 'right', color: T.sub, fontVariantNumeric: 'tabular-nums' } }, `${gb(s?.ramUsed)}/${gb(s?.ramTotal)}G`)),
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
            React.createElement('span', { style: { marginLeft: 'auto' } }, `KV ${typeof s?.kv === 'number' ? Math.round(s.kv * 100) + '%' : '—'} · RAM ${gb(s?.ramUsed)}G`),
          ),
          cards.map((card) =>
            React.createElement(
              'div',
              { key: card.index, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 } },
              React.createElement('span', { style: { width: 34, color: T.dim, whiteSpace: 'nowrap' } }, `GPU${card.index}`),
              React.createElement(Bar, { value: typeof card.util === 'number' ? card.util / 100 : undefined }),
              React.createElement(
                'span',
                { style: { width: 96, textAlign: 'right', color: T.sub, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } },
                `${typeof card.util === 'number' ? Math.round(card.util) + '%' : '—'} · ${gb(card.memUsed)}G`,
              ),
            ),
          ),
        ),

    React.createElement('div', { style: divider }),

    React.createElement(
      'div',
      { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } },
      React.createElement(
        'div',
        { style: { padding: '6px 8px 5px', borderRadius: T.radius, border: `1px solid ${T.border}`, background: T.bgSoft, minWidth: 0 } },
        React.createElement('div', { style: { fontSize: 9, color: T.dim, letterSpacing: '.05em' } }, tx('预填 ENCODE', 'ENCODE prefill')),
        React.createElement('div', { style: { fontSize: 16, fontWeight: 650, color: CYAN, fontVariantNumeric: 'tabular-nums', lineHeight: 1.15 } }, rate(s?.prefill), React.createElement('span', { style: { fontSize: 9, fontWeight: 400, color: T.dim, marginLeft: 3 } }, 'tok/s')),
        React.createElement(Spark, { data: history.prefill, color: CYAN }),
      ),
      React.createElement(
        'div',
        { style: { padding: '6px 8px 5px', borderRadius: T.radius, border: `1px solid ${T.border}`, background: T.bgSoft, minWidth: 0 } },
        React.createElement('div', { style: { fontSize: 9, color: T.dim, letterSpacing: '.05em' } }, tx('生成 DECODE', 'DECODE generate')),
        React.createElement('div', { style: { fontSize: 16, fontWeight: 650, color: GREEN, fontVariantNumeric: 'tabular-nums', lineHeight: 1.15 } }, rate(s?.decode), React.createElement('span', { style: { fontSize: 9, fontWeight: 400, color: T.dim, marginLeft: 3 } }, 'tok/s')),
        React.createElement(Spark, { data: history.decode, color: GREEN }),
      ),
    ),

    React.createElement('div', { style: divider }),

    React.createElement(
      'div',
      { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 } },
      React.createElement(Mini, {
        label: tx('磁盘读 DISK', 'DISK read'),
        value: typeof s?.diskRead === 'number' ? (s.diskRead >= 1024 ? (s.diskRead / 1024).toFixed(1) : s.diskRead.toFixed(1)) : '—',
        unit: typeof s?.diskRead === 'number' && s.diskRead >= 1024 ? 'GB/s' : 'MB/s',
        data: history.disk,
        color: '#a78bfa',
      }),
      React.createElement(Mini, {
        label: 'PCIE RX',
        value: typeof s?.pcieRx === 'number' ? (s.pcieRx >= 1024 ? (s.pcieRx / 1024).toFixed(1) : s.pcieRx.toFixed(1)) : '—',
        unit: typeof s?.pcieRx === 'number' && s.pcieRx >= 1024 ? 'GB/s' : 'MB/s',
        data: history.pcie,
        color: AMBER,
      }),
      React.createElement(Mini, {
        label: tx('内存 RAM', 'RAM in use'),
        value: gb(s?.ramUsed),
        unit: `/${gb(s?.ramTotal)}G`,
        data: history.ram,
        color: '#60a5fa',
      }),
      React.createElement(Mini, {
        label: 'CPU',
        value: typeof s?.cpu === 'number' ? String(Math.round(s.cpu)) : '—',
        unit: '%',
        data: history.cpu,
        color: GREEN,
      }),
    ),

    React.createElement('div', { style: divider }),

    React.createElement(
      'div',
      { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '3px 10px' } },
      kv('TTFT', typeof s?.ttft === 'number' ? `${s.ttft.toFixed(2)} s` : '—'),
      kv(tx('队列', 'queue'), `${s?.running ?? '—'} + ${s?.waiting ?? '—'}`),
      kv('MTP', typeof s?.mtp === 'number' ? `${Math.round(s.mtp * 100)}%` : '—'),
      kv(tx('专家命中', 'expert hit'), typeof s?.hitRate === 'number' ? `${Math.round(s.hitRate * 100)}%` : '—'),
      kv(tx('专家驻留', 'experts in VRAM'), residentText),
      kv(tx('功耗/温度', 'power/temp'), `${gpu.power ? `${Math.round(gpu.power)} W` : '—'}${gpu.temp ? ` · ${Math.round(gpu.temp)}°` : ''}`),
    ),

    React.createElement(
      'div',
      { style: { marginTop: 8, paddingTop: 6, borderTop: `1px solid ${T.border}`, display: 'flex', alignItems: 'center', gap: 6, fontSize: 9, color: T.dim, minWidth: 0 } },
      React.createElement('i', { style: { width: 5, height: 5, borderRadius: 3, background: s ? GREEN : RED, flex: '0 0 auto' } }),
      React.createElement('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s ? `${s.label} · ${String(s.url || '').replace(/^https?:\/\//, '')}` : tx('没有引擎应答 /metrics', 'no engine answering /metrics')),
      age !== null ? React.createElement('span', { style: { marginLeft: 'auto', whiteSpace: 'nowrap' } }, `${age}s`) : null,
    ),
  );
}

function StrataWidget({ wide }) {
  const [open, setOpen] = React.useState(false);
  const { snap, history, peak } = useSnapshot(open ? 1200 : 2500);
  const s = snap && snap.ok ? snap : null;
  const util = s && typeof s.gpu?.util === 'number' ? s.gpu.util / 100 : undefined;
  const cards = s && s.gpu && Array.isArray(s.gpu.cards) ? s.gpu.cards.length : 0;
  const dot = !s ? RED : s.state === 'generating' ? GREEN : s.state === 'reading' ? CYAN : AMBER;
  const expanded = open && wide !== false;

  return React.createElement(
    'div',
    { 'data-sd-root': '1', style: { position: 'relative', display: 'flex', flexDirection: 'column', gap: 6, width: '100%', minWidth: 0 } },
    expanded
      ? React.createElement('div', { style: { position: 'absolute', left: -2, right: -2, bottom: 'calc(100% + 6px)', zIndex: 30, maxHeight: '70vh', overflowY: 'auto', overflowX: 'hidden' } }, React.createElement(Panel, { snap, history, peak }))
      : null,
    React.createElement(
      'button',
      {
        type: 'button',
        onClick: () => setOpen((v) => !v),
        title: s
          ? `${s.label} · ${s.model || ''}\n${cards > 1 ? `${cards} GPUs · ` : ''}GPU ${typeof s.gpu?.util === 'number' ? Math.round(s.gpu.util) + '%' : '—'} · decode ${rate(s.decode)} tok/s · encode ${rate(s.prefill)} tok/s`
          : tx('Strata 仪表盘：没有引擎应答', 'Strata dashboard: no engine'),
        style: {
          display: 'flex', alignItems: 'center', gap: 7, height: 38, width: '100%',
          padding: '0 8px', boxSizing: 'border-box', borderRadius: T.radius,
          border: `1px solid ${expanded ? T.borderStrong : T.border}`,
          background: expanded ? T.hover : 'transparent', color: T.sub,
          cursor: 'pointer', font: 'inherit', lineHeight: 1, textAlign: 'left',
        },
      },
      React.createElement(Ring, { value: util, size: 24, stroke: 2.6 }),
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
        React.createElement(
          'span',
          { style: { display: 'flex', alignItems: 'baseline', gap: 3 } },
          React.createElement('span', { style: { fontSize: 9, color: CYAN } }, '↑'),
          React.createElement('span', { style: { fontSize: 10, fontWeight: 600, color: CYAN, fontVariantNumeric: 'tabular-nums' } }, rate(s?.prefill)),
          React.createElement('span', { style: { fontSize: 8, color: T.dim } }, 'tok/s'),
        ),
      ),
      React.createElement(
        'span',
        { style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 } },
        cards > 1 ? React.createElement('span', { style: { fontSize: 8, color: T.dim, border: `1px solid ${T.border}`, borderRadius: 4, padding: '0 3px' } }, `×${cards}`) : null,
        React.createElement('i', { style: { width: 5, height: 5, borderRadius: 3, background: dot } }),
        React.createElement('span', { style: { fontSize: 9, color: T.dim, fontVariantNumeric: 'tabular-nums' } }, typeof s?.gpu?.util === 'number' ? `${Math.round(s.gpu.util)}%` : ''),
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
        id: 'strata-dashboard',
        order: 90,
        label: () => tx('Strata 仪表盘', 'Strata dashboard'),
      },
      StrataWidget,
    ),
  );
}

exports.apply = apply;
exports.inject = inject;
