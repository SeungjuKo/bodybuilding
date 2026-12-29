"""
bake_input.npz(109k 정제 고해상도 스캔 + 50k UV 언래핑 메시)를 이용해
UV 공간(1024x1024)에 고해상도 탄젠트 공간 노멀 맵 2종과 AO/곡률 맵을 굽는다.
- body_normal_base.webp   : 109k 고해상도 스캔의 잔 조각 디테일(얼굴, 머리카락, 쇄골, 손/발가락, 근육 골)을 50k UV로 투영
- body_normal_muscle.webp : 자로 그은 가짜 선 없이, 109k 스캔 자체의 고주파 근육 요철/음영 기울기만 추출해 부위 값에 연동
- body_ao_curv.webp       : R=고해상도 3D 레이캐스트 AO, G=실제 스캔 오목 곡률, B=볼록 능선 마모 마스크
"""
from __future__ import annotations

import math
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "raw_mpfb"
OUT = ROOT / "public" / "assets"
RES = 1024


def smoothstep(e0: float, e1: float, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def build_vertex_adjacency(n: int, tris: np.ndarray) -> list[np.ndarray]:
    adj: list[set[int]] = [set() for _ in range(n)]
    for t in tris:
        a, b, c = int(t[0]), int(t[1]), int(t[2])
        adj[a].update((b, c))
        adj[b].update((a, c))
        adj[c].update((a, b))
    return [np.array(sorted(s), dtype=np.int32) for s in adj]


def compute_smooth_positions_fast(pos: np.ndarray, tris: np.ndarray, passes: int = 14) -> np.ndarray:
    """행렬 기반 초고속 Taubin 평활화 (109k 메시용)."""
    from scipy.sparse import csr_matrix

    n = len(pos)
    rows = np.concatenate([tris[:, 0], tris[:, 1], tris[:, 2], tris[:, 1], tris[:, 2], tris[:, 0]])
    cols = np.concatenate([tris[:, 1], tris[:, 2], tris[:, 0], tris[:, 0], tris[:, 1], tris[:, 2]])
    ones = np.ones(len(rows), dtype=np.float32)
    adj_m = csr_matrix((ones, (rows, cols)), shape=(n, n))
    adj_m.sum_duplicates()
    adj_m.data[:] = 1.0
    deg = np.maximum(np.asarray(adj_m.sum(axis=1)).ravel(), 1.0).astype(np.float32)
    inv_deg = (1.0 / deg)[:, None]

    out = pos.astype(np.float32).copy()
    for _ in range(passes):
        for w in (0.52, -0.53):
            nbr_avg = (adj_m @ out) * inv_deg
            out = out + w * (nbr_avg - out)
    return out


def compute_vertex_normals_fast(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    p0 = pos[tris[:, 0]]
    p1 = pos[tris[:, 1]]
    p2 = pos[tris[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    vn = np.zeros_like(pos, dtype=np.float64)
    for k in range(3):
        np.add.at(vn, tris[:, k], fn)
    vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)
    return vn.astype(np.float32)


def compute_highres_curvature(
    hi_pos: np.ndarray, hi_norm: np.ndarray, hi_tris: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    고해상도 스캔 자체에서:
    1) 평활화된 저주파 노멀(hi_smooth_norm)
    2) 오목 곡률 마스크(concave: 근육 골·틈새)
    3) 볼록 능선 마모 마스크(wear: 볼록 근육·뼈 능선)
    를 추출한다.
    """
    hi_sm8 = compute_smooth_positions_fast(hi_pos, hi_tris, passes=10)
    hi_sm20 = compute_smooth_positions_fast(hi_pos, hi_tris, passes=20)
    hi_sm_norm = compute_vertex_normals_fast(hi_sm20, hi_tris)

    # 고주파 변위 (원래 스캔 - 평활 곡면): 법선 방향 성분으로 오목/볼록 추출
    disp8 = hi_pos - hi_sm8
    disp20 = hi_pos - hi_sm20
    signed_h8 = np.sum(disp8 * hi_norm, axis=1)
    signed_h20 = np.sum(disp20 * hi_sm_norm, axis=1)

    # 오목한 골 (signed_h < 0): 0..1 정규화
    concave = np.clip((-signed_h8 * 240.0) * 0.55 + (-signed_h20 * 130.0) * 0.45, 0.0, 0.88)
    # 발목/발/나무기둥 바닥 절단면의 모서리 과반응 완화
    foot_calm = smoothstep(0.02, 0.08, hi_pos[:, 1])
    concave *= foot_calm

    # 성기 제거·재구성 영역(아랫배~치골 앞면)의 오목 음각 노멀/곡률 완전 완화
    pub_calm = (
        smoothstep(0.068, 0.028, np.abs(hi_pos[:, 0] - 0.008))
        * smoothstep(0.755, 0.785, hi_pos[:, 1])
        * (1.0 - smoothstep(0.875, 0.905, hi_pos[:, 1]))
        * smoothstep(0.195, 0.222, hi_pos[:, 2])
    )
    concave *= (1.0 - 0.92 * pub_calm)

    # 고립된 스캔 미세 피트(1~2정점 점)가 검은 점으로 남지 않도록 1회 가벼운 인접 스무딩
    n = len(hi_pos)
    rows = np.concatenate([hi_tris[:, 0], hi_tris[:, 1], hi_tris[:, 2], hi_tris[:, 1], hi_tris[:, 2], hi_tris[:, 0]])
    cols = np.concatenate([hi_tris[:, 1], hi_tris[:, 2], hi_tris[:, 0], hi_tris[:, 0], hi_tris[:, 1], hi_tris[:, 2]])
    from scipy.sparse import csr_matrix
    adj_m = csr_matrix((np.ones(len(rows), dtype=np.float32), (rows, cols)), shape=(n, n))
    adj_m.sum_duplicates()
    adj_m.data[:] = 1.0
    deg = np.maximum(np.asarray(adj_m.sum(axis=1)).ravel(), 1.0)
    for _ in range(2):
        concave = 0.65 * concave + 0.35 * ((adj_m @ concave) / deg)

    # 볼록 능선 마모 마스크 (0.5 기준, 볼록할수록 0.85, 오목할수록 0.25)
    convex = np.clip(0.50 + signed_h8 * 200.0 + signed_h20 * 90.0, 0.22, 0.88)
    convex = convex * (1.0 - pub_calm) + 0.56 * pub_calm

    return hi_sm_norm, concave.astype(np.float32), convex.astype(np.float32)


def rasterize_lo_uv(
    lo_pos: np.ndarray,
    lo_norm: np.ndarray,
    lo_tan: np.ndarray,
    lo_uv: np.ndarray,
    lo_tris: np.ndarray,
    lo_ao: np.ndarray,
    res: int = RES,
):
    """50k 메시를 1024x1024 UV 버퍼에 래스터라이즈해 픽셀별 3D 좌표와 탄젠트 프레임을 얻는다."""
    lo_b = np.cross(lo_norm, lo_tan[:, :3]) * lo_tan[:, 3:4]
    lo_t = lo_tan[:, :3]

    px = lo_uv[:, 0] * (res - 1)
    py = (1.0 - lo_uv[:, 1]) * (res - 1)

    buf_pos = np.zeros((res, res, 3), dtype=np.float32)
    buf_N = np.zeros((res, res, 3), dtype=np.float32)
    buf_T = np.zeros((res, res, 3), dtype=np.float32)
    buf_B = np.zeros((res, res, 3), dtype=np.float32)
    buf_ao = np.ones((res, res), dtype=np.float32)
    buf_valid = np.zeros((res, res), dtype=bool)

    for ti in range(len(lo_tris)):
        i0, i1, i2 = int(lo_tris[ti, 0]), int(lo_tris[ti, 1]), int(lo_tris[ti, 2])
        x0, y0 = px[i0], py[i0]
        x1, y1 = px[i1], py[i1]
        x2, y2 = px[i2], py[i2]

        min_x = max(0, int(math.floor(min(x0, x1, x2))))
        max_x = min(res - 1, int(math.ceil(max(x0, x1, x2))))
        min_y = max(0, int(math.floor(min(y0, y1, y2))))
        max_y = min(res - 1, int(math.ceil(max(y0, y1, y2))))
        if min_x > max_x or min_y > max_y:
            continue

        area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
        if abs(area) < 1e-6:
            continue
        inv_a = 1.0 / area

        xs = np.arange(min_x, max_x + 1, dtype=np.float32) + 0.5
        ys = np.arange(min_y, max_y + 1, dtype=np.float32) + 0.5
        gx, gy = np.meshgrid(xs, ys)

        w0 = ((x1 - gx) * (y2 - gy) - (y1 - gy) * (x2 - gx)) * inv_a
        w1 = ((x2 - gx) * (y0 - gy) - (y2 - gy) * (x0 - gx)) * inv_a
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if not np.any(inside):
            continue

        w0i = w0[inside][:, None]
        w1i = w1[inside][:, None]
        w2i = w2[inside][:, None]

        sub_y, sub_x = np.where(inside)
        ry = min_y + sub_y
        rx = min_x + sub_x

        buf_pos[ry, rx] = lo_pos[i0] * w0i + lo_pos[i1] * w1i + lo_pos[i2] * w2i
        buf_N[ry, rx] = lo_norm[i0] * w0i + lo_norm[i1] * w1i + lo_norm[i2] * w2i
        buf_T[ry, rx] = lo_t[i0] * w0i + lo_t[i1] * w1i + lo_t[i2] * w2i
        buf_B[ry, rx] = lo_b[i0] * w0i + lo_b[i1] * w1i + lo_b[i2] * w2i
        buf_ao[ry, rx] = lo_ao[i0] * w0[inside] + lo_ao[i1] * w1[inside] + lo_ao[i2] * w2[inside]
        buf_valid[ry, rx] = True

    return buf_pos, buf_N, buf_T, buf_B, buf_ao, buf_valid


def dilate_uv_gutter(img: np.ndarray, valid: np.ndarray, passes: int = 8) -> np.ndarray:
    out = img.copy()
    mask = valid.copy()
    shifts = [(-1, 0), (1, 0), (0, -1), (0, 1)]
    for _ in range(passes):
        nxt_mask = mask.copy()
        for dy, dx in shifts:
            src_m = np.roll(mask, shift=(dy, dx), axis=(0, 1))
            src_i = np.roll(out, shift=(dy, dx), axis=(0, 1))
            fill = (~nxt_mask) & src_m
            out[fill] = src_i[fill]
            nxt_mask |= fill
        mask = nxt_mask
    return out


def encode_tangent_normal(
    world_n: np.ndarray, T: np.ndarray, B: np.ndarray, N: np.ndarray, valid: np.ndarray
) -> np.ndarray:
    """월드 공간 노멀을 (T, B, N) 탄젠트 공간으로 투영해 RGB uint8 이미지로 인코딩한다."""
    nx = np.sum(world_n * T, axis=-1)
    ny = np.sum(world_n * B, axis=-1)
    nz = np.maximum(np.sum(world_n * N, axis=-1), 0.15)
    t_nrm = np.stack([nx, ny, nz], axis=-1)
    t_nrm /= np.maximum(np.linalg.norm(t_nrm, axis=-1, keepdims=True), 1e-8)

    img = np.zeros((RES, RES, 3), dtype=np.float32)
    img[:, :, 0] = 0.5
    img[:, :, 1] = 0.5
    img[:, :, 2] = 1.0
    img[valid] = t_nrm * 0.5 + 0.5
    return np.clip(np.round(img * 255.0), 0, 255).astype(np.uint8)


def main():
    data = np.load(RAW / "bake_input.npz")
    hi_pos = data["hi_pos"]
    hi_norm = data["hi_norm"]
    hi_tris = data["hi_tris"]
    hi_ao = data["hi_ao"]

    lo_pos = data["lo_pos"]
    lo_norm = data["lo_norm"]
    lo_tan = data["lo_tan"]
    lo_uv = data["lo_uv"]
    lo_tris = data["lo_tris"]
    lo_ao = data["lo_ao"]

    print("Computing high-res curvature & high-pass sculpture detail...")
    hi_sm_norm, hi_concave, hi_convex = compute_highres_curvature(hi_pos, hi_norm, hi_tris)

    print("Rasterizing 50k UV space (1024x1024)...")
    buf_pos, buf_N, buf_T, buf_B, buf_ao, buf_valid = rasterize_lo_uv(
        lo_pos, lo_norm, lo_tan, lo_uv, lo_tris, lo_ao, RES
    )
    print(f"Valid UV coverage: {buf_valid.mean() * 100:.1f}%")

    # 유효 픽셀에서 109k 고해상도 표면 k=4 IDW 샘플링
    p_v = buf_pos[buf_valid]
    N_v = buf_N[buf_valid]
    T_v = buf_T[buf_valid]
    B_v = buf_B[buf_valid]
    N_v /= np.maximum(np.linalg.norm(N_v, axis=1, keepdims=True), 1e-8)
    T_v = T_v - N_v * np.sum(N_v * T_v, axis=1, keepdims=True)
    T_v /= np.maximum(np.linalg.norm(T_v, axis=1, keepdims=True), 1e-8)
    B_v = B_v - N_v * np.sum(N_v * B_v, axis=1, keepdims=True)
    B_v /= np.maximum(np.linalg.norm(B_v, axis=1, keepdims=True), 1e-8)

    print("Projecting 109k high-res details onto 50k UV texels...")
    tree = cKDTree(hi_pos)
    dists, idxs = tree.query(p_v, k=4)
    w = 1.0 / np.maximum(dists, 1e-4) ** 2
    w /= w.sum(axis=1, keepdims=True)

    hi_n_samp = np.sum(hi_norm[idxs] * w[:, :, None], axis=1)
    hi_n_samp /= np.maximum(np.linalg.norm(hi_n_samp, axis=1, keepdims=True), 1e-8)

    hi_sm_n_samp = np.sum(hi_sm_norm[idxs] * w[:, :, None], axis=1)
    hi_sm_n_samp /= np.maximum(np.linalg.norm(hi_sm_n_samp, axis=1, keepdims=True), 1e-8)

    hi_ao_samp = np.sum(hi_ao[idxs] * w, axis=1)
    concave_samp = np.sum(hi_concave[idxs] * w, axis=1)
    convex_samp = np.sum(hi_convex[idxs] * w, axis=1)

    # 재구성된 치골 앞면은 고주파 요철 노멀 제거 (매끈한 앞면 유지)
    pub_tex_calm = (
        smoothstep(0.068, 0.028, np.abs(p_v[:, 0] - 0.008))
        * smoothstep(0.755, 0.785, p_v[:, 1])
        * (1.0 - smoothstep(0.875, 0.905, p_v[:, 1]))
        * smoothstep(0.195, 0.222, p_v[:, 2])
    )
    hi_n_clean = hi_n_samp * (1.0 - 0.85 * pub_tex_calm[:, None]) + hi_sm_n_samp * (0.85 * pub_tex_calm[:, None])
    hi_n_clean /= np.maximum(np.linalg.norm(hi_n_clean, axis=1, keepdims=True), 1e-8)

    # 1. body_normal_base.webp: 109k 고해상도 노멀 투영
    img_base = encode_tangent_normal(hi_n_clean, T_v, B_v, N_v, buf_valid)
    img_base = dilate_uv_gutter(img_base, buf_valid, passes=8)
    Image.fromarray(img_base, mode="RGB").save(OUT / "body_normal_base.webp", quality=92, method=6)

    # 2. body_normal_muscle.webp: 고해상도 스캔 자체의 고주파 근육 요철 기울기만 추출
    diff_perp = hi_n_clean - hi_sm_n_samp * np.sum(hi_n_clean * hi_sm_n_samp, axis=1, keepdims=True)
    # 50k 기준 탄젠트 공간으로 직접 투영 (치골 정제부·스캔 미세 요철 과증폭 억제)
    muscle_world_n = N_v + 1.20 * (1.0 - pub_tex_calm[:, None]) * diff_perp
    muscle_world_n /= np.maximum(np.linalg.norm(muscle_world_n, axis=1, keepdims=True), 1e-8)
    img_muscle = encode_tangent_normal(muscle_world_n, T_v, B_v, N_v, buf_valid)
    img_muscle = dilate_uv_gutter(img_muscle, buf_valid, passes=8)
    Image.fromarray(img_muscle, mode="RGB").save(OUT / "body_normal_muscle.webp", quality=92, method=6)

    # 3. body_ao_curv.webp: R=고해상도+전체 AO, G=실제 스캔 오목 곡률, B=볼록 능선 마모
    r_ch = np.ones((RES, RES), dtype=np.float32)
    g_ch = np.zeros((RES, RES), dtype=np.float32)
    b_ch = np.full((RES, RES), 0.5, dtype=np.float32)

    ao_floor = 0.14 + 0.14 * smoothstep(0.12, 0.22, p_v[:, 1])
    ao_val = np.maximum(np.minimum(buf_ao[buf_valid], hi_ao_samp * 0.90 + 0.10), ao_floor)
    ao_val = np.maximum(ao_val, 0.78 * pub_tex_calm)
    r_ch[buf_valid] = np.clip(ao_val, 0.14, 1.0)
    g_ch[buf_valid] = concave_samp
    b_ch[buf_valid] = convex_samp

    ao_img = np.stack([r_ch, g_ch, b_ch], axis=-1)
    ao_u8 = np.clip(np.round(ao_img * 255.0), 0, 255).astype(np.uint8)
    ao_u8 = dilate_uv_gutter(ao_u8, buf_valid, passes=8)
    Image.fromarray(ao_u8, mode="RGB").save(OUT / "body_ao_curv.webp", quality=90, method=6)

    for fn in ("body_normal_base.webp", "body_normal_muscle.webp", "body_ao_curv.webp"):
        p = OUT / fn
        print(f"  {fn}: {p.stat().st_size / 1024:.1f} KB")


if __name__ == "__main__":
    main()
