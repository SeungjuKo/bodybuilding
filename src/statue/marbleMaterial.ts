import * as THREE from 'three';

export interface MarbleUniforms {
  uMusclesA: { value: THREE.Vector4 };
  uMusclesB: { value: THREE.Vector4 };
  uThemeDark: { value: number };
  uLightStone: { value: THREE.Texture };
  uDarkStone: { value: THREE.Texture };
  uNormalMuscle: { value: THREE.Texture };
  uAoCurv: { value: THREE.Texture };
}

export function createMarbleUniforms(
  lightStone: THREE.Texture,
  darkStone: THREE.Texture,
  normalMuscle: THREE.Texture,
  aoCurv: THREE.Texture,
): MarbleUniforms {
  return {
    uMusclesA: { value: new THREE.Vector4(0, 0, 0, 0) },
    uMusclesB: { value: new THREE.Vector4(0, 0, 0, 0) },
    uThemeDark: { value: 0 },
    uLightStone: { value: lightStone },
    uDarkStone: { value: darkStone },
    uNormalMuscle: { value: normalMuscle },
    uAoCurv: { value: aoCurv },
  };
}

/**
 * 앱의 트래버틴 대리석 결·색, 고해상도 스캔 근육 노멀 블렌딩, 오목 곡률 음영,
 * 얇은 부위 빛 투과(SSS 근사), 볼록 능선 마모 표현을 담은 대리석 쉐이더 재질
 */
export function createMarbleMaterial(
  kind: 'body' | 'cloth' | 'plinth',
  uniforms: MarbleUniforms,
  normalBase: THREE.Texture | null,
): THREE.MeshPhysicalMaterial {
  const isBody = kind === 'body';
  const isCloth = kind === 'cloth';
  const isPlinth = kind === 'plinth';

  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#EFE9DE'),
    roughness: isBody ? 0.48 : isCloth ? 0.64 : 0.70,
    metalness: 0.0,
    reflectivity: isCloth ? 0.24 : 0.36,
    clearcoat: isBody ? 0.06 : 0.0,
    clearcoatRoughness: 0.56,
    sheen: isCloth ? 0.20 : isBody ? 0.14 : 0.06,
    sheenRoughness: isCloth ? 0.82 : 0.72,
    sheenColor: new THREE.Color('#FFF6EA'),
    normalMap: isBody ? normalBase : null,
    normalScale: isBody ? new THREE.Vector2(1.0, 1.0) : new THREE.Vector2(0.4, 0.4),
  });

  mat.customProgramCacheKey = () => `marble-doryphoros-${kind}`;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aAo;
        ${isBody ? 'attribute vec4 aWeightsA; attribute vec4 aWeightsB;' : ''}
        varying float vVertexAo;
        varying vec3 vObjPos;
        varying vec3 vObjNorm;
        varying vec3 vWorldPosCustom;
        varying vec3 vWorldNormCustom;
        ${isBody ? 'varying vec4 vW_A; varying vec4 vW_B;' : ''}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vVertexAo = aAo;
        vObjPos = position;
        vObjNorm = normal;
        vWorldPosCustom = (modelMatrix * vec4(position, 1.0)).xyz;
        vWorldNormCustom = normalize(mat3(modelMatrix) * normal);
        ${isBody ? 'vW_A = aWeightsA; vW_B = aWeightsB;' : ''}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec4 uMusclesA;
        uniform vec4 uMusclesB;
        uniform float uThemeDark;
        uniform sampler2D uLightStone;
        uniform sampler2D uDarkStone;
        uniform sampler2D uNormalMuscle;
        uniform sampler2D uAoCurv;
        varying float vVertexAo;
        varying vec3 vObjPos;
        varying vec3 vObjNorm;
        varying vec3 vWorldPosCustom;
        varying vec3 vWorldNormCustom;
        ${isBody ? 'varying vec4 vW_A; varying vec4 vW_B;' : ''}

        vec3 sampleTriplanarStone(sampler2D tex, vec3 p, vec3 n, float scale) {
          vec3 w = pow(abs(n), vec3(4.0));
          w /= max(w.x + w.y + w.z, 1e-5);
          // 수평 뭉개짐을 막기 위해 트라이플라너 축을 대각 회전·약간 기울여 흐르는 대리석 결 구현
          vec2 ux = vec2(p.z * 0.86 - p.y * 0.51, p.y * 0.86 + p.z * 0.51);
          vec2 uy = vec2(p.x * 0.88 + p.z * 0.47, p.z * 0.88 - p.x * 0.47);
          vec2 uz = vec2(p.x * 0.84 - p.y * 0.54, p.y * 0.84 + p.x * 0.54);
          vec3 cx = texture2D(tex, ux * scale).rgb;
          vec3 cy = texture2D(tex, uy * scale).rgb;
          vec3 cz = texture2D(tex, uz * scale).rgb;
          return cx * w.x + cy * w.y + cz * w.z;
        }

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
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // 전신 거리에서도 대리석 결이 은은히 보이고, 가까이 봐도 뭉개지지 않도록 다중 스케일 + 고운 돌 알갱이 층 합성
        float texScale = ${isPlinth ? '1.35' : isCloth ? '2.10' : '1.62'};
        vec3 nObj = normalize(vObjNorm);
        vec3 warp = vec3(
          sin(vObjPos.y * 4.8 + vObjPos.z * 3.1),
          cos(vObjPos.x * 4.2 - vObjPos.z * 2.9),
          sin(vObjPos.x * 3.7 + vObjPos.y * 4.5)
        ) * 0.035;
        vec3 pStone = vObjPos + warp;

        vec3 sLightMacro = sampleTriplanarStone(uLightStone, pStone, nObj, texScale);
        vec3 sLightFine = sampleTriplanarStone(uLightStone, vObjPos + vec3(0.37, 0.19, 0.53), nObj, texScale * 3.6);
        vec3 sLight = mix(sLightMacro, sLightFine, 0.30);

        vec3 sDarkMacro = sampleTriplanarStone(uDarkStone, pStone, nObj, texScale);
        vec3 sDarkFine = sampleTriplanarStone(uDarkStone, vObjPos + vec3(0.37, 0.19, 0.53), nObj, texScale * 3.6);
        vec3 sDark = mix(sDarkMacro, sDarkFine, 0.30);

        // 얼굴(y > 1.42, z > 0.03)에서는 결 대비를 약화해 표정이 가려지지 않게 함
        float faceCalm = ${isBody ? 'smoothstep(1.42, 1.51, vObjPos.y) * smoothstep(0.01, 0.13, vObjPos.z)' : '0.0'};
        float veinGain = mix(2.35, 0.85, faceCalm);

        // 고운 돌 알갱이(미네랄 결정 그레인) 층 추가 -> 근접 확대에서도 석고/얼룩 없이 석재 입자감 유지
        float grainFine = noise3(vObjPos * 46.0) * 0.65 + noise3(vObjPos * 98.0) * 0.35 - 0.5;
        vec3 grainCol = vec3(grainFine * mix(0.042, 0.024, faceCalm));

        // 밝은 화면: 앱 돌판(#EFE9DE / #F2ECE0) 계열 따뜻한 상아색 + 은은한 트래버틴 결
        vec3 lightBase = vec3(0.935, 0.896, 0.832);
        vec3 lightVein = clamp(lightBase + (sLight - vec3(0.845, 0.808, 0.742)) * veinGain + grainCol, 0.68, 0.99);
        vec3 darkVein = clamp(vec3(0.31, 0.255, 0.205) + (sDark - vec3(0.16, 0.13, 0.105)) * veinGain + grainCol * 0.7, 0.13, 0.58);
        vec3 stoneCol = mix(lightVein, darkVein, uThemeDark);

        // 천(삼각팬티)과 받침은 같은 대리석이되 미세한 명도 차이로 구분
        ${isCloth ? 'stoneCol *= mix(vec3(0.70, 0.655, 0.60), vec3(0.62, 0.58, 0.54), uThemeDark);' : ''}
        ${isPlinth ? 'stoneCol *= mix(0.905, 0.825, uThemeDark);' : ''}

        // 3D 정점 AO + 고해상도 텍스처 AO + 실제 스캔 오목 곡률(근육값 연동)
        float aoVal = vVertexAo;
        ${
          isBody
            ? `
        vec3 aoTex = texture2D(uAoCurv, vNormalMapUv).rgb;
        float regionMuscle = clamp(dot(vW_A, uMusclesA) + dot(vW_B.xyz, uMusclesB.xyz), 0.0, 1.0);
        aoVal = min(aoVal, mix(1.0, aoTex.r, 0.76));
        aoVal *= 1.0 - aoTex.g * mix(0.05, 0.28, regionMuscle);
        stoneCol *= mix(0.972, 1.030, aoTex.b);
        `
            : ''
        }
        vec3 aoTint = mix(vec3(0.77, 0.70, 0.61), vec3(0.13, 0.09, 0.07), uThemeDark);
        diffuseColor.rgb = mix(stoneCol * aoTint, stoneCol, smoothstep(0.14, 0.96, aoVal));
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        ${
          isBody
            ? `
        vec3 aoWear = texture2D(uAoCurv, vNormalMapUv).rgb;
        float microR = (noise3(vObjPos * 46.0) - 0.5) * 0.05;
        roughnessFactor = clamp(roughnessFactor + (0.5 - aoWear.b) * 0.22 + (1.0 - vVertexAo) * 0.12 + microR, 0.38, 0.74);
        `
            : isCloth
              ? 'roughnessFactor = clamp(roughnessFactor + (1.0 - vVertexAo) * 0.12, 0.58, 0.84);'
              : 'roughnessFactor = clamp(roughnessFactor + (1.0 - vVertexAo) * 0.14, 0.56, 0.88);'
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `${
          isBody
            ? `
        vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        mapN.xy *= normalScale;
        float mWeight = clamp(dot(vW_A, uMusclesA) + dot(vW_B.xyz, uMusclesB.xyz), 0.0, 1.0);
        float mStrength = mix(0.10, 1.15, mWeight);
        vec3 mN = texture2D( uNormalMuscle, vNormalMapUv ).xyz * 2.0 - 1.0;
        mapN.xy += mN.xy * mStrength;
        normal = normalize( tbn * mapN );
        `
            : '#include <normal_fragment_maps>'
        }`,
      )
      .replace(
        '#include <dithering_fragment>',
        `
        // 대리석 표면 아래로 옅게 스미는 따뜻한 빛(귀, 손가락, 천 끝 반투명 감각)
        vec3 viewDirW = normalize(cameraPosition - vWorldPosCustom);
        vec3 keyDirW = normalize(vec3(-0.62, 0.72, 0.42));
        float rimWrap = pow(1.0 - abs(dot(normalize(vWorldNormCustom), viewDirW)), 2.4);
        float backTrans = pow(clamp(dot(viewDirW, -keyDirW) * 0.5 + 0.5, 0.0, 1.0), 2.2);
        float sssMask = rimWrap * (0.35 + 0.65 * backTrans) * smoothstep(0.25, 0.9, vVertexAo);
        vec3 sssCol = mix(vec3(1.0, 0.90, 0.76), vec3(0.84, 0.60, 0.45), uThemeDark);
        gl_FragColor.rgb += sssCol * sssMask * mix(0.10, 0.065, uThemeDark);
        #include <dithering_fragment>`,
      );
  };

  return mat;
}
