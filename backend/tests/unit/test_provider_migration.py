"""The migration to a provider per feature keeps what was used."""

import importlib.util
from pathlib import Path
from typing import Any

import pytest

from app.services.server_settings import ExternalServices

VERSIONS = Path(__file__).parents[2] / "alembic" / "versions"


def _choices(old: dict[str, Any], pro_required: bool) -> ExternalServices:
    path = VERSIONS / "20261231_c91d5e7a2b60_provider_per_feature.py"
    spec = importlib.util.spec_from_file_location("provider_per_feature", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    new = module.choices(old, pro_required=pro_required)
    assert "wikipedia" not in new
    return ExternalServices.model_validate(new)


@pytest.mark.parametrize(
    ("old", "pro_required", "biography", "lists", "notes"),
    [
        ({}, False, "wikipedia", "listenbrainz", "none"),
        ({"wikipedia": False}, False, "none", "listenbrainz", "none"),
        ({"lastfm_key_enc": "k"}, False, "lastfm", "lastfm", "lastfm"),
        # Refused without Pro: only what nothing else provides stays on Last.fm.
        ({"lastfm_key_enc": "k"}, True, "wikipedia", "lastfm", "none"),
        ({"lastfm_key_enc": "k", "wikipedia": False}, True, "lastfm", "lastfm", "none"),
        (
            {"lastfm_key_enc": "k", "listenbrainz_token_enc": "t"},
            True,
            "wikipedia",
            "listenbrainz",
            "none",
        ),
    ],
)
def test_sources(
    old: dict[str, Any], pro_required: bool, biography: str, lists: str, notes: str
) -> None:
    new = _choices(old, pro_required)
    assert new.biography_source == biography
    assert (new.similar_source, new.top_songs_source) == (lists, lists)
    assert new.album_notes_source == notes
    assert new.lastfm_key_enc == old.get("lastfm_key_enc")  # the keys stay


def test_the_rest() -> None:
    new = _choices({"musicbrainz": False, "fanart_key_enc": "f", "picture_source": "none"}, False)
    assert (new.musicbrainz, new.musicbrainz_books) == (False, False)
    assert new.cover_sources == ["deezer", "coverartarchive", "fanarttv"]
    assert (new.picture_source, new.fanart_key_enc) == ("none", "f")
