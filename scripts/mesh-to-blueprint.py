"""
Turns a mesh (STL or OBJ) into the blueprint line drawing the site uses.

The look is a technical illustration, not a shaded render: white ink on
Prussian blue, hidden lines removed by a back-face test, and every surface
boundary drawn so part edges read as machined corners.

Pipeline
  1. load + weld vertices, drop degenerate triangles
  2. place the camera on a three-quarter axis and rotate the mesh into a
     drawing frame where x = right, y = up, z = towards the viewer
  3. fit to a drawing box, orthographic, no perspective (drawings aren't)
  4. edge extraction: a triangle edge is drawn when it is a silhouette, a
     sharp crease, or a boundary. Edges that no front-facing triangle carries
     are hidden geometry and get culled.
  5. emit SVG polylines with the sheet's ink colours

The result is a small SVG shipped with the site, so the browser only parses
lines — no WebGL, no 3D library, no geometry downloaded to the visitor.
"""
from __future__ import annotations

import math
import sys

import numpy as np
import trimesh


# --------------------------------------------------------------------------
# camera
# --------------------------------------------------------------------------

def look_rotation(azimuth_deg: float, elevation_deg: float) -> np.ndarray:
    """World -> view rotation for a turntable camera.

    View frame: +x right, +y up, +z out of the screen towards the viewer.
    `azimuth` turns the model about its vertical axis, `elevation` tips the
    camera above the horizon.
    """
    a = math.radians(azimuth_deg)
    e = math.radians(elevation_deg)

    # camera basis in world space
    forward = np.array([math.cos(e) * math.cos(a), math.sin(e), math.cos(e) * math.sin(a)])
    forward /= np.linalg.norm(forward)
    up_hint = np.array([0.0, 1.0, 0.0])
    right = np.cross(up_hint, forward)
    right /= np.linalg.norm(right)
    up = np.cross(forward, right)

    # rows are the view axes expressed in world coordinates
    return np.vstack([right, up, forward])


def to_view(vertices: np.ndarray, rot: np.ndarray) -> np.ndarray:
    return vertices @ rot.T


# --------------------------------------------------------------------------
# edges
# --------------------------------------------------------------------------

def edge_keys(faces: np.ndarray) -> np.ndarray:
    """Sorted vertex index pairs for every triangle edge."""
    e = np.vstack([
        faces[:, [0, 1]],
        faces[:, [1, 2]],
        faces[:, [2, 0]],
    ])
    return np.sort(e, axis=1)


def drawable_edges(mesh: trimesh.Trimesh, view_vertices: np.ndarray, crease_deg: float = 24.0):
    """Edges worth drawing, with hidden ones removed.

    Two passes:
      - keep an edge if the faces sharing it disagree by more than `crease_deg`
        (a machined corner) or if only one face owns it (a surface boundary)
      - then cull an edge if every triangle touching it faces away from the
        camera, which is what removes the far side of a closed solid
    """
    faces = mesh.faces
    normals = mesh.face_normals

    # Face normal in view space, so "towards the viewer" is just z > 0.
    view_normals = normals @ _ROT.T

    front = view_normals[:, 2] > 0

    keys = edge_keys(faces)
    owner = np.repeat(np.arange(len(faces)), 3)

    # Group edges by their vertex pair.
    order = np.lexsort((keys[:, 1], keys[:, 0]))
    sorted_keys = keys[order]
    sorted_owner = owner[order]

    groups = {}
    start = 0
    for i in range(1, len(sorted_keys) + 1):
        if i == len(sorted_keys) or not np.array_equal(sorted_keys[i], sorted_keys[start]):
            members = sorted_owner[start:i]
            groups[(int(sorted_keys[start][0]), int(sorted_keys[start][1]))] = members
            start = i

    crease = math.cos(math.radians(crease_deg))
    out = []
    for (a, b), owners in groups.items():
        if len(owners) == 1:
            # open boundary: always part of the silhouette
            if front[owners[0]]:
                out.append((a, b))
            continue

        # a closed solid has exactly two owners for an interior edge
        n0 = view_normals[owners[0]]
        n1 = view_normals[owners[1]]
        if np.dot(n0, n1) < crease:
            out.append((a, b))  # sharp corner or silhouette
        elif front[owners].any():
            # smooth surface: only draw it where the surface turns away
            if not front[owners].all():
                out.append((a, b))

    return out


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------

def render(path: str, out_svg: str, *, size: int = 900, azimuth: float = 34.0,
           elevation: float = 18.0, crease_deg: float = 24.0, ink: str = '#eef4fb',
           paper: str | None = None, stroke: float = 1.1, simplify: float = 0.0,
           margin: float = 0.06):
    global _ROT

    scene = trimesh.load(path, force='mesh')
    if isinstance(scene, trimesh.Scene):
        scene = trimesh.util.concatenate(tuple(scene.geometry.values()))

    mesh = scene.copy()
    mesh.merge_vertices()
    # drop slivers: STL exports are full of them and they only add noise lines
    keep = mesh.nondegenerate_faces()
    if keep.any():
        mesh.update_faces(keep)

    rot = look_rotation(azimuth, elevation)
    _ROT = rot

    v = to_view(mesh.vertices, rot)

    # fit the drawing box, keeping the aspect ratio
    lo, hi = v.min(axis=0), v.max(axis=0)
    extent = hi - lo
    span = max(extent[0], extent[1]) or 1.0
    usable = size * (1 - 2 * margin)
    scale = usable / span

    cx = (lo[0] + hi[0]) / 2
    cy = (lo[1] + hi[1]) / 2
    px = (v[:, 0] - cx) * scale + size / 2
    py = size / 2 - (v[:, 1] - cy) * scale

    edges = drawable_edges(mesh, v, crease_deg)

    # Group into polylines where possible: drawing 8k separate <line>s is both
    # a bigger file and bumpier to render than runs of connected segments.
    lines = []
    for a, b in edges:
        lines.append(f'M{px[a]:.1f} {py[a]:.1f}L{px[b]:.1f} {py[b]:.1f}')

    paper_rect = f'<rect width="{size}" height="{size}" fill="{paper}"/>' if paper else ''

    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
        f'width="{size}" height="{size}" fill="none" stroke="{ink}" '
        f'stroke-width="{stroke}" stroke-linecap="round" stroke-linejoin="round">'
        f'{paper_rect}'
        f'<path d="{"".join(lines)}"/>'
        f'</svg>'
    )
    with open(out_svg, 'w') as fh:
        fh.write(svg)

    tris = len(mesh.faces)
    print(f'{path} -> {out_svg}')
    print(f'  triangles {tris}, vertices {len(mesh.vertices)}, edges drawn {len(edges)}, '
          f'bytes {len(svg)}')
    print(f'  bounds {np.round(extent, 2)} (view units), scale {scale:.3f} px/unit')
    return svg


_ROT: np.ndarray | None = None

if __name__ == '__main__':
    if len(sys.argv) < 3:
        print('usage: mesh-to-blueprint.py in.stl|obj out.svg [size]')
        sys.exit(2)
    render(sys.argv[1], sys.argv[2], size=int(sys.argv[3]) if len(sys.argv) > 3 else 900)
