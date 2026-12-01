"""
Texture generation for the Feel Lab.

A texture is a short (8-12s), sparse, atmospheric rendering of a musical
direction — just enough to let the user feel where the song is heading. It uses
the same procedural engine as the Beat Room, with a minimal arrangement.

Each direction has a sound family (core-path spec 15, requirement 4): on 22 Nov every direction was the same
piano and soft pad, so "Try something different" could not sound different. The family comes from the song's
words and hints, or from "Try something different", which moves to one not heard yet.
"""

from __future__ import annotations

import re
from typing import Any

from app.services.generation import theory, composer, renderer, fingerprint as fp_utils
from app.services.generation.rng import derive_seed, rng_for
from app.services.generation.styles import pick_style

TEXTURE_BARS = 4

# (name, sound for the keys part, sound for the soft background, the words that point at it). GM programs.
PALETTES: list[tuple[str, int, int, tuple[str, ...]]] = [
    ("piano", 0, 89, ("piano", "keys")),
    ("church", 19, 52, ("organ", "church", "choir", "worship", "gospel", "hymn", "praise")),
    ("guitar", 24, 48, ("guitar", "acoustic", "folk", "campfire", "country")),
    ("electric", 4, 94, ("electric piano", "synth", "r&b", "rnb", "lo-fi", "lofi", "neo soul", "electronic")),
    ("bells", 11, 53, ("bells", "vibraphone", "dreamy", "music box", "twinkly", "lullaby")),
    ("strings", 42, 48, ("strings", "violin", "cello", "orchestra", "orchestral", "cinematic", "film")),
]
MOVEMENTS = ("floating", "steady", "building", "driving")


def palette_for(fp: dict[str, Any]) -> int:
    """The direction's sound family: chosen explicitly, else pointed at by the song's own words and hints."""
    chosen = fp.get("texture_palette")
    if isinstance(chosen, int) and 0 <= chosen < len(PALETTES):
        return chosen
    words = " ".join(str(w).lower() for w in [*(fp.get("instrumentation_hints") or []), *(fp.get("genre_proximity") or [])])
    for i, (_, _, _, cues) in enumerate(PALETTES):
        if any(re.search(rf"\b{re.escape(c)}\b", words) for c in cues):
            return i
    return 0


DIFFERENT = re.compile(r"\b(something|quite|completely|totally|entirely|very)?\s*different\b|another (direction|one|way)|"
                       r"not (quite )?(it|right)|isn'?t (quite )?(it|right)|nope|try again|something else", re.I)


def wants_different(text: str, interpreted: dict[str, Any] | None = None) -> bool:
    if isinstance(interpreted, dict) and "wants_new_direction" in interpreted:
        flag = interpreted.get("wants_new_direction")
        if flag is True or (isinstance(flag, str) and flag.strip().lower() in ("true", "yes", "1")):
            return True
        if flag is False or (isinstance(flag, str) and flag.strip().lower() in ("false", "no", "0", "")):
            return False
    return bool(DIFFERENT.search(text or ""))


_CHANGE_RULES: tuple[tuple[tuple[str, ...], str, float], ...] = (
    (("darker", "darker", "moody", "heavier", "more sombre", "more somber"), "brightness", -0.25),
    (("brighter", "lighter", "hopeful", "sunnier"), "brightness", 0.25),
    (("warmer", "cosier", "cozier", "closer", "more intimate"), "warmth", 0.25),
    (("colder", "cooler", "more distant"), "warmth", -0.25),
    (("less busy", "simpler", "sparser", "less going on", "strip it back", "calmer"), "density", -0.35),
    (("busier", "fuller", "more going on", "more layered"), "density", 0.3),
    (("bigger", "more urgent", "more intense", "more driving"), "energy_level", 0.25),
    (("quieter", "hushed", "softer", "more hushed"), "energy_level", -0.25),
    (("slower", "less urgent"), "tempo_bpm", -10),
    (("faster", "quicker", "pick up the pace"), "tempo_bpm", 10),
)


def apply_direction_change(fp: dict[str, Any], change: str | None) -> dict[str, Any]:
    """Turn a plain-language shift into concrete sound parameters the renderer can use."""
    text = str(change or "").strip().lower()
    if not text:
        return {}
    current = fp_utils.normalize(fp)
    out: dict[str, Any] = {}
    for index, (_, _, _, cues) in enumerate(PALETTES):
        cues_list = "|".join(re.escape(cue) for cue in sorted(cues, key=len, reverse=True))
        if re.search(rf"\b(?:more|add|bring in|lean into)\b.{{0,30}}\b(?:{cues_list})\b", text):
            out["texture_palette"] = index
            hints = [str(h) for h in (fp.get("instrumentation_hints") or [])]
            if cues[0] not in hints:
                out["instrumentation_hints"] = [*hints, cues[0]]
            break
    for phrases, field, amount in _CHANGE_RULES:
        if any(re.search(rf"\b{re.escape(phrase)}\b", text) for phrase in phrases):
            if field == "tempo_bpm":
                out[field] = round(max(50, min(180, float(current[field]) + amount)), 2)
            else:
                out[field] = round(max(0.05, min(0.95, float(current[field]) + amount)), 2)
    return out


def contrast(fp: dict[str, Any], update: dict[str, Any] | None = None) -> dict[str, Any]:
    """Move to a sound family not heard yet, keeping any change the person's words already implied."""
    update = update or {}
    base = {**(fp or {}), **update}
    now = palette_for(base)
    heard = [h for h in (base.get("heard_palettes") or []) if isinstance(h, int)]
    heard = list(dict.fromkeys([*heard, now]))
    fresh = [i for i in range(len(PALETTES)) if i not in heard] or [i for i in range(len(PALETTES)) if i != now]
    out: dict[str, Any] = {"texture_palette": update.get("texture_palette", fresh[0]), "heard_palettes": heard}
    if "energy_level" not in update:
        energy = float(fp_utils.normalize(base)["energy_level"])
        out["energy_level"] = round(max(0.1, min(0.9, energy - 0.3 if energy >= 0.5 else energy + 0.3)), 2)
    if "tempo_feel" not in update:
        feel = base.get("tempo_feel") if base.get("tempo_feel") in MOVEMENTS else "steady"
        out["tempo_feel"] = MOVEMENTS[(MOVEMENTS.index(feel) + 2) % len(MOVEMENTS)]
    return out


TEXTURE_FINGERPRINT_FIELDS = (
    "key", "mode", "tempo_bpm", "tempo_feel", "energy_level", "density", "brightness", "warmth",
    "texture_palette", "genre_proximity", "instrumentation_hints",
)


def texture_seed(fingerprint: dict, variation: int = 0) -> dict:
    fp = fp_utils.normalize(fingerprint)
    style = pick_style(fp)
    palette = palette_for(fp)
    try:
        variation = max(0, int(variation))
    except (TypeError, ValueError, OverflowError):
        variation = 0
    music_seed = derive_seed(
        "feel-texture", variation, fp["key"], fp["mode"], fp["tempo_feel"],
        round(fp["energy_level"], 2), round(fp["density"], 2), round(fp["brightness"], 2),
        round(fp["warmth"], 2), palette,
    )
    prog = theory.build_progression(
        key=fp["key"],
        energy=fp["energy_level"],
        tempo_feel=fp["tempo_feel"],
        mode=fp["mode"],
        variant=rng_for(music_seed, "progression").randrange(8),
        extension=style.extension,
        seed=derive_seed(music_seed, "voicing"),
    )
    texture_density = fp["density"]
    layers = ["keys", "pad"]
    if fp["energy_level"] >= 0.55:
        layers.append("drums")
    if fp["tempo_feel"] in ("building", "driving") and fp["energy_level"] >= 0.4:
        layers.append("arp")
    snapshot = {k: fp.get(k) for k in TEXTURE_FINGERPRINT_FIELDS}
    snapshot["density"] = texture_density
    snapshot["texture_palette"] = palette
    return {"bars": TEXTURE_BARS, "palette": palette, "layers": layers, "harmony": prog,
            "seed": music_seed, "variation": variation, "fingerprint": snapshot}


def shape_tone(audio, warmth: float, brightness: float):
    """A gentle high/low shelf so warm and dark really sound different, without changing loudness."""
    import numpy as np

    x = np.asarray(audio, dtype=np.float64)
    peak = float(np.abs(x).max())
    if peak == 0 or x.size < 2:
        return np.asarray(audio)
    spectrum = np.fft.rfft(x, axis=0)
    freqs = np.fft.rfftfreq(x.shape[0], d=1.0 / renderer.SAMPLE_RATE)
    low_weight = 1.0 / (1.0 + (freqs / 1400.0) ** 2)
    tilt = (float(warmth) - float(brightness)) * 0.5
    gain = np.clip(1.0 + tilt * (2.0 * low_weight - 1.0), 0.45, 1.6)
    shaped = np.fft.irfft(spectrum * (gain if x.ndim == 1 else gain[:, None]), n=x.shape[0], axis=0)
    shaped *= peak / max(float(np.abs(shaped).max()), 1e-9)
    return shaped.astype(np.int16)


def generate_texture_wav(fingerprint: dict, variation: int = 0) -> bytes:
    """
    Render a short atmospheric texture from a fingerprint. Returns WAV bytes.
    Synchronous and CPU-bound — always call this from a background job, never
    directly in a request handler.
    """
    seed = texture_seed(fingerprint, variation)
    fp = fp_utils.normalize({**(fingerprint or {}), **seed["fingerprint"]})
    prog = seed["harmony"]
    texture_density = seed["fingerprint"]["density"]
    layers = seed["layers"]

    _, keys, pad, _ = PALETTES[seed["palette"]]
    ctx = composer.SectionContext(name="intro", index=seed["variation"], seed=seed["seed"],
                                   parts={"keys": {"preset": keys}, "pad": {"preset": pad},
                                          "arp": {"preset": keys}}, style=pick_style(fp),
                                   tempo_feel=fp["tempo_feel"])

    parts = composer.compose_section(
        section="intro",
        progression=prog,
        bars=TEXTURE_BARS,
        energy=fp["energy_level"],
        density=texture_density,
        layers=layers,
        ctx=ctx,
    )

    total_beats = TEXTURE_BARS * 4
    stems = [renderer.render_part(p, fp["tempo_bpm"], total_beats) for p in parts]
    mix = renderer.mix_stems(stems)
    mix = shape_tone(mix, fp["warmth"], fp["brightness"])
    return renderer.to_wav_bytes(mix)
