"""몸 표면을 그대로 오려 만든 돌 삼각팬티."""
from __future__ import annotations

import numpy as np
from scipy.sparse import csr_matrix, diags, identity, vstack
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

CX = 0.012
HEM = 0.007
WAISTBAND = 0.020
CLEAR = 0.0062


def region_field(p: np.ndarray) -> np.ndarray:
    """안쪽이 양수인 거리(m). 허리선과 양쪽 다리선이 만드는 역삼각형."""
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    back = np.clip((0.12 - z) / 0.12, 0.0, 1.0)
    back = back * back * (3 - 2 * back)
    waist = (0.952 - 0.10 * (x - CX)) - y
    half = 0.024 + 0.012 * back
    # 옆구리에서는 높이를 고정해 엉덩이 옆 패임을 따라 선이 꺾이지 않게 한다
    t = np.clip((np.abs(x - CX) - half) / 0.150, 0.0, 0.80)
    # 앞은 곧은 빗변, 뒤는 엉덩이를 조금 더 덮는 선
    leg_y = 0.778 + 0.136 * t ** (1.0 + 0.35 * back)
    leg = (y - leg_y) * 0.80
    # 허리 띠는 다리 끝단보다 넓게 잡는다
    return np.minimum(waist * HEM / WAISTBAND, leg)


def _split_at(w: csr_matrix, f: np.ndarray, tris: np.ndarray, level: float):
    """f=level 선을 따라 삼각형을 나눈다. 새 점은 원래 몸 정점의 가중 합으로 기록한다."""
    d = f - level
    edges = np.unique(np.sort(np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1), axis=0)
    a, b = edges[:, 0], edges[:, 1]
    cross = d[a] * d[b] < 0
    a, b = a[cross], b[cross]
    t = d[a] / (d[a] - d[b])
    # 선에 아주 가까운 점은 선 위로 옮겨 실 같은 삼각형을 막는다
    w = w.tolil()
    f = f.copy()
    snapped = np.zeros(len(f), dtype=bool)
    near = np.minimum(t, 1 - t)
    base = w.tocsr()
    for i in np.argsort(near):
        if near[i] > 0.18:
            break
        v = a[i] if t[i] < 0.5 else b[i]
        if snapped[v] or snapped[a[i]] or snapped[b[i]]:
            continue
        w[v] = base[a[i]] * (1 - t[i]) + base[b[i]] * t[i]
        f[v] = level
        snapped[v] = True
    w = w.tocsr()
    d = f - level
    cross = d[a] * d[b] < 0
    a, b = a[cross], b[cross]
    t = d[a] / (d[a] - d[b])
    new_w = diags(1 - t) @ w[a] + diags(t) @ w[b]
    mid = {(int(i), int(j)): len(f) + k for k, (i, j) in enumerate(zip(a, b))}
    out = []
    for tri in tris:
        tri = [int(v) for v in tri]
        poly = []
        for k in range(3):
            u, v = tri[k], tri[(k + 1) % 3]
            poly.append(u)
            m = mid.get((min(u, v), max(u, v)))
            if m is not None:
                poly.append(m)
        if len(poly) == 3:
            out.append(poly)
        elif len(poly) == 4:
            k = next(i for i, v in enumerate(poly) if v >= len(f))
            q = poly[k:] + poly[:k]
            out += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]
        else:
            k = next(i for i in range(5) if poly[i] >= len(f) and poly[(i + 2) % 5] >= len(f))
            q = poly[k:] + poly[:k]
            out += [[q[0], q[1], q[2]], [q[0], q[2], q[3]], [q[0], q[3], q[4]]]
    return vstack([w, new_w]).tocsr(), np.concatenate([f, np.full(len(a), level)]), np.array(out, dtype=np.int64)


def _compact(w, f, tris):
    used = np.unique(tris)
    remap = np.full(len(f), -1)
    remap[used] = np.arange(len(used))
    return w[used], f[used], remap[tris]


def _vertex_normals(p, tris):
    fn = np.cross(p[tris[:, 1]] - p[tris[:, 0]], p[tris[:, 2]] - p[tris[:, 0]])
    n = np.zeros_like(p)
    for k in range(3):
        np.add.at(n, tris[:, k], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def build(body: dict, down: dict, up: dict, groups: list[str], normals_fn) -> dict:
    p = body["orig_pos"]
    tris = body["orig_tris"].astype(np.int64)
    vm = body["vmapping"]
    n = len(p)
    f_all = region_field(p)

    # 골반만 고른다(팔과 나무 기둥 제외)
    cand = tris[(f_all[tris].max(axis=1) > -0.03) & (np.abs(p[tris, 0] - CX).max(axis=1) < 0.24)]
    g = csr_matrix((np.ones(len(cand) * 2), (np.r_[cand[:, 0], cand[:, 1]], np.r_[cand[:, 1], cand[:, 2]])), shape=(n, n))
    lab = connected_components(g, directed=False)[1]
    seed = np.argmin(np.linalg.norm(p - [CX, 0.90, 0.25], axis=1))
    cand = cand[lab[cand[:, 0]] == lab[seed]]
    is_pelvis = np.zeros(n, dtype=bool)
    is_pelvis[np.unique(cand)] = True

    w, f, t = _compact(identity(n, format="csr"), f_all, cand)
    for level in (0.0, HEM, HEM + 0.0022):
        w, f, t = _split_at(w, f, t, level)
    t = t[f[t].min(axis=1) >= -1e-9]
    t = t[f[t].max(axis=1) > 1e-9]
    w, f, t = _compact(w, f, t)
    m = len(f)
    base = w @ p

    edge = np.vstack([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    key = np.sort(edge, axis=1)
    _, inv, cnt = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    rim_edges = edge[cnt[inv.ravel()] == 1]
    rim = np.unique(rim_edges)
    on_rim = np.zeros(m, dtype=bool)
    on_rim[rim] = True

    # 안쪽은 이웃 평균, 가장자리는 가장자리를 따라서만 고르게 해 선 모양을 지킨다
    r_in, c_in = np.r_[edge[:, 0], edge[:, 1]], np.r_[edge[:, 1], edge[:, 0]]
    keep = ~on_rim[r_in]
    r = np.r_[r_in[keep], rim_edges[:, 0], rim_edges[:, 1]]
    c = np.r_[c_in[keep], rim_edges[:, 1], rim_edges[:, 0]]
    a = csr_matrix((np.ones(len(r)), (r, c)), shape=(m, m))
    a.data[:] = 1.0
    a = diags(1.0 / np.maximum(np.asarray(a.sum(axis=1)).ravel(), 1.0)) @ a
    step = 0.5 * identity(m) + 0.5 * a

    def smooth(v, k):
        for _ in range(k):
            v = step @ v
        return v

    # 몸에 얹은 막을 팽팽하게 당긴다: 고르게 편 뒤 몸 안으로 들어간 곳만 밀어내기를 되풀이하면
    # 도드라진 곳에는 붙고 파인 곳은 건너뛰어 몸의 골이 드러나지 않는다
    nb = _vertex_normals(base, t)
    ns = smooth(nb, 60)
    ns /= np.linalg.norm(ns, axis=1, keepdims=True)
    body_i = np.where(is_pelvis)[0]
    body_n = _vertex_normals(p, tris)[body_i]
    tree = cKDTree(p[body_i])

    def lift(v, clear):
        d, near = tree.query(v, k=4)
        h = np.einsum("ijk,ijk->ij", v[:, None] - p[body_i][near], body_n[near]).max(axis=1)
        return np.clip(clear - h, 0.0, 0.004)

    taut = base + ns * CLEAR
    for it in range(260):
        moved = step @ taut
        # 가장자리는 선 모양을 지키도록 바깥 방향으로만 움직인다
        along = np.sum((moved - taut) * ns, axis=1)[:, None] * ns
        taut = np.where(on_rim[:, None], taut + along, moved)
        taut = taut + ns * lift(taut, CLEAR)[:, None]
    # 밀어내며 생긴 잔물결을 편다(여유 두께 안에서)
    for _ in range(12):
        moved = step @ taut
        along = np.sum((moved - taut) * ns, axis=1)[:, None] * ns
        taut = np.where(on_rim[:, None], taut + along, moved)
    ns = smooth(_vertex_normals(taut, t), 6)
    ns /= np.linalg.norm(ns, axis=1, keepdims=True)
    # 끝단: 얇은 띠와 한 줄 홈
    hem = np.interp(f, [0.0, HEM - 1e-4, HEM, HEM + 0.0022, HEM + 0.006], [0.0008, 0.0010, -0.0007, 0.0, 0.0])
    outer = taut + ns * hem[:, None]

    def cloth_delta(d_split):
        d = np.zeros((n, 3))
        d[vm] = d_split
        db = w @ d
        dc = smooth(db, 3)
        # 부위마다 몸이 늘어난 만큼은 천도 반드시 늘어나, 어떤 값에서도 처음 간격을 지킨다
        short = np.maximum(np.sum((db - dc) * ns, axis=1), 0.0)
        return dc + ns * np.maximum(smooth(short, 4), short)[:, None]

    # 끝단 두께: 가장자리를 몸속까지 접어 넣는다
    k = len(rim)
    loc = np.full(m, -1)
    loc[rim] = np.arange(k)
    ea, eb = loc[rim_edges[:, 0]], loc[rim_edges[:, 1]]
    hem_top, tuck = m, m + k
    side = np.vstack([
        np.column_stack([eb + hem_top, ea + hem_top, ea + tuck]),
        np.column_stack([eb + hem_top, ea + tuck, eb + tuck]),
    ])
    pos = np.vstack([outer, outer[rim], base[rim] - nb[rim] * 0.004])
    all_t = np.vstack([t, side]).astype(np.int32)
    expand = lambda v: np.vstack([v, v[rim], v[rim]])
    d0 = {q: expand(cloth_delta(down[q])) for q in groups}
    d1 = {q: expand(cloth_delta(up[q])) for q in groups}
    for q in groups:
        for src, dst in ((down, d0), (up, d1)):
            d = np.zeros((n, 3))
            d[vm] = src[q]
            dst[q][m + k:] = (w @ d)[rim]

    # 천에 덮여 보이지 않는 몸은 지워 어떤 값에서도 뚫고 나오지 않게 한다
    hidden_v = is_pelvis & (f_all > 0.0055)
    hidden = hidden_v[vm][body["tris"]].all(axis=1)
    body["tris"] = body["tris"][~hidden]

    band = np.where(is_pelvis[vm] & (f_all[vm] > 0.002) & (f_all[vm] < 0.0055))[0]
    uv = np.column_stack([(pos[:, 0] + 0.25) * 2.0, (pos[:, 1] - 0.7) * 2.0 + pos[:, 2]])
    nrm, tan = normals_fn(pos, uv, all_t, [])
    is_tuck = np.zeros(len(pos), dtype=np.uint8)
    is_tuck[m:] = 1
    gap = np.sum((outer - base) * nb, axis=1)
    print(f"  천: 정점 {len(pos)}, 면 {len(all_t)}, 몸과 간격 {gap.min()*1e3:.2f}~{gap.max()*1e3:.1f}mm, 지운 몸 면 {hidden.sum()}")
    return {"pos": pos, "norm": nrm, "tan": tan, "uv": uv, "tris": all_t, "deltas_down": d0, "deltas_up": d1,
            "is_tuck": is_tuck, "pelvis_check_idx": band.astype(np.int32)}
