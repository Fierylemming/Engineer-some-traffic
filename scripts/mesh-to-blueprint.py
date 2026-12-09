"""
Mesh -> blueprint line drawing.

CAD exports are triangle soup. A flat wing panel arrives as a few large
triangles plus hundreds of slivers whose normals are rounding noise. Drawing
creases straight off those triangles produces hatching, not a drawing. So this
reconstructs the part's real faces first — triangles merged into regions of
near-equal normal — then decides which region boundaries deserve ink.

A z-buffer then removes everything behind the surface, so it reads as a
technical illustration rather than an X-ray.
"""
from __future__ import annotations

import math
import numpy as np
import trimesh


# ------------------------------------------------------------------ geometry

def edge_groups(faces):
    """Undirected edges grouped across faces, with a correct owner list.

    The subtlety that caused the worst bug in this file: edges and owners must
    be built in the *same* order. Building edges block-wise (every face's edge
    0, then every face's edge 1, ...) while labelling owners interleaved pairs
    an edge with an unrelated face, so coplanar merging unions faces that share
    no geometry — which shows up as hatching across every flat panel.
    """
    n = len(faces)
    e = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    owner = np.concatenate([np.arange(n)] * 3)
    e = np.sort(e, axis=1)

    order = np.lexsort((e[:, 1], e[:, 0]))
    e, owner = e[order], owner[order]

    brk = np.any(np.diff(e, axis=0) != 0, axis=1)
    starts = np.r_[0, np.nonzero(brk)[0] + 1]
    ends = np.r_[starts[1:], len(e)]
    return e, owner, starts, ends


def triangle_quality(mesh):
    """1 = equilateral, ~0 = needle. Slivers must not be allowed to vote."""
    tri = mesh.vertices[mesh.faces]
    el = np.stack([
        np.linalg.norm(tri[:, 1] - tri[:, 0], axis=1),
        np.linalg.norm(tri[:, 2] - tri[:, 1], axis=1),
        np.linalg.norm(tri[:, 0] - tri[:, 2], axis=1),
    ], 1)
    area = mesh.area_faces
    return 4 * np.sqrt(3) * area / np.maximum((el ** 2).sum(1), 1e-12)


def merge_coplanar(mesh, smooth_deg=10.0, min_quality=0.05):
    """Union triangles into the flat faces they came from."""
    faces = mesh.faces
    n = len(faces)
    normals = mesh.face_normals
    area = mesh.area_faces
    quality = triangle_quality(mesh)
    reliable = quality >= min_quality

    _, owner, starts, ends = edge_groups(faces)

    parent = np.arange(n)

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    cos_smooth = math.cos(math.radians(smooth_deg))
    for s, e in zip(starts, ends):
        if e - s != 2:
            continue
        f0, f1 = owner[s], owner[s + 1]
        if not (reliable[f0] and reliable[f1]):
            continue
        if float(normals[f0] @ normals[f1]) < cos_smooth:
            continue
        ra, rb = find(f0), find(f1)
        if ra != rb:
            parent[rb] = ra

    roots = np.array([find(i) for i in range(n)])
    _, region = np.unique(roots, return_inverse=True)

    weights = np.where(reliable, area, 0.0)
    rn = np.zeros((region.max() + 1, 3))
    np.add.at(rn, region, normals * weights[:, None])
    mag = np.linalg.norm(rn, axis=1, keepdims=True)
    rn = np.divide(rn, mag, out=np.zeros_like(rn), where=mag > 1e-12)
    return region, rn, quality


def prune_regions(mesh, region, rn, min_share=1e-4, min_faces=2):
    """Collapse insignificant regions so their borders stop becoming ink.

    A decimated CAD surface leaves thousands of regions a fraction of a square
    millimetre across. Each contributes its own boundary, which is what draws
    as hatching across a panel. Anything too small to be a real face is folded
    into a sentinel region that emits no lines of its own.
    """
    area = mesh.area_faces
    total = area.sum() or 1.0
    ra = np.zeros(region.max() + 1)
    rc = np.zeros(region.max() + 1)
    np.add.at(ra, region, area)
    np.add.at(rc, region, 1.0)

    keep = (ra / total >= min_share) & (rc >= min_faces)
    ids = np.nonzero(keep)[0]
    junk = len(ids)                       # sentinel sits after the kept regions
    remap = np.full(region.max() + 1, junk, dtype=int)
    remap[ids] = np.arange(junk)

    new_region = remap[region]
    new_rn = np.zeros((junk + 1, 3))
    new_rn[:junk] = rn[ids]
    return new_region, new_rn, junk


def feature_edges(mesh, region, rn, view_normals, crease_deg, form_deg=8.0):
    """Region boundaries worth ink, tagged 'crease' or 'form'.

    'crease' — sharp edge, open border, or silhouette: structural, drawn solid.
    'form'   — gentle curvature: a lighter line, the way a drawing hints at
               the roundness of a fuselage without shading it.
    """
    keys, owner, starts, ends = edge_groups(mesh.faces)

    cos_t = math.cos(math.radians(crease_deg))
    cos_form = math.cos(math.radians(form_deg))
    front = view_normals[:, 2] > 0

    junk = len(rn) - 1  # sentinel for pruned regions
    out = []
    for s, e in zip(starts, ends):
        f = owner[s:e]
        r = region[f]
        if (r == junk).all():
            continue
        if len(r) == 1 and e - s == 1:
            if front[f[0]]:
                out.append((keys[s, 0], keys[s, 1], 'crease'))
            continue
        r0, r1 = r[0], r[-1]
        if r0 == junk or r1 == junk:
            # Pruned micro-regions emit nothing. Their boundaries are the
            # noise this whole step exists to remove.
            continue
        if r0 != r1:
            d = float(rn[r0] @ rn[r1])
            if d < cos_t:
                out.append((keys[s, 0], keys[s, 1], 'crease'))
            elif d < cos_form and front[f].any():
                out.append((keys[s, 0], keys[s, 1], 'form'))
        elif front[f].any() and not front[f].all():
            out.append((keys[s, 0], keys[s, 1], 'crease'))
    return out


# ------------------------------------------------------------------ camera

def view_rotation(azimuth_deg, elevation_deg, up=(0, 0, 1)):
    """World -> view: +x right, +y up, +z out towards the viewer.

    `up` is the model's own up axis. These aircraft parts are Z-up; assuming
    Y-up lays the whole aircraft on its side.
    """
    a, e = math.radians(azimuth_deg), math.radians(elevation_deg)
    up = np.asarray(up, float)
    up /= np.linalg.norm(up)
    to_cam = np.array([math.cos(e) * math.cos(a),
                       math.cos(e) * math.sin(a),
                       math.sin(e)])
    right = np.cross(up, to_cam)
    right /= np.linalg.norm(right)
    cam_up = np.cross(to_cam, right)
    return np.vstack([right, cam_up, to_cam])


# -------------------------------------------------------------- rasteriser

def depth_buffer(px, py, pz, faces, size, height=None):
    """Orthographic z-buffer. Smaller z is closer to the camera."""
    height = size if height is None else height
    depth = np.full((height, size), np.inf)
    tri = np.stack([px[faces], py[faces], pz[faces]], axis=-1)
    lo = np.floor(tri[:, :, :2].min(axis=1)).astype(int).clip(0, [size - 1, height - 1])
    hi = np.ceil(tri[:, :, :2].max(axis=1)).astype(int).clip(0, [size - 1, height - 1])

    for f in range(len(faces)):
        x0, y0 = lo[f]
        x1, y1 = hi[f]
        (ax, ay, az), (bx, by, bz), (cx, cy, cz) = tri[f]
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-12:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        w0 = ((by - cy) * (gx - cx) + (cx - bx) * (gy - cy)) / den
        w1 = ((cy - ay) * (gx - cx) + (ax - cx) * (gy - cy)) / den
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -1e-9) & (w1 >= -1e-9) & (w2 >= -1e-9)
        if not inside.any():
            continue
        z = w0 * az + w1 * bz + w2 * cz
        sub = depth[y0:y1 + 1, x0:x1 + 1]
        np.minimum(sub, np.where(inside, z, np.inf), out=sub)
    return depth


def sample_depth(depth, x, y):
    h, w = depth.shape
    return depth[np.clip(np.round(y).astype(int), 0, h - 1),
                 np.clip(np.round(x).astype(int), 0, w - 1)]


def _trace_mask(mask):
    """Chain the boundary of a filled mask into closed loops.

    Each filled pixel contributes a directed edge wherever its neighbour is
    empty, wound so the fill sits on the left. Linking the edges head-to-tail
    gives the outline — this is what turns a scatter of inked edges into a
    solid object instead of a wireframe.
    """
    filled = np.zeros((mask.shape[0] + 2, mask.shape[1] + 2), bool)
    filled[1:-1, 1:-1] = mask
    inner = filled[1:-1, 1:-1]
    up = inner & ~filled[:-2, 1:-1]
    down = inner & ~filled[2:, 1:-1]
    left = inner & ~filled[1:-1, :-2]
    right = inner & ~filled[1:-1, 2:]

    nxt = {}
    ys, xs = np.nonzero(up)
    for y, x in zip(ys, xs):
        nxt[(x, y)] = (x + 1, y)
    ys, xs = np.nonzero(right)
    for y, x in zip(ys, xs):
        nxt[(x + 1, y)] = (x + 1, y + 1)
    ys, xs = np.nonzero(down)
    for y, x in zip(ys, xs):
        nxt[(x + 1, y + 1)] = (x, y + 1)
    ys, xs = np.nonzero(left)
    for y, x in zip(ys, xs):
        nxt[(x, y + 1)] = (x, y)

    loops = []
    seen = set()
    for start in nxt:
        if start in seen:
            continue
        loop = []
        p = start
        while p is not None and p not in seen:
            seen.add(p)
            loop.append(p)
            p = nxt.get(p)
        if len(loop) >= 4:
            loops.append(loop)
    return loops


def _rdp(points, eps):
    """Ramer-Douglas-Peucker on a closed loop, run as two open halves."""
    pts = np.asarray(points, float)

    def simplify(a):
        if len(a) < 3:
            return a
        keep = np.zeros(len(a), bool)
        keep[0] = keep[-1] = True
        stack = [(0, len(a) - 1)]
        while stack:
            i, j = stack.pop()
            if j <= i + 1:
                continue
            seg = a[j] - a[i]
            ln = math.hypot(*seg)
            rel = a[i + 1:j] - a[i]
            if ln < 1e-9:
                dist = np.hypot(rel[:, 0], rel[:, 1])
            else:
                dist = np.abs(rel[:, 0] * seg[1] - rel[:, 1] * seg[0]) / ln
            k = int(np.argmax(dist))
            if dist[k] > eps:
                m = i + 1 + k
                keep[m] = True
                stack.append((i, m))
                stack.append((m, j))
        return a[keep]

    half = len(pts) // 2
    al = simplify(pts[:half + 1])
    bl = simplify(np.vstack([pts[half:], pts[:1]]))
    out = np.vstack([al[:-1], bl[:-1]])
    return out


def _silhouette_path(depth, b, eps=1.2):
    """Filled outline of everything the z-buffer can see, in page units."""
    loops = _trace_mask(np.isfinite(depth))
    parts = []
    for loop in loops:
        pts = _rdp(np.array(loop, float), eps)
        if len(pts) < 3:
            continue
        seg = ''.join(f'{"M" if i == 0 else "L"}{x / b:.1f} {y / b:.1f}'
                      for i, (x, y) in enumerate(pts))
        parts.append(seg + 'Z')
    return ''.join(parts)


def visible_runs(px, py, pz, edges, depth, tol, samples=9, min_len=2.0):
    """Split each edge into the stretches the z-buffer says are in front."""
    runs = []
    for a, b, kind in edges:
        xs = np.linspace(px[a], px[b], samples)
        ys = np.linspace(py[a], py[b], samples)
        zs = np.linspace(pz[a], pz[b], samples)
        seen = zs <= sample_depth(depth, xs, ys) + tol
        start = None
        for i, ok in enumerate(seen):
            if ok and start is None:
                start = i
            elif not ok and start is not None:
                runs.append((xs[start], ys[start], xs[i - 1], ys[i - 1], kind))
                start = None
        if start is not None:
            runs.append((xs[start], ys[start], xs[-1], ys[-1], kind))
    return [r for r in runs if math.hypot(r[2] - r[0], r[3] - r[1]) >= min_len]


# -------------------------------------------------------------------- main

def prepare(path_or_mesh):
    obj = trimesh.load(path_or_mesh, force='mesh') if isinstance(path_or_mesh, str) else path_or_mesh
    if isinstance(obj, trimesh.Scene):
        obj = trimesh.util.concatenate(tuple(obj.geometry.values()))
    m = obj.copy()
    m.merge_vertices()
    k = m.nondegenerate_faces()
    if k.any():
        m.update_faces(k)
    return m


def render(path_or_mesh, out_svg, *, size=1000, azimuth=200, elevation=26,
           up=(0, 0, 1), crease_deg=22, form_deg=8.0, smooth_deg=10,
           stroke=1.05, form_width=0.55, form_opacity=0.4,
           margin=0.055, ink='#eef4fb', paper=None, buf=1500, region_share=1e-4,
           samples=9, min_len=2.2, leaders=(), leader_opacity=0.45,
           leader_dash='4 5', view=None, centre=True,
           solid=None, outline=True, silhouette=False, sil_eps=1.6, cull=True,
           aspect=1.0):

    mesh = prepare(path_or_mesh)
    region, rn, _ = merge_coplanar(mesh, smooth_deg=smooth_deg)
    region, rn, kept = prune_regions(mesh, region, rn, min_share=region_share)

    rot = view or view_rotation(azimuth, elevation, up)
    v = mesh.vertices @ rot.T
    rnv = rn @ rot.T

    # The sheet is landscape, so the frame is too: a square viewBox around a
    # 534 mm wingspan leaves half the paper empty.
    W, H = size * aspect, size

    lo, hi = v[:, :2].min(axis=0), v[:, :2].max(axis=0)
    cx, cy = ((lo + hi) / 2) if centre else (0.0, 0.0)
    span = max(hi[0] - lo[0], (hi[1] - lo[1]) * aspect) or 1.0
    scale = W * (1 - 2 * margin) / span

    px = (v[:, 0] - cx) * scale + W / 2
    py = H / 2 - (v[:, 1] - cy) * scale
    pz = -v[:, 2] * scale

    b = buf / W
    depth = depth_buffer(px * b, py * b, pz * b, mesh.faces,
                         int(buf * aspect), int(buf))

    edges = feature_edges(mesh, region, rnv, mesh.face_normals @ rot.T,
                          crease_deg, form_deg=form_deg)
    if cull:
        runs = visible_runs(px * b, py * b, pz * b, edges, depth,
                            tol=max(1.5, 1.6 * b), samples=samples,
                            min_len=min_len * b)
    else:
        runs = [(px[a] * b, py[a] * b, px[q] * b, py[q] * b, k) for a, q, k in edges]

    body = ''
    if solid or silhouette:
        shape = _silhouette_path(depth, b, eps=sil_eps)
        body = (f'<path d="{shape}" fill="{solid or "none"}" stroke="{ink}" '
                f'stroke-width="{stroke * 1.15:.2f}" stroke-opacity="0.92"/>')

    def path_for(kind):
        return ''.join(f'M{x0/b:.1f} {y0/b:.1f}L{x1/b:.1f} {y1/b:.1f}'
                       for x0, y0, x1, y1, k in runs if k == kind)

    lead = []
    for p0, p1 in leaders:
        a = np.asarray(p0, float) @ rot.T
        bb = np.asarray(p1, float) @ rot.T
        lead.append(
            f'M{(a[0]-cx)*scale+size/2:.1f} {size/2-(a[1]-cy)*scale:.1f}'
            f'L{(bb[0]-cx)*scale+size/2:.1f} {size/2-(bb[1]-cy)*scale:.1f}')

    rect = f'<rect width="{W:.0f}" height="{H:.0f}" fill="{paper}"/>' if paper else ''
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" '
           f'width="{W:.0f}" height="{H:.0f}">{rect}'
           f'<g fill="none" stroke-linecap="round" stroke-linejoin="round">'
           f'{body}'
           f'<path d="{"".join(lead)}" stroke="{ink}" stroke-opacity="{leader_opacity}" '
           f'stroke-width="{stroke*0.8}" stroke-dasharray="{leader_dash}"/>'
           f'<path d="{path_for("form")}" stroke="{ink}" stroke-opacity="{form_opacity}" '
           f'stroke-width="{stroke*form_width}"/>'
           f'<path d="{path_for("crease")}" stroke="{ink}" stroke-width="{stroke}"/>'
           f'</g></svg>')
    with open(out_svg, 'w') as fh:
        fh.write(svg)
    print(f'{out_svg}: tris {len(mesh.faces)} regions {kept} '
          f'runs {len(runs)} bytes {len(svg)}')
    return {'svg': svg, 'scale': scale, 'cx': cx, 'cy': cy, 'rot': rot,
            'regions': kept, 'runs': len(runs)}
