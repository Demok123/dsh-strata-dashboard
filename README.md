# dsh-strata-dashboard

A compact **Strata-style** gauge for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH), living
in the left sidebar foot next to Settings. It answers two questions at a glance: **how loaded** is the
local engine, and **how efficiently** is it producing tokens.

Built for an OpenAI-compatible engine wired into DSH — [Strata](https://github.com/Niko1221/Strata)
first (it publishes `strata:*` facts), and vLLM / SGLang through their standard vLLM-named metrics.

<p align="center">
  <img src="docs/pill.png" width="420" alt="the collapsed pill in the sidebar foot">
  &nbsp;
  <img src="docs/panel.png" width="300" alt="the expanded panel: utilisation and efficiency">
</p>
<p align="center"><sub>left: the pill in the sidebar foot · right: the panel (engine idle, model unloaded)</sub></p>

## What it shows

**Collapsed (always)** — one line in the sidebar foot:

```
(ring)  ↓ 192.7 tok/s      ×2  ● 87%
        ↑ 5.9k  tok/s
```

- utilisation ring (mean over every card the engine reports)
- **decode** (generation) and **encode** (prompt reading) tokens/s
- a `×N` badge on multi-GPU boxes, the engine state dot, and the mean GPU %

**Expanded (click)** — a panel drawn with DSH's own design tokens, so it follows the app theme:

| section | contents |
|---|---|
| 占用 / utilisation | GPU ring (or one row per card: `GPU0 88% · 12.4G`), VRAM, KV cache, RAM |
| 效率 / efficiency | encode and decode tok/s with sparklines |
| 读写 / I/O | **disk read** MB/s, **PCIe RX** (host→GPU expert traffic), RAM in use, CPU — each with a 40-sample line |
| 细节 | TTFT, queue (running + waiting), MTP draft acceptance, expert-cache hit rate, tok/s per 100 W, power and temperature |

## Install

```bash
npm pack                                   # dsh-strata-dashboard-<version>.tgz
# DSH → Settings → Plugins → install from file
# or, through the plugin manager tool: install_bundle target=file:<abs path>.tgz
```

Refresh the page once; the pill appears in the sidebar foot. The plugin applies to the running
profile immediately (host half) and the page picks up the client half on reload.

## Point it at your engine

The host half reads `<engine>/metrics` and hands the page one same-origin JSON snapshot, so the
browser never talks to the engine port. Endpoints are tried in order; the first reachable one wins:

| engine | default |
|---|---|
| Strata | `http://127.0.0.1:8080` |
| SGLang | `http://127.0.0.1:30000` |
| vLLM | `http://127.0.0.1:8000` |

Change them without touching the code:

```bash
curl -X POST http://127.0.0.1:<dsh-port>/dsh-strata-dashboard/config \
  -H 'content-type: application/json' \
  -d '{"endpoints":[{"id":"strata","label":"Strata","url":"http://127.0.0.1:8080"}]}'
```

The list is stored at `~/.dsh/dsh-strata-dashboard/config.json`. An endpoint that just refused is
skipped for 15 s, so a dead port costs one connection per window, not one per poll.

## Metrics it understands

Every name is optional; a missing one is dimmed, never printed as a false zero.

| field | Strata | vLLM | SGLang |
|---|---|---|---|
| decode tok/s | `strata:live_tok_s` | `vllm:avg_generation_throughput_toks_per_s` | `sglang:gen_throughput` |
| encode tok/s | `strata:live_prefill_tok_s_mean` | `vllm:avg_prompt_throughput_toks_per_s` | — |
| GPU / VRAM / temp / W | `strata:gpu_util{ gpu=… }` … | — | — |
| KV | `vllm:kv_cache_usage_perc` | same | `sglang:token_usage` |
| TTFT | `vllm:time_to_first_token_seconds_*` | same | `sglang:time_to_first_token_seconds` |
| MTP | `vllm:spec_decode_num_{draft,accepted}_tokens_total` | same | — |
| expert cache | `strata:last_hit_rate` | — | — |
| disk read / write | `hardware.disk_read_mb` / `disk_write_mb` (JSON) | — | — |
| PCIe RX / TX | `hardware.gpu_pcie_rx_mb` / `gpu_pcie_tx_mb` (JSON) | — | — |

Strata answers two forms: the Prometheus text at `/metrics` (vLLM names + `strata:*`) and its own JSON
at `/metrics?json=1`. The host asks for the JSON first because that is where the disk and PCIe
throughput live, and falls back to the text form for vLLM / SGLang.

Multi-GPU: every `strata:gpu_*` sample carries a `gpu="<index>"` label and is shown as its own row;
the ring and the collapsed GPU % are the mean of the cards.

## Cost

- one poll for the whole widget (the panel reuses the pill's snapshot)
- 2.5 s while collapsed, 1.2 s while the panel is open, nothing while the tab is hidden
- exponential backoff (up to 15 s) while no engine answers
- the host scrapes at most once per 900 ms no matter how many pages are open, and re-reads its
  config file only when it changes

## Develop

```bash
npm run build      # src/client-body.js -> client.js (single CommonJS factory for DSH's loader)
npm test           # Prometheus parser + multi-GPU summariser
```

- `index.js` — host half: config, `/state`, `/config`
- `src/metrics.js` — Prometheus parser and the flat snapshot
- `src/client-body.js` — the pill and the panel (inline styles, DSH tokens only)

`client.js` is generated; edit `src/client-body.js`.

## License

MIT — see [LICENSE](LICENSE).
