"""Offline instrumental music synthesizer used by the default `local` provider.

It is deliberately deterministic: the same MusicBrief always yields the same
WAV, which makes evaluation runs comparable (PRD 11.4 A/B/C experiments).
The generated layers follow the brief's mood, BPM, shot density and important
cut times, so "beat alignment" is a measurable property rather than a promise.
"""
import hashlib
import math
import struct
import wave

SR = 22050
TABLE = 2048
SIN = [math.sin(2 * math.pi * i / TABLE) for i in range(TABLE)]


def _mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12.0)


def _lcg(seed):
    s = seed & 0xFFFFFFFF

    def nxt():
        nonlocal s
        s = (1103515245 * s + 12345) & 0x7FFFFFFF
        return s / 0x7FFFFFFF

    return nxt


def _stable_seed(text):
    return int(hashlib.sha256(text.encode("utf-8")).hexdigest()[:8], 16)


def _envelope(age, dur, attack, release):
    if age < attack:
        return age / max(attack, 1e-6)
    left = dur - age
    if left < release:
        return max(0.0, left / max(release, 1e-6))
    return 1.0


def _events(brief, rnd):
    bpm = brief["bpm"]
    beat = 60.0 / bpm
    dur = brief["duration"]
    major = brief["mode"] == "major"
    energy = brief["energy"]
    brightness = brief["brightness"]
    percussion = brief["percussion"]
    root = 48 if major else 45
    third = 4 if major else 3
    pent = [0, 2, 4, 7, 9] if major else [0, 3, 5, 7, 10]
    prog = [0, 5, 7, 5] if major else [0, -2, -5, -2]
    chord_len = beat * 4
    ev = []

    def add(start, length, freq, amp, kind):
        if start >= dur or start + length <= 0:
            return
        ev.append((round(start, 4), round(length, 4), freq, amp, kind))

    # Important cuts are snapped to the nearest beat (PRD 6.3: perceptual match).
    accents = set()
    for t in brief.get("accent_times") or []:
        accents.add(min(range(int(dur / beat) + 1), key=lambda i: abs(i * beat - t)))
    beats = int(dur / beat) + 1

    for k in range(int(dur / chord_len) + 2):
        t0 = k * chord_len
        cr = root + prog[k % len(prog)]
        chord = [cr, cr + third, cr + 7]
        for m in chord:
            add(t0, chord_len + 0.25, _mtof(m), 0.085 * (0.6 + brightness * 0.6), "pad")
        add(t0, chord_len * 0.92, _mtof(cr - 12), 0.13, "bass")
        # Arpeggio / melodic flecks from the chord tones and pentatonic scale.
        steps = int(chord_len / (beat / 2))
        for s in range(steps):
            if rnd() > 0.42 + energy * 0.4:
                continue
            m = cr + 12 + pent[int(rnd() * len(pent))]
            if rnd() > 0.72:
                m = chord[int(rnd() * len(chord))] + 12
            add(t0 + s * beat / 2, 0.3 + rnd() * 0.2, _mtof(m),
                0.055 * energy * (0.7 + brightness * 0.5), "pluck")
        # A short rising fill just before an important cut inside this chord.
        if any(b in accents for b in range(k * 4, k * 4 + 5)):
            for j in range(3):
                add(t0 + chord_len - (3 - j) * beat / 4, 0.16,
                    _mtof(cr + 12 + pent[(j + 1) % len(pent)]), 0.075 * energy, "pluck")

    for i in range(beats):
        t = i * beat
        strong = i in accents
        if percussion > 0.15 and (i % 2 == 0 or percussion > 0.55 or strong):
            add(t, 0.19, 1.0, 0.2 * percussion * (1.25 if strong else 1.0), "kick")
        if percussion > 0.3:
            for h in (0, beat / 2):
                if rnd() < 0.55 + percussion * 0.4:
                    add(t + h, 0.045, 1.0, 0.045 * percussion * (1.3 if strong else 1.0), "hat")
    ev.sort(key=lambda e: e[0])
    return ev


def synthesize(brief, out_path):
    """Write a 16-bit mono WAV and return its quality metadata."""
    dur = float(brief["duration"])
    n = int(SR * dur)
    buf = [0.0] * n
    rnd = _lcg(_stable_seed(brief["generation_prompt"] + str(brief["bpm"])))
    ev = _events(brief, rnd)
    ei = 0
    active = []
    noise = _lcg(987654321)
    for i in range(n):
        t = i / SR
        while ei < len(ev) and ev[ei][0] <= t:
            start, length, freq, amp, kind = ev[ei]
            active.append([start, length, freq, amp, kind, 2 * math.pi * freq / SR])
            ei += 1
        v = 0.0
        keep = []
        for a in active:
            age = t - a[0]
            if age > a[1]:
                continue
            keep.append(a)
            kind = a[4]
            if kind == "hat":
                v += a[3] * (noise() * 2 - 1) * (1 - age / a[1]) ** 2
                continue
            if kind == "kick":
                f = 92 - 48 * min(1.0, age / 0.12)
                ph = (f * age) % 1.0
                v += a[3] * SIN[int(ph * TABLE) % TABLE] * (1 - age / a[1]) ** 2.2
                continue
            ph = (a[5] * i / (2 * math.pi)) % 1.0
            s = SIN[int(ph * TABLE) % TABLE]
            if kind == "pad":
                s = s * 0.82 + SIN[int((ph * 2) % 1.0 * TABLE)] * 0.18
                env = _envelope(age, a[1], 0.35, 0.5)
            elif kind == "pluck":
                env = (1 - age / a[1]) ** 1.7
            else:
                env = _envelope(age, a[1], 0.02, 0.12)
            v += a[3] * s * env
        active = keep
        # Gentle energy lift in the second half; keeps the bed unobtrusive.
        buf[i] = v * (0.86 + 0.14 * min(1.0, t / max(dur * 0.55, 1)))

    fade = int(SR * 0.7)
    for i in range(min(fade, n)):
        k = i / fade
        buf[i] *= k
        buf[n - 1 - i] *= k
    peak = max(abs(x) for x in buf) or 1.0
    gain = 0.88 / peak if peak > 0.88 else 1.0
    rms = math.sqrt(sum(x * x for x in buf) / n)
    with wave.open(out_path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(struct.pack("<%dh" % n, *[int(max(-1, min(1, x * gain)) * 32767) for x in buf]))
    return {"duration": round(dur, 2), "sample_rate": SR, "peak": round(min(peak * gain, 1.0), 3),
            "rms": round(rms * gain, 4), "bytes": n * 2 + 44, "sample_count": n}
