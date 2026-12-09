"""
Pulls the woff2 subsets used by the page out of @fontsource and writes them to
a scratch dir as .ttf so Resvg can render the *real* typefaces. Only needed for
design previews; nothing here ships.
"""
import os
import sys
from fontTools.ttLib import TTFont

SRC = 'node_modules/@fontsource'
OUT = '.cache/preview-fonts'
JOBS = [
    ('oswald', 'oswald-latin-400-normal.woff2', 'Oswald-Regular.ttf'),
    ('oswald', 'oswald-latin-600-normal.woff2', 'Oswald-SemiBold.ttf'),
    ('ibm-plex-sans', 'ibm-plex-sans-latin-400-normal.woff2', 'IBMPlexSans-Regular.ttf'),
    ('ibm-plex-sans', 'ibm-plex-sans-latin-500-normal.woff2', 'IBMPlexSans-Medium.ttf'),
    ('jetbrains-mono', 'jetbrains-mono-latin-400-normal.woff2', 'JetBrainsMono-Regular.ttf'),
    ('jetbrains-mono', 'jetbrains-mono-latin-500-normal.woff2', 'JetBrainsMono-Medium.ttf'),
]

os.makedirs(OUT, exist_ok=True)
for pkg, src, dst in JOBS:
    path = os.path.join(SRC, pkg, 'files', src)
    if not os.path.exists(path):
        print('MISSING', path)
        continue
    font = TTFont(path)
    font.flavor = None
    font.save(os.path.join(OUT, dst))
    print('wrote', dst)
