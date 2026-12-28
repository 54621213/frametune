# Provider 接入与供应商策略

对应 PRD 第 10 节：第一阶段只接一个主供应商，但通过 Adapter 保持可替换。静态版默认使用 `web/src/engine/styles.ts` 的风格预设与 `synthesis.ts` 合成，并可通过 `proxy/` 接入外部音乐生成服务；下述 `server/providers/` 为 Python 参考实现的适配器骨架。

## 静态版 Provider

在站点右上角「生成服务」中选择生成方式并填入代理地址，设置保存在 `localStorage`。

| 名称 | 状态 | 说明 |
| --- | --- | --- |
| `local` | 默认、可用 | 浏览器内程序化器乐合成，成本 0，确定性输出，无需代理 |
| `suno-gateway` | 需部署代理并配置密钥 | 经 `proxy/` 调用 Bearer 鉴权的 Suno REST 网关 |
| `ace-step` | 需部署代理并配置密钥 | 经 `proxy/` 调用 ACE-Step 模型端点 |

`web/src/engine/providers.ts` 实现「提交 → 轮询 → 音频取回」，把 `MusicBrief` 的时长、风格、情绪、BPM 与配器映射为请求参数；`proxy/core.js` 用环境变量配置上游端点并对不同网关的响应字段做归一化。上游调整只需改 `proxy/README.md` 中的路径变量，前端代码不变。生成任务记录 `provider`、`model`、`latency`，版本授权状态标记为 `upstream_terms_apply`。

## Python 参考实现的 Provider

| 名称 | 状态 | 说明 |
| --- | --- | --- |
| `local` | 默认、可用 | 离线程序化器乐合成，`frametune-procedural-v1`，成本 0，确定性输出 |
| `third_party` | 未配置时不可用 | 通用「提交 → 轮询 → 下载」适配器骨架 |

```bash
# 切到第三方（未配置任何一项时回落到 local）
export FRAMETUNE_MUSIC_PROVIDER=third_party
export FRAMETUNE_MUSIC_API_URL=https://vendor.example/v1/generations
export FRAMETUNE_MUSIC_API_KEY=...
export FRAMETUNE_MUSIC_MODEL=vendor-instrumental-v1   # 可选
export FRAMETUNE_MUSIC_TIMEOUT=180                     # 可选
export FRAMETUNE_MUSIC_COST=0.12                       # 可选，单次成本（用于指标看板）
```

## Python 适配器契约

`server/providers/base.py` 定义 `MusicProvider.generate(brief, out_path) -> quality dict`。
`server/providers/third_party.py` 中只有 `submit()` / `poll()` 了解供应商字段：

```
POST {FRAMETUNE_MUSIC_API_URL}
  {"prompt": "...", "duration": 26.0, "instrumental": true}
  → {"job_id": "..."}
GET {FRAMETUNE_MUSIC_API_URL}/{job_id}
  → {"status": "running|succeeded|failed", "audio_url": "..."}
```

接入真实供应商时，通常只需改这两个方法并映射 `status` / `audio_url`；`api.py`、`jobs.py`、`music_brief.py` 与前端都不用动。生成任务自动记录 `provider`、`model`、`cost`、`latency`，并写入 `license_records`。

## 视觉 / LLM 理解适配器

默认 `local` 启发式：把结构化标签转成普通中文的场景与情绪摘要，不调用外部服务。

```bash
export FRAMETUNE_LLM_URL=https://api.openai.com/v1/chat/completions
export FRAMETUNE_LLM_KEY=...
export FRAMETUNE_LLM_MODEL=gpt-4o-mini
```

配置后 `OpenAICompatibleProvider.refine()` 会用 LLM 生成更自然的一两句摘要；超时或异常自动回落到本地启发式，不阻塞闭环。

## 选型前必须核查（PRD 10）

在把 `third_party` 设为主供应商之前，用小样本（2–3 个候选服务）逐项核查：

1. **API 正式性**：官方、稳定、可申请，允许产品化调用；拒绝逆向接口与来源不明的中转服务。
2. **生成控制**：能否理解场景 / 情绪 / 风格 / 节奏描述，能否生成纯器乐。
3. **时长能力**：单次时长、续写、目标时长可控性（MVP 先验证 15–60 秒）。
4. **任务机制**：异步、状态查询、回调、超时、失败重试。
5. **音频质量**：结构连贯性、结尾质量、不同风格稳定性。
6. **授权**：是否允许商业产品使用、用户下载后能否商用、套餐限制。
7. **成本**：计费方式、失败是否收费、并发与速率限制。
8. **数据政策**：提示词与生成结果的存储及训练用途。

核查结论需写入 `license_records` 的 `terms_version`，并在结果页向用户说明授权状态。
