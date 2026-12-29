import * as THREE from 'three';
import { loadStatueAssets, type LoadedStatue } from './loader';
import { createMarbleMaterial, createMarbleUniforms, type MarbleUniforms } from './marbleMaterial';
import { applyMorphs, buildSeamWeldMap } from './morphs';
import { MUSCLE_GROUPS, type StatueLevels } from './history';
import { createReadyGate, createStage, type MountedFigure, type MountOptions, type StageLook, type Theme } from './stage';

const asset = (file: string) => `/statue/${file}`;
const easeOut = (fraction: number) => 1 - (1 - fraction) ** 3;

const LOOK: StageLook = {
  camera: { fov: 31, position: [0, 0.85, 3.60], target: [0, 0.815, 0] },
  snapshotFov: 32.5,
  angle: 0.14,
  floorY: -0.085,
  key: { color: 0xfff4e6, position: [-1.75, 3.65, 2.45], reach: 0.56, top: 1.12, bottom: -1.02, bias: -0.00022, normalBias: 0.014 },
  sky: { color: 0xdce5f2, position: [2.4, 1.8, 1.4] },
  rim: { color: 0xfff3e0, position: [1.75, 2.15, -2.45] },
  hemi: { sky: 0xf6efe4, ground: 0xcabca8 },
  panels: { key: [-4.5, 4.5, 3.0], sky: [5.0, 2.2, 1.5] },
  themes: {
    light: {
      environment: { sky: 0xeaf1ff, ground: 0xd5c8b6, hemi: 1.9, keyPanel: 0xfff8ee, skyPanel: 0xc6d7f2 },
      exposure: 1.02, environmentIntensity: 0.70, key: 2.25, sky: 0.42, rim: 0.92, hemi: 0.50, floor: 0.16,
    },
    dark: {
      environment: { sky: 0xd2ddf2, ground: 0x453528, hemi: 1.45, keyPanel: 0xfff0dc, skyPanel: 0x5c6d88 },
      exposure: 1.12, environmentIntensity: 0.86, key: 2.65, sky: 0.68, rim: 1.35, hemi: 0.55, floor: 0.45,
    },
  },
};

function buildTrunkMaskAttribute(pos: Float32Array, weightsA: Float32Array): THREE.BufferAttribute {
  const count = pos.length / 3;
  const mask = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const legWeight = weightsA[i * 4 + 2] ?? 0;
    const isTrunk =
      (y < 0.72 && x < -0.055 && z < 0.005) ||
      (y < 0.66 && x < -0.11 && z < 0.042) ||
      (y < 0.62 && x < -0.075 && z < 0.038) ||
      (y >= 0.45 && y < 0.66 && x < -0.10 && z < 0.06 && legWeight < 0.15);
    mask[i] = isTrunk ? 1 : 0;
  }
  return new THREE.BufferAttribute(mask, 1);
}

export function mount(canvas: HTMLCanvasElement, options: MountOptions): MountedFigure {
  const gate = createReadyGate();
  const stage = createStage(canvas, LOOK, options.theme, {
    draw,
    onError: options.onError,
    onDispose: () => gate.close(new Error('석상이 닫혔습니다.')),
  });
  const { own, texture, turntable } = stage;
  let levels = options.levels;
  let assets: LoadedStatue | undefined;
  let weldMap: Uint32Array | null = null;
  let uniforms: MarbleUniforms | undefined;
  let preview: THREE.MeshStandardMaterial | undefined;
  let contactMesh: THREE.Mesh | undefined;
  let meshes: THREE.Mesh[] = [];
  let maskMaterials: THREE.Material[] = [];
  let introStart: number | undefined;
  let introDone = false;
  let morphFactor = 0;
  let morphDirty = true;
  let ready = false;
  let readyReported = false;

  function syncMorphs(factor: number) {
    if (!assets) return;
    const values = Object.fromEntries(MUSCLE_GROUPS.map((group) => [group, levels[group] * factor])) as StatueLevels;
    applyMorphs(assets.bodyGeo, assets.bodyBasePos, assets.bodyBaseNorm, assets.bodyMorphsDown, assets.bodyMorphsUp, values, weldMap);
    applyMorphs(assets.clothGeo, assets.clothBasePos, assets.clothBaseNorm, assets.clothMorphsDown, assets.clothMorphsUp, values, null);
    if (uniforms) {
      uniforms.uMusclesA.value.set(levels.chest, levels.back, levels.legs, levels.shoulder).multiplyScalar(factor / 100);
      uniforms.uMusclesB.value.set(levels.biceps, levels.triceps, levels.abs, 0).multiplyScalar(factor / 100);
    }
  }

  function draw(now: number) {
    if (!assets) return;
    if (!introDone || morphDirty) {
      introStart ??= now;
      const progress = stage.reducedMotion.matches || introDone ? 1 : Math.min(1, (now - introStart) / 950);
      morphFactor = easeOut(progress);
      syncMorphs(morphFactor);
      introDone = progress === 1;
      morphDirty = false;
    }
    if (uniforms) stage.lightUp();
    const turning = stage.stepTurn();
    stage.render();
    if (ready && !readyReported) {
      readyReported = true;
      options.onReady();
    }
    if (!introDone || turning) stage.requestRender();
  }

  function applyTheme(next: Theme) {
    stage.applyTheme(next);
    if (uniforms) uniforms.uThemeDark.value = Number(next === 'dark');
    if (preview) preview.color.set(next === 'dark' ? '#786c60' : '#d9cabe');
  }

  function setTheme(next: Theme) {
    applyTheme(next);
    stage.requestRender();
  }

  stage.start(async () => {
    const maps = [
      texture('/textures/stone-honed-light.webp', true),
      texture('/textures/stone-honed-dark.webp', true),
      texture(asset('body_normal_base-v2.webp')),
      texture(asset('body_normal_muscle-v2.webp')),
      texture(asset('body_ao_curv-v2.webp')),
      texture(asset('foot_contact_shadow-v2.webp'), false, true),
    ] as const;
    const model = loadStatueAssets(asset('statue-v2.bin.gz'), stage.signal).then((loaded) => {
      const geometries = [loaded.bodyGeo, loaded.clothGeo, loaded.plinthGeo];
      if (stage.signal.aborted) {
        geometries.forEach((geometry) => geometry.dispose());
        stage.signal.throwIfAborted();
      }
      geometries.forEach(own);
      assets = loaded;
      const weightsA = (loaded.bodyGeo.getAttribute('aWeightsA') as THREE.BufferAttribute).array as Float32Array;
      loaded.bodyGeo.setAttribute('aIsTrunk', buildTrunkMaskAttribute(loaded.bodyBasePos, weightsA));
      weldMap = buildSeamWeldMap(loaded.bodyBasePos);
      preview = own(new THREE.MeshStandardMaterial({ roughness: 0.7 }));
      meshes = geometries.map((geometry) => {
        const mesh = new THREE.Mesh(geometry, preview);
        mesh.castShadow = mesh.receiveShadow = true;
        turntable.add(mesh);
        return mesh;
      });
      stage.addFloor();
      setTheme(stage.theme);
      return loaded;
    });

    const [light, dark, normalBase, normalMuscle, ao, foot, loaded] = await Promise.all([...maps, model]);
    stage.signal.throwIfAborted();
    const materialUniforms = createMarbleUniforms(light, dark, normalMuscle, ao);
    uniforms = materialUniforms;
    const kinds = ['body', 'cloth', 'plinth'] as const;
    meshes.forEach((mesh, i) => {
      mesh.material = own(createMarbleMaterial(kinds[i], materialUniforms, i === 0 ? normalBase : null));
    });
    maskMaterials = [new THREE.ShaderMaterial({
      vertexShader: `
        attribute float aIsTrunk;
        varying float vIsTrunk;
        void main() {
          vIsTrunk = aIsTrunk;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying float vIsTrunk;
        void main() {
          float body = step(vIsTrunk, 0.5);
          gl_FragColor = vec4(body, body, body, 1.0);
        }
      `,
    }), new THREE.MeshBasicMaterial({ color: 0x0000ff }), new THREE.MeshBasicMaterial({ color: 0x000000 })].map(own);
    if (preview) stage.disown(preview);
    preview = undefined;
    contactMesh = new THREE.Mesh(
      own(new THREE.PlaneGeometry(loaded.anchors.footShadowWidth, loaded.anchors.footShadowDepth)),
      own(new THREE.MeshBasicMaterial({ map: foot, transparent: true, depthWrite: false })),
    );
    contactMesh.rotation.x = -Math.PI / 2;
    contactMesh.position.y = 0.0012;
    turntable.add(contactMesh);
    ready = true;
    gate.open();
    setTheme(stage.theme);
  });

  return {
    setLevels(next) {
      levels = next;
      morphDirty = true;
      stage.requestRender();
    },
    capture() {
      if (!ready || stage.signal.aborted) return null;
      if (morphDirty || !introDone) {
        introDone = true;
        morphFactor = 1;
        syncMorphs(1);
        morphDirty = false;
      }
      return stage.capture();
    },
    setTheme,
    face: stage.face,
    setPaused: stage.setPaused,
    async snapshot(snapshotOptions = {}) {
      await gate.wait;
      const materials = meshes.map((mesh) => mesh.material);
      const theme = stage.theme;
      const shown = levels;
      return stage.shoot(snapshotOptions, {
        begin(shotTheme) {
          levels = snapshotOptions.levels ?? shown;
          syncMorphs(1);
          applyTheme(shotTheme);
        },
        // 몸과 팬티만 물들고 나무 기둥·받침은 빠진다
        mask() {
          if (contactMesh) contactMesh.visible = false;
          meshes.forEach((mesh, i) => { mesh.material = maskMaterials[i]; });
        },
        end() {
          levels = shown;
          if (contactMesh) contactMesh.visible = true;
          meshes.forEach((mesh, i) => { mesh.material = materials[i]; });
          applyTheme(theme);
          syncMorphs(morphFactor);
        },
      });
    },
    dispose: stage.dispose,
  };
}
