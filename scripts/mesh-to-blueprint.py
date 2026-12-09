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


def visible_runs(px, py, pz, edges, depth, tol, samples=9, min_len=2.0, with_depth=False):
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
                runs.append((xs[start], ys[start], zs[start],
                             xs[i - 1], ys[i - 1], zs[i - 1], kind) if with_depth
                            else (xs[start], ys[start], xs[i - 1], ys[i - 1], kind))
                start = None
        if start is not None:
            runs.append((xs[start], ys[start], zs[start],
                         xs[-1], ys[-1], zs[-1], kind) if with_depth
                        else (xs[start], ys[start], xs[-1], ys[-1], kind))
    if with_depth:
        return [r for r in runs if math.hypot(r[3] - r[0], r[4] - r[1]) >= min_len]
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


def _ink_part(mesh, rot, frame, b, width, height, *, smooth_deg, crease_deg,
              form_deg, region_share, sil_eps=1.6, samples=9, min_len=2.2):
    """One part, inked as a complete drawing of itself.

    Three things make a part read as a finished drawing rather than a sketch
    of its edges:

    * its own outline, traced from its own depth buffer — the silhouette that
      stops a fuselage looking hollow;
    * creases, culled against that same buffer, so the far side of a part is
      never inked;
    * gentler form lines for the curvature in between.

    Because every test is against the part's *own* buffer, a part never has
    to know what else is on the sheet. That is what lets the caller compose
    them into an assembly without any of them dissolving into the others.
    """
    cx, cy, scale, W, H = frame
    v = mesh.vertices @ rot.T
    region, rn, _ = merge_coplanar(mesh, smooth_deg=smooth_deg)
    region, rn, kept = prune_regions(mesh, region, rn, min_share=region_share)

    px = (v[:, 0] - cx) * scale + W / 2
    py = H / 2 - (v[:, 1] - cy) * scale
    pz = -v[:, 2] * scale

    edges = feature_edges(mesh, region, rn @ rot.T, mesh.face_normals @ rot.T,
                          crease_deg, form_deg=form_deg)
    depth = depth_buffer(px * b, py * b, pz * b, mesh.faces, width, height)
    runs = visible_runs(px * b, py * b, pz * b, edges, depth,
                        tol=max(1.6, 1.6 * b), samples=samples,
                        min_len=min_len * b, with_depth=True)
    shape = _silhouette_path(depth, b, eps=sil_eps)

    centre = v[:, :2].mean(axis=0)
    return {'shape': shape,
            'runs': [(x0 / b, y0 / b, z0 / b, x1 / b, y1 / b, z1 / b, kind)
                     for x0, y0, z0, x1, y1, z1, kind in runs],
            'kept': kept,
            'home': np.array([(centre[0] - cx) * scale + W / 2,
                              H / 2 - (centre[1] - cy) * scale]),
            'faces': mesh.faces, 'px': px, 'py': py, 'pz': pz}


def _cull_part(part, offset, hidden_at, index):
    """Drop the stretches of a part's ink that another part covers.

    Visibility inside the part is already settled; this only asks whether
    something else is in front. Sampling happens at the part's *moved*
    position, but the run is returned unhifted — the caller puts the whole
    part under one transform, so the layer can slide without redrawing.
    """
    out = []
    for x0, y0, z0, x1, y1, z1, kind in part['runs']:
        n = max(2, min(28, int(np.hypot(x1 - x0, y1 - y0) / 4) + 2))
        xs = np.linspace(x0, x1, n)
        ys = np.linspace(y0, y1, n)
        zs = np.linspace(z0, z1, n)
        hidden = hidden_at(xs + offset[0], ys + offset[1], zs, index)
        start = None
        for i, h in enumerate(hidden):
            if not h and start is None:
                start = i
            elif h and start is not None:
                out.append((xs[start], ys[start], xs[i - 1], ys[i - 1], kind))
                start = None
        if start is not None:
            out.append((xs[start], ys[start], xs[-1], ys[-1], kind))
    return out


def render_parts(parts, out_svg, *, size=760, aspect=1.42, azimuth=225,
                 elevation=30, up=(0, 0, 1), crease_deg=14, form_deg=6.0,
                 smooth_deg=6, stroke=1.15, form_width=0.6, form_opacity=0.42,
                 outline_opacity=0.95, margin=0.06, ink='#eef4fb', paper=None,
                 buf=1400, region_share=1e-4, travel=0.55, guides=True,
                 guide_alpha=0.34, guide_dash='3 5', fit=1.0, explode=0.0,
                 cross_cull=True, fit_tight=True):
    """A sheet of parts, each drawn complete, assembled or opened out.

    `parts` is ``[(label, mesh, home_mm, offset_screen)]``. Each part becomes
    one ``<g>``
    holding its own outline, creases and form lines, tagged with the travel
    vector that separates it. `explode` bakes a position; the page can also
    animate between them by setting the group transform, because every part
    is self-contained ink — nothing has to be recomputed to open the drawing.

    Two goals pull against each other here, so both culling passes are needed:
    per-part culling (against its own buffer) keeps each drawing complete,
    while the cross-part pass stops the assembly looking like a wireframe of
    every component layered on top of every other.
    """
    rot = view_rotation(azimuth, elevation, up)
    prepared = [prepare(p[1]) for p in parts]
    W, H = size * aspect, size

    # Two framing problems at once: the assembled aircraft wants to fill the
    # plate, and the opened-out one wants to stay on it. Both are measured in
    # millimetres first, so the offsets do not depend on the scale they are
    # about to be drawn at.
    proj = [m.vertices @ rot.T for m in prepared]
    lo0 = np.vstack([v[:, :2] for v in proj]).min(axis=0)
    hi0 = np.vstack([v[:, :2] for v in proj]).max(axis=0)
    cx, cy = (lo0 + hi0) / 2

    def span_at(k, offs):
        los, his = [], []
        for v, off in zip(proj, offs * k):
            los.append(v[:, :2].min(axis=0) + off)
            his.append(v[:, :2].max(axis=0) + off)
        lo, hi = np.array(los).min(axis=0), np.array(his).max(axis=0)
        return lo, hi, max(hi[0] - lo[0], (hi[1] - lo[1]) * aspect) or 1.0

    # Travel is described per part, on the page: each part keeps its drawn
    # position as the reference, moves radially away from the fuselage centre
    # by (k-1) times its own distance, then lifts by `lift`. Doing this in
    # view space is the whole point. Earlier versions rotated a model-frame
    # direction through the camera, which turned "up" into "away from the
    # viewer" and slid the whole drawing off to one side; here a mirror pair
    # is symmetric because its homes are, and nothing can drift.
    #
    # Distances are page millimetres, so they depend on the scale — and the
    # framing depends on the opened-out size. The two are settled by a few
    # fixed-point passes, which converge immediately for these numbers.
    span_closed = max(hi0[0] - lo0[0], (hi0[1] - lo0[1]) * aspect) or 1.0
    scale = W * (1 - 2 * margin) / span_closed / fit
    fx, fy = cx, cy

    # Worked out in *view* space — x right, y up — and converted to page
    # coordinates exactly once, at the end. Mixing the two is what put earlier
    # versions off centre.
    centre = np.vstack([v[:, :2].mean(axis=0) for v in proj]) - [cx, cy]
    for _ in range(6):
        rel = centre * scale
        off_view = np.array([
            np.zeros(2) if rule is None
            else rel[i] * (float(rule[0]) - 1.0) + np.array([0.0, float(rule[1])])
            for i, (_, _, _, rule) in enumerate(parts)]) * travel
        los = [v[:, :2].min(axis=0) + o for v, o in zip(proj, off_view)]
        his = [v[:, :2].max(axis=0) + o for v, o in zip(proj, off_view)]
        lo_a, hi_a = np.array(los).min(axis=0), np.array(his).max(axis=0)
        # Centre on the drawing actually being drawn: the closed aircraft for
        # the assembled view, the opened-out one for the proof, so neither
        # rides high on the paper.
        fx, fy = (cx, cy) if fit_tight else ((lo_a + hi_a) / 2)
        span = max(hi_a[0] - lo_a[0], (hi_a[1] - lo_a[1]) * aspect) or 1.0
        scale = W * (1 - 2 * margin) / span / fit

    _, _, span_tight = span_at(0.0, off_view)
    _, _, span_open = span_at(1.0, off_view)
    if fit_tight:
        scale = W * (1 - 2 * margin) / span_tight / fit
        fx, fy = cx, cy

    # View space is y-up; the page is y-down.
    offs_mm = off_view * np.array([1.0, -1.0])

    frame = (fx, fy, scale, W, H)

    b = buf / W
    width, height = int(buf * aspect), int(buf)
    geo = [_ink_part(m, rot, frame, b, width, height, smooth_deg=smooth_deg,
                     crease_deg=crease_deg, form_deg=form_deg,
                     region_share=region_share)
           for m in prepared]

    offsets = offs_mm

    # One combined buffer for cross-part occlusion; each part already has its
    # own, taken inside _ink_part.
    depth = np.full((height, width), np.inf, dtype=np.float32)
    owner = np.full((height, width), -1, dtype=np.int16)
    for i, (g, off) in enumerate(zip(geo, offsets)):
        d = depth_buffer(g['px'] * b + off[0] * b, g['py'] * b + off[1] * b,
                         g['pz'] * b, g['faces'], width, height)
        closer = d < depth
        depth[closer] = d[closer].astype(np.float32)
        owner[closer] = i

    def hidden_at(xs, ys, zs, index):
        """True where a *different* part is nearer the camera than this ink."""
        bx = np.clip((xs * b).astype(int), 0, width - 1)
        by = np.clip((ys * b).astype(int), 0, height - 1)
        return (owner[by, bx] != index) & (depth[by, bx] < zs * b - 2.6 * b)

    groups, leaders = [], []
    t = float(explode)
    for i, ((label, _, home, dest), g, off) in enumerate(zip(parts, geo, offsets)):
        kept = _cull_part(g, off, hidden_at, i) if cross_cull else \
            [(x0, y0, x1, y1, kind) for x0, y0, z0, x1, y1, z1, kind in g['runs']]
        crease = ''.join(f'M{x0:.1f} {y0:.1f}L{x1:.1f} {y1:.1f}'
                         for x0, y0, x1, y1, kind in kept if kind == 'crease')
        form = ''.join(f'M{x0:.1f} {y0:.1f}L{x1:.1f} {y1:.1f}'
                       for x0, y0, x1, y1, kind in kept if kind == 'form')
        dx, dy = off * t
        groups.append(
            f'<g class="plane-part" data-part="{label}" '
            f'data-dx="{off[0]:.2f}" data-dy="{off[1]:.2f}" '
            f'transform="translate({dx:.2f} {dy:.2f})">'
            f'<path class="plane-outline" d="{g["shape"]}" stroke="{ink}" '
            f'stroke-opacity="{outline_opacity}" stroke-width="{stroke * 1.15:.2f}" '
            f'vector-effect="non-scaling-stroke"/>'
            f'<path class="plane-form" d="{form}" stroke="{ink}" '
            f'stroke-opacity="{form_opacity}" stroke-width="{stroke * form_width:.2f}" '
            f'vector-effect="non-scaling-stroke"/>'
            f'<path class="plane-ink" d="{crease}" stroke="{ink}" '
            f'stroke-width="{stroke}" vector-effect="non-scaling-stroke"/></g>')
        if guides and dest is not None and float(np.linalg.norm(off)) > 1.0:
            hx, hy = g['home']
            leaders.append(
                f'<path class="plane-leader" data-hx="{hx:.2f}" data-hy="{hy:.2f}" '
                f'data-dx="{off[0]:.2f}" data-dy="{off[1]:.2f}" '
                f'd="M{hx + dx * 0.62:.1f} {hy + dy * 0.62:.1f}L{hx:.1f} {hy:.1f}" '
                f'stroke="{ink}" stroke-opacity="{guide_alpha}" '
                f'stroke-width="{stroke * 0.7:.2f}" stroke-dasharray="{guide_dash}"/>'
                f'<circle class="plane-seat" cx="{hx:.1f}" cy="{hy:.1f}" r="2.6" '
                f'fill="none" stroke="{ink}" stroke-opacity="{min(1.0, guide_alpha + 0.3):.2f}" '
                f'stroke-width="1"/>')

    # How far to zoom the whole rig in when the parts are together, so the
    # assembled drawing fills the plate instead of sitting small on it.
    zoom = max(1.0, span_open / span_tight)
    body = (f'<g class="plane-parts" data-zoom="{zoom:.4f}" '
            f'data-pivot-x="{W / 2:.1f}" data-pivot-y="{H / 2:.1f}" '
            'fill="none" stroke-linecap="round" '
            'stroke-linejoin="round">' + ''.join(groups) +
            '<g class="plane-leaders">' + ''.join(leaders) + '</g></g>')
    rect = f'<rect width="{W:.0f}" height="{H:.0f}" fill="{paper}"/>' if paper else ''
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" '
           f'width="{W:.0f}" height="{H:.0f}">{rect}{body}</svg>')
    with open(out_svg, 'w') as fh:
        fh.write(svg)
    print(f'{out_svg}: parts {len(geo)} leaders {len(leaders)} bytes {len(svg)}')
    return {'svg': svg, 'parts': len(geo)}
