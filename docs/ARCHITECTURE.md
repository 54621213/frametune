# 系统架构

## 数据流（PRD 8.1 推荐工作流）

```
视频文件 / 文字描述
      │  浏览器端：Canvas 抽帧、直方图差异镜头检测、关键帧、节奏统计
      ▼
VideoUnderstanding JSON ──► video_analyses
      │  视觉/LLM Adapter（local 启发式，或 OpenAI 兼容端点）
      ▼
MusicBrief（内容 / 情绪 / 镜头密度 / 重要切换点 / BPM / 能量）
      │  自然语言生成提示词，不含用户可见的专业参数
      ▼
Provider Adapter ──► local 离线合成 / third_party 异步 API
      │  异步 generation_jobs（queued → running → succeeded | failed）
      ▼
WAV 候选 ──► media_assets + music_versions + license_records
      │  质量评测（音频检查、节拍贴合、节拍稳定）──► quality_reports
      ▼
试听 / 选择 / 评分 / 自然语言修改 / 下载 ──► feedback_events
```

## 模块职责

| 模块 | 职责 | 不负责 |
| --- | --- | --- |
| `web/src/analysis/video.ts` | 抽帧、shot boundary、置信度、闪光过滤、关键帧、节奏密度 | 视觉语义（交给 Adapter） |
| `server/api.py` | 校验、路由、事件埋点、拼装响应 | 供应商字段格式 |
| `server/music_brief.py` | 匹配策略：把理解结果转成音乐意图与提示词 | 生成音频 |
| `server/providers/` | 隔离供应商，适配器接口 `generate(brief, out_path)` | 业务规则 |
| `server/synthesis.py` | 确定性程序化器乐合成（pad / bass / pluck / kick / hat） | 模型训练 |
| `server/jobs.py` | 异步任务、版本与授权记录、失败处理 | 任务队列中间件 |
| `eval/metrics.py` | PRD 11.2 自动化指标 | 主观评分 |

## REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 版本、Provider 状态 |
| GET | `/api/providers` | 可用供应商 |
| POST | `/api/projects` | 创建项目（匿名 session） |
| GET/DELETE | `/api/projects/{id}` | 项目全链路详情 / 删除数据 |
| POST | `/api/projects/{id}/assets` | 登记视频元数据（格式/大小/时长校验） |
| POST | `/api/projects/{id}/analysis` | 提交理解结果，生成 MusicBrief |
| POST | `/api/projects/{id}/brief` | 用一句话纠正理解方向 |
| POST | `/api/projects/{id}/generations` | 创建异步生成任务 |
| GET | `/api/jobs/{id}` | 任务状态、耗时、成本、错误 |
| GET | `/api/projects/{id}/versions` | 版本、音频、质量报告、授权 |
| GET | `/api/audio/{asset_id}` | WAV 文件 |
| GET | `/api/frames/{pid}/{name}` | 关键帧缩略图 |
| POST | `/api/projects/{id}/feedback` | 试听/选择/评分/下载等埋点 |
| GET | `/api/projects/{id}/events` | 全链路事件 |

## 数据表（PRD 第 9 节）

`projects`、`media_assets`、`video_analyses`、`music_briefs`、`generation_jobs`、`music_versions`、`feedback_events`、`license_records`，另加 `quality_reports` 保存 PRD 8.1 的 QualityReport。MVP 采用匿名 `session_id`，未启用 `users` 表（PRD 9 允许）。

## 设计原则落地

- **供应商可替换**：业务层只见 `MusicBrief` 与 `generate()`；`third_party.py` 是唯一知道供应商字段名的地方。
- **异步优先**：任务状态持久化，页面轮询可恢复；失败写入 `error` 并支持重试。
- **结果可追踪**：`generation_jobs` 记录 provider/model/cost/latency，`music_versions.prompt_snapshot` 保存每次提示词。
- **先轻量分析**：抽帧自适应采样（最多 120 帧）、每镜头一帧、关键帧最多 8 张。
- **隐私优先**：原始视频不上传；提供删除入口；授权状态单独记录。
