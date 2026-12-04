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

  return json(response, 404, { error: 'not found' });
}

export function apply(ctx) {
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
