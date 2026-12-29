"""손목 아래를 도톰한 점토 손으로 새로 빚어 몸에 꿰매고, 아령을 감싸 쥐는 움직임을 만든다.

손은 자기 좌표 (안쪽 u, 아래 d, 엄지 쪽 z)에서 빚는다. 원점은 가운뎃손가락 뿌리 근처다.
손가락은 마디마다 관절을 중심으로 굽히고, 막대를 두른 원 위에 관절이 놓이게 각도를 구한다.
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.sparse.csgraph import connected_components
from scipy.sparse import csr_matrix
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

from build_clothes_doll import CACHE, GROUPS, Body, grid, relax, smin, ss, surface, thin, unit

STEP = 0.0019
TRIS = 3300                       # 한 손의 면 수
CUT = -0.103                      # 손목 띠 속에서 몸과 잇는 높이(d)
BAR = np.array([0.0215, 0.0165])  # 쥐었을 때 막대 중심(u, d)
BAR_R = 0.0128
DUMBBELL_TURN = (0.06, 0.38, 0.06)   # 앱이 아령을 돌리는 각도(mountHeroine.ts)와 같아야 한다
ORIGIN = {1: np.array([0.2340, 0.8090, 0.0420]), -1: np.array([-0.2480, 0.8210, 0.0420])}

# 뿌리 (d, z), 마디 길이 셋, 뿌리와 끝의 굵기, 편 손에서 벌어진 각도
FINGERS = [
    ((0.000, 0.0262), (0.031, 0.021, 0.0150), 0.0094, 0.0082, 4.0),
    ((0.003, 0.0088), (0.033, 0.023, 0.0160), 0.0096, 0.0084, 1.0),
    ((0.001, -0.0086), (0.031, 0.021, 0.0150), 0.0093, 0.0081, -2.5),
    ((-0.005, -0.0252), (0.027, 0.016, 0.0125), 0.0086, 0.0075, -6.5),
]
RELAXED = np.radians([9.0, 22.0, 34.0])
WRIST = np.array([0.014, -0.090, -0.0165])
THUMB_OPEN = np.array([[0.006, -0.070, 0.0150], [0.0100, -0.0340, 0.0400], [0.0150, -0.0090, 0.0510], [0.0190, 0.0090, 0.0550]])
THUMB_GRIP = np.array([[0.006, -0.070, 0.0150], [0.0190, -0.0310, 0.0330], [0.0350, -0.0050, 0.0300], [0.0445, 0.0120, 0.0220]])
THUMB_R = (0.0140, 0.0112, 0.0098, 0.0088)


def cone(p, a, b, ra, rb):
    """굵기가 고르게 변하는 막대까지의 거리"""
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * ab, axis=-1) - (ra + (rb - ra) * t)


def finger_open(f):
    (d, z), lens, _, _, fan = f
    pts = [np.array([0.0, d, z])]
    fan = np.radians(fan)
    for a, n in zip(RELAXED, lens):
        pts.append(pts[-1] + n * np.array([np.sin(a), np.cos(a) * np.cos(fan), np.cos(a) * np.sin(fan)]))
    return np.array(pts)


def finger_grip(f):
    """막대 중심에서 (막대 + 손가락) 굵기만큼 떨어져 돌아가는 관절 자리를 차례로 찾는다."""
    (d, z), lens, r0, r1, _ = f
    pts = [np.array([0.0, d]) - BAR]
    for k, n in enumerate(lens):
        clear = BAR_R + r0 + (r1 - r0) * (k + 0.5) / 3 + 0.0002
        rho = np.hypot(clear, n / 2)
        p = pts[-1]
        dist = np.linalg.norm(p)
        lo, hi = abs(dist - n), dist + n
        rho = np.clip(rho, lo + 1e-6, hi - 1e-6)
        cosang = (dist ** 2 + rho ** 2 - n ** 2) / (2 * dist * rho)
        ang = np.arctan2(p[1], p[0]) - np.arccos(np.clip(cosang, -1, 1))   # 바깥쪽에서 아래로, 다시 안쪽으로
        pts.append(rho * np.array([np.cos(ang), np.sin(ang)]))
    pts = np.array(pts) + BAR
    return np.column_stack([pts, np.full(4, z * 0.985)])


def chains():
    out = []
    for f in FINGERS:
        out.append((finger_open(f), finger_grip(f), 0.0085))
    out.append((THUMB_OPEN, THUMB_GRIP, 0.0095))
    return out


def hand_field(p):
    palm = None
    for (d, z), _, r0, _, _ in FINGERS:
        root = np.array([0.0, d, z])
        base = WRIST + np.array([0.0, 0.0, z * 0.50])
        m = cone(p, base, root + [0.0, 0.001, 0], 0.0165, r0 + 0.0022)
        palm = m if palm is None else smin(palm, m, 0.010)
    fingers = None
    for f in FINGERS:
        q = finger_open(f)
        r = np.linspace(f[2], f[3], 4)
        c = np.minimum.reduce([cone(p, q[k], q[k + 1], r[k], r[k + 1]) for k in range(3)])
        fingers = c if fingers is None else smin(fingers, c, 0.0022)
    out = smin(palm, fingers, 0.0045)
    th = THUMB_OPEN
    t = cone(p, th[0], th[1], THUMB_R[0], THUMB_R[1])
    t = smin(t, cone(p, th[1], th[2], THUMB_R[1], THUMB_R[2]), 0.004)
    t = smin(t, cone(p, th[2], th[3], THUMB_R[2], THUMB_R[3]), 0.004)
    return smin(out, t, 0.0085)


def bend(p, open_, grip, soft):
    """먼 관절부터 돌려 나가 마디 전체가 뼈대를 따르게 한다."""
    turn = [Rotation.identity()]
    for k in range(3):
        a, b = unit(open_[k + 1] - open_[k]), unit(grip[k + 1] - grip[k])
        axis = np.cross(a, b)
        s = np.linalg.norm(axis)
        ang = np.arctan2(s, a @ b)
        turn.append(Rotation.from_rotvec(axis / max(s, 1e-9) * ang))
    q = p.copy()
    for k in (2, 1, 0):
        d1 = unit(open_[k + 1] - open_[k])
        d0 = unit(open_[k] - open_[k - 1]) if k else d1
        w = ss(-soft, soft, (p - open_[k]) @ unit(d0 + d1))
        local = (turn[k].inv() * turn[k + 1]).as_rotvec()
        q = open_[k] + Rotation.from_rotvec(w[:, None] * local).apply(q - open_[k])
    return q


def close_hand(p, adj):
    moved, dist = [], []
    for i, (o, g, soft) in enumerate(chains()):
        moved.append(bend(p, o, g, soft))
        r = THUMB_R if i == 4 else np.linspace(FINGERS[i][2], FINGERS[i][3], 4)
        d = np.minimum.reduce([cone(p, o[k], o[k + 1], r[k], r[k + 1]) for k in range(3)])
        if i < 4:
            (rd, z) = FINGERS[i][0]
            d = np.minimum(d, cone(p, WRIST + [0, 0, z * 0.5], o[0], 0.0165, r[0]))
        dist.append(d)
    dist = np.array(dist)
    finger = np.exp(-(dist[:4] - dist[:4].min(0)) / 0.0011)
    finger /= finger.sum(0)
    q = np.einsum("ij,ijk->jk", finger, np.array(moved[:4]))
    w = ss(-0.0050, 0.0050, dist[:4].min(0) - dist[4])
    tip = ss(-0.030, -0.012, p[:, 1])                 # 엄지 끝마디는 온전히 엄지를 따른다
    own = (dist[4] < dist[:4].min(0)).astype(float)
    w = w * (1 - tip) + own * tip
    for _ in range(5):
        w = 0.5 * w + 0.5 * (adj @ w)
    delta = q * (1 - w[:, None]) + moved[4] * w[:, None] - p
    delta = 0.7 * delta + 0.3 * (adj @ delta)
    q = p + delta
    for _ in range(3):   # 굽힌 자리의 주름을 편다
        q = q + 0.5 * (adj @ q - q)
        q = q - 0.52 * (adj @ q - q)
    # 막대 속으로 들어간 살을 밖으로 밀어낸다
    r = q[:, :2] - BAR
    n = np.linalg.norm(r, axis=1)
    inside = n < BAR_R - 0.0004
    q[inside, :2] = BAR + r[inside] / n[inside, None] * (BAR_R - 0.0004)
    return q


def settle(pos, field, origin):
    """점을 거리장의 0인 면으로 옮긴다."""
    grads = np.gradient(field, STEP)
    for _ in range(3):
        at = ((pos - origin) / STEP).T
        look = lambda a: map_coordinates(a, at, order=1, mode="nearest")
        g = np.stack([look(a) for a in grads], -1)
        move = -look(field)[:, None] * g / np.maximum((g * g).sum(1, keepdims=True), 0.1)
        pos = pos + np.clip(move, -0.001, 0.001)
    return pos


def border(tris, local=None):
    """한 면에만 쓰인 모서리를 이어 가장 긴 고리를 돌려준다. 좌표를 주면 가장 아래쪽 고리를 고른다."""
    e = np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])
    seen = {tuple(x) for x in e.tolist()}
    nxt = {a: b for a, b in seen if (b, a) not in seen}
    best = []
    while nxt:
        a = next(iter(nxt))
        loop = [a]
        while loop[-1] in nxt:
            b = nxt.pop(loop[-1])
            if b == a:
                break
            loop.append(b)
        better = len(loop) > len(best) if local is None else len(loop) > 8 and (not best or local[loop, 1].mean() > local[best, 1].mean())
        if better:
            best = loop
    return best


def zipper(pos, a, b, axis):
    """두 고리를 각자의 중심에서 잰 각도에 맞춰 맞물려 띠로 꿰맨다."""
    e1 = unit(np.cross(axis, [0, 0, 1.0])); e2 = np.cross(axis, e1)

    def order(loop):
        r = pos[loop] - pos[loop].mean(0)
        ang = np.unwrap(np.arctan2(r @ e2, r @ e1))
        if ang[-1] < ang[0]:
            loop, ang = loop[::-1], ang[::-1]
        ang = ang % (2 * np.pi)
        k = int(np.argmin(ang))
        loop, ang = loop[k:] + loop[:k], np.maximum.accumulate(np.unwrap(np.r_[ang[k:], ang[:k]]))
        return loop + loop[:1], np.r_[ang, ang[0] + 2 * np.pi]

    (a, ta), (b, tb) = order(a), order(b)
    i = j = 0
    out = []
    while i < len(a) - 1 or j < len(b) - 1:
        if j == len(b) - 1 or (i < len(a) - 1 and ta[i + 1] <= tb[j + 1]):
            out.append((a[i], a[i + 1], b[j])); i += 1
        else:
            out.append((a[i], b[j + 1], b[j])); j += 1
    return np.array(out, np.int32)


def main():
    b = np.load(CACHE / "body_assets.npz")
    body = Body(b)
    v, faces = body.v, b["body_faces"].astype(np.int32)
    n = len(v)
    keep = np.ones(len(faces), bool)
    add_pos, add_tris, add_grip = [], [], []
    base = n
    for side in (1, -1):
        to_world = np.array([[-side, 0, 0], [0, -1.0, 0], [0, 0, 1.0]])
        local = lambda x: (x - ORIGIN[side]) @ to_world
        world = lambda x: x @ to_world.T + ORIGIN[side]
        arm = (v[:, 0] * side > 0.17) & (v[:, 1] < 1.0)
        lv = local(v)
        old_hand = arm & (lv[:, 1] > CUT - 0.004)
        keep &= ~old_hand[faces].any(1)

        axes, g = grid((-0.034, CUT - 0.012, -0.050), (0.066, 0.084, 0.076), STEP)
        q = g.reshape(-1, 3)
        near = arm & (lv[:, 1] < CUT + 0.045)
        d_arm = body.distance(world(q), near)
        w = ss(CUT + 0.004, CUT + 0.040, q[:, 1])
        f = d_arm * (1 - w) + hand_field(q) * w
        f = gaussian_filter(f.reshape(g.shape[:3]), 0.9)
        pos, tris = surface(f, [a[0] for a in axes], STEP)
        tris = tris[(pos[tris][:, :, 1] > CUT).all(1)]
        used = np.unique(tris)
        lab = connected_components(csr_matrix((np.ones(len(tris) * 2), (np.r_[tris[:, 0], tris[:, 1]], np.r_[tris[:, 1], tris[:, 2]])), shape=(len(pos),) * 2), directed=False)[1]
        tris = tris[lab[tris[:, 0]] == np.bincount(lab[used]).argmax()]
        used = np.unique(tris)
        remap = np.full(len(pos), -1); remap[used] = np.arange(len(used))
        pos, tris = thin(pos[used], remap[tris].astype(np.int32), TRIS)
        rim = border(tris)
        edge = pos[rim].copy()
        # 점을 고르게 편 뒤 원래 표면에 다시 붙여 손바닥이 얼룩지지 않게 한다
        pos, adj = relax(pos, tris, 2)
        for _ in range(14):
            pos = pos + 0.5 * (adj @ pos - pos)
            pos[rim] = edge
            pos = settle(pos, f, [a[0] for a in axes])
        pos[rim] = edge
        # 면의 앞뒤: 손 좌표는 한쪽만 거울 좌표라 실제 방향으로 맞춘다
        wp = world(pos)
        c = wp - wp.mean(0)
        if np.einsum("ij,ij->", c[tris[:, 0]], np.cross(c[tris[:, 1]] - c[tris[:, 0]], c[tris[:, 2]] - c[tris[:, 0]])) < 0:
            tris = tris[:, ::-1]

        grip = np.zeros_like(pos)
        if side < 0:
            closed = world(close_hand(pos, adj))
            bar = Rotation.from_euler("XYZ", DUMBBELL_TURN).apply([0, 0, 1.0])
            axis = np.cross([0, 0, 1.0], bar)
            ang = np.arcsin(np.linalg.norm(axis))
            pivot = world(np.array([[*BAR, 0.0]]))[0]
            pivot[0] = world(np.array([[0.008, 0, 0]]))[0][0]
            tw = ss(CUT + 0.012, -0.040, pos[:, 1])[:, None]
            rot = lambda x, k: pivot + Rotation.from_rotvec(k * unit(axis) * ang).apply(x - pivot)
            grip = rot(closed, tw) - wp
            grip_pos = rot(world(np.array([[*BAR, 0.0]])), np.ones((1, 1)))[0]
        add_pos.append(wp); add_grip.append(grip)
        add_tris.append(tris + base)
        base += len(wp)
        every = np.vstack([v, *add_pos])
        arm_tris = faces[keep]
        arm_tris = arm_tris[arm[arm_tris].all(1) & (lv[arm_tris][:, :, 1] > CUT - 0.05).any(1)]
        loop_a = border(arm_tris[(lv[arm_tris][:, :, 1] > CUT - 0.05).all(1)], lv)
        loop_b = [i + base - len(wp) for i in border(tris)]
        band = zipper(every, loop_a, loop_b, unit(every[loop_b].mean(0) - every[loop_a].mean(0)))
        out_dir = every[band].mean(1) - every[loop_b].mean(0)
        nn = np.cross(every[band[:, 1]] - every[band[:, 0]], every[band[:, 2]] - every[band[:, 0]])
        if np.sum(out_dir * nn) < 0:
            band = band[:, ::-1]
        add_tris.append(band)
        print(f"  {'왼손' if side > 0 else '오른손'}: 정점 {len(wp)}, 이음 고리 {len(loop_a)}+{len(loop_b)}")

    new = np.vstack(add_pos)
    arms = np.where((np.abs(v[:, 0]) > 0.17) & (v[:, 1] < 1.0) & (v[:, 1] > 0.86))[0]
    d, i = cKDTree(v[arms]).query(new, k=6)
    w = 1 / (d + 2e-3) ** 2
    w /= w.sum(1, keepdims=True)
    take = lambda a: np.einsum("ij,ij...->i...", w, a[arms[i]].astype(float))
    left = (new[:, 0] > 0).astype(float)
    np.savez_compressed(
        CACHE / "doll_hands.npz",
        pos=new, tris=np.vstack(add_tris), keep_faces=keep, grip_hand_delta=np.vstack(add_grip), grip_pos=grip_pos,
        body_colors=take(b["body_colors"]),
        morphs_down=np.stack([take(b["morphs_down"][g]) for g in range(GROUPS)]),
        morphs_up=np.stack([take(b["morphs_up"][g]) for g in range(GROUPS)]),
        posture_slouch_delta=take(b["posture_slouch_delta"]), posture_tall_delta=take(b["posture_tall_delta"]), rest_delta=take(b["rest_delta"]),
        wave_arm_weights=left, wave_forearm_weights=left,
    )
    print("  쥔 자리", grip_pos.round(4))


if __name__ == "__main__":
    main()
