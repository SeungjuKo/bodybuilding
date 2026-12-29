"""여자 캐릭터의 머리를 새로 만든다.

사실적인 코와 입술, 눈두덩을 줄이는 대신 점토 인형처럼 매끈한 얼굴을 만들고,
눈·눈썹·입은 화면에서 그리는 그림(src/face.ts)으로 얹는다.
머리카락은 가르마에서 묶은 자리로 흐르는 결을 따라 만든다.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"

CENTER = np.array([0.0, 1.515, 0.020])
TIE = np.array([0.0, 1.462, -0.112])
FACE_AXIS_Z = 0.018
FACE_R = 0.125
FACE_BOX = (0.24, 1.355, 0.24)  # 가로 길이, 아래 y, 세로 길이

HAIR = np.array([0.235, 0.122, 0.074])
HAIR_DEEP = np.array([0.125, 0.060, 0.036])
HAIR_LIGHT = np.array([0.375, 0.210, 0.130])


def ss(e0, e1, x):
    t = np.clip((np.asarray(x, float) - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


# ── 얼굴 모양 ────────────────────────────────────────────────
def ellipsoid(p, c, r):
    q = (p - np.array(c)) / np.array(r)
    k0 = np.linalg.norm(q, axis=1)
    k1 = np.linalg.norm(q / np.array(r), axis=1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def head_sdf(p, nose=True):
    m = p.copy()
    m[:, 0] = np.abs(m[:, 0])
    d = ellipsoid(m, (0, 1.548, 0.010), (0.103, 0.114, 0.122))
    d = smin(d, ellipsoid(m, (0, 1.468, 0.048), (0.086, 0.088, 0.089)), 0.055)
    d = smin(d, ellipsoid(m, (0.036, 1.446, 0.078), (0.046, 0.044, 0.050)), 0.045)   # 볼
    d = smin(d, ellipsoid(m, (0, 1.399, 0.090), (0.034, 0.028, 0.034)), 0.062)         # 턱
    if nose:
        d = smin(d, ellipsoid(m, (0, 1.4605, 0.1435), (0.0095, 0.0085, 0.0115)), 0.013)  # 작은 코
        d = smin(d, ellipsoid(m, (0, 1.4265, 0.1300), (0.024, 0.0110, 0.0085)), 0.020)   # 입가
    return d


def cast(dirs, sdf, start=0.03, far=0.26):
    """가운데에서 바깥으로 나가며 표면을 찾는다."""
    lo = np.full(len(dirs), start)
    hi = np.full(len(dirs), far)
    for _ in range(34):
        mid = (lo + hi) / 2
        inside = sdf(CENTER + dirs * mid[:, None]) < 0
        lo = np.where(inside, mid, lo)
        hi = np.where(inside, hi, mid)
    return (lo + hi) / 2


def face_uv(p):
    phi = np.arctan2(p[:, 0], p[:, 2] - FACE_AXIS_Z)
    u = phi * FACE_R / FACE_BOX[0] + 0.5
    v = (p[:, 1] - FACE_BOX[1]) / FACE_BOX[2]
    # 뒤통수에서는 그림의 빈 아랫줄을 가리켜 좌우 끝이 이어지며 얼굴이 번지지 않게 한다
    return np.column_stack([np.clip(u, 0, 1), np.where(np.abs(phi) > 2.2, 0.0, np.clip(v, 0, 1))])


def grid_tris(rows, cols, wrap=True, flip=False):
    t = []
    c = cols if wrap else cols - 1
    for i in range(rows - 1):
        for j in range(c):
            a, b = i * cols + j, i * cols + (j + 1) % cols
            d, e = a + cols, b + cols
            t += [[a, d, b], [b, d, e]] if not flip else [[a, b, d], [b, e, d]]
    return np.array(t, np.int32)


def orient(pos, tris, center):
    n = np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]])
    out = np.sum(n * (pos[tris].mean(1) - center), axis=1)
    return tris if np.sum(out) > 0 else tris[:, ::-1]


def build_head(skin):
    rows, cols = 82, 112
    # 얼굴 앞쪽에 점을 더 모은다
    th = np.linspace(0, np.pi, rows)
    s = np.linspace(-np.pi, np.pi, cols, endpoint=False)
    ph = s - 0.42 * np.sin(s)
    T, P = np.meshgrid(th, ph, indexing="ij")
    d = np.stack([np.sin(T) * np.sin(P), np.cos(T), np.sin(T) * np.cos(P)], -1).reshape(-1, 3)
    pos = CENTER + d * cast(d, head_sdf)[:, None]
    tris = orient(pos, grid_tris(rows, cols), CENTER)
    area = np.linalg.norm(np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]]), axis=1)
    tris = tris[area > 1e-10]
    col = np.tile(skin, (len(pos), 1))

    parts = [(pos, tris, face_uv(pos), col)]
    # 귀: 납작한 조개 모양
    for side in (-1, 1):
        r, c = 20, 28
        a = np.linspace(0, np.pi, r)
        b = np.linspace(0, 2 * np.pi, c, endpoint=False)
        A, B = np.meshgrid(a, b, indexing="ij")
        q = np.stack([np.cos(A), np.sin(A) * np.sin(B), np.sin(A) * np.cos(B)], -1).reshape(-1, 3)
        rim = np.hypot(q[:, 1], q[:, 2])
        dent = 0.55 * np.clip(q[:, 0], 0, 1) * (1 - ss(0.45, 0.80, rim))
        e = np.column_stack([(q[:, 0] - dent) * 0.0085, q[:, 1] * 0.0265 * (1 - 0.18 * ss(0, 1, -q[:, 1])), q[:, 2] * 0.0165])
        yaw = 0.42
        x = e[:, 0] * np.cos(yaw) - e[:, 2] * np.sin(yaw)
        z = e[:, 0] * np.sin(yaw) + e[:, 2] * np.cos(yaw)
        ear = np.column_stack([side * (x + 0.1045), e[:, 1] + 1.472 + 0.10 * z, z + 0.006])
        et = orient(ear, grid_tris(r, c), ear.mean(0))
        warm = np.clip(np.tile(skin, (len(ear), 1)) * (1 - 0.13 * ss(0.05, 0.5, dent)[:, None] * np.array([0.6, 1.0, 1.0])), 0, 1)
        parts.append((ear, et, np.zeros((len(ear), 2)), warm))
    n_face = sum(len(q[0]) for q in parts)
    # 목: 아래는 몸의 목 속으로, 위는 머리 속으로 들어간다
    nr, nc = 26, 48
    y = np.linspace(1.284, 1.462, nr)
    a = np.linspace(0, 2 * np.pi, nc, endpoint=False)
    ky = [1.284, 1.300, 1.322, 1.345, 1.375, 1.405, 1.462]
    rx = np.interp(y, ky, [0.062, 0.0520, 0.0450, 0.0405, 0.0385, 0.0400, 0.046])
    rz = np.interp(y, ky, [0.040, 0.0415, 0.0400, 0.0390, 0.0390, 0.0420, 0.048])
    zc = np.interp(y, ky, [0.008, 0.0100, 0.0135, 0.0170, 0.0210, 0.0240, 0.026])
    neck = np.stack([np.stack([rx[i] * np.sin(a), np.full(nc, y[i]), zc[i] + rz[i] * np.cos(a)], -1) for i in range(nr)]).reshape(-1, 3)
    nt = orient(neck, grid_tris(nr, nc), neck.mean(0))
    parts.append((neck, nt, np.zeros((len(neck), 2)), np.tile(skin, (len(neck), 1))))
    return merge(parts), n_face


def merge(parts):
    off, P, T, U, C = 0, [], [], [], []
    for p, t, u, c in parts:
        P.append(p); T.append(t + off); U.append(u); C.append(c); off += len(p)
    return np.vstack(P), np.vstack(T).astype(np.int32), np.vstack(U), np.vstack(C)


# ── 머리카락 ─────────────────────────────────────────────────
def hairline_y(alpha):
    """앞(0)에서 옆, 뒤(±pi)로 가며 머리카락이 끝나는 높이. 가르마 오른쪽 앞머리가 이마를 비껴 덮는다."""
    a = np.degrees(alpha)
    pts = np.array([
        [-180, 1.408], [-150, 1.412], [-120, 1.428], [-100, 1.462], [-84, 1.492], [-70, 1.500], [-55, 1.522],
        [-40, 1.558], [-24, 1.594], [-12, 1.606], [4, 1.594], [20, 1.570], [36, 1.543], [52, 1.518], [68, 1.496],
        [84, 1.488], [100, 1.462], [120, 1.428], [150, 1.412], [180, 1.408],
    ])
    y = np.interp(a, pts[:, 0], pts[:, 1])
    return y


def smooth_radius(d):
    return cast(d, lambda q: head_sdf(q, nose=False))


def hair_radius(d, strand=None, tone=None):
    """머리 표면 위로 머리카락 두께를 더한 반지름과, 머리선에서 얼마나 안쪽인지."""
    r = smooth_radius(d)
    p = CENTER + d * r[:, None]
    alpha = np.arctan2(p[:, 0], p[:, 2] - 0.005)
    inside = p[:, 1] - hairline_y(alpha)
    if strand is not None:
        inside = inside + 0.0022 * strand   # 가닥 끝이 조금씩 들쭉날쭉하다
    edge = np.clip(inside / 0.016, 0, 1)
    body = np.sqrt(1 - (1 - edge) ** 2)
    top = ss(1.55, 1.65, p[:, 1])
    front = ss(0.03, 0.10, p[:, 2]) * (1 - ss(1.60, 1.655, p[:, 1]))
    thick = 0.0125 + 0.0085 * top + 0.0045 * front
    out = r + np.where(inside > 0, thick * body, -0.006 - 0.10 * np.clip(-inside, 0, 0.05))
    return out, inside, thick * body


def build_hair():
    part = unit(np.array([-0.030, 1.618, 0.092]) - CENTER)
    tie = unit(TIE - CENTER)
    # 가르마에서 묶은 자리로 흐르는 활 모양 선들(두 점을 잇는 원들)을 좌표로 쓴다
    up = -tie
    e1 = unit(np.cross(np.array([0.0, 1.0, 0.0]), up))
    e2 = np.cross(up, e1)
    to_c = lambda d: (d @ e1 + 1j * (d @ e2)) / np.maximum(1 + d @ up, 1e-9)
    a = to_c(part[None])[0]
    cols, rows = 204, 66
    arg = np.linspace(0, 2 * np.pi, cols, endpoint=False)
    # 묶은 자리를 무한대로 보낸 평면에서는 선이 가르마 점에서 뻗는 곧은 선이 된다
    rho = np.concatenate([[0.0], np.geomspace(0.03, 34.0, rows - 1)])
    R, A = np.meshgrid(rho, arg, indexing="ij")
    w = (a + R * np.exp(1j * A)).ravel()
    s = np.abs(w) ** 2
    d = (2 * w.real[:, None] * e1 + 2 * w.imag[:, None] * e2 + (1 - s)[:, None] * up) / (1 + s)[:, None]
    A = A.ravel()

    rng = np.random.default_rng(7)
    n = 34
    edges = np.sort((np.arange(n) + rng.uniform(-0.26, 0.26, n)) / n * 2 * np.pi)
    idx = np.searchsorted(edges, A) % n
    lo = edges[idx - 1]
    span = (edges[idx] - lo) % (2 * np.pi)
    f = ((A - lo) % (2 * np.pi)) / span          # 한 가닥 안에서의 자리 0~1
    tone = rng.uniform(-1, 1, n)[idx]
    lift = rng.uniform(-1, 1, n)[idx]
    round_ = np.sqrt(np.clip(1 - (2 * f - 1) ** 2, 0, 1))
    fine = 0.5 + 0.5 * np.cos(2 * np.pi * f * 3 + tone * 3)

    r, inside, body = hair_radius(d, strand=lift + 0.6 * round_ - 0.4)
    away = ss(0.05, 0.40, R.ravel())
    near_tie = 1 - ss(0.4, 1.0, np.abs(CENTER + d * r[:, None] - TIE).sum(1) / 0.09)
    amp = away * np.clip(body / 0.012, 0, 1)
    r = r + amp * (0.0052 * (round_ - 0.75) + 0.0007 * (fine - 0.5) + 0.0018 * lift)
    r = r + near_tie * 0.006
    pos = CENTER + d * r[:, None]
    tris = orient(pos, grid_tris(rows, cols), CENTER)
    # 얼굴 속에 숨은 면은 버린다
    keep = (inside[tris] > -0.006).any(1)
    area = np.linalg.norm(np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]]), axis=1)
    tris = tris[keep & (area > 1e-11)]
    k = np.clip(0.62 * round_ + 0.14 * fine + 0.16 * tone, 0, 1)[:, None]
    col = np.where(k < 0.5, HAIR_DEEP + (HAIR - HAIR_DEEP) * k * 2, HAIR + (HAIR_LIGHT - HAIR) * (k - 0.5) * 1.3)
    main = (pos, tris, np.zeros((len(pos), 2)), col)

    # 귀 앞으로 흘러내린 가닥
    locks = []
    for side, pts, w0 in (
        (1, [(0.080, 1.552, 0.084), (0.092, 1.520, 0.072), (0.0975, 1.482, 0.063), (0.0945, 1.446, 0.066), (0.0885, 1.418, 0.074)], 0.0100),
        (-1, [(0.082, 1.550, 0.080), (0.093, 1.516, 0.068), (0.0978, 1.478, 0.058), (0.0950, 1.442, 0.061), (0.0890, 1.414, 0.069)], 0.0088),
    ):
        c = np.array(pts) * np.array([side, 1, 1])
        locks.append(tube(c, lambda t: w0 * np.sqrt(np.clip(1 - (2 * np.clip(t, 0, 1) ** 1.25 - 1) ** 2, 0.0, 1)) + 0.0006, flat=0.52, seg=30, ring=18, seed=3 + side))
    return merge([main, *locks]), hair_radius


def spline(points, n):
    p = np.array(points, float)
    t = np.linspace(0, len(p) - 1, n)
    i = np.clip(t.astype(int), 0, len(p) - 2)
    f = (t - i)[:, None]
    q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    p0, p1, p2, p3 = q[i], q[i + 1], q[i + 2], q[i + 3]
    return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f**2 + (3 * p1 - p0 - 3 * p2 + p3) * f**3)


def tube(points, width, flat=1.0, seg=40, ring=24, grooves=0, seed=1, depth=0.12):
    """결이 있는 머리 다발"""
    c = spline(points, seg)
    t = np.linspace(0, 1, seg)
    tan = unit(np.gradient(c, axis=0))
    out = c - np.array([0.0, c[0, 1] * 0 + 1.47, 0.0]) * np.array([0, 1, 0])
    out[:, 1] = 0
    nrm = unit(out - np.sum(out * tan, 1, keepdims=True) * tan)
    bi = np.cross(tan, nrm)
    b = np.linspace(0, 2 * np.pi, ring, endpoint=False)
    rng = np.random.default_rng(seed)
    g = max(grooves, 5)
    phase = rng.uniform(0, 6.28)
    prof = 1 - depth * (0.5 - 0.5 * np.cos(g * b + phase)) ** 3
    pos, shade = [], []
    for i in range(seg):
        r = width(t[i])
        tw = 0.5 * t[i]
        cb, sb = np.cos(b + tw), np.sin(b + tw)
        pos.append(c[i] + (nrm[i] * (cb * flat * prof)[:, None] + bi[i] * (sb * prof)[:, None]) * r)
        shade.append((prof - (1 - depth)) / depth)
    pos = np.vstack(pos)
    k = np.clip(np.concatenate(shade) * 0.72 + 0.05, 0, 1)[:, None]
    col = np.where(k < 0.5, HAIR_DEEP + (HAIR - HAIR_DEEP) * k * 2, HAIR + (HAIR_LIGHT - HAIR) * (k - 0.5) * 1.3)
    tris = grid_tris(seg, ring)
    cap0, cap1 = len(pos), len(pos) + 1
    pos = np.vstack([pos, c[0], c[-1]])
    col = np.vstack([col, HAIR, HAIR])
    last = (seg - 1) * ring
    fan = [[cap0, j, (j + 1) % ring] for j in range(ring)] + [[cap1, last + (j + 1) % ring, last + j] for j in range(ring)]
    tris = np.vstack([tris, np.array(fan, np.int32)])
    # 바깥을 보게 맞춘다
    n = np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]])
    mid = pos[tris].mean(1)
    near = c[np.argmin(((mid[:, None] - c[None]) ** 2).sum(-1), axis=1)]
    wrong = np.sum(n * (mid - near), 1) < 0
    tris[wrong] = tris[wrong][:, ::-1]
    return pos, tris, np.zeros((len(pos), 2)), col


def build_ponytail():
    curve = [TIE + [0, 0.004, 0.006], TIE + [0, 0.004, -0.018], TIE + [0.004, -0.014, -0.046], TIE + [0.008, -0.056, -0.058],
             TIE + [0.012, -0.104, -0.046], TIE + [0.018, -0.140, -0.024], TIE + [0.026, -0.160, -0.004]]
    prof = np.array([[0, 0.012], [0.10, 0.013], [0.26, 0.029], [0.45, 0.036], [0.65, 0.032], [0.84, 0.019], [1, 0.002]])
    body = tube(curve, lambda t: np.interp(t, prof[:, 0], prof[:, 1]), flat=0.86, seg=44, ring=54, grooves=9, seed=5, depth=0.17)
    # 곁가닥 하나로 끝이 갈라져 보이게 한다
    side = [TIE + [0.0, 0.0, -0.02], TIE + [-0.010, -0.030, -0.052], TIE + [-0.016, -0.080, -0.050], TIE + [-0.014, -0.122, -0.026], TIE + [-0.006, -0.146, -0.002]]
    lock = tube(side, lambda t: 0.017 * np.sqrt(np.clip(1 - (2 * t**0.9 - 1) ** 2, 0, 1)) + 0.0008, flat=0.7, seg=34, ring=24, grooves=4, seed=9)
    # 머리끈
    r, c = 22, 14
    A, B = np.meshgrid(np.linspace(0, 2 * np.pi, r, endpoint=False), np.linspace(0, 2 * np.pi, c, endpoint=False), indexing="ij")
    ring = np.stack([(0.0165 + 0.0062 * np.cos(B)) * np.cos(A), (0.0165 + 0.0062 * np.cos(B)) * np.sin(A), 0.0085 * np.sin(B)], -1).reshape(-1, 3)
    ring = ring + TIE + [0, 0.004, -0.012]
    idx = np.arange(r * c).reshape(r, c)
    t = []
    for i in range(r):
        for j in range(c):
            a, b, d, e = idx[i, j], idx[(i + 1) % r, j], idx[i, (j + 1) % c], idx[(i + 1) % r, (j + 1) % c]
            t += [[a, b, d], [b, e, d]]
    band = (ring, np.array(t, np.int32), np.zeros((r * c, 2)), np.tile([0.56, 0.17, 0.10], (r * c, 1)))
    n = np.cross(ring[band[1][:, 1]] - ring[band[1][:, 0]], ring[band[1][:, 2]] - ring[band[1][:, 0]])
    mid = ring[band[1]].mean(1) - (TIE + [0, 0.004, -0.012])
    core = unit(mid * [1, 1, 0]) * 0.0165
    if np.sum(n * (mid - core)) < 0:
        band = (band[0], band[1][:, ::-1], band[2], band[3])
    return merge([body, lock, band])


def build_headband():
    front, back = np.array([0, 1.600, 0.135]), np.array([0, 1.452, -0.105])
    ax = unit(front - back)
    side = np.array([1.0, 0, 0])
    up = unit(np.cross(ax, side))
    if up[1] < 0:
        up = -up
    mid = (front + back) / 2
    n, m = 120, 11
    pos, col = [], []
    for j, h in enumerate(np.linspace(-1, 1, m)):
        a = np.linspace(0, 2 * np.pi, n, endpoint=False)
        ring = mid + 0.14 * (np.cos(a)[:, None] * ax + np.sin(a)[:, None] * side) + up * h * 0.0125
        d = unit(ring - CENTER)
        r, _, _ = hair_radius(d)
        r = np.maximum(r, smooth_radius(d) + 0.0125)
        for _ in range(14):
            r = np.maximum(r * 0.5 + 0.25 * (np.roll(r, 1) + np.roll(r, -1)), r - 0.0006)
        bulge = 0.0062 * np.sqrt(max(0.0, 1 - h * h)) - 0.0008
        pos.append(CENTER + d * (r + bulge)[:, None])
        stripe = [0.80, 0.47, 0.13] if 0.30 < abs(h) < 0.72 else [0.56, 0.17, 0.10]
        col.append(np.tile(stripe, (n, 1)))
    pos = np.vstack(pos)
    tris = orient(pos, grid_tris(m, n), CENTER)
    return pos, tris, np.zeros((len(pos), 2)), np.vstack(col)


def main():
    body = np.load(CACHE / "body_assets.npz")
    v, c = body["v_posed"], body["body_colors"]
    neck = (v[:, 1] > 1.32) & (v[:, 1] < 1.36) & (np.abs(v[:, 0]) < 0.05)
    skin = np.clip(c[neck].mean(0) * [1.05, 1.02, 0.99], 0, 1)
    out_skin = skin / c[neck].mean(0)
    out = {"skin_gain": out_skin, "ponytail_pivot": TIE, "face_axis": np.array([FACE_AXIS_Z, FACE_R, *FACE_BOX])}
    hair, _ = build_hair()
    face, n_face = build_head(skin)
    out["face_neck"] = np.arange(len(face[0])) >= n_face
    for name, part in (("face", face), ("hair_main", hair), ("ponytail", build_ponytail()), ("headband", build_headband())):
        for key, arr in zip(("pos", "tris", "uv", "color"), part):
            out[f"{name}_{key}"] = arr
        print(f"  {name}: 정점 {len(part[0])}, 면 {len(part[1])}, y {part[0][:,1].min():.3f}~{part[0][:,1].max():.3f}")
    # 머리를 조금 키우고 목을 줄여 귀여운 비율로 맞춘다
    pivot = np.array([0.0, 1.372, 0.022])
    grow = lambda p: pivot + (p - pivot) * 1.085 + [0, -0.016, 0]
    for name in ("face", "hair_main", "ponytail", "headband"):
        p = out[f"{name}_pos"]
        q = grow(p)
        if name == "face":
            neck = out["face_neck"]
            w = ss(1.325, 1.385, p[neck, 1])[:, None]
            q[neck] = p[neck] * (1 - w) + q[neck] * w
        out[f"{name}_pos"] = q
    out["ponytail_pivot"] = grow(TIE)
    np.savez_compressed(CACHE / "doll_head.npz", **out)


if __name__ == "__main__":
    main()
