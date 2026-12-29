"""0(깡마른 몸)과 1(거대한 보디빌더)의 모양. 0.6은 스캔 그대로다.

뼈 축에서 바깥으로 비례해 늘리고 줄여, 많이 줄여도 살이 뒤집히거나 꺼지지 않게 한다.
"""
from __future__ import annotations

import numpy as np

GROUPS = ["chest", "back", "legs", "shoulder", "biceps", "triceps", "abs"]


def ss(e0, e1, x):
    t = np.clip((np.asarray(x) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def bump(x, c, w):
    return np.exp(-(((x - c) / w) ** 2))


def seg(p, a, b):
    d = b - a
    t = ((p - a) @ d) / (d @ d)
    return t, p - (a + np.clip(t, 0, 1)[:, None] * d)


def rotate(p, pivot, axis, deg):
    """작은 각도의 회전 이동량"""
    axis = np.asarray(axis, float) / np.linalg.norm(axis)
    r = np.radians(deg)
    v = p - pivot
    return v * (np.cos(r) - 1) + np.cross(axis, v) * np.sin(r) + axis * (v @ axis)[:, None] * (1 - np.cos(r))


def shape(p, vn, smooth_s, smooth_v, arm_r, arm_l, hand_r, hand_l, trunk_fade, detail_down, detail_up):
    """부위마다 (0으로 갈 때, 1로 갈 때) 이동량을 돌려준다."""
    n = len(p)
    x, y, z = p.T
    cx, cz = 0.015, 0.110
    # 정점이 면을 따라 미끄러진 몫은 버리고 깊이만 쓴다. 남겨 두면 줄어든 살에서 면이 접혀 우툴두툴해진다
    nn = smooth_s(vn, 8)
    nn /= np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-9)
    detail_down = nn * smooth_s(np.sum(detail_down * nn, axis=1), 2)[:, None]
    detail_up = nn * smooth_s(np.sum(detail_up * nn, axis=1), 2)[:, None]
    down = {g: np.zeros((n, 3)) for g in GROUPS}
    up = {g: np.zeros((n, 3)) for g in GROUPS}

    def add(d, g, w, v):
        d[g] += w[:, None] * v

    # 어깨 끝은 손에서 잰 거리로는 중간이 잘리므로 자리로 채운다
    cap = (y > 1.22) & (y < 1.47) & (z < 0.20)
    arm_r = arm_r | (cap & (x < -0.158))
    arm_l = arm_l | (cap & (x > 0.200))
    arm = smooth_s((arm_r | arm_l).astype(float), 40)
    torso = 1.0 - arm

    # ── 팔 ──────────────────────────────────────────
    arms = [
        (arm_r, hand_r, np.array([-0.172, 1.340, 0.065]), np.array([-0.228, 1.080, 0.065]), np.array([-0.238, 0.855, 0.225])),
        (arm_l, hand_l, np.array([0.225, 1.355, 0.045]), np.array([0.312, 1.125, -0.005]), np.array([0.300, 1.180, 0.245])),
    ]
    for mask, hand, sh, el, wr in arms:
        m = smooth_s(mask.astype(float), 40)
        m = np.where(mask, np.maximum(m, ss(0.02, 0.20, seg(p, sh, el)[0])), m)
        tu, vu = seg(p, sh, el)
        tf, vf = seg(p, el, wr)
        ru, rf = np.linalg.norm(vu, axis=1), np.linalg.norm(vf, axis=1)
        fore = smooth_s(mask * ss(-0.030, 0.030, ru - rf), 25)
        upper = m * (1 - fore)
        front = ss(-0.45, 0.45, vu[:, 2] / np.maximum(ru, 1e-6))
        shaft = ss(0.12, 0.42, tu)
        belly = shaft * (1 - 0.55 * ss(0.62, 1.0, tu))
        for g, share in (("biceps", front), ("triceps", 1 - front)):
            add(down, g, upper * share * shaft * (1 - 0.30 * ss(0.8, 1.0, tu)), -0.46 * vu)
            peak = 1.0 + (0.22 * bump(tu, 0.62, 0.20) if g == "biceps" else 0.26 * bump(tu, 0.45, 0.20))
            add(up, g, upper * share * belly * peak, 0.56 * vu)
            add(down, g, 0.5 * fore * hand * (1 - 0.3 * bump(tf, 0.0, 0.15)), -0.38 * vf)
            add(up, g, 0.5 * fore * hand * (0.35 + 0.65 * bump(tf, 0.30, 0.28)), 0.50 * vf)
        # 어깨: 관절 가운데에서 둥글게
        ball = upper * (1 - shaft)
        vs = p - (sh + np.array([0.0, -0.02, 0.0]))
        add(down, "shoulder", ball, -0.33 * vs)
        add(up, "shoulder", ball * (0.75 + 0.25 * ss(0.0, 0.05, np.abs(x) - abs(sh[0]))), 0.56 * vs)

    # 넓어진 등에 밀려 팔이 벌어지고, 마르면 어깨가 좁아진다(손은 모양 그대로 따라간다)
    carry_r = smooth_s(arm_r.astype(float), 70)
    carry_l = smooth_s(arm_l.astype(float), 70)
    # 옷걸이처럼 어깨부터 손까지 함께 움직인다
    lift = (carry_r[:, None] * (rotate(p, arms[0][2], [0, 0, 1], -7.5) + [-0.024, 0.004, 0.0])
            + carry_l[:, None] * (rotate(p, arms[1][2], [0, 0, 1], 4.5) + [0.024, 0.004, 0.0]))
    narrow = carry_r[:, None] * np.array([0.028, -0.010, 0.004]) - carry_l[:, None] * np.array([0.028, 0.010, -0.004])
    for g, s in (("back", 0.6), ("chest", 0.4)):
        up[g] += s * lift
        down[g] += s * narrow

    # ── 몸통 ────────────────────────────────────────
    dx, dz = x - cx, z - cz
    vx = np.column_stack([dx, np.zeros(n), np.zeros(n)])
    vz = np.column_stack([np.zeros(n), np.zeros(n), dz])
    fr = ss(-0.02, 0.07, dz)
    rib = ss(1.02, 1.16, y) * (1 - ss(1.37, 1.45, y)) * torso
    lat = ss(1.02, 1.20, y) * (1 - ss(1.33, 1.42, y)) * torso
    for g, s in (("back", 0.65), ("chest", 0.35)):
        add(down, g, s * rib, -0.205 * vx)
        add(up, g, s * lat, 0.235 * vx)
    add(down, "chest", rib * fr, -0.32 * vz)
    add(down, "back", rib * (1 - fr), -0.27 * vz)
    add(up, "back", lat * (1 - fr) * (0.75 + 0.35 * bump(np.abs(dx), 0.09, 0.05)), 0.34 * vz)
    # 가슴 근육: 두 덩어리로 앞과 위로 솟는다
    pec = ss(1.150, 1.215, y) * (1 - ss(1.325, 1.395, y)) * ss(0.05, 0.13, dz)
    pec *= (0.30 + 0.70 * ss(0.006, 0.050, np.abs(dx))) * (1 - ss(0.150, 0.215, np.abs(dx)))
# 좌우 두 덩어리의 둥근 면. 쇄골 바로 밑 윗가슴부터 차오르고 아랫선에서 급하게 떨어진다
    side = np.abs(dx)
    over = np.where(y > 1.255, (y - 1.255) / 0.125, (1.255 - y) / 0.085)
    dome = np.sqrt(np.clip(1 - ((side - 0.082) / 0.105) ** 2 - over ** 2, 0, 1))
    upper = bump(y, 1.332, 0.044) * np.clip(1 - ((side - 0.075) / 0.105) ** 2, 0, 1)
    front = ss(0.04, 0.11, dz)
    mass = smooth_s(front * (0.066 * dome + 0.044 * upper) * (0.04 + 0.96 * ss(0.002, 0.040, side)), 6)
    add(up, "chest", mass, np.column_stack([0.10 * np.sign(dx), np.full(n, 0.10), np.ones(n)]))
    add(down, "chest", pec, np.tile([0.0, -0.004, -0.008], (n, 1)))

    # 승모근과 목
    trap = smooth_s(bump(y, 1.425, 0.048) * ss(0.030, 0.075, np.abs(dx)) * (1 - ss(0.130, 0.200, np.abs(dx))) * (1 - ss(0.10, 0.17, z)), 15)
    add(up, "back", trap, np.tile([0.0, 0.030, -0.008], (n, 1)))
    add(down, "back", trap, np.tile([0.0, -0.012, 0.004], (n, 1)))
    neck = ss(1.385, 1.430, y) * (1 - ss(1.470, 1.515, y)) * (1 - ss(0.085, 0.120, np.abs(dx)))
    vn_ = np.column_stack([x - 0.022, np.zeros(n), z - 0.085])
    add(up, "back", neck, 0.24 * vn_)
    add(down, "back", neck, -0.24 * vn_)

    # 허리와 배: 마르면 배가 홀쭉하고, 커져도 허리는 잘록하게 둔다
    belly_y = ss(0.90, 1.00, y) * (1 - ss(1.08, 1.20, y)) * torso
    add(down, "abs", belly_y, -0.20 * vx)
    add(down, "abs", belly_y * fr, -0.30 * vz)
    add(down, "abs", belly_y * (1 - fr), -0.10 * vz)
    add(up, "abs", belly_y, -0.030 * vx)
    add(up, "abs", belly_y * ss(0.05, 0.10, dz) * (1 - ss(0.075, 0.115, np.abs(dx))), np.tile([0.0, 0.0, 0.009], (n, 1)))

    # ── 다리 ────────────────────────────────────────
    left = ss(-0.012, 0.040, x - 0.004)
    # 무릎이 굽은 자세라 넓적다리와 종아리의 뼈를 따로 둔다
    def bone(hip, knee, ankle):
        hip, knee, ankle = map(np.array, (hip, knee, ankle))
        up_ = ss(knee[1] - 0.05, knee[1] + 0.05, y)[:, None]
        return seg(p, knee, hip)[1] * up_ + seg(p, ankle, knee)[1] * (1 - up_)

    v_r = bone([-0.070, 0.90, 0.120], [-0.070, 0.475, 0.128], [-0.055, 0.12, 0.080])
    v_l = bone([0.100, 0.90, 0.130], [0.128, 0.420, 0.148], [0.145, 0.12, -0.060])
    vl = v_r * (1 - left)[:, None] + v_l * left[:, None]
    # 스캔에서 맞닿은 두 허벅지 안쪽은 함께 둔다
    joined = ss(0.58, 0.68, y) * (1 - ss(0.010, 0.095, np.abs(x - 0.014)))
    joined = smooth_s(joined, 15)
    leg = ss(0.13, 0.23, y) * (1 - ss(0.86, 0.96, y)) * (1 - joined) * torso * trunk_fade
    knee_y = 0.475 * (1 - left) + 0.420 * left
    knee = bump(y, knee_y, 0.050)
    thigh = ss(knee_y + 0.01, knee_y + 0.13, y)
    calf = ss(0.17, 0.27, y) * (1 - ss(knee_y - 0.07, knee_y + 0.01, y))
    add(down, "legs", leg * ((0.42 - 0.12 * ss(0.76, 0.84, y)) * thigh + 0.41 * calf + 0.17 * knee), -vl)
    quad = 1.0 + 0.18 * bump(y, 0.68, 0.10) * ss(-0.2, 0.5, vn[:, 2])
    back_calf = 1.0 + 0.30 * ss(0.0, 0.6, -vn[:, 2])
    add(up, "legs", leg * (0.36 * thigh * quad + 0.35 * calf * back_calf + 0.04 * knee), vl)
    # 골반: 마르면 엉덩이 폭도 함께 준다
    hip = ss(0.74, 0.84, y) * (1 - ss(0.94, 1.02, y)) * torso * trunk_fade
    add(down, "legs", hip, -0.150 * vx - 0.16 * vz)
    glute = ss(0.76, 0.82, y) * (1 - ss(0.90, 0.99, y)) * ss(0.02, 0.10, -dz) * torso * trunk_fade
    glute *= ss(0.0, 0.045, np.abs(x - 0.014))
    add(down, "legs", glute, np.tile([0.0, 0.0, 0.020], (n, 1)))
    add(up, "legs", glute, np.tile([0.0, 0.0, -0.016], (n, 1)))

    # ── 근육 갈라짐: 마르면 지우고, 커지면 큰 덩어리 사이의 골을 깊게 ──
    own = {
        "chest": rib * fr * ss(1.12, 1.18, y),
        "back": rib * (1 - fr),
        "abs": belly_y * fr,
        "legs": ss(0.13, 0.23, y) * (1 - ss(0.86, 0.96, y)) * torso * trunk_fade,
        "shoulder": arm * hand_r * hand_l * ss(1.20, 1.28, y),
        "biceps": 0.5 * arm * hand_r * hand_l * (1 - ss(1.20, 1.28, y)),
        "triceps": 0.5 * arm * hand_r * hand_l * (1 - ss(1.20, 1.28, y)),
    }
    gain = {"chest": 0.38, "back": 0.80, "abs": 0.95, "legs": 0.30, "shoulder": 0.55, "biceps": 0.60, "triceps": 0.60}
    keep = {"chest": 0.80, "back": 0.65, "abs": 0.92, "legs": 0.95, "shoulder": 0.80, "biceps": 0.80, "triceps": 0.80}
    for g in GROUPS:
        w = smooth_s(own[g], 6)
        down[g] -= (keep[g] * w)[:, None] * detail_down
        up[g] += (gain[g] * w)[:, None] * detail_up

    face = 1 - ss(1.480, 1.520, y)
    for d in (down, up):
        for g in GROUPS:
            v = smooth_v(d[g] * face[:, None], 16)
            v[np.linalg.norm(v, axis=1) < 5e-5] = 0.0
            d[g] = v
    return down, up
