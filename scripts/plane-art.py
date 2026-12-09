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

# One entry per physical part: (file, group, push, mirror).
#
# `push` is how far the part flies out from the aircraft's centre in the
# exploded view. `mirror` matters more than it looks: half of this pack is
# exported un-placed, with the left and right file sitting at the *same*
# coordinates. Left as-is they overlap and the exploded view collapses. The
# right-hand copy therefore gets mirrored across the aircraft's centreline,
# which is where it actually sits on the airframe.
#
# (The wings and nacelles *are* placed correctly — their two files sit either
# side of the centreline — so they are not mirrored here.)
PARTS_TABLE = [
    ('wing L no nacelle.stl', 'wing', 58.0, False),
    ('wing R no nacelle.stl', 'wing', 58.0, False),
    ('Plane Fuelslage.stl', 'fuselage', 0.0, False),
    ('Cockpit window.stl', 'canopy', 118.0, False),
    ('nacelle left.stl', 'nacelle', 92.0, False),
    ('Nacelle Right.stl', 'nacelle', 92.0, False),
    ('Boom left.stl', 'boom', 92.0, False),
    ('Boom right.stl', 'boom', 92.0, True),
    ('Vertical stabiliser l.stl', 'fin', 152.0, False),
    ('Vertical stabiliser r.stl', 'fin', 152.0, True),
    ('Horizontal stabiliser.stl', 'tailplane', 34.0, False),
    ('elavator.stl', 'elevator', 74.0, False),
    ('aeileron l.stl', 'aileron', 96.0, False),
    ('aeileron r.stl', 'aileron', 96.0, True),
    ('Servo horn aeileron l.stl', 'servo', 128.0, False),
    ('Servo horn aeileron r.stl', 'servo', 128.0, True),
    ('Servo horn elevator.stl', 'servo', 128.0, False),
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


def load():
    """Every part as its own mesh, plus the aircraft they assemble into."""
    whole = bp.prepare(os.path.join(PARTS, 'Full Plane.stl'))
    # The centreline is the mid-point of the assembled aircraft's span.
    centre_x = float(whole.bounds.sum(axis=0)[0]) / 2.0
    parts = []
    for name, group, push, mirrored in PARTS_TABLE:
        path = os.path.join(PARTS, name)
        if not os.path.exists(path):
            sys.exit(f'missing part: {path}')
        mesh = bp.prepare(path)
        if mirrored:
            mesh = mirror_x(mesh, centre_x)
        parts.append((group, push, mesh))
    return parts, whole


def explode(parts, centre):
    """Slide each part outward along the direction it already sits from the
    aircraft's mass centre, by `push` millimetres.

    A constant travel per part is what makes an exploded view legible: parts
    that scale with their distance instead collapse the inboard ones and fling
    the outboard ones off the page.
    """
    moved, leaders = [], []
    for group, push, mesh in parts:
        m = mesh.copy()
        away = m.bounds.mean(axis=0) - centre
        norm = float(np.linalg.norm(away))
        offset = (away / norm * push) if (push and norm > 1e-6) else np.zeros(3)
        m.apply_translation(offset)
        moved.append(m)
        # A leader runs from just outside the part back towards where it sits,
        # so the eye can pair an exploded part with its socket.
        toward = -offset
        dist = float(np.linalg.norm(toward))
        if dist < 4.0:
            continue
        direction = toward / dist
        near = m.bounds.mean(axis=0) + direction * (np.linalg.norm(m.extents) * 0.5 + LEADER_GAP)
        far = near + direction * min(dist * 0.62, 150.0)
        leaders.append((near, far))
    return moved, leaders


def draw(meshes, leaders, out_svg, **kw):
    merged = trimesh.util.concatenate(meshes)
    return bp.render(merged, out_svg, leaders=leaders, **kw)


def tidy(svg, size):
    """Strip what the page supplies: paper, fixed size, hard-coded ink."""
    w, h = size
    svg = re.sub(r'<rect width="\d+" height="\d+" fill="[^"]*"/>', '', svg)
    svg = svg.replace(f'width="{w:.0f}" height="{h:.0f}"', '')
    svg = svg.replace('<svg xmlns', '<svg class="drawing" role="img" xmlns', 1)
    svg = svg.replace('#eef4fb', 'currentColor')
    svg = re.sub(r'\s*d="(?=["\s])"', '', svg)  # empty paths
    return svg.strip()


def main():
    parts, whole = load()
    os.makedirs(PROOF, exist_ok=True)
    centre = whole.bounds.mean(axis=0)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)

    assembled_svg = os.path.join(PROOF, 'assembled.svg')
    # Camera: 225° / 34°. Three-quarter from above and behind the port wing.
    # From 200° the starboard wing's leading edge runs straight into the nose
    # and the two read as one shape; from here they part company.
    #
    # The tight 6° merge angle keeps near-coplanar triangles apart, so panel
    # seams on the fuselage survive; looser, and the nacelles draw as empty
    # outlines. Any tighter and the micro-region hatching comes back.
    draw([whole], [], assembled_svg, size=760, aspect=1.42, azimuth=225,
         elevation=34, stroke=1.15, silhouette=True,
         smooth_deg=6, crease_deg=14, form_deg=6)
    assembled = tidy(open(assembled_svg).read(), (760 * 1.42, 760))

    moved, leaders = explode(parts, centre)
    exploded_svg = os.path.join(PROOF, 'exploded.svg')
    draw(moved, leaders, exploded_svg, size=760, aspect=1.42, azimuth=225,
         elevation=34, stroke=1.05, silhouette=True, buf=2000, min_len=2.4,
         smooth_deg=6, crease_deg=14, form_deg=6)
    exploded = tidy(open(exploded_svg).read(), (760 * 1.42, 760))

    with open(OUT, 'w') as fh:
        fh.write(
            '/**\n'
            ' * The two plane drawings, as markup.\n'
            ' *\n'
            ' * Generated by `python3 scripts/plane-art.py` — do not hand-edit.\n'
            ' * These are JS strings rather than imported .svg files because the\n'
            ' * smoke test boots the real app in plain Node, and Node cannot resolve\n'
            " * Vite's `?raw` import. A module works in both.\n"
            ' */\n\n'
            f'export const assembled = {json.dumps(assembled)};\n\n'
            f'export const exploded = {json.dumps(exploded)};\n'
        )
    print(f'{OUT}: {os.path.getsize(OUT)} bytes')


if __name__ == '__main__':
    main()
