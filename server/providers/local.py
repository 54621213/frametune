"""Default offline provider: procedural instrumental synthesis.

Zero API key, zero cost, deterministic output - ideal for running the MVP
closed loop and the PRD 11.4 A/B/C experiments before choosing a vendor.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from synthesis import synthesize, SR  # noqa: E402
from .base import MusicProvider, register  # noqa: E402


@register
class LocalProvider(MusicProvider):
    name = "local"
    model = "frametune-procedural-v1"

    def available(self):
        return True

    def generate(self, brief, out_path):
        quality = synthesize(brief, out_path)
        quality.update({"provider": self.name, "model": self.model,
                        "sample_rate": SR, "cost": 0.0})
        return quality
