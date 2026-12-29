import * as THREE from 'three';
import stoneLightUrl from './assets/stone_light.webp';
import stoneDarkUrl from './assets/stone_dark.webp';
import {
  EXPR_KEYS,
  loadHeroineAssets,
  MUSCLE_GROUPS,
  type ExprKey,
  type LoadedMeshPart,
  type MuscleGroup,
  type SparseMorph,
} from './loader';
import { createClayMaterial, createClayUniforms } from './clayMaterial';
import { createFaceTexture } from './face';

type ExprMode = 'auto' | ExprKey;

interface PresetDef {
  label: string;
  values: Record<MuscleGroup, number>;
  rest: number;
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
    rest: 0,
  },
  m3: {
    label: '3개월',
    values: { chest: 48, back: 46, legs: 48, shoulder: 46, biceps: 44, triceps: 45, abs: 44 },
    rest: 0,
  },
  y1: {
    label: '1년',
    values: { chest: 96, back: 94, legs: 92, shoulder: 96, biceps: 94, triceps: 94, abs: 92 },
    rest: 0,
  },
  rest: {
    label: '한 달 쉼',
    values: { chest: 48, back: 46, legs: 50, shoulder: 46, biceps: 46, triceps: 46, abs: 46 },
    rest: 1,
  },
};

function createContactShadowTexture(innerAlpha: number, power: number): THREE.CanvasTexture {
  const size = 256;
  const cvs = document.createElement('canvas');
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, `rgba(28, 19, 12, ${innerAlpha})`);
  grad.addColorStop(0.45, `rgba(28, 19, 12, ${innerAlpha * Math.pow(0.55, power)})`);
  grad.addColorStop(0.78, `rgba(28, 19, 12, ${innerAlpha * Math.pow(0.16, power)})`);
  grad.addColorStop(1.0, 'rgba(28, 19, 12, 0)');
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
    isDark ? 0xdbe2f2 : 0xf4f7ff,
    isDark ? 0x5c4738 : 0xdccbb8,
    isDark ? 1.55 : 1.85,
  );
  envScene.add(hemi);

  const keyPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(4, 4),
    new THREE.MeshBasicMaterial({ color: isDark ? 0xfff0de : 0xfff8ee, side: THREE.DoubleSide }),
  );
  keyPanel.position.set(-4.2, 4.4, 3.2);
  keyPanel.lookAt(0, 0, 0);
  envScene.add(keyPanel);

  const skyPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(5, 5),
    new THREE.MeshBasicMaterial({ color: isDark ? 0x7384a0 : 0xd2def0, side: THREE.DoubleSide }),
  );
  skyPanel.position.set(4.8, 2.2, 1.8);
  skyPanel.lookAt(0, 0, 0);
  envScene.add(skyPanel);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

function addSparse(arr: Float32Array, m: SparseMorph | undefined, weight: number) {
  if (!m || Math.abs(weight) < 1e-4) return;
  const idxs = m.indices;
  const d = m.deltas;
  for (let k = 0; k < idxs.length; k++) {
    const vi = idxs[k] * 3;
    const di = k * 3;
    arr[vi] += d[di] * weight;
    arr[vi + 1] += d[di + 1] * weight;
    arr[vi + 2] += d[di + 2] * weight;
  }
}

function recomputeNormals(geo: THREE.BufferGeometry) {
  const pos = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const nArr = (geo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
  const index = geo.getIndex()!.array;
  nArr.fill(0);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3;
    const b = index[i + 1] * 3;
    const c = index[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    nArr[a] += nx; nArr[a + 1] += ny; nArr[a + 2] += nz;
    nArr[b] += nx; nArr[b + 1] += ny; nArr[b + 2] += nz;
    nArr[c] += nx; nArr[c + 1] += ny; nArr[c + 2] += nz;
  }
  for (let i = 0; i < nArr.length; i += 3) {
    const len = Math.hypot(nArr[i], nArr[i + 1], nArr[i + 2]) || 1;
    nArr[i] /= len;
    nArr[i + 1] /= len;
    nArr[i + 2] /= len;
  }
  (geo.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
}

/** 한 점 배열을 피벗 기준으로 축(ax, ay, az)만큼 회전 (가중치 w) */
function rotateWeightedPoints(
  arr: Float32Array,
  weights: Float32Array,
  pivot: readonly [number, number, number],
  axis: readonly [number, number, number],
  angleRad: number,
) {
  if (Math.abs(angleRad) < 1e-4) return;
  const [px, py, pz] = pivot;
  const [ax, ay, az] = axis;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (w < 0.005) continue;
    const ang = angleRad * w;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const vi = i * 3;
    const rx = arr[vi] - px;
    const ry = arr[vi + 1] - py;
    const rz = arr[vi + 2] - pz;
    const dot = ax * rx + ay * ry + az * rz;
    const cx = ay * rz - az * ry;
    const cy = az * rx - ax * rz;
    const cz = ax * ry - ay * rx;
    arr[vi] = px + rx * c + cx * s + ax * dot * (1 - c);
    arr[vi + 1] = py + ry * c + cy * s + ay * dot * (1 - c);
    arr[vi + 2] = pz + rz * c + cz * s + az * dot * (1 - c);
  }
}

async function init() {
  const canvas = document.getElementById('heroine-canvas') as HTMLCanvasElement;
  const stageWrap = canvas.parentElement!;
  const loadingOverlay = document.getElementById('loading-overlay')!;
  const loadingSub = document.getElementById('loading-sub')!;
  const slidersGrid = document.getElementById('sliders-grid')!;

  let theme: 'light' | 'dark' = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const values: Record<MuscleGroup, number> = { ...PRESETS.y1.values };
  let restValue = PRESETS.y1.rest; // 0..1
  let exprMode: ExprMode = 'auto';
  let animTimeSec = 0;
  let manualTimeSec: number | null = null;
  let waveAnimTime = -1; // >=0 이면 손 흔들기 진행 중

  let animState: {
    startMs: number;
    durationMs: number;
    from: Record<MuscleGroup, number>;
    to: Record<MuscleGroup, number>;
    fromRest: number;
    toRest: number;
  } | null = null;

  // 슬라이더 UI (7부위 + 쉬는 정도)
  const sliderEls = {} as Record<MuscleGroup, { input: HTMLInputElement; val: HTMLSpanElement }>;
  for (const g of MUSCLE_GROUPS) {
    const row = document.createElement('label');
    row.className = 'slider-row';
    row.innerHTML = `
      <span class="slider-label">${LABELS[g]}</span>
      <input class="stone-range" type="range" min="0" max="100" step="1" value="${values[g]}" aria-label="${LABELS[g]} 운동량" />
      <span class="slider-val num">${values[g]}</span>
    `;
    sliderEls[g] = {
      input: row.querySelector('input')!,
      val: row.querySelector('.slider-val')! as HTMLSpanElement,
    };
    slidersGrid.appendChild(row);
  }

  const restRow = document.createElement('label');
  restRow.className = 'slider-row rest-row';
  restRow.innerHTML = `
    <span class="slider-label">쉬는 정도</span>
    <input class="stone-range" type="range" min="0" max="100" step="1" value="${Math.round(restValue * 100)}" aria-label="쉬는 정도" />
    <span class="slider-val num">${Math.round(restValue * 100)}</span>
  `;
  const restInput = restRow.querySelector('input')!;
  const restValEl = restRow.querySelector('.slider-val')! as HTMLSpanElement;
  slidersGrid.appendChild(restRow);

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
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.2, 20);
  const DEFAULT_CAM = { pos: [0, 0.87, 3.55], target: [0, 0.82, 0] } as const;
  camera.position.set(...DEFAULT_CAM.pos);
  camera.lookAt(...DEFAULT_CAM.target);

  // 조명: 점토의 부드러운 빛 번짐과 선명한 그림자
  const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.05);
  keyLight.position.set(-1.65, 3.55, 2.55);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1.2;
  keyLight.shadow.camera.far = 6.2;
  keyLight.shadow.camera.left = -0.60;
  keyLight.shadow.camera.right = 0.60;
  keyLight.shadow.camera.top = 1.15;
  keyLight.shadow.camera.bottom = -1.00;
  keyLight.shadow.bias = -0.00025;
  keyLight.shadow.normalBias = 0.012;
  keyLight.target.position.set(0, 0.82, 0);
  scene.add(keyLight);
  scene.add(keyLight.target);

  const skyFill = new THREE.DirectionalLight(0xe4ecf8, 0.56);
  skyFill.position.set(2.4, 1.9, 1.8);
  scene.add(skyFill);

  const rimLight = new THREE.DirectionalLight(0xfff2de, 0.82);
  rimLight.position.set(1.6, 2.1, -2.35);
  scene.add(rimLight);

  const hemiLight = new THREE.HemisphereLight(0xf8f1e8, 0xd4c3b0, 0.68);
  scene.add(hemiLight);

  const envLightTex = buildStudioEnvMap(renderer, false);
  const envDarkTex = buildStudioEnvMap(renderer, true);

  loadingSub.textContent = '점토 질감·모형 불러오는 중…';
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

  const [lightStone, darkStone, footShadowTex, assets] = await Promise.all([
    loadTex(stoneLightUrl, true, true),
    loadTex(stoneDarkUrl, true, true),
    loadTex('./assets/foot_contact_shadow.webp', true, false),
    loadHeroineAssets('./assets/heroine.bin.gz'),
  ]);
  footShadowTex.flipY = true;

  const uniforms = createClayUniforms(lightStone, darkStone);
  const skinMat = createClayMaterial('skin', uniforms);
  const clothMat = createClayMaterial('cloth', uniforms);
  const hairMat = createClayMaterial('hair', uniforms);
  const propMat = createClayMaterial('prop', uniforms);
  const plinthMat = createClayMaterial('plinth', uniforms);
  const face = createFaceTexture(renderer);
  const faceMat = createClayMaterial('face', uniforms, face.texture);

  const turntable = new THREE.Group();
  scene.add(turntable);

  // 숨쉬기/포니테일 흔들림용 계층
  const breatheGroup = new THREE.Group();
  turntable.add(breatheGroup);

  const addMesh = (partName: string, mat: THREE.Material, parent: THREE.Object3D = breatheGroup) => {
    const part = assets.parts[partName];
    const m = new THREE.Mesh(part.geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const skinMesh = addMesh('skin', skinMat);
  addMesh('face', faceMat);
  const hairMesh = addMesh('hair_main', hairMat);
  const headbandMesh = addMesh('headband', propMat);

  // 포니테일은 피벗 기준으로 회전해 작은 흔들림 구현
  const ponytailPivotGroup = new THREE.Group();
  const [ptX, ptY, ptZ] = assets.anchors.ponytailPivot;
  ponytailPivotGroup.position.set(ptX, ptY, ptZ);
  breatheGroup.add(ponytailPivotGroup);
  const ponytailMesh = addMesh('ponytail', hairMat, ponytailPivotGroup);
  ponytailMesh.position.set(-ptX, -ptY, -ptZ);

  const topMesh = addMesh('top_cloth', clothMat);
  const leggingsMesh = addMesh('leggings_cloth', clothMat);
  const shoesMesh = addMesh('shoes', propMat);
  const wristLMesh = addMesh('wristband_L', propMat);
  const wristRMesh = addMesh('wristband_R', propMat);

  const dumbbellSmallMesh = addMesh('dumbbell_small', propMat, turntable);
  const dumbbellLargeMesh = addMesh('dumbbell_large', propMat, turntable);

  const plinth1Mesh = addMesh('plinth_1', plinthMat, turntable);
  const plinth2Mesh = addMesh('plinth_2', plinthMat, turntable);
  const plinth3Mesh = addMesh('plinth_3', plinthMat, turntable);

  // 받침 바닥 아래 접지 그림자
  const tightFloorShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.82, 0.82),
    new THREE.MeshBasicMaterial({ map: createContactShadowTexture(0.50, 1.5), transparent: true, depthWrite: false }),
  );
  tightFloorShadow.rotation.x = -Math.PI / 2;
  tightFloorShadow.position.set(0.0, -0.074, 0.0);
  scene.add(tightFloorShadow);

  const wideFloorShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.42, 1.42),
    new THREE.MeshBasicMaterial({ map: createContactShadowTexture(0.22, 1.0), transparent: true, depthWrite: false }),
  );
  wideFloorShadow.rotation.x = -Math.PI / 2;
  wideFloorShadow.position.set(0.04, -0.075, 0.02);
  scene.add(wideFloorShadow);

  const floorReceiver = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 3.2),
    new THREE.ShadowMaterial({ opacity: 0.16 }),
  );
  floorReceiver.rotation.x = -Math.PI / 2;
  floorReceiver.position.set(0, -0.075, 0);
  floorReceiver.receiveShadow = true;
  scene.add(floorReceiver);

  const footContactPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(assets.anchors.footShadowWidth, assets.anchors.footShadowDepth),
    new THREE.MeshBasicMaterial({ map: footShadowTex, transparent: true, depthWrite: false }),
  );
  footContactPlane.rotation.x = -Math.PI / 2;
  footContactPlane.position.set(0, 0.0012, 0);
  turntable.add(footContactPlane);

  const morphableParts: LoadedMeshPart[] = [
    assets.parts.skin,
    assets.parts.face,
    assets.parts.hair_main,
    assets.parts.ponytail,
    assets.parts.headband,
    assets.parts.top_cloth,
    assets.parts.leggings_cloth,
    assets.parts.shoes,
    assets.parts.wristband_L,
    assets.parts.wristband_R,
  ];

  function getAvgMuscle(): number {
    let sum = 0;
    for (const g of MUSCLE_GROUPS) sum += values[g];
    return sum / MUSCLE_GROUPS.length;
  }

  function computeExprWeights(tSec: number, avg: number): Record<ExprKey, number> {
    const out: Record<ExprKey, number> = {
      smile: 0,
      bright: 0,
      laugh: 0,
      blink: 0,
      sleepy: 0,
      yawn: 0,
    };

    if (exprMode !== 'auto') {
      out[exprMode] = 1;
      return out;
    }

    // 3~6초마다 자연스러운 눈 깜박임 (동작 줄이기 꺼져 있을 때)
    if (!reducedMotionQuery?.matches) {
      const cycle = tSec % 4.4;
      if (cycle > 4.18) {
        const u = (cycle - 4.18) / 0.22;
        out.blink = Math.sin(u * Math.PI);
      }
    }

    if (restValue > 0.15) {
      out.sleepy = Math.min(1, (restValue - 0.15) / 0.55);
      // 7.5초 주기로 가볍고 귀여운 하품 한 번 (정적 상태에선 졸린 눈 기본)
      if (!reducedMotionQuery?.matches && tSec > 0.5) {
        const yCycle = tSec % 7.5;
        if (yCycle > 5.4 && yCycle < 7.0) {
          const u = (yCycle - 5.4) / 1.6;
          out.yawn = Math.sin(u * Math.PI) * out.sleepy;
        }
      }
      out.blink *= 1 - out.yawn * 0.7;
    } else if (waveAnimTime >= 0) {
      out.laugh = 0.85;
    } else {
      if (avg < 40) {
        out.smile = 1;
      } else if (avg < 72) {
        const u = (avg - 40) / 32;
        out.smile = 1 - u;
        out.bright = u;
      } else {
        const u = Math.min(1, (avg - 72) / 20);
        out.bright = 1 - u;
        out.laugh = u;
      }
    }
    return out;
  }

  let lastFullSig = '';
  let lastExprSig = '';

  function syncCharacter(tSec: number, force = false) {
    const avg = getAvgMuscle();
    const tNorm = avg / 100;
    const activeRest = restValue;
    const exprW = computeExprWeights(tSec, avg);

    // 손 흔들기 각도 계산 (0 -> 1.8초)
    let waveShoulderAng = 0;
    let waveElbowAng = 0;
    if (waveAnimTime >= 0) {
      const dur = 1.8;
      const p = Math.min(1, waveAnimTime / dur);
      const lift = p < 0.22 ? p / 0.22 : p > 0.78 ? (1 - p) / 0.22 : 1;
      const smoothLift = lift * lift * (3 - 2 * lift);
      const wag = Math.sin(Math.max(0, p - 0.15) * Math.PI * 5.0);
      waveShoulderAng = 1.32 * smoothLift; // 왼팔 위로 들어올림
      waveElbowAng = (0.78 + 0.34 * wag) * smoothLift;
    }

    const fullSig = [
      ...MUSCLE_GROUPS.map((g) => values[g].toFixed(2)),
      activeRest.toFixed(3),
      waveShoulderAng.toFixed(3),
      waveElbowAng.toFixed(3),
    ].join(',');
    const exprSig = EXPR_KEYS.map((e) => exprW[e].toFixed(3)).join(',');

    const needFull = force || fullSig !== lastFullSig;
    const needExpr = needFull || exprSig !== lastExprSig;

    if (needExpr) {
      const slouchW = tNorm < 0.5 ? (0.5 - tNorm) / 0.5 : 0;
      const tallW = tNorm > 0.5 ? ((tNorm - 0.5) / 0.5) * (1 - activeRest * 0.85) : 0;
      const gripW = Math.max(0, 1 - activeRest / 0.35);

      if (exprSig !== lastExprSig) face.update(exprW);
      const targetList = needFull ? morphableParts : [];

      for (const part of targetList) {
        const posAttr = part.geo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        arr.set(part.basePos);

        if (part.morphsDown && part.morphsUp) {
          for (const g of MUSCLE_GROUPS) {
            const w = values[g] / 100;
            if (w < 0.499) {
              addSparse(arr, part.morphsDown[g], (0.5 - w) / 0.5);
            } else if (w > 0.501) {
              addSparse(arr, part.morphsUp[g], (w - 0.5) / 0.5);
            }
          }
        }
        addSparse(arr, part.postureSlouch, slouchW);
        addSparse(arr, part.postureTall, tallW);
        addSparse(arr, part.rest, activeRest);
        if (part.gripHand && avg >= 45) {
          addSparse(arr, part.gripHand, gripW);
        }
        if (part.expr) {
          for (const e of EXPR_KEYS) {
            addSparse(arr, part.expr[e], exprW[e]);
          }
        }

        // 왼팔 손 흔들기 회전
        if ((waveShoulderAng > 0.001 || waveElbowAng > 0.001) && part.waveArmWeights) {
          rotateWeightedPoints(
            arr,
            part.waveArmWeights,
            assets.anchors.waveShoulderPivot,
            [0, 0, 1],
            waveShoulderAng,
          );
          if (part.name === 'skin' && part.waveForearmWeights) {
            rotateWeightedPoints(
              arr,
              part.waveForearmWeights,
              assets.anchors.waveElbowPivot,
              [0, 0, 1],
              waveElbowAng,
            );
          }
        }

        posAttr.needsUpdate = true;
        if (needFull) recomputeNormals(part.geo);
      }
      lastFullSig = fullSig;
      lastExprSig = exprSig;
    }

    // 소품 및 받침 표시 전환
    const showWristL = avg >= 25;
    const showWristR = avg >= 70;
    const showSmallDb = avg >= 45 && avg < 70;
    const showLargeDb = avg >= 70;
    const showHeadband = avg >= 70;

    wristLMesh.visible = showWristL;
    wristRMesh.visible = showWristR;
    headbandMesh.visible = showHeadband;
    dumbbellSmallMesh.visible = showSmallDb;
    dumbbellLargeMesh.visible = showLargeDb;

    plinth1Mesh.visible = avg < 35;
    plinth2Mesh.visible = avg >= 35 && avg < 70;
    plinth3Mesh.visible = avg >= 70;

    // 아령 위치 (손에 쥐기 vs 받침 옆 바닥 내려놓기)
    const activeDb = showLargeDb ? dumbbellLargeMesh : showSmallDb ? dumbbellSmallMesh : null;
    if (activeDb) {
      if (activeRest >= 0.35) {
        const gp = showLargeDb ? assets.anchors.restGroundPosLarge : assets.anchors.restGroundPosSmall;
        activeDb.position.set(gp[0], gp[1], gp[2]);
        activeDb.rotation.set(0, 0.25, 0);
      } else {
        const slouchW = tNorm < 0.5 ? (0.5 - tNorm) / 0.5 : 0;
        const tallW = tNorm > 0.5 ? ((tNorm - 0.5) / 0.5) * (1 - activeRest * 0.85) : 0;
        const p = [...assets.anchors.handGripPos];
        for (let i = 0; i < MUSCLE_GROUPS.length; i++) {
          const w = values[MUSCLE_GROUPS[i]] / 100;
          const d = w < 0.5 ? assets.anchors.handGripMorphsDown[i] : assets.anchors.handGripMorphsUp[i];
          const fac = w < 0.5 ? (0.5 - w) / 0.5 : (w - 0.5) / 0.5;
          p[0] += d[0] * fac;
          p[1] += d[1] * fac;
          p[2] += d[2] * fac;
        }
        for (let c = 0; c < 3; c++) {
          p[c] +=
            assets.anchors.handGripPostureSlouch[c] * slouchW +
            assets.anchors.handGripPostureTall[c] * tallW +
            assets.anchors.handGripRest[c] * activeRest;
        }
        activeDb.position.set(p[0], p[1], p[2]);
        activeDb.rotation.set(0.06, 0.38, 0.06);
      }
    }

    // 살아 있는 호흡 및 묶은 머리 흔들림 (동작 줄이기 시 0)
    if (!reducedMotionQuery?.matches) {
      const breath = Math.sin(tSec * ((Math.PI * 2) / 3.6));
      breatheGroup.scale.set(1 + breath * 0.0035, 1 + breath * 0.0045, 1 + breath * 0.005);
      ponytailPivotGroup.rotation.z = Math.sin(tSec * 1.9) * 0.032;
      ponytailPivotGroup.rotation.x = Math.cos(tSec * 1.4) * 0.020 + breath * 0.015;
    } else {
      breatheGroup.scale.set(1, 1, 1);
      ponytailPivotGroup.rotation.set(0, 0, 0);
    }
  }

  function applyTheme(next: 'light' | 'dark') {
    theme = next;
    document.documentElement.dataset.appTheme = next;
    const isDark = next === 'dark';
    uniforms.uThemeDark.value = isDark ? 1 : 0;
    scene.environment = isDark ? envDarkTex : envLightTex;
    scene.environmentIntensity = isDark ? 0.92 : 0.72;
    keyLight.intensity = isDark ? 2.45 : 2.05;
    skyFill.intensity = isDark ? 0.78 : 0.56;
    rimLight.intensity = isDark ? 1.15 : 0.82;
    hemiLight.intensity = isDark ? 0.74 : 0.68;
    renderer.toneMappingExposure = isDark ? 1.10 : 1.04;
    (floorReceiver.material as THREE.ShadowMaterial).opacity = isDark ? 0.42 : 0.16;
    document.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach((b) => {
      b.classList.toggle('on', b.dataset.theme === theme);
    });
    requestRender(true);
  }

  // 비침 검사: 외부 옷 삼각형 평면 + 바리센트릭 투영 기반 (같은 방향 외피 삼각형만 비교해 팔·접힘단 오탐 방지)
  function checkPenetration() {
    const sPos = (skinMesh.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const sNorm = (skinMesh.geometry.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;

    let minClear = 999;
    let pen = 0;
    let checked = 0;

    const checkMesh = (clothMesh: THREE.Mesh, yMin: number, yMax: number) => {
      const cPos = (clothMesh.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      const cNorm = (clothMesh.geometry.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
      const cTris = clothMesh.geometry.getIndex()!.array;
      const triCount = cTris.length / 3;

      for (let ti = 0; ti < triCount; ti++) {
        const i0 = cTris[ti * 3] * 3;
        const i1 = cTris[ti * 3 + 1] * 3;
        const i2 = cTris[ti * 3 + 2] * 3;
        const ax = cPos[i0], ay = cPos[i0 + 1], az = cPos[i0 + 2];
        const bx = cPos[i1], by = cPos[i1 + 1], bz = cPos[i1 + 2];
        const cx = cPos[i2], cy = cPos[i2 + 1], cz = cPos[i2 + 2];
        const tcy = (ay + by + cy) / 3;
        if (tcy < yMin || tcy > yMax) continue;

        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const ln = Math.hypot(nx, ny, nz) || 1;
        nx /= ln; ny /= ln; nz /= ln;

        // 정점 노멀과 같은 방향(안쪽 접힘단 tuck 제외)인 외피 삼각형만 검사
        const avgNx = cNorm[i0] + cNorm[i1] + cNorm[i2];
        const avgNy = cNorm[i0 + 1] + cNorm[i1 + 1] + cNorm[i2 + 1];
        const avgNz = cNorm[i0 + 2] + cNorm[i1 + 2] + cNorm[i2 + 2];
        if (nx * avgNx + ny * avgNy + nz * avgNz < 0.25) continue;

        const tcx = (ax + bx + cx) / 3;
        const tcz = (az + bz + cz) / 3;
        const d00 = e1x * e1x + e1y * e1y + e1z * e1z;
        const d01 = e1x * e2x + e1y * e2y + e1z * e2z;
        const d11 = e2x * e2x + e2y * e2y + e2z * e2z;
        const denom = d00 * d11 - d01 * d01;
        if (Math.abs(denom) < 1e-12) continue;

        for (let si = 0; si < sPos.length; si += 3) {
          const py = sPos[si + 1];
          if (py < yMin || py > yMax) continue;
          const px = sPos[si], pz = sPos[si + 2];
          const dx = px - tcx, dy = py - tcy, dz = pz - tcz;
          if (dx * dx + dy * dy + dz * dz > 0.022 * 0.022) continue;

          // 피부 정점 노멀과 옷 삼각형 노멀이 같은 외향 방향일 때만
          if (sNorm[si] * nx + sNorm[si + 1] * ny + sNorm[si + 2] * nz < 0.45) continue;

          const signedOut = (px - ax) * nx + (py - ay) * ny + (pz - az) * nz;
          if (Math.abs(signedOut) > 0.018) continue;

          const qx = px - signedOut * nx;
          const qy = py - signedOut * ny;
          const qz = pz - signedOut * nz;
          const v2x = qx - ax, v2y = qy - ay, v2z = qz - az;
          const d20 = v2x * e1x + v2y * e1y + v2z * e1z;
          const d21 = v2x * e2x + v2y * e2y + v2z * e2z;
          const vB = (d11 * d20 - d01 * d21) / denom;
          const wB = (d00 * d21 - d01 * d20) / denom;
          const uB = 1 - vB - wB;
          if (uB < -0.02 || vB < -0.02 || wB < -0.02) continue;

          checked++;
          const clearanceMm = -signedOut * 1000;
          if (clearanceMm < minClear) minClear = clearanceMm;
          if (clearanceMm < -0.2) pen++;
        }
      }
    };

    checkMesh(topMesh, 0.94, 1.32);
    checkMesh(leggingsMesh, 0.52, 0.93);
    return {
      penetrated: pen > 0,
      minClearanceMm: Number((minClear > 900 ? 0 : minClear).toFixed(2)),
      penetratedCount: pen,
      checkedVertices: checked,
    };
  }

  let rafId = 0;
  let currentDpr = 1;
  let rotVel = 0;
  let isDragging = false;
  let lastFrameTs = 0;
  const recentDeltas: number[] = [];

  function setRendererSize(highRes: boolean) {
    const w = stageWrap.clientWidth || 386;
    const h = stageWrap.clientHeight || 420;
    const targetDpr = highRes ? Math.min(window.devicePixelRatio || 1, 2.5) : 1;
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

  function tick(ts: number) {
    rafId = 0;
    if (document.hidden) {
      lastFrameTs = 0;
      return;
    }

    const dtMs = lastFrameTs > 0 ? Math.min(50, ts - lastFrameTs) : 16.67;
    if (lastFrameTs > 0 && dtMs > 0) {
      recentDeltas.push(dtMs);
      if (recentDeltas.length > 60) recentDeltas.shift();
    }
    lastFrameTs = ts;

    if (!reducedMotionQuery?.matches && manualTimeSec === null) {
      animTimeSec += dtMs / 1000;
    }
    if (waveAnimTime >= 0) {
      waveAnimTime += dtMs / 1000;
      if (waveAnimTime >= 1.8) waveAnimTime = -1;
    }

    if (animState) {
      const rawT = Math.min(1, (ts - animState.startMs) / animState.durationMs);
      const ease = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
      for (const g of MUSCLE_GROUPS) {
        const v = animState.from[g] + (animState.to[g] - animState.from[g]) * ease;
        values[g] = v;
        const r = Math.round(v);
        sliderEls[g].input.value = String(r);
        sliderEls[g].val.textContent = String(r);
      }
      restValue = animState.fromRest + (animState.toRest - animState.fromRest) * ease;
      const rPct = Math.round(restValue * 100);
      restInput.value = String(rPct);
      restValEl.textContent = String(rPct);
      if (rawT >= 1) animState = null;
    }

    if (!isDragging && Math.abs(rotVel) > 0.0004) {
      turntable.rotation.y += rotVel;
      rotVel *= 0.90;
    } else if (!isDragging) {
      rotVel = 0;
    }

    const useTime = manualTimeSec !== null ? manualTimeSec : animTimeSec;
    syncCharacter(useTime);
    drawFrame(!isDragging);

    // 동작 줄이기 OFF면 살아 있는 느낌(숨쉬기·깜박임·머리 흔들림) 위해 계속 프레임 실행
    if (!reducedMotionQuery?.matches || animState || isDragging || Math.abs(rotVel) > 0.0004 || waveAnimTime >= 0) {
      rafId = requestAnimationFrame(tick);
    } else {
      lastFrameTs = 0;
    }
  }

  function requestRender(highResNow = false) {
    if (document.hidden) return;
    if (highResNow && !rafId) {
      const useTime = manualTimeSec !== null ? manualTimeSec : animTimeSec;
      syncCharacter(useTime, true);
      drawFrame(true);
    }
    if (!rafId && (!reducedMotionQuery?.matches || animState || isDragging || Math.abs(rotVel) > 0.0004 || waveAnimTime >= 0)) {
      lastFrameTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
      lastFrameTs = 0;
    } else if (!document.hidden) {
      requestRender(true);
    }
  });

  // 드래그 회전 + 탭/클릭 시 손 흔들기
  const hintPill = document.querySelector<HTMLElement>('.hint-pill');
  let hintDismissed = false;
  let totalDragPx = 0;
  let prevX = 0;
  let activePointerId: number | null = null;

  canvas.addEventListener('pointerdown', (e) => {
    activePointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    isDragging = true;
    totalDragPx = 0;
    prevX = e.clientX;
    rotVel = 0;
    requestRender();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    const dx = e.clientX - prevX;
    prevX = e.clientX;
    totalDragPx += Math.abs(dx);
    if (!hintDismissed && totalDragPx > 6) {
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
    if (totalDragPx < 4 && !reducedMotionQuery?.matches) {
      waveAnimTime = 0;
    }
    requestRender(true);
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
      requestRender(true);
    });
  }
  restInput.addEventListener('input', () => {
    animState = null;
    clearPresetActive();
    const v = Number(restInput.value);
    restValue = v / 100;
    restValEl.textContent = String(Math.round(v));
    requestRender(true);
  });

  // 프리셋 버튼
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.preset!;
      const preset = PRESETS[key];
      if (!preset) return;
      document.querySelectorAll('.preset-row .stone-btn').forEach((b) => b.classList.toggle('on', b === btn));
      if (reducedMotionQuery?.matches) {
        for (const g of MUSCLE_GROUPS) {
          values[g] = preset.values[g];
          sliderEls[g].input.value = String(preset.values[g]);
          sliderEls[g].val.textContent = String(preset.values[g]);
        }
        restValue = preset.rest;
        restInput.value = String(Math.round(restValue * 100));
        restValEl.textContent = String(Math.round(restValue * 100));
        requestRender(true);
        return;
      }
      animState = {
        startMs: performance.now(),
        durationMs: 1100,
        from: { ...values },
        to: { ...preset.values },
        fromRest: restValue,
        toRest: preset.rest,
      };
      requestRender();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.theme as 'light' | 'dark';
      if (next !== theme) applyTheme(next);
    });
  });

  window.addEventListener('resize', () => requestRender(true));

  // 초기 렌더
  turntable.rotation.y = 0.08;
  applyTheme(theme);
  syncCharacter(0, true);
  drawFrame(true);
  loadingOverlay.classList.add('hidden');
  requestRender();

  const gl = renderer.getContext();
  const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
  const glRenderer = dbgExt ? String(gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  const glVendor = dbgExt ? String(gl.getParameter(dbgExt.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR));

  (window as unknown as Record<string, unknown>).__heroineDebug = {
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
      camera.position.set(...DEFAULT_CAM.pos);
      camera.lookAt(...DEFAULT_CAM.target);
      drawFrame(true);
    },
    setTheme(t: 'light' | 'dark') {
      applyTheme(t);
    },
    setPreset(key: string) {
      animState = null;
      waveAnimTime = -1;
      const p = PRESETS[key];
      if (!p) return;
      for (const g of MUSCLE_GROUPS) {
        values[g] = p.values[g];
        sliderEls[g].input.value = String(p.values[g]);
        sliderEls[g].val.textContent = String(p.values[g]);
      }
      restValue = p.rest;
      restInput.value = String(Math.round(restValue * 100));
      restValEl.textContent = String(Math.round(restValue * 100));
      document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
        b.classList.toggle('on', b.dataset.preset === key);
      });
      syncCharacter(manualTimeSec ?? animTimeSec, true);
      drawFrame(true);
    },
    setMuscles(next: Partial<Record<MuscleGroup, number>>) {
      animState = null;
      waveAnimTime = -1;
      clearPresetActive();
      for (const g of MUSCLE_GROUPS) {
        const v = next[g] ?? 0;
        values[g] = v;
        sliderEls[g].input.value = String(v);
        sliderEls[g].val.textContent = String(v);
      }
      syncCharacter(manualTimeSec ?? animTimeSec, true);
      drawFrame(true);
    },
    setRest(val: number) {
      animState = null;
      waveAnimTime = -1;
      restValue = Math.max(0, Math.min(1, val));
      const rPct = Math.round(restValue * 100);
      restInput.value = String(rPct);
      restValEl.textContent = String(rPct);
      syncCharacter(manualTimeSec ?? animTimeSec, true);
      drawFrame(true);
    },
    setExpression(mode: ExprMode) {
      exprMode = mode;
      syncCharacter(manualTimeSec ?? animTimeSec, true);
      drawFrame(true);
    },
    setTime(sec: number) {
      manualTimeSec = sec;
      animTimeSec = sec;
      syncCharacter(sec, true);
      drawFrame(true);
    },
    triggerWave() {
      waveAnimTime = 0.45;
      syncCharacter(manualTimeSec ?? animTimeSec, true);
      drawFrame(true);
    },
    checkPenetration,
    getPerfStats() {
      if (recentDeltas.length === 0) return { avgMs: 0, minMs: 0, maxMs: 0, samples: 0 };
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
