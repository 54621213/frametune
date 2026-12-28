# FrameTune · AI 影像配乐

依据 `FrameTune_PRD_V2.0_MVP验证版.docx` 实现的 MVP 验证版 Web 应用。实现 PRD 第 4 节的处理链路：输入 → 画面分析 → 配乐规划 → 音乐生成 → 试听 / 反馈 / 重生成 → 下载 → 事件追踪，并包含 PRD 第 11 节的评测指标。

## 部署

| 项 | 说明 |
| --- | --- |
| 站点 | `https://54621213.github.io/frametune/` |
| 仓库 | `https://github.com/54621213/frametune` |
| 托管方式 | GitHub Pages，源为 `main` 分支 `/docs` 目录 |
| 构建产物 | `docs/index.html` 与 `docs/assets/`，随代码提交 |
| 运行依赖 | 无服务端进程；使用本地合成时无业务网络请求 |
| 远程生成 | Kie.ai、MusicGPT 站点试用（需管理员开通）、ACE-Step 1.5 官方 Space 和自备网关 |

页面逻辑在浏览器内执行。项目元数据存于 `localStorage`，生成的音频存于 `IndexedDB`。远程生成方式、代理部署与环境变量见 [proxy/README.md](proxy/README.md)。

## 使用图片配乐

选择「上传图片」，加入 1–20 张 JPG、PNG 或 WebP 图片，每张不超过 20 MB。用箭头调整顺序，再设置总时长（10–180 秒）。多张图片平分时长。提示词指定的总时长优先，修改时长后转场点按比例更新。单张图片没有切换点。

浏览器对缩略图统计亮度、冷暖、饱和度和反差。画面由暗转亮时默认渐强，反向时渐弱。此分析无法识别具体人物、地点或故事，可在描述里补充场景和配器。输出是配乐音频。

## 云端自由编曲

在「生成服务」或分析结果页选择 Kie.ai、MusicGPT 或 ACE-Step。原始描述和每次修改都会传给模型，后写的要求优先。可以直接写「手碟、非洲复节奏，前半段留白」。云端不套用本地的 15 种预设。展开「查看完整生成提示词」可预览原文、待应用的修改、目标时长和画面转场提示。图片和视频仍在浏览器中处理，请勿在描述里写入敏感信息。

Kie.ai 和 MusicGPT 共用[站点代理](https://frametune-proxy.vercel.app/health)，分别计算全站剩余次数。普通用户无需填写密钥或代理地址。未开通、额度耗尽或无法核实状态时，页面会禁止提交。两者均为纯器乐模式，最终时长和编曲由模型决定。部署和启用方法见[代理说明](proxy/README.md)。默认保留本地合成，不自动切换服务。

## 使用 ACE-Step 1.5

在「画面理解与配乐设定」页选择「ACE-Step 1.5 · 免费额度」，展开完整提示词确认编曲方向，再点生成。该模式通过 [官方 Space](https://huggingface.co/spaces/ACE-Music/Ace-Step-v1.5) 的 Gradio API 提交一首器乐曲，只发送生成描述、速度、调式等参数。生成成功后下载 MP3。

- 匿名请求可能被 ZeroGPU 拒绝。可在「生成服务」填入本人免费账号的 [细粒度令牌](https://huggingface.co/settings/tokens)，仅授予调用 Spaces 的权限。令牌只保留在页面内存中，仅通过 X-HF-Authorization 发往指定的官方空间。清空输入框或刷新后移除。
- [免费额度与排队规则](https://huggingface.co/docs/hub/spaces-zerogpu) 由平台决定。测试连接只读取接口信息。匿名实测曾收到任务 ID 后返回空错误，不能保证有可用额度。本站不自动重试、不自动切换付费网关。只想使用免费额度时，请使用无付费余额的免费账号，或选择本地合成。
- 参考 [ACE-Step 1.5 教程](https://github.com/ace-step/ACE-Step-1.5/blob/main/docs/en/Tutorial.md)，传入完整编曲要求、排除项、目标时长和 `[Instrumental]`。未指定速度时由模型选择 BPM，不强制指定调号或四拍子。实际音色、时长、节拍和转场以模型返回为准。
- 例如输入「雨夜，怀旧爵士，电钢琴，90 BPM，45 秒，不要鼓」，再依次输入「慢一点」「缩短 10 秒」。保留爵士与无鼓要求，目标改为 80 BPM、35 秒。

## 功能

| 阶段 | 功能 |
| --- | --- |
| 输入 | 上传视频（MP4 / MOV / WebM，≤200 MB，≤300 秒）、1–20 张图片或文字描述 |
| 视频理解 | 浏览器端 Canvas 抽帧、亮度直方图差异检测镜头切换、闪光误检过滤、每镜头代表帧、切换密度与重要切换点 |
| 配乐规划 | 将画面内容、情绪词、镜头密度、重要切换点及用户描述解析为 MusicBrief；重要切换点吸附到最近节拍 |
| 音乐生成 | 浏览器端程序化合成（16bit / 22050Hz 单声道 WAV）、官方 ACE-Step 1.5 Space，或经 Serverless 代理调用外部音乐生成服务；生成任务以状态机异步推进 |
| 结果 | 播放器、多版本切换、四维 1–5 分评分、自然语言修改后重生成、音频下载、质量评测面板、事件链路展示 |
| 数据 | 结果页提供删除本项目数据入口 |

### 自然语言控制维度

用户输入与后续修改语句经 `web/src/engine/intent.ts` 解析为显式生成参数，修改语句优先级高于初始描述：

| 维度 | 示例输入 | 影响 |
| --- | --- | --- |
| 时长 | `时长 45 秒`、`1分30秒`、`加长`、`缩短` | WAV 时长，范围 10–180 秒 |
| 风格 | `爵士`、`电子`、`钢琴`、`电影感`、`Lo-fi` | 和弦进行、音阶、波形、鼓型、swing、能量曲线 |
| 配器 | `用钢琴`、`不要鼓` | 配器列表、鼓组开关 |
| 速度 | `节奏再轻快一点`、`90 BPM`、`慢一点` | BPM，范围 40–200 |
| 情绪 / 力度 | `明亮一点`、`更安静`、`更有推进感` | 大小调、能量、亮度 |

解析结果在分析结果页「当前配乐设定」中展示，包含时长、风格、配器、BPM、情绪基调与节奏，以及本次识别到的意图标签。

风格预设定义于 `web/src/engine/styles.ts`，共 15 套：轻器乐铺底、氛围环境、钢琴独奏、爵士、Lo-fi 嘻哈、电子、民谣木吉他、电影配乐、摇滚、古典室内乐、国风、波萨诺瓦、合成器浪潮、放克、流行。每套预设使用和弦进行、音阶、和弦音程、波形、分层幅度、16 步鼓型网格、琶音密度、swing 与淡出时长的独立配置。

## 构建与运行

```bash
cd web
npm ci
node test.mjs      # 图片时间轴、意图修订、Gradio 响应与本地 WAV 验证
npm run dev        # 开发服务器
npm run build      # 类型检查 + 构建，输出到 ../docs/
```

`vite.config.ts` 使用 `base: './'`，产物可在根路径或子路径下加载。构建输出直接写入 `docs/`，提交后 GitHub Pages 自动更新。

可选的 Python 参考实现：`python server/main.py`（仅标准库，读取 `docs/` 静态产物）。该实现用于评测脚本与 Provider 实验，不是静态站点的运行依赖。

## 目录结构

```
frametune/
├── docs/                    # GitHub Pages 静态产物
├── web/                     # React 18 + TypeScript + Vite
│   ├── src/engine/
│   │   ├── intent.ts        # 自然语言 → 控制参数
│   │   ├── styles.ts        # 15 套风格预设
│   │   ├── brief.ts         # 视频理解 + 意图 → MusicBrief
│   │   ├── visual.ts        # 场景 / 情绪摘要
│   │   ├── synthesis.ts     # 风格化 WAV 合成（返回 Blob）
│   │   ├── quality.ts       # PRD 11.2 指标
│   │   ├── idb.ts           # IndexedDB 音频存储与 object URL 缓存
│   │   ├── ace.ts           # ACE-Step 1.5 官方 Space 直连
│   │   ├── providers.ts     # 远程生成客户端：提交 / 轮询 / 音频取回
│   │   └── store.ts         # 本地状态机，接口形状对应 REST API
│   ├── src/analysis/        # 视频抽帧、镜头检测和图片色彩分析
│   ├── src/components/      # 步骤条 / 播放器 / 事件追踪
│   └── src/App.tsx          # 流程状态机
├── proxy/                   # 可选 Serverless 生成代理
│   ├── core.js              # 平台无关的协议与上游适配
│   ├── worker.js            # Cloudflare Worker 入口
│   ├── api/frame.js         # Vercel Function 入口
│   └── selftest.mjs         # 代理协议自测
├── server/                  # 可选 Python 参考后端
├── eval/                    # 指标与 A/B/C 实验脚本
└── notes/                   # 架构、Provider、评测、PRD 映射文档
```

## 评测

```bash
python eval/run_eval.py
python eval/run_eval.py --fixtures f.json
```

指标：Shot Boundary F1、Shot Density、Beat Alignment Score、Tempo Stability、Audio Quality Checks（时长 / 静音 / 削波 / 完整性）。结果页以 1–5 分收集画面匹配度、情绪匹配度、节奏贴合度、整体喜欢程度。详见 [notes/EVALUATION.md](notes/EVALUATION.md)。

事件状态机记录 `project_created`、`upload_completed`、`analysis_completed`、`generation_submitted`、`generation_completed`、`preview_played`、`version_selected`、`regeneration_requested`、`download_clicked`、`rating_submitted`。

## 与 PRD 8.2 建议架构的差异

| PRD 建议 | 当前实现 | 升级条件 |
| --- | --- | --- |
| 应用服务器 / 容器 | 静态 GitHub Pages，逻辑在浏览器 | 需要服务端算力或共享状态 |
| PostgreSQL | `localStorage` + `IndexedDB` | 需要账号体系与跨设备同步 |
| Redis + Celery / RQ | 浏览器异步状态机（Python 版为守护线程） | 需要分布式任务与重试策略 |
| S3 兼容对象存储 | `IndexedDB` 中的 WAV Blob | 需要跨设备分享音频 |
| FFmpeg | Canvas 抽帧 + 直方图镜头检测 | 需要帧级精确分析 |
| 视觉模型 + LLM | 启发式理解 + 可选 OpenAI 兼容适配器 | 取得视觉 / LLM API 资源 |
| 第三方音乐生成 API | 本地合成、ACE-Step 公共空间或自部署代理 | 完成 PRD 第 10 节供应商测试并部署代理 |
| Next.js | Vite + React + TS | 需要 SSR 或路由级优化 |

账号体系、项目历史、MP4 合成、时间轴编辑按 PRD 2.2 / 5.3 不在本版范围内。Provider 接入方式见 [notes/PROVIDERS.md](notes/PROVIDERS.md)。

## 数据与授权

- 图片和原始视频不离开浏览器；关键帧以 data URL 渲染，不写入服务端。
- 项目数据仅存于访客本机，清除浏览器数据后不可恢复。
- 结果页的删除入口会移除关联音频 Blob 与全部记录。
- 程序化合成输出在本地生成；本地合成的授权状态标记为「商用前需核查条款」。
- 自部署网关模式下，配乐参数经代理转发至上游，网关密钥保存在代理环境变量中。生成内容的商用范围与数据政策以所接入服务的条款为准，结果页标记为「由上游服务生成」。

## 已知限制

- 默认合成引擎为程序化器乐生成，不是基础音乐生成模型（PRD 2.2）；风格表现为预设模板。使用 Suno 或自定义 ACE-Step 网关需要部署 `proxy/` 并配置上游密钥。
- 远程音频不执行波形级实测，质量面板中的节拍指标为配乐规划值。
- 自然语言解析基于关键词与正则，未覆盖的表述不会改变生成参数；解析结果以「当前配乐设定」为准。
- 不承诺毫秒级卡点（PRD 6.4）；重要切换点按最近节拍做能量或音色呼应。
- 视频分析受浏览器解码能力限制；不支持的编码会提示改用文字描述。
- 建议视频时长 15–60 秒；音乐时长可通过提示词设为 10–180 秒。
