"""Writing files that several requests may write or read at the same time."""

import time
import uuid
from pathlib import Path

_TRIES = 5


def write_atomic(path: Path, data: bytes) -> None:
    """Writes `path` (its folder is created): readers see the old or the new content, never
    a part, and concurrent writers do not disturb each other. Blocking."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        temporary.write_bytes(data)
        for attempt in range(1, _TRIES + 1):
            try:
                temporary.replace(path)
                return
            except PermissionError:  # Windows: someone is reading or replacing it right now
                if attempt == _TRIES:
                    raise
                time.sleep(0.02 * attempt)
    finally:
        temporary.unlink(missing_ok=True)
