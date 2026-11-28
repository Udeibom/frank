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
    if isinstance(interpreted, dict):
        flag = interpreted.get("wants_new_direction")
        if flag is True or (isinstance(flag, str) and flag.strip().lower() in ("true", "yes", "1")):
            return True
    return bool(DIFFERENT.search(text or ""))


def contrast(fp: dict[str, Any], update: dict[str, Any] | None = None) -> dict[str, Any]:
    """Move to a sound family not heard yet, keeping any change the person's words already implied."""
    update = update or {}
    base = {**(fp or {}), **update}
    now = palette_for(base)
    heard = [h for h in (base.get("heard_palettes") or []) if isinstance(h, int)]
    heard = list(dict.fromkeys([*heard, now]))
    fresh = [i for i in range(len(PALETTES)) if i not in heard] or [i for i in range(len(PALETTES)) if i != now]
    out: dict[str, Any] = {"texture_palette": fresh[0], "heard_palettes": heard}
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
    texture_density = min(fp["density"], 0.45)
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
    return renderer.to_wav_bytes(mix)
