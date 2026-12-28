# 生成服务代理

FrameTune 静态站点调用外部音乐生成服务时使用的转发层。上游 API 密钥只保存在代理运行环境的环境变量中，静态页面不持有密钥。代理本身不含账户体系、数据库或浏览器会话凭据。

## 协议

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/health` | GET | 返回代理可用状态与各 provider 的配置状态，不返回密钥 |
| `/generate` | POST | 接收生成参数，向上游提交异步任务，返回编码后的 `task_id` |
| `/task?id=` | GET | 查询任务状态，归一化 `status` 与 `tracks` |
| `/audio?id=` | GET | 取回上游音频并以二进制中转 |

`/generate` 的请求体字段：`provider`、`prompt`、`tags`、`style`、`style_key`、`mood`、`bpm`、`duration`、`instrumental`、`instrumentation`、`energy`、`accent_times`、`shot_density`。其中 `duration`、`style`、`mood`、`bpm` 来自 `web/src/engine/brief.ts` 的意图解析结果。

## 上游适配

`core.js` 的 `config()` 为各 provider 读取一组环境变量，使用同一套 Bearer 鉴权 + 异步任务的驱动。不同网关的响应字段由 `taskId()`、`statusOf()`、`tracksOf()` 归一化处理。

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
| `ALLOWED_ORIGIN` | 通用 | `*` |
| `RATE_LIMIT_PER_MIN` | 通用 | `30` |

路径变量支持 `{id}` 占位符。若上游的音频响应只有 ID 而无 URL，用 `*_AUDIO_PATH` 指定下载模板。接入其它网关时按其公开接口文档调整这些变量，无需改动前端代码。

## 部署

**Cloudflare Worker**：以 `proxy/` 为项目目录，`wrangler.toml.example` 复制为 `wrangler.toml`，`main = "worker.js"`。

```bash
cd proxy
npx wrangler secret put SUNO_API_KEY
npx wrangler deploy
```

**Vercel**：以 `proxy/` 为 Root Directory，`vercel.json` 将全部路径重写到 `api/frame.js`。在项目环境变量中设置上述变量后部署。

部署完成后，把分配到的 URL 填入站点右上角「生成服务」的代理地址，并选择对应的生成方式。

## 安全边界

- 密钥不写入前端代码、构建产物或 `/health` 响应；上游请求头由代理添加。
- `/audio` 仅允许音频域名与所配置上游同域，或在 `AUDIO_HOSTS` 中；避免代理被用作任意 URL 抓取。
- 基于来源 IP 的每分钟请求上限，默认 30 次。
- 上游错误经截断与脱敏后返回，不转发上游原始响应体。
- 任务 ID 与音频 ID 为无状态编码，代理不存储生成内容。

## 自测

```bash
node proxy/selftest.mjs        # 代理协议：提交、轮询、音频取回、白名单、CORS
```

`protocol-test.mjs` 额外验证前端 provider 客户端到代理的对接，需要先用 `web/node_modules/.bin/tsc` 将 `web/src/engine/providers.ts` 编译到 `.engine-test/`。

## 已知限制

- 上游为异步任务，生成耗时取决于供应商；客户端最多轮询 180 次、间隔 2 秒。
- 代理按通用 Bearer + 异步任务形态适配；不使用网页会话 Cookie、无头浏览器或验证码绕过。
- 上游音频的波形级评测不在代理侧执行，结果页对远程音频标注「上游生成，未做波形级实测」。
- 免费额度、计费与生成内容的商用范围以所接入服务的条款为准。
