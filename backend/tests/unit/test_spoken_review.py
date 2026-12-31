import shutil
from pathlib import Path

import pytest

from app.library_manager import files
from app.library_manager.spoken_review import (
    AUDIOBOOK,
    Entry,
    SpokenMetadata,
    clean_chapter,
    clean_title,
    find_units,
    place,
)
from tests.audio import make_track


@pytest.mark.parametrize(
    ("raw", "clean"),
    [
        ("3 HARRY POTTER AND THE PRISONER OF AZKABAN", "Harry Potter and the Prisoner of Azkaban"),
        (
            "HP03: Harry Potter And The Prisoner Of Azkaban",
            "Harry Potter And The Prisoner Of Azkaban",
        ),
        ("The Hobbit (Unabridged) [MP3 64kbps]", "The Hobbit"),
        ("1984", "1984"),
        ("Dune Audiobook", "Dune"),
    ],
)
def test_clean_title(raw: str, clean: str) -> None:
    assert clean_title(raw) == clean


@pytest.mark.parametrize(
    ("raw", "clean"),
    [
        ("CH01 OWL POST", "Owl Post"),
        ("Chapter 01 - The Boy Who Lived_01", "The Boy Who Lived"),
        ("Chapter 01 - The Worst Birthday 01", "The Worst Birthday"),
        (
            "Carl's Doomsday Scenario: Dungeon Crawler Carl, Book 2",
            "Carl's Doomsday Scenario: Dungeon Crawler Carl, Book 2",
        ),
        ("Track 3. Hello", "Hello"),
        ("Chapter 3", "Chapter 3"),
        ("1984", "1984"),
    ],
)
def test_clean_chapter(raw: str, clean: str) -> None:
    assert clean_chapter(raw) == clean


def test_disc_folders_belong_to_their_book(tmp_path: Path) -> None:
    for folder in (
        "Series/Book 1/CD1",
        "Series/Book 1/CD 2",
        "Series/Book 2",
        "Series/Book 3/Part 1",
    ):
        make_track(tmp_path / folder / "01", title="x")
    units = find_units(tmp_path / "Series")
    names = [[p.relative_to(tmp_path).as_posix() for p in unit] for unit in units]
    assert sorted(names) == [
        ["Series/Book 1", "Series/Book 1/CD1", "Series/Book 1/CD 2"],
        ["Series/Book 2"],
        ["Series/Book 3", "Series/Book 3/Part 1"],
    ]


@pytest.mark.parametrize(
    ("title", "series", "clean"),
    [
        (
            "Harry Potter and the Prisoner of Azkaban, Book 3",
            "Harry Potter",
            "Harry Potter and the Prisoner of Azkaban",
        ),
        (
            "Carl's Doomsday Scenario: Dungeon Crawler Carl, Book 2",
            "Dungeon Crawler Carl",
            "Carl's Doomsday Scenario",
        ),
        ("The Way of Kings (Book 1)", "The Stormlight Archive", "The Way of Kings"),
        ("Dune", None, "Dune"),
    ],
)
def test_audible_titles_without_their_series(title: str, series: str | None, clean: str) -> None:
    from app.external.books import without_series

    assert without_series(title, series) == clean


@pytest.mark.parametrize("move", [False, True])
def test_failed_copy_can_be_tried_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, move: bool
) -> None:
    sources = [make_track(tmp_path / "inbox" / f"0{n}", title=f"C{n}") for n in (1, 2)]
    root = tmp_path / "books"
    metadata = SpokenMetadata(
        title="Dune", author="Frank Herbert", entries=[Entry(str(s), s.stem) for s in sources]
    )
    real_copy = shutil.copy2

    def disk_full_at_the_second(source: Path, target: Path) -> None:
        if Path(source).name == sources[1].name:
            Path(target).write_bytes(b"truncated")
            raise OSError("No space left on device")
        real_copy(source, target)

    def another_disk(*_: object) -> None:
        raise OSError("Invalid cross-device link")

    with monkeypatch.context() as patched:
        patched.setattr("app.library_manager.files.shutil.copy2", disk_full_at_the_second)
        patched.setattr(Path, "rename", another_disk)
        with pytest.raises(OSError):
            place(AUDIOBOOK, metadata, root, move=move, cover=None)
    assert all(s.exists() for s in sources)
    assert list(files.audio_files(root)) == []

    placed = place(AUDIOBOOK, metadata, root, move=move, cover=None)
    assert len(placed.files) == 2
