from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from app.core.files import write_atomic


def test_concurrent_writers_leave_one_whole_file(tmp_path: Path) -> None:
    path = tmp_path / "cache" / "cover.jpg"
    contents = [bytes([n]) * 200_000 for n in range(8)]
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(lambda data: write_atomic(path, data), contents))
    assert path.read_bytes() in contents
    assert list(path.parent.iterdir()) == [path]  # no temporary file left


def test_a_failed_write_leaves_nothing(tmp_path: Path) -> None:
    folder = tmp_path / "in-the-way"
    folder.mkdir()
    (folder / "file").touch()
    with pytest.raises(OSError):
        write_atomic(folder, b"data")
    assert list(tmp_path.iterdir()) == [folder]
