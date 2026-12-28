"""Provider Adapter interface (PRD 8.3: business layer never depends on a
vendor's field names). Register a provider with @register and switch with the
FRAMETUNE_MUSIC_PROVIDER environment variable."""
import os

REGISTRY = {}
DEFAULT = "local"


def register(cls):
    REGISTRY[cls.name] = cls()
    return cls


def get(name=None):
    name = name or os.environ.get("FRAMETUNE_MUSIC_PROVIDER") or DEFAULT
    if name not in REGISTRY:
        raise ValueError("unknown music provider: %s (available: %s)" %
                         (name, ", ".join(REGISTRY)))
    return REGISTRY[name]


class MusicProvider:
    name = "base"
    model = "base"

    def available(self):
        return True

    def describe(self):
        return {"name": self.name, "model": self.model, "available": self.available()}

    def generate(self, brief, out_path):
        """Blocking generation. Runs inside the async job worker."""
        raise NotImplementedError
