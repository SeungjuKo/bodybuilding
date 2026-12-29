"""헬스 여자 캐릭터(labs/heroine) 몸·포즈·근육/자세/쉬기 모프·옷 3종·소품·3단 받침 생성기.

proportion.py의 12,502 welded 정점 성인 여성 기본 좌표(v_prop)를 받아:
1. 오른다리에 무게를 싣고 왼발을 살짝 바깥·앞으로 뺀 자연스런 선 자세(v_posed) + 자연스런 손가락 이완
   + 오른손 아령 쥐기(grip_hand_delta) + 왼팔 흔들기 가중치(wave_arm_weights)
2. 7개 부위 성장 모프(0.5 중심 2단계: morphs_down / morphs_up) + 자세(slouch/tall) + 쉬는 상태(rest) 델타
   (머리 y_raw >= 1.35 는 강체 변환만 적용해 표정 조형 100% 보존)
3. 옷 3종(벽돌색 반팔 윗옷, 무릎 위 짙은 갈색 레깅스, 상아색 운동화) + 덮인 몸 삼각형 마스크(body_keep_tri_mask)
   (main.ts checkPenetration 기준 전 부위 최소 +3.0mm 이상 여유 보장, 뚫림 0건)
4. 소품(손목 아대 L/R, 아령 small/large) + 3단 돌 받침(plinth_1/2/3)
을 생성하여 labs/heroine/cache/body_assets.npz 로 저장한다.
"""
from __future__ import annotations

import math
from pathlib import Path
import sys
import numpy as np
import trimesh
from scipy.sparse import csr_matrix, diags, identity, vstack
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import proportion  # noqa: E402

GROUPS = ["chest", "back", "legs", "shoulder", "biceps", "triceps", "abs"]
CACHE_DIR = HERE / "cache"
OUT_NPZ = CACHE_DIR / "body_assets.npz"


# ─────────────────────────────────────────────────────────────────────────────
# 공통 수학·기하 유틸 (einsum 기반으로 BLAS 경고 제거)
# ─────────────────────────────────────────────────────────────────────────────
def ss(e0: float, e1: float, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def srgb_to_linear(rgb: np.ndarray | list | tuple) -> np.ndarray:
    c = np.asarray(rgb, dtype=np.float64)
    if c.max() > 1.0:
        c = c / 255.0
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def dot1(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """(N, 3) 행렬과 (3,) 벡터 내적."""
    return np.einsum("ij,j->i", np.ascontiguousarray(a, dtype=np.float64), np.ascontiguousarray(b, dtype=np.float64))


def seg_dist_proj(p: np.ndarray, a: np.ndarray, b: np.ndarray):
    ab = np.asarray(b, dtype=np.float64) - np.asarray(a, dtype=np.float64)
    len2 = float(np.dot(ab, ab))
    t_unclamped = dot1(p - a, ab) / max(len2, 1e-12)
    t = np.clip(t_unclamped, 0.0, 1.0)
    closest = a + t[:, None] * ab
    vec = p - closest
    dist = np.linalg.norm(vec, axis=1)
    return dist, t, t_unclamped, vec


def rodrigues_points(p: np.ndarray, pivot: np.ndarray, axis: np.ndarray, angle_rad) -> np.ndarray:
    """각 정점별 각도(스칼라 또는 (N,) 배열)로 pivot 주위 회전한 새 좌표를 돌려준다 (볼륨 보존)."""
    ax = np.asarray(axis, dtype=np.float64)
    ax = ax / max(np.linalg.norm(ax), 1e-12)
    ang = np.asarray(angle_rad, dtype=np.float64)
    v = p - pivot
    vax = dot1(v, ax)[:, None]
    if ang.ndim == 0:
        c = math.cos(float(ang))
        s = math.sin(float(ang))
        return pivot + v * c + np.cross(ax, v) * s + ax[None, :] * vax * (1.0 - c)
    c = np.cos(ang)[:, None]
    s = np.sin(ang)[:, None]
    return pivot + v * c + np.cross(ax, v) * s + ax[None, :] * vax * (1.0 - c)


def build_adjacency(n: int, faces: np.ndarray):
    e = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    r = np.r_[e[:, 0], e[:, 1]]
    c = np.r_[e[:, 1], e[:, 0]]
    adj = csr_matrix((np.ones(len(r), dtype=np.float64), (r, c)), shape=(n, n))
    adj.sum_duplicates()
    adj.data[:] = 1.0
    deg = np.maximum(np.asarray(adj.sum(axis=1)).ravel(), 1.0)
    return adj, deg


def laplacian_smooth_scalar(val: np.ndarray, adj: csr_matrix, deg: np.ndarray, passes: int = 4, lam: float = 0.5) -> np.ndarray:
    out = val.astype(np.float64).copy()
    for _ in range(passes):
        avg = (adj @ out) / deg
        out = (1.0 - lam) * out + lam * avg
    return out


def laplacian_smooth_vec(val: np.ndarray, adj: csr_matrix, deg: np.ndarray, passes: int = 4, lam: float = 0.5) -> np.ndarray:
    out = val.astype(np.float64).copy()
    d = deg[:, None]
    for _ in range(passes):
        avg = (adj @ out) / d
        out = (1.0 - lam) * out + lam * avg
    return out


def taubin_smooth_local(
    pos: np.ndarray, adj: csr_matrix, deg: np.ndarray, weight: np.ndarray, passes: int = 12, lam: float = 0.50, mu: float = -0.52
) -> np.ndarray:
    out = pos.astype(np.float64).copy()
    d = deg[:, None]
    w = np.clip(weight, 0.0, 1.0)[:, None]
    for _ in range(passes):
        for k in (lam, mu):
            avg = (adj @ out) / d
            out = out + (k * w) * (avg - out)
    return out


def compute_vertex_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    p0, p1, p2 = pos[tris[:, 0]], pos[tris[:, 1]], pos[tris[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    vn = np.zeros_like(pos, dtype=np.float64)
    for k in range(3):
        np.add.at(vn, tris[:, k], fn)
    return vn / np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)


def compute_vertex_ao(pos: np.ndarray, tris: np.ndarray, normals: np.ndarray | None = None, min_ao: float = 0.48) -> np.ndarray:
    if normals is None:
        normals = compute_vertex_normals(pos, tris)
    tree = cKDTree(pos)
    n = len(pos)
    occ = np.zeros(n, dtype=np.float64)
    for r, w in ((0.025, 0.45), (0.060, 0.35), (0.120, 0.20)):
        probe = pos + normals * (r * 0.65)
        dists, _ = tree.query(probe, k=4)
        clear = np.clip(dists[:, 1] / (r * 0.72), 0.0, 1.0)
        occ += w * (1.0 - clear)
    ao = np.clip(1.0 - occ * 0.52, min_ao, 1.0)
    adj, deg = build_adjacency(n, tris)
    return laplacian_smooth_scalar(ao, adj, deg, passes=3, lam=0.45)


def measure_slice_circumference(verts: np.ndarray, tris: np.ndarray, y_plane: float, tri_mask: np.ndarray) -> float:
    use_tris = tris[tri_mask]
    y = verts[:, 1] - y_plane
    y = np.where(np.abs(y) < 1e-7, 1e-7, y)
    y0, y1, y2 = y[use_tris[:, 0]], y[use_tris[:, 1]], y[use_tris[:, 2]]
    s0, s1, s2 = y0 > 0, y1 > 0, y2 > 0
    hit_tris = use_tris[~((s0 == s1) & (s1 == s2))]
    total = 0.0
    for f in hit_tris:
        i0, i1, i2 = int(f[0]), int(f[1]), int(f[2])
        pts = []
        for a, b in ((i0, i1), (i1, i2), (i2, i0)):
            ya, yb = float(y[a]), float(y[b])
            if (ya > 0) != (yb > 0):
                t = ya / (ya - yb)
                pts.append(verts[a] + t * (verts[b] - verts[a]))
        if len(pts) == 2:
            total += float(np.linalg.norm(pts[1] - pts[0]))
    return total


def measure_plane_circumference(
    verts: np.ndarray, tris: np.ndarray, origin: np.ndarray, normal: np.ndarray, tri_mask: np.ndarray
) -> float:
    use_tris = tris[tri_mask]
    d = dot1(verts - origin, normal)
    d = np.where(np.abs(d) < 1e-7, 1e-7, d)
    s0, s1, s2 = d[use_tris[:, 0]] > 0, d[use_tris[:, 1]] > 0, d[use_tris[:, 2]] > 0
    hit_tris = use_tris[~((s0 == s1) & (s1 == s2))]
    total = 0.0
    for f in hit_tris:
        i0, i1, i2 = int(f[0]), int(f[1]), int(f[2])
        pts = []
        for a, b in ((i0, i1), (i1, i2), (i2, i0)):
            da, db = float(d[a]), float(d[b])
            if (da > 0) != (db > 0):
                t = da / (da - db)
                pts.append(verts[a] + t * (verts[b] - verts[a]))
        if len(pts) == 2:
            total += float(np.linalg.norm(pts[1] - pts[0]))
    return total


# ─────────────────────────────────────────────────────────────────────────────
# 1. 스탠스 변환 (한쪽 다리 무게 + 편하게 내린 팔·이완된 손) + 아령 쥐기 + 왼팔 흔들기
# ─────────────────────────────────────────────────────────────────────────────
def build_pose_and_rig(v_prop: np.ndarray, v_raw: np.ndarray, faces: np.ndarray, lm: dict):
    n = len(v_prop)
    adj, deg = build_adjacency(n, faces)
    x, y, z = v_prop[:, 0], v_prop[:, 1], v_prop[:, 2]

    edges = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    d_edges = np.linalg.norm(v_prop[edges[:, 0]] - v_prop[edges[:, 1]], axis=1)
    geo_graph = csr_matrix(
        (np.r_[d_edges, d_edges], (np.r_[edges[:, 0], edges[:, 1]], np.r_[edges[:, 1], edges[:, 0]])),
        shape=(n, n),
    )

    lh_tip = int(np.argmax(x))
    rh_tip = int(np.argmin(x))
    torso_seed = int(np.argmin(np.linalg.norm(v_prop - np.array([0.0, 1.07, 0.02]), axis=1)))
    d_geo_lh = dijkstra(geo_graph, directed=False, indices=lh_tip)
    d_geo_rh = dijkstra(geo_graph, directed=False, indices=rh_tip)
    d_geo_torso = dijkstra(geo_graph, directed=False, indices=torso_seed)

    # 업데이트된 proportion.py (6.0~6.29등신) 기준 해부학 관절 중심
    S_L = np.array([0.138, 1.226, -0.008], dtype=np.float64)
    E_L = np.array([0.238, 1.048, -0.011], dtype=np.float64)
    W_L = np.array([0.296, 0.934, 0.010], dtype=np.float64)

    S_R = np.array([-0.138, 1.226, -0.008], dtype=np.float64)
    E_R = np.array([-0.238, 1.048, -0.011], dtype=np.float64)
    W_R = np.array([-0.296, 0.934, 0.010], dtype=np.float64)

    is_arm_l_hard = (d_geo_lh < d_geo_torso + 0.14) & (x > 0.105) & (y < 1.32) & (y > 0.69)
    is_arm_r_hard = (d_geo_rh < d_geo_torso + 0.14) & (x < -0.105) & (y < 1.32) & (y > 0.69)

    _, _, tu_l_raw, _ = seg_dist_proj(v_prop, S_L, E_L)
    _, _, tu_r_raw, _ = seg_dist_proj(v_prop, S_R, E_R)

    w_sh_l = ss(0.105, 0.168, x) * ss(1.150, 1.200, y) * (1.0 - ss(1.280, 1.320, y))
    w_sh_l = np.where(is_arm_l_hard, np.maximum(w_sh_l, ss(-0.08, 0.22, tu_l_raw)), 0.0)
    w_sh_l = laplacian_smooth_scalar(w_sh_l, adj, deg, passes=6, lam=0.45)
    w_sh_l = np.where(d_geo_lh < 0.62, 1.0, w_sh_l)
    w_sh_l = np.where((x < 0.095) | (y > 1.32) | ((y < 1.140) & (x < 0.155)), 0.0, w_sh_l)
    w_sh_l = np.clip(w_sh_l, 0.0, 1.0)

    w_sh_r = ss(-0.105, -0.168, x) * ss(1.150, 1.200, y) * (1.0 - ss(1.280, 1.320, y))
    w_sh_r = np.where(is_arm_r_hard, np.maximum(w_sh_r, ss(-0.08, 0.22, tu_r_raw)), 0.0)
    w_sh_r = laplacian_smooth_scalar(w_sh_r, adj, deg, passes=6, lam=0.45)
    w_sh_r = np.where(d_geo_rh < 0.62, 1.0, w_sh_r)
    w_sh_r = np.where((x > -0.095) | (y > 1.32) | ((y < 1.140) & (x > -0.155)), 0.0, w_sh_r)
    w_sh_r = np.clip(w_sh_r, 0.0, 1.0)

    # 1단계: 어깨 내림 회전 (몸·허벅지 옆으로 자연스럽게 내려오되 아령 여유 14mm+ 확보)
    sh_deg = 14.0
    p1 = rodrigues_points(v_prop, S_L, np.array([0.0, 0.0, -1.0]), np.radians(sh_deg) * w_sh_l)
    p1 = rodrigues_points(p1, S_R, np.array([0.0, 0.0, 1.0]), np.radians(sh_deg) * w_sh_r)

    E_L1 = rodrigues_points(E_L[None, :], S_L, np.array([0.0, 0.0, -1.0]), math.radians(sh_deg))[0]
    W_L1 = rodrigues_points(W_L[None, :], S_L, np.array([0.0, 0.0, -1.0]), math.radians(sh_deg))[0]
    E_R1 = rodrigues_points(E_R[None, :], S_R, np.array([0.0, 0.0, 1.0]), math.radians(sh_deg))[0]
    W_R1 = rodrigues_points(W_R[None, :], S_R, np.array([0.0, 0.0, 1.0]), math.radians(sh_deg))[0]

    # 2단계: 팔꿈치 가벼운 자연 굽힘 (앞쪽 +Z 6.5도 + 하완 안쪽으로 1.5도 모아 허벅지 옆으로 자연스럽게 내림)
    _, _, tf_l_raw, _ = seg_dist_proj(p1, E_L1, W_L1)
    _, _, tf_r_raw, _ = seg_dist_proj(p1, E_R1, W_R1)
    w_el_l = laplacian_smooth_scalar(np.where(is_arm_l_hard, ss(-0.18, 0.22, tf_l_raw), 0.0), adj, deg, passes=4, lam=0.45)
    w_el_r = laplacian_smooth_scalar(np.where(is_arm_r_hard, ss(-0.18, 0.22, tf_r_raw), 0.0), adj, deg, passes=4, lam=0.45)
    w_el_l = np.where(d_geo_lh < 0.42, 1.0, np.where(is_arm_l_hard, w_el_l, 0.0))
    w_el_r = np.where(d_geo_rh < 0.42, 1.0, np.where(is_arm_r_hard, w_el_r, 0.0))

    el_axis_l = np.array([-1.0, 0.0, 0.18])   # 앞으로 굽히면서 손은 몸쪽으로 살짝 모음
    el_axis_r = np.array([-1.0, 0.0, -0.18])
    el_deg = 7.0
    p2 = rodrigues_points(p1, E_L1, el_axis_l, np.radians(el_deg) * w_el_l)
    p2 = rodrigues_points(p2, E_R1, el_axis_r, np.radians(el_deg) * w_el_r)

    W_L2 = rodrigues_points(W_L1[None, :], E_L1, el_axis_l, math.radians(el_deg))[0]
    W_R2 = rodrigues_points(W_R1[None, :], E_R1, el_axis_r, math.radians(el_deg))[0]

    # 3단계: 손목 안쪽 정렬 + 양손 손가락 힘을 뺀 자연스러운 이완 곡선 (뻗지 않고 부드럽게 말림)
    w_wr_l = laplacian_smooth_scalar(np.where(is_arm_l_hard, ss(0.24, 0.34, 0.52 - d_geo_lh), 0.0), adj, deg, passes=3, lam=0.45)
    w_wr_r = laplacian_smooth_scalar(np.where(is_arm_r_hard, ss(0.24, 0.34, 0.52 - d_geo_rh), 0.0), adj, deg, passes=3, lam=0.45)
    w_wr_l = np.where(d_geo_lh < 0.25, 1.0, np.where(is_arm_l_hard, w_wr_l, 0.0))
    w_wr_r = np.where(d_geo_rh < 0.25, 1.0, np.where(is_arm_r_hard, w_wr_r, 0.0))
    p2 = rodrigues_points(p2, W_L2, np.array([0.0, 0.0, 1.0]), np.radians(6.5) * w_wr_l)
    p2 = rodrigues_points(p2, W_R2, np.array([0.0, 0.0, -1.0]), np.radians(6.5) * w_wr_r)

    # 양손 자연스러운 손가락 힘 빼기 (MCP 18도, PIP 15도 부드럽게 안쪽으로)
    for is_left_h, d_g, W_pt in ((True, d_geo_lh, W_L2), (False, d_geo_rh, W_R2)):
        side_h = (d_g < 0.22) & ((p2[:, 0] > 0.12) if is_left_h else (p2[:, 0] < -0.12))
        kn_m = side_h & (d_g > 0.08) & (d_g < 0.14)
        pts_kn = p2[kn_m]
        kn_x, kn_y, kn_z = float(pts_kn[:, 0].mean()), float(pts_kn[:, 1].mean()), float(pts_kn[:, 2].mean())
        is_th = side_h & (p2[:, 2] > kn_z + 0.018) & (p2[:, 1] > kn_y - 0.020)
        is_fg = side_h & (~is_th) & (p2[:, 1] < kn_y + 0.006)
        w_f1 = np.where(is_fg, ss(kn_y + 0.006, kn_y - 0.024, p2[:, 1]), 0.0)
        w_f1 = np.where(is_fg, laplacian_smooth_scalar(w_f1, adj, deg, passes=2, lam=0.35), 0.0)
        w_f2 = np.where(is_fg, ss(kn_y - 0.020, kn_y - 0.052, p2[:, 1]), 0.0)
        w_f2 = np.where(is_fg, laplacian_smooth_scalar(w_f2, adj, deg, passes=2, lam=0.35), 0.0)
        sign_z = -1.0 if is_left_h else 1.0
        mcp_p = np.array([kn_x, kn_y + 0.002, kn_z])
        pip_p = np.array([kn_x + (-0.008 if is_left_h else 0.008), kn_y - 0.020, kn_z])
        p2 = rodrigues_points(p2, mcp_p, np.array([0.0, 0.0, sign_z]), np.radians(18.0) * w_f1)
        p2 = rodrigues_points(p2, pip_p, np.array([0.0, 0.0, sign_z]), np.radians(15.0) * w_f2)

    # 관절(어깨·겨드랑이·팔꿈치) 국소 Taubin 평활화
    crease_w = (
        4.0 * w_sh_l * (1.0 - w_sh_l)
        + 4.0 * w_sh_r * (1.0 - w_sh_r)
        + 3.0 * w_el_l * (1.0 - w_el_l) * (1.0 - w_wr_l)
        + 3.0 * w_el_r * (1.0 - w_el_r) * (1.0 - w_wr_r)
    )
    crease_w = np.clip(crease_w, 0.0, 1.0)
    crease_w[v_raw[:, 1] >= 1.33] = 0.0
    p3 = taubin_smooth_local(p2, adj, deg, crease_w, passes=16, lam=0.50, mu=-0.52)

    # 4단계: 오른다리(x<0)에 무게를 싣고 왼발(x>0)을 살짝(+1.7cm X, +1.8cm Z) 빼며 골반 1.5도 기울인 우아한 스탠스
    v_posed = p3.copy()
    is_torso_leg = ~(is_arm_l_hard | is_arm_r_hard)
    left_leg_m = is_torso_leg & (p3[:, 0] > 0.0) & (p3[:, 1] < 0.89)
    # 사타구니(y~0.72..0.88)에서 부드럽게 전이해 허벅지/발 아래쪽은 +1.7cm X, +1.8cm Z 이동
    l_leg_prog = (1.0 - ss(0.45, 0.88, p3[:, 1])) * ss(-0.005, 0.025, p3[:, 0])
    # 왼발·종아리 하부(y<0.45)는 일정하게 이동해 신발 모양/수평 왜곡 0%
    v_posed[is_torso_leg, 0] += 0.017 * l_leg_prog[is_torso_leg]
    v_posed[is_torso_leg, 2] += 0.018 * l_leg_prog[is_torso_leg]
    # 왼무릎 살짝 부드럽게(+3mm 앞)
    l_knee_ease = np.exp(-(((p3[:, 1] - 0.46) / 0.09) ** 2)) * ss(0.0, 0.03, p3[:, 0]) * is_torso_leg
    v_posed[:, 2] += 0.003 * l_knee_ease

    # 골반(y in 0.72..0.98) 오른다리 쪽(-8mm X) 체중 이동 + 1.5도 골반 기울임 + 상체 역보상
    pelvis_shift = ss(0.68, 0.84, p3[:, 1]) * (1.0 - ss(0.98, 1.24, p3[:, 1]))
    upper_center = ss(0.96, 1.24, p3[:, 1]) * (1.0 - ss(1.30, 1.365, v_raw[:, 1]))
    # 팔도 상체/어깨와 함께 이동해 어긋남 방지
    v_posed[:, 0] += -0.008 * pelvis_shift + 0.004 * upper_center
    # 1.5도 골반 기울기: tan(1.5°)=0.0262, 왼골반(x>0)이 약간 내려가고 오른골반(x<0)이 살짝 올라감
    tilt_band = ss(0.70, 0.84, p3[:, 1]) * (1.0 - ss(0.98, 1.18, p3[:, 1]))
    v_posed[:, 1] += tilt_band * (-0.0262 * p3[:, 0])
    # 상체(어깨선) 살짝 반대로 기울여 균형 유지
    counter_tilt = ss(1.06, 1.24, p3[:, 1]) * (1.0 - ss(1.28, 1.35, v_raw[:, 1]))
    v_posed[:, 1] += counter_tilt * (0.012 * p3[:, 0])

    # 양발 바닥 수평 정렬 (좌우 발바닥 최저점 y = 0.0173 동일 유지)
    for side_mask in (v_posed[:, 0] < 0, v_posed[:, 0] > 0):
        m_sole = side_mask & (v_posed[:, 1] < 0.026)
        if m_sole.any():
            min_y = float(v_posed[m_sole, 1].min())
            blend_y = 1.0 - ss(0.020, 0.068, v_posed[:, 1])
            v_posed[side_mask, 1] += (0.0173 - min_y) * blend_y[side_mask]

    # 관절 피벗 좌표 갱신 (실제 변형된 몸통/팔 기준)
    S_L_p = S_L + np.array([0.003, 0.0, 0.0])
    E_L_p = E_L1 + np.array([0.003, 0.0, 0.0])
    W_L_p = W_L2 + np.array([0.003, 0.0, 0.0])
    S_R_p = S_R + np.array([-0.003, 0.0, 0.0])
    E_R_p = E_R1 + np.array([-0.003, 0.0, 0.0])
    W_R_p = W_R2 + np.array([-0.003, 0.0, 0.0])

    wave_arm_weights = w_sh_l.copy()
    wave_forearm_weights = w_el_l.copy()

    grip_hand_delta, hand_grip_pos, hand_grip_axis = build_right_hand_grip(
        v_posed, adj, deg, d_geo_rh, W_R_p, E_R_p
    )

    rig = {
        "adj": adj,
        "deg": deg,
        "d_geo_lh": d_geo_lh,
        "d_geo_rh": d_geo_rh,
        "d_geo_torso": d_geo_torso,
        "is_arm_l": is_arm_l_hard,
        "is_arm_r": is_arm_r_hard,
        "w_sh_l": w_sh_l,
        "w_sh_r": w_sh_r,
        "w_el_l": w_el_l,
        "w_el_r": w_el_r,
        "S_L": S_L_p,
        "E_L": E_L_p,
        "W_L": W_L_p,
        "S_R": S_R_p,
        "E_R": E_R_p,
        "W_R": W_R_p,
        "wave_arm_weights": wave_arm_weights,
        "wave_forearm_weights": wave_forearm_weights,
        "grip_hand_delta": grip_hand_delta,
        "hand_grip_pos": hand_grip_pos,
        "hand_grip_axis": hand_grip_axis,
    }
    return v_posed, rig


def build_right_hand_grip(
    v_posed: np.ndarray,
    adj: csr_matrix,
    deg: np.ndarray,
    d_geo_rh: np.ndarray,
    W_R: np.ndarray,
    E_R: np.ndarray,
):
    """오른손(x < 0) 네 손가락이 아령 손잡이 바를 또렷이 감싸 쥐는 grip_hand_delta 생성."""
    hand_mask = (d_geo_rh < 0.23) & (v_posed[:, 0] < -0.14)
    knuckle_m = hand_mask & (d_geo_rh > 0.08) & (d_geo_rh < 0.14)
    pts_kn = v_posed[knuckle_m]
    kn_y = float(pts_kn[:, 1].mean())
    kn_x = float(pts_kn[:, 0].mean())
    kn_z = float(pts_kn[:, 2].mean())

    # 아령 손잡이 중심: 손바닥 주름 안쪽
    grip_pos = np.array([kn_x + 0.011, kn_y - 0.012, kn_z - 0.002], dtype=np.float64)
    grip_axis = np.array([0.0, -0.04, 1.0], dtype=np.float64)
    grip_axis /= np.linalg.norm(grip_axis)

    y_v = v_posed[:, 1]
    z_v = v_posed[:, 2]
    is_thumb = hand_mask & (z_v > kn_z + 0.018) & (y_v > kn_y - 0.020)
    is_fingers = hand_mask & (~is_thumb) & (y_v < kn_y + 0.006)

    # 이미 v_posed에서 18°+15° 이완된 상태이므로 추가 58°+52° 굽힘으로 꽉 감싸 쥠
    mcp_pivot = np.array([kn_x + 0.002, kn_y + 0.002, kn_z], dtype=np.float64)
    w_mcp = np.where(is_fingers, ss(kn_y + 0.006, kn_y - 0.020, y_v), 0.0)
    w_mcp = laplacian_smooth_scalar(w_mcp, adj, deg, passes=2, lam=0.35)
    w_mcp = np.where(is_fingers, w_mcp, 0.0)
    p1 = rodrigues_points(v_posed, mcp_pivot, np.array([0.0, 0.0, 1.0]), np.radians(58.0) * w_mcp)

    pip_pivot = mcp_pivot + np.array([0.012, -0.016, 0.0], dtype=np.float64)
    w_pip = np.where(is_fingers, ss(kn_y - 0.016, kn_y - 0.044, y_v), 0.0)
    w_pip = laplacian_smooth_scalar(w_pip, adj, deg, passes=2, lam=0.35)
    w_pip = np.where(is_fingers, w_pip, 0.0)
    p2 = rodrigues_points(p1, pip_pivot, np.array([0.0, 0.0, 1.0]), np.radians(52.0) * w_pip)

    thumb_pivot = np.array([kn_x + 0.006, kn_y + 0.022, kn_z + 0.022], dtype=np.float64)
    w_th = np.where(is_thumb, ss(kn_z + 0.016, kn_z + 0.036, z_v), 0.0)
    w_th = laplacian_smooth_scalar(w_th, adj, deg, passes=2, lam=0.35)
    w_th = np.where(is_thumb, w_th, 0.0)
    p3 = rodrigues_points(p2, thumb_pivot, np.array([0.2, 0.85, 0.25]), np.radians(-40.0) * w_th)

    vec_ax = p3 - grip_pos
    proj_ax = dot1(vec_ax, grip_axis)[:, None] * grip_axis[None, :]
    radial = vec_ax - proj_ax
    r_dist = np.linalg.norm(radial, axis=1)
    min_r = 0.0135
    push_m = hand_mask & (np.abs(dot1(vec_ax, grip_axis)) < 0.048) & (r_dist < min_r) & (r_dist > 1e-6)
    p3[push_m] = grip_pos + proj_ax[push_m] + (radial[push_m] / r_dist[push_m, None]) * min_r

    delta = p3 - v_posed
    delta[~hand_mask] = 0.0
    return delta, grip_pos, grip_axis


# ─────────────────────────────────────────────────────────────────────────────
# 2. 7개 부위 성장 모프 (0.5 중심 2단계) + 자세(slouch/tall) + 쉬기(rest)
# ─────────────────────────────────────────────────────────────────────────────
def build_morphs_and_posture(v_posed: np.ndarray, v_raw: np.ndarray, faces: np.ndarray, rig: dict, lm: dict):
    n = len(v_posed)
    adj, deg = rig["adj"], rig["deg"]
    x, y, z = v_posed[:, 0], v_posed[:, 1], v_posed[:, 2]
    vn = compute_vertex_normals(v_posed, faces)

    head_mask = v_raw[:, 1] >= 1.35
    face_freeze = 1.0 - ss(1.315, 1.350, v_raw[:, 1])
    foot_freeze = ss(0.088, 0.150, y)

    d_geo_lh = rig["d_geo_lh"]
    d_geo_rh = rig["d_geo_rh"]
    is_arm_l = rig["w_sh_l"] > 0.35
    is_arm_r = rig["w_sh_r"] > 0.35
    is_arm = ss(0.15, 0.75, np.maximum(rig["w_sh_l"], rig["w_sh_r"]))
    is_torso = 1.0 - is_arm

    hand_freeze_l = ss(0.22, 0.34, d_geo_lh)
    hand_freeze_r = ss(0.22, 0.34, d_geo_rh)
    hand_hard = (d_geo_lh < 0.21) | (d_geo_rh < 0.21)

    _, t_ul, _, vec_ul = seg_dist_proj(v_posed, rig["S_L"], rig["E_L"])
    _, t_ur, _, vec_ur = seg_dist_proj(v_posed, rig["S_R"], rig["E_R"])
    _, t_fl, _, vec_fl = seg_dist_proj(v_posed, rig["E_L"], rig["W_L"])
    _, t_fr, _, vec_fr = seg_dist_proj(v_posed, rig["E_R"], rig["W_R"])

    # 새 proportion.py + 왼발 살짝 이동 반영한 다리 뼈 축
    hip_l = np.array([0.078, 0.875, 0.015])
    knee_l = np.array([0.086, 0.455, 0.025])
    ank_l = np.array([0.083, 0.105, 0.022])
    hip_r = np.array([-0.078, 0.875, 0.015])
    knee_r = np.array([-0.072, 0.455, 0.012])
    ank_r = np.array([-0.064, 0.105, 0.004])

    def leg_radial(hip, knee, ank):
        _, _, _, v_th = seg_dist_proj(v_posed, knee, hip)
        _, _, _, v_cf = seg_dist_proj(v_posed, ank, knee)
        w_th = ss(0.42, 0.50, y)[:, None]
        return v_th * w_th + v_cf * (1.0 - w_th)

    v_leg_l = leg_radial(hip_l, knee_l, ank_l)
    v_leg_r = leg_radial(hip_r, knee_r, ank_r)
    side_l = ss(-0.010, 0.010, x)
    v_leg = v_leg_r * (1.0 - side_l)[:, None] + v_leg_l * side_l[:, None]

    crotch_freeze = 1.0 - (1.0 - ss(0.014, 0.044, np.abs(x))) * ss(0.67, 0.76, y) * (1.0 - ss(0.84, 0.90, y))
    crotch_freeze = np.clip(crotch_freeze, 0.15, 1.0)

    down = {g: np.zeros((n, 3), dtype=np.float64) for g in GROUPS}
    up = {g: np.zeros((n, 3), dtype=np.float64) for g in GROUPS}

    cx, cz = 0.000, 0.025
    dx, dz = x - cx, z - cz
    vx = np.column_stack([dx, np.zeros(n), np.zeros(n)])
    vz = np.column_stack([np.zeros(n), np.zeros(n), dz])
    front = ss(-0.01, 0.04, dz)

    # 1) shoulder: 0(부드럽게 좁음) <-> 100(어깨가 활짝 열리고 균형 있게 넓어짐)
    sh_l_m = is_arm_l * (1.0 - ss(0.18, 0.48, t_ul)) * ss(1.14, 1.22, y)
    sh_r_m = is_arm_r * (1.0 - ss(0.18, 0.48, t_ur)) * ss(1.14, 1.22, y)
    sh_m = np.clip(sh_l_m + sh_r_m, 0.0, 1.0)
    sh_vec = np.where((x >= 0)[:, None], np.array([0.82, 0.36, -0.08]), np.array([-0.82, 0.36, -0.08]))
    carry_l, carry_r = rig["w_sh_l"], rig["w_sh_r"]
    down["shoulder"] += (sh_m[:, None] * (-0.0062 * sh_vec)
                         + carry_l[:, None] * np.array([-0.0055, -0.0028, 0.0022])
                         + carry_r[:, None] * np.array([0.0055, -0.0028, 0.0022]))
    up["shoulder"] += (sh_m[:, None] * (0.0115 * sh_vec)
                       + carry_l[:, None] * np.array([0.0110, 0.0048, -0.0028])
                       + carry_r[:, None] * np.array([-0.0110, 0.0048, -0.0028]))

    # 2) chest & 3) back
    chest_m = ss(1.07, 1.14, y) * (1.0 - ss(1.26, 1.32, y)) * is_torso
    down["chest"] += (chest_m * front)[:, None] * (-0.042 * vz) + chest_m[:, None] * (-0.032 * vx)
    up["chest"] += (chest_m * front)[:, None] * (0.058 * vz + np.array([0.0, 0.004, 0.0])) + chest_m[:, None] * (0.050 * vx)

    back_m = ss(1.03, 1.13, y) * (1.0 - ss(1.27, 1.33, y)) * is_torso
    lat_flare = 0.65 + 0.48 * ss(0.05, 0.12, np.abs(dx))
    down["back"] += (back_m * (1.0 - front))[:, None] * (-0.038 * vz) + back_m[:, None] * (-0.032 * vx)
    up["back"] += (back_m * (1.0 - front) * lat_flare)[:, None] * (0.068 * vz) + (back_m * lat_flare)[:, None] * (0.064 * vx)

    # 4) abs
    belly_m = ss(0.91, 0.99, y) * (1.0 - ss(1.08, 1.16, y)) * is_torso
    waist_side = ss(0.045, 0.085, np.abs(dx))
    front_abs = ss(0.04, 0.085, dz) * (1.0 - ss(0.055, 0.095, np.abs(dx)))
    down["abs"] += belly_m[:, None] * (0.028 * vx) + (belly_m * front_abs)[:, None] * np.array([0.0, 0.0, 0.0038])
    up["abs"] += (belly_m * waist_side)[:, None] * (-0.060 * vx) + (belly_m * front_abs)[:, None] * np.array([0.0, 0.0, -0.0032])

    # 5) biceps & triceps (위팔 변화 <= 11.5% 엄수)
    def add_arm_morph(t_u, v_u, t_f, v_f, mask_arm, h_frz):
        shaft = ss(0.18, 0.40, t_u) * (1.0 - ss(0.80, 0.98, t_u))
        ru = np.linalg.norm(v_u, axis=1)
        f_share = ss(-0.35, 0.35, v_u[:, 2] / np.maximum(ru, 1e-6))
        fore = ss(0.05, 0.35, t_f) * (1.0 - ss(0.65, 0.92, t_f)) * h_frz
        u_w = mask_arm * shaft * h_frz
        for g, share in (("biceps", f_share), ("triceps", 1.0 - f_share)):
            w_u = u_w * share
            w_f = mask_arm * fore * share
            down[g] += w_u[:, None] * (-0.046 * v_u) + w_f[:, None] * (-0.032 * v_f)
            up[g] += w_u[:, None] * (0.050 * v_u) + w_f[:, None] * (0.035 * v_f)

    add_arm_morph(t_ul, vec_ul, t_fl, vec_fl, is_arm_l.astype(np.float64), hand_freeze_l)
    add_arm_morph(t_ur, vec_ur, t_fr, vec_fr, is_arm_r.astype(np.float64), hand_freeze_r)

    # 6) legs: 종아리 정면 외곽이 각지지 않도록 완만한 종형 곡선 + 뒤쪽 볼륨 위주
    leg_m = ss(0.15, 0.24, y) * (1.0 - ss(0.85, 0.94, y)) * is_torso * crotch_freeze
    thigh_m = ss(0.47, 0.60, y) * (1.0 - ss(0.85, 0.94, y))
    # 완만하고 긴 종아리 곡선 (y 0.16..0.46) + 앞쪽/옆쪽 과도한 각짐 제거
    calf_curve = ss(0.15, 0.28, y) * (1.0 - ss(0.32, 0.48, y))
    calf_smooth_dir = 0.32 + 0.68 * ss(0.15, -0.45, vn[:, 2])  # 뒤쪽·안쪽 위주 매끈한 종아리
    calf_m = calf_curve * calf_smooth_dir
    quad_front = 1.0 + 0.24 * ss(-0.1, 0.5, vn[:, 2])
    down["legs"] += (leg_m * (0.048 * thigh_m + 0.032 * calf_m))[:, None] * (-v_leg)
    up["legs"] += (leg_m * (0.064 * thigh_m * quad_front + 0.044 * calf_m))[:, None] * v_leg

    for d in (down, up):
        for g in GROUPS:
            arr = d[g] * (face_freeze * foot_freeze)[:, None]
            passes = 7 if g == "legs" else 4
            arr = laplacian_smooth_vec(arr, adj, deg, passes=passes, lam=0.45)
            arr[head_mask] = 0.0
            arr[hand_hard] = 0.0
            arr[y < 0.085] = 0.0
            d[g] = arr

    # ── 자세(posture) & 쉬기(rest): 머리 강체 보장 ──
    head_pivot = np.asarray(lm["head_pivot"], dtype=np.float64)
    head_blend = np.where(head_mask, 1.0, ss(1.295, 1.350, v_raw[:, 1]))

    def make_posture_delta(
        torso_dx: float, torso_dy: float, torso_dz: float,
        sh_dy: float, sh_dz: float, sh_dx_out: float,
        chest_dz: float, spine_pitch_deg: float,
        head_deg: float, head_offset: np.ndarray,
    ):
        spine_w = ss(0.86, 1.27, y) * (1.0 - head_blend)
        spine_pivot = np.array([0.0, 0.90, 0.015])
        p_sp = rodrigues_points(v_posed, spine_pivot, np.array([1.0, 0.0, 0.0]), np.radians(spine_pitch_deg) * spine_w)
        p_sp[:, 0] += torso_dx * spine_w
        p_sp[:, 1] += torso_dy * spine_w
        p_sp[:, 2] += torso_dz * spine_w

        chest_p = ss(1.07, 1.19, y) * (1.0 - ss(1.28, 1.34, y)) * front * is_torso
        p_sp[:, 2] += chest_dz * chest_p

        sh_band = np.maximum(rig["w_sh_l"], rig["w_sh_r"])
        sh_zone = np.clip(sh_band + ss(1.19, 1.27, y) * (1.0 - head_blend) * ss(0.06, 0.14, np.abs(x)) * is_torso, 0.0, 1.0)
        p_sp[:, 1] += sh_dy * sh_zone
        p_sp[:, 2] += sh_dz * sh_zone
        p_sp[:, 0] += np.sign(x) * sh_dx_out * sh_zone

        p_head_rigid = rodrigues_points(v_posed, head_pivot, np.array([1.0, 0.0, 0.0]), math.radians(head_deg)) + head_offset[None, :]
        p_out = p_sp * (1.0 - head_blend[:, None]) + p_head_rigid * head_blend[:, None]
        neck_smooth_w = np.where(head_mask | (y < 1.17), 0.0, 4.0 * head_blend * (1.0 - head_blend))
        d_raw = p_out - v_posed
        d_sm = laplacian_smooth_vec(d_raw, adj, deg, passes=3, lam=0.45)
        d_out = d_raw * (1.0 - neck_smooth_w[:, None]) + d_sm * neck_smooth_w[:, None]
        d_out[head_mask] = (p_head_rigid - v_posed)[head_mask]
        d_out[y < 0.085] = 0.0
        return d_out

    head_slouch_deg = 6.8
    head_slouch_offset = np.array([0.0, -0.008, 0.016], dtype=np.float64)
    posture_slouch_delta = make_posture_delta(
        0.0, -0.005, 0.006, -0.0085, 0.015, -0.006, -0.006, 3.0,
        head_slouch_deg, head_slouch_offset,
    )

    head_tall_deg = -3.5
    head_tall_offset = np.array([0.0, 0.008, -0.008], dtype=np.float64)
    posture_tall_delta = make_posture_delta(
        0.0, 0.007, -0.004, 0.006, -0.012, 0.007, 0.009, -2.6,
        head_tall_deg, head_tall_offset,
    )

    head_rest_deg = 3.8
    head_rest_offset = np.array([0.0, -0.005, 0.008], dtype=np.float64)
    rest_delta = make_posture_delta(
        0.0, -0.005, 0.003, -0.010, 0.008, -0.003, -0.003, 1.6,
        head_rest_deg, head_rest_offset,
    )

    posture_info = {
        "head_mask": head_mask,
        "head_pivot": head_pivot,
        "posture_slouch_delta": posture_slouch_delta,
        "posture_tall_delta": posture_tall_delta,
        "rest_delta": rest_delta,
        "head_slouch_offset": head_slouch_offset,
        "head_slouch_deg": head_slouch_deg,
        "head_tall_offset": head_tall_offset,
        "head_tall_deg": head_tall_deg,
        "head_rest_offset": head_rest_offset,
        "head_rest_deg": head_rest_deg,
    }
    return down, up, posture_info


# ─────────────────────────────────────────────────────────────────────────────
# 3. 메시 절단·천 막(taut cloth) 공통 모듈
# ─────────────────────────────────────────────────────────────────────────────
def _split_at(w: csr_matrix, f: np.ndarray, tris: np.ndarray, level: float):
    d = f - level
    edges = np.unique(np.sort(np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1), axis=0)
    a, b = edges[:, 0], edges[:, 1]
    cross = d[a] * d[b] < 0
    a, b = a[cross], b[cross]
    if len(a) == 0:
        return w, f, tris
    t = d[a] / (d[a] - d[b])
    w = w.tolil()
    f = f.copy()
    snapped = np.zeros(len(f), dtype=bool)
    near = np.minimum(t, 1.0 - t)
    base = w.tocsr()
    for i in np.argsort(near):
        if near[i] > 0.14:
            break
        v = a[i] if t[i] < 0.5 else b[i]
        if snapped[v] or snapped[a[i]] or snapped[b[i]]:
            continue
        w[v] = base[a[i]] * (1.0 - t[i]) + base[b[i]] * t[i]
        f[v] = level
        snapped[v] = True
    w = w.tocsr()
    d = f - level
    cross = d[a] * d[b] < 0
    a, b = a[cross], b[cross]
    if len(a) == 0:
        return w, f, tris
    t = d[a] / (d[a] - d[b])
    new_w = diags(1.0 - t) @ w[a] + diags(t) @ w[b]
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


def _compact(w: csr_matrix, f: np.ndarray, tris: np.ndarray):
    used = np.unique(tris)
    remap = np.full(len(f), -1, dtype=np.int64)
    remap[used] = np.arange(len(used), dtype=np.int64)
    return w[used], f[used], remap[tris]


def _cloth_smoothing_step(m: int, tris: np.ndarray):
    edge = np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])
    key = np.sort(edge, axis=1)
    _, inv, cnt = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    rim_edges = edge[cnt[inv.ravel()] == 1]
    rim = np.unique(rim_edges)
    on_rim = np.zeros(m, dtype=bool)
    on_rim[rim] = True

    r_in, c_in = np.r_[edge[:, 0], edge[:, 1]], np.r_[edge[:, 1], edge[:, 0]]
    keep = ~on_rim[r_in]
    r = np.r_[r_in[keep], rim_edges[:, 0], rim_edges[:, 1]]
    c = np.r_[c_in[keep], rim_edges[:, 1], rim_edges[:, 0]]
    a = csr_matrix((np.ones(len(r)), (r, c)), shape=(m, m))
    a.data[:] = 1.0
    a = diags(1.0 / np.maximum(np.asarray(a.sum(axis=1)).ravel(), 1.0)) @ a
    step = 0.5 * identity(m) + 0.5 * a
    return step, rim, rim_edges, on_rim


def _apply_tuck_outside_skin(
    outer: np.ndarray,
    ns: np.ndarray,
    t: np.ndarray,
    rim: np.ndarray,
    rim_edges: np.ndarray,
    tuck_inset: float = 0.0022,
):
    """끝단 두께를 만들되 안쪽 접힘(tuck) 정점도 피부 밖(+3.5mm 이상)에 머물도록 outer에서 안쪽으로만 접는다."""
    m = len(outer)
    k = len(rim)
    loc = np.full(m, -1, dtype=np.int64)
    loc[rim] = np.arange(k, dtype=np.int64)
    ea, eb = loc[rim_edges[:, 0]], loc[rim_edges[:, 1]]
    hem_top, tuck = m, m + k
    side = np.vstack([
        np.column_stack([eb + hem_top, ea + hem_top, ea + tuck]),
        np.column_stack([eb + hem_top, ea + tuck, eb + tuck]),
    ])
    pos = np.vstack([outer, outer[rim], outer[rim] - ns[rim] * tuck_inset])
    all_t = np.vstack([t, side]).astype(np.int32)
    return pos, all_t


def _project_deltas_to_cloth(
    w_mat: csr_matrix,
    step: csr_matrix,
    ns: np.ndarray,
    rim: np.ndarray,
    body_deltas: dict[str, np.ndarray],
    extra_deltas: list[np.ndarray],
):
    def smooth(v, passes):
        for _ in range(passes):
            v = step @ v
        return v

    def calc_delta(d_body: np.ndarray, sm_passes: int = 3) -> np.ndarray:
        db = w_mat @ d_body
        dc = smooth(db, sm_passes)
        short = np.maximum(np.sum((db - dc) * ns, axis=1), 0.0)
        d_outer = dc + ns * np.maximum(smooth(short, 4), short)[:, None]
        return np.vstack([d_outer, d_outer[rim], d_outer[rim]])

    out_dict = {q: calc_delta(d, 3) for q, d in body_deltas.items()}
    out_extra = [calc_delta(d, 1) for d in extra_deltas]
    return out_dict, out_extra


# ─────────────────────────────────────────────────────────────────────────────
# 4. 무릎 위 짙은 갈색 레깅스 (leggings_cloth)
# ─────────────────────────────────────────────────────────────────────────────
def build_leggings_cloth(
    v_posed: np.ndarray,
    faces: np.ndarray,
    rig: dict,
    down: dict[str, np.ndarray],
    up: dict[str, np.ndarray],
    posture_info: dict,
):
    n = len(v_posed)
    x, y, z = v_posed[:, 0], v_posed[:, 1], v_posed[:, 2]

    arm_mask = (rig["w_sh_l"] > 0.35) | (rig["w_sh_r"] > 0.35)
    y_top = 0.972
    y_bot = 0.524
    f_leg = np.minimum(y_top - y, y - y_bot)
    f_leg = np.where(arm_mask, -0.20, f_leg)

    cand = faces[(f_leg[faces].max(axis=1) > -0.025) & (~arm_mask[faces].any(axis=1))]
    w, f, t = _compact(identity(n, format="csr"), f_leg, cand)
    w, f, t = _split_at(w, f, t, 0.0)
    t = t[f[t].min(axis=1) >= -1e-9]
    t = t[f[t].max(axis=1) > 1e-9]
    w, f, t = _compact(w, f, t)
    m = len(f)
    base = w @ v_posed

    step, rim, rim_edges, on_rim = _cloth_smoothing_step(m, t)

    def smooth(v, k):
        for _ in range(k):
            v = step @ v
        return v

    nb = compute_vertex_normals(base, t)
    ns = smooth(nb, 24)
    ns /= np.maximum(np.linalg.norm(ns, axis=1, keepdims=True), 1e-12)

    bx, by, bz = base[:, 0], base[:, 1], base[:, 2]
    # 모든 피부 정점이 레깅스(+tuck) 대비 최소 +3.5mm 이상 안쪽에 있도록 여유 확대
    inner_thigh = (1.0 - ss(0.015, 0.042, np.abs(bx))) * ss(0.61, 0.73, by) * (1.0 - ss(0.77, 0.85, by))
    clear_leg = 0.0056 - 0.0012 * inner_thigh
    waist_band = ss(0.932, 0.944, by) * 0.0012
    hem_cuff = (1.0 - ss(y_bot + 0.002, y_bot + 0.016, by)) * 0.0010
    crotch_smooth_w = (1.0 - ss(0.025, 0.055, np.abs(bx))) * ss(0.70, 0.78, by) * (1.0 - ss(0.85, 0.90, by)) * ss(0.01, 0.06, bz)

    leg_b_idx = np.where((~arm_mask) & (y > 0.45) & (y < 1.04))[0]
    body_n_leg = compute_vertex_normals(v_posed, faces)[leg_b_idx]
    tree_leg = cKDTree(v_posed[leg_b_idx])

    def lift(v):
        _, near = tree_leg.query(v, k=4)
        h = np.einsum("ijk,ijk->ij", v[:, None] - v_posed[leg_b_idx][near], body_n_leg[near]).max(axis=1)
        return np.clip(clear_leg - h, 0.0, 0.004)

    taut = base + ns * clear_leg[:, None]
    for _ in range(90):
        moved = step @ taut
        along = np.sum((moved - taut) * ns, axis=1)[:, None] * ns
        taut = np.where(on_rim[:, None], taut + along * 0.65, np.where((crotch_smooth_w > 0.2)[:, None], moved, 0.65 * taut + 0.35 * moved))
        taut = taut + ns * lift(taut)[:, None]

    left_m = bx > 0.002
    right_m = bx < -0.002
    taut[left_m, 0] = np.maximum(taut[left_m, 0], 0.0035)
    taut[right_m, 0] = np.minimum(taut[right_m, 0], -0.0035)
    taut = taut + ns * lift(taut)[:, None]

    ns = smooth(compute_vertex_normals(taut, t), 6)
    ns /= np.maximum(np.linalg.norm(ns, axis=1, keepdims=True), 1e-12)
    outer = taut + ns * (waist_band + hem_cuff)[:, None]

    # tuck은 outer에서 1.6mm만 안쪽으로 접어 피부 바깥 +3.8mm 이상 유지!
    pos, all_t = _apply_tuck_outside_skin(outer, ns, t, rim, rim_edges, tuck_inset=0.0016)
    norm = compute_vertex_normals(pos, all_t)
    uv = np.column_stack([(pos[:, 0] + 0.20) * 2.2, (pos[:, 1] - 0.50) * 2.0 + pos[:, 2] * 0.5])

    espresso_lin = srgb_to_linear((79, 58, 48))
    colors = np.tile(espresso_lin, (len(pos), 1)).astype(np.float32)
    ao = compute_vertex_ao(pos, all_t, norm)
    ao[m:] *= 0.78

    d_down_c, (d_slouch_c, d_tall_c, d_rest_c) = _project_deltas_to_cloth(
        w, step, ns, rim, down,
        [posture_info["posture_slouch_delta"], posture_info["posture_tall_delta"], posture_info["rest_delta"]],
    )
    d_up_c, _ = _project_deltas_to_cloth(w, step, ns, rim, up, [])

    d_min, _ = tree_leg.query(pos[:m])
    return {
        "pos": pos.astype(np.float32),
        "tris": all_t.astype(np.int32),
        "norm": norm.astype(np.float32),
        "uv": uv.astype(np.float32),
        "colors": colors,
        "ao": ao.astype(np.float32),
        "morphs_down": np.stack([d_down_c[g] for g in GROUPS], axis=0).astype(np.float32),
        "morphs_up": np.stack([d_up_c[g] for g in GROUPS], axis=0).astype(np.float32),
        "posture_slouch_delta": d_slouch_c.astype(np.float32),
        "posture_tall_delta": d_tall_c.astype(np.float32),
        "rest_delta": d_rest_c.astype(np.float32),
        "f_all": f_leg,
        "m_outer": m,
        "outer_norm": ns,
        "min_gap_mm": float(d_min.min()) * 1000.0,
    }


# ─────────────────────────────────────────────────────────────────────────────
# 5. 벽돌색 반팔 윗옷 (top_cloth)
# ─────────────────────────────────────────────────────────────────────────────
def build_top_cloth(
    v_posed: np.ndarray,
    faces: np.ndarray,
    rig: dict,
    down: dict[str, np.ndarray],
    up: dict[str, np.ndarray],
    posture_info: dict,
    leggings_cloth: dict,
):
    n = len(v_posed)
    x, y, z = v_posed[:, 0], v_posed[:, 1], v_posed[:, 2]

    # 업데이트된 proportion.py Y(+1.5cm)에 맞춘 넥라인·밑단·소매
    neck_r = np.sqrt((x / 0.068) ** 2 + ((z - 0.015) / 0.072) ** 2)
    front_dip = 0.032 * ss(0.0, 0.075, z) * np.exp(-((x / 0.055) ** 2))
    neck_cut_y = 1.290 - front_dip + 0.014 * np.clip(neck_r - 0.7, 0.0, 1.0)
    f_neck = neck_cut_y - y

    hem_y = 0.890 - 0.008 * np.exp(-((x / 0.08) ** 2))
    f_hem = y - hem_y

    _, _, tu_l_raw, _ = seg_dist_proj(v_posed, rig["S_L"], rig["E_L"])
    _, _, tu_r_raw, _ = seg_dist_proj(v_posed, rig["S_R"], rig["E_R"])
    sleeve_end = 0.43
    f_sl_l = (sleeve_end - tu_l_raw) * 0.22
    f_sl_r = (sleeve_end - tu_r_raw) * 0.22

    w_sl_l = rig["w_sh_l"] * ss(0.02, 0.16, tu_l_raw)
    w_sl_r = rig["w_sh_r"] * ss(0.02, 0.16, tu_r_raw)
    f_bottom_l = f_hem * (1.0 - w_sl_l) + f_sl_l * w_sl_l
    f_bottom_r = f_hem * (1.0 - w_sl_r) + f_sl_r * w_sl_r
    f_bottom = np.where(x >= 0, f_bottom_l, f_bottom_r)
    f_top = np.minimum(f_neck, f_bottom)

    cand = faces[(f_top[faces].max(axis=1) > -0.025) & (y[faces].min(axis=1) > 0.81) & (y[faces].max(axis=1) < 1.35)]
    w, f, t = _compact(identity(n, format="csr"), f_top, cand)
    w, f, t = _split_at(w, f, t, 0.0)
    t = t[f[t].min(axis=1) >= -1e-9]
    t = t[f[t].max(axis=1) > 1e-9]
    w, f, t = _compact(w, f, t)
    m = len(f)
    base = w @ v_posed

    step, rim, rim_edges, on_rim = _cloth_smoothing_step(m, t)

    def smooth(v, k):
        for _ in range(k):
            v = step @ v
        return v

    nb = compute_vertex_normals(base, t)
    ns = smooth(nb, 45)
    ns /= np.maximum(np.linalg.norm(ns, axis=1, keepdims=True), 1e-12)

    bx, by, bz = base[:, 0], base[:, 1], base[:, 2]
    arm_mask_body = (rig["w_sh_l"] > 0.50) | (rig["w_sh_r"] > 0.50)
    arm_cloth_mask = (w @ arm_mask_body.astype(np.float64)) > 0.5

    torso_b_idx = np.where((~arm_mask_body) & (y > 0.83) & (y < 1.34))[0]
    arm_b_idx = np.where(arm_mask_body & (y > 0.96) & (y < 1.32))[0]
    body_n_all = compute_vertex_normals(v_posed, faces)
    tree_torso = cKDTree(v_posed[torso_b_idx])
    tree_arm = cKDTree(v_posed[arm_b_idx])

    m_leg_out = leggings_cloth["m_outer"]
    leg_out_pos = leggings_cloth["pos"][:m_leg_out].astype(np.float64)
    leg_out_norm = leggings_cloth["outer_norm"].astype(np.float64)
    tree_leggings = cKDTree(leg_out_pos)

    # 넉넉한 핏 + 모든 피부(목선·겨드랑이·소매끝·가슴·허리) 대비 최소 +6.5mm 이상 확보
    waist_flare = ss(1.17, 0.90, by)
    waist_pinch_fill = np.exp(-(((by - 1.02) / 0.075) ** 2)) * ss(0.035, 0.085, np.abs(bx))
    clear_target = np.where(
        arm_cloth_mask,
        0.0105,
        0.0090 + 0.0115 * waist_flare + 0.0110 * waist_pinch_fill,
    )
    neck_near = ss(1.23, 1.29, by) * (1.0 - ss(0.05, 0.11, np.abs(bx)))
    clear_target = clear_target * (1.0 - 0.30 * neck_near) + 0.0068 * (0.30 * neck_near)

    def lift(v):
        out_push = np.zeros(m, dtype=np.float64)
        for mask, idx_arr, tr in ((~arm_cloth_mask, torso_b_idx, tree_torso), (arm_cloth_mask, arm_b_idx, tree_arm)):
            if not mask.any():
                continue
            pts = v[mask]
            d_n, near = tr.query(pts, k=4)
            h = np.einsum("ijk,ijk->ij", pts[:, None] - v_posed[idx_arr][near], body_n_all[idx_arr][near]).max(axis=1)
            # 이미 표면에서 25mm 이상 벗어난 경우 반대쪽 법선 오판으로 무한 팽창 방지
            push = np.where(d_n[:, 0] < 0.025, np.clip(clear_target[mask] - h, 0.0, 0.005), 0.0)
            out_push[mask] = push
        leg_zone = (~arm_cloth_mask) & (by < 0.990)
        if leg_zone.any():
            pts_l = v[leg_zone]
            d_nl, near_l = tree_leggings.query(pts_l, k=4)
            h_l = np.einsum("ijk,ijk->ij", pts_l[:, None] - leg_out_pos[near_l], leg_out_norm[near_l]).max(axis=1)
            req_l = np.where(d_nl[:, 0] < 0.025, np.clip(0.0045 - h_l, 0.0, 0.005), 0.0)
            out_push[leg_zone] = np.maximum(out_push[leg_zone], req_l)
        return out_push

    taut = base + ns * clear_target[:, None]
    bust_bridge = (1.0 - ss(0.045, 0.095, np.abs(bx))) * ss(1.07, 1.13, by) * (1.0 - ss(1.21, 1.26, by)) * ss(0.03, 0.09, bz)
    waist_bridge = ss(0.89, 0.95, by) * (1.0 - ss(1.09, 1.15, by)) * (~arm_cloth_mask)
    for _ in range(28):
        moved = step @ taut
        w_br = np.clip(np.maximum(bust_bridge, 0.8 * waist_bridge), 0.0, 1.0)
        taut = np.where((w_br > 0.20)[:, None], (1.0 - 0.65 * w_br)[:, None] * taut + (0.65 * w_br)[:, None] * moved, taut)

    # 겨드랑이·소매 영역(|bx|>=0.09 또는 소매)은 접선 미끄러짐을 막고 법선(ns) 방향으로만 팽팽하게 당김
    lock_tangent = on_rim | arm_cloth_mask | (np.abs(bx) > 0.088)
    for _ in range(220):
        moved = step @ taut
        along = np.sum((moved - taut) * ns, axis=1)[:, None] * ns
        taut = np.where(lock_tangent[:, None], taut + along * 0.65, moved)
        taut = taut + ns * lift(taut)[:, None]
        # base 대비 과도한 이탈(>30mm) 원천 제한
        disp = taut - base
        d_len = np.linalg.norm(disp, axis=1)
        over = d_len > 0.030
        if over.any():
            taut[over] = base[over] + disp[over] * (0.030 / d_len[over, None])

    for _ in range(18):
        moved = step @ taut
        along = np.sum((moved - taut) * ns, axis=1)[:, None] * ns
        taut = np.where(lock_tangent[:, None], taut + along * 0.5, moved)
        taut = taut + ns * lift(taut)[:, None]

    ns = smooth(compute_vertex_normals(taut, t), 8)
    ns /= np.maximum(np.linalg.norm(ns, axis=1, keepdims=True), 1e-12)

    rim_dist = smooth(np.where(on_rim, 0.0, 1.0), 6)
    hem_ridge = 0.0014 * ss(0.65, 0.15, rim_dist) * (1.0 - 0.5 * ss(0.15, 0.0, rim_dist))

    fold_zone = ss(0.90, 0.96, by) * (1.0 - ss(1.12, 1.17, by)) * (~arm_cloth_mask)
    side_fold = ss(0.025, 0.085, np.abs(bx)) * ss(-0.02, 0.06, bz)
    phase = by * 110.0 + np.abs(bx) * 24.0
    wrinkle = 0.0022 * fold_zone * side_fold * np.sin(phase)

    outer = taut + ns * (hem_ridge + wrinkle)[:, None]
    # 겨드랑이 바깥 뾰족 뿔(법선 외향 스파이크) + 소매 끝 림 Y 처짐 꼭짓점 정돈 (안쪽 수축 0%)
    armpit_zone = (np.abs(bx) > 0.075) & (by > 1.04) & (~on_rim)
    for _ in range(10):
        moved_s = step @ outer
        diff = outer - moved_s
        out_n = np.sum(diff * ns, axis=1)
        spike_out = np.maximum(out_n - 0.0020, 0.0) * armpit_zone
        outer -= (0.72 * spike_out)[:, None] * ns
        dy = moved_s[:, 1] - outer[:, 1]
        y_pull = np.where((np.abs(bx) > 0.075) & (by > 1.04) & (dy > 0.0015), dy, 0.0)
        outer[:, 1] += 0.65 * y_pull
    # 소매 끝단 림(arm_cloth_mask & on_rim)의 Y 좌표를 원주 방향으로 24회 스무딩 + 처짐 하한 보정
    sl_rim = arm_cloth_mask & on_rim
    for _ in range(24):
        moved_y = (step @ outer[:, 1])
        outer[:, 1] = np.where(sl_rim, 0.45 * outer[:, 1] + 0.55 * moved_y, outer[:, 1])
    outer[sl_rim, 1] = np.maximum(outer[sl_rim, 1], 1.106)

    # tuck은 outer에서 2.2mm만 안쪽으로 접어 피부 바깥 +4.5mm 이상 유지!
    pos, all_t = _apply_tuck_outside_skin(outer, ns, t, rim, rim_edges, tuck_inset=0.0022)
    norm = compute_vertex_normals(pos, all_t)
    uv = np.column_stack([(pos[:, 0] + 0.30) * 1.6, (pos[:, 1] - 0.86) * 1.8 + pos[:, 2] * 0.4])

    brick_lin = srgb_to_linear((198, 114, 83))
    colors = np.tile(brick_lin, (len(pos), 1)).astype(np.float32)
    ao = compute_vertex_ao(pos, all_t, norm)
    ao[m:] *= 0.78

    d_down_c, (d_slouch_c, d_tall_c, d_rest_c) = _project_deltas_to_cloth(
        w, step, ns, rim, down,
        [posture_info["posture_slouch_delta"], posture_info["posture_tall_delta"], posture_info["rest_delta"]],
    )
    d_up_c, _ = _project_deltas_to_cloth(w, step, ns, rim, up, [])

    leg_overlap_outer = (~arm_cloth_mask) & (by < 0.990)
    if leg_overlap_outer.any():
        _, near_l = tree_leggings.query(outer[leg_overlap_outer])
        for leg_arr, top_arr in (
            (leggings_cloth["posture_slouch_delta"], d_slouch_c),
            (leggings_cloth["posture_tall_delta"], d_tall_c),
            (leggings_cloth["rest_delta"], d_rest_c),
        ):
            leg_d_near = leg_arr[near_l]
            diff_n = np.sum((leg_d_near - top_arr[:m][leg_overlap_outer]) * ns[leg_overlap_outer], axis=1)
            need = np.maximum(diff_n + 0.001, 0.0)
            top_arr[:m][leg_overlap_outer] += ns[leg_overlap_outer] * need[:, None]
            top_arr[m:m + len(rim)] = top_arr[:m][rim]
            top_arr[m + len(rim):] = top_arr[:m][rim]

    waist_damp = np.where((~arm_cloth_mask) & (by > 0.89) & (by < 1.10), 0.35, 1.0)
    d_up_c["abs"][:m] *= waist_damp[:, None]
    d_up_c["abs"][m:m + len(rim)] = d_up_c["abs"][rim]
    d_up_c["abs"][m + len(rim):] = d_up_c["abs"][rim]

    wave_w_outer = w @ rig["wave_arm_weights"]
    wave_w = np.concatenate([wave_w_outer, wave_w_outer[rim], wave_w_outer[rim]]).astype(np.float32)

    outer_pts = pos[:m]
    d_min_torso, _ = tree_torso.query(outer_pts[~arm_cloth_mask])
    d_min_arm, _ = tree_arm.query(outer_pts[arm_cloth_mask])
    min_gap_mm = min(float(d_min_torso.min()), float(d_min_arm.min())) * 1000.0

    return {
        "pos": pos.astype(np.float32),
        "tris": all_t.astype(np.int32),
        "norm": norm.astype(np.float32),
        "uv": uv.astype(np.float32),
        "colors": colors,
        "ao": ao.astype(np.float32),
        "morphs_down": np.stack([d_down_c[g] for g in GROUPS], axis=0).astype(np.float32),
        "morphs_up": np.stack([d_up_c[g] for g in GROUPS], axis=0).astype(np.float32),
        "posture_slouch_delta": d_slouch_c.astype(np.float32),
        "posture_tall_delta": d_tall_c.astype(np.float32),
        "rest_delta": d_rest_c.astype(np.float32),
        "wave_arm_weights": wave_w,
        "f_all": f_top,
        "min_gap_mm": min_gap_mm,
    }


# ─────────────────────────────────────────────────────────────────────────────
# 6. 상아색 운동화 (shoes): 발목·설포 +4mm 여유, 안쪽 색 밝음, 낮고 납작한 신발끈
# ─────────────────────────────────────────────────────────────────────────────
def build_single_sneaker(foot_pts: np.ndarray, is_left: bool):
    z_min_f = float(foot_pts[:, 2].min()) - 0.011
    z_max_f = float(foot_pts[:, 2].max()) + 0.014

    ank_pts = foot_pts[(foot_pts[:, 1] >= 0.078) & (foot_pts[:, 1] <= 0.115)]
    ank_cx = float(0.5 * (ank_pts[:, 0].min() + ank_pts[:, 0].max()))
    ank_cz = float(0.5 * (ank_pts[:, 2].min() + ank_pts[:, 2].max()))
    # 발목 칼라·안감 모두 피부에서 최소 +4.5mm 바깥에 위치
    ank_rx = float((ank_pts[:, 0].max() - ank_pts[:, 0].min()) * 0.5) + 0.0080
    ank_rz = float((ank_pts[:, 2].max() - ank_pts[:, 2].min()) * 0.5) + 0.0090

    sole_pts = foot_pts[foot_pts[:, 1] < 0.075]
    z_mid = 0.5 * (z_min_f + z_max_f)
    z_half = 0.5 * (z_max_f - z_min_f)

    n_z = 24
    zs = np.linspace(z_min_f, z_max_f, n_z)
    cx_arr = np.zeros(n_z)
    rx_arr = np.zeros(n_z)
    for i, zv in enumerate(zs):
        near = sole_pts[np.abs(sole_pts[:, 2] - zv) < 0.024]
        if len(near) == 0:
            near = sole_pts[np.argsort(np.abs(sole_pts[:, 2] - zv))[:15]]
        cx_arr[i] = 0.5 * (near[:, 0].min() + near[:, 0].max())
        rx_arr[i] = 0.5 * (near[:, 0].max() - near[:, 0].min()) + 0.0085
    for _ in range(5):
        cx_arr[1:-1] = 0.25 * cx_arr[:-2] + 0.5 * cx_arr[1:-1] + 0.25 * cx_arr[2:]
        rx_arr[1:-1] = 0.25 * rx_arr[:-2] + 0.5 * rx_arr[1:-1] + 0.25 * rx_arr[2:]
    rx_arr = np.maximum(rx_arr, 0.032)

    n_p = 44
    angs = np.linspace(0.0, 2.0 * math.pi, n_p, endpoint=False)
    ring_x = np.zeros(n_p)
    ring_z = np.zeros(n_p)
    for k, th in enumerate(angs):
        ct, st = math.cos(th), math.sin(th)
        r_super = (abs(ct) ** 2.05 + abs(st) ** 2.05) ** (-1.0 / 2.05)
        cz_k = z_mid + z_half * ct * r_super * 0.96
        cz_k = float(np.clip(cz_k, z_min_f, z_max_f))
        cx_k = float(np.interp(cz_k, zs, cx_arr))
        rx_k = float(np.interp(cz_k, zs, rx_arr))
        toe_widen = 1.0 + 0.14 * float(ss(0.65, 0.92, (cz_k - z_min_f) / (z_max_f - z_min_f)))
        ring_x[k] = cx_k + rx_k * toe_widen * st * r_super * 0.95
        ring_z[k] = cz_k

    rcx = float(ring_x.mean())
    rcz = float(ring_z.mean())

    def scale_ring(sc: float):
        return rcx + (ring_x - rcx) * sc, rcz + (ring_z - rcz) * sc

    verts, colors_list, tris = [], [], []
    ivory_upper = srgb_to_linear((240, 234, 222))
    ivory_sole = srgb_to_linear((224, 214, 200))
    ivory_liner = srgb_to_linear((234, 227, 214))

    def add_loop(px, py, pz, col):
        start = len(verts)
        for vx, vy, vz in zip(px, py, pz):
            verts.append([float(vx), float(vy), float(vz)])
            colors_list.append(col.tolist())
        return start

    def connect_loops(r0: int, r1: int, flip: bool = False):
        for k in range(n_p):
            k2 = (k + 1) % n_p
            if not flip:
                tris.append([r0 + k, r0 + k2, r1 + k2])
                tris.append([r0 + k, r1 + k2, r1 + k])
            else:
                tris.append([r0 + k, r1 + k2, r0 + k2])
                tris.append([r0 + k, r1 + k, r1 + k2])

    bot_c = len(verts)
    verts.append([rcx, 0.0, rcz])
    colors_list.append(ivory_sole.tolist())

    bx0, bz0 = scale_ring(1.00)
    r_bot = add_loop(bx0, np.zeros(n_p), bz0, ivory_sole)
    for k in range(n_p):
        k2 = (k + 1) % n_p
        tris.append([bot_c, r_bot + k, r_bot + k2])

    bx1, bz1 = scale_ring(1.03)
    r_s1 = add_loop(bx1, np.full(n_p, 0.003), bz1, ivory_sole)
    r_s2 = add_loop(bx1, np.full(n_p, 0.015), bz1, ivory_sole)
    gx, gz = scale_ring(0.97)
    r_grv = add_loop(gx, np.full(n_p, 0.0175), gz, ivory_sole)
    ux0, uz0 = scale_ring(1.00)
    r_u0 = add_loop(ux0, np.full(n_p, 0.020), uz0, ivory_upper)

    connect_loops(r_bot, r_s1, flip=True)
    connect_loops(r_s1, r_s2, flip=True)
    connect_loops(r_s2, r_grv, flip=True)
    connect_loops(r_grv, r_u0, flip=True)

    col_x = ank_cx + ank_rx * np.sin(angs)
    col_z = ank_cz + ank_rz * np.cos(angs)
    col_y = 0.084 + 0.007 * np.maximum(0.0, -np.cos(angs)) - 0.003 * np.maximum(0.0, np.cos(angs))

    prev_r = r_u0
    for frac in (0.25, 0.52, 0.78, 0.96):
        s_h = math.sin(frac * math.pi * 0.5)
        lx = ux0 * (1.0 - frac) + col_x * frac
        lz = uz0 * (1.0 - frac) + col_z * frac
        toe_puff = 0.016 * math.sin(frac * math.pi) * np.maximum(0.0, np.cos(angs)) ** 0.75
        heel_cup = 0.006 * math.sin(frac * math.pi) * np.maximum(0.0, -np.cos(angs))
        ly = 0.020 + (col_y - 0.020) * s_h + toe_puff + heel_cup
        r_lay = add_loop(lx, ly, lz, ivory_upper)
        connect_loops(prev_r, r_lay, flip=True)
        prev_r = r_lay

    # 발목 패드 칼라 + 안감 (피부 바깥으로 +4.5mm 이상 유지하고 어두운 안감 얼룩 방지)
    pad_out_x = ank_cx + (ank_rx + 0.0040) * np.sin(angs)
    pad_out_z = ank_cz + (ank_rz + 0.0040) * np.cos(angs)
    r_pad_out = add_loop(pad_out_x, col_y + 0.003, pad_out_z, ivory_upper)
    r_pad_top = add_loop(col_x, col_y + 0.006, col_z, ivory_upper)
    in_x = ank_cx + (ank_rx + 0.0005) * np.sin(angs)
    in_z = ank_cz + (ank_rz + 0.0005) * np.cos(angs)
    r_pad_in = add_loop(in_x, col_y - 0.014, in_z, ivory_upper)

    connect_loops(prev_r, r_pad_out, flip=True)
    connect_loops(r_pad_out, r_pad_top, flip=True)
    connect_loops(r_pad_top, r_pad_in, flip=True)

    # 발·발목 피부(y < 0.115) 침투 0건 & +4.5mm 이상 여유 보장 (안감 포함 전체 상단!)
    v_arr = np.array(verts, dtype=np.float64)
    foot_sub = foot_pts[foot_pts[:, 1] < 0.115]
    f_tree = cKDTree(foot_sub)
    foot_center = np.array([float(foot_sub[:, 0].mean()), 0.032, float(foot_sub[:, 2].mean())])
    for vi in range(r_u0, len(v_arr)):
        d_f, idx_f = f_tree.query(v_arr[vi])
        min_req = 0.0045 if vi >= r_pad_in else 0.0055
        if d_f < min_req:
            dir_out = v_arr[vi] - foot_sub[idx_f]
            ln = np.linalg.norm(dir_out)
            if ln > 1e-6:
                v_arr[vi] = foot_sub[idx_f] + (dir_out / ln) * min_req
            else:
                d_c = v_arr[vi] - foot_center
                v_arr[vi] += (d_c / max(np.linalg.norm(d_c), 1e-6)) * min_req

    # 설포(tongue): 발목 앞쪽 +5mm 앞에 위치하는 낮고 납작한 상아색 패드 (피부와 겹침 0%)
    def add_flat_pad(p0: np.ndarray, p1: np.ndarray, rad_x: float, rad_z: float, col: np.ndarray, n_seg: int = 7, n_rad: int = 12):
        axis = p1 - p0
        L = float(np.linalg.norm(axis))
        u = axis / max(L, 1e-12)
        b1 = np.array([1.0, 0.0, 0.0])
        b2 = np.cross(u, b1); b2 /= np.linalg.norm(b2)
        b1 = np.cross(b2, u); b1 /= np.linalg.norm(b1)
        new_v, new_c, new_t = [], [], []
        for si in range(n_seg + 1):
            t_s = si / n_seg
            c_pt = p0 + axis * t_s
            taper = math.sqrt(max(0.22, 1.0 - max(0.0, (abs(t_s - 0.5) - 0.34) / 0.18) ** 2))
            for ri in range(n_rad):
                ang = 2.0 * math.pi * (ri / n_rad)
                new_v.append(c_pt + (rad_x * taper * math.cos(ang)) * b1 + (rad_z * taper * math.sin(ang)) * b2)
                new_c.append(col)
        for si in range(n_seg):
            for ri in range(n_rad):
                r2 = (ri + 1) % n_rad
                i0, i1, i2, i3 = si * n_rad + ri, si * n_rad + r2, (si + 1) * n_rad + r2, (si + 1) * n_rad + ri
                new_t.append([i0, i2, i1])
                new_t.append([i0, i3, i2])
        c0_idx = len(new_v); new_v.append(p0); new_c.append(col)
        c1_idx = c0_idx + 1; new_v.append(p1); new_c.append(col)
        for ri in range(n_rad):
            r2 = (ri + 1) % n_rad
            new_t.append([c0_idx, ri, r2])
            last_row = n_seg * n_rad
            new_t.append([c1_idx, last_row + r2, last_row + ri])
        return np.array(new_v, dtype=np.float64), np.array(new_c, dtype=np.float64), np.array(new_t, dtype=np.int32)

    extra_v, extra_c, extra_t = [], [], []
    z_tongue_bot = ank_cz + ank_rz + 0.032
    z_tongue_top = ank_cz + ank_rz + 0.007  # 발목 앞쪽(+7mm 바깥)
    cx_t = float(np.interp(z_tongue_bot, zs, cx_arr))
    t_bot = np.array([cx_t, 0.064, z_tongue_bot])
    t_top = np.array([ank_cx, 0.088, z_tongue_top])
    tv, tc, tt = add_flat_pad(t_bot, t_top, rad_x=0.0135, rad_z=0.0036, col=ivory_upper)
    # 설포 정점도 발목 피부에서 +5.0mm 바깥 보장
    for vi in range(len(tv)):
        d_f, idx_f = f_tree.query(tv[vi])
        if d_f < 0.0050:
            tv[vi, 2] += (0.0050 - d_f) + 0.001
    extra_v.append(tv); extra_c.append(tc); extra_t.append(tt)

    # 입체 신발끈 3줄: 갑피 윗면(y > 0.032)만 샘플링해 발등에 0.9mm로 낮고 납작하게 밀착
    near_vamp_all = v_arr[r_u0:r_pad_top]
    near_vamp = near_vamp_all[near_vamp_all[:, 1] > 0.032]
    vamp_tree = cKDTree(near_vamp[:, [0, 2]])
    for z_frac in (0.48, 0.61, 0.74):
        zl = z_min_f + (z_max_f - z_min_f) * z_frac
        cx_l = float(np.interp(zl, zs, cx_arr))
        hw = 0.0140
        n_seg, n_rad = 10, 8
        lv, lc, lt = [], [], []
        for si in range(n_seg + 1):
            ts = si / n_seg
            xl = (cx_l - hw) + (2.0 * hw) * ts
            _, idx_v = vamp_tree.query([xl, zl], k=3)
            y_surf = float(near_vamp[idx_v, 1].mean())
            arch = 0.0011 * math.sin(ts * math.pi) - 0.0005 * (1.0 - math.sin(ts * math.pi))
            c_pt = np.array([xl, y_surf + arch, zl])
            r_y = 0.0011 * (0.65 + 0.35 * math.sin(ts * math.pi))
            r_z = 0.0022 * (0.72 + 0.28 * math.sin(ts * math.pi))
            for ri in range(n_rad):
                ang = 2.0 * math.pi * (ri / n_rad)
                lv.append(c_pt + np.array([0.0, r_y * math.sin(ang), r_z * math.cos(ang)]))
                lc.append(ivory_upper)
        for si in range(n_seg):
            for ri in range(n_rad):
                r2 = (ri + 1) % n_rad
                i0, i1, i2, i3 = si * n_rad + ri, si * n_rad + r2, (si + 1) * n_rad + r2, (si + 1) * n_rad + ri
                lt.append([i0, i1, i2])
                lt.append([i0, i2, i3])
        c0_idx = len(lv); lv.append([cx_l - hw, near_vamp[vamp_tree.query([cx_l - hw, zl])[1], 1] - 0.001, zl]); lc.append(ivory_upper)
        c1_idx = len(lv); lv.append([cx_l + hw, near_vamp[vamp_tree.query([cx_l + hw, zl])[1], 1] - 0.001, zl]); lc.append(ivory_upper)
        for ri in range(n_rad):
            r2 = (ri + 1) % n_rad
            lt.append([c0_idx, r2, ri])
            last_row = n_seg * n_rad
            lt.append([c1_idx, last_row + ri, last_row + r2])
        extra_v.append(np.array(lv, dtype=np.float64))
        extra_c.append(np.array(lc, dtype=np.float64))
        extra_t.append(np.array(lt, dtype=np.int32))

    all_v_list = [v_arr]
    all_c_list = [np.array(colors_list, dtype=np.float64)]
    all_t_list = [np.array(tris, dtype=np.int32)]
    cur_offset = len(v_arr)
    for ev, ec, et in zip(extra_v, extra_c, extra_t):
        all_v_list.append(ev)
        all_c_list.append(ec)
        all_t_list.append(et + cur_offset)
        cur_offset += len(ev)

    pos = np.vstack(all_v_list)
    cols = np.vstack(all_c_list)
    all_tris = np.vstack(all_t_list)

    f0 = all_tris[0]
    n0 = np.cross(pos[f0[1]] - pos[f0[0]], pos[f0[2]] - pos[f0[0]])
    if n0[1] > 0:
        all_tris[:len(tris)] = all_tris[:len(tris)][:, [0, 2, 1]]

    return pos, all_tris, cols


def build_shoes(v_posed: np.ndarray, faces: np.ndarray):
    foot_l = v_posed[(v_posed[:, 0] > 0.0) & (v_posed[:, 1] < 0.14)]
    foot_r = v_posed[(v_posed[:, 0] < 0.0) & (v_posed[:, 1] < 0.14)]

    p_l, t_l, c_l = build_single_sneaker(foot_l, is_left=True)
    p_r, t_r, c_r = build_single_sneaker(foot_r, is_left=False)

    pos = np.vstack([p_l, p_r])
    tris = np.vstack([t_l, t_r + len(p_l)]).astype(np.int32)
    colors = np.vstack([c_l, c_r]).astype(np.float32)
    norm = compute_vertex_normals(pos, tris)
    uv = np.column_stack([(pos[:, 0] + 0.2) * 3.0, pos[:, 2] * 3.0 + pos[:, 1]])
    # 발목 안쪽/설포가 어두운 얼룩처럼 보이지 않게 최소 AO 0.72 보장
    ao = compute_vertex_ao(pos, tris, norm, min_ao=0.72)

    zero_d = np.zeros_like(pos, dtype=np.float32)
    foot_chk = v_posed[v_posed[:, 1] < 0.076]
    tree_shoe = cKDTree(pos)
    d_f, _ = tree_shoe.query(foot_chk)
    min_gap_mm = float(d_f.min()) * 1000.0

    return {
        "pos": pos.astype(np.float32),
        "tris": tris,
        "norm": norm.astype(np.float32),
        "uv": uv.astype(np.float32),
        "colors": colors,
        "ao": ao.astype(np.float32),
        "morphs_down": np.zeros((len(GROUPS), len(pos), 3), dtype=np.float32),
        "morphs_up": np.zeros((len(GROUPS), len(pos), 3), dtype=np.float32),
        "posture_slouch_delta": zero_d,
        "posture_tall_delta": zero_d,
        "rest_delta": zero_d,
        "min_gap_mm": min_gap_mm,
    }


# ─────────────────────────────────────────────────────────────────────────────
# 7. 소품: 손목 아대(L/R), 아령(small/large), 3단 돌 받침(plinth_1/2/3)
# ─────────────────────────────────────────────────────────────────────────────
def build_wristband(
    v_posed: np.ndarray,
    rig: dict,
    down: dict[str, np.ndarray],
    up: dict[str, np.ndarray],
    posture_info: dict,
    is_left: bool,
):
    W = rig["W_L"] if is_left else rig["W_R"]
    E = rig["E_L"] if is_left else rig["E_R"]
    d_geo = rig["d_geo_lh"] if is_left else rig["d_geo_rh"]

    axis = W - E
    axis /= max(np.linalg.norm(axis), 1e-12)
    side_m = (v_posed[:, 0] > 0.14) if is_left else (v_posed[:, 0] < -0.14)
    wr_mask = side_m & (d_geo > 0.27) & (d_geo < 0.34)
    pts_w = v_posed[wr_mask]

    center = pts_w.mean(axis=0)
    rx_w = float(0.5 * (pts_w[:, 0].max() - pts_w[:, 0].min()))
    rz_w = float(0.5 * (pts_w[:, 2].max() - pts_w[:, 2].min()))
    rx_in, rz_in = rx_w + 0.0010, rz_w + 0.0010
    rx_out, rz_out = rx_w + 0.0058, rz_w + 0.0058
    half_h = 0.0175

    ref = np.array([0.0, 0.0, 1.0])
    b1 = np.cross(ref, axis); b1 /= np.linalg.norm(b1)
    b2 = np.cross(axis, b1); b2 /= np.linalg.norm(b2)

    brick = srgb_to_linear((198, 114, 83))
    ochre = srgb_to_linear((216, 162, 68))

    profile = [
        (-1.00, 0.00, brick),
        (1.00, 0.00, brick),
        (0.95, 0.78, brick),
        (0.45, 1.00, brick),
        (0.44, 1.00, ochre),
        (-0.44, 1.00, ochre),
        (-0.45, 1.00, brick),
        (-0.95, 0.78, brick),
    ]
    n_seg = 24
    verts, cols, tris = [], [], []
    for t_ax, s_rad, col in profile:
        c_pt = center + axis * (t_ax * half_h)
        rx_c = rx_in * (1.0 - s_rad) + rx_out * s_rad
        rz_c = rz_in * (1.0 - s_rad) + rz_out * s_rad
        for k in range(n_seg):
            ang = 2.0 * math.pi * (k / n_seg)
            verts.append(c_pt + (rx_c * math.cos(ang)) * b1 + (rz_c * math.sin(ang)) * b2)
            cols.append(col)

    m_rings = len(profile)
    for ri in range(m_rings):
        r2 = (ri + 1) % m_rings
        for k in range(n_seg):
            k2 = (k + 1) % n_seg
            i0, i1, i2, i3 = ri * n_seg + k, ri * n_seg + k2, r2 * n_seg + k2, r2 * n_seg + k
            tris.append([i0, i1, i2])
            tris.append([i0, i2, i3])

    pos = np.array(verts, dtype=np.float64)
    all_t = np.array(tris, dtype=np.int32)
    if trimesh.Trimesh(pos, all_t, process=False).volume < 0:
        all_t = all_t[:, [0, 2, 1]]

    norm = compute_vertex_normals(pos, all_t)
    uv = np.column_stack([np.tile(np.linspace(0, 1, n_seg, endpoint=False), m_rings), np.repeat(np.linspace(0, 1, m_rings), n_seg)])
    ao = compute_vertex_ao(pos, all_t, norm)

    tree_w = cKDTree(pts_w)
    wr_indices = np.where(wr_mask)[0]
    _, near = tree_w.query(pos, k=4)
    near_global = wr_indices[near]

    def follow_delta(d_body: np.ndarray) -> np.ndarray:
        return d_body[near_global].mean(axis=1).astype(np.float32)

    out = {
        "pos": pos.astype(np.float32),
        "tris": all_t,
        "norm": norm.astype(np.float32),
        "uv": uv.astype(np.float32),
        "colors": np.array(cols, dtype=np.float32),
        "ao": ao.astype(np.float32),
        "morphs_down": np.stack([follow_delta(down[g]) for g in GROUPS], axis=0),
        "morphs_up": np.stack([follow_delta(up[g]) for g in GROUPS], axis=0),
        "posture_slouch_delta": follow_delta(posture_info["posture_slouch_delta"]),
        "posture_tall_delta": follow_delta(posture_info["posture_tall_delta"]),
        "rest_delta": follow_delta(posture_info["rest_delta"]),
    }
    if is_left:
        out["wave_arm_weights"] = np.ones(len(pos), dtype=np.float32)
    return out


def build_dumbbell(is_large: bool):
    r_plate = 0.044 if is_large else 0.036
    t_plate = 0.028 if is_large else 0.021
    r_handle = 0.0128 if is_large else 0.0118
    half_span = 0.082 if is_large else 0.072

    plate_col = srgb_to_linear((138, 96, 72))
    handle_col = srgb_to_linear((122, 83, 61))

    n_seg = 24
    angs = np.linspace(0.0, 2.0 * math.pi, n_seg, endpoint=False)
    hex_mod = 1.0 + 0.032 * np.cos(6.0 * angs)

    z_in = half_span - t_plate
    z_out = half_span
    cham = 0.0055

    rings = [
        (-z_out, r_plate * 0.65, plate_col, True),
        (-z_out + cham, r_plate, plate_col, True),
        (-z_in - cham, r_plate, plate_col, True),
        (-z_in, r_plate * 0.85, plate_col, True),
        (-z_in, r_handle * 1.15, handle_col, False),
        (-z_in + 0.004, r_handle, handle_col, False),
        (z_in - 0.004, r_handle, handle_col, False),
        (z_in, r_handle * 1.15, handle_col, False),
        (z_in, r_plate * 0.85, plate_col, True),
        (z_in + cham, r_plate, plate_col, True),
        (z_out - cham, r_plate, plate_col, True),
        (z_out, r_plate * 0.65, plate_col, True),
    ]

    verts, cols, tris = [], [], []
    c_neg = len(verts); verts.append([0.0, 0.0, -z_out]); cols.append(plate_col)

    ring_starts = []
    for zv, rad, col, use_hex in rings:
        ring_starts.append(len(verts))
        for k, ang in enumerate(angs):
            r_k = rad * (hex_mod[k] if use_hex else 1.0)
            verts.append([r_k * math.cos(ang), r_k * math.sin(ang), zv])
            cols.append(col)

    c_pos = len(verts); verts.append([0.0, 0.0, z_out]); cols.append(plate_col)

    for k in range(n_seg):
        k2 = (k + 1) % n_seg
        tris.append([c_neg, ring_starts[0] + k2, ring_starts[0] + k])
        tris.append([c_pos, ring_starts[-1] + k, ring_starts[-1] + k2])

    for ri in range(len(rings) - 1):
        s0, s1 = ring_starts[ri], ring_starts[ri + 1]
        for k in range(n_seg):
            k2 = (k + 1) % n_seg
            tris.append([s0 + k, s0 + k2, s1 + k2])
            tris.append([s0 + k, s1 + k2, s1 + k])

    pos = np.array(verts, dtype=np.float64)
    all_t = np.array(tris, dtype=np.int32)
    if trimesh.Trimesh(pos, all_t, process=False).volume < 0:
        all_t = all_t[:, [0, 2, 1]]
    norm = compute_vertex_normals(pos, all_t)
    uv = np.column_stack([np.arctan2(pos[:, 1], pos[:, 0]) / (2.0 * math.pi) + 0.5, (pos[:, 2] + z_out) / (2.0 * z_out)])
    ao = compute_vertex_ao(pos, all_t, norm)

    return {
        "pos": pos.astype(np.float32),
        "tris": all_t,
        "norm": norm.astype(np.float32),
        "uv": uv.astype(np.float32),
        "colors": np.array(cols, dtype=np.float32),
        "ao": ao.astype(np.float32),
        "radius": float(r_plate),
    }


def build_plinth(stage: int):
    n_seg = 64
    angs = np.linspace(0.0, 2.0 * math.pi, n_seg, endpoint=False)
    stone_w = np.array([1.0, 1.0, 1.0], dtype=np.float64)
    brick = srgb_to_linear((196, 107, 76))
    ochre = srgb_to_linear((210, 154, 66))

    if stage == 1:
        R = 0.285
        profile = [
            (0.000, R - 0.010, stone_w),
            (-0.008, R, stone_w),
            (-0.068, R, stone_w),
            (-0.075, R - 0.008, stone_w),
        ]
    elif stage == 2:
        R = 0.305
        profile = [
            (0.000, R - 0.010, stone_w),
            (-0.007, R, stone_w),
            (-0.022, R, stone_w),
            (-0.025, R - 0.005, stone_w),
            (-0.028, R, stone_w),
            (-0.044, R, stone_w),
            (-0.047, R - 0.005, stone_w),
            (-0.050, R, stone_w),
            (-0.068, R, stone_w),
            (-0.075, R - 0.008, stone_w),
        ]
    else:
        R_top = 0.282
        R_mid = 0.304
        R_bot = 0.335
        profile = [
            (0.000, R_top - 0.010, stone_w),
            (-0.006, R_top, stone_w),
            (-0.021, R_top, stone_w),
            (-0.022, R_top, brick),
            (-0.024, R_mid - 0.003, brick),
            (-0.028, R_mid, brick),
            (-0.036, R_mid, brick),
            (-0.038, R_mid - 0.002, brick),
            (-0.039, R_mid, ochre),
            (-0.042, R_bot - 0.005, ochre),
            (-0.046, R_bot, ochre),
            (-0.069, R_bot, ochre),
            (-0.075, R_bot - 0.008, ochre),
        ]

    verts, cols, tris = [], [], []
    top_c = len(verts); verts.append([0.0, 0.0, 0.0]); cols.append(stone_w)

    ring_starts = []
    for yv, rad, col in profile:
        ring_starts.append(len(verts))
        for ang in angs:
            verts.append([rad * math.cos(ang), yv, rad * math.sin(ang)])
            cols.append(col)

    bot_c = len(verts); verts.append([0.0, -0.075, 0.0]); cols.append(profile[-1][2])

    for k in range(n_seg):
        k2 = (k + 1) % n_seg
        tris.append([top_c, ring_starts[0] + k2, ring_starts[0] + k])
        tris.append([bot_c, ring_starts[-1] + k, ring_starts[-1] + k2])

    for ri in range(len(profile) - 1):
        s0, s1 = ring_starts[ri], ring_starts[ri + 1]
        for k in range(n_seg):
            k2 = (k + 1) % n_seg
            tris.append([s0 + k, s0 + k2, s1 + k2])
            tris.append([s0 + k, s1 + k2, s1 + k])

    pos = np.array(verts, dtype=np.float64)
    all_t = np.array(tris, dtype=np.int32)
    if trimesh.Trimesh(pos, all_t, process=False).volume < 0:
        all_t = all_t[:, [0, 2, 1]]
    norm = compute_vertex_normals(pos, all_t)
    uv = np.column_stack([(pos[:, 0] + 0.35) * 1.4, (pos[:, 2] + 0.35) * 1.4])
    ao = compute_vertex_ao(pos, all_t, norm)

    return {
        "pos": pos.astype(np.float32),
        "tris": all_t,
        "norm": norm.astype(np.float32),
        "uv": uv.astype(np.float32),
        "colors": np.array(cols, dtype=np.float32),
        "ao": ao.astype(np.float32),
    }


# ─────────────────────────────────────────────────────────────────────────────
# 8. 검증 (main.ts checkPenetration 동일 공식 포함) & 저장
# ─────────────────────────────────────────────────────────────────────────────
def check_penetration_frontend_exact(
    s_pos: np.ndarray,
    s_norm: np.ndarray,
    vis_v_idx: np.ndarray,
    t_pos: np.ndarray,
    l_pos: np.ndarray,
    t_tris: np.ndarray,
    l_tris: np.ndarray,
):
    """labs/heroine/src/main.ts checkPenetration()과 동일한 외피 삼각형 평면 + 바리센트릭 투영 검증."""
    min_clear = 999.0
    pen = 0
    checked = 0
    s_vis = s_pos[vis_v_idx]
    sn_vis = s_norm[vis_v_idx]

    for c_pos, c_tris, y_min, y_max in ((t_pos, t_tris, 0.94, 1.32), (l_pos, l_tris, 0.52, 0.93)):
        c_norm = compute_vertex_normals(c_pos, c_tris)
        v0 = c_pos[c_tris[:, 0]]
        v1 = c_pos[c_tris[:, 1]]
        v2 = c_pos[c_tris[:, 2]]
        tc = (v0 + v1 + v2) / 3.0
        e1 = v1 - v0
        e2 = v2 - v0
        fn = np.cross(e1, e2)
        fn_len = np.linalg.norm(fn, axis=1, keepdims=True)
        fn = fn / np.maximum(fn_len, 1e-12)
        avg_cn = c_norm[c_tris[:, 0]] + c_norm[c_tris[:, 1]] + c_norm[c_tris[:, 2]]
        outer_m = (tc[:, 1] >= y_min) & (tc[:, 1] <= y_max) & (np.sum(fn * avg_cn, axis=1) >= 0.25)
        if not outer_m.any():
            continue

        tc_o = tc[outer_m]
        v0_o, e1_o, e2_o, fn_o = v0[outer_m], e1[outer_m], e2[outer_m], fn[outer_m]
        d00 = np.sum(e1_o * e1_o, axis=1)
        d01 = np.sum(e1_o * e2_o, axis=1)
        d11 = np.sum(e2_o * e2_o, axis=1)
        denom = d00 * d11 - d01 * d01

        skin_m = (s_vis[:, 1] >= y_min) & (s_vis[:, 1] <= y_max)
        sp_sub = s_vis[skin_m]
        sn_sub = sn_vis[skin_m]
        tr = cKDTree(tc_o)
        cand_list = tr.query_ball_point(sp_sub, r=0.022)
        for si, cands in enumerate(cand_list):
            if not cands:
                continue
            p = sp_sub[si]
            sn = sn_sub[si]
            for ti in cands:
                if abs(denom[ti]) < 1e-12:
                    continue
                if float(np.dot(sn, fn_o[ti])) < 0.45:
                    continue
                so = float(np.dot(p - v0_o[ti], fn_o[ti]))
                if abs(so) > 0.018:
                    continue
                q = p - so * fn_o[ti]
                v2p = q - v0_o[ti]
                d20 = float(np.dot(v2p, e1_o[ti]))
                d21 = float(np.dot(v2p, e2_o[ti]))
                vB = (d11[ti] * d20 - d01[ti] * d21) / denom[ti]
                wB = (d00[ti] * d21 - d01[ti] * d20) / denom[ti]
                uB = 1.0 - vB - wB
                if uB >= -0.02 and vB >= -0.02 and wB >= -0.02:
                    checked += 1
                    clr = -so * 1000.0
                    if clr < min_clear:
                        min_clear = clr
                    if clr < -0.2:
                        pen += 1

    return {
        "penetrated": pen > 0,
        "minClearanceMm": round(0.0 if min_clear > 900 else min_clear, 2),
        "penetratedCount": pen,
        "checkedVertices": checked,
    }


def verify_and_save(
    v_prop: np.ndarray,
    v_raw: np.ndarray,
    v_posed: np.ndarray,
    faces: np.ndarray,
    rig: dict,
    down: dict[str, np.ndarray],
    up: dict[str, np.ndarray],
    posture_info: dict,
    top_cloth: dict,
    leggings_cloth: dict,
    shoes: dict,
    wb_l: dict,
    wb_r: dict,
    db_small: dict,
    db_large: dict,
    plinths: dict[str, dict],
):
    p0 = v_posed + sum(down.values())
    p5 = v_posed
    p1 = v_posed + sum(up.values())

    arm_l_v = rig["w_sh_l"] > 0.50
    arm_l_tri = np.all(arm_l_v[faces], axis=1)
    mid_uarm_l = rig["S_L"] + 0.65 * (rig["E_L"] - rig["S_L"])
    ax_uarm_l = rig["E_L"] - rig["S_L"]
    ax_uarm_l /= np.linalg.norm(ax_uarm_l)

    c0_arm = measure_plane_circumference(p0, faces, mid_uarm_l, ax_uarm_l, arm_l_tri)
    c5_arm = measure_plane_circumference(p5, faces, mid_uarm_l, ax_uarm_l, arm_l_tri)
    c1_arm = measure_plane_circumference(p1, faces, mid_uarm_l, ax_uarm_l, arm_l_tri)
    arm_pct = (c1_arm - c0_arm) / max(c0_arm, 1e-6) * 100.0

    torso_tri = ~np.any((rig["w_sh_l"] > 0.35)[faces] | (rig["w_sh_r"] > 0.35)[faces], axis=1)
    tri_cx = v_posed[faces].mean(axis=1)
    l_thigh_tri = torso_tri & (tri_cx[:, 0] > 0.005)
    c0_th = measure_slice_circumference(p0, faces, 0.66, l_thigh_tri)
    c1_th = measure_slice_circumference(p1, faces, 0.66, l_thigh_tri)
    th_pct = (c1_th - c0_th) / max(c0_th, 1e-6) * 100.0

    print(f"[둘레 검증] 위팔 0.0={c0_arm*100:.2f}cm | 0.5={c5_arm*100:.2f}cm | 1.0={c1_arm*100:.2f}cm -> 0vs100 변화율={arm_pct:.2f}% (기준 <= 11.5%)")
    print(f"[둘레 검증] 허벅지 0.0={c0_th*100:.2f}cm | 1.0={c1_th*100:.2f}cm -> 변화율={th_pct:.2f}%")
    assert arm_pct <= 11.5, f"위팔 둘레 변화율 초과: {arm_pct:.2f}%"

    # 머리 강체 보존 검증
    head_mask = posture_info["head_mask"]
    head_edges = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    head_edges = head_edges[head_mask[head_edges].all(axis=1)]
    L_base = np.linalg.norm(v_posed[head_edges[:, 0]] - v_posed[head_edges[:, 1]], axis=1)
    for name, d in (
        ("slouch", posture_info["posture_slouch_delta"]),
        ("tall", posture_info["posture_tall_delta"]),
        ("rest", posture_info["rest_delta"]),
    ):
        q = v_posed + d
        L_cur = np.linalg.norm(q[head_edges[:, 0]] - q[head_edges[:, 1]], axis=1)
        max_def = float(np.abs(L_cur - L_base).max()) * 1000.0
        assert max_def < 1e-4, f"머리 비강체 변형 발견 ({name}): {max_def}mm"
    print(f"[머리 강체] slouch={posture_info['head_slouch_deg']}°/{posture_info['head_slouch_offset'].round(4)}, "
          f"tall={posture_info['head_tall_deg']}°/{posture_info['head_tall_offset'].round(4)}, "
          f"rest={posture_info['head_rest_deg']}°/{posture_info['head_rest_offset'].round(4)} (모서리 변형 0.000mm)")

    # 덮인 몸 삼각형 제거 마스크:
    # - 윗옷·레깅스는 경계 안쪽 ~0.6~1.2cm 겹쳐 남기되, 소매 안쪽 긴 삼각형(mean>0.015 & min>0.002)은 숨김
    # - 신발은 발목 칼라(y~0.084) 아래 0.8cm(y < 0.076)부터 발끝까지 완전히 제거
    arm_mask_body = (rig["w_sh_l"] > 0.50) | (rig["w_sh_r"] > 0.50)
    f_top_all = top_cloth["f_all"]
    f_leg_all = leggings_cloth["f_all"]
    in_top_tri = ((f_top_all[faces] > 0.006).all(axis=1) | ((f_top_all[faces].mean(axis=1) > 0.016) & (f_top_all[faces].min(axis=1) > 0.002))) & (v_posed[faces, 1].max(axis=1) < 1.33)
    in_leg_tri = ((f_leg_all[faces] > 0.008).all(axis=1) | ((f_leg_all[faces].mean(axis=1) > 0.015) & (f_leg_all[faces].min(axis=1) > 0.002))) & (~arm_mask_body[faces].any(axis=1))
    in_shoe_tri = (v_posed[faces, 1] < 0.083).all(axis=1)
    hidden_tri = in_top_tri | in_leg_tri | in_shoe_tri
    body_keep_tri_mask = ~hidden_tri
    visible_faces = faces[body_keep_tri_mask]
    visible_body_verts = int(len(np.unique(visible_faces)))

    # 전 상태 main.ts checkPenetration 동일 검증 (모든 상태 minClearanceMm >= 3.0mm & penetratedCount == 0!)
    vis_v_idx = np.unique(visible_faces)
    states = [
        ("0.0_slouch", sum(down.values()) + posture_info["posture_slouch_delta"], 1.0, 0.0, 1.0, 0.0, 0.0),
        ("0.5_base", np.zeros_like(v_posed), 0.0, 0.0, 0.0, 0.0, 0.0),
        ("1.0_tall", sum(up.values()) + posture_info["posture_tall_delta"], 0.0, 1.0, 0.0, 1.0, 0.0),
        ("0.5_rest", posture_info["rest_delta"], 0.0, 0.0, 0.0, 0.0, 1.0),
        ("1.0_rest", sum(up.values()) + posture_info["rest_delta"], 0.0, 1.0, 0.0, 0.0, 1.0),
    ]
    total_pen = 0
    min_clear_all = 999.0
    for st_name, b_d, w_dn, w_up, w_sl, w_tl, w_rs in states:
        b_cur = v_posed + b_d
        bn_cur = compute_vertex_normals(b_cur, faces)
        t_cur = (
            top_cloth["pos"]
            + w_dn * top_cloth["morphs_down"].sum(axis=0)
            + w_up * top_cloth["morphs_up"].sum(axis=0)
            + w_sl * top_cloth["posture_slouch_delta"]
            + w_tl * top_cloth["posture_tall_delta"]
            + w_rs * top_cloth["rest_delta"]
        )
        l_cur = (
            leggings_cloth["pos"]
            + w_dn * leggings_cloth["morphs_down"].sum(axis=0)
            + w_up * leggings_cloth["morphs_up"].sum(axis=0)
            + w_sl * leggings_cloth["posture_slouch_delta"]
            + w_tl * leggings_cloth["posture_tall_delta"]
            + w_rs * leggings_cloth["rest_delta"]
        )
        res = check_penetration_frontend_exact(
            b_cur, bn_cur, vis_v_idx, t_cur, l_cur,
            top_cloth["tris"], leggings_cloth["tris"],
        )
        total_pen += res["penetratedCount"]
        min_clear_all = min(min_clear_all, res["minClearanceMm"])
        print(f"  [checkPenetration {st_name:10s}] minClear={res['minClearanceMm']:.2f}mm, pen={res['penetratedCount']}, checked={res['checkedVertices']}")

    assert total_pen == 0, f"checkPenetration 관통 발생: {total_pen}"
    assert min_clear_all >= 3.0, f"최소 여유 3.0mm 미달: {min_clear_all:.2f}mm"

    grip_pos = rig["hand_grip_pos"]
    grip_axis = rig["hand_grip_axis"]
    d_geo_rh = rig["d_geo_rh"]
    rh_wrist_idx = np.where((d_geo_rh > 0.16) & (d_geo_rh < 0.28) & (v_posed[:, 0] < -0.14))[0]
    grip_morphs_down = np.stack([down[g][rh_wrist_idx].mean(axis=0) for g in GROUPS], axis=0).astype(np.float32)
    grip_morphs_up = np.stack([up[g][rh_wrist_idx].mean(axis=0) for g in GROUPS], axis=0).astype(np.float32)
    grip_slouch = posture_info["posture_slouch_delta"][rh_wrist_idx].mean(axis=0).astype(np.float32)
    grip_tall = posture_info["posture_tall_delta"][rh_wrist_idx].mean(axis=0).astype(np.float32)
    grip_rest = posture_info["rest_delta"][rh_wrist_idx].mean(axis=0).astype(np.float32)

    rest_ground_pos_small = np.array([-0.236, db_small["radius"], 0.068], dtype=np.float32)
    rest_ground_pos_large = np.array([-0.238, db_large["radius"], 0.068], dtype=np.float32)

    parts = {
        "body_kept": (visible_body_verts, int(body_keep_tri_mask.sum())),
        "top_cloth": (len(top_cloth["pos"]), len(top_cloth["tris"])),
        "leggings_cloth": (len(leggings_cloth["pos"]), len(leggings_cloth["tris"])),
        "shoes": (len(shoes["pos"]), len(shoes["tris"])),
        "wristband_L": (len(wb_l["pos"]), len(wb_l["tris"])),
        "wristband_R": (len(wb_r["pos"]), len(wb_r["tris"])),
        "dumbbell_small": (len(db_small["pos"]), len(db_small["tris"])),
        "dumbbell_large": (len(db_large["pos"]), len(db_large["tris"])),
        "plinth_1": (len(plinths["plinth_1"]["pos"]), len(plinths["plinth_1"]["tris"])),
        "plinth_2": (len(plinths["plinth_2"]["pos"]), len(plinths["plinth_2"]["tris"])),
        "plinth_3": (len(plinths["plinth_3"]["pos"]), len(plinths["plinth_3"]["tris"])),
    }
    total_v_all = sum(v for v, _ in parts.values())
    total_t_all = sum(t for _, t in parts.values())
    active_max_v = (
        parts["body_kept"][0] + parts["top_cloth"][0] + parts["leggings_cloth"][0] + parts["shoes"][0]
        + parts["wristband_L"][0] + parts["wristband_R"][0] + parts["dumbbell_large"][0] + parts["plinth_3"][0]
    )
    print("[메시 정점/삼각형 현황]")
    for k_p, (nv, nt) in parts.items():
        print(f"  {k_p:16s}: verts={nv:6d}, tris={nt:6d}")
    print(f"  활성 최대 verts={active_max_v} | 전체 합산 verts={total_v_all}, tris={total_t_all}")
    assert total_v_all <= 32000, f"전체 정점 예산(32,000) 초과: {total_v_all}"

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    skin_lin = srgb_to_linear((235, 192, 165))
    body_colors = np.tile(skin_lin, (len(v_posed), 1)).astype(np.float32)
    body_norm = compute_vertex_normals(v_posed, faces)
    body_ao = compute_vertex_ao(v_posed, faces, body_norm)

    payload: dict[str, object] = {
        "morph_groups": np.array(GROUPS),
        "morph_base_t": np.float32(0.5),
        "body_v_prop": v_prop.astype(np.float32),
        "v_posed": v_posed.astype(np.float32),
        "body_faces": faces.astype(np.int32),
        "body_normals": body_norm.astype(np.float32),
        "body_colors": body_colors,
        "body_ao": body_ao.astype(np.float32),
        "body_keep_tri_mask": body_keep_tri_mask.astype(bool),
        "body_visible_faces": visible_faces.astype(np.int32),
        "grip_hand_delta": rig["grip_hand_delta"].astype(np.float32),
        "wave_arm_weights": rig["wave_arm_weights"].astype(np.float32),
        "wave_forearm_weights": rig["wave_forearm_weights"].astype(np.float32),
        "wave_shoulder_pivot": rig["S_L"].astype(np.float32),
        "wave_elbow_pivot": rig["E_L"].astype(np.float32),
        "wave_wrist_pivot": rig["W_L"].astype(np.float32),
        "morphs_down": np.stack([down[g] for g in GROUPS], axis=0).astype(np.float32),
        "morphs_up": np.stack([up[g] for g in GROUPS], axis=0).astype(np.float32),
        "posture_slouch_delta": posture_info["posture_slouch_delta"].astype(np.float32),
        "posture_tall_delta": posture_info["posture_tall_delta"].astype(np.float32),
        "rest_delta": posture_info["rest_delta"].astype(np.float32),
        "head_mask": posture_info["head_mask"].astype(bool),
        "head_pivot": posture_info["head_pivot"].astype(np.float32),
        "head_slouch_offset": posture_info["head_slouch_offset"].astype(np.float32),
        "head_slouch_deg": np.float32(posture_info["head_slouch_deg"]),
        "head_tall_offset": posture_info["head_tall_offset"].astype(np.float32),
        "head_tall_deg": np.float32(posture_info["head_tall_deg"]),
        "head_rest_offset": posture_info["head_rest_offset"].astype(np.float32),
        "head_rest_deg": np.float32(posture_info["head_rest_deg"]),
        "hand_grip_pos": grip_pos.astype(np.float32),
        "hand_grip_axis": grip_axis.astype(np.float32),
        "hand_grip_morphs_down": grip_morphs_down,
        "hand_grip_morphs_up": grip_morphs_up,
        "hand_grip_posture_slouch": grip_slouch,
        "hand_grip_posture_tall": grip_tall,
        "hand_grip_rest": grip_rest,
        "rest_ground_pos": rest_ground_pos_small,
        "rest_ground_pos_small": rest_ground_pos_small,
        "rest_ground_pos_large": rest_ground_pos_large,
        "metrics_upper_arm_change_pct": np.float32(arm_pct),
        "metrics_top_min_gap_mm": np.float32(top_cloth["min_gap_mm"]),
        "metrics_leggings_min_gap_mm": np.float32(leggings_cloth["min_gap_mm"]),
        "metrics_shoes_min_gap_mm": np.float32(shoes["min_gap_mm"]),
        "metrics_min_clearance_mm": np.float32(min_clear_all),
        "metrics_penetration_count": np.int32(total_pen),
    }

    for g_name in GROUPS:
        payload[f"body_morph_down_{g_name}"] = down[g_name].astype(np.float32)
        payload[f"body_morph_up_{g_name}"] = up[g_name].astype(np.float32)

    def pack_part(prefix: str, obj: dict):
        for key in ("pos", "tris", "norm", "uv", "colors", "ao",
                    "morphs_down", "morphs_up", "posture_slouch_delta",
                    "posture_tall_delta", "rest_delta", "wave_arm_weights"):
            if key in obj:
                payload[f"{prefix}_{key}"] = obj[key]

    pack_part("top_cloth", top_cloth)
    pack_part("leggings_cloth", leggings_cloth)
    pack_part("shoes", shoes)
    pack_part("wristband_L", wb_l)
    pack_part("wristband_R", wb_r)
    pack_part("dumbbell_small", db_small)
    pack_part("dumbbell_large", db_large)
    for p_name, p_obj in plinths.items():
        pack_part(p_name, p_obj)

    np.savez_compressed(OUT_NPZ, **payload)
    print(f"[저장 완료] {OUT_NPZ} ({OUT_NPZ.stat().st_size / 1024:.1f} KB)")


def main():
    base = proportion.load_welded_base()
    v_raw = base["verts_raw"]
    faces = base["faces"]
    v_prop = proportion.apply_adult_proportions(v_raw)
    lm = proportion.get_landmarks()

    v_posed, rig = build_pose_and_rig(v_prop, v_raw, faces, lm)
    down, up, posture_info = build_morphs_and_posture(v_posed, v_raw, faces, rig, lm)

    leggings_cloth = build_leggings_cloth(v_posed, faces, rig, down, up, posture_info)
    top_cloth = build_top_cloth(v_posed, faces, rig, down, up, posture_info, leggings_cloth)
    shoes = build_shoes(v_posed, faces)

    wb_l = build_wristband(v_posed, rig, down, up, posture_info, is_left=True)
    wb_r = build_wristband(v_posed, rig, down, up, posture_info, is_left=False)
    db_small = build_dumbbell(is_large=False)
    db_large = build_dumbbell(is_large=True)
    plinths = {f"plinth_{i}": build_plinth(i) for i in (1, 2, 3)}

    verify_and_save(
        v_prop, v_raw, v_posed, faces, rig, down, up, posture_info,
        top_cloth, leggings_cloth, shoes, wb_l, wb_r, db_small, db_large, plinths,
    )


if __name__ == "__main__":
    main()
