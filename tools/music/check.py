# flags melody notes on strong beats that clash with the chord underneath (half-step from a chord tone)
from songs import ALL
from lib import Song
import lib
orig_add = Song.add
LOG = []
def add(self, name, notes, at=None, bars=0):
    LOG.append((self.name, name, self.t, notes)); orig_add(self, name, notes, at, bars)
Song.add = add
CH = []
orig_C = lib.C
for fn in ALL:
    LOG.clear(); S = fn()
    # reconstruct chords: use pad/strings/harp notes sounding at time t as the harmony
    harm = {}
    for (sn, inst, t0, notes) in LOG:
        if inst in ('pad', 'strings', 'harp', 'drone', 'choir', 'ost', 'cello', 'pizz', 'pluck', 'marimba', 'bass'):
            for t, d, x, v in notes:
                for b in range(int(t0 + t), int(t0 + t + d) + 1):
                    if t0 + t <= b + 0.01 < t0 + t + d: harm.setdefault(b, set()).add(x % 12)
    for (sn, inst, t0, notes) in LOG:
        if inst in ('flute', 'oboe', 'horn', 'celesta', 'bassoon', 'clar', 'trombone', 'horns') :
            for t, d, x, v in notes:
                T = t0 + t
                if abs(T - round(T)) < 1e-6 and d >= 1 and int(round(T)) in harm:
                    h = harm[int(round(T))]
                    if x % 12 not in h and any((x - y) % 12 in (1, 11) for y in h):
                        print(sn, inst, 'beat', T, 'note', x, 'harm', sorted(h))
