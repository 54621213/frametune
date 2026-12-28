"""FrameTune persistence layer.

SQLite stands in for PostgreSQL in the MVP (PRD 8.2 allows a lightweight
start); every table mirrors a table from PRD section 9 so the schema can be
ported to Postgres without changing the API or business layer.
"""
import json
import os
import sqlite3
import threading
import time
import uuid

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
DB_PATH = os.path.join(DATA, "frametune.db")
FRAMES = os.path.join(DATA, "frames")
AUDIO = os.path.join(DATA, "audio")
_lock = threading.Lock()


def new_id(prefix=""):
    return prefix + uuid.uuid4().hex[:16]


def now():
    return round(time.time(), 3)


SCHEMA = """
CREATE TABLE IF NOT EXISTS projects(
  id TEXT PRIMARY KEY, session_id TEXT, title TEXT, input_type TEXT,
  status TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS media_assets(
  id TEXT PRIMARY KEY, project_id TEXT, kind TEXT, storage_key TEXT,
  duration REAL, format TEXT, size INTEGER, checksum TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS video_analyses(
  id TEXT PRIMARY KEY, project_id TEXT, shot_list_json TEXT, scene_summary TEXT,
  mood_timeline_json TEXT, rhythm_json TEXT, frame_urls_json TEXT,
  duration REAL, shot_density REAL, visual_tags_json TEXT,
  analysis_version TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS music_briefs(
  id TEXT PRIMARY KEY, project_id TEXT, user_prompt TEXT,
  normalized_brief TEXT, generation_prompt TEXT, brief_json TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS generation_jobs(
  id TEXT PRIMARY KEY, project_id TEXT, provider TEXT, model TEXT, status TEXT,
  provider_job_id TEXT, cost REAL, latency REAL, error TEXT,
  created_at REAL, finished_at REAL);
CREATE TABLE IF NOT EXISTS music_versions(
  id TEXT PRIMARY KEY, project_id TEXT, generation_job_id TEXT, asset_id TEXT,
  version_no INTEGER, prompt_snapshot TEXT, bpm REAL, duration REAL,
  accent_times_json TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS feedback_events(
  id TEXT PRIMARY KEY, project_id TEXT, version_id TEXT, event_type TEXT,
  rating REAL, comment TEXT, payload_json TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS license_records(
  id TEXT PRIMARY KEY, version_id TEXT, provider TEXT, terms_version TEXT,
  license_status TEXT, checked_at REAL);
CREATE TABLE IF NOT EXISTS quality_reports(
  id TEXT PRIMARY KEY, project_id TEXT, version_id TEXT, report_json TEXT, created_at REAL);
CREATE INDEX IF NOT EXISTS ix_events_project ON feedback_events(project_id, created_at);
CREATE INDEX IF NOT EXISTS ix_versions_project ON music_versions(project_id, version_no);
"""


def init():
    for d in (DATA, FRAMES, AUDIO):
        os.makedirs(d, exist_ok=True)
    with _lock, sqlite3.connect(DB_PATH) as c:
        c.executescript(SCHEMA)


def conn():
    c = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=15)
    c.row_factory = sqlite3.Row
    return c


def run(sql, args=()):
    with _lock, conn() as c:
        cur = c.execute(sql, args)
        return cur.lastrowid


def all_rows(sql, args=()):
    with conn() as c:
        return [dict(r) for r in c.execute(sql, args).fetchall()]


def one(sql, args=()):
    rows = all_rows(sql, args)
    return rows[0] if rows else None


def insert(table, **kw):
    cols = ",".join(kw)
    marks = ",".join("?" for _ in kw)
    run("INSERT INTO %s (%s) VALUES (%s)" % (table, cols, marks), tuple(kw.values()))
    return kw.get("id")


def update(table, id_, **kw):
    if not kw:
        return
    sets = ",".join("%s=?" % k for k in kw)
    run("UPDATE %s SET %s WHERE id=?" % (table, sets), tuple(kw.values()) + (id_,))


def emit(project_id, event_type, version_id=None, rating=None, comment=None, **payload):
    """One row per PRD 12 tracking event; powers the full-chain trace view."""
    return insert("feedback_events", id=new_id("ev_"), project_id=project_id,
                  version_id=version_id, event_type=event_type, rating=rating,
                  comment=comment, payload_json=json.dumps(payload, ensure_ascii=False),
                  created_at=now())


def project(pid):
    return one("SELECT * FROM projects WHERE id=?", (pid,))


def project_detail(pid):
    p = project(pid)
    if not p:
        return None
    p["assets"] = all_rows("SELECT * FROM media_assets WHERE project_id=? ORDER BY created_at", (pid,))
    p["analysis"] = one("SELECT * FROM video_analyses WHERE project_id=? ORDER BY created_at DESC", (pid,))
    p["brief"] = one("SELECT * FROM music_briefs WHERE project_id=? ORDER BY created_at DESC", (pid,))
    p["jobs"] = all_rows("SELECT * FROM generation_jobs WHERE project_id=? ORDER BY created_at", (pid,))
    p["versions"] = all_rows("SELECT * FROM music_versions WHERE project_id=? ORDER BY version_no", (pid,))
    p["events"] = all_rows("SELECT * FROM feedback_events WHERE project_id=? ORDER BY created_at", (pid,))
    return p
