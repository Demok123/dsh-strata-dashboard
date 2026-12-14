# dsh-strata-basalt

> ## ⚠️ 免责声明（用之前先读完）
>
> **本项目没有经过足够充分的测试。** 只在一台 Windows 机器、一张 RTX 4090 Laptop、一个 Strata 版本、
> 一种 DSH 版本上跑过。能显示数字 ≠ 数字正确 ≠ 可以据此做决策。解析器只认它认识的字段；引擎改了
> 字段名或单位，它会安静地显示旧值或 `—`。host 半边会连你的本地端口（默认 8080）；未经安全审计；
> 无担保；责任限制见 LICENSE。这不是监控系统，不要替代 Prometheus/Grafana。

Basalt 风格的 **Strata 仪表盘**，活在 DSH 左侧栏脚（Settings 旁边）。它是 `dsh-strata-dashboard`
的 Basalt 视觉变体：大框架相同（折叠 pill + 展开 panel + host 代理 `/metrics`），但

- **白底**：白色面板、深色文字、ember 橙 `#FF7A3D` 强调；
- **专家热点图**是主角：六边形网格，每格 **40 个专家**（参考页是 18），颜色按路由活跃度从暗到亮黄，
  驻留专家带白边；数据来自 Strata 的 `experts_map.routed / tier`；
- **折叠缩略图**：pill 里的利用率圆环换成迷你热点图（每格 80 个专家）；
- 原来三条 sparkline 图换成**纯数字卡片**：预填 / 生成 / CPU / RAM / 硬盘读 / PCIe 读。

## 数据

host 半边读 `<engine>/metrics?json=1`（Strata 自带 JSON，含 `experts_map`），交给页面一份同源快照。
默认端点 `http://127.0.0.1:8080`，可用 `POST /dsh-strata-basalt/config` 改。

## 安装

```bash
npm pack                                   # dsh-strata-basalt-<version>.tgz
# DSH → Settings → Plugins → install from file
```

刷新一次页面；pill 出现在侧栏脚。

## 开发

```bash
npm run build      # src/client-body.js -> client.js
npm test           # Prometheus 解析 + 多卡汇总 + 端口扫描
```

- `index.js` — host 半边：config、`/state`、`/config`、端口扫描
- `src/metrics.js` — 解析器与扁平快照（含 `expertRouted / expertTier / expertTotal`）
- `src/heatmap.js` — 专家分组聚合 + 色带（纯逻辑，可单测）
- `src/client-body.js` — pill 与 panel（内联样式，白底 Basalt 调色板）

## License

MIT — 见 [LICENSE](LICENSE)。