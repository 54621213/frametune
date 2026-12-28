"""Visual/LLM understanding adapter (PRD 8.2 "视觉理解模型 + LLM").

The browser performs frame sampling and shot-boundary detection; this adapter
turns the structured result into a readable scene/mood summary. The default
`local` heuristic needs no API key; an OpenAI-compatible endpoint can be
plugged in later without touching the rest of the pipeline.
"""
import json
import os
import urllib.request

MOOD_WORDS = {
    "海边": "开阔、自由", "旅行": "轻快、有旅途感", "山景": "开阔、沉静",
    "日落": "温暖、带希望感", "天空": "舒展、空灵", "城市": "流动、都市感",
    "咖啡": "温暖、生活化", "做饭": "轻松、日常", "探店": "轻快、好奇",
    "开箱": "明快、有期待", "宠物": "俏皮、柔软", "人物": "叙事、亲切",
    "慢镜头": "舒缓、延展", "延时": "流动、渐进", "食物": "温暖、愉悦",
    "室内": "私密、安静", "森林": "自然、沉静", "夜景": "静谧、微光", "公路": "推进、自由",
}


class VisualProvider:
    name = "local"

    def describe(self):
        return {"name": self.name, "llm": self.name != "local"}

    def refine(self, analysis, user_prompt=""):
        raise NotImplementedError


class LocalVisualProvider(VisualProvider):
    def refine(self, analysis, user_prompt=""):
        tags = list(analysis.get("visual_tags") or [])
        moods = []
        for t in tags:
            for k, v in MOOD_WORDS.items():
                if k in t and v not in moods:
                    moods.append(v)
        mood = "、".join(moods[:3]) or "自然、克制"
        shots = analysis.get("shot_list") or []
        density = analysis.get("shot_density") or (len(shots) / max(analysis.get("duration") or 30, 1))
        pace = "舒缓" if density < 0.15 else ("密集" if density > 0.45 else "适中")
        summary = analysis.get("scene_summary") or ""
        if not summary:
            summary = "画面以%s为主，共 %d 个镜头，切换节奏%s；整体氛围%s。" % (
                "、".join(tags[:4]) or "日常画面", len(shots), pace, mood)
        timeline = analysis.get("mood_timeline") or []
        if not timeline:
            timeline = [{"t": 0, "mood": mood, "label": "整体氛围"}]
        return {"scene_summary": summary, "mood": mood, "mood_timeline": timeline,
                "provider": self.name, "confidence": 0.72}


class OpenAICompatibleProvider(VisualProvider):
    name = "openai_compatible"

    def refine(self, analysis, user_prompt=""):
        url, key = os.environ.get("FRAMETUNE_LLM_URL"), os.environ.get("FRAMETUNE_LLM_KEY")
        if not (url and key):
            return LocalVisualProvider().refine(analysis, user_prompt)
        payload = {"model": os.environ.get("FRAMETUNE_LLM_MODEL", "gpt-4o-mini"),
                   "messages": [{"role": "system", "content":
                                 "你是视频配乐分析师。用一两句普通中文概括画面内容、情绪变化与镜头节奏，不要音乐术语。"},
                                {"role": "user", "content": json.dumps({
                                    "tags": analysis.get("visual_tags"),
                                    "shots": len(analysis.get("shot_list") or []),
                                    "density": analysis.get("shot_density"),
                                    "user_prompt": user_prompt}, ensure_ascii=False)}]}
        req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST",
                                     headers={"Authorization": "Bearer " + key,
                                              "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=25) as r:
                data = json.load(r)
            text = data["choices"][0]["message"]["content"].strip()
            base = LocalVisualProvider().refine(analysis, user_prompt)
            base.update({"scene_summary": text, "provider": self.name, "confidence": 0.85})
            return base
        except Exception:
            return LocalVisualProvider().refine(analysis, user_prompt)


def get_visual():
    return OpenAICompatibleProvider() if os.environ.get("FRAMETUNE_LLM_URL") else LocalVisualProvider()
