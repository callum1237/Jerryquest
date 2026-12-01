"""Tiny composer: write songs as text, render with FluidSynth + FluidR3_GM (MIT licensed)."""
import random, re, subprocess, os
import mido

NOTE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
def p(name):
    m = re.fullmatch(r'([A-G])([#b]?)(-?\d)', name)
    if not m: raise ValueError(name)
    n = NOTE[m[1]] + (1 if m[2] == '#' else -1 if m[2] == 'b' else 0)
    return 12 * (int(m[3]) + 1) + n

QUAL = {'': [0, 4, 7], 'm': [0, 3, 7], '7': [0, 4, 7, 10], 'm7': [0, 3, 7, 10], 'maj7': [0, 4, 7, 11],
        'sus4': [0, 5, 7], 'sus2': [0, 2, 7], 'dim': [0, 3, 6], 'add9': [0, 4, 7, 14], 'm9': [0, 3, 7, 10, 14], '5': [0, 7]}
def chord(sym):
    m = re.fullmatch(r'([A-G][#b]?)(maj7|m7|m9|m|7|sus4|sus2|dim|add9|5)?(?:/([A-G][#b]?))?', sym)
    if not m: raise ValueError(sym)
    root = p(m[1] + '0') % 12
    bass = p(m[3] + '0') % 12 if m[3] else root
    return root, QUAL[m[2] or ''], bass

def M(s, meter, oct=0, vel=80, check=True):
    """Melody: 'A4/1.5 C5/0.5 | r/1' -> [(start, dur, pitch, vel)]. '|' marks bars (checked)."""
    out, t, bar_t = [], 0.0, 0.0
    for tok in s.split():
        if tok == '|':
            if check and abs((t - bar_t) - meter) > 1e-6:
                raise ValueError(f'bar length {t - bar_t} != {meter} near beat {t}: {s[:60]}')
            bar_t = t; continue
        v = vel
        if tok.endswith('!'): tok = tok[:-1]; v = min(127, vel + 14)
        if tok.endswith('?'): tok = tok[:-1]; v = max(1, vel - 18)
        name, d = tok.split('/'); d = float(eval(d))
        if name != 'r':
            for nm in name.split('+'):
                out.append((t, d, p(nm) + 12 * oct, v))
        t += d
    if check and abs((t - bar_t) - meter) > 1e-6 and t - bar_t > 1e-6:
        raise ValueError(f'last bar length {t - bar_t} near beat {t}: {s[:60]}')
    return out

def C(s, meter):
    """Chords: 'F | Am | Gm:2 C:1' -> [(start, dur, root, ivs, bass)]."""
    out, t = [], 0.0
    for bar in s.split('|'):
        toks = bar.split()
        if not toks: continue
        durs = [float(x.split(':')[1]) if ':' in x else None for x in toks]
        free = [d for d in durs if d is None]
        left = meter - sum(d for d in durs if d is not None)
        for tok, d in zip(toks, durs):
            d = d if d is not None else left / len(free)
            r, iv, b = chord(tok.split(':')[0])
            out.append((t, d, r, iv, b)); t += d
    return out

def tones(r, iv, lo):
    """Chord tones from pitch lo upward, in order."""
    pcs = sorted({(r + i) % 12 for i in iv}, key=lambda x: x)
    res = []
    for n in range(lo, lo + 40):
        if n % 12 in pcs: res.append(n)
    return res

# ---------- accompaniment generators ----------
def pad(ch, lo=p('F3'), n=4, vel=50, top=None):
    out = []
    for t, d, r, iv, b in ch:
        ts = tones(r, iv, lo)[:n]
        out += [(t, d, x, vel) for x in ts]
    return out

def bassline(ch, pattern, oct_lo=p('E1'), vel=78, note_len=None):
    """pattern: list of (offset, dur, 'R'|'5'|'3'|'8'|'b') within each chord."""
    out = []
    for t, d, r, iv, b in ch:
        root = oct_lo + ((b - oct_lo) % 12)
        for off, dur, w in pattern:
            if off >= d - 1e-6: continue
            x = {'R': root, 'b': root, '8': root + 12,
                 '5': root + 7, '3': root + iv[1], '-5': root - 5}[w]
            if w == '5' and b != r: x = oct_lo + ((r - oct_lo) % 12) + 7
            out.append((t + off, min(dur, d - off) if note_len is None else note_len, x, vel))
    return out

def arp(ch, idx, step, lo, vel=62, dur=None, accent=8):
    """Arpeggiate chord tones: idx indexes tones(lo) cyclically, one per step."""
    out = []
    for t, d, r, iv, b in ch:
        ts = tones(r, iv, lo)
        k, x = 0, 0.0
        while x < d - 1e-6:
            i = idx[k % len(idx)]
            if i is not None:
                out.append((t + x, dur or step * 1.6, ts[i], vel + (accent if k % len(idx) == 0 else 0)))
            x += step; k += 1
    return out

def strum(ch, beats, lo, n=3, vel=60, dur=0.5, skip_first=False):
    """Short chords on given beats of each chord (waltz 'pah pah')."""
    out = []
    for t, d, r, iv, b in ch:
        for bt in beats:
            if bt < d - 1e-6:
                out += [(t + bt, dur, x, vel) for x in tones(r, iv, lo)[:n]]
    return out

def shift(notes, dt=0.0, dp=0, dv=0):
    return [(t + dt, d, x + dp, max(1, min(127, v + dv))) for t, d, x, v in notes]

def drum(pattern, bars, meter, kit, vel=70, step=None):
    """pattern string per bar: each char one step; kit maps char -> (note, vel)."""
    step = step or meter / len(pattern)
    out = []
    for b in range(bars):
        for i, c in enumerate(pattern):
            if c in kit:
                nn, vv = kit[c]
                for n in (nn if isinstance(nn, tuple) else (nn,)):
                    out.append((b * meter + i * step, 0.2, n, vv))
    return out

# ---------- song ----------
class Song:
    def __init__(self, name, bpm, meter, swing=0.0):
        self.name, self.bpm, self.meter, self.swing = name, bpm, meter, swing
        self.inst = {}      # name -> dict(ch, prog, vol, pan, rev, cho)
        self.notes = {}     # name -> list
        self.t = 0.0
        self.tempo_map = None
    def instrument(self, name, prog, vol=100, pan=64, rev=60, cho=0, drums=False, bank=0):
        ch = 9 if drums else len([i for i in self.inst.values() if i['ch'] != 9])
        if ch >= 9 and not drums: ch += 1
        self.inst[name] = dict(ch=ch, prog=prog, vol=vol, pan=pan, rev=rev, cho=cho, bank=bank)
        self.notes[name] = []
    def add(self, name, notes, at=None, bars=0):
        base = self.t + (at or 0) * self.meter
        self.notes[name] += [(base + t, d, x, v) for t, d, x, v in notes]
    def adv(self, bars):
        self.t += bars * self.meter

    def midi(self, path, repeats=1, tail_beats=0):
        tpb = 480
        mf = mido.MidiFile(ticks_per_beat=tpb)
        total = self.t
        rnd = random.Random(7)
        for name, info in self.inst.items():
            tr = mido.MidiTrack(); mf.tracks.append(tr)
            ch = info['ch']
            evs = [(0, mido.MetaMessage('set_tempo', tempo=mido.bpm2tempo(self.bpm)))] if not mf.tracks[:-1] else []
            evs += [(0, mido.Message('control_change', channel=ch, control=0, value=info['bank'])),
                    (0, mido.Message('program_change', channel=ch, program=info['prog'])),
                    (0, mido.Message('control_change', channel=ch, control=7, value=info['vol'])),
                    (0, mido.Message('control_change', channel=ch, control=10, value=info['pan'])),
                    (0, mido.Message('control_change', channel=ch, control=91, value=info['rev'])),
                    (0, mido.Message('control_change', channel=ch, control=93, value=info['cho']))]
            for rep in range(repeats):
                for t, d, x, v in self.notes[name]:
                    t0 = t
                    if self.swing and abs((t % 1) - 0.5) < 1e-6: t0 += self.swing
                    jit = 0 if ch == 9 else rnd.uniform(-0.012, 0.012)
                    vv = v if ch == 9 else v + rnd.randint(-5, 5)
                    vv = max(1, min(127, int(vv)))
                    on = int(round((rep * total + t0 + max(0, jit)) * tpb))
                    off = int(round((rep * total + t0 + d * (0.97 if ch != 9 else 1)) * tpb))
                    if x < 0 or x > 127: continue
                    evs.append((on, mido.Message('note_on', channel=ch, note=x, velocity=vv)))
                    evs.append((max(on + 1, off), mido.Message('note_off', channel=ch, note=x, velocity=0)))
            evs.append((int((repeats * total + tail_beats) * tpb), mido.MetaMessage('end_of_track')))
            evs.sort(key=lambda e: (e[0], 0 if e[1].type == 'note_off' else 1))
            last = 0
            for tk, msg in evs:
                msg.time = tk - last; last = tk; tr.append(msg)
        mf.save(path)
        return total * 60 / self.bpm

SF = '/usr/share/sounds/sf2/FluidR3_GM.sf2'
def render(song, outdir, room=0.75, level=0.7, gain=0.5):
    os.makedirs(outdir, exist_ok=True)
    mid = f'{outdir}/{song.name}.mid'; wav = f'{outdir}/{song.name}.wav'
    L = song.midi(mid, repeats=1, tail_beats=song.bpm / 60 * 4)
    subprocess.run(['fluidsynth', '-ni', '-q', '-g', str(gain), '-r', '44100', '-F', wav,
                    '-o', f'synth.reverb.room-size={room}', '-o', f'synth.reverb.level={level}',
                    '-o', 'synth.reverb.width=1.0', '-o', 'synth.reverb.damp=0.35', SF, mid], check=True)
    return L, wav
