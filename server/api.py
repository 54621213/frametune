"""FrameTune REST API. All state goes through db.py; all generation through
jobs.py; provider details stay behind providers/. No framework dependency."""
import base64
import json
import os
import re

import db
import jobs
import music_brief
from providers import get, REGISTRY, get_visual

EVENTS = {"preview_played", "version_selected", "regeneration_requested",
          "download_clicked", "rating_submitted", "analysis_corrected"}


class ApiError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


def _body(body):
    if isinstance(body, dict):
        return body
    try:
        return json.loads(body or "{}")
    except Exception:
        raise ApiError(400, "invalid JSON body")


def _project(pid):
    p = db.project(pid)
    if not p:
        raise ApiError(404, "project not found")
    return p


def _latest_analysis(pid):
    return db.one("SELECT * FROM video_analyses WHERE project_id=? ORDER BY created_at DESC", (pid,))


def _latest_brief(pid):
    return db.one("SELECT * FROM music_briefs WHERE project_id=? ORDER BY created_at DESC", (pid,))


def _save_brief(pid, analysis_row, user_prompt, correction=""):
    analysis = json.loads(analysis_row["shot_list_json"] or "{}") if analysis_row else {}
    if analysis_row:
        analysis = {
            "duration": analysis_row.get("duration") or analysis.get("duration") or 30,
            "shot_list": json.loads(analysis_row["shot_list_json"] or "[]"),
            "shot_density": analysis_row.get("shot_density") or analysis.get("shot_density") or 0,
            "visual_tags": json.loads(analysis_row.get("visual_tags_json") or "[]"),
            "scene_summary": analysis_row.get("scene_summary") or "",
            "mood_timeline": json.loads(analysis_row["mood_timeline_json"] or "[]"),
            "accent_cuts": json.loads(analysis_row.get("rhythm_json") or "{}").get("accent_cuts", []),
        }
    brief = music_brief.build(analysis, user_prompt, correction,
                              provider=get().name)
    db.insert("music_briefs", id=db.new_id("br_"), project_id=pid,
              user_prompt=user_prompt, normalized_brief=brief["normalized_brief"],
              generation_prompt=brief["generation_prompt"],
              brief_json=json.dumps(brief, ensure_ascii=False), created_at=db.now())
    return brief


def _frames(pid, frames):
    urls = []
    folder = os.path.join(db.FRAMES, pid)
    for i, data in enumerate(frames or []):
        m = re.match(r"data:image/(\w+);base64,(.+)", data, re.S)
        if not m:
            continue
        os.makedirs(folder, exist_ok=True)
        ext = "jpg" if m.group(1) in ("jpeg", "jpg") else m.group(1)
        name = "%02d.%s" % (i, ext)
        with open(os.path.join(folder, name), "wb") as f:
            f.write(base64.b64decode(m.group(2)))
        urls.append("/api/frames/%s/%s" % (pid, name))
    return urls


def handle(method, path, body=None):
    b = _body(body)
    parts = [p for p in path.split("/") if p]

    if method == "GET" and path == "/api/health":
        return {"ok": True, "product": "FrameTune", "version": "2.0-mvp",
                "providers": [p.describe() for p in REGISTRY.values()],
                "visual": get_visual().describe()}

    if method == "GET" and path == "/api/providers":
        return {"default": get().name, "available": [p.describe() for p in REGISTRY.values()],
                "visual": get_visual().describe()}

    if method == "POST" and path == "/api/projects":
        pid = db.new_id("pr_")
        db.insert("projects", id=pid, session_id=b.get("session_id") or "anonymous",
                  title=b.get("title") or "未命名配乐", input_type=b.get("input_type") or "text",
                  status="created", created_at=db.now())
        db.emit(pid, "project_created", input_type=b.get("input_type") or "text")
        return db.project_detail(pid)

    m = re.fullmatch(r"/api/projects/([^/]+)", path)
    if m and method == "GET":
        return db.project_detail(m.group(1)) or _raise404()
    if m and method == "DELETE":
        pid = m.group(1)
        _project(pid)
        vids = [v["id"] for v in db.all_rows("SELECT id FROM music_versions WHERE project_id=?", (pid,))]
        for v in db.all_rows("SELECT asset_id FROM music_versions WHERE project_id=?", (pid,)):
            a = db.one("SELECT storage_key FROM media_assets WHERE id=?", (v["asset_id"],))
            if a:
                f = os.path.join(db.ROOT, a["storage_key"])
                if os.path.exists(f):
                    os.remove(f)
        for vid in vids:
            db.run("DELETE FROM license_records WHERE version_id=?", (vid,))
        for t in ("media_assets", "video_analyses", "music_briefs", "generation_jobs",
                  "music_versions", "feedback_events", "quality_reports"):
            db.run("DELETE FROM %s WHERE project_id=?" % t, (pid,))
        db.run("DELETE FROM projects WHERE id=?", (pid,))
        return {"deleted": pid}

    m = re.fullmatch(r"/api/projects/([^/]+)/assets", path)
    if m and method == "POST":
        pid = m.group(1)
        _project(pid)
        fmt = (b.get("format") or b.get("mime") or "").lower()
        if fmt not in ("mp4", "mov", "video/mp4", "video/quicktime", "m4v", "webm"):
            raise ApiError(400, "unsupported video format (MP4 / MOV only)")
        size, duration = int(b.get("size") or 0), float(b.get("duration") or 0)
        if size > 200 * 1024 * 1024:
            raise ApiError(400, "file too large (max 200 MB)")
        if duration > 300:
            raise ApiError(400, "video too long for MVP (max 300 s; 15-60 s recommended)")
        aid = db.new_id("ast_")
        db.insert("media_assets", id=aid, project_id=pid, kind="video",
                  storage_key="", duration=duration, format=fmt, size=size,
                  checksum=b.get("checksum"), created_at=db.now())
        db.emit(pid, "upload_completed", duration=duration, size=size, format=fmt)
        db.update("projects", pid, status="uploaded")
        return {"id": aid, "duration": duration, "format": fmt, "size": size}

    m = re.fullmatch(r"/api/projects/([^/]+)/analysis", path)
    if m and method == "POST":
        pid = m.group(1)
        _project(pid)
        user_prompt = b.get("user_prompt") or ""
        refined = get_visual().refine(b, user_prompt)
        shots = b.get("shot_list") or []
        urls = _frames(pid, b.get("frames"))
        rhythm = {"shot_density": b.get("shot_density"), "accent_cuts": b.get("accent_cuts") or [],
                  "important_cuts": b.get("accent_cuts") or []}
        aid = db.new_id("an_")
        db.insert("video_analyses", id=aid, project_id=pid,
                  shot_list_json=json.dumps(shots, ensure_ascii=False),
                  scene_summary=refined["scene_summary"],
                  mood_timeline_json=json.dumps(refined.get("mood_timeline") or [], ensure_ascii=False),
                  rhythm_json=json.dumps(rhythm, ensure_ascii=False),
                  frame_urls_json=json.dumps(urls), analysis_version="v2.0-mvp",
                  duration=float(b.get("duration") or 30),
                  shot_density=float(b.get("shot_density") or 0),
                  visual_tags_json=json.dumps(b.get("visual_tags") or [], ensure_ascii=False),
                  created_at=db.now())
        row = db.one("SELECT * FROM video_analyses WHERE id=?", (aid,))
        brief = _save_brief(pid, row, user_prompt, b.get("correction") or "")
        db.emit(pid, "analysis_completed", shot_count=len(shots),
                shot_density=b.get("shot_density"), analysis_version="v2.0-mvp",
                provider=refined.get("provider"))
        db.update("projects", pid, status="analyzed")
        return {"analysis": {"id": aid, "scene_summary": refined["scene_summary"],
                             "mood": refined.get("mood"), "mood_timeline": refined.get("mood_timeline"),
                             "shot_list": shots, "frame_urls": urls, "rhythm": rhythm,
                             "confidence": refined.get("confidence")}, "brief": brief}

    m = re.fullmatch(r"/api/projects/([^/]+)/brief", path)
    if m and method == "POST":
        pid = m.group(1)
        _project(pid)
        brief = _save_brief(pid, _latest_analysis(pid), b.get("user_prompt") or "",
                            b.get("correction") or "")
        db.emit(pid, "analysis_corrected", comment=b.get("correction") or "")
        return brief

    m = re.fullmatch(r"/api/projects/([^/]+)/generations", path)
    if m and method == "POST":
        pid = m.group(1)
        _project(pid)
        row = _latest_brief(pid)
        if not row:
            raise ApiError(400, "no music brief yet; submit analysis or a text prompt first")
        brief = json.loads(row["brief_json"])
        correction = b.get("correction") or ""
        if correction:
            brief = _save_brief(pid, _latest_analysis(pid),
                                b.get("user_prompt") or row["user_prompt"] or "", correction)
            db.emit(pid, "regeneration_requested", comment=correction)
        jid = jobs.start_generation(pid, brief, b.get("provider"), correction)
        return {"job_id": jid, "status": "queued", "brief": brief}

    m = re.fullmatch(r"/api/jobs/([^/]+)", path)
    if m and method == "GET":
        j = db.one("SELECT * FROM generation_jobs WHERE id=?", (m.group(1),))
        return j or _raise404()

    m = re.fullmatch(r"/api/projects/([^/]+)/versions", path)
    if m and method == "GET":
        pid = m.group(1)
        vs = db.all_rows("SELECT * FROM music_versions WHERE project_id=? ORDER BY version_no", (pid,))
        for v in vs:
            v["asset"] = db.one("SELECT * FROM media_assets WHERE id=?", (v["asset_id"],))
            v["quality_report"] = db.one("SELECT report_json FROM quality_reports WHERE version_id=?", (v["id"],))
            if v["quality_report"]:
                v["quality_report"] = json.loads(v["quality_report"]["report_json"])
            v["license"] = db.one("SELECT * FROM license_records WHERE version_id=?", (v["id"],))
        return {"versions": vs}

    m = re.fullmatch(r"/api/projects/([^/]+)/events", path)
    if m and method == "GET":
        evs = db.all_rows("SELECT * FROM feedback_events WHERE project_id=? ORDER BY created_at", (m.group(1),))
        for e in evs:
            e["payload"] = json.loads(e["payload_json"] or "{}")
        return {"events": evs}

    m = re.fullmatch(r"/api/projects/([^/]+)/feedback", path)
    if m and method == "POST":
        pid = m.group(1)
        _project(pid)
        et = b.get("event_type")
        if et not in EVENTS:
            raise ApiError(400, "unknown event_type")
        db.emit(pid, et, version_id=b.get("version_id"), rating=b.get("rating"),
                comment=b.get("comment"), **{k: v for k, v in b.items()
                                             if k not in ("event_type", "version_id", "rating", "comment")})
        return {"ok": True}

    raise ApiError(404, "no route: %s %s" % (method, path))


def _raise404():
    raise ApiError(404, "not found")
