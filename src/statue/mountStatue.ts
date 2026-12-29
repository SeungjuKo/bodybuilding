import * as THREE from 'three';
import { loadStatueAssets, type LoadedStatue } from './loader';
import { createMarbleMaterial, createMarbleUniforms, type MarbleUniforms } from './marbleMaterial';
import { applyMorphs, buildSeamWeldMap } from './morphs';
import { MUSCLE_GROUPS, type StatueLevels } from './history';

type Theme = 'light' | 'dark';
interface Options {
  levels: StatueLevels;
  theme: Theme;
  onReady: () => void;
  onError: () => void;
}

export interface SnapshotOptions {
  width?: number;
  height?: number;
  quality?: number;
  maskQuality?: number;
  theme?: Theme;
}

export interface StatueSnapshot {
  image: Blob;
  mask: Blob;
  footRatio: number;
  headRatio: number;
  width: number;
  height: number;
}

const DEFAULT_ANGLE = 0.14;
const asset = (file: string) => `/statue/${file}`;
const easeOut = (fraction: number) => 1 - (1 - fraction) ** 3;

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

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob && blob.size > 0) {
        resolve(blob);
        return;
      }
      canvas.toBlob((fallback) => {
        if (fallback && fallback.size > 0) resolve(fallback);
        else reject(new Error('석상 그림을 만들지 못했습니다.'));
      }, 'image/png');
    }, 'image/webp', quality);
  });
}

function buildStudioEnvMap(renderer: THREE.WebGLRenderer, isDark: boolean): THREE.WebGLRenderTarget {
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

  try {
    return pmrem.fromScene(envScene, 0.04);
  } finally {
    pmrem.dispose();
    for (const panel of [keyPanel, skyPanel]) {
      panel.geometry.dispose();
      panel.material.dispose();
    }
  }
}

function addLights(scene: THREE.Scene) {
  const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.25);
  keyLight.position.set(-1.75, 3.65, 2.45);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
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

  return { keyLight, skyFill, rimLight, hemiLight };
}

async function loadTexture(url: string, signal: AbortSignal, stone = false, color = stone) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('석상 그림을 받지 못했습니다.');
  const objectUrl = URL.createObjectURL(await response.blob());
  const image = new Image();
  try {
    image.src = objectUrl;
    await image.decode();
    signal.throwIfAborted();
    const texture = new THREE.Texture(image);
    texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (stone) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.needsUpdate = true;
    return texture;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function mount(canvas: HTMLCanvasElement, options: Options) {
  const abort = new AbortController();
  const resources = new Set<{ dispose: () => void }>();
  const own = <T extends { dispose: () => void }>(resource: T): T => {
    resources.add(resource);
    return resource;
  };
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.2, 20);
  camera.position.set(0, 0.85, 3.60);
  camera.lookAt(0, 0.815, 0);

  const turntable = new THREE.Group();
  turntable.rotation.y = DEFAULT_ANGLE;
  scene.add(turntable);
  const { keyLight, skyFill, rimLight, hemiLight } = addLights(scene);
  own(keyLight.shadow);
  let renderer: THREE.WebGLRenderer | undefined;
  let theme = options.theme;
  let levels = options.levels;
  let assets: LoadedStatue | undefined;
  let weldMap: Uint32Array | null = null;
  let uniforms: MarbleUniforms | undefined;
  const environments: Partial<Record<Theme, THREE.WebGLRenderTarget>> = {};
  let preview: THREE.MeshStandardMaterial | undefined;
  let floor: THREE.ShadowMaterial | undefined;
  let groundMesh: THREE.Mesh | undefined;
  let contactMesh: THREE.Mesh | undefined;
  let meshes: THREE.Mesh[] = [];
  let maskBodyMat: THREE.ShaderMaterial | undefined;
  let maskClothMat: THREE.MeshBasicMaterial | undefined;
  let maskOccludeMat: THREE.MeshBasicMaterial | undefined;
  let frame = 0;
  let introStart: number | undefined;
  let introDone = false;
  let morphFactor = 0;
  let morphDirty = true;
  let targetAngle = turntable.rotation.y;
  let drag: { id: number; x: number } | undefined;
  let ready = false;
  let readyReported = false;
  let resolveReady: (() => void) | undefined;
  let rejectReady: ((reason?: unknown) => void) | undefined;
  const readyPromise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // 미처리 거부를 막아 호출자가 snapshot()을 부를 때만 오류를 받는다
  readyPromise.catch(() => {});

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
    frame = 0;
    if (!renderer || !assets || document.hidden) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    try {
      const dpr = Math.min(devicePixelRatio, 2);
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        renderer.setDrawingBufferSize(width, height, dpr);
      }
      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      if (!introDone || morphDirty) {
        introStart ??= now;
        const progress = reducedMotion.matches || introDone ? 1 : Math.min(1, (now - introStart) / 950);
        morphFactor = easeOut(progress);
        syncMorphs(morphFactor);
        introDone = progress === 1;
        morphDirty = false;
      }
      if (uniforms) {
        const environment = environments[theme] ??= own(buildStudioEnvMap(renderer, theme === 'dark'));
        scene.environment = environment.texture;
      }

      const turn = targetAngle - turntable.rotation.y;
      turntable.rotation.y = reducedMotion.matches || drag || Math.abs(turn) < 0.003
        ? targetAngle
        : turntable.rotation.y + turn * 0.22;
      renderer.render(scene, camera);
      if (ready && !readyReported) {
        readyReported = true;
        options.onReady();
      }
      if (!introDone || turntable.rotation.y !== targetAngle) requestRender();
    } catch {
      fail();
    }
  }

  function requestRender() {
    if (renderer && assets && !frame && !abort.signal.aborted && !document.hidden) frame = requestAnimationFrame(draw);
  }

  function onVisibility() {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else requestRender();
  }

  function applyTheme(next: Theme) {
    theme = next;
    const dark = theme === 'dark';
    if (uniforms) uniforms.uThemeDark.value = Number(dark);
    if (preview) preview.color.set(dark ? '#786c60' : '#d9cabe');
    if (floor) floor.opacity = dark ? 0.45 : 0.16;
    if (renderer) renderer.toneMappingExposure = dark ? 1.12 : 1.02;
    scene.environmentIntensity = dark ? 0.86 : 0.70;
    keyLight.intensity = dark ? 2.65 : 2.25;
    skyFill.intensity = dark ? 0.68 : 0.42;
    rimLight.intensity = dark ? 1.35 : 0.92;
    hemiLight.intensity = dark ? 0.55 : 0.50;
  }

  function setTheme(next: Theme) {
    applyTheme(next);
    requestRender();
  }

  function face(angle: number) {
    if (drag) return;
    const delta = angle - turntable.rotation.y;
    targetAngle = turntable.rotation.y + Math.atan2(Math.sin(delta), Math.cos(delta));
    requestRender();
  }

  function onDown(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || !renderer) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX };
    targetAngle = turntable.rotation.y;
  }

  function onMove(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    targetAngle += (event.clientX - drag.x) * 0.012;
    drag.x = event.clientX;
    requestRender();
  }

  function onEnd(event: PointerEvent) {
    if (drag?.id === event.pointerId) drag = undefined;
  }

  const resize = new ResizeObserver(requestRender);
  const events = new AbortController();
  const listen = { signal: events.signal };
  function onContextLost(event: Event) {
    event.preventDefault();
    fail();
  }
  function dispose() {
    if (abort.signal.aborted) return;
    abort.abort();
    rejectReady?.(new Error('석상이 닫혔습니다.'));
    events.abort();
    cancelAnimationFrame(frame);
    resize.disconnect();
    if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    for (const resource of resources) resource.dispose();
    resources.clear();
    if (renderer) {
      renderer.dispose();
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
      renderer = undefined;
    }
    scene.clear();
    turntable.clear();
  }

  function fail() {
    if (abort.signal.aborted) return;
    dispose();
    options.onError();
  }

  canvas.addEventListener('pointerdown', onDown, listen);
  canvas.addEventListener('pointermove', onMove, listen);
  canvas.addEventListener('pointerup', onEnd, listen);
  canvas.addEventListener('pointercancel', onEnd, listen);
  canvas.addEventListener('lostpointercapture', onEnd, listen);
  canvas.addEventListener('webglcontextlost', onContextLost, listen);
  document.addEventListener('visibilitychange', onVisibility, listen);
  reducedMotion.addEventListener('change', requestRender, listen);
  resize.observe(canvas);

  async function prepare() {
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!context) throw new Error('이 기기에서는 석상을 그릴 수 없습니다.');
    renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;

    const signal = abort.signal;
    const texture = async (path: string, stone = false, color = stone) => {
      const result = await loadTexture(path, signal, stone, color);
      if (signal.aborted) {
        result.dispose();
        signal.throwIfAborted();
      }
      result.anisotropy = Math.min(8, renderer!.capabilities.getMaxAnisotropy());
      return own(result);
    };

    const maps = [
      texture('/textures/stone-honed-light.webp', true),
      texture('/textures/stone-honed-dark.webp', true),
      texture(asset('body_normal_base-v2.webp')),
      texture(asset('body_normal_muscle-v2.webp')),
      texture(asset('body_ao_curv-v2.webp')),
      texture(asset('foot_contact_shadow-v2.webp'), false, true),
    ] as const;
    const model = loadStatueAssets(asset('statue-v2.bin.gz'), signal).then((loaded) => {
      const geometries = [loaded.bodyGeo, loaded.clothGeo, loaded.plinthGeo];
      if (signal.aborted) {
        geometries.forEach((geometry) => geometry.dispose());
        signal.throwIfAborted();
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
      floor = own(new THREE.ShadowMaterial());
      groundMesh = new THREE.Mesh(own(new THREE.PlaneGeometry(3.2, 3.2)), floor);
      groundMesh.rotation.x = -Math.PI / 2;
      groundMesh.position.y = -0.085;
      groundMesh.receiveShadow = true;
      scene.add(groundMesh);
      setTheme(theme);
      return { loaded, meshes };
    });

    const [light, dark, normalBase, normalMuscle, ao, foot, { loaded, meshes: builtMeshes }] = await Promise.all([...maps, model]);
    signal.throwIfAborted();
    const materialUniforms = createMarbleUniforms(light, dark, normalMuscle, ao);
    uniforms = materialUniforms;
    const kinds = ['body', 'cloth', 'plinth'] as const;
    builtMeshes.forEach((mesh, i) => {
      mesh.material = own(createMarbleMaterial(kinds[i], materialUniforms, i === 0 ? normalBase : null));
    });
    maskBodyMat = own(new THREE.ShaderMaterial({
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
    }));
    maskClothMat = own(new THREE.MeshBasicMaterial({ color: 0x0000ff }));
    maskOccludeMat = own(new THREE.MeshBasicMaterial({ color: 0x000000 }));
    if (preview) {
      preview.dispose();
      resources.delete(preview);
      preview = undefined;
    }
    contactMesh = new THREE.Mesh(
      own(new THREE.PlaneGeometry(loaded.anchors.footShadowWidth, loaded.anchors.footShadowDepth)),
      own(new THREE.MeshBasicMaterial({ map: foot, transparent: true, depthWrite: false })),
    );
    contactMesh.rotation.x = -Math.PI / 2;
    contactMesh.position.y = 0.0012;
    turntable.add(contactMesh);
    ready = true;
    resolveReady?.();
    setTheme(theme);
  }

  async function snapshot(snapshotOptions: SnapshotOptions = {}): Promise<StatueSnapshot> {
    await readyPromise;
    if (abort.signal.aborted || !renderer || !assets || !uniforms || meshes.length < 3 || !maskBodyMat || !maskClothMat || !maskOccludeMat) {
      throw new Error('석상이 아직 준비되지 않았습니다.');
    }

    const width = snapshotOptions.width ?? 400;
    const height = snapshotOptions.height ?? 640;
    const quality = snapshotOptions.quality ?? 0.86;
    const maskQuality = snapshotOptions.maskQuality ?? 0.90;
    const snapshotTheme = snapshotOptions.theme ?? 'light';

    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = width;
    colorCanvas.height = height;
    const colorCtx = colorCanvas.getContext('2d');
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = width;
    maskCanvas.height = height;
    const maskCtx = maskCanvas.getContext('2d');
    if (!colorCtx || !maskCtx) throw new Error('캔버스를 열지 못했습니다.');

    const prevAspect = camera.aspect;
    const prevFov = camera.fov;
    const prevAngle = turntable.rotation.y;
    const prevTarget = targetAngle;
    const prevTheme = theme;
    const prevMorphFactor = morphFactor;
    const prevClearAlpha = renderer.getClearAlpha();
    const prevEnv = scene.environment;
    const prevTone = renderer.toneMapping;
    const prevMaterials = meshes.map((mesh) => mesh.material);
    const prevGroundVis = groundMesh?.visible ?? true;
    const prevContactVis = contactMesh?.visible ?? true;
    let headRatio = 0.05;
    let footRatio = 0.91;

    try {
      turntable.rotation.y = DEFAULT_ANGLE;
      targetAngle = DEFAULT_ANGLE;
      syncMorphs(1);
      applyTheme(snapshotTheme);
      const env = environments[snapshotTheme] ??= own(buildStudioEnvMap(renderer, snapshotTheme === 'dark'));
      scene.environment = env.texture;
      renderer.setDrawingBufferSize(width, height, 1);
      camera.fov = 32.5;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      // 1. 투명 배경 위 대리석 석상 + 받침 (받침 바깥 긴 바닥 그림자는 벽감이 담당하므로 숨긴다)
      if (groundMesh) groundMesh.visible = false;
      renderer.setClearColor(0x000000, 0);
      renderer.render(scene, camera);
      colorCtx.clearRect(0, 0, width, height);
      colorCtx.drawImage(canvas, 0, 0, width, height);

      // 2. 몸(흰색)과 팬티(파랑)를 구분하고 나무 기둥·받침·배경은 투명(alpha=0)으로 만든다
      if (contactMesh) contactMesh.visible = false;
      scene.environment = null;
      renderer.toneMapping = THREE.NoToneMapping;
      meshes[0].material = maskBodyMat;
      meshes[1].material = maskClothMat;
      meshes[2].material = maskOccludeMat;
      renderer.setClearColor(0x000000, 1);
      renderer.render(scene, camera);
      maskCtx.clearRect(0, 0, width, height);
      maskCtx.drawImage(canvas, 0, 0, width, height);

      const imgData = maskCtx.getImageData(0, 0, width, height);
      const data = imgData.data;
      let minY = height;
      let maxY = -1;
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const i = (row + x) * 4;
          const bodyCov = data[i];
          const totalCov = Math.max(bodyCov, data[i + 2]);
          if (bodyCov >= 128) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
          const bodyShare = totalCov > 0 ? Math.min(255, Math.round((bodyCov / totalCov) * 255)) : 0;
          data[i] = bodyShare;
          data[i + 1] = bodyShare;
          data[i + 2] = 255;
          data[i + 3] = totalCov;
        }
      }
      maskCtx.putImageData(imgData, 0, 0);
      if (minY < height && maxY >= minY) {
        headRatio = minY / height;
        footRatio = (maxY + 1) / height;
      }
    } finally {
      meshes.forEach((mesh, i) => {
        mesh.material = prevMaterials[i];
      });
      if (groundMesh) groundMesh.visible = prevGroundVis;
      if (contactMesh) contactMesh.visible = prevContactVis;
      scene.environment = prevEnv;
      renderer.toneMapping = prevTone;
      renderer.setClearColor(0x000000, prevClearAlpha);
      turntable.rotation.y = prevAngle;
      targetAngle = prevTarget;
      applyTheme(prevTheme);
      syncMorphs(prevMorphFactor);
      const dpr = Math.min(devicePixelRatio, 2);
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      if (cssW && cssH) {
        renderer.setDrawingBufferSize(cssW, cssH, dpr);
        camera.fov = prevFov;
        camera.aspect = prevAspect;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
      } else {
        camera.fov = prevFov;
        camera.aspect = prevAspect;
        camera.updateProjectionMatrix();
      }
    }

    const [image, mask] = await Promise.all([
      canvasToBlob(colorCanvas, quality),
      canvasToBlob(maskCanvas, maskQuality),
    ]);
    return { image, mask, footRatio, headRatio, width, height };
  }

  // 화면이 먼저 닫혀도 그리기와 파일 받기를 한곳에서 취소한다.
  void Promise.resolve().then(() => {
    if (!abort.signal.aborted) return prepare();
  }).catch(fail);

  return {
    setLevels(next: StatueLevels) {
      levels = next;
      morphDirty = true;
      requestRender();
    },
    capture(): string | null {
      if (!ready || !renderer || !assets || abort.signal.aborted) return null;
      if (morphDirty || !introDone) {
        introDone = true;
        applyMorphs(assets.bodyGeo, assets.bodyBasePos, assets.bodyBaseNorm, assets.bodyMorphsDown, assets.bodyMorphsUp, levels, weldMap);
        applyMorphs(assets.clothGeo, assets.clothBasePos, assets.clothBaseNorm, assets.clothMorphsDown, assets.clothMorphsUp, levels, null);
        morphDirty = false;
      }
      if (uniforms) {
        const environment = environments[theme] ??= own(buildStudioEnvMap(renderer, theme === 'dark'));
        scene.environment = environment.texture;
        uniforms.uMusclesA.value.set(levels.chest, levels.back, levels.legs, levels.shoulder).divideScalar(100);
        uniforms.uMusclesB.value.set(levels.biceps, levels.triceps, levels.abs, 0).divideScalar(100);
      }
      renderer.render(scene, camera);
      return canvas.toDataURL('image/png');
    },
    setTheme,
    face,
    snapshot,
    dispose,
  };
}
