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

# How far each part travels in the exploded view, in the model's own frame:
#   x = outboard (sign flips automatically for the mirrored copy)
#   y = forward (negative) / aft (positive)
#   z = up
#
# These are offsets, not directions pulled out of a formula — and deliberately
# so. The old version derived travel from a normalised axis, which quietly
# turned "up" into "away from the camera" and sent the whole drawing off to
# one side of the page. An offset is a number you can read and check.
#
# The rule the numbers follow: explode *outward*, away from the aircraft's own
# centre, so the drawing grows but stays centred. Nothing travels more
# sideways than it does up, no part moves inboard, and mirror pairs are
# identical but opposite — that last one is what stops the drift.
#
# `place` puts a file that was exported un-placed where it belongs: two servo
# horns sit at the same coordinates in the pack.
PARTS_TABLE = [
    # file                       group     mirror  place (mm)              k, lift (mm)
    ('wing R no nacelle.stl',    'wing',   False,  None,                    (2.15,   24)),
    ('wing L no nacelle.stl',    'wing',   False,  None,                    (2.15,   24)),
    ('aeileron r.stl',           'aileron',True,   None,                    (2.15,   66)),
    ('aeileron l.stl',           'aileron',False,  None,                    (2.15,   66)),
    ('Servo horn aeileron r.stl','servo',  True,   None,                    (2.15,   74)),
    ('Servo horn aeileron l.stl','servo',  False,  None,                    (2.15,   74)),
    ('Servo horn elevator.stl',  'servo',  False,  (-107.5, 190.0, 122.0),  (2.15,   60)),
    ('Nacelle Right.stl',        'nacelle',False,  None,                    (2.15,   16)),
    ('nacelle left.stl',         'nacelle',False,  None,                    (2.15,   16)),
    ('*propeller',               'prop',   False,  None,                    (2.35,    0)),
    ('Plane Fuelslage.stl',      'fuselage',False, None,                    None),
    ('Cockpit window.stl',       'canopy', False,  None,                    (1.30,  130)),
    ('Boom right.stl',           'boom',   True,   None,                    (2.15,   30)),
    ('Boom left.stl',            'boom',   False,  None,                    (2.15,   30)),
    ('Vertical stabiliser r.stl','fin',    True,   None,                    (2.15,   58)),
    ('Vertical stabiliser l.stl','fin',    False,  None,                    (2.15,   58)),
    ('Horizontal stabiliser.stl','tailplane',False,None,                    (2.15,   30)),
    ('elavator.stl',             'elevator',False, None,                    (2.15,   52)),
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
    """Every part as its own mesh, plus a pair of positions in the model frame.

    Returns ``[(group, mesh, home_mm, dest_mm_or_None)]``. `home` is where the
    part sits on the aircraft; `dest` is where it sits once fully exploded.
    The fuselage is the datum and comes back with `dest=None`: it does not
    move, so the rest of the drawing opens away from a fixed reference.
    """
    whole = bp.prepare(os.path.join(PARTS, 'Full Plane.stl'))
    centre_x = float(whole.bounds.sum(axis=0)[0]) / 2.0
    parts = []

    for name, group, mirrored, place, offset in PARTS_TABLE:
        if name == '*propeller':
            discs = sorted(propellers(whole), key=lambda m: m.bounds.mean(axis=0)[0])
            for i, disc in enumerate(discs):
                # A prop is on the wing axis, so it only travels forward; the
                # outboard component is zero and needs no mirroring.
                parts.append((group, disc, disc.bounds.mean(axis=0), offset))
            continue

        path = os.path.join(PARTS, name)
        if not os.path.exists(path):
            sys.exit(f'missing part: {path}')
        mesh = bp.prepare(path)
        if mirrored:
            mesh = mirror_x(mesh, centre_x)
        if place is not None:
            mesh.apply_translation(np.array(place, float) - mesh.bounds.mean(axis=0))

        home = mesh.bounds.mean(axis=0)
        if offset is None:
            parts.append((group, mesh, home, None))
            continue
        parts.append((group, mesh, home, offset))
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
    sheet = [(group, mesh, home, dest) for group, mesh, home, dest in parts]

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
