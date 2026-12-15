"""
Thread-safe bounded TTL response cache for read-heavy analytics and metadata routes.
"""

from __future__ import annotations

import threading
import time
from typing import Any, Callable, Dict, Optional, Tuple


class TTLCache:
    """Bounded thread-safe in-memory TTL cache."""

    def __init__(self, max_items: int = 256) -> None:
        self._max_items = max(16, max_items)
        self._lock = threading.Lock()
        self._store: Dict[Tuple[Any, ...], Tuple[float, Any]] = {}

    def get(self, key: Tuple[Any, ...]) -> Optional[Any]:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if expires_at <= now:
                self._store.pop(key, None)
                return None
            return value

    def set(self, key: Tuple[Any, ...], value: Any, ttl_seconds: int = 60) -> None:
        if ttl_seconds <= 0:
            return
        now = time.monotonic()
        with self._lock:
            if len(self._store) >= self._max_items:
                # Evict expired entries first, then oldest entries
                expired = [k for k, (exp, _) in self._store.items() if exp <= now]
                for k in expired:
                    self._store.pop(k, None)
                if len(self._store) >= self._max_items:
                    oldest_key = min(self._store.items(), key=lambda item: item[1][0])[0]
                    self._store.pop(oldest_key, None)
            self._store[key] = (now + ttl_seconds, value)

    def invalidate_prefix(self, prefix: Tuple[Any, ...]) -> int:
        n = len(prefix)
        removed = 0
        with self._lock:
            keys = [k for k in self._store if len(k) >= n and k[:n] == prefix]
            for k in keys:
                self._store.pop(k, None)
                removed += 1
        return removed

    def clear(self) -> None:
        with self._lock:
            self._store.clear()

    def get_or_compute(
        self,
        key: Tuple[Any, ...],
        compute_fn: Callable[[], Any],
        ttl_seconds: int = 60,
    ) -> Any:
        cached = self.get(key)
        if cached is not None:
            return cached
        val = compute_fn()
        self.set(key, val, ttl_seconds=ttl_seconds)
        return val


ANALYTICS_CACHE = TTLCache(max_items=256)
