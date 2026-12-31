from pathlib import Path

import pytest

from app.core.text import index_letter, normalize, strip_articles
from app.scanner.tags import (
    Contributor,
    _partial_date,  # pyright: ignore[reportPrivateUsage]
    build_track_tags,
    extract_picture,
    read_audio_file,
)
from tests.audio import COVER_JPG, FORMATS, make_track


@pytest.mark.parametrize("fmt", FORMATS)
def test_common_tags_in_every_format(tmp_path: Path, fmt: str) -> None:
    path = make_track(
        tmp_path / "track",
        fmt=fmt,
        title="Sleeper",
        artist="Deaf Election",
        albumartist="Deaf Election",
        album="Falling in Flames",
        tracknumber="3/10",
        discnumber="1/2",
        date="2012-05-11",
        genre="Metal",
        musicbrainz_albumid="e2799dc9-e1f2-4534-b579-96dde8043c61",
        releasetype="album",
    )
    audio = read_audio_file(path)
    assert audio is not None
    tags = audio.tags
    assert tags.title == "Sleeper"
    assert tags.artists == ["Deaf Election"]
    assert tags.display_artist == "Deaf Election"
    assert tags.album == "Falling in Flames"
    assert tags.album_artists == ["Deaf Election"]
    assert (tags.track_number, tags.track_total) == (3, 10)
    assert (tags.disc_number, tags.disc_total) == (1, 2)
    assert tags.date == "2012-05-11"
    assert tags.year == 2012
    assert tags.genres == ["Metal"]
    assert tags.mbz_album_id == "e2799dc9-e1f2-4534-b579-96dde8043c61"
    assert tags.release_types == ["album"]
    assert not tags.has_picture
    assert 900 <= audio.info.duration_ms <= 1200
    assert audio.info.channels == 2


@pytest.mark.parametrize("fmt", FORMATS)
def test_embedded_picture(tmp_path: Path, fmt: str) -> None:
    path = make_track(tmp_path / "track", fmt=fmt, title="x", picture=True)
    audio = read_audio_file(path)
    assert audio is not None and audio.tags.has_picture
    picture = extract_picture(path)
    assert picture == (COVER_JPG.read_bytes(), "image/jpeg")


@pytest.mark.parametrize("fmt", ["mp3", "flac", "m4a"])
def test_multi_valued_artists(tmp_path: Path, fmt: str) -> None:
    path = make_track(
        tmp_path / "track",
        fmt=fmt,
        title="Duet",
        artist="Alice feat. Bob",
        artists=["Alice", "Bob"],
        musicbrainz_artistid=["id-alice", "id-bob"],
    )
    audio = read_audio_file(path)
    assert audio is not None
    assert audio.tags.artists == ["Alice", "Bob"]
    assert audio.tags.artist_mbz_ids == ["id-alice", "id-bob"]
    assert audio.tags.display_artist == "Alice feat. Bob"


def test_raw_tag_mapping() -> None:
    tags = build_track_tags(
        {
            "title": ["  Song  "],
            "genre": ["Rock; Pop", "Rock"],
            "performer:guitar": ["Carol"],
            "composer": ["Dave"],
            "bpm": ["0"],
            "compilation": ["1"],
            "explicit": ["1"],
            "replaygain_track_gain": ["-7.25 dB"],
            "originalyear": ["1999"],
        },
        has_picture=False,
    )
    assert tags.title == "Song"
    assert tags.genres == ["Rock", "Pop"]
    assert Contributor("Carol", "performer", "guitar") in tags.contributors
    assert tags.composers == ["Dave"]
    assert tags.bpm is None
    assert tags.compilation
    assert tags.explicit_status == "explicit"
    assert tags.replaygain_track_gain == -7.25
    assert tags.year == 1999


def test_unreadable_file(tmp_path: Path) -> None:
    path = tmp_path / "broken.mp3"
    path.write_bytes(b"not audio")
    assert read_audio_file(path) is None


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("2012", "2012"),
        ("2012-05", "2012-05"),
        ("2012-05-11T10:00:00", "2012-05-11"),
        ("nope", None),
        (None, None),
    ],
)
def test_partial_date(value: str | None, expected: str | None) -> None:
    assert _partial_date(value) == expected


def test_text_helpers() -> None:
    assert normalize("  Beyoncé   Knowles ") == "beyonce knowles"
    assert strip_articles("The Dethalbum") == "Dethalbum"
    assert strip_articles("The") == "The"
    assert strip_articles("Theatre") == "Theatre"
    assert index_letter("Émilie") == "E"
    assert index_letter("2Pac") == "#"


def test_chapters_inside_a_file(tmp_path: Path) -> None:
    from mutagen.id3 import CHAP, ID3, TIT2

    path = make_track(tmp_path / "book", fmt="mp3", title="The Book")
    tags = ID3(path)
    # Out of order, one untitled, one past the end of the file (ignored).
    for element, start, title in [
        ("c2", 400, "Two"),
        ("c1", 0, "One"),
        ("c3", 700, None),
        ("c4", 5000, "Out"),
    ]:
        frames = [TIT2(encoding=3, text=[title])] if title else []
        tags.add(
            CHAP(element_id=element, start_time=start, end_time=start + 100, sub_frames=frames)
        )
    tags.save(path)
    audio = read_audio_file(path)
    assert audio is not None
    assert [(c.start_ms, c.title) for c in audio.chapters] == [
        (0, "One"),
        (400, "Two"),
        (700, "Chapter 3"),
    ]


def test_no_chapters(tmp_path: Path) -> None:
    audio = read_audio_file(make_track(tmp_path / "song", fmt="mp3", title="Song"))
    assert audio is not None
    assert audio.chapters == []


def test_series_of_an_audiobook() -> None:
    from app.scanner.tags import series_of

    assert series_of({"grouping": ["Discworld, Book 3"]}) == ("Discworld", "3")
    assert series_of({"grouping": ["The Expanse #4"]}) == ("The Expanse", "4")
    assert series_of({"grouping": ["Les Rois maudits, Tome 5"]}) == ("Les Rois maudits", "5")
    assert series_of({"grouping": ["Foundation Book 1.5"]}) == ("Foundation", "1.5")
    assert series_of({"grouping": ["Dune"]}) == ("Dune", None)
    # A series tag wins over the grouping; MP4 / ID3 "movement" fields too.
    assert series_of({"series": ["Mistborn"], "seriespart": ["2"], "grouping": ["x"]}) == (
        "Mistborn",
        "2",
    )
    assert series_of({"movementname": ["Wheel of Time"], "movement": ["9"]}) == (
        "Wheel of Time",
        "9",
    )
    assert series_of({}) == (None, None)


@pytest.mark.parametrize(
    ("value", "expected"),
    [("7", 7), ("20190512", None), ("-1", None), ("inf", None), ("nan", None), ("32767", 32767)],
)
def test_unbelievable_numbers_are_ignored(value: str, expected: int | None) -> None:
    tags = build_track_tags(
        {"tracknumber": [value], "discnumber": [value], "bpm": [value]}, has_picture=False
    )
    assert (tags.track_number, tags.disc_number, tags.bpm) == (expected, expected, expected)


def test_text_the_database_refuses_is_cleaned(tmp_path: Path) -> None:
    path = make_track(
        tmp_path / "song", fmt="flac", title="Bad\x0bname", artist="One\0Two", comment="a\nb"
    )
    audio = read_audio_file(path)
    assert audio is not None
    assert audio.tags.title == "Badname"
    assert audio.tags.artists == ["One", "Two"]  # NUL separates values
    assert audio.tags.comment == "a\nb"


def test_file_that_breaks_the_tag_reader(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(*_: object, **__: object) -> None:
        raise KeyError("damaged")

    monkeypatch.setattr("app.scanner.tags._raw_tags", broken)
    assert read_audio_file(make_track(tmp_path / "song", title="x")) is None
