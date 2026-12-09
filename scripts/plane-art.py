"""
Regenerates the two plane drawings that ship on the sheet.

    python3 scripts/plane-art.py

Reads the STL pack from google_drive/plane-parts/ and writes
src/assets/plane/drawings.js, which is the only copy the site imports.
The .svg proofs in artifacts/plane/ are for looking at, not for shipping —
importing SVG from JS needs Vite's `?raw`, and the smoke test boots the app in
plain Node, which has no idea what `?raw` means.

Why the drawings are not one-shot here: a raw visible-edge pass on this model
reads as a tangle of panel lines, and an un-culled one reads as a wireframe.
What makes it legible is a solid silhouette with only the edges the camera can
actually see drawn inside it. Both are produced here.

Needs trimesh + numpy:  pip install --break-system-packages trimesh numpy
"""

import importlib.util
import json
import math
import os
import re
import sys

import numpy as np
import trimesh

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PARTS = os.path.join(ROOT, 'google_drive', 'plane-parts')
OUT = os.path.join(ROOT, 'src', 'assets', 'plane', 'drawings.js')
PROOF = os.path.join(ROOT, 'artifacts', 'plane')

_spec = importlib.util.spec_from_file_location(
    'blueprint', os.path.join(HERE, 'mesh-to-blueprint.py'))
bp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bp)

UP = (0, 0, 1)

# One entry per physical part: (file, group, push, mirror, axis).
#
# `push` is how far the part flies out, in mm, along `axis` — the direction in
# the *model's* frame: x is span, y runs nose (-y) to tail (+y), z is up.
#
# The axis is what makes this read as an exploded drawing rather than a
# scatter. Pushing every part away from one common centre does not work on a
# twin-boom aircraft: the volume centroid sits well aft of the wing, so parts
# near it are flung sideways and the aeroplane stops looking like an
# aeroplane. Each part therefore opens along the line an assembler would pull
# it: the fuselage forward off its wing, the decks up, the outer wing panels
# outboard, the booms aft, the canopy up and forward.
#
# `mirror` matters more than it looks: half of this pack is exported
# un-placed, with the left and right file sitting at the *same* coordinates.
# Left as-is they overlap and the exploded view collapses. The right-hand copy
# therefore gets mirrored across the aircraft's centreline, which is where it
# actually sits on the airframe.
#
# (The wings and nacelles *are* placed correctly — their two files sit either
# side of the centreline — so they are not mirrored here.)
PARTS_TABLE = [
    #                        file                          group       push  mirror  axis
    ('wing L no nacelle.stl',              'wing',      128.0, False, (-1, 0, 0)),
    ('wing R no nacelle.stl',              'wing',      128.0, False, (1, 0, 0)),
    ('Plane Fuelslage.stl',                'fuselage',  150.0, False, (0, -1, 0)),
    ('Cockpit window.stl',                 'canopy',    168.0, False, (0, -0.45, 1)),
    ('nacelle left.stl',                   'nacelle',   150.0, False, (0, -1, 0.18)),
    ('Nacelle Right.stl',                  'nacelle',   150.0, False, (0, -1, 0.18)),
    ('Boom left.stl',                      'boom',      110.0, False, (0, 1, 0)),
    ('Boom right.stl',                     'boom',      110.0, True,  (0, 1, 0)),
    ('Vertical stabiliser l.stl',          'fin',        96.0, False, (0, 0.55, 1)),
    ('Vertical stabiliser r.stl',          'fin',        96.0, True,  (0, 0.55, 1)),
    ('Horizontal stabiliser.stl',          'tailplane', 168.0, False, (0, 1, 0.55)),
    ('elavator.stl',                       'elevator',  220.0, False, (0, 1, 0.55)),
    ('aeileron l.stl',                     'aileron',   168.0, False, (-0.35, 0.3, 1)),
    ('aeileron r.stl',                     'aileron',   168.0, True,  (0.35, 0.3, 1)),
    ('Servo horn aeileron l.stl',          'servo',     200.0, False, (-0.2, 0.4, 1)),
    ('Servo horn aeileron r.stl',          'servo',     200.0, True,  (0.2, 0.4, 1)),
    ('Servo horn elevator.stl',            'servo',      96.0, False, (0, 0.7, 1)),
    # The propellers are not in the pack as files: they only exist inside
    # Full Plane.stl. So they are cut out of it by position — two discs, one
    # ahead of each nacelle — and treated like any other part. Without this
    # the drawing loses the one thing that says "aircraft" fastest.
    ('*propeller',                        'prop',      210.0, False, (0, -1, 0)),
]

LEADER_GAP = 22.0  # mm of bare space at the inboard end of a leader


def mirror_x(mesh, plane_x):
    """Reflect a part across the aircraft's centreline, winding included.

    Mirrored faces need their winding reversed or every normal points inwards
    and the part vanishes from the shaded silhouette.
    """
    m = mesh.copy()
    m.apply_translation([-plane_x, 0.0, 0.0])
    m.apply_scale([-1.0, 1.0, 1.0])
    m.apply_translation([plane_x, 0.0, 0.0])
    m.invert()
    return m


def propellers(whole):
    """Cut the two propeller discs out of the assembled model.

    Keyed on geometry rather than a filename, because there is no file: they
    are the faces sitting in a thin slab just ahead of the nacelles.
    """
    centre = whole.triangles_center
    # The nacelle fronts sit at y = -51; the props are the slab ahead of them.
    slab = (centre[:, 1] > -70.0) & (centre[:, 1] < -52.0)
    sub = whole.copy()
    sub.update_faces(np.nonzero(slab)[0])
    discs = [m for m in sub.split(only_watertight=False) if len(m.faces) > 300]
    if len(discs) != 2:
        sys.exit(f'expected 2 propellers, found {len(discs)}')
    # These two are already placed either side of the centreline — unlike the
    # mirrored part files — so they are used exactly where they sit.
    return sorted(discs, key=lambda m: m.bounds.mean(axis=0)[0])


def load():
    """Every part as its own mesh, plus the aircraft they assemble into."""
    whole = bp.prepare(os.path.join(PARTS, 'Full Plane.stl'))
    # The centreline is the mid-point of the assembled aircraft's span.
    centre_x = float(whole.bounds.sum(axis=0)[0]) / 2.0
    parts = []
    for name, group, push, mirrored, axis in PARTS_TABLE:
        # A part mirrored across x has its x component of travel flipped too,
        # or the right-hand copy would open the same way as the left.
        v = np.array(axis, float)
        if mirrored:
            v[0] = -v[0]
        v /= np.linalg.norm(v)
        if name == '*propeller':
            for disc in propellers(whole):
                parts.append((group, push, disc, v))
            continue
        path = os.path.join(PARTS, name)
        if not os.path.exists(path):
            sys.exit(f'missing part: {path}')
        mesh = bp.prepare(path)
        if mirrored:
            mesh = mirror_x(mesh, centre_x)
        parts.append((group, push, mesh, v))
    return parts, whole


def tidy(svg, size):
    """Strip what the page supplies: paper, fixed size, hard-coded ink."""
    w, h = size
    svg = re.sub(r'<rect width="\d+" height="\d+" fill="[^"]*"/>', '', svg)
    svg = svg.replace(f'width="{w:.0f}" height="{h:.0f}"', '')
    svg = svg.replace('<svg xmlns', '<svg class="drawing" role="img" xmlns', 1)
    svg = svg.replace('#eef4fb', 'currentColor')
    svg = re.sub(r'\s*d="(?=["\s])"', '', svg)   # empty paths
    return svg.strip()


def main():
    parts, whole = load()
    os.makedirs(PROOF, exist_ok=True)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)

    # Each part is its own drawing. The assembled sheet is those drawings
    # composed — not one merged mesh inked as a single surface — so every part
    # carries its full line art whether or not it is hidden outboard.
    sheet = [(group, mesh, push, axis) for group, push, mesh, axis in parts]

    assembled_svg = os.path.join(PROOF, 'assembled.svg')
    # The two sheets are framed separately on purpose: the assembled view
    # fills the plate, and the exploded one is drawn to fit once opened out.
    # A single frame for both leaves the assembled aircraft sitting small in
    # the middle of a lot of empty paper.
    #
    # One render, two files: the parts and their travel vectors are identical
    # in both, so the page can move a part without a second drawing. The
    # exploded proof is the same sheet with `explode=1`.
    base = bp.render_parts(sheet, assembled_svg, travel=1.0, guides=True,
                           size=760, aspect=1.42, azimuth=225, elevation=30,
                           fit=1.0, explode=0.0)
    exploded_svg = os.path.join(PROOF, 'exploded.svg')
    # The proof is framed on the open state so the whole explosion is visible
    # in one look; the page instead frames on the closed aircraft and zooms
    # the rig out as the slider opens, which is the same picture arrived at
    # from the other end. Without `fit_tight=False` this artifact would be
    # cropped exactly where the page is not.
    bp.render_parts(sheet, exploded_svg, travel=1.0, guides=True,
                    size=760, aspect=1.42, azimuth=225, elevation=30,
                    fit=1.0, explode=1.0, fit_tight=False)

    open(OUT, 'w').write(
        '/**\n'
        ' * The two plane drawings, as markup.\n'
        ' *\n'
        ' * Generated by `python3 scripts/plane-art.py` — do not hand-edit.\n'
        ' * These are JS strings rather than imported .svg files because the\n'
        ' * smoke test boots the real app in plain Node, and Node cannot resolve\n'
        " * Vite's `?raw` import. A module works in both.\n"
        ' */\n\n'
        f'export const assembled = {json.dumps(tidy(open(assembled_svg).read(), (760 * 1.42, 760)))};\n\n'
        f'export const exploded = {json.dumps(tidy(open(exploded_svg).read(), (760 * 1.42, 760)))};\n'
    )
    print(f'{OUT}: {os.path.getsize(OUT)} bytes')


if __name__ == '__main__':
    main()
