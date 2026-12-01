from lib import *
from village import village

GMKIT = {}

def field():
    m = 4
    S = Song('field', 112, m)
    S.instrument('horn', 60, vol=100, pan=56, rev=70)
    S.instrument('flute', 73, vol=84, pan=80, rev=70)
    S.instrument('strings', 48, vol=86, pan=48, rev=70)
    S.instrument('ost', 45, vol=92, pan=74, rev=55)
    S.instrument('cello', 42, vol=88, pan=40, rev=60)
    S.instrument('timp', 47, vol=92, pan=64, rev=60)
    S.instrument('trumpet', 56, vol=70, pan=70, rev=75)
    S.instrument('kit', 0, vol=70, rev=50, drums=True)
    A = C('D | G | Bm | A | D | G | Em:2 A:2 | D', m)
    B = C('G | A | F#m | Bm | G | A | G | A', m)
    melA = M('D5/1.5 A4/0.5 D5/1 F#5/1 | G5/1.5 F#5/0.5 E5/1 D5/1 | F#5/1.5 E5/0.5 D5/1 B4/1 | C#5/2 A4/2 |'
             ' D5/1.5 A4/0.5 D5/1 F#5/1 | B5/1.5 A5/0.5 G5/1 B5/1 | E5/1 G5/1 F#5/1 E5/1 | D5/3 r/1 |', m)
    melB = M('B5/2 A5/1 G5/1 | C#6/2 B5/1 A5/1 | A5/2 F#5/1 C#5/1 | D5/1 F#5/1 B5/2 |'
             ' B5/1.5 A5/0.5 G5/1 D5/1 | E5/1.5 F#5/0.5 G5/1 A5/1 | B5/2 D6/2 | C#6/2 A5/1 E5/1 |', m)
    cntA = M('r/2 F#4/1 A4/1 | r/2 B4/1 G4/1 | r/2 D5/1 F#5/1 | E5/1 C#5/1 E5/2 | r/2 F#4/1 A4/1 | r/2 D5/1 G5/1 | r/2 A4/1 G4/1 | F#4/2 A4/2 |', m, vel=66)
    def acc(ch, big=False):
        S.add('ost', arp(ch, [0, 2, 1, 2], 0.5, p('D4'), vel=64, dur=0.4, accent=10))
        S.add('cello', bassline(ch, [(0, 1.5, 'R'), (1.5, 0.5, 'R'), (2, 1, '5'), (3, 1, 'R')], oct_lo=p('C2'), vel=80))
        S.add('timp', bassline(ch, [(0, 1, 'R')] + ([(2.5, 0.5, 'R'), (3, 1, '5')] if big else []), oct_lo=p('A1'), vel=84 if big else 72))
        S.add('strings', pad(ch, lo=p('F#3'), n=3, vel=48 if not big else 56))
    kit = {'k': (35, 60), 's': (38, 34), 'h': (42, 28), 'c': (49, 60), 't': (54, 36)}
    intro = C('D | D', m)
    S.add('ost', arp(intro, [0, 2, 1, 2], 0.5, p('D4'), vel=60, dur=0.4)); S.add('timp', [(0, 1, p('D2'), 70), (4, 1, p('D2'), 70), (6, 0.5, p('A1'), 70), (7, 0.5, p('A1'), 74)])
    S.adv(2)
    S.add('horn', melA); acc(A); S.add('kit', drum('k---t---k-k-t---', 8, m, kit)); S.adv(8)
    S.add('horn', melA); S.add('flute', shift(cntA, dp=12)); acc(A); S.add('kit', drum('k-h-t-h-k-k-t-h-', 8, m, kit)); S.adv(8)
    S.add('strings', shift(melB, dv=4)); S.add('horn', shift(melB, dp=-12, dv=-14)); S.add('flute', M('r/4 | r/4 | r/4 | r/4 | D6/4 | C#6/4 | B5/2 D6/2 | E6/4 |', m, vel=58))
    acc(B); S.add('kit', drum('k-h-t-h-k-hkt-h-', 8, m, kit)); S.adv(8)
    S.add('horn', melA); S.add('trumpet', shift(melA, dv=-8)); S.add('flute', shift(melA, dp=12, dv=-12)); acc(A, big=True)
    S.add('kit', [(0, 0.2, 49, 64)] + drum('k-hht-h-k-k-t-hh', 8, m, kit)); S.adv(8)
    return S

def frost():
    m = 3
    S = Song('frost', 84, m)
    S.instrument('celesta', 8, vol=104, pan=58, rev=90)
    S.instrument('box', 10, vol=80, pan=82, rev=95)
    S.instrument('flute', 73, vol=86, pan=72, rev=90)
    S.instrument('harp', 46, vol=96, pan=40, rev=85)
    S.instrument('strings', 49, vol=74, pan=64, rev=100)
    S.instrument('cello', 42, vol=76, pan=50, rev=85)
    S.instrument('bells', 112, vol=46, pan=90, rev=100)
    A = C('Em | C | G | D | Em | C | Am:2 B7:1 | Em', m)
    B = C('C | D | Bm | Em | Am | D | G | B7', m)
    melA = M('E5/1 G5/1 B5/1 | C6/2 G5/1 | B5/1 A5/1 G5/1 | F#5/2 D5/1 | E5/1 G5/1 B5/1 | E6/2 D6/1 | C6/1 A5/1 F#5/1 | E5/3 |', m)
    melB = M('G5/1 C6/1 E6/1 | F#6/2 D6/1 | D6/1 B5/1 F#5/1 | G5/2 B5/1 | A5/1 C6/1 E6/1 | D6/1.5 C6/0.5 A5/1 | B5/1 G5/1 D5/1 | D#5/1.5 F#5/0.5 A5/1 |', m)
    def acc(ch, v=56):
        S.add('harp', arp(ch, [0, 1, 2, 3, 2, 1], 0.5, p('B3'), vel=v, dur=1.5, accent=4))
        S.add('cello', bassline(ch, [(0, 3, 'R')], oct_lo=p('C2'), vel=60))
        S.add('strings', pad(ch, lo=p('G3'), n=3, vel=40))
    intro = C('Em | C', m)
    S.add('harp', arp(intro, [0, 1, 2, 3, 4, 2], 0.5, p('B3'), vel=52, dur=2)); S.add('bells', [(0, 2, p('B6'), 40), (3, 2, p('G6'), 34)]); S.adv(2)
    S.add('celesta', melA); acc(A); S.adv(8)
    S.add('celesta', melA); S.add('flute', shift(melA, dp=-12, dv=-10)); acc(A); S.add('bells', [(t, 2, x + 12, 30) for t, d, x, v in melA if t % 6 == 0]); S.adv(8)
    S.add('flute', shift(melB, dp=-12, dv=-2)); S.add('celesta', arp(B, [2, 3, 4, 3], 0.75, p('C5'), vel=46, dur=1)); acc(B, v=50)
    S.add('strings', pad(B, lo=p('E4'), n=2, vel=36)); S.adv(8)
    S.add('celesta', melA); S.add('box', shift(melA, dp=12, dv=-16)); acc(A); S.adv(8)
    return S

def marsh():
    m = 4
    S = Song('marsh', 100, m, swing=0.14)
    S.instrument('bassoon', 70, vol=104, pan=50, rev=55)
    S.instrument('clar', 71, vol=96, pan=78, rev=60)
    S.instrument('pizz', 45, vol=100, pan=60, rev=50)
    S.instrument('marimba', 12, vol=86, pan=30, rev=60)
    S.instrument('strings', 49, vol=56, pan=64, rev=80)
    S.instrument('tuba', 58, vol=74, pan=64, rev=50)
    S.instrument('kit', 0, vol=80, rev=40, drums=True)
    A = C('Dm | G | Dm | G | F | C | Dm:2 G:2 | Dm', m)
    B = C('Bb | C | Am | Dm | Bb | C | Gm | A7', m)
    melA = M('D3/0.5 F3/0.5 A3/1 G3/0.5 F3/0.5 D3/1 | B3/1 A3/0.5 G3/0.5 D3/1 r/1 | D3/0.5 F3/0.5 A3/1 C4/0.5 A3/0.5 F3/1 | G3/1.5 B3/0.5 D4/1 r/1 |'
             ' C4/1 A3/0.5 C4/0.5 F4/1 E4/0.5 D4/0.5 | E4/1 C4/1 G3/1 r/1 | F3/1 A3/1 B3/1 G3/1 | D3/2 r/2 |', m, vel=86)
    melB = M('D4/1 F4/1 Bb4/1 A4/0.5 G4/0.5 | G4/1.5 E4/0.5 C4/1 r/1 | C4/1 E4/1 A4/1 G4/0.5 E4/0.5 | F4/2 D4/1 r/1 |'
             ' Bb3/1 D4/1 F4/1 D4/1 | E4/1 G4/1 C5/1 A4/1 | Bb4/1 A4/1 G4/1 F4/1 | E4/1 C#4/1 A3/1 r/1 |', m, vel=82)
    def acc(ch, walk=True):
        S.add('pizz', bassline(ch, [(0, 1, 'R'), (1, 1, '5'), (2, 1, '8'), (3, 1, '5')] if walk else [(0, 1, 'R'), (2, 1, '5')], oct_lo=p('C2'), vel=78))
        S.add('marimba', strum(ch, [1, 3], p('D4'), n=3, vel=50, dur=0.3))
    kit = {'w': (76, 58), 'v': (77, 50), 's': (70, 34), 'g': (73, 64), 'k': (35, 52)}
    groove = drum('k-s-w-s-k-sgw-s-', 8, m, kit)
    intro = C('Dm | G', m)
    acc(intro); S.add('kit', drum('k-s-w-s-k-s-wgs-', 2, m, kit)); S.adv(2)
    S.add('bassoon', melA); acc(A); S.add('kit', groove); S.adv(8)
    S.add('clar', shift(melA, dp=12, dv=-6)); S.add('bassoon', M('r/4 | D3/1 r/1 G2/1 r/1 | r/4 | G2/1 r/1 D3/1 r/1 | r/4 | C3/1 r/1 G2/1 r/1 | r/4 | D3/2 r/2 |', m, vel=70)); acc(A); S.add('kit', groove); S.adv(8)
    S.add('clar', melB); S.add('marimba', shift(melB, dp=12, dv=-28)); acc(B); S.add('strings', pad(B, lo=p('F3'), n=3, vel=36)); S.add('kit', groove); S.adv(8)
    S.add('bassoon', melA); S.add('clar', shift(melA, dp=12, dv=-10)); S.add('tuba', bassline(A, [(0, 1, 'R'), (2, 1, '5')], oct_lo=p('C2'), vel=64)); acc(A); S.add('kit', groove); S.adv(8)
    return S

def sands():
    m = 4
    S = Song('sands', 92, m)
    S.instrument('oboe', 68, vol=94, pan=60, rev=75)   # reedy lead
    S.instrument('pluck', 107, vol=90, pan=84, rev=65)  # koto plucks
    S.instrument('harp', 46, vol=80, pan=36, rev=70)
    S.instrument('drone', 49, vol=64, pan=64, rev=90)
    S.instrument('cello', 42, vol=80, pan=48, rev=60)
    S.instrument('flute', 73, vol=80, pan=76, rev=85)
    S.instrument('kit', 0, vol=86, rev=50, drums=True)
    A = C('D | Eb | D | D | Gm | Eb | D | D', m)
    B = C('Cm | D | Cm | D | Bb | Eb | Cm | D', m)
    melA = M('D5/1 Eb5/0.5 F#5/0.5 A5/2 | Bb5/1.5 A5/0.5 G5/1 Eb5/1 | F#5/1 G5/0.5 F#5/0.5 Eb5/1 D5/1 | A4/2 r/2 |'
             ' G5/1 Bb5/1 D6/1 C6/0.5 Bb5/0.5 | Bb5/1 G5/1 Eb5/1 G5/0.5 F#5/0.5 | A5/1 G5/0.5 F#5/0.5 Eb5/1 F#5/1 | D5/3 r/1 |', m)
    melB = M('C5/2 Eb5/1 G5/1 | F#5/1.5 Eb5/0.5 D5/2 | Eb5/1 G5/1 C6/1 Bb5/0.5 G5/0.5 | A5/3 r/1 |'
             ' Bb5/1 A5/0.5 Bb5/0.5 D6/1 Bb5/1 | G5/1.5 F5/0.5 Eb5/1 G5/1 | Eb5/1 D5/0.5 C5/0.5 Eb5/1 G5/1 | F#5/2 D5/2 |', m)
    def acc(ch):
        S.add('pluck', arp(ch, [0, None, 2, 1, None, 2, 3, 2], 0.5, p('D4'), vel=58, dur=0.6, accent=10))
        S.add('cello', bassline(ch, [(0, 1.5, 'R'), (1.5, 0.5, 'R'), (3, 1, '5')], oct_lo=p('C2'), vel=74))
        S.add('drone', [(t, d, p('D3'), 42) for t, d, *_ in ch] + pad(ch, lo=p('F#3'), n=2, vel=32))
    kit = {'D': (64, 70), 'd': (63, 52), 'b': (61, 44), 'T': (54, 40), 'x': (75, 30), 'k': (35, 54)}
    groove = drum('D-bdT-d-D-dbT-bd', 8, m, kit)
    tick = drum('x---x---x---x---', 8, m, kit)
    intro = C('D | D', m)
    S.add('pluck', arp(intro, [0, None, 2, 1, None, 2, 3, 2], 0.5, p('D4'), vel=56, dur=0.6)); S.add('kit', drum('D---d---D-d-T---', 2, m, kit)); S.adv(2)
    S.add('oboe', melA); acc(A); S.add('kit', groove); S.adv(8)
    S.add('oboe', melA); S.add('flute', M('r/4 | r/4 | r/4 | D6/0.5 Eb6/0.5 D6/0.5 C6/0.5 A5/2 | r/4 | r/4 | r/4 | A5/0.5 Bb5/0.5 A5/0.5 G5/0.5 F#5/2 |', m, vel=64))
    acc(A); S.add('kit', groove + tick); S.adv(8)
    S.add('flute', melB); S.add('harp', arp(B, [0, 1, 2, 3], 0.5, p('C4'), vel=50, dur=1)); S.add('cello', bassline(B, [(0, 2, 'R'), (2, 2, '5')], oct_lo=p('C2'), vel=70))
    S.add('drone', pad(B, lo=p('G3'), n=3, vel=40)); S.add('kit', drum('D---d-b-D---T---', 8, m, kit)); S.adv(8)
    S.add('oboe', melA); S.add('flute', shift(melA, dp=12, dv=-20)); acc(A); S.add('kit', groove + tick + drum('k-------k-------', 8, m, kit)); S.adv(8)
    return S

def cave():
    m = 4
    S = Song('cave', 76, m)
    S.instrument('cello', 42, vol=84, pan=46, rev=80)
    S.instrument('bass', 43, vol=86, pan=60, rev=80)
    S.instrument('clar', 71, vol=88, pan=70, rev=95)
    S.instrument('vibes', 11, vol=74, pan=88, rev=110)
    S.instrument('choir', 52, vol=62, pan=64, rev=110)
    S.instrument('timp', 47, vol=80, pan=64, rev=80)
    S.instrument('harp', 46, vol=76, pan=30, rev=95)
    A = C('Am | Am | F | E | Am | Dm | E | E', m)
    B = C('F | G | Em | Am | Dm | F | E | E', m)
    melA = M('A4/2 C5/1 B4/1 | A4/1 E4/1 r/2 | F4/1.5 A4/0.5 C5/1 B4/1 | G#4/3 r/1 | A4/2 C5/1 E5/1 | F5/2 E5/1 D5/1 | C5/1 B4/1 G#4/1 B4/1 | E4/3 r/1 |', m, vel=74)
    melB = M('A4/2 C5/2 | B4/2 D5/2 | E5/2 B4/2 | C5/3 r/1 | D5/1 F5/1 A5/1 F5/1 | C5/2 A4/2 | B4/2 G#4/1 B4/1 | E5/3 r/1 |', m, vel=70)
    def acc(ch, v=56):
        S.add('cello', arp(ch, [0, 0, 2, 0, 1, 0, 2, 0], 0.5, p('A2') - 2, vel=v, dur=0.35, accent=8))
        S.add('bass', bassline(ch, [(0, 4, 'R')], oct_lo=p('E1'), vel=64))
        S.add('timp', bassline(ch, [(0, 1, 'R')], oct_lo=p('A1'), vel=58))
    drips = [(4 * i + 2.5, 2, p(n), 38) for i, n in [(0, 'E6'), (3, 'A6'), (5, 'C6'), (7, 'B5')]]
    intro = C('Am | Am', m)
    acc(intro, v=48); S.add('vibes', [(1, 3, p('E6'), 36), (5.5, 3, p('A5'), 34)]); S.adv(2)
    S.add('clar', melA); acc(A); S.add('vibes', drips); S.adv(8)
    S.add('clar', melA); S.add('choir', pad(A, lo=p('E3'), n=3, vel=44)); acc(A); S.add('vibes', drips); S.adv(8)
    S.add('vibes', shift(melB, dp=12, dv=-10)); S.add('choir', shift(melB, dv=-22)); S.add('harp', arp(B, [0, 1, 2, 1], 1, p('A3'), vel=46, dur=2)); acc(B, v=46); S.adv(8)
    S.add('clar', melA); S.add('cello', shift(melA, dp=-12, dv=-20)); S.add('choir', pad(A, lo=p('E3'), n=3, vel=48)); acc(A); S.add('vibes', drips); S.adv(8)
    return S

def magma():
    m = 4
    S = Song('magma', 96, m)
    S.instrument('brass', 61, vol=86, pan=56, rev=70)
    S.instrument('trombone', 57, vol=92, pan=44, rev=65)
    S.instrument('cello', 42, vol=90, pan=40, rev=60)
    S.instrument('bass', 43, vol=86, pan=60, rev=60)
    S.instrument('timp', 47, vol=100, pan=64, rev=60)
    S.instrument('choir', 52, vol=66, pan=64, rev=100)
    S.instrument('bassoon', 70, vol=86, pan=76, rev=70)
    S.instrument('kit', 0, vol=80, rev=60, drums=True)
    A = C('Em | C | Am | B | Em | Am | C:2 B:2 | Em', m)
    B = C('Am | Em | C | B | Am | D | C | B7', m)
    melA = M('E4/1.5 E4/0.5 G4/1 B4/1 | C5/1.5 B4/0.5 A4/1 G4/1 | E4/1.5 G4/0.5 C5/1 E5/1 | D#5/3 r/1 |'
             ' E5/1.5 D5/0.5 B4/1 G4/1 | A4/1.5 C5/0.5 E5/1 D5/0.5 C5/0.5 | C5/1 E5/1 D#5/1 F#5/1 | E5/3 r/1 |', m, vel=84)
    melB = M('A4/2 C5/1 E5/1 | G5/2 E5/1 B4/1 | C5/1 E5/1 G5/1 E5/1 | F#5/3 r/1 | A5/2 E5/1 C5/1 | F#5/2 D5/1 A4/1 | G4/1 C5/1 E5/1 G5/1 | F#5/2 D#5/2 |', m, vel=80)
    def acc(ch, big=False):
        S.add('cello', arp(ch, [0, 0, 1, 0, 0, 2, 0, 1], 0.5, p('E2'), vel=66, dur=0.35, accent=10))
        S.add('bass', bassline(ch, [(0, 1.5, 'R'), (1.5, 0.5, 'R'), (2, 2, 'R')], oct_lo=p('E1'), vel=70))
        S.add('timp', bassline(ch, [(0, 1, 'R'), (1.5, 0.5, 'R')] + ([(3, 0.5, '5'), (3.5, 0.5, '5')] if big else []), oct_lo=p('A1'), vel=82))
    kit = {'k': (35, 66), 's': (38, 30), 'c': (49, 54), 'h': (42, 22)}
    intro = C('Em | Em', m)
    acc(intro); S.add('choir', [(0, 8, p('E3'), 40), (0, 8, p('B3'), 36)]); S.adv(2)
    S.add('trombone', melA); acc(A); S.add('kit', drum('k-----k-s-------', 8, m, kit)); S.adv(8)
    S.add('trombone', melA); S.add('bassoon', shift(melA, dp=-12, dv=-14)); S.add('choir', pad(A, lo=p('E3'), n=3, vel=44)); acc(A, big=True); S.add('kit', drum('k---h-k-s---h-h-', 8, m, kit)); S.adv(8)
    S.add('brass', melB); S.add('choir', pad(B, lo=p('E3'), n=3, vel=46)); acc(B); S.add('kit', drum('k---h-k-s---h-k-', 8, m, kit)); S.adv(8)
    S.add('trombone', melA); S.add('brass', shift(melA, dp=12, dv=-10)); S.add('choir', pad(A, lo=p('G3'), n=3, vel=50)); acc(A, big=True)
    S.add('kit', [(0, 0.2, 49, 60)] + drum('k-h-h-k-s-h-hkk-', 8, m, kit)); S.adv(8)
    return S

def boss():
    m = 4
    S = Song('boss', 152, m)
    S.instrument('horns', 60, vol=104, pan=50, rev=60)
    S.instrument('trumpet', 56, vol=84, pan=70, rev=60)
    S.instrument('brass', 61, vol=96, pan=60, rev=60)
    S.instrument('strings', 48, vol=96, pan=40, rev=60)
    S.instrument('ost', 48, vol=90, pan=80, rev=50)
    S.instrument('bass', 43, vol=96, pan=60, rev=50)
    S.instrument('timp', 47, vol=110, pan=64, rev=50)
    S.instrument('choir', 52, vol=78, pan=64, rev=90)
    S.instrument('kit', 0, vol=96, rev=50, drums=True)
    A = C('Dm | Bb | C | A | Dm | Bb | Gm | A', m)
    B = C('Bb | C | Dm | Dm | Gm | A | Bb | A', m)
    melA = M('D5/1.5 D5/0.5 F5/1 A5/1 | Bb5/2 F5/1 D5/1 | G5/1.5 E5/0.5 C5/1 G5/1 | A5/3 r/1 |'
             ' D5/1.5 D5/0.5 F5/1 A5/1 | D6/2 C6/1 Bb5/1 | Bb5/1 A5/1 G5/1 Bb5/1 | A5/1 E5/1 C#5/2 |', m, vel=96)
    melB = M('F5/1 Bb5/1 D6/2 | E6/1.5 D6/0.5 C6/2 | D6/1 A5/1 F5/1 A5/1 | D6/3 r/1 | G5/1 Bb5/1 D6/1 C6/1 | E6/2 C#6/2 | D6/1.5 C6/0.5 Bb5/1 A5/1 | A5/4 |', m, vel=94)
    def acc(ch, big=True):
        S.add('ost', arp(ch, [0, 0, 3, 0, 0, 3, 0, 2], 0.5, p('D3'), vel=74, dur=0.3, accent=14))
        S.add('bass', bassline(ch, [(0, 0.5, 'R'), (0.5, 0.5, 'R'), (1, 0.5, '8'), (1.5, 0.5, 'R'), (2, 0.5, 'R'), (2.5, 0.5, '8'), (3, 0.5, 'R'), (3.5, 0.5, '5')], oct_lo=p('C2'), vel=82))
        S.add('timp', bassline(ch, [(0, 1, 'R'), (1.5, 0.5, 'R'), (2, 1, 'R')] + ([(3, 0.25, '5'), (3.25, 0.25, '5'), (3.5, 0.25, '5'), (3.75, 0.25, '5')] if big else []), oct_lo=p('A1'), vel=92))
        S.add('brass', strum(ch, [0, 2.5] if big else [0], p('A3'), n=3, vel=78, dur=0.4))
        S.add('choir', pad(ch, lo=p('D4'), n=3, vel=54 if big else 46))
    kit = {'k': (35, 84), 's': (38, 66), 'c': (49, 82), 'h': (42, 44), 'r': (51, 40), 'S': ((38, 40), 96)}
    intro = C('Dm | Dm', m)
    S.add('ost', arp(intro, [0, 0, 3, 0, 0, 3, 0, 2], 0.5, p('D3'), vel=70, dur=0.3)); S.add('timp', [(i * 0.25, 0.25, p('D2'), 60 + i * 3) for i in range(8, 32)]); S.adv(2)
    S.add('horns', melA); acc(A, big=False); S.add('kit', [(0, 0.2, 49, 90)] + drum('k---s---k-k-s---', 8, m, kit)); S.adv(8)
    S.add('horns', melA); S.add('trumpet', shift(melA, dp=12, dv=-16)); acc(A); S.add('kit', [(0, 0.2, 49, 90)] + drum('k-h-s-h-k-k-s-hs', 8, m, kit)); S.adv(8)
    S.add('strings', melB); S.add('horns', shift(melB, dp=-12, dv=-12)); acc(B); S.add('kit', drum('k-r-s-r-k-rks-r-', 8, m, kit)); S.adv(8)
    S.add('horns', melA); S.add('trumpet', shift(melA, dv=-6)); S.add('strings', shift(melA, dp=12, dv=-8)); acc(A)
    S.add('kit', [(0, 0.2, 49, 96)] + drum('k-h-s-hkk-hks-ss', 8, m, kit)); S.adv(8)
    return S

ALL = [village, field, frost, marsh, sands, cave, magma, boss]
