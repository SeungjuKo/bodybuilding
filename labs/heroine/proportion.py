"""여성 기본 메쉬 로드, 5.8등신 성인 여성 비율 변환 및 공통 해부학 좌표 정의."""
from __future__ import annotations

import os
from pathlib import Path
import numpy as np
import trimesh


def get_raw_dir() -> Path:
    env = os.environ.get("HEROINE_RAW_DIR")
    if not env:
        raise RuntimeError("HEROINE_RAW_DIR 환경 변수를 지정해 주세요.")
    return Path(env)


def smoothstep(e0: float, e1: float, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def load_welded_base() -> dict:
    """바탕 여성 OBJ와 좌우 눈 OBJ를 위치 기준으로 용접해 반환한다."""
    raw_dir = get_raw_dir()
    body_obj = raw_dir / "GEO_body_female_stylized.obj"
    mesh = trimesh.load(body_obj, process=False)
    v_raw = np.asarray(mesh.vertices, dtype=np.float64)
    f_raw = np.asarray(mesh.faces, dtype=np.int32)
    uv_raw = np.asarray(mesh.visual.uv, dtype=np.float64) if getattr(mesh.visual, "uv", None) is not None else None

    _, uniq_idx, inv = np.unique(np.round(v_raw, 6), axis=0, return_index=True, return_inverse=True)
    v_welded = v_raw[uniq_idx].copy()
    f_welded = inv[f_raw].astype(np.int32)

    # 좌우 눈알 원본 (원점 중심)
    eye_l = trimesh.load(raw_dir / "GEO_body_female_stylized_eye_L.obj", process=False)
    eye_r = trimesh.load(raw_dir / "GEO_body_female_stylized_eye_R.obj", process=False)

    return {
        "verts_raw": v_welded,
        "faces": f_welded,
        "v_raw_split": v_raw,
        "f_raw_split": f_raw,
        "uv_raw_split": uv_raw,
        "split_to_welded": inv.astype(np.int32),
        "eye_l_verts": np.asarray(eye_l.vertices, dtype=np.float64),
        "eye_l_faces": np.asarray(eye_l.faces, dtype=np.int32),
        "eye_l_uv": np.asarray(eye_l.visual.uv, dtype=np.float64),
        "eye_r_verts": np.asarray(eye_r.vertices, dtype=np.float64),
        "eye_r_faces": np.asarray(eye_r.faces, dtype=np.int32),
        "eye_r_uv": np.asarray(eye_r.visual.uv, dtype=np.float64),
    }


# 원본 눈알 중심 (출처.md)
RAW_EYE_CENTER_L = np.array([0.0473, 1.4633, 0.0804], dtype=np.float64)
RAW_EYE_CENTER_R = np.array([-0.0473, 1.4633, 0.0804], dtype=np.float64)
RAW_HEAD_PIVOT = np.array([0.0, 1.372, 0.045], dtype=np.float64)


def apply_adult_proportions(pts: np.ndarray) -> np.ndarray:
    """
    원본(약 6.8등신)을 시안보다 머리는 조금 줄이고 목과 다리를 길게 한
    5.8등신 성인 여성 비율(약 1.63m)로 부드럽게 변환한다.
    단일 포인트 배열(N, 3)에 적용 가능하므로 정점과 랜드마크/눈 중심 모두 동일 변환을 보장한다.
    """
    p = np.asarray(pts, dtype=np.float64).copy()
    x, y, z = p[:, 0], p[:, 1], p[:, 2]

    # 1) 다리(y <= 0.84) 길게 (+8.0%): 성인 여성 6.0~6.2등신 비율 확보
    leg_mask = 1.0 - smoothstep(0.76, 0.88, y)
    dy_leg = np.where(y < 0.82, y * 0.080, 0.82 * 0.080)
    y1 = y + dy_leg * (1.0 - 0.0 * leg_mask)

    # 2) 목(y in 1.30..1.375) 길게 (+2.6cm)
    neck_t = smoothstep(1.295, 1.375, y)
    dy_neck = 0.026 * neck_t

    y_after_stretch = y1 + dy_neck

    # 3) 머리(y >= 1.372)를 턱 피벗 기준 1.11배 (시안보다 확실히 작고 세련된 성인 여성 비율)
    head_w = smoothstep(1.345, 1.390, y)
    pivot_y_stretched = 1.372 + 0.82 * 0.080 + 0.026 * float(smoothstep(1.295, 1.375, 1.372))
    pivot = np.array([0.0, pivot_y_stretched, 0.045], dtype=np.float64)

    p_stretched = np.column_stack([x, y_after_stretch, z])
    head_scale = 1.17
    # X 폭을 살짝(0.94) 갸름하게 다듬어 성인 여성의 갸름한 얼굴형 유지 (헤어 포함 ~5.95등신)
    rel_head = p_stretched - pivot
    p_head_scaled = pivot + np.column_stack([rel_head[:, 0] * (head_scale * 0.94), rel_head[:, 1] * head_scale, rel_head[:, 2] * head_scale])
    p_out = p_stretched * (1.0 - head_w[:, None]) + p_head_scaled * head_w[:, None]

    # 4) 성인 여성 표준 키(~1.64m)로 전체 스케일 & 바닥 정렬
    global_scale = 0.940
    p_out *= global_scale
    p_out[:, 1] += 0.021

    return p_out


def get_landmarks() -> dict:
    """변환 후 주요 해부학 랜드마크 좌표를 돌려준다."""
    eye_l = apply_adult_proportions(RAW_EYE_CENTER_L[None, :])[0]
    eye_r = apply_adult_proportions(RAW_EYE_CENTER_R[None, :])[0]
    neck_base = apply_adult_proportions(np.array([[0.0, 1.310, 0.015]]))[0]
    head_pivot = apply_adult_proportions(np.array([[0.0, 1.365, 0.030]]))[0]
    chin = apply_adult_proportions(np.array([[0.0, 1.382, 0.122]]))[0]
    crown = apply_adult_proportions(np.array([[0.0, 1.6132, 0.015]]))[0]
    eye_scale = 1.17 * 0.940  # 머리 스케일 * 전체 스케일
    return {
        "eye_center_L": eye_l,
        "eye_center_R": eye_r,
        "eye_scale": eye_scale,
        "neck_base": neck_base,
        "head_pivot": head_pivot,
        "chin": chin,
        "crown": crown,
        "head_height": float(crown[1] - chin[1]),
        "total_height": float(crown[1]),
        "head_ratio": float(crown[1] / (crown[1] - chin[1])),
    }


if __name__ == "__main__":
    base = load_welded_base()
    v_prop = apply_adult_proportions(base["verts_raw"])
    lm = get_landmarks()
    print(f"Welded verts: {len(v_prop)}, tris: {len(base['faces'])}")
    print(f"Y range: [{v_prop[:,1].min():.4f}, {v_prop[:,1].max():.4f}]")
    print(f"Chin Y: {lm['chin'][1]:.4f}, Crown Y: {lm['crown'][1]:.4f}, Head H: {lm['head_height']:.4f}, Ratio: {lm['head_ratio']:.2f} 등신")
    print(f"Eye L center: {lm['eye_center_L'].round(4)}, Eye scale: {lm['eye_scale']:.4f}")
    print(f"Head pivot: {lm['head_pivot'].round(4)}, Neck base: {lm['neck_base'].round(4)}")
