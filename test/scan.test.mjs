import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyMetrics, probePort, scanAll, SCAN_PORTS } from '../index.js';

/* ---------------------------------------------------------------- classify */

test('classifyMetrics: engine JSON with hardware facts is a strata engine', () => {
  const out = classifyMetrics(JSON.stringify({ engine: { model: 'swift-qwen4-35b-a3b', max_context: 524288 }, hardware: { gpu_util: 99 } }));
  assert.equal(out.ok, true);
  assert.equal(out.kind, 'strata');
  assert.equal(out.label, 'swift-qwen4-35b-a3b');
});

test('classifyMetrics: JSON without engine facts is rejected, not guessed', () => {
  assert.equal(classifyMetrics(JSON.stringify({ hello: 'world' })).ok, false);
  assert.equal(classifyMetrics('{not json').ok, false);
  assert.equal(classifyMetrics('').ok, false);
});

test('classifyMetrics: Prometheus text maps to its engine kind', () => {
  const vllm = classifyMetrics('# HELP\nvllm:num_requests_running 1\n');
  assert.deepEqual([vllm.ok, vllm.kind], [true, 'vllm']);
  const sglang = classifyMetrics('sglang:gen_throughput 42\n');
  assert.deepEqual([sglang.ok, sglang.kind], [true, 'sglang']);
  const strata = classifyMetrics('strata:live_tok_s{model_name="m"} 10\n');
  assert.deepEqual([strata.ok, strata.kind], [true, 'strata']);
  assert.equal(classifyMetrics('# comment only\nrandom_metric 1\n').ok, false);
});

/* ------------------------------------------------------------------ probe */

test('probePort: a closed port is reported dead without throwing', async () => {
  const out = await probePort(1, 300); // port 1 refuses instantly
  assert.equal(out.ok, false);
  assert.equal(out.port, 1);
  assert.equal(out.url, 'http://127.0.0.1:1');
});

test('probePort: a live engine answers with its kind (skipped when no engine is up)', async () => {
  const scan = await scanAll({ force: true });
  assert.ok(Array.isArray(scan.ports));
  for (const port of scan.ports) {
    assert.ok(port.url.startsWith('http://127.0.0.1:'));
    assert.ok(typeof port.label === 'string' && port.label.length > 0);
    assert.ok(['strata', 'vllm', 'sglang'].includes(port.kind));
  }
});

test('scanAll covers the candidate ranges and caches', async () => {
  assert.ok(SCAN_PORTS.includes(8083), 'the swift profile port range is scanned');
  assert.ok(SCAN_PORTS.includes(8080) && SCAN_PORTS.includes(30000) && SCAN_PORTS.includes(8000));
  const first = await scanAll();
  const second = await scanAll(); // within TTL → same cache object
  assert.equal(first.at, second.at);
});