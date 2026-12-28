# 评测体系

对应 PRD 第 11 节。线上静态版的浏览器实现位于 `web/src/engine/quality.ts`；下述 `eval/metrics.py` 为 Python 参考实现与实验脚本所用，指标定义一致。

## 自动化指标

| 指标 | 实现 | 用法 |
| --- | --- | --- |
| Shot Boundary F1 | `shot_boundary_f1(gt, detected, tolerance=0.5)` | 与人工标注比对，评估镜头检测可靠性 |
| Shot Density | `shot_density(shots, duration)` | 单位时间切换数，描述剪辑节奏 |
| Beat Alignment Score | `beat_alignment_score(accents, beats, tolerance=beat/2)` | 重要切换点与最近节拍的接近程度；**辅助比较，不作唯一质量指标** |
| Tempo Stability | `tempo_stability(beat_times)` | 相邻节拍间隔的变异系数，识别节奏漂移 |
| Audio Quality Checks | `audio_quality_checks(path, expected_duration)` | WAV 有效性、时长、静音、削波、损坏 |
| Generation Success Rate / Latency / Cost | `generation_jobs` 表统计 | 任务成功率、耗时、单位成本 |

Beat Alignment 的容差随 BPM 缩放：节拍网格上任一点距最近节拍最多半个 beat，用固定窗口会让指标失去区分度。

## 固定测试集（PRD 11.1）

仓库不附带视频素材（体积与授权原因）。建立内部评测集时，按 20–30 段短视频覆盖：

| 类型 | 观察点 |
| --- | --- |
| 旅行风景（海边、山景、城市漫步） | 氛围、情绪、画面变化 |
| 快节奏剪辑（运动、活动集锦、城市快剪） | 节奏密度、切换呼应 |
| 生活记录（咖啡、做饭、日常 Vlog） | 自然、轻松、不抢画面 |
| 产品展示（开箱、特写、商业展示） | 质感、情绪与节奏推进 |
| 人物 / 宠物 | 情绪识别、主体动作 |
| 慢镜头 / 叙事（日落、延时） | 音乐连贯性、情绪表达 |

每段记录人工参考标签（镜头切换时间点），但**不要求制作标准音乐答案**。标注文件示例：

```json
[{"name": "旅行片段", "ground_truth": [2.4, 7.1, 12.8],
  "detected": [2.5, 7.0, 13.0, 15.2], "tolerance": 0.5}]
```

```bash
python eval/run_eval.py --fixtures fixtures.json
```

## 迭代实验（PRD 11.4）

`python eval/run_eval.py` 生成三组确定性样例并输出对比：

| 实验 | 策略 |
| --- | --- |
| A | 仅用户文字描述 |
| B | 加入视频场景与情绪分析 |
| C | 在 B 基础上加入镜头密度与重要切换点指导 |

输出 `eval/out/report.json`（含 BPM、镜头密度、节拍贴合、节拍稳定、音频检查结果）与三份 WAV，可用来做盲测素材。若 C 没有显著改善，应优先优化镜头检测、抽帧与提示词，而不是增加编辑功能。

## 用户主观评价（PRD 11.3）

结果页以 1–5 分收集四个维度，写入 `rating_submitted` 事件：

- 画面匹配度：这段音乐是否适合视频内容？
- 情绪匹配度：是否表达了视频想传达的感觉？
- 节奏贴合度：是否跟得上镜头变化？
- 整体喜欢程度：是否愿意下载或使用？

自然语言修改意见进入 `regeneration_requested`，用于定位不满意原因。不要只问「好不好听」。

## MVP 核心指标（PRD 12.1）

事件表可直接聚合：激活率、闭环完成率、首次可用率、重生成率、匹配质量、任务成功率 / 耗时、单次任务成本与单个可用结果成本。
