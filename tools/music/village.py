from lib import *

def village():
    S = Song('village', 100, 3)
    m = 3
    S.instrument('flute', 73, vol=96, pan=58, rev=70)
    S.instrument('oboe', 68, vol=86, pan=74, rev=70)
    S.instrument('violin', 48, vol=78, pan=50, rev=80)
    S.instrument('harp', 46, vol=100, pan=78, rev=70)
    S.instrument('pizz', 45, vol=100, pan=60, rev=55)
    S.instrument('pad', 49, vol=62, pan=64, rev=90)
    S.instrument('glock', 9, vol=62, pan=84, rev=80)
    S.instrument('clar', 71, vol=78, pan=44, rev=70)

    A = C('F | Am | Bb | C | Dm | Bb | F:1 C:2 | F', m)
    A2 = C('F | Am | Bb | C | Dm | Gm | C7 | F', m)
    B = C('Bb | C | Am | Dm | Gm | Am | Bb | C7', m)
    melA = M('A4/1.5 C5/0.5 F5/1 | E5/2 C5/1 | D5/1.5 F5/0.5 Bb5/1 | A5/2 G5/1 |'
             ' F5/1.5 E5/0.5 D5/1 | D5/1 C5/1 Bb4/1 | A4/1 G4/1 C5/1 | F4/2 r/1 |', m)
    melA2 = M('A4/1.5 C5/0.5 F5/1 | E5/1.5 D5/0.5 C5/1 | D5/1 F5/1 Bb5/1 | G5/2 E5/1 |'
              ' F5/1 A5/1 D6/1 | D6/1.5 Bb5/0.5 G5/1 | Bb5/1 G5/1 E5/1 | F5/2 r/1 |', m)
    melB = M('F5/3 | E5/1.5 F5/0.5 G5/1 | E5/2 C5/1 | D5/1 E5/1 F5/1 |'
             ' G5/1.5 F5/0.5 D5/1 | E5/1.5 D5/0.5 C5/1 | D5/1 Bb4/1 D5/1 | C5/1 E5/1 G5/1 |', m)
    # little answering figure for the clarinet under long notes
    cnt = M('r/2 C5/1 | r/3 | r/2 F4/1 | r/1 G4/1 E4/1 | r/2 A4/1 | r/3 | r/2 G4/1 | r/1 A4/0.5 Bb4/0.5 C5/1 |', m, vel=60)

    def accomp(ch, harp_vel=60, glock=False, pads=True):
        S.add('pizz', bassline(ch, [(0, 1, 'R')], oct_lo=p('E2'), vel=82))
        S.add('harp', arp(ch, [None, 0, 1, 2, 3, 1], 0.5, p('C4'), vel=harp_vel, dur=0.9, accent=0))
        if pads: S.add('pad', pad(ch, lo=p('F3'), n=3, vel=42))

    # intro: harp alone, two bars
    intro = C('F | C7', m)
    S.add('harp', arp(intro, [0, 1, 2, 3, 4, 2], 0.5, p('C4'), vel=58, dur=1.2))
    S.add('pizz', bassline(intro, [(0, 1, 'R')], oct_lo=p('E2'), vel=70))
    S.adv(2)
    # A: flute, A2: flute + glock sparkle
    S.add('flute', melA); accomp(A, pads=False); S.adv(8)
    S.add('flute', melA2); S.add('clar', cnt); accomp(A2)
    S.add('glock', [(t, d, x + 12, 50) for t, d, x, v in melA2 if t % 3 == 0]); S.adv(8)
    # B: strings sing it, flute answers an octave up softly
    S.add('violin', shift(melB, dv=-6)); S.add('flute', M('r/3 | r/3 | r/2 E6/1 | F6/3 | r/3 | r/2 E6/1 | F6/1 D6/1 F6/1 | E6/3 |', m, vel=52)); accomp(B, harp_vel=54, pads=False)
    S.add('pad', pad(B, lo=p('C3'), n=3, vel=40)); S.adv(8)
    # A again: oboe, then everyone
    S.add('oboe', melA); accomp(A); S.adv(8)
    S.add('flute', melA2); S.add('violin', shift(melA2, dp=-12, dv=-10)); accomp(A2, harp_vel=64)
    S.add('glock', [(t, d, x + 12, 46) for t, d, x, v in melA2 if t % 3 == 0]); S.adv(8)
    return S

if __name__ == '__main__':
    import sys
    S = village(); L, w = render(S, sys.argv[1]); print(S.name, round(L, 1), 's')
