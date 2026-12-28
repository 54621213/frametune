"""FrameTune evaluation metrics (PRD 11.2).

Pure standard library so the evaluation scripts run anywhere the server runs.
`beat_alignment_score` is a diagnostic, never the only quality signal.
"""
import math
import os
import struct
import wave


def shot_boundary_f1(ground_truth, detected, tolerance=0.5):
    """Match cuts by nearest time within tolerance; returns precision/recall/f1."""
    gt = sorted(ground_truth)
    dt = sorted(detected)
    used = set()
    tp = 0
    for g in gt:
        for i, d in enumerate(dt):
            if i not in used and abs(d - g) <= tolerance:
                used.add(i)
                tp += 1
                break
    precision = tp / len(dt) if dt else 0.0
    recall = tp / len(gt) if gt else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {"precision": round(precision, 3), "recall": round(recall, 3),
            "f1": round(f1, 3), "matched": tp,
            "ground_truth": len(gt), "detected": len(dt)}


def shot_density(shots, duration):
    return round(len(shots) / max(duration, 0.001), 3)


def beat_alignment_score(accent_times, beat_times, tolerance=0.25):
    """How close important cuts are to a musical beat (0..1)."""
    if not accent_times or not beat_times:
        return 0.0
    scores = []
    for a in accent_times:
        d = min(abs(b - a) for b in beat_times)
        scores.append(max(0.0, 1 - d / tolerance))
    return round(sum(scores) / len(scores), 3)


def tempo_stability(beat_times):
    if len(beat_times) < 3:
        return 0.0
    gaps = [beat_times[i + 1] - beat_times[i] for i in range(len(beat_times) - 1)]
    mean = sum(gaps) / len(gaps)
    if mean <= 0:
        return 0.0
    sd = math.sqrt(sum((g - mean) ** 2 for g in gaps) / len(gaps))
    return round(max(0.0, 1 - sd / mean), 3)


def audio_quality_checks(path, expected_duration=None):
    """Duration, silence, clipping, corruption and basic sanity checks."""
    out = {"valid": False, "path": os.path.basename(path)}
    try:
        with wave.open(path, "rb") as w:
            n, sr, ch, sw = w.getnframes(), w.getframerate(), w.getnchannels(), w.getsampwidth()
            raw = w.readframes(n)
            out.update({"sample_rate": sr, "channels": ch, "sample_width": sw,
                        "frames": n, "duration": round(n / sr, 2)})
        if sw != 2:
            out["error"] = "expected 16-bit PCM"
            return out
        values = struct.unpack("<%dh" % (len(raw) // 2), raw[:len(raw) // 2 * 2])
        peak = max(abs(v) for v in values) / 32768.0
        rms = math.sqrt(sum(v * v for v in values) / len(values)) / 32768.0
        clipped = sum(1 for v in values if abs(v) >= 32700) / len(values)
        silent = sum(1 for v in values if abs(v) < 64) / len(values)
        out.update({"peak": round(peak, 3), "rms": round(rms, 4),
                    "clipping_ratio": round(clipped, 5), "silence_ratio": round(silent, 3),
                    "duration_ok": expected_duration is None or abs(n / sr - expected_duration) < 1.0,
                    "no_clipping": clipped < 0.001, "not_silent": silent < 0.9, "valid": True})
    except Exception as e:
        out["error"] = str(e)
    return out


def quality_report(path, brief, extra=None):
    checks = audio_quality_checks(path, brief.get("duration"))
    beats = brief.get("beat_times") or []
    # A cut can be at most half a beat away from the nearest beat on a grid,
    # so the tolerance scales with tempo instead of using a fixed window.
    tol = max(0.25, (60.0 / (brief.get("bpm") or 96)) / 2)
    report = {
        "audio_quality_checks": checks,
        "shot_density": brief.get("shot_density", shot_density(brief.get("shot_list_proxy") or [],
                                                               brief.get("duration", 30))),
        "beat_alignment_score": beat_alignment_score(brief.get("accent_times") or [], beats, tol),
        "beat_alignment_tolerance": round(tol, 3),
        "tempo_stability": tempo_stability(beats),
        "bpm": brief.get("bpm"),
        "prompt_version": brief.get("prompt_version"),
    }
    if extra:
        report["generation"] = {k: extra.get(k) for k in ("provider", "model", "cost", "latency")}
    return report
