# 生成服务代理

FrameTune 静态站点调用外部音乐生成服务时使用的转发层。上游 API 密钥只保存在代理运行环境的环境变量中，静态页面不持有密钥。

## Kie.ai 和 MusicGPT 站点试用

[生产状态](https://frametune-proxy.vercel.app/health)可直接查看。无密钥部署默认关闭提交。管理员可只开通其中一家，普通访客无需设置代理。两个适配器已通过模拟测试，尚未用真实账户验证出曲。

1. 先在服务商处核实可调用 API 的赠送额度、单次消耗和有效期。仅使用没有付费余额、没有自动充值、不能透支的账户。代理无法区分赠送积分和购买的积分。
2. 在 Vercel 的 `frametune-proxy` 项目连接独立的 **Private Blob** 存储，使用平台提供的 `BLOB_STORE_ID` 与 OIDC，或 `BLOB_READ_WRITE_TOKEN`。上线前核实免费计划用量。不要删除或重置额度计数。
3. 在项目 Settings → Environment Variables 的 Production 环境中按下表添加密钥及次数上限。密钥设为 Sensitive。先设 1 次验证，确认实际扣减后再按赠送余额调整总上限。保存后重新部署。不要在网页、GitHub 或聊天中粘贴密钥。

| 服务 | 密钥变量 | 累计提交上限 | 请求内容 |
| --- | --- | --- | --- |
| [Kie.ai](https://kie.ai/) | `KIE_API_KEY` | `KIE_TRIAL_LIMIT`，整数 1–6 | V6 自定义器乐模式，描述放到 style，关闭 Max Mode，提交前检查总余额至少 12 积分 |
| [MusicGPT](https://musicgpt.com/api-dashboard) | `MUSICGPT_API_KEY` | `MUSICGPT_TRIAL_LIMIT`，整数 1–10 | MusicAI v2 器乐模式，prompt 中包含目标时长 |

4. 查看 `/health`。各服务的 `enabled` 表示已配置，`remaining` 是全站剩余尝试次数，`providers` 表示当前可提交。健康检查不调用生成服务，也不核实上游余额。上限为累计次数，不会按天刷新。设置为 0 并重新部署可停止新提交。

提交前通过 Blob 条件写入预留一次，超时或失败也不自动返还或重试。计数写入冲突或存储故障时停止该次请求。来源检查和单实例限速不能替代用户认证，公开试用额度可能被他人用完。不要接入有付费能力的账户。

两家均只接收 1–999 个字符的编曲描述、10–180 秒的目标时长及排除项。网页取回第一版音频。私有存储保留全站计数、服务标识、任务 ID 和创建时间，不保存提示词、素材或音频。任务查询 24 小时后失效，存储记录不会自动删除。音频由服务端重新查询任务后流式转发。

## 协议

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/health` | GET | 返回代理可用状态与各 provider 的配置状态，不返回密钥 |
| `/generate` | POST | 接收生成参数，向上游提交异步任务，返回编码后的 `task_id` |
| `/task?id=` | GET | 查询任务状态，归一化 `status` 与 `tracks` |
| `/audio?id=` | GET | 取回上游音频并以二进制中转 |

`/generate` 的请求体字段：`provider`、`prompt`、`tags`、`style`、`style_key`、`mood`、`bpm`、`duration`、`instrumental`、`instrumentation`、`energy`、`accent_times`、`shot_density`。其中 `duration`、`style`、`mood`、`bpm` 来自 `web/src/engine/brief.ts` 的意图解析结果。

## 上游适配

`cloud.js` 处理上述两家站点试用。以下是 `core.js` 的自备网关配置，采用 Bearer 鉴权与异步任务接口。

| 变量 | 适用 | 默认值 |
| --- | --- | --- |
| `SUNO_API_BASE` | suno-gateway | `https://api.reapi.ai/v1` |
| `SUNO_API_KEY` | suno-gateway | 无 |
| `SUNO_SUBMIT_PATH` | suno-gateway | `/audio/generations` |
| `SUNO_QUERY_PATH` | suno-gateway | `/tasks/{id}` |
| `SUNO_MODEL` | suno-gateway | `suno-music` |
| `SUNO_AUDIO_PATH` | suno-gateway | 空 |
| `ACE_STEP_BASE` | ace-step | 无 |
| `ACE_STEP_KEY` | ace-step | 无 |
| `ACE_STEP_SUBMIT_PATH` | ace-step | `/generate` |
| `ACE_STEP_QUERY_PATH` | ace-step | `/task/{id}` |
| `ACE_STEP_MODEL` | ace-step | `ace-step` |
| `ACE_STEP_AUDIO_PATH` | ace-step | 空 |
| `AUDIO_HOSTS` | 通用 | 空（逗号分隔的额外音频域名） |
| `ALLOWED_ORIGIN` | 通用 | Vercel 默认 `https://54621213.github.io`，站点试用要求精确匹配 |
| `RATE_LIMIT_PER_MIN` | 通用 | `30` |

路径变量支持 `{id}` 占位符。若上游的音频响应只有 ID 而无 URL，用 `*_AUDIO_PATH` 指定下载模板。接入其它网关时按其公开接口文档调整这些变量，无需改动前端代码。

## 部署

**Cloudflare Worker** 入口只支持自备网关。以 `proxy/` 为项目目录，`wrangler.toml.example` 复制为 `wrangler.toml`，`main = "worker.js"`。

```bash
cd proxy
npx wrangler secret put SUNO_API_KEY
npx wrangler deploy
```

**Vercel**：以 `proxy/` 为 Root Directory，`vercel.json` 将全部路径重写到 `api/frame.js`。在项目环境变量中设置上述变量后部署。

自备网关部署完成后，在「生成服务」填写代理地址。另行托管站点试用时，需要修改 `web/src/engine/providers.ts` 中的 `siteProxy`，并配置对应的 `ALLOWED_ORIGIN`。

## 安全边界

- 密钥不写入前端代码、构建产物或 `/health` 响应；上游请求头由代理添加。
- 自备网关的 `/audio` 仅允许音频域名与所配置上游同域，或在 `AUDIO_HOSTS` 中。站点试用只下载任务返回的 HTTPS 音频。
- 基于来源 IP 的每分钟请求上限，默认 30 次。
- 上游错误经截断与脱敏后返回，不转发上游原始响应体。
- 自备网关的任务 ID 与音频 ID 为无状态编码。

## 自测

```bash
cd proxy
npm ci
npm test                      # 自备网关、两个试用服务和并发额度测试
```

`protocol-test.mjs` 额外验证前端 provider 客户端到代理的对接，需要先用 `web/node_modules/.bin/tsc` 将 `web/src/engine/providers.ts` 编译到 `.engine-test/`。

## 已知限制

- 上游为异步任务，生成耗时取决于供应商。客户端最多轮询 180 次，间隔 3 秒。
- 代理按通用 Bearer + 异步任务形态适配；不使用网页会话 Cookie、无头浏览器或验证码绕过。
- 上游音频的波形级评测不在代理侧执行，结果页对远程音频标注「上游生成，未做波形级实测」。
- 免费额度、计费与生成内容的商用范围以所接入服务的条款为准。
