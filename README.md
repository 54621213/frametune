# FrameTune · AI 视频智能配乐

> 不用懂音乐，也不用手动找歌：上传视频或描述画面，FrameTune 理解内容、情绪与镜头节奏，生成贴合的器乐背景音乐。

依据 `FrameTune_PRD_V2.0_MVP验证版.docx` 实现的 **MVP 验证版**。跑通了 PRD 第 4 节的完整闭环：输入 → 视频理解 → 配乐规划 → 音乐生成 → 试听/反馈/重生成 → 下载 → 全链路事件追踪，并带上 PRD 第 11 节的评测体系。

## 在线访问（所有人可打开）

**https://54621213.github.io/frametune/**

这是一个**纯静态站点**，托管在 GitHub Pages（main 分支 `/docs`），免费、无需注册、无需 API key。原来的 Python 后端逻辑已完整移植到浏览器端，因此任何人打开链接就能用，没有服务器要维护，也不会产生调用费用。

| 项 | 说明 |
| --- | --- |
| 托管 | GitHub Pages，源为 `main` 分支的 `/docs` 目录 |
| 构建产物 | `docs/index.html` + `docs/assets/`（已提交，无需 CI） |
| 运行位置 | 全部在访客浏览器内：Canvas 抽帧、配乐规划、WAV 合成、评测、播放、下载 |
| 数据存放 | 项目元数据 `localStorage`，音频 Blob `IndexedDB`，均留在本机 |
| 外部请求 | 仅加载 CDN 上的匿名访问统计脚本；无任何业务 API |

## 快速开始

直接打开上面的链接即可。本地开发：

```bash
cd web
npm install
npm run dev        # http://localhost:5173
npm run build      # 输出到 ../docs/，提交后 Pages 自动更新
```

`vite.config.ts` 使用 `base: './'`，所以同一份产物在根路径、GitHub Pages 的 `/frametune/` 子路径或任意静态目录下都能直接打开，无需改资源地址。

可选的 Python 参考后端（用于研究、评测脚本、Provider 实验）：`python server/main.py`，默认读取 `docs/` 静态产物，零第三方依赖。它**不是**线上站点运行所必需的。

## 产品流程

| 步骤 | 页面 | 做了什么 |
| --- | --- | --- |
| 1 | Landing | 价值主张、上传入口、文字描述入口、示例提示词、隐私说明 |
| 2 | Create | 视频上传与进度、本地抽帧分析；或纯自然语言描述（无任何音乐参数） |
| 3 | Analysis | 关键帧缩略图、镜头列表与数量、场景/情绪摘要、节奏密度、重要切换点；一句话纠正理解方向 |
| 4 | Generation | 异步任务状态、阶段提示、失败重试 |
| 5 | Result | 候选试听、版本切换、四维评分、自然语言修改后重生成、WAV 下载、质量评测、全链路事件追踪 |

视频理解发生在**浏览器端**：`<video>` + Canvas 按自适应间隔抽帧，用亮度直方图差异检测 shot boundary，带闪光误检过滤与置信度；每个镜头取代表帧，另计算镜头时长分布、切换密度和重要切换点。原始视频不上传、不离开设备。

配乐规划把「内容 / 情绪 / 镜头密度 / 重要切换点」翻译成自然语言音乐指令（MusicBrief），再由程序化器乐合成引擎在浏览器里生成 16bit / 22050Hz 单声道 WAV。重要切换点会吸附到最近的节拍，在附近加入轻微能量或音色呼应 —— 对应 PRD 6.3 的「有感知的节奏匹配」，而不是每个切镜都打鼓点。

## 目录结构

```
frametune/
├── docs/                    # GitHub Pages 静态产物（index.html + assets/）
├── web/                     # React 18 + TypeScript + Vite 前端
│   ├── src/engine/          # 浏览器端引擎（原 Python 后端的等价移植）
│   │   ├── brief.ts         # 视频理解 → MusicBrief → 生成提示词
│   │   ├── visual.ts        # 场景/情绪摘要
│   │   ├── synthesis.ts     # 确定性程序化 WAV 合成（返回 Blob）
│   │   ├── quality.ts       # PRD 11.2 评测指标
│   │   ├── idb.ts           # IndexedDB 音频存储 + object URL 缓存
│   │   └── store.ts         # 本地状态机，接口形状与旧 REST API 一致
│   ├── src/analysis/video.ts# 浏览器端抽帧与镜头检测
│   ├── src/components/      # 步骤条 / 播放器 / 事件追踪
│   ├── src/App.tsx          # 五步流程状态机
│   └── vite.config.ts       # base './'，构建到 ../docs
├── server/                  # 可选 Python 参考后端（SQLite / REST / Provider Adapter）
├── eval/                    # PRD 11.2 指标 + 11.4 A/B/C 实验脚本
└── notes/                   # 架构、Provider、评测、PRD 映射文档
```

浏览器引擎与 Python 后端的输出形状完全一致，评测数值也已对齐（26 秒样本：573300 帧、peak 0.334、rms 0.1145、节拍贴合 0.62、节拍稳定 0.997），便于用同一套指标做对照实验。

## 与 PRD 8.2 建议架构的取舍

PRD 建议的是生产级架构；MVP 验证版优先保证**任何人打开链接就能跑通闭环**，因此做了等价替换，接口与数据结构保持不变，后续可逐一升级：

| PRD 建议 | MVP 实现 | 升级条件 |
| --- | --- | --- |
| 应用服务器 / 容器 | 纯静态 GitHub Pages，逻辑在浏览器 | 需要服务端算力或共享状态 |
| PostgreSQL | `localStorage` + `IndexedDB`（表语义映射到 store） | 需要账号体系与跨设备同步 |
| Redis + Celery / RQ | 浏览器异步任务状态机（Python 版为守护线程） | 需要分布式任务与重试策略 |
| S3 兼容对象存储 | `IndexedDB` 中的 WAV Blob | 需要跨设备分享音频 |
| FFmpeg | 浏览器 Canvas 抽帧 + 直方图镜头检测 | 需要精确帧级分析或服务端预处理 |
| 视觉模型 + LLM | 启发式理解 + 可选 OpenAI 兼容适配器 | 拿到视觉/LLM API 预算 |
| 第三方音乐生成 API | 离线程序化合成（默认 `local` provider） | 完成 PRD 第 10 节供应商小样本测试 |
| Next.js | Vite + React + TS（同一技术族，无 SSR 需求） | 需要 SSR / 路由级优化 |

账号体系、项目历史、MP4 合成、时间轴编辑均按 PRD 2.2 / 5.3 明确不做。要接真实供应商见 [notes/PROVIDERS.md](notes/PROVIDERS.md)。

## 评测

```bash
python eval/run_eval.py                        # A/B/C 三组生成 + 指标对比
python eval/run_eval.py --fixtures f.json      # 镜头检测 F1（人工标注）
```

指标：Shot Boundary F1、Shot Density、Beat Alignment Score、Tempo Stability、Audio Quality Checks（时长 / 静音 / 削波 / 损坏）。用户主观评价在结果页以 1–5 分收集画面匹配、情绪匹配、节奏贴合、整体喜欢程度四个维度。详见 [notes/EVALUATION.md](notes/EVALUATION.md)。

## 埋点与指标

事件状态机记录 PRD 第 12 节的 `project_created`、`upload_completed`、`analysis_completed`、`generation_submitted`、`generation_completed`、`preview_played`、`version_selected`、`regeneration_requested`、`download_clicked`、`rating_submitted`，结果页底部可直接查看完整链路。每次生成都附带质量评测报告。详见 [notes/ARCHITECTURE.md](notes/ARCHITECTURE.md)、[notes/PRD_MAPPING.md](notes/PRD_MAPPING.md)。

## 隐私与授权

- 原始视频不离开浏览器；关键帧以 data URL 直接渲染，不落服务器。
- 项目数据只存在访客本机（localStorage + IndexedDB），换设备或清浏览器数据即消失。
- 结果页提供「删除本项目数据」，会删除关联音频 Blob 与所有记录。
- `local` provider 的输出为本地合成；切换到第三方供应商前，必须按 PRD 第 10 / 13 节核查授权、数据政策与成本，授权状态默认标记为「商用前需核查条款」。
- 未获同意不将用户素材用于模型训练。

## 已知边界

- 浏览器解码能力决定可分析的视频编码；不支持的编码会给出明确提示并引导改用文字描述。
- 程序化合成是**验证闭环与匹配策略**的替身，不是基础音乐生成模型（PRD 2.2 明确不训练基础模型）。
- 音乐规划通过提示词与参数指导生成，不承诺毫秒级卡点（PRD 6.4）。
- 首版建议 15–60 秒视频；上传上限 200 MB / 300 秒。
