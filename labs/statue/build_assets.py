"""
도리포로스(Doryphoros, SMK KAS11, CC0) 고해상도 3D 스캔을 정제·감량·UV 언래핑하고
2구간(0 <-> 0.6 <-> 1.0) 근육 모프, 돌로 깎은 삼각팬티, 둥근 모서리 돌 받침,
발/기둥 접지 그림자 텍스처 및 경량 바이너리(statue.bin.gz)를 생성한다.
"""
from __future__ import annotations

import gzip
import json
import math
import os
import struct
from pathlib import Path
import numpy as np
import pyfqmr
import trimesh
import xatlas

import trunks
from PIL import Image, ImageDraw, ImageFilter
from scipy.sparse import csr_matrix, lil_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "raw_mpfb"
RAW.mkdir(parents=True, exist_ok=True)
OUT = ROOT / "public" / "assets"
OUT.mkdir(parents=True, exist_ok=True)

OBJ_PATH = Path(os.environ["STATUE_OBJ"])
GROUPS = ["chest", "back", "legs", "shoulder", "biceps", "triceps", "abs"]


def smoothstep(e0: float, e1: float, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def keep_largest_component(verts: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    n = len(verts)
    rows = np.concatenate([faces[:, 0], faces[:, 1], faces[:, 2]])
    cols = np.concatenate([faces[:, 1], faces[:, 2], faces[:, 0]])
    adj = csr_matrix((np.ones(len(rows)), (rows, cols)), shape=(n, n))
    _, labels = connected_components(adj, directed=False)
    best = int(np.argmax(np.bincount(labels)))
    f_mask = (labels[faces[:, 0]] == best) & (labels[faces[:, 1]] == best) & (labels[faces[:, 2]] == best)
    used = np.unique(faces[f_mask])
    remap = np.full(n, -1, dtype=np.int32)
    remap[used] = np.arange(len(used), dtype=np.int32)
    return verts[used], remap[faces[f_mask]]


def get_boundary_loops(faces: np.ndarray) -> list[list[int]]:
    dir_edges = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    edge_set = set(map(tuple, dir_edges))
    bdry = [(int(a), int(b)) for a, b in dir_edges if (int(b), int(a)) not in edge_set]
    nxt: dict[int, list[int]] = {}
    for a, b in bdry:
        nxt.setdefault(a, []).append(b)
    vis: set[int] = set()
    loops: list[list[int]] = []
    for a, _ in bdry:
        if a in vis:
            continue
        loop: list[int] = []
        cur = a
        while cur not in vis:
            vis.add(cur)
            loop.append(cur)
            cands = [x for x in nxt.get(cur, []) if x not in vis]
            if not cands:
                break
            cur = cands[0]
        if len(loop) >= 3:
            loops.append(loop)
    return loops


def ear_clip_2d(pts2d: np.ndarray, loop_indices: list[int], flip_winding: bool = False) -> list[list[int]]:
    """단순 2D 다각형을 Ear-Clipping으로 안정적으로 삼각화한다."""
    poly = list(range(len(loop_indices)))
    # 다각형 부호 면적 확인 (CCW가 양수)
    area = 0.0
    m = len(poly)
    for i in range(m):
        p0 = pts2d[poly[i]]
        p1 = pts2d[poly[(i + 1) % m]]
        area += p0[0] * p1[1] - p1[0] * p0[1]
    if area < 0:
        poly.reverse()

    def cross2(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    def in_tri(p, a, b, c):
        c1 = cross2(a, b, p)
        c2 = cross2(b, c, p)
        c3 = cross2(c, a, p)
        return c1 >= -1e-10 and c2 >= -1e-10 and c3 >= -1e-10

    tris: list[list[int]] = []
    guard = 0
    while len(poly) > 3 and guard < len(loop_indices) * 8:
        guard += 1
        found = False
        n = len(poly)
        for i in range(n):
            ia = poly[(i - 1) % n]
            ib = poly[i]
            ic = poly[(i + 1) % n]
            a, b, c = pts2d[ia], pts2d[ib], pts2d[ic]
            if cross2(a, b, c) <= 1e-10:
                continue
            ok = True
            for j in poly:
                if j in (ia, ib, ic):
                    continue
                if in_tri(pts2d[j], a, b, c):
                    ok = False
                    break
            if ok:
                tri = [loop_indices[ia], loop_indices[ib], loop_indices[ic]]
                if flip_winding:
                    tri = [tri[0], tri[2], tri[1]]
                tris.append(tri)
                poly.pop(i)
                found = True
                break
        if not found:
            # 퇴화 정점 제거 fallback
            break
    if len(poly) == 3:
        tri = [loop_indices[poly[0]], loop_indices[poly[1]], loop_indices[poly[2]]]
        if flip_winding:
            tri = [tri[0], tri[2], tri[1]]
        tris.append(tri)
    return tris


def slice_y_above(verts: np.ndarray, faces: np.ndarray, y_cut: float) -> tuple[np.ndarray, np.ndarray]:
    """y >= y_cut 평면 위쪽만 남기고, 절단된 바닥 루프를 평탄한 삼각형 캡으로 닫는다."""
    y = verts[:, 1]
    above = y >= y_cut
    new_verts = list(verts)
    edge_cache: dict[tuple[int, int], int] = {}

    def get_cut_vert(a: int, b: int) -> int:
        key = (min(a, b), max(a, b))
        if key in edge_cache:
            return edge_cache[key]
        ya, yb = y[a], y[b]
        t = (y_cut - ya) / (yb - ya + 1e-18)
        p = verts[a] + t * (verts[b] - verts[a])
        p[1] = y_cut
        idx = len(new_verts)
        new_verts.append(p)
        edge_cache[key] = idx
        return idx

    out_faces: list[list[int]] = []
    for f in faces:
        i0, i1, i2 = int(f[0]), int(f[1]), int(f[2])
        a0, a1, a2 = above[i0], above[i1], above[i2]
        cnt = int(a0) + int(a1) + int(a2)
        if cnt == 3:
            out_faces.append([i0, i1, i2])
        elif cnt == 0:
            continue
        elif cnt == 1:
            if a1:
                i0, i1, i2 = i1, i2, i0
            elif a2:
                i0, i1, i2 = i2, i0, i1
            out_faces.append([i0, get_cut_vert(i0, i1), get_cut_vert(i0, i2)])
        else:
            if not a1:
                i0, i1, i2 = i1, i2, i0
            elif not a2:
                i0, i1, i2 = i2, i0, i1
            c01, c02 = get_cut_vert(i0, i1), get_cut_vert(i0, i2)
            out_faces.append([c01, i1, i2])
            out_faces.append([c01, i2, c02])

    m = trimesh.Trimesh(
        vertices=np.array(new_verts, dtype=np.float64),
        faces=np.array(out_faces, dtype=np.int32),
        process=True,
    )
    sv, sf = keep_largest_component(m.vertices, m.faces)

    # 바닥 절단 루프 닫기 (y = y_cut, 법선은 -Y 방향이어야 함)
    loops = get_boundary_loops(sf)
    cap_faces: list[list[int]] = []
    for lp in loops:
        pts_y = sv[lp, 1]
        if np.max(np.abs(pts_y - y_cut)) < 0.5:
            # XZ 평면에서 (x, -z) 좌표로 삼각화하면 CCW -> +Y 법선이므로 flip하여 -Y 법선 만들기
            pts2d = np.column_stack([sv[lp, 0], sv[lp, 2]])
            tris = ear_clip_2d(pts2d, lp, flip_winding=False)
            # 첫 삼각형 법선 확인 후 -Y가 아니면 뒤집기
            if tris:
                a, b, c = sv[tris[0][0]], sv[tris[0][1]], sv[tris[0][2]]
                ny = np.cross(b - a, c - a)[1]
                if ny > 0:
                    tris = [[t[0], t[2], t[1]] for t in tris]
            cap_faces.extend(tris)

    all_f = np.vstack([sf, np.array(cap_faces, dtype=np.int32)]) if cap_faces else sf
    return sv, all_f


def close_small_boundary_holes(verts: np.ndarray, faces: np.ndarray, min_y: float = 0.05) -> tuple[np.ndarray, np.ndarray]:
    """바닥 절단면(y <= min_y) 외에 메시 중간에 뚫린 작은 구멍 경계 루프·매달린 1-face 날개를 정리한다."""
    cur_f = faces
    for _ in range(4):
        counts = np.bincount(cur_f.ravel(), minlength=len(verts))
        bad_v = (counts == 1) & (verts[:, 1] > min_y)
        if not np.any(bad_v):
            break
        cur_f = cur_f[~np.any(bad_v[cur_f], axis=1)]

    dir_edges = np.vstack([cur_f[:, [0, 1]], cur_f[:, [1, 2]], cur_f[:, [2, 0]]])
    edge_set = set(map(tuple, dir_edges))
    # 2개 경계 엣지만 있는 비정상 삼각형(예: (a,v), (v,b)만 경계이고 (a,b)는 이미 내부 엣지) 제거
    bdry_edges = [(int(a), int(b)) for a, b in dir_edges if (int(b), int(a)) not in edge_set and verts[a, 1] > min_y]
    if bdry_edges:
        bdry_v = set(x for e in bdry_edges for x in e)
        if len(bdry_edges) <= 3:
            # 1~3개 엣지 슬릿이면 해당 경계 정점이 포함된 극소 면만 확인
            for fi in range(len(cur_f)):
                t = cur_f[fi]
                if sum(int(vi) in bdry_v for vi in t) == 3:
                    # 2면 이상 경계에 걸쳐있는 플랩 삼각형 제거
                    eb = sum(((int(t[k]), int(t[(k + 1) % 3])) in bdry_edges) for k in range(3))
                    if eb >= 2:
                        cur_f = np.delete(cur_f, fi, axis=0)
                        break

    dir_edges = np.vstack([cur_f[:, [0, 1]], cur_f[:, [1, 2]], cur_f[:, [2, 0]]])
    edge_set = set(map(tuple, dir_edges))
    loops = get_boundary_loops(cur_f)
    extra_tris: list[list[int]] = []
    for lp in loops:
        pts = verts[lp]
        if float(pts[:, 1].max()) <= min_y:
            continue
        if len(lp) == 3:
            tri = [lp[0], lp[2], lp[1]]
            if (tri[0], tri[1]) in edge_set:
                tri = [lp[0], lp[1], lp[2]]
            extra_tris.append(tri)
        elif len(lp) > 3:
            cen = pts.mean(axis=0)
            _, _, vh = np.linalg.svd(pts - cen, full_matrices=False)
            p2d = np.column_stack([(pts - cen) @ vh[0], (pts - cen) @ vh[1]])
            tris_l = ear_clip_2d(p2d, lp, flip_winding=False)
            if tris_l:
                t0 = tris_l[0]
                if (t0[0], t0[1]) in edge_set or (t0[1], t0[2]) in edge_set or (t0[2], t0[0]) in edge_set:
                    tris_l = [[t[0], t[2], t[1]] for t in tris_l]
                extra_tris.extend(tris_l)
    if not extra_tris:
        return keep_largest_component(verts, cur_f)
    all_f = np.vstack([cur_f, np.array(extra_tris, dtype=np.int32)])
    return keep_largest_component(verts, all_f)


def remove_and_fill_pubic_region_m(verts: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    미터 좌표계에서 돌출된 성기와 주변 경계 찌꺼기·골짜기를 넉넉히 제거한 뒤,
    아랫배~치골~두 허벅지 사이를 완만하고 볼록한 한 면으로 매끈하게 다시 잇는다.
    """
    # 성기 돌출부와 우측/하단 경계 찌꺼기(x ~ +0.045, y ~ 0.78..0.88)까지 완전히 포함하는 도메인
    ell = (((verts[:, 0] - 0.008) / 0.055) ** 2 + ((verts[:, 1] - 0.822) / 0.068) ** 2) < 1.0
    rem_cand = ell & (verts[:, 2] > 0.205) & (verts[:, 1] > 0.755)
    cur_f = faces[~np.any(rem_cand[faces], axis=1)]

    # 매달린 1-face 정점 반복 제거로 단순 경계 유지
    for _ in range(10):
        counts = np.bincount(cur_f.ravel(), minlength=len(verts))
        bad_v = counts == 1
        if not np.any(bad_v):
            break
        cur_f = cur_f[~np.any(bad_v[cur_f], axis=1)]

    hv, hf = keep_largest_component(verts, cur_f)
    loops = [lp for lp in get_boundary_loops(hf) if float(hv[lp, 1].max()) > 0.05]
    assert len(loops) == 1, f"예상치 못한 치골 경계 루프 개수: {len(loops)}"
    loop = loops[0]

    # 구면/원통형 앞쪽 좌표 (atan2(x-0.008, z-0.12), y)로 투영해 접힘 없는 단조 다각형 삼각화
    lp_pts = hv[loop]
    ang_u = np.arctan2(lp_pts[:, 0] - 0.008, lp_pts[:, 2] - 0.12)
    pts2d = np.column_stack([ang_u, lp_pts[:, 1]])
    patch_tris = ear_clip_2d(pts2d, loop, flip_winding=False)
    if patch_tris:
        a, b, c = hv[patch_tris[0][0]], hv[patch_tris[0][1]], hv[patch_tris[0][2]]
        if np.cross(b - a, c - a)[2] < 0:
            patch_tris = [[t[0], t[2], t[1]] for t in patch_tris]

    # 패치 내부 세분화 (1-4 분할 2회 -> 고밀도 정점 확보)
    vert_list = list(hv)
    bdry_set = set(loop)
    patch_arr = np.array(patch_tris, dtype=np.int32)
    interior_verts: set[int] = set()

    for _ in range(2):
        edge_mid: dict[tuple[int, int], int] = {}

        def get_mid(u: int, w: int) -> int | None:
            if u in bdry_set and w in bdry_set:
                iu = loop.index(u)
                iw = loop.index(w)
                if abs(iu - iw) == 1 or abs(iu - iw) == len(loop) - 1:
                    return None
            key = (min(u, w), max(u, w))
            if key in edge_mid:
                return edge_mid[key]
            mid = 0.5 * (vert_list[u] + vert_list[w])
            idx = len(vert_list)
            vert_list.append(mid)
            edge_mid[key] = idx
            interior_verts.add(idx)
            return idx

        next_tris: list[list[int]] = []
        for t in patch_arr:
            i0, i1, i2 = int(t[0]), int(t[1]), int(t[2])
            m01 = get_mid(i0, i1)
            m12 = get_mid(i1, i2)
            m20 = get_mid(i2, i0)
            valid_m = [x for x in (m01, m12, m20) if x is not None]
            if len(valid_m) == 3:
                next_tris.extend(
                    [[i0, m01, m20], [m01, i1, m12], [m20, m12, i2], [m01, m12, m20]]
                )
            elif len(valid_m) == 2:
                if m01 is None:
                    next_tris.extend([[i0, i1, m12], [i0, m12, m20], [m20, m12, i2]])
                elif m12 is None:
                    next_tris.extend([[i1, i2, m20], [i1, m20, m01], [m01, m20, i0]])
                else:
                    next_tris.extend([[i2, i0, m01], [i2, m01, m12], [m12, m01, i1]])
            elif len(valid_m) == 1:
                if m01 is not None:
                    next_tris.extend([[i0, m01, i2], [m01, i1, i2]])
                elif m12 is not None:
                    next_tris.extend([[i1, m12, i0], [m12, i2, i0]])
                else:
                    next_tris.extend([[i2, m20, i1], [m20, i0, i1]])
            else:
                next_tris.append([i0, i1, i2])
        patch_arr = np.array(next_tris, dtype=np.int32)

    all_verts = np.array(vert_list, dtype=np.float64)
    all_faces = np.vstack([hf, patch_arr])

    # 경계 3-ring까지 포함한 국소 서브그래프에서 바이하모닉 보간
    adj: list[set[int]] = [set() for _ in range(len(all_verts))]
    for f in all_faces:
        a, b, c = int(f[0]), int(f[1]), int(f[2])
        adj[a].update((b, c))
        adj[b].update((a, c))
        adj[c].update((a, b))

    ring1 = set().union(*(adj[b] for b in bdry_set))
    ring2 = set().union(*(adj[r] for r in ring1))
    ring3 = set().union(*(adj[r] for r in ring2))
    local_nodes = sorted(interior_verts | bdry_set | ring1 | ring2 | ring3)
    g2l = {g: i for i, g in enumerate(local_nodes)}
    nl = len(local_nodes)

    L = lil_matrix((nl, nl), dtype=np.float64)
    is_free = np.zeros(nl, dtype=bool)
    # 경계 바로 1-ring까지 자유도를 일부 열어 경계 꺾임/찌꺼기 제거
    free_set = interior_verts | bdry_set
    for i, g in enumerate(local_nodes):
        nbrs = [g2l[nb] for nb in adj[g] if nb in g2l]
        if g in free_set:
            is_free[i] = True
        if nbrs:
            L[i, i] = 1.0
            w = -1.0 / len(nbrs)
            for j in nbrs:
                L[i, j] = w
        else:
            L[i, i] = 1.0

    L_csr = L.tocsr()
    B = L_csr @ L_csr
    M = lil_matrix((nl, nl), dtype=np.float64)
    rhs = np.zeros((nl, 3), dtype=np.float64)
    B_coo = B.tocoo()
    for r, c, v_val in zip(B_coo.row, B_coo.col, B_coo.data):
        if is_free[r]:
            M[r, c] = v_val
    for i, g in enumerate(local_nodes):
        if not is_free[i]:
            M[i, i] = 1.0
            rhs[i] = all_verts[g]

    solved = spsolve(M.tocsr(), rhs)
    for i, g in enumerate(local_nodes):
        if is_free[i]:
            all_verts[g] = solved[i]

    # 치골~아랫배~사타구니 접합부 앞면을 12회 라플라시안 + Taubin으로 매끈한 완만 볼록면으로 정돈
    pelvis_front_zone = sorted(
        vi
        for vi in range(len(all_verts))
        if (
            abs(all_verts[vi, 0] - 0.008) < 0.064
            and 0.758 < all_verts[vi, 1] < 0.892
            and all_verts[vi, 2] > 0.200
        )
    )
    zone_set = set(pelvis_front_zone)
    for _ in range(14):
        nxt_v = all_verts.copy()
        for g in pelvis_front_zone:
            nbrs = list(adj[g])
            if nbrs:
                w_z = 0.65 if g in free_set else 0.40
                nxt_v[g] = (1.0 - w_z) * all_verts[g] + w_z * all_verts[nbrs].mean(axis=0)
        all_verts = nxt_v

    # 미세한 볼록 돔 보정 (오목 패임 없이 완만하고 매끈한 앞면 보장)
    for g in pelvis_front_zone:
        dx = (all_verts[g, 0] - 0.008) / 0.056
        dy = (all_verts[g, 1] - 0.828) / 0.062
        r2 = dx * dx + dy * dy
        if r2 < 1.0:
            bump = 0.0032 * ((1.0 - r2) ** 2)
            all_verts[g, 2] += bump

    for _ in range(6):
        nxt_v = all_verts.copy()
        for g in zone_set:
            nbrs = list(adj[g])
            if nbrs:
                nxt_v[g] = 0.55 * all_verts[g] + 0.45 * all_verts[nbrs].mean(axis=0)
        all_verts = nxt_v

    return all_verts, all_faces


def heal_scan_pinholes(verts: np.ndarray, faces: np.ndarray) -> np.ndarray:
    """
    고해상도 스캔의 등 가운데 검은 구멍·가슴·팔꿈치·허벅지 등의 작은 구멍/피트(pinhole)를
    원본 단계에서 탐지해 주변 곡면으로 메우고 국소 평활화한다.
    """
    n = len(verts)
    rows = np.concatenate([faces[:, 0], faces[:, 1], faces[:, 2], faces[:, 1], faces[:, 2], faces[:, 0]])
    cols = np.concatenate([faces[:, 1], faces[:, 2], faces[:, 0], faces[:, 0], faces[:, 1], faces[:, 2]])
    adj_m = csr_matrix((np.ones(len(rows), dtype=np.float32), (rows, cols)), shape=(n, n))
    adj_m.sum_duplicates()
    adj_m.data[:] = 1.0
    deg = np.maximum(np.asarray(adj_m.sum(axis=1)).ravel(), 1.0).astype(np.float64)[:, None]

    # 국소 10회 & 중규모 28회 라플라시안 기준면 계산
    sm10 = verts.copy()
    for _ in range(10):
        sm10 = 0.5 * sm10 + 0.5 * ((adj_m @ sm10) / deg)

    sm28 = sm10.copy()
    for _ in range(18):
        sm28 = 0.5 * sm28 + 0.5 * ((adj_m @ sm28) / deg)

    m_sm = trimesh.Trimesh(vertices=sm10, faces=faces, process=False)
    sm_n = m_sm.vertex_normals.astype(np.float64)
    m_raw = trimesh.Trimesh(vertices=verts, faces=faces, process=False)
    raw_n = m_raw.vertex_normals.astype(np.float64)

    # 이웃 노멀과 각도 차이
    n_avg = (adj_m @ raw_n) / deg
    n_avg /= np.maximum(np.linalg.norm(n_avg, axis=1, keepdims=True), 1e-8)
    n_dot = np.sum(raw_n * n_avg, axis=1)

    pit10 = np.sum((verts - sm10) * sm_n, axis=1)
    pit28 = np.sum((verts - sm28) * sm_n, axis=1)

    x, y, z = verts[:, 0], verts[:, 1], verts[:, 2]
    # 해부학 고유 요철(얼굴·머리카락·귀·손가락·발가락·배꼽·겨드랑이·사타구니·나무기둥) 제외
    heal_domain = (y > 0.20) & (y < 1.425)
    heal_domain &= ~((x < -0.175) & (y < 0.90))  # 오른손/손목
    heal_domain &= ~((x > 0.235) & (y > 1.04))   # 왼손/창
    heal_domain &= ~((y < 0.74) & (x < -0.04) & (z < 0.08))  # 나무기둥
    heal_domain &= ~((y > 1.20) & (y < 1.38) & (np.abs(x) > 0.12) & (np.abs(x) < 0.225))  # 겨드랑이
    heal_domain &= ~((y < 0.87) & (np.abs(x - 0.012) < 0.045) & (z < 0.16))  # 둔부 골/회음부
    heal_domain &= ~((np.abs(x - 0.012) < 0.016) & (y > 1.01) & (y < 1.055) & (z > 0.22))  # 배꼽

    # 작은 피트(pit10 < -0.55mm), 국소 스파이크(n_dot < 0.89), 등/허벅지 중규모 구멍(pit28 < -1.8mm & n_dot < 0.96)
    pinhole_mask = heal_domain & (
        (pit10 < -0.00055)
        | (n_dot < 0.89)
        | ((pit28 < -0.0018) & (n_dot < 0.965))
    )
    # 2-ring 확장 가중치
    w_heal = pinhole_mask.astype(np.float64)
    for _ in range(3):
        w_heal = np.maximum(w_heal, 0.72 * ((adj_m @ w_heal) / deg[:, 0]))
    w_heal = np.clip(w_heal * heal_domain, 0.0, 1.0)

    out = verts.copy()
    # 깊은 구멍은 sm28 쪽으로, 미세 피트는 sm10 쪽으로 복원
    deep_w = np.clip((-pit28 - 0.0012) / 0.0030, 0.0, 1.0) * w_heal
    target = (1.0 - deep_w[:, None]) * sm10 + deep_w[:, None] * sm28
    out = (1.0 - w_heal[:, None]) * out + w_heal[:, None] * target

    # 경계 전이 부드럽게 6회 국소 평활화
    for _ in range(6):
        nbr = (adj_m @ out) / deg
        out = out + (0.55 * w_heal[:, None]) * (nbr - out)

    print(f"  Healed scan pinholes/pits: {int(pinhole_mask.sum())} seed verts, {int((w_heal > 0.1).sum())} affected verts")
    return out


def prepare_highres_scan() -> tuple[np.ndarray, np.ndarray]:
    """원본 OBJ 로드 -> 수평 보정 -> 밑판 제거 -> 1.73m 정규화 -> 구멍 닫기 -> 성기/골반 앞면 정제 -> 스캔 피트 메우기."""
    print(f"Loading original scan: {OBJ_PATH.name}")
    mesh = trimesh.load(OBJ_PATH, process=False)
    v, f = keep_largest_component(mesh.vertices.astype(np.float64), mesh.faces.astype(np.int32))
    m_tmp = trimesh.Trimesh(vertices=v, faces=f, process=False)
    vn = m_tmp.vertex_normals.astype(np.float64)

    # 밑판 윗면 법선 보정
    up_mask = (v[:, 1] >= 130) & (v[:, 1] <= 153) & (vn[:, 1] > 0.85)
    pts = v[up_mask]
    A = np.column_stack([pts[:, 0], pts[:, 2], np.ones(len(pts))])
    coef, _, _, _ = np.linalg.lstsq(A, pts[:, 1], rcond=None)
    n_plane = np.array([-coef[0], 1.0, -coef[1]])
    n_plane /= np.linalg.norm(n_plane)
    axis = np.cross(n_plane, np.array([0.0, 1.0, 0.0]))
    ang = np.arcsin(np.linalg.norm(axis))
    R = trimesh.transformations.rotation_matrix(ang, axis / np.linalg.norm(axis))[:3, :3]
    vl = v @ R.T

    # 밑판 절단 및 바닥 캡
    y_cut = 151.0
    sv, sf = slice_y_above(vl, f, y_cut)

    # 미터 단위 정규화 (y=0 바닥, y=1.73 정수리, XZ 발·몸통 균형 중심)
    y_max = float(sv[:, 1].max())
    scale = 1.73 / (y_max - y_cut)
    sv_m = (sv - np.array([0.0, y_cut, 0.0])) * scale
    sv_m[:, 2] -= 0.025

    # 스캔 상단 작은 개방 구멍 닫기
    sv_m, sf = close_small_boundary_holes(sv_m, sf, min_y=0.05)

    # 성기 제거 및 골반 앞면 매끈한 볼록 곡면 재구성
    cv_m, cf = remove_and_fill_pubic_region_m(sv_m, sf)

    # 등·가슴·팔꿈치·허벅지 등의 스캔 작은 구멍/피트 메우기
    cv_m = heal_scan_pinholes(cv_m, cf)
    cv_m = calm_thigh_groove(cv_m, cf)

    m_chk = trimesh.Trimesh(vertices=cv_m, faces=cf, process=False)
    print(
        f"High-res cleaned mesh: verts={len(cv_m)}, tris={len(cf)}, "
        f"watertight={m_chk.is_watertight}, y=[{cv_m[:,1].min():.4f}, {cv_m[:,1].max():.4f}]"
    )
    assert m_chk.is_watertight, "High-res cleaned mesh is not watertight!"
    return cv_m, cf


def calm_thigh_groove(verts: np.ndarray, faces: np.ndarray, passes: int = 40) -> np.ndarray:
    """두 허벅지가 맞닿은 앞뒤 골의 스캔 찌꺼기와 겹친 면을 편다."""
    x, y = verts[:, 0], verts[:, 1]
    w = (1.0 - smoothstep(0.032, 0.066, np.abs(x - 0.010))) * smoothstep(0.60, 0.66, y) * (1.0 - smoothstep(0.86, 0.91, y))
    e = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    a = csr_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), shape=(len(verts),) * 2)
    deg = np.maximum(np.asarray(a.sum(axis=1)), 1.0)
    w = 0.6 * w[:, None]
    out = verts.copy()
    for _ in range(passes):
        out = out * (1.0 - w) + ((a @ out) / deg) * w
    return out


def unfold_flipped(verts: np.ndarray, faces: np.ndarray, hi_v: np.ndarray, hi_f: np.ndarray) -> np.ndarray:
    """줄이는 과정에서 뒤집힌 면을 이웃 평균으로 펴 빛 얼룩을 없앤다."""
    hi_n = trimesh.Trimesh(hi_v, hi_f, process=False).vertex_normals
    tree = cKDTree(hi_v)
    e = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    a = csr_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), shape=(len(verts),) * 2)
    deg = np.maximum(np.asarray(a.sum(axis=1)), 1.0)
    out = verts.copy()
    for _ in range(12):
        fn = np.cross(out[faces[:, 1]] - out[faces[:, 0]], out[faces[:, 2]] - out[faces[:, 0]])
        c = out[faces].mean(axis=1)
        bad = (np.sum(fn * hi_n[tree.query(c)[1]], axis=1) < 0) & (c[:, 1] > 0.03)
        if not bad.any():
            break
        v = np.unique(faces[bad])
        out[v] = 0.4 * out[v] + 0.6 * ((a @ out) / deg)[v]
    print(f"  남은 뒤집힌 면: {int(bad.sum())}")
    return out


def split_y_open(verts: np.ndarray, faces: np.ndarray, y_cut: float):
    """y_cut 평면을 기준으로 위(y >= y_cut)와 아래(y <= y_cut)를 열린 경계로 정확히 분리한다."""
    y = verts[:, 1]
    above = y >= y_cut

    def clip_half(keep_above: bool):
        cond = above if keep_above else (~above | (np.abs(y - y_cut) < 1e-12))
        new_verts = list(verts)
        edge_cache: dict[tuple[int, int], int] = {}

        def get_cut_vert(a: int, b: int) -> int:
            key = (min(a, b), max(a, b))
            if key in edge_cache:
                return edge_cache[key]
            ya, yb = y[a], y[b]
            t = (y_cut - ya) / (yb - ya + 1e-18)
            p = verts[a] + t * (verts[b] - verts[a])
            p[1] = y_cut
            idx = len(new_verts)
            new_verts.append(p)
            edge_cache[key] = idx
            return idx

        out_faces: list[list[int]] = []
        for f in faces:
            i0, i1, i2 = int(f[0]), int(f[1]), int(f[2])
            a0, a1, a2 = cond[i0], cond[i1], cond[i2]
            cnt = int(a0) + int(a1) + int(a2)
            if cnt == 3:
                out_faces.append([i0, i1, i2])
            elif cnt == 0:
                continue
            elif cnt == 1:
                if a1:
                    i0, i1, i2 = i1, i2, i0
                elif a2:
                    i0, i1, i2 = i2, i0, i1
                out_faces.append([i0, get_cut_vert(i0, i1), get_cut_vert(i0, i2)])
            else:
                if not a1:
                    i0, i1, i2 = i1, i2, i0
                elif not a2:
                    i0, i1, i2 = i2, i0, i1
                c01, c02 = get_cut_vert(i0, i1), get_cut_vert(i0, i2)
                out_faces.append([c01, i1, i2])
                out_faces.append([c01, i2, c02])

        m = trimesh.Trimesh(
            vertices=np.array(new_verts, dtype=np.float64),
            faces=np.array(out_faces, dtype=np.int32),
            process=True,
        )
        return keep_largest_component(m.vertices, m.faces)

    return clip_half(True), clip_half(False)


def decimate_and_unwrap(hi_v: np.ndarray, hi_f: np.ndarray):
    """y=1.42 경계 보존으로 머리(~22k tris)와 몸통(~62k tris)을 분리 감량 후 결합하고 xatlas UV 언래핑한다."""
    (head_v, head_f), (body_v, body_f) = split_y_open(hi_v, hi_f, 1.42)

    s_head = pyfqmr.Simplify()
    s_head.setMesh(head_v.astype(np.float64), head_f.astype(np.int32))
    s_head.simplify_mesh(target_count=22000, aggressiveness=6, preserve_border=True, verbose=False)
    dh_v, dh_f, _ = s_head.getMesh()

    body_target = 62000
    best = None
    for attempt in range(4):
        s_body = pyfqmr.Simplify()
        s_body.setMesh(body_v.astype(np.float64), body_f.astype(np.int32))
        s_body.simplify_mesh(target_count=body_target, aggressiveness=7, preserve_border=True, verbose=False)
        db_v, db_f, _ = s_body.getMesh()

        # y=1.42 경계 정점 미세 스냅 후 결합
        h_bdry = np.where(np.abs(dh_v[:, 1] - 1.42) < 1e-4)[0]
        b_bdry = np.where(np.abs(db_v[:, 1] - 1.42) < 1e-4)[0]
        db_v_snap = db_v.copy()
        if len(h_bdry) and len(b_bdry):
            ht = cKDTree(dh_v[h_bdry])
            d_sn, idx_sn = ht.query(db_v_snap[b_bdry])
            close_m = d_sn < 0.004
            db_v_snap[b_bdry[close_m]] = dh_v[h_bdry[idx_sn[close_m]]]

        comb_v = np.vstack([dh_v, db_v_snap])
        comb_f = np.vstack([dh_f, db_f + len(dh_v)])
        m_d = trimesh.Trimesh(vertices=comb_v, faces=comb_f, process=True)
        dv, df = keep_largest_component(m_d.vertices, m_d.faces)

        # 경계 이음선 미세 구멍이 남으면 삼각화로 닫기
        bdry_loops = get_boundary_loops(df)
        if bdry_loops:
            extra_tris = []
            for lp in bdry_loops:
                if len(lp) == 3:
                    extra_tris.append(lp)
                elif len(lp) > 3:
                    pts_l = dv[lp]
                    cen = pts_l.mean(axis=0)
                    _, _, vh = np.linalg.svd(pts_l - cen, full_matrices=False)
                    p2d = np.column_stack([(pts_l - cen) @ vh[0], (pts_l - cen) @ vh[1]])
                    tris_l = ear_clip_2d(p2d, lp)
                    if tris_l:
                        # 인접 삼각형의 반대 방향(경계 방향 맞춤)
                        extra_tris.extend([[t[0], t[2], t[1]] for t in tris_l])
            if extra_tris:
                df = np.vstack([df, np.array(extra_tris, dtype=np.int32)])

        atlas = xatlas.Atlas()
        atlas.add_mesh(dv.astype(np.float32), df.astype(np.uint32))
        co = xatlas.ChartOptions()
        po = xatlas.PackOptions()
        po.padding = 5
        po.resolution = 1024
        po.bilinear = True
        atlas.generate(co, po)
        vmapping, indices, uvs = atlas.get_mesh(0)
        n_split = len(vmapping)
        print(
            f"  Decimate attempt {attempt}: head_tris={len(dh_f)} + body_tris={len(db_f)} "
            f"-> dec_v={len(dv)}, uv_split_v={n_split}"
        )
        best = (dv, df, vmapping, indices, uvs)
        if 50000 <= n_split <= 56000:
            break
        body_target = int(body_target * (53000.0 / max(n_split, 1)))

    dv, df, vmapping, indices, uvs = best
    dv = unfold_flipped(dv, df, hi_v, hi_f)
    split_pos = dv[vmapping].astype(np.float64)
    split_tris = indices.astype(np.int32)
    split_uv = uvs.astype(np.float64)

    # 동일 3D 좌표(vmapping 동일)끼리 묶는 weld 그룹 & welded adjacency 구성
    weld_groups_dict: dict[int, list[int]] = {}
    for split_idx, orig_idx in enumerate(vmapping):
        weld_groups_dict.setdefault(int(orig_idx), []).append(split_idx)
    weld_groups = [grp for grp in weld_groups_dict.values() if len(grp) > 1]

    # welded adjacency (모프/스무딩 시 UV 시임을 가로질러 연속 동작하도록)
    n_orig = len(dv)
    orig_adj: list[set[int]] = [set() for _ in range(n_orig)]
    for t in df:
        a, b, c = int(t[0]), int(t[1]), int(t[2])
        orig_adj[a].update((b, c))
        orig_adj[b].update((a, c))
        orig_adj[c].update((a, b))

    return {
        "orig_pos": dv.astype(np.float64),
        "orig_tris": df.astype(np.int32),
        "orig_adj": orig_adj,
        "vmapping": vmapping.astype(np.int32),
        "pos": split_pos,
        "tris": split_tris,
        "uv": split_uv,
        "weld_groups": weld_groups,
    }


def compute_normals_tangents_welded(
    pos: np.ndarray, uv: np.ndarray, tris: np.ndarray, weld_groups: list[list[int]]
) -> tuple[np.ndarray, np.ndarray]:
    """시임 용접을 반영한 스무스 정점 노멀과 Mikk-스타일 접선 계산."""
    p0 = pos[tris[:, 0]]
    p1 = pos[tris[:, 1]]
    p2 = pos[tris[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)

    v_n = np.zeros_like(pos)
    for k in range(3):
        np.add.at(v_n, tris[:, k], fn)

    # 시임 정점끼리 노멀 합산 공유
    for grp in weld_groups:
        s = v_n[grp].sum(axis=0)
        v_n[grp] = s

    v_n /= np.maximum(np.linalg.norm(v_n, axis=1, keepdims=True), 1e-12)

    # Tangent / Bitangent
    u0, u1, u2 = uv[tris[:, 0]], uv[tris[:, 1]], uv[tris[:, 2]]
    e1, e2 = p1 - p0, p2 - p0
    du1, du2 = u1 - u0, u2 - u0
    det = du1[:, 0] * du2[:, 1] - du2[:, 0] * du1[:, 1]
    inv = np.where(np.abs(det) > 1e-12, 1.0 / np.where(np.abs(det) > 1e-12, det, 1.0), 0.0)
    t_tri = (e1 * du2[:, 1:2] - e2 * du1[:, 1:2]) * inv[:, None]
    b_tri = (e2 * du1[:, 0:1] - e1 * du2[:, 0:1]) * inv[:, None]

    v_t = np.zeros_like(pos)
    v_b = np.zeros_like(pos)
    for k in range(3):
        np.add.at(v_t, tris[:, k], t_tri)
        np.add.at(v_b, tris[:, k], b_tri)

    v_t = v_t - v_n * np.sum(v_n * v_t, axis=1, keepdims=True)
    tnorm = np.linalg.norm(v_t, axis=1, keepdims=True)
    # 퇴화 접선 fallback
    deg = (tnorm[:, 0] < 1e-10)
    if np.any(deg):
        up = np.where(np.abs(v_n[deg, 1:2]) < 0.9, np.array([0.0, 1.0, 0.0]), np.array([1.0, 0.0, 0.0]))
        v_t[deg] = np.cross(up, v_n[deg])
        tnorm = np.linalg.norm(v_t, axis=1, keepdims=True)
    v_t /= np.maximum(tnorm, 1e-12)
    hand = np.where(np.sum(np.cross(v_n, v_t) * v_b, axis=1) < 0.0, -1.0, 1.0)
    tan4 = np.column_stack([v_t, hand])
    return v_n, tan4


def segment_dist_and_proj(p: np.ndarray, a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    ab = b - a
    len2 = float(np.dot(ab, ab))
    t = np.clip(((p - a) @ ab) / max(len2, 1e-12), 0.0, 1.0)
    closest = a + t[:, None] * ab
    vec = p - closest
    dist = np.linalg.norm(vec, axis=1)
    return dist, t, vec


def laplacian_smooth_scalar(val: np.ndarray, adj: list[set[int]], passes: int = 4, lam: float = 0.5) -> np.ndarray:
    n = len(val)
    rows = []
    cols = []
    for i, nbrs in enumerate(adj):
        for j in nbrs:
            rows.append(i)
            cols.append(j)
    adj_m = csr_matrix((np.ones(len(rows), dtype=np.float64), (rows, cols)), shape=(n, n))
    deg = np.maximum(np.asarray(adj_m.sum(axis=1)).ravel(), 1.0)
    out = val.astype(np.float64).copy()
    for _ in range(passes):
        avg = (adj_m @ out) / deg
        out = (1.0 - lam) * out + lam * avg
    return out


def taubin_smooth_positions(
    pos: np.ndarray, adj: list[set[int]], movable: np.ndarray, passes: int = 20, lam: float = 0.5, mu: float = -0.52
) -> np.ndarray:
    """볼륨 수축 없이 표면을 매끄럽게 다듬는 고속 행렬 기반 Taubin 평활화."""
    n = len(pos)
    rows = []
    cols = []
    for i, nbrs in enumerate(adj):
        for j in nbrs:
            rows.append(i)
            cols.append(j)
    adj_m = csr_matrix((np.ones(len(rows), dtype=np.float64), (rows, cols)), shape=(n, n))
    deg = np.maximum(np.asarray(adj_m.sum(axis=1)).ravel(), 1.0)[:, None]
    mov = movable[:, None]
    out = pos.astype(np.float64).copy()
    for _ in range(passes):
        for w in (lam, mu):
            avg = (adj_m @ out) / deg
            out = out + (w * mov) * (avg - out)
    return out


def measure_slice_circumference(
    verts: np.ndarray,
    tris: np.ndarray,
    y_plane: float,
    tri_mask: np.ndarray | None = None,
) -> float:
    """지정된 Y 수평 단면과 선택된 메시 삼각형의 교차 세그먼트 둘레(m)를 정밀 측정한다."""
    use_tris = tris[tri_mask] if tri_mask is not None else tris
    y = verts[:, 1] - y_plane
    y = np.where(np.abs(y) < 1e-7, 1e-7, y)
    y0 = y[use_tris[:, 0]]
    y1 = y[use_tris[:, 1]]
    y2 = y[use_tris[:, 2]]
    s0, s1, s2 = y0 > 0, y1 > 0, y2 > 0
    hit = ~((s0 == s1) & (s1 == s2))
    hit_tris = use_tris[hit]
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


def measure_and_print_circumferences(
    orig_pos: np.ndarray,
    orig_tris: np.ndarray,
    deltas_down: dict[str, np.ndarray],
    deltas_up: dict[str, np.ndarray],
    is_r_arm_geo: np.ndarray,
    is_l_arm_geo: np.ndarray,
):
    """0.0, 0.6, 1.0 상태에서 위팔·허벅지·가슴·허리 실제 단면 둘레(cm)와 0.6 대비 비율(%)을 측정·출력한다."""
    p_06 = orig_pos
    p_00 = orig_pos + sum(deltas_down.values())
    p_10 = orig_pos + sum(deltas_up.values())

    is_arm_tri = np.any((is_r_arm_geo | is_l_arm_geo)[orig_tris], axis=1)
    r_arm_tri = np.all(is_r_arm_geo[orig_tris], axis=1)
    torso_tri = ~is_arm_tri
    # 오른허벅지 단면(y=0.72): 몸통/다리 중심선 x < 0.012 이고 나무기둥 뒤쪽(z < 0.015) 제외
    tri_cx = orig_pos[orig_tris].mean(axis=1)
    r_thigh_tri = torso_tri & (tri_cx[:, 0] < 0.012) & (tri_cx[:, 2] > 0.015)

    def measure_all(pts: np.ndarray) -> dict[str, float]:
        return {
            "upper_arm": measure_slice_circumference(pts, orig_tris, 1.17, r_arm_tri),
            "thigh": measure_slice_circumference(pts, orig_tris, 0.72, r_thigh_tri),
            "chest": measure_slice_circumference(pts, orig_tris, 1.24, torso_tri),
            "waist": measure_slice_circumference(pts, orig_tris, 1.02, torso_tri),
        }

    m00 = measure_all(p_00)
    m06 = measure_all(p_06)
    m10 = measure_all(p_10)

    print("  Cross-section circumferences (0.6 = 100%):")
    for k, label in [("upper_arm", "UpperArm"), ("thigh", "Thigh"), ("chest", "Chest"), ("waist", "Waist")]:
        c0, c6, c1 = m00[k] * 100.0, m06[k] * 100.0, m10[k] * 100.0
        r0 = (c0 / max(c6, 1e-6)) * 100.0
        r1 = (c1 / max(c6, 1e-6)) * 100.0
        print(f"    {label:9s}: 0.0={c0:5.1f}cm ({r0:5.1f}%) | 0.6={c6:5.1f}cm (100.0%) | 1.0={c1:5.1f}cm ({r1:5.1f}%)")


def build_weights_and_morphs(body: dict) -> tuple[dict[str, np.ndarray], dict[str, np.ndarray], dict[str, np.ndarray]]:
    """
    감량된 원본 정점(orig_pos) 위에서 메시 측지 거리(BFS/Dijkstra)로 팔·손·손목과 몸통·허벅지를 분리하고,
    7개 부위 가중치 및 2구간 모프(0 <-> 0.6 <-> 1.0)를 계산한 뒤 UV 분할 정점(vmapping)으로 사상한다.
    """
    p = body["orig_pos"]
    adj = body["orig_adj"]
    orig_tris = body["orig_tris"]
    n = len(p)
    x, y, z = p[:, 0], p[:, 1], p[:, 2]

    m_o = trimesh.Trimesh(vertices=p, faces=orig_tris, process=False)
    vn = m_o.vertex_normals.astype(np.float64)

    # 1. 메시 표면 측지 거리(Dijkstra)로 오른팔/왼팔과 손·손목 정확 분리 (허벅지·손 유클리드 간섭 0%)
    edges = np.vstack([orig_tris[:, [0, 1]], orig_tris[:, [1, 2]], orig_tris[:, [2, 0]]])
    d_edges = np.linalg.norm(p[edges[:, 0]] - p[edges[:, 1]], axis=1)
    geo_graph = csr_matrix(
        (
            np.concatenate([d_edges, d_edges]),
            (np.concatenate([edges[:, 0], edges[:, 1]]), np.concatenate([edges[:, 1], edges[:, 0]])),
        ),
        shape=(n, n),
    )

    rh_seeds = np.where((x < -0.20) & (y < 0.74) & (y > 0.68))[0]
    lh_seeds = np.where((x > 0.25) & (y > 1.08) & (y < 1.22) & (z > 0.28))[0]
    d_geo_rh = dijkstra(geo_graph, directed=False, indices=rh_seeds, min_only=True)
    d_geo_lh = dijkstra(geo_graph, directed=False, indices=lh_seeds, min_only=True)

    # 해부학 세그먼트 정의 (미터 좌표계)
    S_R = np.array([-0.172, 1.355, 0.065])
    E_R = np.array([-0.228, 1.080, 0.065])
    W_R = np.array([-0.238, 0.855, 0.225])

    S_L = np.array([0.242, 1.375, 0.045])
    E_L = np.array([0.312, 1.125, -0.005])
    W_L = np.array([0.300, 1.180, 0.245])

    d_r_uarm, t_r_uarm, vec_r_uarm = segment_dist_and_proj(p, S_R, E_R)
    d_l_uarm, t_l_uarm, vec_l_uarm = segment_dist_and_proj(p, S_L, E_L)

    # 측지 거리 기반 팔 분리 (오른손과 오른허벅지 사이 1.6m+ 측지 거리 차이로 100% 분리)
    is_r_arm_geo = (d_geo_rh < 1.06) & (x < -0.155)
    is_l_arm_geo = (d_geo_lh < 1.02) & (x > 0.195)
    is_arm = smoothstep(0.0, 1.0, laplacian_smooth_scalar((is_r_arm_geo | is_l_arm_geo).astype(np.float64), adj, passes=3))
    is_torso = 1.0 - is_arm

    # 불변 영역 마스크
    is_trunk = ((y < 0.72) & (x < -0.055) & (z < 0.005)) | ((y < 0.62) & (x < -0.075) & (z < 0.035))
    trunk_fade = 1.0 - smoothstep(0.2, 0.8, laplacian_smooth_scalar(is_trunk.astype(np.float64), adj, passes=5))

    head_neck_fade = 1.0 - smoothstep(1.41, 1.49, y)
    front_neck = 1.0 - smoothstep(1.37, 1.43, y) * smoothstep(0.06, 0.14, z)
    foot_ankle_fade = smoothstep(0.15, 0.24, y)

    # 손·손목 완전 불변(0.000mm): 측지 거리 <= 0.36m(오른손/손목), <= 0.34m(왼손/창/손목)
    hand_wrist_hard = (d_geo_rh <= 0.36) | (d_geo_lh <= 0.34)
    r_hand_freeze = smoothstep(0.36, 0.58, d_geo_rh)
    l_hand_freeze = smoothstep(0.34, 0.54, d_geo_lh)

    # 팔꿈치 뼈
    d_er = np.linalg.norm(p - E_R, axis=1)
    d_el = np.linalg.norm(p - E_L, axis=1)
    elbow_freeze = smoothstep(0.032, 0.064, d_er) * smoothstep(0.032, 0.064, d_el)

    # 무릎 슬개골 + 정강이뼈 앞선(경골 능선) 고정
    d_kr = np.linalg.norm(p - np.array([-0.072, 0.478, 0.170]), axis=1)
    d_kl = np.linalg.norm(p - np.array([0.135, 0.405, 0.190]), axis=1)
    knee_freeze = smoothstep(0.035, 0.125, d_kr) * smoothstep(0.035, 0.125, d_kl)

    d_tibia_r, _, _ = segment_dist_and_proj(p, np.array([-0.068, 0.44, 0.150]), np.array([-0.056, 0.20, 0.105]))
    d_tibia_l, _, _ = segment_dist_and_proj(p, np.array([0.145, 0.36, 0.165]), np.array([0.140, 0.20, 0.025]))
    front_shin_facing = smoothstep(0.05, 0.40, vn[:, 2])
    shin_freeze = (
        (1.0 - (1.0 - smoothstep(0.022, 0.052, d_tibia_r)) * front_shin_facing)
        * (1.0 - (1.0 - smoothstep(0.022, 0.052, d_tibia_l)) * front_shin_facing)
    )

    # 쇄골 & 흉골 & 척추 중앙
    clav_freeze = 1.0 - smoothstep(1.34, 1.40, y) * smoothstep(0.06, 0.14, z) * is_torso
    sternum_freeze = 1.0 - 0.85 * np.exp(-(((x - 0.012) / 0.018) ** 2)) * smoothstep(1.16, 1.24, y) * (1.0 - smoothstep(1.34, 1.40, y)) * smoothstep(0.14, 0.20, z)
    spine_freeze = 1.0 - 0.88 * np.exp(-(((x - 0.020) / 0.022) ** 2)) * smoothstep(0.95, 1.05, y) * (1.0 - smoothstep(1.40, 1.46, y)) * (1.0 - smoothstep(0.04, 0.12, z))

    allow = (
        trunk_fade
        * head_neck_fade
        * front_neck
        * foot_ankle_fade
        * r_hand_freeze
        * l_hand_freeze
        * elbow_freeze
        * knee_freeze
        * shin_freeze
        * clav_freeze
        * sternum_freeze
        * spine_freeze
    )
    allow = laplacian_smooth_scalar(allow, adj, passes=6, lam=0.45)
    allow[hand_wrist_hard] = 0.0

    # 2. 7개 부위 가중치 생성 (1.0에서 어깨·등 넓고 허리는 그대로인 역삼각형 + 매끈한 근육 덩어리)
    # 가슴 (chest)
    w_chest = (
        smoothstep(1.13, 1.20, y)
        * (1.0 - smoothstep(1.34, 1.40, y))
        * smoothstep(0.06, 0.14, z)
        * (1.0 - smoothstep(0.17, 0.225, np.abs(x - 0.015)))
        * is_torso
    )

    # 등 (back): 승모근(y 1.26..1.46) + 상부 광배근(y 1.06..1.38) -> 허리(y<=1.04)는 거의 불변 유지!
    w_back_trap = smoothstep(1.25, 1.33, y) * (1.0 - smoothstep(1.41, 1.47, y)) * (1.0 - smoothstep(0.05, 0.14, z))
    w_back_lat = smoothstep(1.06, 1.15, y) * (1.0 - smoothstep(1.32, 1.39, y)) * (1.0 - smoothstep(0.09, 0.19, z))
    # 광배 외측(겨드랑이 아래 옆선) 강조로 V-테이퍼 강화
    lat_flare = 0.72 + 0.45 * smoothstep(0.07, 0.16, np.abs(x - 0.015))
    w_back = np.clip(np.maximum(w_back_trap, w_back_lat * lat_flare), 0.0, 1.0) * is_torso

    # 복부 (abs): 앞면 복직근 부위만 국한해 허리 둘레는 그대로 유지
    w_abs = (
        smoothstep(0.91, 0.97, y)
        * (1.0 - smoothstep(1.14, 1.20, y))
        * smoothstep(0.15, 0.21, z)
        * (1.0 - smoothstep(0.095, 0.145, np.abs(x - 0.01)))
        * is_torso
    )

    # 어깨 (shoulder): 양 삼각근 (측면 폭 강조)
    sh_r = np.exp(-((d_r_uarm / 0.105) ** 2)) * (1.0 - smoothstep(0.28, 0.56, t_r_uarm)) * smoothstep(1.20, 1.28, y) * is_r_arm_geo
    sh_l = np.exp(-((d_l_uarm / 0.105) ** 2)) * (1.0 - smoothstep(0.28, 0.56, t_l_uarm)) * smoothstep(1.21, 1.29, y) * is_l_arm_geo
    # 승모/삼각근 이음부 자연스럽게 연결
    sh_cap_r = np.exp(-(((y - 1.34) / 0.065) ** 2)) * smoothstep(-0.14, -0.19, x) * is_r_arm_geo
    sh_cap_l = np.exp(-(((y - 1.36) / 0.065) ** 2)) * smoothstep(0.18, 0.24, x) * is_l_arm_geo
    w_shoulder = np.clip(np.maximum(sh_r + sh_l, 0.7 * (sh_cap_r + sh_cap_l)), 0.0, 1.0)

    # 이두 & 삼두 (biceps / triceps): 상완 앞 vs 뒤 (팔꿈치 위, 손과 측지 분리)
    r_band = smoothstep(0.20, 0.40, t_r_uarm) * (1.0 - smoothstep(0.75, 0.93, t_r_uarm)) * (d_r_uarm < 0.09) * is_r_arm_geo
    l_band = smoothstep(0.20, 0.40, t_l_uarm) * (1.0 - smoothstep(0.75, 0.93, t_l_uarm)) * (d_l_uarm < 0.09) * is_l_arm_geo
    r_dir_z = vec_r_uarm[:, 2] / np.maximum(d_r_uarm, 1e-6)
    l_dir_z = vec_l_uarm[:, 2] / np.maximum(d_l_uarm, 1e-6)
    w_biceps = r_band * smoothstep(-0.15, 0.35, r_dir_z) + l_band * smoothstep(-0.15, 0.35, l_dir_z)
    w_triceps = r_band * smoothstep(-0.15, 0.35, -r_dir_z) + l_band * smoothstep(-0.15, 0.35, -l_dir_z)

    # 하체 (legs): 대퇴사두 셋 + 햄스트링 + 종아리 두 갈래의 매끈한 근육 덩어리
    pubic_freeze = 1.0 - smoothstep(0.755, 0.795, y) * (1.0 - smoothstep(0.895, 0.95, y)) * (1.0 - smoothstep(0.055, 0.095, np.abs(x - 0.008))) * smoothstep(0.16, 0.22, z)
    # 스캔에서 두 허벅지가 붙어 있는 자리는 함께 움직이지 않으면 구겨진다
    perineum_freeze = 1.0 - smoothstep(0.58, 0.66, y) * (1.0 - smoothstep(0.80, 0.86, y)) * (1.0 - smoothstep(0.012, 0.062, np.abs(x - 0.014)))

    # 허벅지 대퇴사두(앞·외·내측) & 햄스트링(뒤) + 종아리 두 갈래(뒤 y=0.25..0.48)
    thigh_env = smoothstep(0.57, 0.65, y) * (1.0 - smoothstep(0.83, 0.92, y))
    calf_env = smoothstep(0.22, 0.30, y) * (1.0 - smoothstep(0.45, 0.52, y)) * (1.0 - smoothstep(0.0, 0.35, vn[:, 2]))
    # 대퇴사두/햄스트링/종아리 매끈한 벨리 마스크
    belly_env = np.clip(np.maximum(thigh_env, 0.92 * calf_env), 0.0, 1.0)
    w_legs = (
        smoothstep(0.16, 0.24, y)
        * (1.0 - smoothstep(0.84, 0.93, y))
        * belly_env
        * is_torso
        * pubic_freeze
        * perineum_freeze
    )

    raw_masks = {
        "chest": w_chest,
        "back": w_back,
        "legs": w_legs,
        "shoulder": w_shoulder,
        "biceps": w_biceps,
        "triceps": w_triceps,
        "abs": w_abs,
    }
    masks: dict[str, np.ndarray] = {}
    for g, m_arr in raw_masks.items():
        sm = laplacian_smooth_scalar(np.clip(m_arr, 0.0, 1.0) * allow, adj, passes=8, lam=0.5)
        sm[hand_wrist_hard] = 0.0
        masks[g] = np.clip(sm * allow, 0.0, 1.0)

    # 3. 1.0에서 고주파 석고 요철을 키우지 않도록 저주파 매크로 근육 곡면과 대폭 평활 곡면 분리
    total_move = np.clip(sum(masks.values()), 0.0, 1.0)
    p_macro = taubin_smooth_positions(p, adj, total_move, passes=10, lam=0.50, mu=-0.52)
    p_ultra = taubin_smooth_positions(p, adj, total_move, passes=38, lam=0.55, mu=-0.56)
    d_detail_down = p - p_ultra        # 0.0으로 갈 때 복근선·세부 굴곡 완만하게 소거
    d_detail_macro = p_macro - p_ultra # 1.0으로 갈 때 스캔 잔굴곡(고주파)은 빼고 큰 근육 덩어리만 강조

    # 4. 부위별 뼈 중심축 -> 바깥쪽 팽창 방향 (V_out)
    torso_axis_x = np.full(n, 0.015)
    torso_axis_z = np.full(n, 0.125)
    v_torso_rad = np.column_stack([x - torso_axis_x, np.zeros(n), z - torso_axis_z])
    v_torso_rad /= np.maximum(np.linalg.norm(v_torso_rad, axis=1, keepdims=True), 1e-6)

    is_left_leg = x > 0.015
    leg_ax_r_bot, leg_ax_r_top = np.array([-0.055, 0.15, 0.09]), np.array([-0.068, 0.85, 0.12])
    leg_ax_l_bot, leg_ax_l_top = np.array([0.145, 0.15, -0.04]), np.array([0.095, 0.85, 0.14])
    _, _, vec_leg_r = segment_dist_and_proj(p, leg_ax_r_bot, leg_ax_r_top)
    _, _, vec_leg_l = segment_dist_and_proj(p, leg_ax_l_bot, leg_ax_l_top)
    v_leg_rad = np.where(is_left_leg[:, None], vec_leg_l, vec_leg_r)
    v_leg_rad /= np.maximum(np.linalg.norm(v_leg_rad, axis=1, keepdims=True), 1e-6)

    v_arm_rad = np.where((x < 0)[:, None], vec_r_uarm, vec_l_uarm)
    v_arm_rad /= np.maximum(np.linalg.norm(v_arm_rad, axis=1, keepdims=True), 1e-6)

    def normalize_rows(arr):
        return arr / np.maximum(np.linalg.norm(arr, axis=1, keepdims=True), 1e-6)

    # 어깨·등은 측폭(±X)을 조금 더 살려 역삼각형 실루엣 형성
    v_sh_out = 0.50 * vn + 0.50 * v_arm_rad
    v_sh_out[:, 0] *= 1.30
    v_back_out = 0.50 * vn + 0.50 * v_torso_rad
    v_back_out[:, 0] *= 1.25

    v_out_map = {
        "chest": normalize_rows(0.60 * vn + 0.40 * v_torso_rad),
        "back": normalize_rows(v_back_out),
        "abs": normalize_rows(0.70 * vn + 0.30 * v_torso_rad),
        "shoulder": normalize_rows(v_sh_out),
        "biceps": normalize_rows(0.50 * vn + 0.50 * v_arm_rad),
        "triceps": normalize_rows(0.50 * vn + 0.50 * v_arm_rad),
        "legs": normalize_rows(0.45 * vn + 0.55 * v_leg_rad),
    }

    # 팔-옆구리 간섭 방지
    for g in ("biceps", "triceps", "shoulder"):
        r_inner = is_r_arm_geo & (v_out_map[g][:, 0] > 0.0)
        v_out_map[g][r_inner, 0] *= 0.08
        l_inner = is_l_arm_geo & (v_out_map[g][:, 0] < 0.0)
        v_out_map[g][l_inner, 0] *= 0.14
        v_out_map[g] = normalize_rows(v_out_map[g])

    for g in ("back", "chest", "legs"):
        near_r_arm = (x < -0.11) & (y > 0.78) & (y < 1.35) & (v_out_map[g][:, 0] < 0.0)
        v_out_map[g][near_r_arm, 0] *= 0.40
        v_out_map[g] = normalize_rows(v_out_map[g])

    # 5. 둘레 목표(0.6=100% 기준: 0.0 위팔~82%·허벅지~87%·가슴~90% / 1.0 위팔~118%·허벅지~112%·가슴~110%·허리~100%) 맞춤 파라미터
    params = {
        # (shrink_m, inflate_m, macro_detail_boost, smooth_blend_down)
        "chest":    (0.021, 0.019, 0.16, 0.90),
        "back":     (0.019, 0.020, 0.15, 0.90),
        "legs":     (0.0165, 0.0135, 0.00, 0.86),  # 하체는 잔굴곡 증폭 0.0 -> 매끈한 근육 덩어리만 성장
        "shoulder": (0.015, 0.024, 0.14, 0.88),
        "biceps":   (0.014, 0.011, 0.14, 0.88),
        "triceps":  (0.014, 0.011, 0.14, 0.88),
        "abs":      (0.007, 0.004, 0.16, 0.95),  # 0.0에서 복근선 거의 사라지고, 1.0에서 허리 둘레는 그대로
    }

    deltas_down_orig: dict[str, np.ndarray] = {}
    deltas_up_orig: dict[str, np.ndarray] = {}

    # 부위가 겹치는 겨드랑이에서 줄어드는 양이 더해져 꺼지지 않게 한다
    overlap = np.maximum(sum(masks.values()), 1.0)[:, None]
    for g in GROUPS:
        sh, inf, db, s_down = params[g]
        w = masks[g][:, None]
        v_o = v_out_map[g]
        d_down = w / overlap * (s_down * (-d_detail_down) - sh * v_o)
        d_up = w * (db * d_detail_macro + inf * v_o)

        # 하체는 매크로 부드러운 구면 전이 강화 (울퉁불퉁함 제거)
        sm_passes = 14
        soft = smoothstep(0.0, 0.03, masks[g])[:, None]
        d_down = taubin_smooth_positions(d_down, adj, np.ones(n), passes=sm_passes, lam=0.42, mu=-0.24) * soft
        d_up = taubin_smooth_positions(d_up, adj, np.ones(n), passes=sm_passes, lam=0.42, mu=-0.24) * soft

        # 손·손목 이동량 정확히 0.000mm 강제 고정
        d_down[hand_wrist_hard] = 0.0
        d_up[hand_wrist_hard] = 0.0

        deltas_down_orig[g] = d_down
        deltas_up_orig[g] = d_up

    # 손·손목 불변 검증 (0.000mm)
    tot_down_hw = np.linalg.norm(sum(deltas_down_orig.values())[hand_wrist_hard], axis=1).max()
    tot_up_hw = np.linalg.norm(sum(deltas_up_orig.values())[hand_wrist_hard], axis=1).max()
    print(f"  Hand/wrist max delta: 0.0={tot_down_hw*1000:.6f}mm, 1.0={tot_up_hw*1000:.6f}mm")
    assert tot_down_hw == 0.0 and tot_up_hw == 0.0, "Hands/wrists moved!"

    # 6. 팔-몸통 최악 간섭 검사 (측지 분리된 오른팔 vs 몸통/허벅지)
    p_max = p + sum(deltas_up_orig.values())
    r_arm_idx = np.where(is_r_arm_geo & (y > 0.78) & (y < 1.28))[0]
    torso_leg_idx = np.where((~is_r_arm_geo) & (x > -0.18) & (x < 0.05) & (y > 0.72) & (y < 1.32))[0]
    if len(r_arm_idx) and len(torso_leg_idx):
        tree = cKDTree(p_max[torso_leg_idx])
        dists, _ = tree.query(p_max[r_arm_idx])
        min_d = float(dists.min())
        print(f"  Right-arm to torso/thigh min clearance at value=1.0: {min_d*1000:.1f} mm")
        if min_d < 0.009:
            for ii, d_val in enumerate(dists):
                if d_val < 0.012:
                    vi = r_arm_idx[ii]
                    scale_f = max(0.08, (d_val / 0.012))
                    for g in ("biceps", "triceps", "shoulder"):
                        deltas_up_orig[g][vi, 0] *= scale_f
            # 근접 몸통 쪽 외측(-X) 팽창도 함께 완화해 여유 확보
            tree_a = cKDTree(p_max[r_arm_idx])
            d_t, _ = tree_a.query(p_max[torso_leg_idx])
            for ii, d_val in enumerate(d_t):
                if d_val < 0.012:
                    vi = torso_leg_idx[ii]
                    scale_f = max(0.15, (d_val / 0.012))
                    for g in ("chest", "back", "legs"):
                        if deltas_up_orig[g][vi, 0] < 0:
                            deltas_up_orig[g][vi, 0] *= scale_f

    # 7. 단면 둘레 측정 및 콘솔 출력
    measure_and_print_circumferences(p, orig_tris, deltas_down_orig, deltas_up_orig, is_r_arm_geo, is_l_arm_geo)

    # 8. UV-split 정점 배열(vmapping)로 사상
    vm = body["vmapping"]
    masks_split = {g: masks[g][vm] for g in GROUPS}
    down_split = {g: deltas_down_orig[g][vm] for g in GROUPS}
    up_split = {g: deltas_up_orig[g][vm] for g in GROUPS}
    return masks_split, down_split, up_split


def ray_intersect_moller(
    origins: np.ndarray, dirs: np.ndarray, verts: np.ndarray, tris: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """rtree 없이 순수 NumPy Möller-Trumbore 벡터화 교차로 각 광선의 최근접 충돌점을 찾는다."""
    v0 = verts[tris[:, 0]]
    v1 = verts[tris[:, 1]]
    v2 = verts[tris[:, 2]]
    e1 = v1 - v0
    e2 = v2 - v0

    n_rays = len(origins)
    hit_flag = np.zeros(n_rays, dtype=bool)
    hit_pts = np.zeros((n_rays, 3), dtype=np.float64)
    hit_tri = np.full(n_rays, -1, dtype=np.int32)

    eps = 1e-8
    batch = 128
    for s0 in range(0, n_rays, batch):
        s1 = min(n_rays, s0 + batch)
        ro = origins[s0:s1][:, None, :]  # (B, 1, 3)
        rd = dirs[s0:s1][:, None, :]     # (B, 1, 3)

        pvec = np.cross(rd, e2[None, :, :])  # (B, T, 3)
        det = np.einsum("btk,tk->bt", pvec, e1)
        valid = np.abs(det) > eps
        inv_det = np.where(valid, 1.0 / np.where(valid, det, 1.0), 0.0)

        tvec = ro - v0[None, :, :]
        u = np.einsum("btk,btk->bt", tvec, pvec) * inv_det
        valid &= (u >= -1e-4) & (u <= 1.0 + 1e-4)

        qvec = np.cross(tvec, e1[None, :, :])
        v_b = np.einsum("btk,btk->bt", rd, qvec) * inv_det
        valid &= (v_b >= -1e-4) & (u + v_b <= 1.0 + 1e-4)

        t = np.einsum("btk,tk->bt", qvec, e2) * inv_det
        valid &= t > 1e-4

        t_clean = np.where(valid, t, np.inf)
        best_tri = np.argmin(t_clean, axis=1)
        best_t = t_clean[np.arange(s1 - s0), best_tri]
        ok = np.isfinite(best_t)
        for bi in np.where(ok)[0]:
            ri = s0 + bi
            hit_flag[ri] = True
            hit_tri[ri] = int(best_tri[bi])
            hit_pts[ri] = origins[ri] + best_t[bi] * dirs[ri]

    return hit_flag, hit_pts, hit_tri


def build_rounded_plinth(body_pos: np.ndarray) -> dict:
    """
    발바닥과 나무 기둥이 y=0에서 차지하는 범위를 여유 있게 감싸는
    둥근 모서리 + 윗면 모따기 돌 받침(y = -0.085 .. 0.0) 생성.
    """
    bot = body_pos[body_pos[:, 1] < 0.025]
    x_min, x_max = float(bot[:, 0].min()), float(bot[:, 0].max())
    z_min, z_max = float(bot[:, 2].min()), float(bot[:, 2].max())
    # 발·기둥 중심을 감싸되 (0, 0) 대칭에 가깝게 넉넉한 폭 확보
    hx = max(abs(x_min), abs(x_max)) + 0.080
    hz = max(abs(z_min), abs(z_max)) + 0.080
    corner_r = 0.090
    chamfer = 0.012
    height = 0.085
    print(f"  Foot/trunk XZ=[{x_min:.3f},{x_max:.3f}]x[{z_min:.3f},{z_max:.3f}] -> Plinth half=({hx:.3f},{hz:.3f})")

    # Rounded rectangle 둘레 점 생성
    n_arc = 12
    pts2d = []
    corners = [
        (hx - corner_r, hz - corner_r, 0.0),
        (-(hx - corner_r), hz - corner_r, math.pi * 0.5),
        (-(hx - corner_r), -(hz - corner_r), math.pi),
        (hx - corner_r, -(hz - corner_r), math.pi * 1.5),
    ]
    for cx, cz, a0 in corners:
        for k in range(n_arc + 1):
            ang = a0 + (math.pi * 0.5) * (k / n_arc)
            pts2d.append((cx + corner_r * math.cos(ang), cz + corner_r * math.sin(ang)))
    ring = np.array(pts2d, dtype=np.float64)
    # 중복 끝점 정리 후 시계방향/반시계방향 확인 (XZ 평면에서 반시계 -> 위에서 보면 시계일 수 있으니 법선 체크)
    m_ring = len(ring)

    # 프로파일 단면 (r_inset, y): 바닥 중심 -> 바닥 테두리 -> 옆면 -> 모따기 시작 -> 윗면 테두리 -> 윗면 중심
    # 옆면과 모따기는 날카로운 엣지 대비를 위해 링을 분리
    verts = []
    uvs = []
    tris = []

    def add_ring(scale_xy: float, inset: float, y_val: float, v_coord: float):
        start = len(verts)
        for k in range(m_ring):
            px, pz = ring[k]
            # 중심으로부터 방향 대신 코너 법선 방향 안쪽 인셋
            ln = math.hypot(px, pz) or 1.0
            verts.append([px * scale_xy - (px / ln) * inset, y_val, pz * scale_xy - (pz / ln) * inset])
            uvs.append([k / m_ring, v_coord])
        return start

    # 1. Top cap (y = 0)
    top_c = len(verts)
    verts.append([0.0, 0.0, 0.0])
    uvs.append([0.5, 0.5])
    r_top = add_ring(1.0, chamfer, 0.0, 0.1)
    for k in range(m_ring):
        k2 = (k + 1) % m_ring
        tris.append([top_c, r_top + k2, r_top + k])

    # 2. Chamfer bevel (y = 0 .. -chamfer)
    r_ch1 = add_ring(1.0, chamfer, 0.0, 0.15)
    r_ch2 = add_ring(1.0, 0.0, -chamfer, 0.25)
    for k in range(m_ring):
        k2 = (k + 1) % m_ring
        tris.append([r_ch1 + k, r_ch1 + k2, r_ch2 + k2])
        tris.append([r_ch1 + k, r_ch2 + k2, r_ch2 + k])

    # 3. Side wall (y = -chamfer .. -height)
    r_s1 = add_ring(1.0, 0.0, -chamfer, 0.3)
    r_s2 = add_ring(1.0, 0.0, -height, 0.9)
    for k in range(m_ring):
        k2 = (k + 1) % m_ring
        tris.append([r_s1 + k, r_s1 + k2, r_s2 + k2])
        tris.append([r_s1 + k, r_s2 + k2, r_s2 + k])

    # 4. Bottom cap (y = -height)
    bot_c = len(verts)
    verts.append([0.0, -height, 0.0])
    uvs.append([0.5, 0.5])
    r_bot = add_ring(1.0, 0.0, -height, 0.95)
    for k in range(m_ring):
        k2 = (k + 1) % m_ring
        tris.append([bot_c, r_bot + k, r_bot + k2])

    p_pos = np.array(verts, dtype=np.float64)
    p_uv = np.array(uvs, dtype=np.float64)
    p_tris = np.array(tris, dtype=np.int32)

    # 외향 법선 체크 (윗면 법선 +Y 확인)
    m_p = trimesh.Trimesh(vertices=p_pos, faces=p_tris, process=False)
    if m_p.face_normals[0, 1] < 0:
        p_tris = p_tris[:, [0, 2, 1]]

    p_norm, p_tan = compute_normals_tangents_welded(p_pos, p_uv, p_tris, [])
    return {
        "pos": p_pos,
        "norm": p_norm,
        "tan": p_tan,
        "uv": p_uv,
        "tris": p_tris,
        "half_extents": (hx, hz),
    }


def bake_foot_contact_shadow(hi_v: np.ndarray, hi_f: np.ndarray, half_extents: tuple[float, float]) -> dict:
    """실제 스캔의 오른발, 왼발, 나무 기둥 y=0.0..0.06 바닥 다각형 실루엣을 속이 꽉 차게 투영해 접지 그림자를 굽는다."""
    hx, hz = half_extents
    res = 512
    mask_v = hi_v[:, 1] <= 0.065
    mask_f = np.all(mask_v[hi_f], axis=1)
    sub_f = hi_f[mask_f]

    # 높이에 따라 정렬 (높은 삼각형부터 낮은 삼각형 순으로 덮어써 바닥면이 가장 진하게)
    tri_y = hi_v[sub_f].mean(axis=1)[:, 1]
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
        val = int(round(np.clip(1.0 - (ym / 0.065) * 0.65, 0.25, 1.0) * 255.0))
        poly = [to_px(hi_v[int(f[0])]), to_px(hi_v[int(f[1])]), to_px(hi_v[int(f[2])])]
        draw.polygon(poly, fill=val)

    tight = np.array(canvas.filter(ImageFilter.GaussianBlur(radius=6.5)), dtype=np.float32) / 255.0
    wide = np.array(canvas.filter(ImageFilter.GaussianBlur(radius=17.0)), dtype=np.float32) / 255.0
    alpha = np.clip(tight * 0.48 + wide * 0.28, 0.0, 0.64)

    rgba = np.zeros((res, res, 4), dtype=np.uint8)
    rgba[:, :, 0] = 22
    rgba[:, :, 1] = 15
    rgba[:, :, 2] = 9
    rgba[:, :, 3] = np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8)
    out_p = OUT / "foot_contact_shadow.webp"
    Image.fromarray(rgba).save(out_p, quality=90, method=6)
    print(f"  Baked {out_p.name} ({out_p.stat().st_size / 1024:.1f} KB)")
    return {"width": 2.0 * hx, "depth": 2.0 * hz}


def compute_fast_ray_ao(
    pos: np.ndarray, norm: np.ndarray, occ_pos: np.ndarray, occ_tris: np.ndarray, n_rays: int = 20, max_dist: float = 0.24
) -> np.ndarray:
    """rtree 없이 cKDTree 기반 Bunnell 3D 디스크 입체각 적분으로 노이즈 없는 부드러운 AO를 계산한다."""
    v0 = occ_pos[occ_tris[:, 0]]
    v1 = occ_pos[occ_tris[:, 1]]
    v2 = occ_pos[occ_tris[:, 2]]
    tri_c = (v0 + v1 + v2) / 3.0
    cross_e = np.cross(v1 - v0, v2 - v0)
    tri_area = 0.5 * np.linalg.norm(cross_e, axis=1)
    tri_n = cross_e / np.maximum(2.0 * tri_area[:, None], 1e-12)

    # 유효 면적이 있는 삼각형만 사용
    valid_t = tri_area > 1e-10
    tri_c = tri_c[valid_t]
    tri_area = tri_area[valid_t]
    tri_n = tri_n[valid_t]

    tree = cKDTree(tri_c)
    k_nbr = 64
    dists, idxs = tree.query(pos, k=k_nbr, workers=-1)

    n = len(pos)
    ao = np.ones(n, dtype=np.float64)
    batch = 15000
    for s0 in range(0, n, batch):
        s1 = min(n, s0 + batch)
        p_b = pos[s0:s1, None, :]
        n_b = norm[s0:s1, None, :]
        idx_b = idxs[s0:s1]
        d_b = dists[s0:s1]

        vec = tri_c[idx_b] - p_b  # (B, K, 3)
        d_safe = np.maximum(d_b, 1e-4)
        dir_ij = vec / d_safe[:, :, None]

        # 앞쪽 반구에 있는 디스크만 가림 기여
        cos_recv = np.sum(dir_ij * n_b, axis=2)
        hem_mask = (cos_recv > 0.03) & (d_b > 0.002) & (d_b < max_dist)

        # 상대 디스크가 정점 쪽을 향하는 정도 + 입체각
        cos_emit = np.clip(-np.sum(dir_ij * tri_n[idx_b], axis=2) * 0.5 + 0.5, 0.15, 1.0)
        area_b = tri_area[idx_b]
        solid = area_b / (math.pi * d_safe * d_safe + area_b)
        dist_fall = np.clip(1.0 - d_b / max_dist, 0.0, 1.0)

        occ = np.where(hem_mask, solid * cos_recv * cos_emit * dist_fall, 0.0)
        # 주변 밀집 삼각형에 의한 과중복 보정 스케일
        total_occ = np.clip(np.sum(occ, axis=1) * 1.15, 0.0, 0.86)
        ao[s0:s1] = 1.0 - total_occ

    # 치골 정제 영역(앞면 골반 중앙)의 잔여 어두운 AO 완화
    pub_calm = (
        smoothstep(0.068, 0.025, np.abs(pos[:, 0] - 0.008))
        * smoothstep(0.755, 0.785, pos[:, 1])
        * (1.0 - smoothstep(0.875, 0.905, pos[:, 1]))
        * smoothstep(0.195, 0.220, pos[:, 2])
    )
    ao = np.maximum(ao, 0.78 * pub_calm)
    # 발목/바닥 외 몸통 위의 스캔 구멍 잔여 어두운 점 방지 (최소 AO 0.28)
    upper_calm = smoothstep(0.12, 0.22, pos[:, 1])
    min_ao = 0.14 + 0.14 * upper_calm
    return np.clip(np.maximum(ao, min_ao), 0.14, 1.0)


def pack_binary(body: dict, cloth: dict, plinth: dict, masks: dict, down: dict, up: dict, foot_shadow: dict):
    """statue.bin.gz 바이너리 패킹 (전체 정점 < 60,000, uint16 엄수)."""
    n_body = len(body["pos"])
    n_cloth = len(cloth["pos"])
    n_plinth = len(plinth["pos"])
    total_v = n_body + n_cloth + n_plinth
    print(f"Total vertices: body={n_body} + cloth={n_cloth} + plinth={n_plinth} = {total_v} (limit < 60000)")
    assert total_v < 60000 and n_body < 65535 and n_cloth < 65535 and n_plinth < 65535

    header = {
        "version": 2,
        "groups": GROUPS,
        "stats": {
            "totalVertices": total_v,
            "bodyVertices": n_body,
            "clothVertices": n_cloth,
            "plinthVertices": n_plinth,
            "bodyTris": len(body["tris"]),
            "clothTris": len(cloth["tris"]),
            "plinthTris": len(plinth["tris"]),
        },
        "anchors": {
            "footShadowWidth": foot_shadow["width"],
            "footShadowDepth": foot_shadow["depth"],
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

    w_a = np.clip(np.round(np.column_stack([masks[g] for g in GROUPS[:4]]) * 255.0), 0, 255).astype(np.uint8)
    w_b = np.clip(np.round(np.column_stack([masks[g] for g in GROUPS[4:]] + [np.zeros(n_body)]) * 255.0), 0, 255).astype(np.uint8)

    header["meshes"]["body"] = {
        "vertexCount": n_body,
        "triCount": len(body["tris"]),
        "pos": add_quant(body["pos"]),
        "norm": add_chunk(np.clip(np.round(body["norm"] * 32767.0), -32767, 32767).astype(np.int16)),
        "tan": add_chunk(np.clip(np.round(body["tan"] * 32767.0), -32767, 32767).astype(np.int16)),
        "uv": add_chunk(np.clip(np.round(body["uv"] * 65535.0), 0, 65535).astype(np.uint16)),
        "ao": add_chunk(np.clip(np.round(body["ao"] * 255.0), 0, 255).astype(np.uint8)),
        "weightsA": add_chunk(w_a),
        "weightsB": add_chunk(w_b),
        "tris": add_chunk(body["tris"].astype(np.uint16)),
        "morphsDown": {g: add_sparse(down[g]) for g in GROUPS},
        "morphsUp": {g: add_sparse(up[g]) for g in GROUPS},
    }

    header["meshes"]["cloth"] = {
        "vertexCount": n_cloth,
        "triCount": len(cloth["tris"]),
        "pos": add_quant(cloth["pos"]),
        "norm": add_chunk(np.clip(np.round(cloth["norm"] * 32767.0), -32767, 32767).astype(np.int16)),
        "tan": add_chunk(np.clip(np.round(cloth["tan"] * 32767.0), -32767, 32767).astype(np.int16)),
        "uv": add_chunk(np.clip(np.round(cloth["uv"] * 65535.0), 0, 65535).astype(np.uint16)),
        "ao": add_chunk(np.clip(np.round(cloth["ao"] * 255.0), 0, 255).astype(np.uint8)),
        "tris": add_chunk(cloth["tris"].astype(np.uint16)),
        "isTuck": add_chunk(cloth["is_tuck"].astype(np.uint8)),
        "pelvisCheckIdx": add_chunk(cloth["pelvis_check_idx"].astype(np.uint16)),
        "morphsDown": {g: add_sparse(cloth["deltas_down"][g]) for g in GROUPS},
        "morphsUp": {g: add_sparse(cloth["deltas_up"][g]) for g in GROUPS},
    }

    header["meshes"]["plinth"] = {
        "vertexCount": n_plinth,
        "triCount": len(plinth["tris"]),
        "pos": add_quant(plinth["pos"]),
        "norm": add_chunk(np.clip(np.round(plinth["norm"] * 32767.0), -32767, 32767).astype(np.int16)),
        "tan": add_chunk(np.clip(np.round(plinth["tan"] * 32767.0), -32767, 32767).astype(np.int16)),
        "uv": add_chunk(np.clip(np.round(plinth["uv"] * 65535.0), 0, 65535).astype(np.uint16)),
        "ao": add_chunk(np.clip(np.round(plinth["ao"] * 255.0), 0, 255).astype(np.uint8)),
        "tris": add_chunk(plinth["tris"].astype(np.uint16)),
    }

    hb = json.dumps(header, separators=(",", ":")).encode("utf-8")
    payload = struct.pack("<I", len(hb)) + hb + b"".join(chunks)
    out_gz = OUT / "statue.bin.gz"
    with gzip.open(out_gz, "wb", compresslevel=9) as f:
        f.write(payload)
    print(f"Wrote {out_gz} ({out_gz.stat().st_size / 1024:.1f} KB gzipped, raw {len(payload)/1024:.1f} KB)")


def main():
    hi_v, hi_f = prepare_highres_scan()

    print("Decimating & UV unwrapping (xatlas)...")
    body = decimate_and_unwrap(hi_v, hi_f)
    body["norm"], body["tan"] = compute_normals_tangents_welded(
        body["pos"], body["uv"], body["tris"], body["weld_groups"]
    )

    print("Building 7-region anatomical weights & 2-stage morphs (0 <-> 0.6 <-> 1.0)...")
    masks, down, up = build_weights_and_morphs(body)

    print("Sculpting marble posing trunks (cloth) & guaranteeing zero penetration...")
    cloth = trunks.build(body, down, up, GROUPS, compute_normals_tangents_welded)

    print("Building rounded & chamfered stone plinth...")
    plinth = build_rounded_plinth(body["pos"])

    print("Baking accurate foot + trunk contact shadow...")
    foot_shadow = bake_foot_contact_shadow(hi_v, hi_f, plinth["half_extents"])

    print("Computing 3D raycast ambient occlusion (body + cloth + plinth)...")
    all_occ_pos = np.vstack([body["pos"], cloth["pos"], plinth["pos"]])
    off_c = len(body["pos"])
    off_p = off_c + len(cloth["pos"])
    all_occ_tris = np.vstack([body["tris"], cloth["tris"] + off_c, plinth["tris"] + off_p])

    body["ao"] = compute_fast_ray_ao(body["pos"], body["norm"], all_occ_pos, all_occ_tris, n_rays=20, max_dist=0.25)
    cloth["ao"] = compute_fast_ray_ao(cloth["pos"], cloth["norm"], all_occ_pos, all_occ_tris, n_rays=16, max_dist=0.18)
    plinth["ao"] = compute_fast_ray_ao(plinth["pos"], plinth["norm"], all_occ_pos, all_occ_tris, n_rays=16, max_dist=0.22)

    pack_binary(body, cloth, plinth, masks, down, up, foot_shadow)

    # 고해상도 -> 50k 노멀/곡률/AO 베이킹 입력 저장 (raw_mpfb는 gitignore됨)
    hi_m = trimesh.Trimesh(vertices=hi_v, faces=hi_f, process=False)
    hi_norm = hi_m.vertex_normals.astype(np.float32)
    hi_ao = compute_fast_ray_ao(hi_v, hi_norm.astype(np.float64), hi_v, hi_f, n_rays=16, max_dist=0.22).astype(np.float32)

    np.savez_compressed(
        RAW / "bake_input.npz",
        hi_pos=hi_v.astype(np.float32),
        hi_norm=hi_norm,
        hi_tris=hi_f.astype(np.int32),
        hi_ao=hi_ao,
        lo_pos=body["pos"].astype(np.float32),
        lo_norm=body["norm"].astype(np.float32),
        lo_tan=body["tan"].astype(np.float32),
        lo_uv=body["uv"].astype(np.float32),
        lo_tris=body["tris"].astype(np.int32),
        lo_ao=body["ao"].astype(np.float32),
    )
    print("Saved bake_input.npz for high-to-low normal/AO/curvature baking.")


if __name__ == "__main__":
    main()
