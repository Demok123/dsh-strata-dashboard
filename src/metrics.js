/**
 * Prometheus text -> one flat, rounded snapshot.
 *
 * Strata's /metrics speaks vLLM's names (`vllm:prompt_tokens_total`, ...) plus its own facts under
 * `strata:` (`strata:live_tok_s`, `strata:live_prefill_tok_s_mean`, `strata:gpu_util`, ...).
 * vLLM and SGLang answer the same way, so one parser covers all three and a missing name is simply
 * absent (`undefined`), never 0.
 */

const LINE = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+(\S+)\s*$/;
const LABEL = /([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*"((?:[^"\\]|\\.)*)"/g;

/** `a="b",c="d"` -> { a: 'b', c: 'd' }; escaped characters are unescaped. */
function parseLabels(raw) {
  const out = {};
  if (!raw) return out;
  LABEL.lastIndex = 0;
  let m;
  while ((m = LABEL.exec(raw)) !== null) out[m[1]] = m[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  return out;
}

/** Map<metricName, Array<{ labels, value }>>. Comments and unparsable lines are skipped. */
export function parsePrometheus(text) {
  const out = new Map();
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.charCodeAt(0) === 35) continue; // '#'
    const m = LINE.exec(line);
    if (!m) continue;
    const value = Number(m[3]);
    if (!Number.isFinite(value)) continue;
    const rows = out.get(m[1]);
    if (rows) rows.push({ labels: parseLabels(m[2]), value });
    else out.set(m[1], [{ labels: parseLabels(m[2]), value }]);
  }
  return out;
}

const first = (map, name) => (map.get(name) || [])[0];
const one = (map, name) => {
  const row = first(map, name);
  return row ? row.value : undefined;
};
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const round = (v, d = 2) => (v === undefined ? undefined : Math.round(v * 10 ** d) / 10 ** d);

/** A histogram's mean from its `_sum` / `_count` pair (seconds). */
function meanOf(map, name) {
  const sum = one(map, `${name}_sum`);
  const count = one(map, `${name}_count`);
  return sum !== undefined && count ? sum / count : undefined;
}

/**
 * Every GPU the engine reports, joined by its `gpu` label. Strata labels each sample with the card
 * index (`gpu="0"`), so a multi-card box yields one row per card instead of the first only.
 */
function gpusOf(map) {
  const byIndex = new Map();
  const take = (name, field, convert) => {
    for (const row of map.get(name) || []) {
      const index = row.labels.gpu ?? '0';
      const entry = byIndex.get(index) || { index: String(index) };
      const value = num(row.value);
      if (value !== undefined) entry[field] = convert ? convert(value) : value;
      byIndex.set(index, entry);
    }
  };
  take('strata:gpu_util', 'util', (v) => round(v, 1));
  take('strata:gpu_mem_used_bytes', 'memUsed');
  take('strata:gpu_mem_total_bytes', 'memTotal');
  take('strata:gpu_temp_celsius', 'temp', (v) => round(v, 1));
  take('strata:gpu_power_watts', 'power', (v) => round(v, 1));
  return [...byIndex.values()].sort((a, b) => Number(a.index) - Number(b.index));
}

/**
 * One scrape -> what the panel draws. Fields the engine does not report stay `undefined` so the UI
 * can dim them instead of printing a false zero.
 */
export function summarize(map) {
  const gpus = gpusOf(map);
  const memUsed = gpus.reduce((sum, g) => sum + (g.memUsed || 0), 0) || undefined;
  const memTotal = gpus.reduce((sum, g) => sum + (g.memTotal || 0), 0) || undefined;
  const util = gpus.length ? round(gpus.reduce((sum, g) => sum + (g.util || 0), 0) / gpus.length, 1) : undefined;
  const power = gpus.length ? round(gpus.reduce((sum, g) => sum + (g.power || 0), 0), 1) : undefined;

  const draft = one(map, 'vllm:spec_decode_num_draft_tokens_total');
  const accept = one(map, 'vllm:spec_decode_num_accepted_tokens_total');
  const kvRaw = one(map, 'vllm:kv_cache_usage_perc') ?? one(map, 'sglang:token_usage');
  const stateRows = map.get('strata:live_state') || [];

  return {
    model:
      first(map, 'vllm:num_requests_running')?.labels.model_name ||
      first(map, 'strata:live_tok_s')?.labels.model_name ||
      undefined,
    state: stateRows.find((r) => r.value === 1)?.labels.state,
    running: num(one(map, 'vllm:num_requests_running')),
    waiting: num(one(map, 'vllm:num_requests_waiting')),
    kv: kvRaw === undefined ? undefined : round(Math.min(1, Math.max(0, kvRaw)), 3),
    gpu: {
      count: gpus.length || undefined,
      util,
      memUsed,
      memTotal,
      temp: gpus.length === 1 ? gpus[0].temp : undefined,
      power,
      cards: gpus,
    },
    cpu: num(one(map, 'strata:cpu')),
    ramUsed: num(one(map, 'strata:ram_used_bytes')),
    ramTotal: num(one(map, 'strata:ram_total_bytes')),
    prefill: num(one(map, 'strata:live_prefill_tok_s_mean')) ?? num(one(map, 'vllm:avg_prompt_throughput_toks_per_s')),
    decode:
      num(one(map, 'strata:live_tok_s')) ??
      num(one(map, 'vllm:avg_generation_throughput_toks_per_s')) ??
      num(one(map, 'sglang:gen_throughput')),
    lastDecode: num(one(map, 'strata:last_decode_tok_s')),
    ttft: num(meanOf(map, 'vllm:time_to_first_token_seconds')) ?? num(one(map, 'sglang:time_to_first_token_seconds')),
    itl: num(meanOf(map, 'vllm:inter_token_latency_seconds')),
    hitRate: num(one(map, 'strata:last_hit_rate')),
    mtp: draft === undefined || accept === undefined || !draft ? undefined : round(Math.min(1, accept / draft), 3),
    promptTokens: num(one(map, 'vllm:prompt_tokens_total')),
    genTokens: num(one(map, 'vllm:generation_tokens_total')),
    context: num(one(map, 'strata:engine_max_context')),
    powerLimit: undefined,
    pcieBottleneck: undefined,
    hardwareStatic: undefined,
    cacheRequests: undefined,
    cacheRequestsReused: undefined,
    cacheReusedTokens: undefined,
    cachePromptTokens: undefined,
  };
}

/** One endpoint: GET <url>/metrics with a hard timeout; never throws. */
export async function readEndpoint(endpoint, timeoutMs = 1200) {
  const base = String(endpoint.url || '').replace(/\/+$/, '');
  const started = Date.now();
  // Strata answers its own JSON at ?json=1 (it carries disk and PCIe throughput, which the
  // Prometheus text does not); vLLM and SGLang answer Prometheus text, so try JSON first and
  // fall back to the text parser when the body is not the engine's JSON.
  try {
    const response = await fetch(`${base}/metrics?json=1`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (response.ok) {
      const text = await response.text();
      if (text.startsWith('{')) {
        const body = JSON.parse(text);
        if (body && body.hardware) {
          return { ok: true, id: endpoint.id, label: endpoint.label, url: base, ms: Date.now() - started, ...summarizeJson(body) };
        }
      }
      const map = parsePrometheus(text);
      if (map.size) return { ok: true, id: endpoint.id, label: endpoint.label, url: base, ms: Date.now() - started, ...summarize(map) };
    }
    if (!response.ok) return { ok: false, id: endpoint.id, label: endpoint.label, url: base, error: `HTTP ${response.status}`, ms: Date.now() - started };
  } catch {
    /* fall through to the text endpoint (or the error below) */
  }
  try {
    const response = await fetch(`${base}/metrics`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'text/plain' },
    });
    if (!response.ok) return { ok: false, id: endpoint.id, label: endpoint.label, url: base, error: `HTTP ${response.status}`, ms: Date.now() - started };
    return { ok: true, id: endpoint.id, label: endpoint.label, url: base, ms: Date.now() - started, ...summarize(parsePrometheus(await response.text())) };
  } catch (error) {
    const reason = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : error?.cause?.code || 'unreachable';
    return { ok: false, id: endpoint.id, label: endpoint.label, url: base, error: reason, ms: Date.now() - started };
  }
}

/**
 * Strata's own `/metrics?json=1` body -> the same flat snapshot. It is the only source that
 * carries the storage and PCIe throughput (`hardware.disk_read_mb`, `hardware.gpu_pcie_rx_mb`),
 * which is what the I/O charts draw.
 */
export function summarizeJson(body) {
  const engine = body.engine || {};
  const live = body.live || {};
  const totals = body.totals || {};
  const hw = body.hardware || {};
  const last = Array.isArray(body.requests) && body.requests.length ? body.requests[0] : {};
  const expertsMap = body.experts_map && typeof body.experts_map === 'object' ? body.experts_map : {};

  const cards = Array.isArray(hw.gpus) && hw.gpus.length
    ? hw.gpus.map((g, i) => ({
        index: String(g.index ?? i),
        util: num(g.util),
        memUsed: num(g.mem_used),
        memTotal: num(g.mem_total),
        temp: num(g.temp),
        power: num(g.power),
      }))
    : hw.gpu_util === undefined
      ? []
      : [{ index: '0', util: num(hw.gpu_util), memUsed: num(hw.gpu_mem_used), memTotal: num(hw.gpu_mem_total), temp: num(hw.gpu_temp), power: num(hw.gpu_power) }];

  const util = cards.length ? round(cards.reduce((s, c) => s + (c.util || 0), 0) / cards.length, 1) : undefined;
  const draft = num(totals.drafts_offered);
  const accept = num(totals.drafts_accepted);
  // the JSON has no kv_cache_usage_perc: it is the running request's share of the context, the
  // same number the Prometheus form reports (`live.prompt_tokens + live.generated` over `max_context`)
  const busy = live.state === 'reading' || live.state === 'generating';
  const used = busy ? (num(live.prompt_tokens) || 0) + (num(live.generated) || 0) : 0;
  const context = num(engine.max_context);

  return {
    model: engine.model,
    state: live.state,
    running: num(live.running) ?? num(live.queued),
    waiting: num(live.waiting) ?? num(live.queued),
    kv: context ? round(Math.min(1, used / context), 3) : undefined,
    gpu: {
      count: cards.length || undefined,
      util,
      memUsed: cards.reduce((s, c) => s + (c.memUsed || 0), 0) || undefined,
      memTotal: cards.reduce((s, c) => s + (c.memTotal || 0), 0) || undefined,
      temp: cards.length === 1 ? cards[0].temp : undefined,
      power: cards.reduce((s, c) => s + (c.power || 0), 0) || undefined,
      cards,
    },
    cpu: num(hw.cpu),
    ramUsed: num(hw.ram_used),
    ramTotal: num(hw.ram_total),    diskRead: num(hw.disk_read_mb),
    diskWrite: num(hw.disk_write_mb),
    pcieRx: num(hw.gpu_pcie_rx_mb),
    pcieTx: num(hw.gpu_pcie_tx_mb),
    powerLimit: num(hw.gpu_power_limit),
    pcieBottleneck: hw.gpu_pcie_bottleneck && typeof hw.gpu_pcie_bottleneck === 'object' ? hw.gpu_pcie_bottleneck : undefined,
    prefill: num(live.prefill_tok_s_mean),
    decode: num(live.tok_s) ?? num(hw.tok_s),
    // the running reply: tokens written, its own cap, and the share of that cap already written
    // (same formula Strata's own page uses for its progress bar)
    generated: num(live.generated),
    maxTokens: num(live.max_tokens),
    progress:
      num(live.max_tokens) > 0 && num(live.generated) !== undefined
        ? round(Math.min(1, num(live.generated) / num(live.max_tokens)), 4)
        : undefined,
    // the prompt being read, for the outer arc while the engine is in `reading`
    promptRead: num(live.prompt_read),
    promptTotal: num(live.prompt_total),
    prefillProgress:
      num(live.prompt_total) > 0 && num(live.prompt_read) !== undefined
        ? round(Math.min(1, num(live.prompt_read) / num(live.prompt_total)), 4)
        : undefined,
    lastDecode: num(last.decode_tok_s),
    ttft: num(last.first_engine_token_s),
    hitRate: num(last.hit_rate),
    mtp: draft === undefined || accept === undefined || !draft ? undefined : round(Math.min(1, accept / draft), 3),
    promptTokens: num(totals.prompt_tokens),
    genTokens: num(totals.output_tokens),
    context: num(engine.max_context),
    // how many routed experts are resident in VRAM out of the model's total
    expertSlots: num(engine.expert_slots),
    experts: num(engine.experts),
    // the per-expert activity map the Basalt hot-grid draws from
    expertTotal: num(expertsMap.total) ?? num(engine.expert_total),
    expertRouted: Array.isArray(expertsMap.routed) ? expertsMap.routed : undefined,
    expertTier: Array.isArray(expertsMap.tier) ? expertsMap.tier : undefined,
    expertWindowS: num(expertsMap.window_s),
    // what the machine is (for titles/tooltips); Strata-only, absent for vLLM/SGLang
    hardwareStatic: body.hardware_static && typeof body.hardware_static === 'object' ? body.hardware_static : undefined,
    // prefix-cache counters: requests_reused / requests, reused_tokens / prompt_tokens
    cacheRequests: num(body.conversation_cache?.requests),
    cacheRequestsReused: num(body.conversation_cache?.requests_reused),
    cacheReusedTokens: num(body.conversation_cache?.reused_tokens),
    cachePromptTokens: num(body.conversation_cache?.prompt_tokens),
  };
}

/**
 * Every endpoint at once; the first reachable one is `active`. An endpoint that just failed is
 * skipped for `COOLDOWN_MS` so a dead port costs one refused connection, not one per poll.
 */
const COOLDOWN_MS = 15000;

export async function readAll(endpoints) {
  return readAllWithState(endpoints, new Map());
}

/** `down` is kept by the caller between polls: id -> time of the last failure. */
export async function readAllWithState(endpoints, down = new Map(), now = Date.now()) {
  const rows = await Promise.all(
    endpoints.map((endpoint) => {
      const failedAt = down.get(endpoint.id);
      if (failedAt !== undefined && now - failedAt < COOLDOWN_MS) {
        return Promise.resolve({ ok: false, id: endpoint.id, label: endpoint.label, url: endpoint.url, error: 'skipped', ms: 0, cooled: true });
      }
      return readEndpoint(endpoint).then((row) => {
        if (row.ok) down.delete(endpoint.id);
        else down.set(endpoint.id, Date.now());
        return row;
      });
    }),
  );
  const active = rows.find((r) => r.ok) || null;
  return {
    at: new Date().toISOString(),
    active: active ? active.id : null,
    endpoints: rows.map(({ ok, id, label, url, error, ms }) => ({ ok, id, label, url, error, ms })),
    ...(active || {}),
  };
}
