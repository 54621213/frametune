# FrameTune · AI 视频智能配乐

> 不用懂音乐，也不用手动找歌：上传视频或描述画面，FrameTune 理解内容、情绪与镜头节奏，生成贴合的器乐背景音乐。

依据 `FrameTune_PRD_V2.0_MVP验证版.docx` 实现的 **MVP 验证版** Web 应用。跑通了 PRD 第 4 节的完整闭环：输入 → 视频理解 → 配乐规划 → 音乐生成 → 试听/反馈/重生成 → 下载 → 全链路事件追踪，并带上 PRD 第 11 节的评测体系。

## 快速开始（零 API key / 零配置）

```bash
# 1) 启动后端（Python 3.10+，仅标准库）
python server/main.py                     # http://127.0.0.1:8770

# 2) 构建前端（另一个终端；已构建产物在 web/dist，可跳过）
cd web && npm install && npm run build

# 3) 打开
#    http://127.0.0.1:8770
```

前端开发模式：`cd web && npm run dev`（Vite 把 `/api` 代理到 8770）。

默认 `local` provider 用程序化器乐合成引擎离线生成 WAV，因此**不需要任何第三方音乐 API**、不产生费用，结果可复现，适合先验证需求与闭环。要接真实供应商见 [docs/PROVIDERS.md](docs/PROVIDERS.md)。

## 产品流程

| 步骤 | 页面 | 做了什么 |
| --- | --- | --- |
| 1 | Landing | 价值主张、上传入口、文字描述入口、示例提示词、隐私说明 |
| 2 | Create | 视频上传与进度、本地抽帧分析；或纯自然语言描述（无任何音乐参数） |
| 3 | Analysis | 关键帧缩略图、镜头列表与数量、场景/情绪摘要、节奏密度、重要切换点；一句话纠正理解方向 |
| 4 | Generation | 异步任务状态、阶段提示、失败重试 |
| 5 | Result | 候选试听、版本切换、四维评分、自然语言修改后重生成、WAV 下载、质量评测、全链路事件追踪 |

视频理解发生在**浏览器端**：`<video>` + Canvas 按自适应间隔抽帧，用亮度直方图差异检测 shot boundary，带闪光误检过滤与置信度；每个镜头取代表帧，另计算镜头时长分布、切换密度和重要切换点。原始视频不上传，只提交结构化结果与关键帧缩略图。

配乐规划把「内容 / 情绪 / 镜头密度 / 重要切换点」翻译成自然语言音乐指令（MusicBrief），再由 Provider 生成。重要切换点会吸附到最近的节拍，在附近加入轻微能量或音色呼应 —— 对应 PRD 6.3 的「有感知的节奏匹配」，而不是每个切镜都打鼓点。

## 目录结构

```
frametune/
├── server/                  # Python 标准库后端，零依赖
│   ├── main.py              # HTTP 服务 + 静态托管 + 音频/关键帧文件
│   ├── api.py               # REST 路由
│   ├── db.py                # SQLite，映射 PRD 第 9 节 9 张表
│   ├── jobs.py              # 异步生成任务（可替换为 Celery/RQ）
│   ├── music_brief.py       # 视频理解 → MusicBrief → 生成提示词
│   ├── synthesis.py         # 程序化器乐 WAV 合成引擎
│   ├── quality.py           # 服务端质量评测桥接
│   └── providers/           # Provider Adapter（音乐 + 视觉/LLM）
├── web/                     # React 18 + TypeScript + Vite
│   ├── src/analysis/video.ts# 浏览器端抽帧与镜头检测
│   ├── src/components/      # 步骤条 / 播放器 / 事件追踪
│   └── src/App.tsx          # 五步流程状态机
├── eval/                    # PRD 11.2 指标 + 11.4 A/B/C 实验
└── docs/                    # 架构、Provider、评测、PRD 映射
```

## 与 PRD 8.2 建议架构的取舍

PRD 建议的是生产级架构；MVP 验证版优先保证**任何人 clone 下来就能跑通闭环**，因此做了等价替换，接口与数据结构保持不变，后续可逐一升级：

| PRD 建议 | MVP 实现 | 升级条件 |
| --- | --- | --- |
| PostgreSQL | SQLite（表结构与 PRD 第 9 节一一对应） | 需要并发与多实例 |
| Redis + Celery / RQ | 守护线程 + 持久化 `generation_jobs` 状态 | 需要分布式任务与重试策略 |
| S3 兼容对象存储 | 本地 `server/data/`（音频、关键帧） | 需要多实例共享文件 |
| FFmpeg | 浏览器 Canvas 抽帧 + 直方图镜头检测 | 需要精确帧级分析或服务端预处理 |
| 视觉模型 + LLM | 启发式理解 + 可选 OpenAI 兼容适配器 | 拿到视觉/LLM API 预算 |
| 第三方音乐生成 API | 离线程序化合成（默认 `local` provider） | 完成 PRD 第 10 节供应商小样本测试 |
| Next.js | Vite + React + TS（同一技术族，无 SSR 需求） | 需要 SSR / 路由级优化 |

账号体系、项目历史、MP4 合成、时间轴编辑均按 PRD 2.2 / 5.3 明确不做。

## 评测

```bash
python eval/run_eval.py                        # A/B/C 三组生成 + 指标对比
python eval/run_eval.py --fixtures f.json      # 镜头检测 F1（人工标注）
```

指标：Shot Boundary F1、Shot Density、Beat Alignment Score、Tempo Stability、Audio Quality Checks（时长 / 静音 / 削波 / 损坏）。用户主观评价在结果页以 1–5 分收集画面匹配、情绪匹配、节奏贴合、整体喜欢程度四个维度。详见 [docs/EVALUATION.md](docs/EVALUATION.md)。

## 埋点与指标

`feedback_events` 记录 PRD 第 12 节的 `project_created`、`upload_completed`、`analysis_completed`、`generation_submitted`、`generation_completed`、`preview_played`、`version_selected`、`regeneration_requested`、`download_clicked`、`rating_submitted`，结果页底部可直接查看完整链路。`quality_reports` 保存每次生成的评测结果，`license_records` 保存供应商与条款版本。

## 隐私与授权

- 原始视频不离开浏览器；仅关键帧缩略图、结构化分析结果、生成音频和事件记录落盘。
- 结果页提供「删除本项目数据」，会删除关联音频与所有记录。
- `local` provider 的输出为本地合成；切换到第三方供应商前，必须按 PRD 第 10 / 13 节核查授权、数据政策与成本，`license_records` 默认标记为「商用前需核查条款」。
- 未获同意不将用户素材用于模型训练。

## 已知边界

- 浏览器解码能力决定可分析的视频编码；不支持的编码会给出明确提示并引导改用文字描述。
- 程序化合成是**验证闭环与匹配策略**的替身，不是基础音乐生成模型（PRD 2.2 明确不训练基础模型）。
- 音乐规划通过提示词与参数指导生成，不承诺毫秒级卡点（PRD 6.4）。
- 首版建议 15–60 秒视频；上传上限 200 MB / 300 秒。
