import sys, subprocess, json
from songs import ALL
from lib import render

out = sys.argv[1]; only = sys.argv[2:]
lens = {}
for fn in ALL:
    if only and fn.__name__ not in only: continue
    S = fn()
    L, wav = render(S, out)
    lens[S.name] = round(L, 4)
    # loudness-match every track, gentle fade at the very end of the tail, mp3 for Safari
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-af',
                    f'loudnorm=I=-17:TP=-1.5:LRA=14,afade=t=out:st={L + 1.0:.3f}:d={60 / S.bpm * 4 - 1.2:.3f},aresample=44100',
                    '-b:a', '128k', f'{out}/{S.name}.mp3'], check=True)
    print(S.name, round(L, 1), 's')
json.dump(lens, open(f'{out}/lengths.json', 'w'), indent=1)
