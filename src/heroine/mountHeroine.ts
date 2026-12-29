import * as THREE from 'three';
import { averageStatueLevel } from '../statue/miniRules';
import { createReadyGate, createStage, type MountedFigure, type MountOptions, type StageLook, type Theme } from '../statue/stage';
import { createClayMaterial, createClayUniforms, type ClayKind, type ClayUniforms } from './clayMaterial';
import { EXPR_KEYS, expressionFor } from './expression';
import { createFaceTexture } from './face';
import { loadHeroineAssets, PART_NAMES, type LoadedHeroine, type PartName } from './loader';
import { gripPosition, poseParts, poseWeights, WAVE_SECONDS, waveAngles } from './pose';

const asset = (file: string) => `/heroine/${file}`;
/** 숨 쉬는 동안은 초당 30번만 그린다. 화면 주사율의 오차만큼 조금 일찍 허락한다 */
const FRAME_MS = 1000 / 30 - 4;

const LOOK: StageLook = {
  camera: { fov: 31.5, position: [0, 0.85, 3.55], target: [0, 0.805, 0] },
  snapshotFov: 32.5,
  angle: 0.08,
  floorY: -0.075,
  key: { color: 0xfff4e6, position: [-1.65, 3.55, 2.55], reach: 0.60, top: 1.15, bottom: -1.00, bias: -0.00025, normalBias: 0.012 },
  sky: { color: 0xe4ecf8, position: [2.4, 1.9, 1.8] },
  rim: { color: 0xfff2de, position: [1.6, 2.1, -2.35] },
  hemi: { sky: 0xf8f1e8, ground: 0xd4c3b0 },
  panels: { key: [-4.2, 4.4, 3.2], sky: [4.8, 2.2, 1.8] },
  themes: {
    light: {
      environment: { sky: 0xf4f7ff, ground: 0xdccbb8, hemi: 1.85, keyPanel: 0xfff8ee, skyPanel: 0xd2def0 },
      exposure: 1.04, environmentIntensity: 0.72, key: 2.05, sky: 0.56, rim: 0.82, hemi: 0.68, floor: 0.16,
    },
    dark: {
      environment: { sky: 0xdbe2f2, ground: 0x5c4738, hemi: 1.55, keyPanel: 0xfff0de, skyPanel: 0x7384a0 },
      exposure: 1.10, environmentIntensity: 0.92, key: 2.45, sky: 0.78, rim: 1.15, hemi: 0.74, floor: 0.42,
    },
  },
};

const KIND: Record<PartName, ClayKind> = {
  skin: 'skin', face: 'face', hair_main: 'hair', ponytail: 'hair', headband: 'prop',
  top_cloth: 'cloth', leggings_cloth: 'cloth', shoes: 'prop', wristband_L: 'prop', wristband_R: 'prop',
  dumbbell_small: 'prop', dumbbell_large: 'prop', plinth_1: 'plinth', plinth_2: 'plinth', plinth_3: 'plinth',
};
/** 아미노풀에서 물드는 곳. 적지 않은 머리카락, 머리띠, 받침, 아령은 물들지 않는다 */
const TINTED: Partial<Record<PartName, 'body' | 'face' | 'cloth'>> = {
  skin: 'body', face: 'face', top_cloth: 'cloth', leggings_cloth: 'cloth', shoes: 'body', wristband_L: 'cloth', wristband_R: 'cloth',
};
/** 얼굴이 짙게 물들면 아파 보여 옅게만 물들인다 */
const FACE_TINT = 0.28;
const FIXED = new Set<PartName>(['dumbbell_small', 'dumbbell_large', 'plinth_1', 'plinth_2', 'plinth_3']);

function radialShadow(alpha: number, power: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, fade] of [[0, 1], [0.45, 0.55 ** power], [0.78, 0.16 ** power], [1, 0]] as const) {
    gradient.addColorStop(at, `rgba(28, 19, 12, ${alpha * fade})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function mount(canvas: HTMLCanvasElement, options: MountOptions): MountedFigure {
  const gate = createReadyGate();
  const stage = createStage(canvas, LOOK, options.theme, {
    draw,
    onError: options.onError,
    onTap() {
      if (!ready || stage.reducedMotion.matches || waveTime !== null) return;
      waveTime = 0;
      stage.requestRender();
    },
    onDispose: () => gate.close(new Error('캐릭터가 닫혔습니다.')),
  });
  const { own, texture, turntable } = stage;
  // 받침과 아령은 그대로 두고 사람만 숨 쉬게 한다
  const breathing = new THREE.Group();
  const ponytail = new THREE.Group();
  const floorShadows = new THREE.Group();
  let levels = options.levels;
  let rest = options.rest ?? 0;
  let assets: LoadedHeroine | undefined;
  let uniforms: ClayUniforms | undefined;
  let face: ReturnType<typeof createFaceTexture> | undefined;
  let footShadow: THREE.Mesh | undefined;
  const meshes = {} as Record<PartName, THREE.Mesh>;
  let time = 0;
  let waveTime: number | null = null;
  let lastDraw = 0;
  let poseKey = '';
  let faceKey = '';
  let ready = false;
  let readyReported = false;

  function expression(still: boolean) {
    return expressionFor({
      average: averageStatueLevel(levels),
      rest: still ? 0 : rest,
      waving: !still && waveTime !== null,
      time: still || stage.reducedMotion.matches ? null : time,
    });
  }

  /** still이면 깨어서 바로 선 모습. 아미노풀 그림은 언제 찍어도 같은 자세여야 한다 */
  function sync(still = false) {
    if (!assets || !face) return;
    const average = averageStatueLevel(levels);
    const resting = still ? 0 : rest;
    const weights = poseWeights(average, resting);
    const wave = waveAngles(still ? null : waveTime);

    const nextPose = JSON.stringify([levels, resting, wave]);
    if (nextPose !== poseKey) {
      poseKey = nextPose;
      const grip = average >= 45 ? Math.max(0, 1 - resting / 0.35) : 0;
      poseParts(PART_NAMES.filter((name) => !FIXED.has(name)).map((name) => assets!.parts[name]), assets.anchors, levels, weights, grip, wave);
    }

    const mood = expression(still);
    const nextFace = EXPR_KEYS.map((key) => mood[key].toFixed(3)).join();
    if (nextFace !== faceKey) {
      faceKey = nextFace;
      face.update(mood);
    }

    // 꾸준할수록 손목 띠, 아령, 머리띠가 생기고 받침이 높아진다
    meshes.wristband_L.visible = average >= 25;
    meshes.wristband_R.visible = meshes.headband.visible = average >= 70;
    meshes.dumbbell_small.visible = average >= 45 && average < 70;
    meshes.dumbbell_large.visible = average >= 70;
    meshes.plinth_1.visible = average < 35;
    meshes.plinth_2.visible = average >= 35 && average < 70;
    meshes.plinth_3.visible = average >= 70;
    for (const [mesh, ground] of [
      [meshes.dumbbell_small, assets.anchors.restGroundPosSmall],
      [meshes.dumbbell_large, assets.anchors.restGroundPosLarge],
    ] as const) {
      if (resting >= 0.35) {
        mesh.position.set(...ground);
        mesh.rotation.set(0, 0.25, 0);
      } else {
        mesh.position.set(...gripPosition(assets.anchors, levels, weights));
        mesh.rotation.set(0.06, 0.38, 0.06);
      }
    }

    if (still || stage.reducedMotion.matches) {
      breathing.scale.setScalar(1);
      ponytail.rotation.set(0, 0, 0);
    } else {
      const breath = Math.sin(time * Math.PI * 2 / 3.6);
      breathing.scale.set(1 + breath * 0.0035, 1 + breath * 0.0045, 1 + breath * 0.005);
      ponytail.rotation.set(Math.cos(time * 1.4) * 0.020 + breath * 0.015, 0, Math.sin(time * 1.9) * 0.032);
    }
  }

  function draw(now: number) {
    if (!ready) return;
    const elapsed = now - lastDraw;
    if (!stage.turning && elapsed < FRAME_MS) {
      stage.requestRender();
      return;
    }
    lastDraw = now;
    // 멈췄다가 돌아오면 멈춘 자리에서 이어 간다
    const step = Math.min(0.1, elapsed / 1000);
    const still = stage.reducedMotion.matches;
    if (still) waveTime = null;
    else {
      time += step;
      if (waveTime !== null) {
        waveTime += step;
        if (waveTime >= WAVE_SECONDS) waveTime = null;
      }
    }
    sync();
    stage.lightUp();
    const turning = stage.stepTurn();
    stage.render();
    if (!readyReported) {
      readyReported = true;
      options.onReady();
    }
    if (!still || turning) stage.requestRender();
  }

  function applyTheme(next: Theme) {
    stage.applyTheme(next);
    if (uniforms) uniforms.uThemeDark.value = Number(next === 'dark');
  }

  function groundShadow(size: number, map: THREE.Texture, x: number, y: number, z: number, depth = size) {
    const mesh = new THREE.Mesh(
      own(new THREE.PlaneGeometry(size, depth)),
      own(new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false })),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    return mesh;
  }

  stage.start(async () => {
    const model = loadHeroineAssets(asset('heroine-v2.bin.gz'), stage.signal).then((loaded) => {
      const geometries = PART_NAMES.map((name) => loaded.parts[name].geo);
      if (stage.signal.aborted) {
        geometries.forEach((geometry) => geometry.dispose());
        stage.signal.throwIfAborted();
      }
      geometries.forEach(own);
      return loaded;
    });
    const [light, dark, foot, loaded] = await Promise.all([
      texture('/textures/stone-honed-light.webp', true),
      texture('/textures/stone-honed-dark.webp', true),
      texture(asset('foot_contact_shadow-v1.webp'), false, true),
      model,
    ]);
    stage.signal.throwIfAborted();
    assets = loaded;
    uniforms = createClayUniforms(light, dark);
    face = createFaceTexture(light.anisotropy);
    own(face.texture);
    const materials = new Map<ClayKind, THREE.Material>();
    const material = (kind: ClayKind) => {
      const found = materials.get(kind) ?? own(createClayMaterial(kind, uniforms!, face!.texture));
      materials.set(kind, found);
      return found;
    };

    turntable.add(breathing);
    ponytail.position.set(...loaded.anchors.ponytailPivot);
    breathing.add(ponytail);
    for (const name of PART_NAMES) {
      const mesh = new THREE.Mesh(loaded.parts[name].geo, material(KIND[name]));
      mesh.castShadow = mesh.receiveShadow = true;
      meshes[name] = mesh;
      (name === 'ponytail' ? ponytail : FIXED.has(name) ? turntable : breathing).add(mesh);
    }
    meshes.ponytail.position.copy(ponytail.position).negate();

    const { footShadowWidth, footShadowDepth } = loaded.anchors;
    footShadow = groundShadow(footShadowWidth, foot, 0, 0.0012, 0, footShadowDepth);
    turntable.add(footShadow);
    floorShadows.add(
      groundShadow(0.82, own(radialShadow(0.50, 1.5)), 0, -0.074, 0),
      groundShadow(1.42, own(radialShadow(0.22, 1.0)), 0.04, -0.075, 0.02),
    );
    stage.scene.add(floorShadows);
    stage.addFloor();
    ready = true;
    gate.open();
    applyTheme(stage.theme);
    stage.requestRender();
  });

  return {
    setLevels(next) {
      levels = next;
      stage.requestRender();
    },
    setRest(next) {
      rest = Math.max(0, Math.min(1, next));
      stage.requestRender();
    },
    setTheme(next) {
      applyTheme(next);
      stage.requestRender();
    },
    face: stage.face,
    setPaused: stage.setPaused,
    capture() {
      if (!ready || stage.signal.aborted) return null;
      // 눈을 감거나 손을 흔드는 순간이 찍히지 않게 한다
      sync(true);
      const picture = stage.capture();
      stage.requestRender();
      return picture;
    },
    async snapshot(snapshotOptions = {}) {
      await gate.wait;
      const materials = PART_NAMES.map((name) => meshes[name].material);
      const theme = stage.theme;
      const shown = levels;
      const spare: { dispose: () => void }[] = [];
      try {
        return await stage.shoot(snapshotOptions, {
          begin(shotTheme) {
            levels = snapshotOptions.levels ?? shown;
            sync(true);
            applyTheme(shotTheme);
            floorShadows.visible = false;
          },
          tone() {
            const plain = createClayMaterial('cloth', uniforms!);
            plain.vertexColors = false;
            plain.color.setScalar(0.72);
            spare.push(plain);
            for (const name of PART_NAMES) if (TINTED[name]) meshes[name].material = plain;
          },
          mask() {
            const ink = createFaceTexture(1, true);
            ink.update(expression(true));
            const flat = (color: number) => new THREE.MeshBasicMaterial({ color });
            const paint = {
              body: flat(0xffffff),
              cloth: flat(0x0000ff),
              none: flat(0x000000),
              // 눈, 눈썹, 입이 있는 자리는 검게 비워 물들지 않게 한다
              face: new THREE.ShaderMaterial({
                uniforms: { uInk: { value: ink.texture } },
                vertexShader: `
                  varying vec2 vUv;
                  void main() {
                    vUv = uv;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                  }
                `,
                fragmentShader: `
                  uniform sampler2D uInk;
                  varying vec2 vUv;
                  void main() {
                    float skin = 1.0 - smoothstep(0.30, 0.62, texture2D(uInk, vUv).a);
                    gl_FragColor = vec4(vec3(skin * ${FACE_TINT.toFixed(2)}), 1.0);
                  }
                `,
              }),
            };
            spare.push(ink.texture, ...Object.values(paint));
            if (footShadow) footShadow.visible = false;
            for (const name of PART_NAMES) meshes[name].material = paint[TINTED[name] ?? 'none'];
          },
          end() {
            levels = shown;
            PART_NAMES.forEach((name, i) => { meshes[name].material = materials[i]; });
            if (footShadow) footShadow.visible = floorShadows.visible = true;
            applyTheme(theme);
            sync();
          },
        });
      } finally {
        for (const item of spare) item.dispose();
      }
    },
    dispose: stage.dispose,
  };
}
