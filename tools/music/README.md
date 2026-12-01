# JerryQuest music

Original scores written as text in Python and rendered with FluidSynth and the free FluidR3_GM soundfont (MIT licence).

    apt-get install fluidsynth fluid-soundfont-gm && pip install mido
    python3 build.py out          # all tracks, or: python3 build.py out boss frost

Copy `out/*.mp3` to `game/music/` and paste `out/lengths.json` into `FILES` in `game/audio.js` (the loop lengths).
