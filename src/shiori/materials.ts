import * as THREE from 'three';

// Hard 3-step light ramp: the cel-shaded look of the club art.
function makeToonRamp(steps = [160, 222, 255]): THREE.DataTexture {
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

// Palette read from the three reference images.
export const palette = {
  skin: 0xfdeee6,
  hair: 0xd2d3da,
  hairDark: 0x4b4b57,
  blouse: 0xfbfbfa,
  collar: 0xb9bac0,
  black: 0x2a2a31,
  bowInset: 0x4d4e57,
  corset: 0x2f2928,
  gold: 0xd09a2c,
  skirt: 0x333c39,
  skirtDeep: 0x262a2b,
  underskirt: 0xf1f1f5,
  tights: 0x2b2630,
  boots: 0x27222f,
  bootTrim: 0x5b43a6,
  steel: 0xb9bac0,
  bead: 0xd4222b,
  bookCover: 0x35564c,
  bookSpine: 0x5a2b2a,
  pages: 0xf3ead6,
  outline: 0x1b1b20,
};

export const mat = {
  // The face stays almost flat, as in anime shading: no dark band on the cheeks.
  skin: new THREE.MeshToonMaterial({ color: palette.skin, gradientMap: makeToonRamp([236, 255, 255]) }),
  hair: toon(palette.hair, { side: THREE.DoubleSide }),
  hairDark: toon(palette.hairDark, { side: THREE.DoubleSide }),
  blouse: toon(palette.blouse),
  collar: toon(palette.collar, { side: THREE.DoubleSide }),
  black: toon(palette.black),
  bowInset: toon(palette.bowInset),
  corset: toon(palette.corset),
  gold: toon(palette.gold),
  skirt: toon(palette.skirt, { side: THREE.DoubleSide }),
  skirtDeep: toon(palette.skirtDeep, { side: THREE.DoubleSide }),
  underskirt: toon(palette.underskirt, { side: THREE.DoubleSide }),
  tights: toon(palette.tights),
  boots: toon(palette.boots),
  bootTrim: toon(palette.bootTrim),
  steel: toon(palette.steel),
  bead: toon(palette.bead, { emissive: 0x400000 }),
  bookCover: toon(palette.bookCover),
  bookSpine: toon(palette.bookSpine),
  pages: toon(palette.pages),
};

// Inverted-hull outline: a back-face copy pushed out along normals.
// The push happens in view space, so the line width is in metres
// and stays the same on parts that use a non-uniform scale.
const outlineMaterials = new Map<number, THREE.ShaderMaterial>();
function outlineMaterial(width: number) {
  let m = outlineMaterials.get(width);
  if (!m) {
    m = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { width: { value: width }, color: { value: new THREE.Color(palette.outline) } },
      // Uses three's skinning chunks, so the same outline works on skinned cloth and hair.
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
          mv.xyz += normalize(normalMatrix * objectNormal) * width;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 color;
        void main() {
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    outlineMaterials.set(width, m);
  }
  return m;
}

export function addOutline(mesh: THREE.Mesh, width = 0.004) {
  const hull =
    mesh instanceof THREE.SkinnedMesh
      ? new THREE.SkinnedMesh(mesh.geometry, outlineMaterial(width))
      : new THREE.Mesh(mesh.geometry, outlineMaterial(width));
  hull.name = `${mesh.name}-outline`;
  hull.userData.isOutline = true;
  mesh.add(hull);
  return mesh;
}
