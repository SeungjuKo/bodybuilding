import * as THREE from 'three';

export interface ClayUniforms {
  uThemeDark: { value: number };
  uLightStone: { value: THREE.Texture };
  uDarkStone: { value: THREE.Texture };
}

export function createClayUniforms(
  lightStone: THREE.Texture,
  darkStone: THREE.Texture,
): ClayUniforms {
  return {
    uThemeDark: { value: 0 },
    uLightStone: { value: lightStone },
    uDarkStone: { value: darkStone },
  };
}

export type ClayKind = 'skin' | 'face' | 'cloth' | 'hair' | 'prop' | 'plinth';

/**
 * 고운 점토(은은한 결, 부드러운 빛 번짐, 약한 윤기, 무광 보송함) 및
 * 앱의 트래버틴 돌 받침을 구현한 재질.
 */
export function createClayMaterial(
  kind: ClayKind,
  uniforms: ClayUniforms,
  faceMap?: THREE.Texture,
): THREE.MeshPhysicalMaterial {
  const isSkin = kind === 'skin' || kind === 'face';
  const isFace = kind === 'face';
  const isCloth = kind === 'cloth';
  const isHair = kind === 'hair';
  const isProp = kind === 'prop';
  const isPlinth = kind === 'plinth';

  // 플라스틱 번들거림 방지: clearcoat 0, 높은 roughness + 은은한 sheen
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#FFFFFF'),
    vertexColors: true,
    roughness: isSkin ? 0.66 : isCloth ? 0.80 : isHair ? 0.70 : isProp ? 0.72 : 0.74,
    metalness: 0.0,
    reflectivity: isSkin ? 0.24 : isHair ? 0.28 : 0.18,
    clearcoat: 0.0,
    sheen: isCloth ? 0.30 : isSkin ? 0.20 : isHair ? 0.16 : 0.08,
    sheenRoughness: isCloth ? 0.88 : 0.80,
    sheenColor: new THREE.Color(isSkin ? '#FFE8D8' : '#FFF4E8'),
  });

  mat.customProgramCacheKey = () => `heroine-clay-${kind}`;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, isFace ? { uFace: { value: faceMap } } : {});

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aAo;
        ${isFace ? 'varying vec2 vFaceUv;' : ''}
        varying float vVertexAo;
        varying vec3 vObjPos;
        varying vec3 vObjNorm;
        varying vec3 vWorldPosCustom;
        varying vec3 vWorldNormCustom;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vVertexAo = aAo;
        ${isFace ? 'vFaceUv = uv;' : ''}
        vObjPos = position;
        vObjNorm = normal;
        vWorldPosCustom = (modelMatrix * vec4(position, 1.0)).xyz;
        vWorldNormCustom = normalize(mat3(modelMatrix) * normal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uThemeDark;
        ${isFace ? 'uniform sampler2D uFace; varying vec2 vFaceUv;' : ''}
        uniform sampler2D uLightStone;
        uniform sampler2D uDarkStone;
        varying float vVertexAo;
        varying vec3 vObjPos;
        varying vec3 vObjNorm;
        varying vec3 vWorldPosCustom;
        varying vec3 vWorldNormCustom;

        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float noise3(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
          float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
          float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
          float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
          float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
          float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
          float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
          float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
          float nx00 = mix(n000, n100, f.x);
          float nx10 = mix(n010, n110, f.x);
          float nx01 = mix(n001, n101, f.x);
          float nx11 = mix(n011, n111, f.x);
          float nxy0 = mix(nx00, nx10, f.y);
          float nxy1 = mix(nx01, nx11, f.y);
          return mix(nxy0, nxy1, f.z);
        }

        vec3 sampleTriplanarStone(sampler2D tex, vec3 p, vec3 n, float scale) {
          vec3 w = pow(abs(n), vec3(4.0));
          w /= max(w.x + w.y + w.z, 1e-5);
          vec2 ux = vec2(p.z * 0.86 - p.y * 0.51, p.y * 0.86 + p.z * 0.51);
          vec2 uy = vec2(p.x * 0.88 + p.z * 0.47, p.z * 0.88 - p.x * 0.47);
          vec2 uz = vec2(p.x * 0.84 - p.y * 0.54, p.y * 0.84 + p.x * 0.54);
          return texture2D(tex, ux * scale).rgb * w.x
               + texture2D(tex, uy * scale).rgb * w.y
               + texture2D(tex, uz * scale).rgb * w.z;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 nObj = normalize(vObjNorm);
        // 고운 점토 알갱이/빚은 결
        float grainFine = noise3(vObjPos * 58.0) * 0.62 + noise3(vObjPos * 124.0) * 0.38 - 0.5;
        float clayStroke = noise3(vec3(vObjPos.x * 16.0, vObjPos.y * 28.0, vObjPos.z * 16.0)) - 0.5;

        ${
          isPlinth
            ? `
        // 받침은 앱의 돌 (색 띠가 입혀진 정점은 버텍스 컬러와 블렌드)
        vec3 sLight = sampleTriplanarStone(uLightStone, vObjPos, nObj, 1.45);
        vec3 sDark = sampleTriplanarStone(uDarkStone, vObjPos, nObj, 1.45);
        vec3 stoneLight = clamp(vec3(0.925, 0.888, 0.824) + (sLight - vec3(0.845, 0.808, 0.742)) * 2.1 + grainFine * 0.03, 0.65, 0.98);
        vec3 stoneDark = clamp(vec3(0.32, 0.265, 0.215) + (sDark - vec3(0.16, 0.13, 0.105)) * 2.0 + grainFine * 0.02, 0.14, 0.58);
        vec3 stoneCol = mix(stoneLight, stoneDark, uThemeDark);
        // 버텍스 컬러가 순백(>0.94)이면 순수 돌색, 색 띠면 해당 색조로 칠해진 점토/돌 띠
        float isColoredBand = 1.0 - smoothstep(0.90, 0.97, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
        vec3 bandCol = diffuseColor.rgb * (1.0 + grainFine * 0.04);
        diffuseColor.rgb = mix(stoneCol, bandCol, isColoredBand);
        `
            : `
        // 점토 결(얼굴은 더 곱고, 옷·소품은 약간 직조/점토 결)
        float faceCalm = ${isSkin ? 'smoothstep(1.36, 1.45, vObjPos.y) * smoothstep(0.01, 0.11, vObjPos.z)' : '0.0'};
        float gAmp = ${isCloth ? '0.048' : isHair ? '0.038' : isProp ? '0.040' : '0.028'};
        gAmp = mix(gAmp, 0.014, faceCalm);
        diffuseColor.rgb = clamp(diffuseColor.rgb + vec3(grainFine * gAmp + clayStroke * gAmp * 0.45), 0.02, 0.99);
        `
        }

        // 부드러운 점토 AO 음영 (어두운 그림자가 탁해지지 않도록 따뜻한 갈색 톤)
        vec3 aoTint = ${
          isSkin
            ? 'mix(vec3(0.84, 0.66, 0.56), vec3(0.76, 0.56, 0.47), uThemeDark)'
            : isPlinth
              ? 'mix(vec3(0.76, 0.69, 0.60), vec3(0.20, 0.15, 0.12), uThemeDark)'
              : 'mix(vec3(0.74, 0.63, 0.55), vec3(0.55, 0.46, 0.40), uThemeDark)'
        };
        diffuseColor.rgb = mix(diffuseColor.rgb * aoTint, diffuseColor.rgb, smoothstep(0.10, 0.95, vVertexAo));
        ${isFace ? 'vec4 faceInk = texture2D(uFace, vFaceUv); diffuseColor.rgb = mix(diffuseColor.rgb, faceInk.rgb, faceInk.a);' : ''}
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float microR = (noise3(vObjPos * 64.0) - 0.5) * 0.06;
        roughnessFactor = clamp(roughnessFactor + (1.0 - vVertexAo) * 0.10 + microR, ${isSkin ? '0.58' : '0.62'}, 0.92);`,
      )
      .replace(
        '#include <dithering_fragment>',
        `
        // 부드러운 점토 빛 번짐(SSS 근사: 피부·귀·볼·손가락에 따뜻한 온기)
        vec3 viewDirW = normalize(cameraPosition - vWorldPosCustom);
        vec3 keyDirW = normalize(vec3(-0.55, 0.72, 0.45));
        float rimWrap = pow(1.0 - abs(dot(normalize(vWorldNormCustom), viewDirW)), 2.2);
        float backTrans = pow(clamp(dot(viewDirW, -keyDirW) * 0.5 + 0.5, 0.0, 1.0), 2.0);
        float sssMask = rimWrap * (0.35 + 0.65 * backTrans) * smoothstep(0.20, 0.85, vVertexAo);
        vec3 sssCol = ${isSkin ? 'vec3(1.0, 0.78, 0.66)' : isHair ? 'vec3(0.55, 0.36, 0.25)' : 'vec3(1.0, 0.86, 0.76)'};
        float sssStrength = ${isSkin ? '0.13' : isPlinth ? '0.03' : '0.065'};
        gl_FragColor.rgb += sssCol * sssMask * sssStrength;
        #include <dithering_fragment>`,
      );
  };

  return mat;
}

