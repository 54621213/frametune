"""Async generation jobs (PRD 8.3 "异步优先").

The MVP uses a daemon worker thread with persisted job state; the interface is
the same one a Celery/RQ worker would implement, so swapping the executor does
not change the API, the events or the result records.
"""
import json
import os
import threading
import time

import db
from providers import get
from quality import evaluate

TERMS_VERSION = "mvp-local-v1"


def start_generation(project_id, brief, provider_name=None, correction=""):
    provider = get(provider_name)
    if not provider.available():
        raise RuntimeError("provider %s is not configured" % provider.name)
    job_id = db.new_id("job_")
    db.insert("generation_jobs", id=job_id, project_id=project_id,
              provider=provider.name, model=provider.model, status="queued",
              provider_job_id=None, cost=0.0, latency=None, error=None,
              created_at=db.now(), finished_at=None)
    db.update("projects", project_id, status="generating")
    db.emit(project_id, "generation_submitted", provider=provider.name,
            model=provider.model, prompt_version=brief.get("prompt_version"),
            correction=correction)
    threading.Thread(target=_work, args=(job_id, project_id, brief, provider, correction),
                     daemon=True).start()
    return job_id


def _work(job_id, project_id, brief, provider, correction):
    started = time.time()
    db.update("generation_jobs", job_id, status="running")
    try:
        version_id = db.new_id("ver_")
        out_path = os.path.join(db.AUDIO, version_id + ".wav")
        quality = provider.generate(brief, out_path)
        version_no = len(db.all_rows("SELECT id FROM music_versions WHERE project_id=?", (project_id,))) + 1
        asset_id = db.new_id("ast_")
        db.insert("media_assets", id=asset_id, project_id=project_id, kind="audio",
                  storage_key=os.path.relpath(out_path, db.ROOT).replace("\\", "/"),
                  duration=quality.get("duration"), format="wav",
                  size=os.path.getsize(out_path), checksum=None, created_at=db.now())
        db.insert("music_versions", id=version_id, project_id=project_id,
                  generation_job_id=job_id, asset_id=asset_id, version_no=version_no,
                  prompt_snapshot=brief["generation_prompt"], bpm=brief["bpm"],
                  duration=quality.get("duration"),
                  accent_times_json=json.dumps(brief["accent_times"]), created_at=db.now())
        db.insert("license_records", id=db.new_id("lic_"), version_id=version_id,
                  provider=provider.name, terms_version=TERMS_VERSION,
                  license_status="review_terms_before_commercial_use", checked_at=db.now())
        report = evaluate(out_path, brief, quality)
        db.insert("quality_reports", id=db.new_id("qr_"), project_id=project_id,
                  version_id=version_id, report_json=json.dumps(report, ensure_ascii=False),
                  created_at=db.now())
        db.update("generation_jobs", job_id, status="succeeded",
                  provider_job_id=quality.get("provider_job_id"),
                  cost=quality.get("cost", 0.0), latency=round(time.time() - started, 2),
                  finished_at=db.now())
        db.update("projects", project_id, status="ready")
        db.emit(project_id, "generation_completed", version_id=version_id,
                duration=quality.get("duration"), cost=quality.get("cost", 0.0),
                latency=round(time.time() - started, 2), provider=provider.name,
                beat_alignment=report.get("beat_alignment_score"))
    except Exception as e:
        db.update("generation_jobs", job_id, status="failed", error=str(e),
                  latency=round(time.time() - started, 2), finished_at=db.now())
        db.update("projects", project_id, status="failed")
        db.emit(project_id, "generation_failed", error=str(e))
