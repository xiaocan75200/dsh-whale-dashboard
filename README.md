# 小鲸鱼仪表盘 · dsh-whale-dashboard

汽车仪表盘风格的 DeepSeek Harness 模型调用仪表盘。零依赖，一个 bundle 同时提供 Host 与 Web 客户端两半。

![输入框下展开的仪表盘](docs/screenshots/composer.png)

## 功能

- **输出速度**：大号速度表，实时显示当前（或上一次）模型请求的 `tok/s`
- **首字节时间 TTFT**：从发起请求到第一个流式内容分片
- **今日调用**：来自 DSH 本地用量账本的调用次数
- **今日 Token**：输入 + 输出 + 缓存读写总量
- **今日花费**：账本记录的人民币花费（套餐内流量通常为 ¥0.00）
- **各套餐消耗**：按 provider 分组列出今日调用次数、Token、花费和模型名，最近用过的渠道即使今天未用也会列出

## 显示位置

面板底部有「显示位置」三个按钮，点击即可切换，立即生效并记在浏览器 localStorage：

| 选项 | 位置 |
|---|---|
| 左栏底部 | 左侧栏底部、Settings 旁边的胶囊，点开是浮动面板 |
| 右侧栏 | 右侧栏里的「小鲸鱼仪表盘」标签页 |
| 输入框下 | 输入框下方的一条实时仪表条，点击展开完整面板 |

右侧栏标签手工关掉时，仪表盘会自动退回「输入框下」，不会失联。

## 数据来源与口径

- 实时速度与 TTFT 来自 Host 对 `llm/stream` 的只读观测（流式分片时间戳），不改写模型输出
- 调用次数、Token、花费来自 `$DSH_HOME/dsh-usage/usage-ledger.json`（`@linxin666/dsh-usage` 维护）
- 生成过程中速度为估算值（按字符粗略折算），结束后改用提供方上报的 outputTokens；面板上不区分显示，但数值以官方 usage 为准
- 仪表满量程 120 tok/s，超出时数字照常显示、指针打满

## 安装

在 DSH 的 **插件 → 添加插件** 里选择本目录（或 `plugin_manager` 的 `install_bundle` 指向本目录）。

## 数据接口

- `GET /whale-dashboard/status` — 只读 JSON，返回 `live` / `last` / `today.plans`

## 许可证

MIT
