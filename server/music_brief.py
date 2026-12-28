"""Video understanding + user wording -> MusicBrief (PRD 8.1 stage 3).

This is the "matching strategy" in PRD 5.1: turn shot density, mood changes
and important cuts into a natural-language music instruction. No professional
parameters are ever exposed to the user.
"""
import json
import re

PROMPT_VERSION = "v2.0-mvp"

BRIGHT = ["轻快", "欢快", "明亮", "温暖", "希望", "治愈", "阳光", "开朗", "愉悦", "自由", "轻松", "可爱", "鲜活"]
MELAN = ["忧伤", "安静", "孤独", "沉思", "电影感", "氛围", "舒缓", "深情", "怀旧", "克制", "空灵", "低落"]
DRIVE = ["紧张", "激烈", "运动", "快剪", "推进", "燃", "有力", "冲击", "节奏感", "能量", "动感"]
SCENES = ["海边", "旅行", "山景", "天空", "日落", "城市", "漫步", "咖啡", "做饭", "探店",
          "开箱", "宠物", "人物", "慢镜头", "延时", "食物", "室内", "森林", "夜景", "公路"]


def _hits(text, words):
    return [w for w in words if w in text]


def _density_label(d):
    if d < 0.15:
        return "慢节奏"
    if d < 0.45:
        return "适中"
    return "快速"


def _clamp(v, a, b):
    return max(a, min(b, v))


def build(analysis, user_prompt="", correction="", provider="local"):
    """Return a MusicBrief dict. `analysis` is the VideoUnderstanding JSON."""
    a = analysis or {}
    duration = _clamp(float(a.get("duration") or 30), 15, 60)
    shots = a.get("shot_list") or []
    density = float(a.get("shot_density") or (len(shots) / max(duration, 1)))
    label = _density_label(density)
    text = " ".join([user_prompt or "", correction or "", a.get("scene_summary") or "",
                     " ".join(a.get("visual_tags") or [])])

    scenes = _hits(text, SCENES)
    bright, melan, drive = _hits(text, BRIGHT), _hits(text, MELAN), _hits(text, DRIVE)
    mode = "major" if len(bright) >= len(melan) else "minor"
    mood = "、".join((bright + melan + drive)[:3]) or ("开阔、自然" if mode == "major" else "内敛、叙事")

    bpm = {"慢节奏": 76, "适中": 96, "快速": 120}[label]
    energy = {"慢节奏": 0.42, "适中": 0.58, "快速": 0.76}[label]
    brightness = 0.68 if mode == "major" else 0.42
    percussion = {"慢节奏": 0.24, "适中": 0.48, "快速": 0.78}[label]

    # Natural-language revision (PRD 5.1 "自然语言修改"): only whole-feeling words.
    if re.search(r"更轻快|快一点|节奏再快|更欢快|活泼", correction):
        bpm += 12
        energy += 0.1
    if re.search(r"不要太忧伤|明亮一点|温暖一点|开心一点|别太沉重", correction):
        mode = "major"
        brightness = 0.78
        energy += 0.06
    if re.search(r"更安静|柔和一点|轻一点|不要太吵|收敛", correction):
        energy -= 0.14
        percussion -= 0.2
        bpm -= 8
    if re.search(r"更有推进感|后半段|更有力量|更燃|高潮", correction):
        energy += 0.1
        drive = drive or ["推进感"]
    if re.search(r"电影感|史诗|宏大", correction):
        brightness = 0.55
        energy += 0.05

    bpm = int(_clamp(bpm, 60, 150))
    energy = _clamp(energy, 0.2, 0.95)
    brightness = _clamp(brightness, 0.25, 0.9)
    percussion = _clamp(percussion, 0.08, 0.9)

    # Important cuts only, merged when too close (PRD 6.3: no mechanical 1:1 beat alignment).
    cuts = sorted(float(x) for x in (a.get("accent_cuts") or []) if 0 < float(x) < duration)
    merged = []
    for t in cuts:
        if not merged or t - merged[-1] >= max(1.6, 60 / bpm * 2):
            merged.append(round(t, 2))
    accents = merged[:8]

    beat = 60.0 / bpm
    beat_times = [round(i * beat, 2) for i in range(int(duration / beat) + 1)]

    scene_text = "、".join(scenes[:4]) or (a.get("scene_summary") or "画面内容")
    density_text = {"慢节奏": "镜头舒缓、留白较多，音乐保持连贯舒展",
                    "适中": "镜头切换适中，音乐以稳定的律动铺底",
                    "快速": "镜头切换密集，音乐需要更清晰的脉动与推进"}[label]
    accent_text = ("在约 " + "、".join("%.1fs" % t for t in accents) +
                   " 处形成轻微的能量或音色呼应，保持音乐自然连贯") if accents else "无需刻意强调切镜，保持整体连贯"
    energy_text = "后半段能量逐步抬升" if drive else "整体能量平稳，避免喧宾夺主"

    normalized = json.dumps({
        "content": scene_text, "mood": mood, "mode": mode, "bpm": bpm,
        "energy": round(energy, 2), "shot_density": label,
        "important_cuts": accents, "duration": round(duration, 1),
        "user_prompt": user_prompt, "correction": correction,
    }, ensure_ascii=False)

    generation_prompt = (
        "为一段 %.1f 秒的视频生成纯器乐背景音乐。画面内容：%s。情绪基调：%s（%s）。"
        "%s；%s。%s。不要人声，不要突兀的强鼓点堆叠，保持可作为背景的克制质感，"
        "结尾自然收束，可做淡出。整体节奏感受：%s。"
        % (duration, scene_text, mood, "明亮大调" if mode == "major" else "内敛小调",
           density_text, energy_text, accent_text, label)
    )

    return {
        "normalized_brief": normalized,
        "generation_prompt": generation_prompt,
        "bpm": bpm, "mode": mode, "mood": mood, "energy": round(energy, 2),
        "brightness": round(brightness, 2), "percussion": round(percussion, 2),
        "duration": round(duration, 1), "shot_density_label": label,
        "shot_density": round(density, 3), "accent_times": accents, "beat_times": beat_times,
        "provider": provider, "prompt_version": PROMPT_VERSION,
        "scene_text": scene_text,
    }
