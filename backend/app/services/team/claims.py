"""
Frank never says it did what it didn't (core-path spec 15, requirement 2.3).

On 22 Nov the person said "it's too fast" three times. Frank answered "I slowed the groove" while the change it
made only loosened the drums: the speed never moved. Now a request about speed always becomes a real speed
change, and a reply that talks about speed without one is replaced with the truth.
"""
from __future__ import annotations

import re
from typing import Optional

_SLOWER = re.compile(r"\b(too fast|too quick|too rushed|rushed|rushing|slow (it )?down|slower|more slowly|calmer pace|"
                     r"slow(er)? speed|reduce the speed|less fast|half ?time)\b", re.I)
_FASTER = re.compile(r"\b(too slow|dragging|drags|speed (it )?up|faster|quicker|more pace|pick up the pace|"
                     r"increase the speed|double ?time)\b", re.I)
_HALF_SPEED = re.compile(r"\b(?:half[\s-]?time|half(?: the)? speed|halve(?: it| the (?:speed|beat)))\b", re.I)
_DOUBLE_SPEED = re.compile(r"\b(?:double[\s-]?time|double(?: the)? (?:speed|tempo)|twice as fast)\b", re.I)
_SPEED_TALK = re.compile(r"\b(slow(ed|er|ing)?|fast(er)?|speed|pace|tempo|quicker|bpm|half[\s-]?time|double[\s-]?time)\b", re.I)
_A_LOT = re.compile(r"\b(much|way|a lot|really|very|too)\b", re.I)
_SPEED_SIZE = {"a_little": "a little", "a_lot": "a lot", "half": "half", "double": "double"}


def speed_wanted(text: str) -> Optional[tuple[str, str]]:
    """("slower"|"faster", "a_little"|"a_lot"|"half"|"double") when the person asks about speed, else None."""
    if _HALF_SPEED.search(text or ""):
        return "slower", "half"
    if _DOUBLE_SPEED.search(text or ""):
        return "faster", "double"
    slower, faster = bool(_SLOWER.search(text or "")), bool(_FASTER.search(text or ""))
    if slower == faster:
        return None
    return ("slower" if slower else "faster", "a_lot" if _A_LOT.search(text or "") else "a_little")


def talks_about_speed(text: str) -> bool:
    return bool(_SPEED_TALK.search(text or ""))


def fix_speed(person: str, reply: str, ops: list[dict]) -> tuple[str, list[dict]]:
    """
    The reply and operations, made honest about speed. A speed request with no speed change gets one added; a
    reply that talks about speed when nothing changes speed is replaced.
    """
    speed_ops = [o for o in ops if isinstance(o, dict) and o.get("op") in ("slower", "faster")]
    wanted = speed_wanted(person)
    explicit = wanted if wanted and wanted[1] in ("half", "double") else None
    has_speed = bool(speed_ops)
    needs_exact = bool(explicit) and not any(o.get("op") == explicit[0] and o.get("amount") == explicit[1] for o in speed_ops)
    if needs_exact or (wanted and not has_speed):
        op, amount = explicit or wanted
        ops = [o for o in ops if not (isinstance(o, dict) and o.get("op") in ("slower", "faster"))] if needs_exact else list(ops)
        ops = [*ops, {"op": op, "amount": amount}]
        has_speed = True
        size = _SPEED_SIZE.get(amount, "a little")
        pace = f"{size} {'slower' if op == 'slower' else 'faster'}" if amount in ("a_little", "a_lot") else f"{size} speed"
        reply = (f"I'm making the whole song {pace} now, every part and your "
                 "tune with it. Give it a listen when it's ready. Does that feel better?")
    if talks_about_speed(reply) and not has_speed:
        reply = ("I've made the change you can see below. The speed is still the same. Do you want the song slower or faster?"
                 if ops else "I haven't changed the speed. Do you want the song slower or faster?")
    return reply, ops
