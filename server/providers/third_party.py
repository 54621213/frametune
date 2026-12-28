"""Optional third-party music API adapter (PRD 10: one primary vendor, adapter
keeps the business layer vendor-agnostic).

Configure with:
  FRAMETUNE_MUSIC_PROVIDER=third_party
  FRAMETUNE_MUSIC_API_URL=https://vendor.example/v1/generations
  FRAMETUNE_MUSIC_API_KEY=...
  FRAMETUNE_MUSIC_TIMEOUT=180

Expected contract (adapt `submit`/`poll` for a real vendor):
  POST {url} {"prompt": ..., "duration": ..., "instrumental": true}
       -> {"job_id": "..."}
  GET  {url}/{job_id} -> {"status": "succeeded|failed|running", "audio_url": "..."}
The adapter is intentionally small: only these two methods know the vendor's
field names. Nothing else in the codebase reads them.
"""
import json
import os
import time
import urllib.error
import urllib.request

from .base import MusicProvider, register


@register
class ThirdPartyProvider(MusicProvider):
    name = "third_party"
    model = os.environ.get("FRAMETUNE_MUSIC_MODEL", "vendor-instrumental-v1")

    def _headers(self):
        key = os.environ.get("FRAMETUNE_MUSIC_API_KEY", "")
        return {"Authorization": "Bearer " + key, "Content-Type": "application/json",
                "User-Agent": "FrameTune/2.0"}

    def available(self):
        return bool(os.environ.get("FRAMETUNE_MUSIC_API_URL") and os.environ.get("FRAMETUNE_MUSIC_API_KEY"))

    def _request(self, url, method="GET", payload=None, timeout=30):
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers=self._headers())
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)

    def submit(self, brief):
        return self._request(os.environ["FRAMETUNE_MUSIC_API_URL"], "POST", {
            "prompt": brief["generation_prompt"],
            "duration": brief["duration"],
            "instrumental": True,
        })

    def poll(self, job_id):
        base = os.environ["FRAMETUNE_MUSIC_API_URL"].rstrip("/")
        return self._request("%s/%s" % (base, job_id))

    def generate(self, brief, out_path):
        if not self.available():
            raise RuntimeError("third_party provider not configured (see docs/PROVIDERS.md)")
        timeout = float(os.environ.get("FRAMETUNE_MUSIC_TIMEOUT", "180"))
        started = time.time()
        task = self.submit(brief)
        job_id = task.get("job_id") or task.get("id")
        if not job_id:
            raise RuntimeError("vendor did not return a job_id")
        last = None
        while time.time() - started < timeout:
            last = self.poll(job_id)
            state = last.get("status")
            if state == "succeeded":
                url = last.get("audio_url") or last.get("url")
                if not url:
                    raise RuntimeError("vendor returned no audio_url")
                req = urllib.request.Request(url, headers=self._headers())
                with urllib.request.urlopen(req, timeout=60) as r, open(out_path, "wb") as f:
                    f.write(r.read())
                return {"duration": brief["duration"], "provider": self.name,
                        "model": self.model, "provider_job_id": job_id,
                        "latency": round(time.time() - started, 2),
                        "cost": float(os.environ.get("FRAMETUNE_MUSIC_COST", "0"))}
            if state == "failed":
                raise RuntimeError("vendor generation failed: %s" % last.get("error", "unknown"))
            time.sleep(2)
        raise TimeoutError("vendor generation timed out after %ss (last=%s)" % (timeout, last))
