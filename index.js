import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { readAllWithState } from './src/metrics.js';

export const name = 'dsh-strata-dashboard';

/**
 * Host half: the browser cannot read a local engine's /metrics (another origin, usually no CORS),
 * so this half reads it and hands the page one same-origin JSON snapshot.
 *
 * Cost control: the config file is re-read only when it changes, the snapshot is shared for a
 * short window (several open pages cost one scrape), and an endpoint that just refused is skipped
 * for a while instead of being dialled on every poll.
 */

export const ROUTE = '/dsh-strata-dashboard';

export const DEFAULT_ENDPOINTS = [
  { id: 'strata', label: 'Strata', url: 'http://127.0.0.1:8080' },
  { id: 'sglang', label: 'SGLang', url: 'http://127.0.0.1:30000' },
  { id: 'vllm', label: 'vLLM', url: 'http://127.0.0.1:8000' },
];

const SHARE_MS = 900; // one scrape per window, however many pages ask

/* ------------------------------------------------------- engine port scan */

/** Candidate ports: strata/control engines, vLLM, SGLang defaults and their usual neighbours. */
const SCAN_RANGES = [
  [8080, 8089],
  [8000, 8004],
  [30000, 30004],
];
export const SCAN_PORTS = SCAN_RANGES.flatMap(([from, to]) => {
  const out = [];
  for (let port = from; port <= to; port += 1) out.push(port);
  return out;
});

const SCAN_TTL_MS = 60_000;
const SCAN_CONCURRENCY = 6;
const SCAN_PERIOD_MS = 4 * 60_000;
const AUTO_SWITCH_COOLDOWN_MS = 10 * 60_000;
const ENGINE_METRIC = /^(strata|vllm|sglang):/;
const KIND_LABEL = { strata: 'Strata engine', vllm: 'vLLM', sglang: 'SGLang' };

/**
 * Pure classifier: engine JSON (with `engine`/`hardware`) -> strata; Prometheus text carrying
 * `strata:`/`vllm:`/`sglang:` metric names -> that kind; anything else -> not an engine.
 */
export function classifyMetrics(text) {
  const body = String(text || '');
  if (body.startsWith('{')) {
    try {
      const json = JSON.parse(body);
      if (json && (json.engine || json.hardware)) {
        return { ok: true, kind: 'strata', label: json.engine?.model || KIND_LABEL.strata };
      }
    } catch {
      /* fall through: a JSON body without engine facts is not a metrics source */
    }
  }
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line || line.charCodeAt(0) === 35) continue;
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)/.exec(line);
    if (m && ENGINE_METRIC.test(m[1])) {
      const kind = m[1].split(':')[0];
      return { ok: true, kind, label: KIND_LABEL[kind] || kind };
    }
  }
  return { ok: false };
}

/** One candidate port: JSON metrics first, plain /metrics second; never throws. */
export async function probePort(port, timeoutMs = 500) {
  const url = `http://127.0.0.1:${port}`;
  const started = Date.now();
  for (const path of ['/metrics?json=1', '/metrics']) {
    try {
      const response = await fetch(`${url}${path}`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: path.includes('json') ? 'application/json' : 'text/plain' },
      });
      if (response.ok) {
        const cls = classifyMetrics(await response.text());
        if (cls.ok) return { port, url, ok: true, kind: cls.kind, label: cls.label, ms: Date.now() - started };
      }
    } catch {
      /* dead port or wrong content — try the other path */
    }
  }
  return { port, url, ok: false, ms: Date.now() - started };
}

let scanCache = { at: 0, running: false, ports: [] };
let scanTimer = null;
let lastAutoSwitchAt = 0;

async function runScan() {
  if (scanCache.running) return scanCache;
  scanCache = { ...scanCache, running: true };
  try {
    const results = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < SCAN_PORTS.length) {
        const port = SCAN_PORTS[(cursor += 1) - 1];
        results.push(await probePort(port));
      }
    };
    await Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, SCAN_PORTS.length) }, worker));
    scanCache = {
      at: Date.now(),
      running: false,
      ports: results.filter((entry) => entry.ok).sort((a, b) => a.port - b.port),
    };
  } catch {
    scanCache = { ...scanCache, running: false };
  }
  return scanCache;
}

export async function scanAll({ force = false } = {}) {
  if (!force && !scanCache.running && Date.now() - scanCache.at < SCAN_TTL_MS) return scanCache;
  return runScan();
}

function stopAutoScan() {
  if (scanTimer) clearInterval(scanTimer);
  scanTimer = null;
}

function startAutoScan() {
  stopAutoScan();
  void scanAll({ force: true });
  scanTimer = setInterval(() => void scanAll(), SCAN_PERIOD_MS);
  scanTimer.unref?.();
}

function configPath() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(home, 'dsh-strata-dashboard', 'config.json');
}

function clean(endpoints) {
  return (Array.isArray(endpoints) ? endpoints : [])
    .filter((e) => e && typeof e.url === 'string' && /^https?:\/\//.test(e.url))
    .slice(0, 8)
    .map((e, index) => ({
      id: String(e.id || `engine-${index + 1}`).replace(/[^a-z0-9-]/gi, '-').toLowerCase(),
      label: String(e.label || e.id || `Engine ${index + 1}`),
      url: e.url.replace(/\/+$/, ''),
    }));
}

let cachedConfig = null;
let cachedConfigAt = 0;

async function readConfig() {
  const file = configPath();
  let stamp = 0;
  try {
    const info = await stat(file);
    stamp = info.mtimeMs;
  } catch {
    return { endpoints: DEFAULT_ENDPOINTS };
  }
  if (cachedConfig && cachedConfigAt === stamp) return cachedConfig;
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    const endpoints = clean(parsed?.endpoints);
    cachedConfig = { endpoints: endpoints.length ? endpoints : DEFAULT_ENDPOINTS.slice() };
    cachedConfigAt = stamp;
    return cachedConfig;
  } catch {
    return { endpoints: DEFAULT_ENDPOINTS.slice() };
  }
}

async function writeConfig(config) {
  const file = configPath();
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, JSON.stringify(config, null, 2), 'utf8');
  cachedConfig = null;
  cachedConfigAt = 0;
}

function json(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  });
  response.end(text);
}

function readBody(request, limit = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('request too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (error) {
        reject(new Error(`invalid JSON: ${error.message}`));
      }
    });
    request.on('error', reject);
  });
}

let inFlight = null;
let lastAt = 0;
let lastBody = null;
const down = new Map();

export async function snapshot() {
  const now = Date.now();
  if (lastBody && now - lastAt < SHARE_MS) return lastBody;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const config = await readConfig();
    const body = await readAllWithState(config.endpoints, down);
    const scan = await scanAll();
    body.scanned = scan.ports;
    body.scanAt = scan.at;
    body.scanRunning = scan.running;
    // Conservative auto-switch: every configured endpoint is dead, the scan found exactly one
    // live engine, and we have not auto-switched recently. The footer shows `autoSwitched` so the
    // change is never silent.
    if (!body.endpoints.some((entry) => entry.ok) && scan.ports.length === 1 && Date.now() - lastAutoSwitchAt > AUTO_SWITCH_COOLDOWN_MS) {
      const found = scan.ports[0];
      if (!config.endpoints.some((entry) => entry.url === found.url)) {
        await writeConfig({ endpoints: [{ id: found.kind || 'strata', label: found.label || found.kind, url: found.url }] });
        lastAutoSwitchAt = Date.now();
        body.autoSwitched = found.url;
      }
    }
    lastBody = body;
    lastAt = Date.now();
    return body;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function handleRequest(request, response) {
  let pathname = '/';
  try {
    pathname = new URL(request.url || '/', 'http://localhost').pathname.replace(ROUTE, '') || '/';
  } catch {
    /* keep '/' */
  }
  const method = (request.method || 'GET').toUpperCase();

  if (method === 'GET' && (pathname === '/state' || pathname === '/')) {
    return json(response, 200, await snapshot());
  }

  if (pathname === '/config' && method === 'GET') {
    return json(response, 200, await readConfig());
  }

  if (pathname === '/config' && method === 'POST') {
    try {
      const body = await readBody(request);
      const endpoints = clean(body?.endpoints);
      if (!endpoints.length) return json(response, 400, { error: 'Give at least one http(s) endpoint.' });
      await writeConfig({ endpoints });
      lastBody = null;
      return json(response, 200, { endpoints });
    } catch (error) {
      return json(response, 400, { error: error.message });
    }
  }

  if (pathname === '/probe' && method === 'POST') {
    lastBody = null;
    return json(response, 200, await snapshot());
  }

  if (pathname === '/scan' && method === 'POST') {
    const scan = await scanAll({ force: true });
    return json(response, 200, { ok: true, at: scan.at, running: scan.running, scanned: scan.ports });
  }

  return json(response, 404, { error: 'not found' });
}

export function apply(ctx) {
  startAutoScan();
  if (typeof ctx.effect === 'function') ctx.effect(() => stopAutoScan, 'dsh-strata-dashboard: port scan');
  ctx.inject(['webServer'], (scope) => {
    scope.effect(
      () =>
        scope.webServer.register({
          kind: 'prefix',
          path: ROUTE,
          handler: (request, response) => {
            void handleRequest(request, response).catch((error) => {
              try {
                json(response, 500, { error: error?.message || 'failed' });
              } catch {
                /* the response is already gone */
              }
            });
          },
        }),
      'dsh-strata-dashboard: engine metrics API',
    );
  });
}
