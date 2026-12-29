"""
얼굴·머리(head_assets.npz)와 몸·옷·소품(body_assets.npz)을 하나로 합쳐
3D AO 베이크, 발 접지 그림자 생성, 정점 예산(<60k)·용량(<4MB) 검증 후
경량 바이너리(public/assets/heroine.bin.gz)를 패킹한다.
"""
from __future__ import annotations

import gzip
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "cache"
OUT = ROOT / "public" / "assets"
OUT.mkdir(parents=True, exist_ok=True)

GROUPS = ["chest", "back", "legs", "shoulder", "biceps", "triceps", "abs"]
EXPRS = ["smile", "bright", "laugh", "blink", "sleepy", "yawn"]


def compute_vertex_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    p0 = pos[tris[:, 0]]
    p1 = pos[tris[:, 1]]
    p2 = pos[tris[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    vn = np.zeros_like(pos, dtype=np.float64)
    for k in range(3):
        np.add.at(vn, tris[:, k], fn)
    ln = np.linalg.norm(vn, axis=1, keepdims=True)
    return vn / np.maximum(ln, 1e-12)


def rigid_head_deltas(pos: np.ndarray, pivot: np.ndarray, deg: float, offset: np.ndarray) -> np.ndarray:
    """body_assets.py와 동일한 X축 기준(+deg) 강체 회전 및 이동 델타를 구한다."""
    rad = math.radians(float(deg))
    c, s = math.cos(rad), math.sin(rad)
    rel = pos - pivot[None, :]
    rot = np.empty_like(rel)
    rot[:, 0] = rel[:, 0]
    rot[:, 1] = rel[:, 1] * c - rel[:, 2] * s
    rot[:, 2] = rel[:, 1] * s + rel[:, 2] * c
    return (pivot[None, :] + rot + offset[None, :]) - pos


def compute_fast_ray_ao(
    pos: np.ndarray,
    norm: np.ndarray,
    occ_pos: np.ndarray,
    occ_tris: np.ndarray,
    max_dist: float = 0.22,
    min_ao: float = 0.22,
) -> np.ndarray:
    """cKDTree 기반 Bunnell 3D 디스크 입체각 적분으로 노이즈 없는 부드러운 점토 AO 계산."""
    v0 = occ_pos[occ_tris[:, 0]]
    v1 = occ_pos[occ_tris[:, 1]]
    v2 = occ_pos[occ_tris[:, 2]]
    tri_c = (v0 + v1 + v2) / 3.0
    cross_e = np.cross(v1 - v0, v2 - v0)
    tri_area = 0.5 * np.linalg.norm(cross_e, axis=1)
    tri_n = cross_e / np.maximum(2.0 * tri_area[:, None], 1e-12)

    valid_t = tri_area > 1e-10
    tri_c = tri_c[valid_t]
    tri_area = tri_area[valid_t]
    tri_n = tri_n[valid_t]

    tree = cKDTree(tri_c)
    k_nbr = 56
    dists, idxs = tree.query(pos, k=k_nbr, workers=-1)

    n = len(pos)
    ao = np.ones(n, dtype=np.float64)
    batch = 12000
    for s0 in range(0, n, batch):
        s1 = min(n, s0 + batch)
        p_b = pos[s0:s1, None, :]
        n_b = norm[s0:s1, None, :]
        idx_b = idxs[s0:s1]
        d_b = dists[s0:s1]

        vec = tri_c[idx_b] - p_b
        d_safe = np.maximum(d_b, 1e-4)
        dir_ij = vec / d_safe[:, :, None]

        cos_recv = np.sum(dir_ij * n_b, axis=2)
        hem_mask = (cos_recv > 0.04) & (d_b > 0.0025) & (d_b < max_dist)

        cos_emit = np.clip(-np.sum(dir_ij * tri_n[idx_b], axis=2) * 0.5 + 0.5, 0.18, 1.0)
        area_b = tri_area[idx_b]
        solid = area_b / (math.pi * d_safe * d_safe + area_b)
        dist_fall = np.clip(1.0 - d_b / max_dist, 0.0, 1.0)

        occ = np.where(hem_mask, solid * cos_recv * cos_emit * dist_fall, 0.0)
        total_occ = np.clip(np.sum(occ, axis=1) * 1.05, 0.0, 0.80)
        ao[s0:s1] = 1.0 - total_occ

    return np.clip(ao, min_ao, 1.0)


def bake_foot_contact_shadow(shoes_pos: np.ndarray, shoes_tris: np.ndarray, plinth_pos: np.ndarray) -> dict:
    """운동화 밑창(y <= 0.06) 실루엣을 투영해 부드러운 접지 그림자를 굽는다."""
    hx = float(np.max(np.abs(plinth_pos[:, 0])))
    hz = float(np.max(np.abs(plinth_pos[:, 2])))
    res = 512

    mask_v = shoes_pos[:, 1] <= 0.06
    mask_f = np.all(mask_v[shoes_tris], axis=1)
    sub_f = shoes_tris[mask_f]
    tri_y = shoes_pos[sub_f].mean(axis=1)[:, 1]
    order = np.argsort(-tri_y)

    canvas = Image.new("L", (res, res), 0)
    draw = ImageDraw.Draw(canvas)

    def to_px(pt):
        px = ((pt[0] + hx) / (2.0 * hx)) * (res - 1)
        pz = ((pt[2] + hz) / (2.0 * hz)) * (res - 1)
        return (float(px), float(pz))

    for ti in order:
        f = sub_f[ti]
        ym = float(tri_y[ti])
        val = int(round(np.clip(1.0 - (ym / 0.06) * 0.65, 0.25, 1.0) * 255.0))
        poly = [to_px(shoes_pos[int(f[0])]), to_px(shoes_pos[int(f[1])]), to_px(shoes_pos[int(f[2])])]
        draw.polygon(poly, fill=val)

    tight = np.array(canvas.filter(ImageFilter.GaussianBlur(radius=7.0)), dtype=np.float32) / 255.0
    wide = np.array(canvas.filter(ImageFilter.GaussianBlur(radius=18.0)), dtype=np.float32) / 255.0
    alpha = np.clip(tight * 0.45 + wide * 0.28, 0.0, 0.60)

    rgba = np.zeros((res, res, 4), dtype=np.uint8)
    rgba[:, :, 0] = 28
    rgba[:, :, 1] = 19
    rgba[:, :, 2] = 12
    rgba[:, :, 3] = np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8)
    out_p = OUT / "foot_contact_shadow.webp"
    Image.fromarray(rgba).save(out_p, quality=90, method=6)
    print(f"  Baked {out_p.name} ({out_p.stat().st_size / 1024:.1f} KB)")
    return {"width": 2.0 * hx, "depth": 2.0 * hz}


def main():
    body = np.load(CACHE / "body_assets.npz", allow_pickle=False)
    doll = np.load(CACHE / "doll_head.npz", allow_pickle=False)
    clothes = np.load(CACHE / "doll_clothes.npz", allow_pickle=False)

    # 손목 아래를 새로 빚은 손으로 바꾼다. 새 점은 몸 정점 뒤에 이어 붙인다
    hands = np.load(CACHE / "doll_hands.npz", allow_pickle=False)
    body = dict(body)
    body["body_faces"] = np.vstack([body["body_faces"][hands["keep_faces"]], hands["tris"]])
    body["v_posed"] = np.vstack([body["v_posed"], hands["pos"]])
    body["grip_hand_delta"] = np.vstack([np.zeros_like(body["grip_hand_delta"]), hands["grip_hand_delta"]])
    body["wave_arm_weights"] = clothes["skin_wave_arm_weights"]
    for key in ("body_colors", "posture_slouch_delta", "posture_tall_delta", "rest_delta", "wave_arm_weights", "wave_forearm_weights"):
        body[key] = np.concatenate([body[key], hands[key]])
    for key in ("morphs_down", "morphs_up"):
        body[key] = np.concatenate([body[key], hands[key]], axis=1)
    body["head_mask"] = np.concatenate([body["head_mask"], np.zeros(len(hands["pos"]), bool)])
    body["hand_grip_pos"] = hands["grip_pos"]
    hidden = np.concatenate([clothes["hidden"], np.zeros(len(hands["pos"]), bool)])

    head_pivot = body["head_pivot"].astype(np.float64)
    h_slouch_deg = float(body["head_slouch_deg"])
    h_slouch_off = body["head_slouch_offset"].astype(np.float64)
    h_tall_deg = float(body["head_tall_deg"])
    h_tall_off = body["head_tall_offset"].astype(np.float64)
    h_rest_deg = float(body["head_rest_deg"])
    h_rest_off = body["head_rest_offset"].astype(np.float64)

    # 1. 피부(skin) 메쉬 합성: v_posed + face_sculpt_delta -> visible tris compact
    v_full = body["v_posed"].astype(np.float64)
    vis_faces = body["body_faces"].astype(np.int32)
    vis_faces = vis_faces[~hidden[vis_faces].all(axis=1)]
    # 바탕 모형의 얼굴은 버리고 목 윗부분까지만 남긴다(새 머리가 덮는다)
    is_head = v_full[:, 1] > 1.310
    vis_faces = vis_faces[~is_head[vis_faces].any(axis=1)]
    used_idx = np.unique(vis_faces)
    remap = np.full(len(v_full), -1, dtype=np.int32)
    remap[used_idx] = np.arange(len(used_idx), dtype=np.int32)

    skin_pos = v_full[used_idx]
    skin_tris = remap[vis_faces]
    skin_norm = compute_vertex_normals(skin_pos, skin_tris)

    # 피부 기본 색 + 얼굴 홍조/입술 색 합성
    b_col = body["body_colors"].astype(np.float64)[used_idx]
    # 옷에 덮이지 않은 살빛을 새 얼굴과 맞춘다
    skin_col = np.clip(b_col * doll["skin_gain"], 0.0, 1.0)

    # 눈꺼풀 및 얼굴 표정 델타 적용 시 목 이음선 안정 확인
    skin_dict = {
        "pos": skin_pos,
        "norm": skin_norm,
        "color": np.clip(skin_col, 0.0, 1.0),
        "tris": skin_tris,
        "morphs_down": {g: body["morphs_down"][i, used_idx].astype(np.float64) for i, g in enumerate(GROUPS)},
        "morphs_up": {g: body["morphs_up"][i, used_idx].astype(np.float64) for i, g in enumerate(GROUPS)},
        "posture_slouch": body["posture_slouch_delta"][used_idx].astype(np.float64),
        "posture_tall": body["posture_tall_delta"][used_idx].astype(np.float64),
        "rest": body["rest_delta"][used_idx].astype(np.float64),
        "grip_hand": body["grip_hand_delta"][used_idx].astype(np.float64),
        "wave_arm_weights": body["wave_arm_weights"][used_idx].astype(np.float64),
        "wave_forearm_weights": body["wave_forearm_weights"][used_idx].astype(np.float64),
        "head_mask": body["head_mask"][used_idx].astype(np.uint8),
    }

    meshes: dict[str, dict] = {"skin": skin_dict}

    # 2. 머리 독립 파츠들
    head_part_names = ["face", "hair_main", "ponytail", "headband"]
    for pname in head_part_names:
        pos = doll[f"{pname}_pos"].astype(np.float64)
        tris = doll[f"{pname}_tris"].astype(np.int32)
        uv = doll[f"{pname}_uv"].astype(np.float64)
        col = np.clip(doll[f"{pname}_color"].astype(np.float64), 0.0, 1.0)
        if pname != "face":
            # 면이 쓰지 않는 점은 싣지 않는다
            used, tris = np.unique(tris, return_inverse=True)
            tris = tris.reshape(-1, 3).astype(np.int32)
            pos, uv, col = pos[used], uv[used], col[used]
        norm = compute_vertex_normals(pos, tris)
        entry: dict = {
            "pos": pos,
            "norm": norm,
            "uv": uv,
            "color": col,
            "tris": tris,
            "posture_slouch": rigid_head_deltas(pos, head_pivot, h_slouch_deg, h_slouch_off),
            "posture_tall": rigid_head_deltas(pos, head_pivot, h_tall_deg, h_tall_off),
            "rest": rigid_head_deltas(pos, head_pivot, h_rest_deg, h_rest_off),
        }
        if pname == "face":
            # 목은 아래로 갈수록 몸을 따라 움직여 고개를 숙여도 이음새가 벌어지지 않는다
            neck = doll["face_neck"]
            y = pos[neck, 1]
            w = np.clip((y - 1.335) / 0.075, 0, 1)
            w = (w * w * (3 - 2 * w))[:, None]
            near = cKDTree(skin_pos).query(pos[neck])[1]
            for key in ("posture_slouch", "posture_tall", "rest"):
                entry[key][neck] = entry[key][neck] * w + skin_dict[key][near] * (1 - w)
        meshes[pname] = entry

    # 3. 몸 독립 파츠들 (모프 연동)
    for bname in ["top_cloth", "leggings_cloth", "shoes", "wristband_L", "wristband_R"]:
        src = clothes if f"{bname}_pos" in clothes else body
        pos = src[f"{bname}_pos"].astype(np.float64)
        tris = src[f"{bname}_tris"].astype(np.int32)
        col = np.clip(src[f"{bname}_colors"].astype(np.float64), 0.0, 1.0)
        norm = compute_vertex_normals(pos, tris)
        entry = {
            "pos": pos,
            "norm": norm,
            "color": col,
            "tris": tris,
            "morphs_down": {g: src[f"{bname}_morphs_down"][i].astype(np.float64) for i, g in enumerate(GROUPS)},
            "morphs_up": {g: src[f"{bname}_morphs_up"][i].astype(np.float64) for i, g in enumerate(GROUPS)},
            "posture_slouch": src[f"{bname}_posture_slouch_delta"].astype(np.float64),
            "posture_tall": src[f"{bname}_posture_tall_delta"].astype(np.float64),
            "rest": src[f"{bname}_rest_delta"].astype(np.float64),
        }
        if f"{bname}_wave_arm_weights" in src:
            entry["wave_arm_weights"] = src[f"{bname}_wave_arm_weights"].astype(np.float64)
        meshes[bname] = entry

    # 4. 정적 소품 & 받침 3단계
    for sname in ["dumbbell_small", "dumbbell_large", "plinth_1", "plinth_2", "plinth_3"]:
        pos = body[f"{sname}_pos"].astype(np.float64)
        tris = body[f"{sname}_tris"].astype(np.int32)
        col = np.clip(body[f"{sname}_colors"].astype(np.float64), 0.0, 1.0)
        norm = compute_vertex_normals(pos, tris)
        meshes[sname] = {
            "pos": pos,
            "norm": norm,
            "color": col,
            "tris": tris,
        }

    # 총 정점 수 검사
    total_v = sum(len(m["pos"]) for m in meshes.values())
    total_t = sum(len(m["tris"]) for m in meshes.values())
    print(f"Total vertices: {total_v} (limit < 60000), Total tris: {total_t}")
    for k, m in meshes.items():
        print(f"  {k:16s}: verts={len(m['pos']):5d}, tris={len(m['tris']):5d}")
        assert len(m["pos"]) < 65535, f"{k} exceeds uint16 vertices!"
    assert total_v < 60000, f"Total vertices {total_v} >= 60000!"

    # 5. 3D AO 계산 (대표 활성 캐릭터 기준)
    print("Computing 3D raycast ambient occlusion...")
    occ_names = ["skin", "top_cloth", "leggings_cloth", "shoes", "face", "hair_main", "ponytail", "plinth_1"]
    occ_pos_list, occ_tri_list = [], []
    off = 0
    for oname in occ_names:
        om = meshes[oname]
        occ_pos_list.append(om["pos"])
        occ_tri_list.append(om["tris"] + off)
        off += len(om["pos"])
    occ_pos = np.vstack(occ_pos_list)
    occ_tris = np.vstack(occ_tri_list)

    for k, m in meshes.items():
        min_ao = 0.50 if k in ("skin", "face") else 0.28
        max_d = 0.18 if k in ("hair_main", "ponytail", "headband") else 0.22
        ao = compute_fast_ray_ao(m["pos"], m["norm"], occ_pos, occ_tris, max_dist=max_d, min_ao=min_ao)
        if k == "skin":
            # 얼굴 정면 영역은 다크서클/주름 어두워짐을 막기 위해 AO를 0.68 이상으로 부드럽게 유지
            face_front = m["pos"][:, 1] > 1.30
            ao = np.where(face_front, np.maximum(ao, 0.68), ao)
        if k == "face":
            ao = 0.45 + 0.55 * ao
        if k == "skin":
            t = np.clip((m["pos"][:, 1] - 1.20) / 0.08, 0, 1)
            ao = ao * (1 - t) + (0.45 + 0.55 * ao) * t   # 목의 밝기를 얼굴과 잇는다
        m["ao"] = ao

    # 6. 발 접지 그림자 생성
    foot_shadow = bake_foot_contact_shadow(meshes["shoes"]["pos"], meshes["shoes"]["tris"], meshes["plinth_1"]["pos"])

    # 7. 바이너리 패킹 (public/assets/heroine.bin.gz)
    header = {
        "version": 1,
        "groups": GROUPS,
        "exprs": EXPRS,
        "stats": {
            "totalVertices": total_v,
            "totalTris": total_t,
            "parts": {k: {"verts": len(m["pos"]), "tris": len(m["tris"])} for k, m in meshes.items()},
        },
        "anchors": {
            "footShadowWidth": foot_shadow["width"],
            "footShadowDepth": foot_shadow["depth"],
            "headPivot": head_pivot.tolist(),
            "ponytailPivot": doll["ponytail_pivot"].astype(float).tolist(),
            "waveShoulderPivot": body["wave_shoulder_pivot"].astype(float).tolist(),
            "waveElbowPivot": body["wave_elbow_pivot"].astype(float).tolist(),
            "waveWristPivot": body["wave_wrist_pivot"].astype(float).tolist(),
            "handGripPos": body["hand_grip_pos"].astype(float).tolist(),
            "handGripAxis": body["hand_grip_axis"].astype(float).tolist(),
            "handGripMorphsDown": body["hand_grip_morphs_down"].astype(float).tolist(),
            "handGripMorphsUp": body["hand_grip_morphs_up"].astype(float).tolist(),
            "handGripPostureSlouch": body["hand_grip_posture_slouch"].astype(float).tolist(),
            "handGripPostureTall": body["hand_grip_posture_tall"].astype(float).tolist(),
            "handGripRest": body["hand_grip_rest"].astype(float).tolist(),
            "restGroundPosSmall": body["rest_ground_pos_small"].astype(float).tolist(),
            "restGroundPosLarge": body["rest_ground_pos_large"].astype(float).tolist(),
            "headSlouchDeg": h_slouch_deg,
            "headSlouchOffset": h_slouch_off.tolist(),
            "headTallDeg": h_tall_deg,
            "headTallOffset": h_tall_off.tolist(),
            "headRestDeg": h_rest_deg,
            "headRestOffset": h_rest_off.tolist(),
            "upperArmChangePct": float(body["metrics_upper_arm_change_pct"]),
        },
        "meshes": {},
    }

    chunks: list[bytes] = []
    offset = 0

    def add_chunk(arr: np.ndarray) -> dict:
        nonlocal offset
        raw = arr.tobytes()
        info = {"offset": offset, "bytes": len(raw), "dtype": str(arr.dtype), "shape": list(arr.shape)}
        chunks.append(raw)
        offset += len(raw)
        return info

    def add_quant(arr: np.ndarray) -> dict:
        mx = float(np.max(np.abs(arr))) if arr.size else 1.0
        scale = mx / 32767.0 if mx > 1e-8 else 1.0
        q = np.clip(np.round(arr / scale), -32767, 32767).astype(np.int16)
        return {"scale": scale, **add_chunk(q)}

    def add_sparse(arr: np.ndarray, thresh: float = 1e-5) -> dict:
        mag = np.linalg.norm(arr, axis=1)
        idx = np.where(mag > thresh)[0].astype(np.uint16)
        vals = arr[idx]
        mx = float(np.max(np.abs(vals))) if vals.size else 1.0
        scale = mx / 32767.0 if mx > 1e-8 else 1.0
        q = np.clip(np.round(vals / scale), -32767, 32767).astype(np.int16)
        return {"scale": scale, "indices": add_chunk(idx), "values": add_chunk(q)}

    for k, m in meshes.items():
        mh: dict = {
            "vertexCount": len(m["pos"]),
            "triCount": len(m["tris"]),
            "pos": add_quant(m["pos"]),
            "norm": add_chunk(np.clip(np.round(m["norm"] * 32767.0), -32767, 32767).astype(np.int16)),
            "color": add_chunk(np.clip(np.round(m["color"] * 255.0), 0, 255).astype(np.uint8)),
            "ao": add_chunk(np.clip(np.round(m["ao"] * 255.0), 0, 255).astype(np.uint8)),
            "tris": add_chunk(m["tris"].astype(np.uint16)),
        }
        if "uv" in m:
            mh["uv"] = add_chunk(np.clip(np.round(m["uv"] * 65535.0), 0, 65535).astype(np.uint16))
        if "morphs_down" in m:
            mh["morphsDown"] = {g: add_sparse(m["morphs_down"][g]) for g in GROUPS}
            mh["morphsUp"] = {g: add_sparse(m["morphs_up"][g]) for g in GROUPS}
        if "posture_slouch" in m:
            mh["postureSlouch"] = add_sparse(m["posture_slouch"])
            mh["postureTall"] = add_sparse(m["posture_tall"])
            mh["rest"] = add_sparse(m["rest"])
        if "grip_hand" in m:
            mh["gripHand"] = add_sparse(m["grip_hand"])
        if "expr" in m:
            mh["expr"] = {e: add_sparse(m["expr"][e]) for e in EXPRS}
        if "wave_arm_weights" in m:
            mh["waveArmWeights"] = add_chunk(np.clip(np.round(m["wave_arm_weights"] * 255.0), 0, 255).astype(np.uint8))
        if "wave_forearm_weights" in m:
            mh["waveForearmWeights"] = add_chunk(np.clip(np.round(m["wave_forearm_weights"] * 255.0), 0, 255).astype(np.uint8))
        if "head_mask" in m:
            mh["headMask"] = add_chunk(m["head_mask"].astype(np.uint8))
        header["meshes"][k] = mh

    hb = json.dumps(header, separators=(",", ":")).encode("utf-8")
    payload = struct.pack("<I", len(hb)) + hb + b"".join(chunks)
    out_gz = OUT / "heroine.bin.gz"
    with gzip.open(out_gz, "wb", compresslevel=9) as f:
        f.write(payload)
    size_kb = out_gz.stat().st_size / 1024.0
    print(f"Wrote {out_gz} ({size_kb:.1f} KB gzipped, raw {len(payload)/1024:.1f} KB)")
    assert size_kb < 3800, f"Binary too large: {size_kb:.1f} KB"


if __name__ == "__main__":
    main()
