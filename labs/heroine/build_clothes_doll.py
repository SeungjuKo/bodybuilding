"""윗옷, 레깅스, 운동화를 점토로 빚은 것처럼 두께 있는 한 덩어리로 만든다.

몸에서 잰 거리를 부드럽게 뭉갠 뒤 표면을 뽑아, 겨드랑이와 가슴 아래처럼 파인 곳을
옷감이 건너뛰게 하고 끝단이 둥글게 말리게 한다.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pyfqmr
from scipy.ndimage import gaussian_filter
from scipy.sparse import csr_matrix, diags
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
GROUPS = 7
LACES = (0.090, 0.108, 0.126)


def ss(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def grid(lo, hi, step):
    ax = [np.arange(l, h + step, step) for l, h in zip(lo, hi)]
    return ax, np.stack(np.meshgrid(*ax, indexing="ij"), -1)


def surface(field, origin, step):
    """부호가 바뀌는 칸마다 점 하나를 두는 방식으로 표면을 뽑는다."""
    s = field < 0
    nx, ny, nz = field.shape
    acc = np.zeros((nx - 1, ny - 1, nz - 1, 3))
    cnt = np.zeros((nx - 1, ny - 1, nz - 1))
    corners = [(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)]
    at = lambda c: field[c[0]:nx - 1 + c[0], c[1]:ny - 1 + c[1], c[2]:nz - 1 + c[2]]
    for a in corners:
        for ax in range(3):
            if a[ax]:
                continue
            b = list(a); b[ax] = 1
            fa, fb = at(a), at(tuple(b))
            cross = (fa < 0) != (fb < 0)
            t = np.where(cross, fa / np.where(cross, fa - fb, 1), 0)
            for d in range(3):
                acc[..., d] += np.where(cross, a[d] + (t if d == ax else 0), 0)
            cnt += cross
    cell = cnt > 0
    idx = np.full(cell.shape, -1)
    idx[cell] = np.arange(cell.sum())
    loc = np.stack(np.nonzero(cell), -1) + acc[cell] / cnt[cell][:, None]
    pos = np.array(origin) + loc * step
    tris = []
    for ax in range(3):
        o = [d for d in range(3) if d != ax]
        sl0, sl1 = [slice(None)] * 3, [slice(None)] * 3
        sl0[ax], sl1[ax] = slice(0, -1), slice(1, None)
        e = s[tuple(sl0)] != s[tuple(sl1)]
        e = np.argwhere(e)
        ok = (e[:, o[0]] > 0) & (e[:, o[1]] > 0) & (e[:, o[0]] < field.shape[o[0]] - 1) & (e[:, o[1]] < field.shape[o[1]] - 1)
        e = e[ok]
        q = []
        for da, db in ((0, 0), (1, 0), (1, 1), (0, 1)):
            c = e.copy(); c[:, o[0]] -= da; c[:, o[1]] -= db
            q.append(idx[c[:, 0], c[:, 1], c[:, 2]])
        q = np.stack(q, 1)
        flip = s[e[:, 0], e[:, 1], e[:, 2]] ^ (ax == 1)
        q = np.where(flip[:, None], q[:, ::-1], q)
        tris += [q[:, [0, 1, 2]], q[:, [0, 2, 3]]]
    t = np.vstack(tris)
    t = t[(t >= 0).all(1)].astype(np.int32)
    n = np.cross(pos[t[:, 1]] - pos[t[:, 0]], pos[t[:, 2]] - pos[t[:, 0]])
    # 부피가 양수가 되게 방향을 맞춘다
    if np.sum(pos[t[:, 0]] * n) < 0:
        t = t[:, ::-1]
    return pos, t


def thin(pos, tris, target):
    m = pyfqmr.Simplify()
    m.setMesh(pos, tris.astype(np.int32))
    m.simplify_mesh(target_count=target, aggressiveness=4, preserve_border=True, verbose=False)
    v, f, _ = m.getMesh()
    return v, f.astype(np.int32)


def relax(pos, tris, passes):
    n = len(pos)
    e = np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])
    a = csr_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), shape=(n, n))
    a.data[:] = 1
    a = diags(1 / np.maximum(np.asarray(a.sum(1)).ravel(), 1)) @ a
    for _ in range(passes):
        pos = pos + 0.5 * (a @ pos - pos)
        pos = pos - 0.52 * (a @ pos - pos)
    return pos, a


class Body:
    def __init__(self, b):
        self.b = b
        self.v = b["v_posed"].astype(float)
        f = b["body_faces"]
        n = np.zeros_like(self.v)
        fn = np.cross(self.v[f[:, 1]] - self.v[f[:, 0]], self.v[f[:, 2]] - self.v[f[:, 0]])
        for k in range(3):
            np.add.at(n, f[:, k], fn)
        self.n = unit(n)
        self.f = f

    def find_arms(self):
        """소매 자리에서 끊어, 이어진 것끼리 묶어 팔과 손만 골라낸다."""
        m = np.c_[np.abs(self.v[:, 0]), self.v[:, 1:]]
        ax = unit(self.E - self.S)
        t = (m - self.S) @ ax
        off = np.linalg.norm(m - self.S - t[:, None] * ax, axis=1)
        cut = (t > 0.11) & (t < 0.145) & (off < 0.07)
        f = self.f[~cut[self.f].any(1)]
        n = len(self.v)
        g = csr_matrix((np.ones(len(f) * 2), (np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]])), shape=(n, n))
        lab = connected_components(g, directed=False)[1]
        tips = [np.argmax(np.where(self.v[:, 1] < 1.0, s * self.v[:, 0], -1)) for s in (1, -1)]
        self.arm = np.isin(lab, lab[tips]) | (cut & (t > 0.125))

    def distance(self, q, mask, far=0.05):
        i = np.where(mask)[0]
        d, j = cKDTree(self.v[i]).query(q, k=5, distance_upper_bound=far)
        out = np.full(len(q), far)
        ok = np.isfinite(d[:, 4])
        near = i[j[ok]]
        w = 1 / (d[ok] + 1e-3) ** 2
        w /= w.sum(1, keepdims=True)
        out[ok] = np.sum(np.einsum("ijk,ijk->ij", q[ok][:, None] - self.v[near], self.n[near]) * w, 1)
        # 먼 곳은 안쪽인지 알 수 없으니 가장 가까운 점의 방향으로 정한다
        rest = np.where(~ok)[0]
        if len(rest):
            dd, jj = cKDTree(self.v[i]).query(q[rest])
            sign = np.sign(np.einsum("ij,ij->i", q[rest] - self.v[i[jj]], self.n[i[jj]]))
            out[rest] = np.clip(sign * dd, -far, far)
        return out


def ell(p, c, r):
    q = (p - np.array(c)) / np.array(r)
    k = np.linalg.norm(q, axis=-1)
    return (k - 1) * np.min(r)


def build_top(body, info):
    v = body.v
    S, E = info["S"], info["E"]
    ax = unit(E - S)
    step = 0.0056
    (gx, gy, gz), g = grid((-0.235, 0.855, -0.105), (0.235, 1.350, 0.150), step)
    q = g.reshape(-1, 3)
    m = q.copy(); m[:, 0] = np.abs(m[:, 0])
    t = (m - S) @ ax
    vm = v.copy(); vm[:, 0] = np.abs(vm[:, 0])
    vt = (vm - S) @ ax
    use = (v[:, 1] > 0.80) & (v[:, 1] < 1.36) & ~((vm[:, 0] > 0.138) & (v[:, 1] < 1.10) & (vt > 0.16)) & ~((vm[:, 0] > 0.15) & (vt > 0.165))
    d = body.distance(q, use)
    sleeve = ss(0.02, 0.10, t) * (m[:, 0] > 0.12)
    d = d - 0.0085 - 0.0075 * sleeve
    # 허리에 달라붙지 않고 가슴에서 밑단까지 편하게 떨어진다
    y = q[:, 1]
    rx = np.interp(y, [0.86, 0.90, 0.98, 1.06, 1.14, 1.20], [0.150, 0.147, 0.124, 0.110, 0.116, 0.10])
    rz = np.interp(y, [0.86, 0.90, 0.98, 1.06, 1.14, 1.20], [0.101, 0.099, 0.089, 0.082, 0.080, 0.06])
    cz = np.interp(y, [0.86, 0.98, 1.10, 1.20], [0.013, 0.027, 0.036, 0.02])
    k = np.hypot(q[:, 0] / rx, (q[:, 2] - cz) / rz)
    col = (k - 1) * np.minimum(rx, rz)
    col = np.maximum(col, y - 1.16)
    d = smin(d, col, 0.030)
    f = gaussian_filter(d.reshape(g.shape[:3]), 2.1).ravel()
    hem = 0.893 + 0.010 * np.cos(np.arctan2(q[:, 0], q[:, 2] - 0.015) * 2) * 0.6
    f = smax(f, hem - y, 0.008)
    off = np.linalg.norm(m - S - t[:, None] * ax, axis=1)   # 팔 축에서 떨어진 거리. 엉덩이는 자르지 않는다
    f = np.where((m[:, 0] > 0.115) & (off < 0.066), smax(f, t - 0.112, 0.008), f)
    neck = ell(q, (0, 1.335, 0.036), (0.064, 0.060, 0.062))
    f = smax(f, -neck, 0.007)
    f = smax(f, y - 1.322, 0.006)   # 턱 밑에 남는 조각을 없앤다
    f = gaussian_filter(f.reshape(g.shape[:3]), 0.75)
    pos, tris = surface(f, (gx[0], gy[0], gz[0]), step)
    pos, tris = thin(pos, tris, 17000)
    pos, a = relax(pos, tris, 4)
    # 색: 벽돌색 바탕에 목, 소매, 밑단의 박음선
    m = pos.copy(); m[:, 0] = np.abs(m[:, 0])
    t = (m - S) @ ax
    base = np.array([0.545, 0.178, 0.094])
    col = np.tile(base, (len(pos), 1))
    hem = 0.893 + 0.006 * np.cos(np.arctan2(pos[:, 0], pos[:, 2] - 0.015) * 2)
    nk = ell(pos, (0, 1.335, 0.036), (0.064, 0.060, 0.062))
    rib = np.exp(-((nk - 0.009) / 0.0028) ** 2)
    line = np.maximum.reduce([np.exp(-((pos[:, 1] - hem - 0.016) / 0.0030) ** 2), rib,
                              np.where((m[:, 0] > 0.13) & (pos[:, 1] > 1.035), np.exp(-((t - 0.098) / 0.0030) ** 2), 0)])
    col = col * (1 - 0.20 * line[:, None])
    return pos, tris, col, (f, (gx, gy, gz)), a


def build_leggings(body):
    v = body.v
    step = 0.0060
    (gx, gy, gz), g = grid((-0.185, 0.535, -0.100), (0.185, 0.955, 0.135), step)
    q = g.reshape(-1, 3)
    use = (v[:, 1] > 0.49) & (v[:, 1] < 0.99) & ~body.arm
    d = body.distance(q, use) - 0.0048
    f = gaussian_filter(d.reshape(g.shape[:3]), 1.0).ravel()
    f = smax(f, 0.577 - q[:, 1], 0.006)
    f = smax(f, q[:, 1] - 0.925, 0.006)
    f = gaussian_filter(f.reshape(g.shape[:3]), 0.6)
    pos, tris = surface(f, (gx[0], gy[0], gz[0]), step)
    pos, tris = thin(pos, tris, 10000)
    pos, a = relax(pos, tris, 3)
    col = np.tile([0.100, 0.052, 0.036], (len(pos), 1))
    line = np.exp(-((pos[:, 1] - 0.592) / 0.0032) ** 2)
    side = np.exp(-((pos[:, 2] - 0.022) / 0.0045) ** 2) * ss(0.075, 0.095, np.abs(pos[:, 0]))
    col = col * (1 - 0.35 * line[:, None])
    return pos, tris, col, (f, (gx, gy, gz)), a


def build_shoes(body):
    v = body.v
    foot = v[(v[:, 1] < 0.055) & (v[:, 0] > 0)]
    heel = foot[foot[:, 2] < foot[:, 2].min() + 0.018].mean(0)
    toe = foot[foot[:, 2] > foot[:, 2].max() - 0.030].mean(0)
    h = np.array([heel[0], 0, heel[2]])
    fwd = unit(np.array([toe[0] - heel[0], 0, toe[2] - heel[2]]))
    side = np.array([fwd[2], 0, -fwd[0]])
    ankle = v[(np.abs(v[:, 1] - 0.095) < 0.012) & (v[:, 0] > 0)].mean(0)
    step = 0.0040
    (gx, gy, gz), g = grid((0.018, -0.008, -0.062), (0.185, 0.128, 0.225), step)
    q = g.reshape(-1, 3)
    L = np.stack([(q - h) @ fwd, q[:, 1], (q - h) @ side], -1)   # 길이, 높이, 폭
    al, aw = (ankle - h) @ fwd, (ankle - h) @ side
    up = ell(L, (0.026, 0.046, 0.0), (0.053, 0.048, 0.044))
    up = smin(up, ell(L, (0.092, 0.040, 0.001), (0.070, 0.040, 0.043)), 0.020)
    up = smin(up, ell(L, (0.150, 0.030, 0.003), (0.056, 0.031, 0.047)), 0.020)
    collar = np.hypot(L[:, 0] - al - (0.095 - L[:, 1]) * 0.05, L[:, 2] - aw) - 0.0395
    collar = np.maximum(collar, np.abs(L[:, 1] - 0.070) - 0.033)
    up = smin(up, collar, 0.016)
    # 발등을 가로지르는 끈 셋을 도톰하게 돋운다
    band = np.zeros(len(q))
    for a in LACES:
        band = np.maximum(band, np.exp(-((L[:, 0] - a + 6.0 * (L[:, 2] - 0.001) ** 2) / 0.0046) ** 2))
    band *= (1 - ss(0.018, 0.024, np.abs(L[:, 2] - 0.001))) * ss(0.038, 0.046, L[:, 1])
    up = up - 0.0034 * band
    up = smax(up, -L[:, 1] + 0.010, 0.004)
    # 밑창
    t = np.clip(L[:, 0], 0.018, 0.158)
    wide = np.interp(t, [0.018, 0.07, 0.13, 0.158], [0.039, 0.036, 0.046, 0.043])
    foot2 = np.hypot(L[:, 0] - t, L[:, 2] - 0.002) - wide
    sole = smax(foot2, np.abs(L[:, 1] - 0.0105) - 0.0115, 0.006)
    f = np.minimum(up, sole)
    f = gaussian_filter(f.reshape(g.shape[:3]), 0.55)
    pos, tris = surface(f, (gx[0], gy[0], gz[0]), step)
    pos, tris = thin(pos, tris, 6400)
    pos, a = relax(pos, tris, 2)
    P = np.stack([(pos - h) @ fwd, pos[:, 1], (pos - h) @ side], -1)
    ivory, white, brick = np.array([0.80, 0.735, 0.63]), np.array([0.90, 0.875, 0.82]), np.array([0.545, 0.178, 0.094])
    col = np.tile(ivory, (len(pos), 1))
    s = 1 - ss(0.0205, 0.0235, P[:, 1])
    col = col * (1 - s[:, None]) + white * s[:, None]
    groove = np.exp(-((P[:, 1] - 0.0235) / 0.0022) ** 2)
    col = col * (1 - 0.34 * groove[:, None])
    is_lace = np.zeros(len(pos))
    for a in LACES:
        is_lace = np.maximum(is_lace, 1 - ss(0.0040, 0.0066, np.abs(P[:, 0] - a + 6.0 * (P[:, 2] - 0.001) ** 2)))
    is_lace *= (1 - ss(0.018, 0.023, np.abs(P[:, 2] - 0.001))) * ss(0.040, 0.046, P[:, 1])
    tab = ss(0.004, -0.004, P[:, 0]) * ss(0.045, 0.052, P[:, 1]) * (np.abs(P[:, 2]) < 0.014)
    rim = ss(0.0985, 0.1010, P[:, 1])
    k = np.clip(np.maximum(is_lace, tab), 0, 1)[:, None]
    col = col * (1 - k) + brick * k
    col = col * (1 - 0.45 * rim[:, None])
    mirror = pos * [-1, 1, 1]
    both = np.vstack([pos, mirror])
    t2 = np.vstack([tris, tris[:, ::-1] + len(pos)]).astype(np.int32)
    return both, t2, np.vstack([col, col]), (f, (gx, gy, gz)), None


def carry(body, pos, adj, passes, forearm=False):
    """가까운 살의 움직임을 이어받아 고르게 편다."""
    b = body.b
    vm = np.abs(body.v[:, 0])
    vt = (np.c_[vm, body.v[:, 1:]] - body.S) @ unit(body.E - body.S)
    ok = np.where(~((vm > 0.150) & (vt > 0.17)) & (body.v[:, 1] < 1.36))[0]
    d, i = cKDTree(body.v[ok]).query(pos, k=8)
    w = 1 / (d + 2e-3) ** 2
    w /= w.sum(1, keepdims=True)
    i = ok[i]
    take = lambda a: np.einsum("ij,ij...->i...", w, a[i])

    def smooth(x):
        if adj is not None:
            for _ in range(passes):
                x = 0.5 * x + 0.5 * (adj @ x)
        return x

    return {
        "morphs_down": np.stack([smooth(take(b["morphs_down"][g])) for g in range(GROUPS)]),
        "morphs_up": np.stack([smooth(take(b["morphs_up"][g])) for g in range(GROUPS)]),
        "posture_slouch_delta": smooth(take(b["posture_slouch_delta"])),
        "posture_tall_delta": smooth(take(b["posture_tall_delta"])),
        "rest_delta": smooth(take(b["rest_delta"])),
        "wave_arm_weights": smooth(take(b["wave_arm_weights"].astype(float))),
    }


def sleeve_weights(body, pos, tris):
    """왼 소매는 위팔과 한 덩어리로 돌고, 어깨와 겨드랑이에서만 몸통으로 고르게 이어진다."""
    ax = unit(body.E - body.S)
    r = pos - body.S
    t = r @ ax
    off = np.linalg.norm(r - t[:, None] * ax, axis=1)
    sleeve = (pos[:, 0] > 0.125) & (t > 0.062) & (off < 0.075)
    trunk = (pos[:, 0] < 0.085) | ((pos[:, 1] < 1.085) & ~sleeve)
    n = len(pos)
    e = np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])
    e = np.vstack([e, e[:, ::-1]])
    a = csr_matrix((1 / np.maximum(np.linalg.norm(pos[e[:, 0]] - pos[e[:, 1]], axis=1), 1e-4), (e[:, 0], e[:, 1])), shape=(n, n))
    a = diags(1 / np.asarray(a.sum(1)).ravel()) @ a
    w = np.where(sleeve, 1.0, np.where(trunk, 0.0, ss(0.085, 0.150, pos[:, 0])))
    free = ~(sleeve | trunk)
    for _ in range(1500):
        w[free] = (a @ w)[free]
    for _ in range(8):   # 경계에서 꺾이지 않게 한 번 더 편다
        w = 0.5 * w + 0.5 * (a @ w)
    return w


def arm_skin_weights(body):
    """소매 속 위팔 살도 소매와 같은 만큼 돌려 팔이 소매 한가운데로 나오게 한다."""
    ax = unit(body.E - body.S)
    r = body.v - body.S
    t = r @ ax
    off = np.linalg.norm(r - t[:, None] * ax, axis=1)
    arm = (body.v[:, 0] > 0.12) * ss(0.030, 0.065, t) * (1 - ss(0.046, 0.054, off))
    return np.maximum(body.b["wave_arm_weights"], arm)


def sample(fieldinfo, p):
    f, (gx, gy, gz) = fieldinfo
    idx = [np.round((p[:, k] - ax[0]) / (ax[1] - ax[0])).astype(int) for k, ax in enumerate((gx, gy, gz))]
    ok = np.all([(i >= 0) & (i < n) for i, n in zip(idx, f.shape)], axis=0)
    out = np.full(len(p), 1.0)
    out[ok] = f[idx[0][ok], idx[1][ok], idx[2][ok]]
    return out


def main():
    b = np.load(CACHE / "body_assets.npz")
    body = Body(b)
    body.S = np.abs(b["wave_shoulder_pivot"]) * [1, 1, 0] + b["wave_shoulder_pivot"] * [0, 0, 1]
    body.E = np.abs(b["wave_elbow_pivot"]) * [1, 1, 0] + b["wave_elbow_pivot"] * [0, 0, 1]
    body.find_arms()
    info = {"S": body.S, "E": body.E}
    out = {}
    hidden = np.zeros(len(body.v), bool)
    for name, part, passes in (("top_cloth", build_top(body, info), 10), ("leggings_cloth", build_leggings(body), 5), ("shoes", build_shoes(body), 0)):
        pos, tris, col, field, adj = part
        out[f"{name}_pos"], out[f"{name}_tris"], out[f"{name}_colors"] = pos, tris, col
        for k, a in carry(body, pos, adj, passes).items():
            if k == "wave_arm_weights" and name != "top_cloth":
                continue
            out[f"{name}_{k}"] = sleeve_weights(body, pos, tris) if k == "wave_arm_weights" else a
        p = body.v * ([-1, 1, 1] if False else [1, 1, 1])
        if name == "shoes":
            p = np.c_[np.abs(p[:, 0]), p[:, 1:]]
        hidden |= sample(field, p) < -0.0035
        print(f"  {name}: 정점 {len(pos)}, 면 {len(tris)}")
    hidden |= body.v[:, 1] < 0.086   # 발은 운동화 속에 있다
    out["hidden"] = hidden
    out["skin_wave_arm_weights"] = arm_skin_weights(body)
    np.savez_compressed(CACHE / "doll_clothes.npz", **out)


if __name__ == "__main__":
    main()
