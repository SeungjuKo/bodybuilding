import * as THREE from 'three';
import stoneLightUrl from './assets/stone_light.webp';
import stoneDarkUrl from './assets/stone_dark.webp';
import {
  loadStatueAssets,
  MUSCLE_GROUPS,
  type LoadedStatue,
  type MuscleGroup,
  type SparseMorph,
} from './loader';
import { createMarbleMaterial, createMarbleUniforms } from './marbleMaterial';

interface PresetDef {
  label: string;
  values: Record<MuscleGroup, number>;
}

const LABELS: Record<MuscleGroup, string> = {
  chest: '가슴',
  back: '등',
  legs: '하체',
  shoulder: '어깨',
  biceps: '이두',
  triceps: '삼두',
  abs: '복부',
};

const PRESETS: Record<string, PresetDef> = {
  start: {
    label: '처음',
    values: { chest: 0, back: 0, legs: 0, shoulder: 0, biceps: 0, triceps: 0, abs: 0 },
  },
  m3: {
    label: '3개월',
    values: { chest: 48, back: 46, legs: 48, shoulder: 46, biceps: 44, triceps: 45, abs: 44 },
  },
  y1: {
    label: '1년',
    values: { chest: 96, back: 94, legs: 92, shoulder: 96, biceps: 94, triceps: 94, abs: 92 },
  },
  rest: {
    label: '한 달 쉼',
    values: { chest: 34, back: 32, legs: 35, shoulder: 32, biceps: 30, triceps: 31, abs: 30 },
  },
};

function createContactShadowTexture(innerAlpha: number, power: number): THREE.CanvasTexture {
  const size = 256;
  const cvs = document.createElement('canvas');
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, `rgba(22, 15, 9, ${innerAlpha})`);
  grad.addColorStop(0.45, `rgba(22, 15, 9, ${innerAlpha * Math.pow(0.55, power)})`);
  grad.addColorStop(0.78, `rgba(22, 15, 9, ${innerAlpha * Math.pow(0.16, power)})`);
  grad.addColorStop(1.0, 'rgba(22, 15, 9, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildStudioEnvMap(renderer: THREE.WebGLRenderer, isDark: boolean): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const hemi = new THREE.HemisphereLight(
    isDark ? 0xd2ddf2 : 0xeaf1ff,
    isDark ? 0x453528 : 0xd5c8b6,
    isDark ? 1.45 : 1.9,
  );
  envScene.add(hemi);

  const keyPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(4, 4),
    new THREE.MeshBasicMaterial({ color: isDark ? 0xfff0dc : 0xfff8ee, side: THREE.DoubleSide }),
  );
  keyPanel.position.set(-4.5, 4.5, 3.0);
  keyPanel.lookAt(0, 0, 0);
  envScene.add(keyPanel);

  const skyPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(5, 5),
    new THREE.MeshBasicMaterial({ color: isDark ? 0x5c6d88 : 0xc6d7f2, side: THREE.DoubleSide }),
  );
  skyPanel.position.set(5.0, 2.2, 1.5);
  skyPanel.lookAt(0, 0, 0);
  envScene.add(skyPanel);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

/** UV 시임으로 분리된 동일 좌표 정점들의 노멀을 묶어 변형 후에도 갈라짐 없는 매끄러운 노멀 계산 */
/** 펼침 이음선에서 갈라진 정점마다 같은 자리의 대표 정점 번호를 적는다 */
function buildSeamWeldMap(pos: Float32Array): Uint32Array {
  const first = new Map<string, number>();
  const map = new Uint32Array(pos.length / 3);
  for (let i = 0; i < map.length; i++) {
    const key = `${pos[i * 3]}_${pos[i * 3 + 1]}_${pos[i * 3 + 2]}`;
    const at = first.get(key);
    if (at === undefined) first.set(key, i);
    map[i] = at ?? i;
  }
  return map;
}

/** 2구간(0 <-> 0.6 <-> 1.0) 모프 적용 및 시임 노멀 용접 */
function applyTwoStageMorphsAndWeldNormals(
  geo: THREE.BufferGeometry,
  basePos: Float32Array,
  baseNorm: Float32Array,
  morphsDown: Record<MuscleGroup, SparseMorph>,
  morphsUp: Record<MuscleGroup, SparseMorph>,
  values: Record<MuscleGroup, number>,
  weldMap: Uint32Array | null,
) {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  arr.set(basePos);

  let isExactScan = true;
  for (const g of MUSCLE_GROUPS) {
    const w = values[g] / 100;
    if (w < 0.599) {
      isExactScan = false;
      const t = (0.6 - w) / 0.6;
      const m = morphsDown[g];
      const idxs = m.indices;
      const d = m.deltas;
      for (let k = 0; k < idxs.length; k++) {
        const vi = idxs[k] * 3;
        const di = k * 3;
        arr[vi] += d[di] * t;
        arr[vi + 1] += d[di + 1] * t;
        arr[vi + 2] += d[di + 2] * t;
      }
    } else if (w > 0.601) {
      isExactScan = false;
      const t = (w - 0.6) / 0.4;
      const m = morphsUp[g];
      const idxs = m.indices;
      const d = m.deltas;
      for (let k = 0; k < idxs.length; k++) {
        const vi = idxs[k] * 3;
        const di = k * 3;
        arr[vi] += d[di] * t;
        arr[vi + 1] += d[di + 1] * t;
        arr[vi + 2] += d[di + 2] * t;
      }
    }
  }
  posAttr.needsUpdate = true;

  if (isExactScan) {
    const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
    (normAttr.array as Float32Array).set(baseNorm);
    normAttr.needsUpdate = true;
    return;
  }

  // 면 넓이로 가중한 법선을 이음선 양쪽에서 함께 더해야 작은 면이 얼룩을 만들지 않는다
  const index = geo.getIndex()!.array;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const nArr = normAttr.array as Float32Array;
  nArr.fill(0);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3;
    const b = index[i + 1] * 3;
    const c = index[i + 2] * 3;
    const ux = arr[b] - arr[a], uy = arr[b + 1] - arr[a + 1], uz = arr[b + 2] - arr[a + 2];
    const vx = arr[c] - arr[a], vy = arr[c + 1] - arr[a + 1], vz = arr[c + 2] - arr[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const v = (weldMap ? weldMap[index[i + k]] : index[i + k]) * 3;
      nArr[v] += nx;
      nArr[v + 1] += ny;
      nArr[v + 2] += nz;
    }
  }
  for (let i = 0; i < nArr.length; i += 3) {
    const v = weldMap ? weldMap[i / 3] * 3 : i;
    if (v !== i) {
      nArr[i] = nArr[v];
      nArr[i + 1] = nArr[v + 1];
      nArr[i + 2] = nArr[v + 2];
      continue;
    }
    const len = Math.hypot(nArr[i], nArr[i + 1], nArr[i + 2]) || 1;
    nArr[i] /= len;
    nArr[i + 1] /= len;
    nArr[i + 2] /= len;
  }
  normAttr.needsUpdate = true;
}

/** 점 P에서 삼각형 (A, B, C)까지의 최근접점 계산 */
function closestPointOnTri(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  out: [number, number, number],
) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    out[0] = ax;
    out[1] = ay;
    out[2] = az;
    return;
  }

  const bpx = px - bx;
  const bpy = py - by;
  const bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    out[0] = bx;
    out[1] = by;
    out[2] = bz;
    return;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    out[0] = ax + v * abx;
    out[1] = ay + v * aby;
    out[2] = az + v * abz;
    return;
  }

  const cpx = px - cx;
  const cpy = py - cy;
  const cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    out[0] = cx;
    out[1] = cy;
    out[2] = cz;
    return;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    out[0] = ax + w * acx;
    out[1] = ay + w * acy;
    out[2] = az + w * acz;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    out[0] = bx + w * (cx - bx);
    out[1] = by + w * (cy - by);
    out[2] = bz + w * (cz - bz);
    return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  out[0] = ax + abx * v + acx * w;
  out[1] = ay + aby * v + acy * w;
  out[2] = az + abz * v + acz * w;
}

async function init() {
  const canvas = document.getElementById('statue-canvas') as HTMLCanvasElement;
  const stageWrap = canvas.parentElement!;
  const loadingOverlay = document.getElementById('loading-overlay')!;
  const loadingSub = document.getElementById('loading-sub')!;
  const slidersGrid = document.getElementById('sliders-grid')!;

  let theme: 'light' | 'dark' = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const values: Record<MuscleGroup, number> = { ...PRESETS.y1.values };
  let animState: {
    startMs: number;
    durationMs: number;
    from: Record<MuscleGroup, number>;
    to: Record<MuscleGroup, number>;
  } | null = null;

  // 슬라이더 UI 생성
  const sliderEls = {} as Record<MuscleGroup, { input: HTMLInputElement; val: HTMLSpanElement }>;
  for (const g of MUSCLE_GROUPS) {
    const row = document.createElement('label');
    row.className = 'slider-row';
    row.innerHTML = `
      <span class="slider-label">${LABELS[g]}</span>
      <input class="stone-range" type="range" min="0" max="100" step="1" value="${values[g]}" aria-label="${LABELS[g]} 근육량" />
      <span class="slider-val num">${values[g]}</span>
    `;
    const input = row.querySelector('input')!;
    const val = row.querySelector('.slider-val')! as HTMLSpanElement;
    sliderEls[g] = { input, val };
    slidersGrid.appendChild(row);
  }

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.2, 20);
  camera.position.set(0, 0.85, 3.60);
  camera.lookAt(0, 0.815, 0);

  // 조명: 그림자 톱니를 없애기 위해 석상 바운딩에 딱 맞게 타이트한 frustum 사용
  const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.25);
  keyLight.position.set(-1.75, 3.65, 2.45);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1.2;
  keyLight.shadow.camera.far = 6.2;
  keyLight.shadow.camera.left = -0.56;
  keyLight.shadow.camera.right = 0.56;
  keyLight.shadow.camera.top = 1.12;
  keyLight.shadow.camera.bottom = -1.02;
  keyLight.shadow.bias = -0.00022;
  keyLight.shadow.normalBias = 0.014;
  keyLight.target.position.set(0, 0.82, 0);
  scene.add(keyLight);
  scene.add(keyLight.target);

  const skyFill = new THREE.DirectionalLight(0xdce5f2, 0.42);
  skyFill.position.set(2.4, 1.8, 1.4);
  scene.add(skyFill);

  const rimLight = new THREE.DirectionalLight(0xfff3e0, 0.92);
  rimLight.position.set(1.75, 2.15, -2.45);
  scene.add(rimLight);

  const hemiLight = new THREE.HemisphereLight(0xf6efe4, 0xcabca8, 0.50);
  scene.add(hemiLight);

  const envLightTex = buildStudioEnvMap(renderer, false);
  const envDarkTex = buildStudioEnvMap(renderer, true);

  loadingSub.textContent = '대리석 질감·노멀 맵 불러오는 중…';
  const texLoader = new THREE.TextureLoader();
  const loadTex = (path: string, srgb: boolean, repeat = false) =>
    new Promise<THREE.Texture>((res, rej) => {
      texLoader.load(
        path,
        (t) => {
          t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          t.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
          t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
          t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
          res(t);
        },
        undefined,
        rej,
      );
    });

  const [lightStone, darkStone, nrmBase, nrmMuscle, aoCurv, footShadowTex, assets] = await Promise.all([
    loadTex(stoneLightUrl, true, true),
    loadTex(stoneDarkUrl, true, true),
    loadTex('./assets/body_normal_base.webp', false, false),
    loadTex('./assets/body_normal_muscle.webp', false, false),
    loadTex('./assets/body_ao_curv.webp', false, false),
    loadTex('./assets/foot_contact_shadow.webp', true, false),
    loadStatueAssets('./assets/statue.bin.gz'),
  ]);
  nrmBase.flipY = true;
  nrmMuscle.flipY = true;
  aoCurv.flipY = true;
  footShadowTex.flipY = true;

  loadingSub.textContent = '석상 자세와 근육 다듬는 중…';

  const uniforms = createMarbleUniforms(lightStone, darkStone, nrmMuscle, aoCurv);
  const bodyMat = createMarbleMaterial('body', uniforms, nrmBase);
  const clothMat = createMarbleMaterial('cloth', uniforms, null);
  const plinthMat = createMarbleMaterial('plinth', uniforms, null);

  const turntable = new THREE.Group();
  scene.add(turntable);

  const bodyMesh = new THREE.Mesh(assets.bodyGeo, bodyMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  turntable.add(bodyMesh);

  const clothMesh = new THREE.Mesh(assets.clothGeo, clothMat);
  clothMesh.castShadow = true;
  clothMesh.receiveShadow = true;
  turntable.add(clothMesh);

  const plinthMesh = new THREE.Mesh(assets.plinthGeo, plinthMat);
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  turntable.add(plinthMesh);

  // 받침 바닥 아래 이중 접지 그림자
  const tightFloorShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.84, 0.88),
    new THREE.MeshBasicMaterial({ map: createContactShadowTexture(0.55, 1.5), transparent: true, depthWrite: false }),
  );
  tightFloorShadow.rotation.x = -Math.PI / 2;
  tightFloorShadow.position.set(0.01, -0.084, 0.01);
  scene.add(tightFloorShadow);

  const wideFloorShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.48, 1.44),
    new THREE.MeshBasicMaterial({ map: createContactShadowTexture(0.24, 1.0), transparent: true, depthWrite: false }),
  );
  wideFloorShadow.rotation.x = -Math.PI / 2;
  wideFloorShadow.position.set(0.05, -0.085, 0.03);
  scene.add(wideFloorShadow);

  const floorReceiver = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 3.2),
    new THREE.ShadowMaterial({ opacity: 0.16 }),
  );
  floorReceiver.rotation.x = -Math.PI / 2;
  floorReceiver.position.set(0, -0.085, 0);
  floorReceiver.receiveShadow = true;
  scene.add(floorReceiver);

  // 실제 스캔의 오른발·왼발·나무 기둥 y=0 실루엣을 구워 만든 정확한 접지 그림자
  const footContactPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(assets.anchors.footShadowWidth, assets.anchors.footShadowDepth),
    new THREE.MeshBasicMaterial({ map: footShadowTex, transparent: true, depthWrite: false }),
  );
  footContactPlane.rotation.x = -Math.PI / 2;
  footContactPlane.position.set(0, 0.0012, 0);
  turntable.add(footContactPlane);

  // 시임 정점 용접 테이블 (한 번만 계산)
  const bodyWeldMap = buildSeamWeldMap(assets.bodyBasePos);

  // 근육 값이 바뀔 때만 모프·노멀을 재계산하기 위한 더티 키
  let lastMuscleSig = '';
  function getMuscleSig(): string {
    return MUSCLE_GROUPS.map((g) => values[g].toFixed(3)).join(',');
  }

  function syncBodyAndCloth(force = false) {
    const sig = getMuscleSig();
    if (!force && sig === lastMuscleSig) return;
    lastMuscleSig = sig;

    applyTwoStageMorphsAndWeldNormals(
      assets.bodyGeo,
      assets.bodyBasePos,
      assets.bodyBaseNorm,
      assets.bodyMorphsDown,
      assets.bodyMorphsUp,
      values,
      bodyWeldMap,
    );
    applyTwoStageMorphsAndWeldNormals(
      assets.clothGeo,
      assets.clothBasePos,
      assets.clothBaseNorm,
      assets.clothMorphsDown,
      assets.clothMorphsUp,
      values,
      null,
    );

    uniforms.uMusclesA.value.set(
      values.chest / 100,
      values.back / 100,
      values.legs / 100,
      values.shoulder / 100,
    );
    uniforms.uMusclesB.value.set(
      values.biceps / 100,
      values.triceps / 100,
      values.abs / 100,
      0,
    );
  }

  function applyTheme(next: 'light' | 'dark') {
    theme = next;
    document.documentElement.dataset.appTheme = next;
    const isDark = next === 'dark';
    uniforms.uThemeDark.value = isDark ? 1 : 0;
    scene.environment = isDark ? envDarkTex : envLightTex;
    scene.environmentIntensity = isDark ? 0.86 : 0.70;
    keyLight.intensity = isDark ? 2.65 : 2.25;
    skyFill.intensity = isDark ? 0.68 : 0.42;
    rimLight.intensity = isDark ? 1.35 : 0.92;
    hemiLight.intensity = isDark ? 0.55 : 0.50;
    renderer.toneMappingExposure = isDark ? 1.12 : 1.02;
    (floorReceiver.material as THREE.ShadowMaterial).opacity = isDark ? 0.45 : 0.16;
    document.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach((b) => {
      b.classList.toggle('on', b.dataset.theme === theme);
    });
    requestRender(true);
  }

  // 비침 검사 전처리 (빌드 단계에서 팔을 100% 제외한 순수 골반 정점 인덱스 사용)
  const pelvisCheckVerts = assets.pelvisCheckIdx;
  const clothTris = assets.clothGeo.getIndex()!.array as Uint16Array;
  const clothOuterTris: number[] = [];
  for (let t = 0; t < clothTris.length; t += 3) {
    const a = clothTris[t];
    const b = clothTris[t + 1];
    const c = clothTris[t + 2];
    if (!assets.clothIsTuck[a] && !assets.clothIsTuck[b] && !assets.clothIsTuck[c]) {
      clothOuterTris.push(a, b, c);
    }
  }

  function checkPenetration(): {
    penetrated: boolean;
    minClearanceMm: number;
    penetratedCount: number;
    checkedVertices: number;
  } {
    const bPos = (assets.bodyGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const bNorm = (assets.bodyGeo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    const cPos = (assets.clothGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;

    // 1. 외부 팬티 정점의 바운딩을 이용해 팬티가 덮는 각도/높이 범위 내부의 몸 정점만 정밀 검사
    const triCount = clothOuterTris.length / 3;
    const triCx = new Float32Array(triCount);
    const triCy = new Float32Array(triCount);
    const triCz = new Float32Array(triCount);
    const triNx = new Float32Array(triCount);
    const triNy = new Float32Array(triCount);
    const triNz = new Float32Array(triCount);

    for (let ti = 0; ti < triCount; ti++) {
      const i0 = clothOuterTris[ti * 3] * 3;
      const i1 = clothOuterTris[ti * 3 + 1] * 3;
      const i2 = clothOuterTris[ti * 3 + 2] * 3;
      const ax = cPos[i0], ay = cPos[i0 + 1], az = cPos[i0 + 2];
      const bx = cPos[i1], by = cPos[i1 + 1], bz = cPos[i1 + 2];
      const cx = cPos[i2], cy = cPos[i2 + 1], cz = cPos[i2 + 2];
      triCx[ti] = (ax + bx + cx) / 3;
      triCy[ti] = (ay + by + cy) / 3;
      triCz[ti] = (az + bz + cz) / 3;

      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const ln = Math.hypot(nx, ny, nz) || 1;
      triNx[ti] = nx / ln;
      triNy[ti] = ny / ln;
      triNz[ti] = nz / ln;
    }

    const cp: [number, number, number] = [0, 0, 0];
    let minClearMm = 999;
    let penCount = 0;
    let checked = 0;

    for (let k = 0; k < pelvisCheckVerts.length; k++) {
      const bi = pelvisCheckVerts[k] * 3;
      const px = bPos[bi];
      const py = bPos[bi + 1];
      const pz = bPos[bi + 2];

      let bestD2 = 0.022 * 0.022; // 팬티 표면 2.2cm 반경 안(실제 팬티 아래 덮인 점만)
      let bestTi = -1;
      for (let ti = 0; ti < triCount; ti++) {
        const dx = px - triCx[ti];
        const dy = py - triCy[ti];
        const dz = pz - triCz[ti];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestTi = ti;
        }
      }
      if (bestTi < 0) continue;

      const i0 = clothOuterTris[bestTi * 3] * 3;
      const i1 = clothOuterTris[bestTi * 3 + 1] * 3;
      const i2 = clothOuterTris[bestTi * 3 + 2] * 3;
      const ax = cPos[i0], ay = cPos[i0 + 1], az = cPos[i0 + 2];
      const bx = cPos[i1], by = cPos[i1 + 1], bz = cPos[i1 + 2];
      const cx = cPos[i2], cy = cPos[i2 + 1], cz = cPos[i2 + 2];

      // 경사 서혜부·하부 삼각형까지 예외 없이 정밀 검사 (단, 반대편 벽면·노출 맨허벅지 배제용 법선 내적 확인)
      const nx = triNx[bestTi], ny = triNy[bestTi], nz = triNz[bestTi];
      const bnx = bNorm[bi], bny = bNorm[bi + 1], bnz = bNorm[bi + 2];
      if (bnx * nx + bny * ny + bnz * nz < 0.15) continue;
      if (triCy[bestTi] < 0.782 && ny < -0.35) {
        // 가랑이 하부 면은 아래 방향(-Y) 일관성 확인
      } else {
        const rx = triCx[bestTi] - 0.014;
        const rz = triCz[bestTi] - 0.118;
        const rLen = Math.hypot(rx, rz) || 1;
        if ((nx * rx + nz * rz) / rLen < 0.15) continue;
      }

      const signedOut = (px - ax) * nx + (py - ay) * ny + (pz - az) * nz; // >0이면 삼각형 바깥
      const qx = px - signedOut * nx;
      const qy = py - signedOut * ny;
      const qz = pz - signedOut * nz;

      const v0x = bx - ax, v0y = by - ay, v0z = bz - az;
      const v1x = cx - ax, v1y = cy - ay, v1z = cz - az;
      const v2x = qx - ax, v2y = qy - ay, v2z = qz - az;
      const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
      const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
      const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
      const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
      const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
      const denom = d00 * d11 - d01 * d01;
      if (Math.abs(denom) < 1e-12) continue;
      const vBary = (d11 * d20 - d01 * d21) / denom;
      const wBary = (d00 * d21 - d01 * d20) / denom;
      const uBary = 1 - vBary - wBary;
      if (uBary < 0 || vBary < 0 || wBary < 0) continue;

      checked++;
      const clearanceMm = -signedOut * 1000; // 양수면 팬티가 바깥(안전), 음수면 몸이 팬티 밖으로 돌출
      if (clearanceMm < minClearMm) minClearMm = clearanceMm;
      if (clearanceMm <= 0.0) penCount++;
    }

    return {
      penetrated: penCount > 0,
      minClearanceMm: Number(minClearMm.toFixed(2)),
      penetratedCount: penCount,
      checkedVertices: checked,
    };
  }

  // 온디맨드 렌더 루프 + 정지 시 고해상도 재렌더
  let rafId = 0;
  let idleRefineTimer = 0;
  let currentDpr = 1;
  let rotVel = 0;
  let isDragging = false;
  let lastFrameTs = 0;
  const recentDeltas: number[] = [];

  function setRendererSize(highRes: boolean) {
    const w = stageWrap.clientWidth || 386;
    const h = stageWrap.clientHeight || 420;
    const targetDpr = highRes ? Math.min(window.devicePixelRatio || 1, 3) : 1;
    if (Math.abs(targetDpr - currentDpr) > 0.05 || renderer.domElement.width !== Math.round(w * targetDpr)) {
      currentDpr = targetDpr;
      renderer.setPixelRatio(targetDpr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }

  function drawFrame(highRes = false) {
    setRendererSize(highRes);
    renderer.render(scene, camera);
  }

  function scheduleIdleRefine() {
    clearTimeout(idleRefineTimer);
    idleRefineTimer = window.setTimeout(() => {
      drawFrame(true);
    }, 110);
  }

  function tick(ts: number) {
    rafId = 0;
    if (lastFrameTs > 0) {
      const dt = ts - lastFrameTs;
      if (dt > 0 && dt < 200) {
        recentDeltas.push(dt);
        if (recentDeltas.length > 60) recentDeltas.shift();
      }
    }
    lastFrameTs = ts;

    let needMore = false;

    if (animState) {
      const rawT = Math.min(1, (ts - animState.startMs) / animState.durationMs);
      const ease = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
      for (const g of MUSCLE_GROUPS) {
        const v = animState.from[g] + (animState.to[g] - animState.from[g]) * ease;
        values[g] = v;
        const rounded = Math.round(v);
        sliderEls[g].input.value = String(rounded);
        sliderEls[g].val.textContent = String(rounded);
      }
      syncBodyAndCloth();
      if (rawT >= 1) {
        animState = null;
      } else {
        needMore = true;
      }
    }

    if (!isDragging && Math.abs(rotVel) > 0.0004) {
      turntable.rotation.y += rotVel;
      rotVel *= 0.9;
      needMore = true;
    } else if (!isDragging && Math.abs(rotVel) <= 0.0004) {
      rotVel = 0;
    }

    drawFrame(false);

    if (needMore || isDragging) {
      rafId = requestAnimationFrame(tick);
    } else {
      lastFrameTs = 0;
      scheduleIdleRefine();
    }
  }

  function requestRender(highResNow = false) {
    if (highResNow && !rafId && !animState && !isDragging && Math.abs(rotVel) <= 0.0004) {
      drawFrame(true);
      return;
    }
    if (!rafId) {
      lastFrameTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  // 드래그 회전 인터랙션 (회전 중엔 모프/노멀 재계산 없음)
  const hintPill = document.querySelector<HTMLElement>('.hint-pill');
  let hintDismissed = false;
  let totalDragPx = 0;
  let prevX = 0;
  let activePointerId: number | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    activePointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    isDragging = true;
    prevX = e.clientX;
    rotVel = 0;
    requestRender();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    const dx = e.clientX - prevX;
    prevX = e.clientX;
    totalDragPx += Math.abs(dx);
    if (!hintDismissed && totalDragPx > 4) {
      hintDismissed = true;
      hintPill?.classList.add('hidden');
    }
    const delta = dx * 0.011;
    turntable.rotation.y += delta;
    rotVel = delta * 0.65;
    requestRender();
  });
  const endDrag = (e: PointerEvent) => {
    if (e.pointerId !== activePointerId) return;
    isDragging = false;
    activePointerId = null;
    requestRender();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('dblclick', () => {
    turntable.rotation.y = 0;
    rotVel = 0;
    requestRender(true);
  });

  // 슬라이더 이벤트
  function clearPresetActive() {
    document.querySelectorAll('.preset-row .stone-btn').forEach((b) => b.classList.remove('on'));
  }
  for (const g of MUSCLE_GROUPS) {
    sliderEls[g].input.addEventListener('input', () => {
      animState = null;
      clearPresetActive();
      const v = Number(sliderEls[g].input.value);
      values[g] = v;
      sliderEls[g].val.textContent = String(Math.round(v));
      syncBodyAndCloth();
      requestRender();
    });
  }

  // 프리셋 1.2초 부드러운 보간
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.preset!;
      const preset = PRESETS[key];
      if (!preset) return;
      document.querySelectorAll('.preset-row .stone-btn').forEach((b) => b.classList.toggle('on', b === btn));
      animState = {
        startMs: performance.now(),
        durationMs: 1200,
        from: { ...values },
        to: { ...preset.values },
      };
      requestRender();
    });
  });

  // 테마 토글
  document.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.theme as 'light' | 'dark';
      if (next !== theme) applyTheme(next);
    });
  });

  window.addEventListener('resize', () => requestRender(true));

  // 초기 적용
  turntable.rotation.y = 0.14;
  syncBodyAndCloth(true);
  applyTheme(theme);
  drawFrame(true);
  loadingOverlay.classList.add('hidden');

  const gl = renderer.getContext();
  const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
  const glRenderer = dbgExt ? String(gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  const glVendor = dbgExt ? String(gl.getParameter(dbgExt.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR));

  // 검증·캡처 스크립트용 디버그 훅
  (window as unknown as Record<string, unknown>).__statueDebug = {
    stats: assets.stats,
    anchors: assets.anchors,
    setAngle(rad: number) {
      rotVel = 0;
      turntable.rotation.y = rad;
      drawFrame(true);
    },
    setCamera(x: number, y: number, z: number, tx: number, ty: number, tz: number) {
      camera.position.set(x, y, z);
      camera.lookAt(tx, ty, tz);
      drawFrame(true);
    },
    resetCamera() {
      camera.position.set(0, 0.85, 3.60);
      camera.lookAt(0, 0.815, 0);
      drawFrame(true);
    },
    setGender() {
      // 여자 석상 숨김 상태 (호환용 no-op)
    },
    setTheme(t: 'light' | 'dark') {
      applyTheme(t);
      drawFrame(true);
    },
    setPreset(key: string) {
      animState = null;
      const p = PRESETS[key];
      if (!p) return;
      for (const g of MUSCLE_GROUPS) {
        values[g] = p.values[g];
        sliderEls[g].input.value = String(p.values[g]);
        sliderEls[g].val.textContent = String(p.values[g]);
      }
      document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
        b.classList.toggle('on', b.dataset.preset === key);
      });
      syncBodyAndCloth();
      drawFrame(true);
    },
    setMuscles(next: Partial<Record<MuscleGroup, number>>) {
      animState = null;
      clearPresetActive();
      for (const g of MUSCLE_GROUPS) {
        const v = next[g] ?? 0;
        values[g] = v;
        sliderEls[g].input.value = String(v);
        sliderEls[g].val.textContent = String(v);
      }
      syncBodyAndCloth();
      drawFrame(true);
    },
    checkPenetration,
    getPerfStats() {
      if (recentDeltas.length === 0) {
        return { avgMs: 0, minMs: 0, maxMs: 0, samples: 0 };
      }
      const sum = recentDeltas.reduce((a, b) => a + b, 0);
      return {
        avgMs: Number((sum / recentDeltas.length).toFixed(2)),
        minMs: Number(Math.min(...recentDeltas).toFixed(2)),
        maxMs: Number(Math.max(...recentDeltas).toFixed(2)),
        samples: recentDeltas.length,
      };
    },
    getRenderInfo() {
      return {
        renderer: glRenderer,
        vendor: glVendor,
        ...assets.stats,
      };
    },
  };
}

init().catch((err) => {
  console.error(err);
  const sub = document.getElementById('loading-sub');
  if (sub) sub.textContent = `불러오기 오류: ${String(err)}`;
});
