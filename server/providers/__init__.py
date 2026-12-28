"""Provider registry. Importing this package registers all music providers."""
from .base import get, register, REGISTRY, MusicProvider  # noqa: F401
from . import local  # noqa: F401
from . import third_party  # noqa: F401
from .visual import get_visual  # noqa: F401

__all__ = ["get", "register", "REGISTRY", "MusicProvider", "get_visual"]
