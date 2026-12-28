"""FrameTune evaluation runner (PRD 11.4 iteration experiments).

    python eval/run_eval.py                 # A/B/C comparison on synthetic cases
    python eval/run_eval.py --fixtures f.json  # shot-boundary F1 against labels

The three arms mirror PRD 11.4:
  A  text prompt only
  B  + video scene/mood understanding
  C  + shot density and important-cut guidance
"""
import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "server"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import metrics  # noqa: E402
import music_brief  # noqa: E402
import synthesis  # noqa: E402

OUT = os.path.join(ROOT, "eval", "out")

ARMS = [
    {"name": "A 仅文字描述", "duration": 24, "shots": [], "density": 0.0,
     "cuts": [], "tags": [], "summary": "", "prompt": "轻快、温暖的背景音乐"},
    {"name": "B 加入视频理解", "duration": 24,
     "shots": [{"index": i, "start": i * 4, "end": (i + 1) * 4} for i in range(6)],
     "density": 0.25, "cuts": [], "tags": ["旅行", "山景", "天空"],
     "summary": "旅行风景，山景与天空交替", "prompt": "为旅行视频配乐"},
    {"name": "C 加入镜头节奏指导", "duration": 24,
     "shots": [{"index": i, "start": i * 2.4, "end": (i + 1) * 2.4} for i in range(10)],
     "density": 0.42, "cuts": [2.4, 9.6, 16.8], "tags": ["城市", "快剪", "旅行"],
     "summary": "城市快剪，镜头切换密集", "prompt": "为城市快剪配乐"},
]


def run_arms():
    os.makedirs(OUT, exist_ok=True)
    rows = []
    for arm in ARMS:
        a = {"duration": arm["duration"], "shot_list": arm["shots"],
             "shot_density": arm["density"], "accent_cuts": arm["cuts"],
             "visual_tags": arm["tags"], "scene_summary": arm["summary"]}
        brief = music_brief.build(a, arm["prompt"])
        path = os.path.join(OUT, arm["name"][0] + ".wav")
        quality = synthesis.synthesize(brief, path)
        report = metrics.quality_report(path, brief, quality)
        rows.append({"arm": arm["name"], "bpm": brief["bpm"], "mode": brief["mode"],
                     "shot_density": report["shot_density"],
                     "beat_alignment_score": report["beat_alignment_score"],
                     "tempo_stability": report["tempo_stability"],
                     "audio_valid": report["audio_quality_checks"]["valid"],
                     "no_clipping": report["audio_quality_checks"]["no_clipping"],
                     "duration_ok": report["audio_quality_checks"]["duration_ok"]})
    with open(os.path.join(OUT, "report.json"), "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=2)
    head = f"{'实验':<20}{'BPM':>6}{'密度':>8}{'节拍贴合':>10}{'节拍稳定':>10}{'音频检查':>10}"
    print(head)
    print("-" * len(head))
    for r in rows:
        print(f"{r['arm']:<20}{r['bpm']:>6}{r['shot_density']:>8}"
              f"{r['beat_alignment_score']:>10}{r['tempo_stability']:>10}"
              f"{str(r['audio_valid'] and r['duration_ok']):>10}")
    print("\n已写出 eval/out/report.json 与三份 WAV 样例。")
    print("提示：节拍贴合只是辅助指标；真人盲测（内容/情绪/节奏 1-5 分）才是决策依据。")


def run_fixtures(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    rows = []
    for case in data:
        r = metrics.shot_boundary_f1(case["ground_truth"], case["detected"],
                                     case.get("tolerance", 0.5))
        r["name"] = case.get("name", "case")
        rows.append(r)
    print(json.dumps(rows, ensure_ascii=False, indent=2))
    print("平均 F1:", round(sum(r["f1"] for r in rows) / len(rows), 3))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--fixtures", help="JSON: [{name, ground_truth, detected, tolerance}]")
    args = ap.parse_args()
    if args.fixtures:
        run_fixtures(args.fixtures)
    else:
        run_arms()
