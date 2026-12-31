from pathlib import Path

import pytest

from app.library_manager import files
from app.library_manager.as_is import AsIsTagger
from app.library_manager.tagger import ImportMode, ImportOptions
from tests.audio import album_tracks


def test_safe_component() -> None:
    assert files.safe_component('AC/DC: "Live"?', "x") == "AC_DC_ _Live__"
    assert files.safe_component("  Album.  ", "x") == "Album"
    assert files.safe_component("...", "Unknown") == "Unknown"


def test_ensure_within(tmp_path: Path) -> None:
    inbox = tmp_path / "inbox"
    (inbox / "a").mkdir(parents=True)
    # The path keeps the configured form (not the real / UNC one), normalized.
    assert files.ensure_within(inbox / "a", [inbox]) == inbox / "a"
    assert files.ensure_within(inbox / "a" / ".." / "a", [inbox]) == inbox / "a"
    assert files.ensure_within(inbox, [inbox]) == inbox
    for outside in (tmp_path, inbox / ".." / "other", tmp_path / "inbox-other"):
        with pytest.raises(files.OutsideAllowedFolderError):
            files.ensure_within(outside, [inbox])


def test_find_album_folders(tmp_path: Path) -> None:
    for folder in ("A/Album 1", "A/Album 2/CD1", "B/Album 3", "B/.hidden"):
        (tmp_path / folder).mkdir(parents=True)
    for song in (
        "A/Album 1/01.mp3",
        "A/Album 2/CD1/01.flac",
        "B/Album 3/01.m4a",
        "B/.hidden/x.mp3",
    ):
        (tmp_path / song).write_bytes(b"x")
    (tmp_path / "B" / "notes.txt").write_text("not audio")
    found = [p.relative_to(tmp_path).as_posix() for p in files.find_album_folders(tmp_path)]
    assert found == ["A/Album 1", "A/Album 2/CD1", "B/Album 3"]


def test_remove_emptied_folder(tmp_path: Path) -> None:
    album = tmp_path / "Artist" / "Album"
    album.mkdir(parents=True)
    (album / "cover.jpg").write_bytes(b"x")
    (album / "album.nfo").write_text("x")
    removed = files.remove_emptied_folder(album, tmp_path)
    assert removed == [album, album.parent]  # the artist folder became empty too
    assert tmp_path.exists()


def test_remove_emptied_folder_keeps_unknown_files(tmp_path: Path) -> None:
    album = tmp_path / "Artist" / "Album"
    album.mkdir(parents=True)
    (album / "booklet.pdf").write_bytes(b"x")
    assert files.remove_emptied_folder(album, tmp_path) == []
    assert (album / "booklet.pdf").exists()


def _full_disk(source: Path, target: Path) -> None:
    target.write_bytes(source.read_bytes()[:3])
    raise OSError("No space left on device")


def test_failed_copy_leaves_nothing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source, target = tmp_path / "a.mp3", tmp_path / "library" / "b.mp3"
    source.write_bytes(b"content")
    target.parent.mkdir()
    monkeypatch.setattr("app.library_manager.files.shutil.copy2", _full_disk)
    with pytest.raises(OSError):
        files.transfer(source, target, move=False)
    assert list(target.parent.iterdir()) == []
    assert source.read_bytes() == b"content"


def test_move_to_another_disk(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def another_disk(*_: object) -> None:
        raise OSError("Invalid cross-device link")

    source, target = tmp_path / "a.mp3", tmp_path / "b.mp3"
    source.write_bytes(b"content")
    monkeypatch.setattr(Path, "rename", another_disk)
    files.transfer(source, target, move=True)
    assert not source.exists() and target.read_bytes() == b"content"
    files.undo_transfers([(source, target)], move=True)
    assert source.read_bytes() == b"content" and not target.exists()


@pytest.mark.parametrize("mode", [ImportMode.COPY, ImportMode.MOVE])
def test_failed_as_is_import_can_be_tried_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, mode: ImportMode
) -> None:
    sources = album_tracks(tmp_path / "inbox", "Band", "Album", 3)
    library = tmp_path / "library"
    items = files.read_items(sources[0].parent)
    options = ImportOptions(mode=mode)
    real, calls = files.transfer, 0

    def fails_at_the_third(source: Path, target: Path, *, move: bool) -> None:
        nonlocal calls
        calls += 1
        if calls == 3:
            raise OSError("No space left on device")
        real(source, target, move=move)

    with monkeypatch.context() as patched:
        patched.setattr("app.library_manager.as_is.transfer", fails_at_the_third)
        with pytest.raises(OSError):
            AsIsTagger().apply(items, None, library, options)
    assert all(s.exists() for s in sources)
    assert list(files.audio_files(library)) == []
    assert len(AsIsTagger().apply(items, None, library, options)) == 3
