// 석상과 캐릭터가 함께 쓰는 무대: 조명, 그림 받기, 돌리기, 멈춤, 끊김 처리, 작은 그림 찍기, 정리
import * as THREE from 'three';
import type { StatueLevels } from './history';

export type Theme = 'light' | 'dark';
type Vec3 = readonly [number, number, number];

export interface MountOptions {
  levels: StatueLevels;
  /** 쉬는 정도 0~1. 석상은 쓰지 않는다 */
  rest?: number;
  theme: Theme;
  onReady: () => void;
  onError: () => void;
}

export interface SnapshotOptions {
  /** 화면에 보이는 모습과 다른 크기로 찍을 때 */
  levels?: StatueLevels;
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

export interface MountedFigure {
  setLevels: (next: StatueLevels) => void;
  setRest?: (next: number) => void;
  setTheme: (next: Theme) => void;
  face: (angle: number) => void;
  /** 확인창에 가려진 동안 그리기를 멈춘다 */
  setPaused: (next: boolean) => void;
  snapshot: (options?: SnapshotOptions) => Promise<StatueSnapshot>;
  capture: () => string | null;
  dispose: () => void;
}

interface EnvironmentLook {
  sky: number;
  ground: number;
  hemi: number;
  keyPanel: number;
  skyPanel: number;
}

interface ThemeLook {
  environment: EnvironmentLook;
  exposure: number;
  environmentIntensity: number;
  key: number;
  sky: number;
  rim: number;
  hemi: number;
  floor: number;
}

interface LightPlace {
  color: number;
  position: Vec3;
}

export interface StageLook {
  camera: { fov: number; position: Vec3; target: Vec3 };
  /** 작은 그림을 찍을 때의 화각 */
  snapshotFov: number;
  angle: number;
  floorY: number;
  key: LightPlace & { reach: number; top: number; bottom: number; bias: number; normalBias: number };
  sky: LightPlace;
  rim: LightPlace;
  hemi: { sky: number; ground: number };
  panels: { key: Vec3; sky: Vec3 };
  themes: Record<Theme, ThemeLook>;
}

interface StageHooks {
  /** 그릴 때마다 부른다. 크기와 시야는 이미 맞춰져 있다 */
  draw: (now: number, renderer: THREE.WebGLRenderer) => void;
  onError: () => void;
  /** 돌리지 않고 가볍게 눌렀을 때 */
  onTap?: () => void;
  onDispose?: () => void;
}

interface ShootSteps {
  /** 색 그림을 찍기 전의 자세와 숨길 것 */
  begin: (theme: Theme) => void;
  /** 옷감 색이 있는 모습이면 색을 뺀 점토로 바꿔 명암만 한 번 더 찍는다 */
  tone?: () => void;
  /** 물들 곳만 남기는 재질로 바꾼다: 흰색=몸, 파랑=옷, 검정=물들지 않음 */
  mask: () => void;
  end: () => void;
}

const TAP_SLOP = 6;

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob && blob.size > 0) {
        resolve(blob);
        return;
      }
      canvas.toBlob((fallback) => {
        if (fallback && fallback.size > 0) resolve(fallback);
        else reject(new Error('작은 그림을 만들지 못했습니다.'));
      }, 'image/png');
    }, 'image/webp', quality);
  });
}

function buildStudioEnvMap(renderer: THREE.WebGLRenderer, look: EnvironmentLook, places: StageLook['panels']) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.HemisphereLight(look.sky, look.ground, look.hemi));

  const panel = (size: number, color: number, position: Vec3) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
    );
    mesh.position.set(...position);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
    return mesh;
  };
  const panels = [panel(4, look.keyPanel, places.key), panel(5, look.skyPanel, places.sky)];

  try {
    return pmrem.fromScene(envScene, 0.04);
  } finally {
    pmrem.dispose();
    for (const { geometry, material } of panels) {
      geometry.dispose();
      material.dispose();
    }
  }
}

function addLights(scene: THREE.Scene, look: StageLook) {
  const directional = ({ color, position }: LightPlace) => {
    const light = new THREE.DirectionalLight(color);
    light.position.set(...position);
    scene.add(light);
    return light;
  };
  const key = directional(look.key);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 1.2;
  key.shadow.camera.far = 6.2;
  key.shadow.camera.left = -look.key.reach;
  key.shadow.camera.right = look.key.reach;
  key.shadow.camera.top = look.key.top;
  key.shadow.camera.bottom = look.key.bottom;
  key.shadow.bias = look.key.bias;
  key.shadow.normalBias = look.key.normalBias;
  key.target.position.set(0, 0.82, 0);
  scene.add(key.target);

  const sky = directional(look.sky);
  const rim = directional(look.rim);
  const hemi = new THREE.HemisphereLight(look.hemi.sky, look.hemi.ground);
  scene.add(hemi);
  return { key, sky, rim, hemi };
}

async function loadTexture(url: string, signal: AbortSignal, stone: boolean, color: boolean) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('3D 그림을 받지 못했습니다.');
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

/**
 * 마스크를 정리하고 물드는 곳의 위아래 끝을 잰다.
 * 알파=덮인 정도, 빨강=몸이면 255·옷이면 0. 파랑이 0이면 초록에 색을 뺀 명암이 들어 있다.
 */
function finishMask(ctx: CanvasRenderingContext2D, width: number, height: number, tone: Uint8ClampedArray | null) {
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const body = data[i];
      const total = Math.max(body, data[i + 2]);
      // 옅게 물드는 얼굴까지 몸으로 친다
      if (total >= 64) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const share = total > 0 ? Math.min(255, Math.round((body / total) * 255)) : 0;
      data[i] = share;
      data[i + 1] = tone ? Math.round(0.299 * tone[i] + 0.587 * tone[i + 1] + 0.114 * tone[i + 2]) : share;
      data[i + 2] = tone ? 0 : 255;
      data[i + 3] = total;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return maxY >= minY
    ? { headRatio: minY / height, footRatio: (maxY + 1) / height }
    : { headRatio: 0.05, footRatio: 0.91 };
}

export function createStage(canvas: HTMLCanvasElement, look: StageLook, firstTheme: Theme, hooks: StageHooks) {
  const abort = new AbortController();
  const resources = new Set<{ dispose: () => void }>();
  const own = <T extends { dispose: () => void }>(resource: T): T => {
    resources.add(resource);
    return resource;
  };
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(look.camera.fov, 1, 0.2, 20);
  camera.position.set(...look.camera.position);
  camera.lookAt(...look.camera.target);
  const turntable = new THREE.Group();
  turntable.rotation.y = look.angle;
  scene.add(turntable);
  const lights = addLights(scene, look);
  own(lights.key.shadow);

  const environments: Partial<Record<Theme, THREE.WebGLRenderTarget>> = {};
  let renderer: THREE.WebGLRenderer | undefined;
  let theme = firstTheme;
  let floor: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial> | undefined;
  let frame = 0;
  let onScreen = true;
  let paused = false;
  let targetAngle = look.angle;
  let drag: { id: number; x: number; moved: number } | undefined;
  let stageWidth = 0;
  let stageHeight = 0;
  let sizeDirty = true;

  function requestRender() {
    if (renderer && !frame && onScreen && !paused && !abort.signal.aborted && !document.hidden) frame = requestAnimationFrame(run);
  }

  function run(now: number) {
    frame = 0;
    if (!renderer || !onScreen || paused || document.hidden) return;
    if (sizeDirty || !stageWidth || !stageHeight) {
      stageWidth = canvas.clientWidth;
      stageHeight = canvas.clientHeight;
      sizeDirty = false;
    }
    if (!stageWidth || !stageHeight) return;
    try {
      const dpr = Math.min(devicePixelRatio, 2);
      const targetW = Math.floor(stageWidth * dpr);
      const targetH = Math.floor(stageHeight * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH || camera.aspect !== stageWidth / stageHeight) {
        renderer.setDrawingBufferSize(stageWidth, stageHeight, dpr);
        camera.aspect = stageWidth / stageHeight;
        camera.updateProjectionMatrix();
      }
      hooks.draw(now, renderer);
    } catch {
      fail();
    }
  }

  function pauseOrResume() {
    if (document.hidden || !onScreen || paused) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else requestRender();
  }

  function lightUp() {
    if (renderer) scene.environment = (environments[theme] ??= own(buildStudioEnvMap(renderer, look.themes[theme].environment, look.panels))).texture;
  }

  function applyTheme(next: Theme) {
    theme = next;
    const values = look.themes[next];
    if (floor) floor.material.opacity = values.floor;
    if (renderer) renderer.toneMappingExposure = values.exposure;
    scene.environmentIntensity = values.environmentIntensity;
    lights.key.intensity = values.key;
    lights.sky.intensity = values.sky;
    lights.rim.intensity = values.rim;
    lights.hemi.intensity = values.hemi;
  }

  function face(angle: number) {
    if (drag) return;
    const delta = angle - turntable.rotation.y;
    targetAngle = turntable.rotation.y + Math.atan2(Math.sin(delta), Math.cos(delta));
    requestRender();
  }

  /** 목표 각도로 한 걸음 돌리고, 더 돌아야 하면 true */
  function stepTurn() {
    const turn = targetAngle - turntable.rotation.y;
    turntable.rotation.y = reducedMotion.matches || drag || Math.abs(turn) < 0.003
      ? targetAngle
      : turntable.rotation.y + turn * 0.22;
    return turntable.rotation.y !== targetAngle;
  }

  function onDown(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || !renderer) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, moved: 0 };
    targetAngle = turntable.rotation.y;
  }

  function onMove(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    targetAngle += dx * 0.012;
    drag.moved += Math.abs(dx);
    drag.x = event.clientX;
    requestRender();
  }

  function onEnd(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    const tapped = event.type === 'pointerup' && drag.moved < TAP_SLOP;
    drag = undefined;
    if (tapped) hooks.onTap?.();
  }

  const resize = new ResizeObserver(() => {
    sizeDirty = true;
    requestRender();
  });
  const sight = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    pauseOrResume();
  });
  const events = new AbortController();
  const listen = { signal: events.signal };

  function dispose() {
    if (abort.signal.aborted) return;
    abort.abort();
    hooks.onDispose?.();
    events.abort();
    cancelAnimationFrame(frame);
    resize.disconnect();
    sight.disconnect();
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
    hooks.onError();
  }

  canvas.addEventListener('pointerdown', onDown, listen);
  canvas.addEventListener('pointermove', onMove, listen);
  canvas.addEventListener('pointerup', onEnd, listen);
  canvas.addEventListener('pointercancel', onEnd, listen);
  canvas.addEventListener('lostpointercapture', onEnd, listen);
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    fail();
  }, listen);
  document.addEventListener('visibilitychange', pauseOrResume, listen);
  reducedMotion.addEventListener('change', requestRender, listen);
  resize.observe(canvas);
  sight.observe(canvas);

  return {
    signal: abort.signal,
    reducedMotion,
    scene,
    turntable,
    own,
    disown(resource: { dispose: () => void }) {
      resource.dispose();
      resources.delete(resource);
    },
    /** 화면이 먼저 닫혀도 그리기와 파일 받기를 한곳에서 취소한다. */
    start(prepare: () => Promise<void>) {
      void Promise.resolve().then(() => {
        if (abort.signal.aborted) return;
        const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
        if (!context) throw new Error('이 기기에서는 3D 그림을 그릴 수 없습니다.');
        renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        return prepare();
      }).catch(fail);
    },
    async texture(url: string, stone = false, color = stone) {
      const result = await loadTexture(url, abort.signal, stone, color);
      if (!renderer || abort.signal.aborted) {
        result.dispose();
        abort.signal.throwIfAborted();
      }
      result.anisotropy = Math.min(8, renderer?.capabilities.getMaxAnisotropy() ?? 1);
      return own(result);
    },
    addFloor() {
      floor = new THREE.Mesh(own(new THREE.PlaneGeometry(3.2, 3.2)), own(new THREE.ShadowMaterial()));
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = look.floorY;
      floor.receiveShadow = true;
      scene.add(floor);
    },
    get theme() { return theme; },
    get turning() { return !!drag || turntable.rotation.y !== targetAngle; },
    applyTheme,
    lightUp,
    face,
    setPaused(next: boolean) {
      paused = next;
      pauseOrResume();
    },
    stepTurn,
    requestRender,
    dispose,
    /** 지금 장면을 바로 그려 그림 주소로 돌려준다 */
    capture(): string | null {
      if (!renderer || abort.signal.aborted) return null;
      lightUp();
      renderer.render(scene, camera);
      return canvas.toDataURL('image/png');
    },
    /** 아미노풀에 쓸 색 그림과 물드는 곳 마스크를 정면에서 찍고 화면을 되돌린다 */
    async shoot(options: SnapshotOptions, steps: ShootSteps): Promise<StatueSnapshot> {
      if (!renderer || abort.signal.aborted) throw new Error('그림이 아직 준비되지 않았습니다.');
      const { width = 400, height = 640, quality = 0.86, maskQuality = 0.90, theme: shotTheme = 'light' } = options;
      const sheet = (readBack: boolean) => {
        const target = document.createElement('canvas');
        target.width = width;
        target.height = height;
        const ctx = target.getContext('2d', { willReadFrequently: readBack });
        if (!ctx) throw new Error('캔버스를 열지 못했습니다.');
        return { target, ctx };
      };
      const color = sheet(false);
      const mask = sheet(true);

      const before = {
        aspect: camera.aspect,
        angle: turntable.rotation.y,
        target: targetAngle,
        theme,
        clearAlpha: renderer.getClearAlpha(),
        environment: scene.environment,
        tone: renderer.toneMapping,
      };
      let ratios: { headRatio: number; footRatio: number };
      try {
        turntable.rotation.y = targetAngle = look.angle;
        applyTheme(shotTheme);
        lightUp();
        steps.begin(shotTheme);
        // 받침 바깥 긴 바닥 그림자는 벽감이 담당하므로 숨긴다
        if (floor) floor.visible = false;
        renderer.setDrawingBufferSize(width, height, 1);
        camera.fov = look.snapshotFov;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();

        renderer.setClearColor(0x000000, 0);
        renderer.render(scene, camera);
        color.ctx.drawImage(canvas, 0, 0, width, height);

        let tone: Uint8ClampedArray | null = null;
        if (steps.tone) {
          steps.tone();
          renderer.render(scene, camera);
          mask.ctx.drawImage(canvas, 0, 0, width, height);
          tone = mask.ctx.getImageData(0, 0, width, height).data;
        }

        steps.mask();
        scene.environment = null;
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.setClearColor(0x000000, 1);
        renderer.render(scene, camera);
        mask.ctx.drawImage(canvas, 0, 0, width, height);
        ratios = finishMask(mask.ctx, width, height, tone);
      } finally {
        if (floor) floor.visible = true;
        scene.environment = before.environment;
        renderer.toneMapping = before.tone;
        renderer.setClearColor(0x000000, before.clearAlpha);
        turntable.rotation.y = before.angle;
        targetAngle = before.target;
        applyTheme(before.theme);
        steps.end();
        camera.fov = look.camera.fov;
        camera.aspect = before.aspect;
        camera.updateProjectionMatrix();
        if (canvas.clientWidth && canvas.clientHeight) {
          renderer.setDrawingBufferSize(canvas.clientWidth, canvas.clientHeight, Math.min(devicePixelRatio, 2));
          renderer.render(scene, camera);
        }
      }

      const [image, maskBlob] = await Promise.all([
        canvasToBlob(color.target, quality),
        canvasToBlob(mask.target, maskQuality),
      ]);
      return { image, mask: maskBlob, ...ratios, width, height };
    },
    render() { renderer?.render(scene, camera); },
  };
}

/** 준비가 끝나기를 기다리는 약속. 부르는 곳이 없으면 거부돼도 조용히 넘어간다 */
export function createReadyGate() {
  let open!: () => void;
  let close!: (reason: unknown) => void;
  const wait = new Promise<void>((resolve, reject) => {
    open = resolve;
    close = reject;
  });
  wait.catch(() => {});
  return { wait, open, close };
}
