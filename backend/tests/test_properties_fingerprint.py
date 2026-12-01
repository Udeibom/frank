"""
Property-based tests for the musical fingerprint.

The fingerprint is built by an LLM, so its input is untrusted: any JSON value can
show up in any field. These properties assert the invariants the rest of the
engine relies on, for ALL inputs rather than hand-picked ones.
"""
from hypothesis import given, settings, strategies as st

from app.services.generation.fingerprint import normalize, texture_cache_key

# Anything json.loads could hand back (Python's json accepts NaN/Infinity too).
json_scalars = st.one_of(
    st.none(),
    st.booleans(),
    st.integers(),
    st.floats(allow_nan=True, allow_infinity=True),
    st.text(max_size=20),
    st.lists(st.integers(), max_size=3),
)

fingerprints = st.fixed_dictionaries(
    {},
    optional={
        "tempo_bpm": json_scalars,
        "tempo_feel": st.text(max_size=12),
        "key": st.text(max_size=12),
        "energy_level": json_scalars,
        "density": json_scalars,
        "brightness": json_scalars,
        "warmth": json_scalars,
        "genre_proximity": st.lists(st.text(max_size=8), max_size=4),
    },
)


@settings(deadline=None)   # the first calls warm caches; timing is not what is tested
@given(fingerprints)
def test_feel_fields_always_clamped_to_unit_range(fp):
    out = normalize(fp)
    for k in ("energy_level", "density", "brightness", "warmth"):
        assert 0.0 <= out[k] <= 1.0


@settings(deadline=None)   # the first calls warm caches; timing is not what is tested
@given(fingerprints)
def test_tempo_always_within_sane_bounds(fp):
    out = normalize(fp)
    assert isinstance(out["tempo_bpm"], (int, float))
    assert 50 <= out["tempo_bpm"] <= 180


def test_a_fractional_tempo_keeps_its_fraction():
    assert normalize({"tempo_bpm": 69.4})["tempo_bpm"] == 69.4
    assert normalize({"tempo_bpm": 90.0})["tempo_bpm"] == 90


@settings(deadline=None)   # the first calls warm caches; timing is not what is tested
@given(fingerprints)
def test_normalize_is_idempotent(fp):
    once = normalize(fp)
    assert normalize(once) == once


@settings(deadline=None)   # the first calls warm caches; timing is not what is tested
@given(fingerprints)
def test_key_is_never_empty(fp):
    assert normalize(fp)["key"]


def test_unsupported_fingerprint_hints_are_reported():
    out = normalize({"key": "C major", "mode": "lydian", "tempo_feel": "swung", "texture_palette": 99})
    assert out["mode"] == "major"
    assert out["tempo_feel"] == "steady"
    assert {"lydian", "swung", "texture_palette"} <= set(out["unsupported_hints"])


def test_mode_and_tone_shape_the_texture_cache_key():
    base = {"key": "C major", "warmth": 0.6, "brightness": 0.4}
    assert texture_cache_key({**base, "mode": "dorian"}) != texture_cache_key(base)
    assert texture_cache_key({**base, "warmth": 0.9}) != texture_cache_key(base)
    assert texture_cache_key({**base, "brightness": 0.9}) != texture_cache_key(base)


def test_each_direction_variation_has_its_own_cache_key():
    fp = {"key": "C major", "energy_level": 0.6}
    assert texture_cache_key(fp, 0) != texture_cache_key(fp, 1)


@settings(deadline=None)   # the first calls warm caches; timing is not what is tested
@given(fingerprints)
def test_cache_key_is_deterministic(fp):
    assert texture_cache_key(fp) == texture_cache_key(dict(fp))


@settings(deadline=None)   # the first calls warm caches; timing is not what is tested
@given(fingerprints, st.lists(st.text(max_size=8), max_size=4))
def test_cache_key_tracks_every_render_choice(fp, genres):
    from dataclasses import asdict

    from app.services.generation.styles import pick_style
    from app.services.generation.texture import palette_for

    a = texture_cache_key(fp)
    other = {**fp, "genre_proximity": genres}
    b = texture_cache_key(other)
    same = (palette_for(fp), asdict(pick_style(fp))) == (palette_for(other), asdict(pick_style(other)))
    assert (a == b) is same


@settings(deadline=None)   # the first calls warm caches; timing is not what is tested
@given(st.floats(allow_nan=True, allow_infinity=True))
def test_any_float_tempo_never_crashes_normalize(bpm):
    """Regression found by property testing: int(float('inf')) raises
    OverflowError, which normalize() did not catch. json.loads accepts
    Infinity, so an LLM reply could trigger it."""
    out = normalize({"tempo_bpm": bpm})
    assert 50 <= out["tempo_bpm"] <= 180
