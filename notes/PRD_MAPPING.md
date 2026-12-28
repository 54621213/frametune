# PRD V2.0 功能映射

P0 逐条对照（PRD 5.1），实现位置与验证方式。表中的 `*.py` 路径对应 `server/` Python 参考实现；线上静态版的等价实现位于 `web/src/engine/`。

| 模块 | P0 功能 | 实现位置 | 验收 |
| --- | --- | --- | --- |
| 输入 | 视频上传：MP4/MOV、进度、时长、失败原因 | `web/src/App.tsx`、`web/src/analysis/video.ts`、`api.py /assets` | 格式/大小/时长校验，明确错误提示 |
| 输入 | 自然语言描述，不展示专业参数 | `App.tsx` Create / Result | 界面无 BPM、乐器、段落结构控件 |
| 视频理解 | 关键帧抽取 | `analysis/video.ts`（自适应间隔、每镜头代表帧、最多 8 张上传） | `frame_urls` 可访问 |
| 视频理解 | 镜头切换检测 | 同上（亮度直方图差异 + 闪光误检过滤 + 置信度） | `shot_list` 含起止时间、数量、置信度 |
| 视频理解 | 场景与情绪理解 | `providers/visual.py`（local 启发式 / 可选 LLM） | `scene_summary`、`mood_timeline` 可读摘要 |
| 配乐规划 | 匹配策略生成 | `music_brief.py` | 提示词含内容、情绪、节奏走向、卡点重点 |
| 音乐生成 | 第三方 API 接入，适配器可替换 | `providers/base.py`、`local.py`、`third_party.py`、`jobs.py` | 异步任务、错误处理、超时、可重试 |
| 结果 | 候选试听 | `components/Player.tsx`、版本切换 | 播放/暂停、进度条、版本不混淆 |
| 反馈 | 自然语言修改后重生成 | `App.tsx` regenerate + `music_brief.build(correction)` | 修改意见纳入新一轮提示词，生成新版本 |
| 下载 | 音频下载 | `api.py /api/audio`、`api.ts downloadAudio` | 有效 16-bit WAV，可播放 |
| 评测 | 事件与反馈记录 | `db.py emit`、`components/EventTrail.tsx` | 结果页可按项目查看完整链路 |

## 页面结构（PRD 7）

Landing / Create / Analysis / Generation / Result 全部实现；History 项目页为 P1，按 PRD 明确不做复杂账户体系，仅保留匿名 session 与项目 ID。

## 明确移除的功能（PRD 5.3）

乐器选择、BPM / 节拍参数、Build-up / Drop / 段落结构编辑、时间轴拖拽、语音避让、多轨 DAW —— 均未实现。用户用「节奏再轻快一点」「后半段更有推进感」这类自然语言表达。

## 验收标准（PRD 15）自检

- ✅ 上传支持格式视频，或仅输入自然语言描述开始任务
- ✅ 返回视频时长、镜头切换列表、关键帧与可读场景摘要
- ✅ 基于分析生成音乐，保存提示词、供应商、模型、任务状态与成本
- ✅ 试听、自然语言修改、触发新一轮生成
- ✅ 下载有效音频文件
- ✅ 每个项目可追踪从输入到下载的关键事件
- ⬜ 20 段测试视频内部评测：需按 `docs/EVALUATION.md` 准备素材后执行（脚本已就绪）
- ✅ 失败任务、超时、限流与不支持格式有明确处理
- ✅ 界面不要求填写专业音乐参数；无时间轴 / 多轨混音

## 作品集叙事（PRD 16）

仓库里可以直接展示：从复杂音乐编辑器收敛为自然语言视频配乐工具（5.3 移除项）、核心技术链路（ARCHITECTURE.md）、A/B/C 对照实验（eval/run_eval.py）、可解释的失败处理与指标埋点。相比堆功能，这个版本更强调「先验证需求、跑通闭环、评测质量、收集反馈」。
