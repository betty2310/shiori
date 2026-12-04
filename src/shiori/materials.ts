import * as THREE from 'three';

// Soft-crisp 3-step light ramp for general cel-shaded accents.
function makeToonRamp(steps = [168, 226, 255]): THREE.DataTexture {
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

const ramp = makeToonRamp();

export function toon(color: THREE.ColorRepresentation, opts: Partial<THREE.MeshToonMaterialParameters> = {}) {
  return new THREE.MeshToonMaterial({ color, gradientMap: ramp, ...opts });
}

// Palette tuned directly from refs/comic.png, refs/fullbody.png, refs/poster.png.
export const palette = {
  skin: 0xfff1e9,
  skinShadow: 0xf1d2ca,
  hair: 0xd9dce4,
  hairLight: 0xe8eaf1,
  hairShadow: 0xaeb2c2,
  hairDark: 0x454652,
  hairDarkDeep: 0x2d2e38,
  blouse: 0xfdfcfe,
  blouseShadow: 0xdce0ec,
  collar: 0xbec0c8,
  black: 0x26252e,
  bowInset: 0x454652,
  corset: 0x2b2527,
  gold: 0xd8a234,
  skirt: 0x2f3835,
  skirtDeep: 0x212528,
  underskirt: 0xf6f6fa,
  underskirtShadow: 0xd3d7e4,
  tights: 0x292430,
  boots: 0x221d2b,
  bootTrim: 0x6248b2,
  steel: 0xc2c5cf,
  bead: 0xd6222c,
  bookCover: 0x2f5348,
  bookSpine: 0x5c2928,
  pages: 0xf4ebd7,
  outline: 0x1e1a20,
};

/**
 * Custom anime cel-shaded hair shader with:
 *  - crisp multi-band platinum-silver cel shading,
 *  - subtle crown-to-tip tonal depth,
 *  - soft anime angel-ring hair specular highlight,
 *  - subtle rim lift on silhouette edges,
 *  - full Three.js skinning support (works on both static hair and skinned braid).
 */
function makeAnimeHairMaterial(opts: {
  lit: number;
  mid: number;
  shadow: number;
  specColor: number;
  specStrength: number;
  rimColor: number;
  rimStrength: number;
  tipDarken?: number;
  side?: THREE.Side;
}) {
  return new THREE.ShaderMaterial({
    side: opts.side ?? THREE.FrontSide,
    uniforms: {
      uLit: { value: new THREE.Color(opts.lit) },
      uMid: { value: new THREE.Color(opts.mid) },
      uShadow: { value: new THREE.Color(opts.shadow) },
      uSpecColor: { value: new THREE.Color(opts.specColor) },
      uSpecStrength: { value: opts.specStrength },
      uRimColor: { value: new THREE.Color(opts.rimColor) },
      uRimStrength: { value: opts.rimStrength },
      uTipDarken: { value: opts.tipDarken ?? 0.08 },
      uLightDir: { value: new THREE.Vector3(-1.6, 2.6, 3.0).normalize() },
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec2 vUvHair;
      varying float vLocalY;
      #include <common>
      #include <skinning_pars_vertex>
      void main() {
        vUvHair = uv;
        vLocalY = position.y;
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uLit;
      uniform vec3 uMid;
      uniform vec3 uShadow;
      uniform vec3 uSpecColor;
      uniform float uSpecStrength;
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      uniform float uTipDarken;
      uniform vec3 uLightDir;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec2 vUvHair;
      varying float vLocalY;

      void main() {
        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 L = normalize(uLightDir);
        vec3 V = normalize(vViewDir);

        float ndl = dot(N, L);
        float band1 = smoothstep(-0.14, 0.02, ndl);
        float band2 = smoothstep(0.36, 0.52, ndl);
        vec3 col = mix(uShadow, uMid, band1);
        col = mix(col, uLit, band2);

        float tipFactor = clamp(1.0 - (vLocalY + 0.14) / 0.30, 0.0, 1.0);
        col = mix(col, col * (1.0 - uTipDarken), tipFactor * 0.85);

        vec3 H = normalize(L + vec3(0.0, 0.32, 0.94));
        float specDot = max(dot(N, H), 0.0);
        float haloMask = smoothstep(-0.04, 0.06, vLocalY) * (1.0 - smoothstep(0.11, 0.16, vLocalY));
        float spec = smoothstep(0.76, 0.86, specDot) * haloMask * band1;
        col = mix(col, uSpecColor, spec * uSpecStrength);

        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0);
        float rim = smoothstep(0.45, 0.78, fresnel) * smoothstep(-0.2, 0.4, N.y + 0.35);
        col = mix(col, uRimColor, rim * uRimStrength);

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Custom anime cel cloth & leather shader (supports skinning for skirts!).
 * Gives crisp fold shadows, subtle top/waist AO occlusion via UV.y, and optional fabric/leather sheen.
 */
function makeAnimeClothMaterial(opts: {
  lit: number;
  mid: number;
  shadow: number;
  rimColor?: number;
  rimStrength?: number;
  sheenColor?: number;
  sheenStrength?: number;
  sheenPower?: number;
  topShadow?: number; // subtle waist/collar shadow near UV.y = 0
  side?: THREE.Side;
}) {
  return new THREE.ShaderMaterial({
    side: opts.side ?? THREE.FrontSide,
    uniforms: {
      uLit: { value: new THREE.Color(opts.lit) },
      uMid: { value: new THREE.Color(opts.mid) },
      uShadow: { value: new THREE.Color(opts.shadow) },
      uRimColor: { value: new THREE.Color(opts.rimColor ?? opts.lit) },
      uRimStrength: { value: opts.rimStrength ?? 0.12 },
      uSheenColor: { value: new THREE.Color(opts.sheenColor ?? 0xffffff) },
      uSheenStrength: { value: opts.sheenStrength ?? 0.0 },
      uSheenPower: { value: opts.sheenPower ?? 18.0 },
      uTopShadow: { value: opts.topShadow ?? 0.0 },
      uLightDir: { value: new THREE.Vector3(-1.6, 2.6, 3.0).normalize() },
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec2 vClothUv;
      #include <common>
      #include <skinning_pars_vertex>
      void main() {
        vClothUv = uv;
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uLit;
      uniform vec3 uMid;
      uniform vec3 uShadow;
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      uniform vec3 uSheenColor;
      uniform float uSheenStrength;
      uniform float uSheenPower;
      uniform float uTopShadow;
      uniform vec3 uLightDir;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec2 vClothUv;

      void main() {
        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 L = normalize(uLightDir);
        vec3 V = normalize(vViewDir);

        float ndl = dot(N, L);
        // Slightly crisp anime cloth shading so pleats & drapery folds read clearly
        float b1 = smoothstep(-0.08, 0.10, ndl);
        float b2 = smoothstep(0.32, 0.50, ndl);
        vec3 col = mix(uShadow, uMid, b1);
        col = mix(col, uLit, b2);

        // Subtle occlusion right beneath waist/corset/layers (vClothUv.y near 0)
        if (uTopShadow > 0.001) {
          float ao = 1.0 - smoothstep(0.0, 0.24, vClothUv.y);
          col = mix(col, uShadow * 0.92, ao * uTopShadow);
        }

        // Optional glossy anime specular (boots, satin bow, corset sheen)
        if (uSheenStrength > 0.001) {
          vec3 H = normalize(L + V);
          float spec = smoothstep(0.65, 0.78, pow(max(dot(N, H), 0.0), uSheenPower));
          col = mix(col, uSheenColor, spec * uSheenStrength);
        }

        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0);
        float rim = smoothstep(0.50, 0.82, fresnel);
        col = mix(col, uRimColor, rim * uRimStrength);

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

export const mat = {
  // Smooth luminous anime face/skin shading with soft cheek falloff.
  skin: new THREE.MeshToonMaterial({ color: palette.skin, gradientMap: makeToonRamp([240, 255, 255]) }),
  skinShadow: new THREE.MeshToonMaterial({ color: palette.skinShadow, gradientMap: makeToonRamp([232, 250, 255]) }),
  hair: makeAnimeHairMaterial({
    lit: palette.hairLight,
    mid: palette.hair,
    shadow: palette.hairShadow,
    specColor: 0xf7f8fc,
    specStrength: 0.42,
    rimColor: 0xf2f4fa,
    rimStrength: 0.22,
    tipDarken: 0.09,
    side: THREE.DoubleSide,
  }),
  hairLock: makeAnimeHairMaterial({
    lit: 0xebedf4,
    mid: 0xd8dbe4,
    shadow: 0xb1b5c5,
    specColor: 0xffffff,
    specStrength: 0.48,
    rimColor: 0xf4f6fc,
    rimStrength: 0.24,
    tipDarken: 0.07,
    side: THREE.FrontSide,
  }),
  hairDark: makeAnimeHairMaterial({
    lit: 0x676978,
    mid: 0x484a56,
    shadow: 0x31323c,
    specColor: 0x8c8fa1,
    specStrength: 0.25,
    rimColor: 0x76798a,
    rimStrength: 0.16,
    tipDarken: 0.12,
    side: THREE.DoubleSide,
  }),
  hairDarkDeep: toon(palette.hairDarkDeep, { side: THREE.DoubleSide }),

  // Upgraded anime cel cloth materials (blouse, pleated underskirt, gothic layered skirt, corset, bow, boots)
  blouse: makeAnimeClothMaterial({
    lit: 0xffffff,
    mid: 0xf5f6fb,
    shadow: 0xd2d8e8,
    rimColor: 0xffffff,
    rimStrength: 0.14,
    side: THREE.DoubleSide,
  }),
  collar: makeAnimeClothMaterial({
    lit: 0xc9cbd4,
    mid: 0xb3b6c2,
    shadow: 0x8a8d9c,
    rimStrength: 0.12,
    side: THREE.DoubleSide,
  }),
  black: makeAnimeClothMaterial({
    lit: 0x3b3b46,
    mid: 0x292932,
    shadow: 0x1a1a22,
    sheenColor: 0x6c6d80,
    sheenStrength: 0.18,
    sheenPower: 12,
    side: THREE.DoubleSide,
  }),
  bowInset: makeAnimeClothMaterial({
    lit: 0x585a68,
    mid: 0x434552,
    shadow: 0x2d2e38,
    sheenColor: 0x828599,
    sheenStrength: 0.16,
    sheenPower: 14,
    side: THREE.DoubleSide,
  }),
  corset: makeAnimeClothMaterial({
    lit: 0x3b3336,
    mid: 0x2b2527,
    shadow: 0x1c1719,
    sheenColor: 0x6e6066,
    sheenStrength: 0.16,
    sheenPower: 16,
  }),
  gold: makeAnimeClothMaterial({
    lit: 0xf5cc62,
    mid: 0xd8a234,
    shadow: 0x996a18,
    sheenColor: 0xfff6d2,
    sheenStrength: 0.55,
    sheenPower: 20,
  }),
  skirt: makeAnimeClothMaterial({
    lit: 0x3f4c48,
    mid: 0x2f3835,
    shadow: 0x1f2624,
    rimColor: 0x5a6b66,
    rimStrength: 0.16,
    topShadow: 0.45,
    side: THREE.DoubleSide,
  }),
  skirtDeep: makeAnimeClothMaterial({
    lit: 0x30363a,
    mid: 0x23282b,
    shadow: 0x16191c,
    rimColor: 0x4a5258,
    rimStrength: 0.14,
    topShadow: 0.55,
    side: THREE.DoubleSide,
  }),
  underskirt: makeAnimeClothMaterial({
    lit: 0xfefeff,
    mid: 0xebedf5,
    shadow: 0xc1c7da,
    rimColor: 0xffffff,
    rimStrength: 0.10,
    topShadow: 0.58,
    side: THREE.DoubleSide,
  }),
  tights: toon(palette.tights),
  boots: makeAnimeClothMaterial({
    lit: 0x362d45,
    mid: 0x231d2e,
    shadow: 0x14101c,
    sheenColor: 0x907ec2,
    sheenStrength: 0.42,
    sheenPower: 14,
    rimColor: 0x6f58ad,
    rimStrength: 0.22,
  }),
  bootTrim: toon(palette.bootTrim),
  steel: toon(palette.steel),
  bead: makeAnimeClothMaterial({
    lit: 0xf03842,
    mid: 0xd4222c,
    shadow: 0x8a0d16,
    sheenColor: 0xffd2d6,
    sheenStrength: 0.65,
    sheenPower: 18,
  }),
  bookCover: toon(palette.bookCover),
  bookSpine: toon(palette.bookSpine),
  pages: toon(palette.pages),
};

// Inverted-hull outline: a back-face copy pushed out along normals in view space.
const outlineMaterials = new Map<string, THREE.ShaderMaterial>();
function outlineMaterial(width: number, colorHex = palette.outline) {
  const key = `${width.toFixed(5)}_${colorHex}`;
  let m = outlineMaterials.get(key);
  if (!m) {
    m = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { width: { value: width }, color: { value: new THREE.Color(colorHex) } },
      vertexShader: `
        uniform float width;
        #include <common>
        #include <skinning_pars_vertex>
        void main() {
          #include <beginnormal_vertex>
          #include <skinbase_vertex>
          #include <skinnormal_vertex>
          #include <begin_vertex>
          #include <skinning_vertex>
          vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
          vec3 vn = normalize(normalMatrix * objectNormal);
          mv.xyz += vn * width;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 color;
        void main() {
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    outlineMaterials.set(key, m);
  }
  return m;
}

export function addOutline(mesh: THREE.Mesh, width = 0.0032, colorHex = palette.outline) {
  const hull =
    mesh instanceof THREE.SkinnedMesh
      ? new THREE.SkinnedMesh(mesh.geometry, outlineMaterial(width, colorHex))
      : new THREE.Mesh(mesh.geometry, outlineMaterial(width, colorHex));
  hull.name = `${mesh.name}-outline`;
  hull.userData.isOutline = true;
  mesh.add(hull);
  return mesh;
}
