# 系统架构

## 实现状态

线上站点（`https://54621213.github.io/frametune/`）为静态实现：全部处理链路在浏览器内执行，GitHub Pages 仅提供 `docs/` 下的 HTML 与资源文件。`server/` 目录是等价的 Python 参考实现，用于评测脚本与 Provider 实验，不参与线上运行。

## 数据流（PRD 8.1 工作流）

```
视频文件 / 文字描述
      │  web/src/analysis/video.ts：Canvas 抽帧、直方图差异镜头检测、关键帧、节奏统计
      ▼
VideoUnderstanding（结构化对象，保存在内存与 localStorage）
      │  intent.ts 解析时长 / 风格 / 配器 / 速度 / 情绪；visual.ts 生成场景情绪摘要
      ▼
MusicBrief（含 style、instrumentation、bpm、duration、swing、能量、节拍网格）
      │  styles.ts 提供 10 套风格预设
      ▼
synthesis.ts：风格化程序化合成 → WAV Blob（确定性）
      │  生成任务状态机 queued → running → succeeded | failed
      ▼
IndexedDB 音频 Blob + localStorage 元数据（版本、评测报告、事件）
      │  quality.ts：音频检查、节拍贴合、节拍稳定
      ▼
试听 / 选择 / 评分 / 自然语言修改 / 下载
```

## 模块职责

| 模块 | 职责 | 不负责 |
| --- | --- | --- |
| `web/src/analysis/video.ts` | 抽帧、shot boundary、置信度、闪光过滤、关键帧、节奏密度 | 视觉语义 |
| `web/src/engine/intent.ts` | 自然语言 → 显式控制参数，修改语句优先 | 参数生效 |
| `web/src/engine/styles.ts` | 10 套风格预设（和弦、音阶、波形、鼓型、swing） | 渲染音频 |
| `web/src/engine/brief.ts` | 理解结果 + 意图 → MusicBrief 与生成提示词 | 生成音频 |
| `web/src/engine/visual.ts` | 场景 / 情绪摘要 | 帧分析 |
| `web/src/engine/synthesis.ts` | 确定性风格化 WAV 合成，返回 Blob 与 PCM | 模型训练 |
| `web/src/engine/quality.ts` | PRD 11.2 指标 | 主观评分 |
| `web/src/engine/idb.ts` | IndexedDB 音频存储、object URL 缓存 | 元数据 |
| `web/src/engine/store.ts` | 本地状态机，方法形状对应 REST API | 网络通信 |
| `eval/metrics.py` | Python 参考实现的评测指标 | 浏览器运行时 |

## 数据存储

| 位置 | 内容 |
| --- | --- |
| `localStorage`（`frametune_state_v1`） | 项目、分析、MusicBrief、任务、版本、事件、质量报告、授权状态 |
| `IndexedDB`（`frametune-static`） | 生成的 WAV Blob |
| 内存 / data URL | 关键帧缩略图、object URL |

PRD 第 9 节的数据表语义由 `store.ts` 的状态结构对应：`projects`、`media_assets`、`video_analyses`、`music_briefs`、`generation_jobs`、`music_versions`、`feedback_events`、`license_records` 与 `quality_reports`。当前版本未启用 `users` 表（PRD 9 允许）。

## Python 参考实现

`server/` 使用标准库 `ThreadingHTTPServer` + SQLite，提供与 `store.ts` 对应的 REST API：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health`、`/api/providers` | 版本与 Provider 状态 |
| POST | `/api/projects` | 创建项目 |
| GET/DELETE | `/api/projects/{id}` | 项目详情 / 删除数据 |
| POST | `/api/projects/{id}/assets` | 登记视频元数据 |
| POST | `/api/projects/{id}/analysis`、`/brief` | 提交理解结果 / 纠正方向 |
| POST | `/api/projects/{id}/generations`、`GET /api/jobs/{id}` | 异步生成任务 |
| GET | `/api/projects/{id}/versions`、`/events` | 版本与事件 |
| GET | `/api/audio/{asset_id}`、`/api/frames/{pid}/{name}` | 音频与关键帧 |
| POST | `/api/projects/{id}/feedback` | 行为埋点 |

`server/providers/base.py` 定义 `MusicProvider.generate(brief, out_path)`；`third_party.py` 是唯一了解供应商字段的适配器。

## 设计原则落地

- **参数可解析**：自然语言经 `intent.ts` 转为显式维度，解析结果在结果页展示。
- **风格可替换**：`styles.ts` 的预设与 `synthesis.ts` 的波形/鼓型渲染分离。
- **异步优先**：任务状态持久化于本地状态机，失败写入 `error` 并支持重试。
- **结果可追踪**：版本保存 `prompt_snapshot`、`bpm`、质量报告与事件链路。
- **先轻量分析**：抽帧自适应采样（最多 120 帧）、每镜头一帧、关键帧最多 8 张。
- **隐私**：原始视频不上传；关键帧不写入服务端；提供删除入口。
