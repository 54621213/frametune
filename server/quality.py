"""Server-side bridge to the evaluation metrics (PRD 8.1 stage 5)."""
import importlib.util
import os

_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                     "eval", "metrics.py")
_spec = importlib.util.spec_from_file_location("frametune_metrics", _PATH)
metrics = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(metrics)


def evaluate(wav_path, brief, quality):
    brief = dict(brief)
    # The server holds the shot list in the analysis row, not in the brief;
    # shot density is reported by the client-side analysis view instead.
    return metrics.quality_report(wav_path, brief, quality)
