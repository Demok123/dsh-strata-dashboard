# dsh-strata-dashboard

> ## ⚠️ 免责声明（宇宙级，用之前先读完）
>
> **本项目没有经过足够充分的测试。** 只在一台 Windows 机器、一张 RTX 4090 Laptop、一个 Strata 版本、
> 一种 DSH 版本上跑过；没有跨平台矩阵、没有异常注入、没有长时间 soak、没有针对畸形 `/metrics` 响应的对抗测试。
> **能显示数字 ≠ 数字正确 ≠ 可以据此做决策。**
>
> 1. **数字可能是错的。** 解析器只认它认识的指标名；引擎改了字段名、单位或含义，它会安静地显示旧值或 `—`，不会报错。
> 2. **可能让界面崩。** 面板是跑在你侧栏里的 React 组件，异常数据、超长模型名、极小窗口都可能触发渲染问题。
> 3. **可能误导容量规划。** 显存/内存/KV 读数来自引擎自报，可能与 `nvidia-smi` / 任务管理器不一致。
> 4. **会连你的本地端口。** host 半边会去试 8080/30000/8000；端点配错时它只说"未连接"，不会告诉你连到了别的服务。
> 5. **未经安全审计。** 没有依赖审计、没有 SBOM、没有构建签名；安装即表示你信任这个仓库的产物。
> 6. **无担保。** 除 MIT 的免责条款外，不提供任何明示或暗示担保（适销性、特定用途、不中断、无错误）。
> 7. **责任限制。** 作者与贡献者不对任何直接或间接损失负责 —— 包括误判显存导致的 OOM、错误的容量决策、
>    演示翻车、商业损失，以及**宇宙的热寂**。
> 8. **这不是监控系统。** 不要用它替代 Prometheus/Grafana 做生产告警：它没有持久化、没有告警、没有 SLO。
>
> 用之前请自己核对：端点是不是你想看的那个引擎、数字能不能用 `nvidia-smi` / `/metrics` 复现、
> 出问题能不能一键卸掉（`Settings → Plugins → remove`）。

A compact **Strata-style** gauge for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH), living
in the left sidebar foot next to Settings. It answers two questions at a glance: **how loaded** is the
local engine, and **how efficiently** is it producing tokens.

Built for an OpenAI-compatible engine wired into DSH — [Strata](https://github.com/Niko1221/Strata)
first (it publishes `strata:*` facts), and vLLM / SGLang through their standard vLLM-named metrics.

<p align="center">
  <img src="docs/panel.png" width="300" alt="the expanded panel: utilisation, efficiency and I/O">
  <br>
  <img src="docs/pill.png" width="380" alt="the collapsed pill in the sidebar foot">
</p>
<p align="center"><sub>panel while generating · the collapsed pill in the sidebar foot</sub></p>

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
| 吞吐 / throughput | **encode and decode on one dual-curve chart** with translucent fills; right-click the title to switch to GPU load/power |
| 主机 / host | **CPU and RAM on one dual-curve chart**; right-click to switch to disk/PCIe I/O |
| 细节 / details | TTFT, queue (running + waiting), MTP draft acceptance, expert-cache hit rate, expert residency %, power and temperature |

### Chart interaction

- **Two curves, one chart**: encode (cyan) and decode (green) share a sparkline with soft translucent
  area fills so overlapping lines stay readable. Each curve scales to its own maximum.
- **Right-click any chart title** to cycle through the data series the engine actually reports —
  e.g. throughput ↔ GPU load/power, CPU/RAM ↔ disk/PCIe. Missing fields never appear as options.
- The current selection is shown next to the title (e.g. `· GPU 负载/功耗`).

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
| expert residency | `engine.expert_slots` / `engine.experts` (JSON) | — | — |
| disk read / write | `hardware.disk_read_mb` / `disk_write_mb` (JSON) | — | — |
| PCIe RX / TX | `hardware.gpu_pcie_rx_mb` / `gpu_pcie_tx_mb` (JSON) | — | — |
| power limit | `hardware.gpu_power_limit` (JSON) | — | — |

Strata answers two forms: the Prometheus text at `/metrics` (vLLM names + `strata:*`) and its own JSON
at `/metrics?json=1`. The host asks for the JSON first because that is where the disk, PCIe and expert
residency data live, and falls back to the text form for vLLM / SGLang.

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
- `locale/en.json`, `locale/zh.json` — Plugin Manager display metadata (title + description)

`client.js` is generated; edit `src/client-body.js`.

## License

MIT — see [LICENSE](LICENSE).