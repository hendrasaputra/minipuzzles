import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * The shelf-icon look for game boards (docs/art/ICON_STYLE.md): satin ceramic, moss, honey wood and brass,
 * rounded edges, soft light and small generated textures. Everything here is made in code; there are no image files.
 */
export type Finish = 'ceramic' | 'matte' | 'moss' | 'wood' | 'metal' | 'gloss' | 'glow';

/** Greyscale noise multiplied into a material's colour. Each texture spans one board square. */
function noiseTexture(size: number, paint: (g: CanvasRenderingContext2D, rand: () => number) => void) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  paint(g, rand);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return texture;
}
const textures: Partial<Record<Finish, THREE.Texture>> = {};
function textureFor(finish: Finish) {
  if (finish === 'ceramic') return textures.ceramic ??= noiseTexture(128, (g, r) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i++) { const v = 228 + r() * 27; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * 128, r() * 128, 1.5, 1.5); }
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(120,95,70,${.12 + r() * .15})`; g.beginPath(); g.arc(r() * 128, r() * 128, .6 + r() * .8, 0, 7); g.fill(); }
  });
  if (finish === 'moss') return textures.moss ??= noiseTexture(128, (g, r) => {
    g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 2600; i++) { const v = 170 + r() * 85; g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.arc(r() * 128, r() * 128, .5 + r() * 1.6, 0, 7); g.fill(); }
  });
  if (finish === 'wood') return textures.wood ??= noiseTexture(256, (g, r) => {
    g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 2 + r() * 5) { const v = 200 + r() * 45; g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = .6 + r() * 1.6; g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= 256; x += 32) g.lineTo(x, y + Math.sin(x / 40 + y) * 1.5); g.stroke(); }
  });
  return undefined;
}

const materials = new Map<string, THREE.MeshStandardMaterial>();
/** One shared material per colour and finish. */
export function ceramicMaterial(color: string, finish: Finish = 'ceramic') {
  const key = `${color}|${finish}`;
  let material = materials.get(key);
  if (material) return material;
  const map = textureFor(finish);
  const base = { color, map: map ?? null };
  material = finish === 'metal' ? new THREE.MeshStandardMaterial({ ...base, metalness: .85, roughness: .32 })
    : finish === 'gloss' ? new THREE.MeshStandardMaterial({ ...base, roughness: .14 })
    : finish === 'glow' ? new THREE.MeshStandardMaterial({ ...base, roughness: .4, emissive: color, emissiveIntensity: .75 })
    : finish === 'moss' ? new THREE.MeshStandardMaterial({ ...base, roughness: .95, bumpMap: map, bumpScale: 1.2 })
    : finish === 'wood' ? new THREE.MeshStandardMaterial({ ...base, roughness: .62 })
    : finish === 'matte' ? new THREE.MeshStandardMaterial({ ...base, roughness: .9 })
    : new THREE.MeshStandardMaterial({ ...base, roughness: .5 });
  material.userData.shared = true; // MiniScene.clear() must not dispose it.
  materials.set(key, material);
  return material;
}

const boxes = new Map<string, THREE.BufferGeometry>();
/** A rounded box of the given size, cached. Texture coordinates follow world size, so grain stays even on long walls. */
export function roundedBox(w: number, h: number, d: number, radius = .07) {
  const key = [w, h, d, radius].map(n => n.toFixed(3)).join(',');
  let geometry = boxes.get(key);
  if (geometry) return geometry;
  const r = Math.max(.001, Math.min(radius, Math.min(w, h, d) / 2 - .001));
  geometry = new RoundedBoxGeometry(w, h, d, r > .05 ? 3 : 2, r);
  const p = geometry.getAttribute('position'), n = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ay >= ax && ay >= az) uv.setXY(i, p.getX(i), p.getZ(i));
    else if (ax >= az) uv.setXY(i, p.getZ(i), p.getY(i));
    else uv.setXY(i, p.getX(i), p.getY(i));
  }
  geometry.userData.shared = true;
  boxes.set(key, geometry);
  return geometry;
}

/**
 * A flat 9-slice plane for contact shadows: the footprint is w×d and the soft edge is always `margin` wide,
 * so long walls get the same narrow blur as small pieces instead of a haze that grows with their length.
 */
export function contactGeometry(w: number, d: number, margin: number) {
  const geometry = new THREE.PlaneGeometry(1, 1, 3, 3), uv = geometry.getAttribute('uv'), us = [0, .22, .78, 1];
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) uv.setXY(row * 4 + col, us[col], 1 - us[row]);
  return resizeContact(geometry, w, d, margin);
}
/** Moves a contact plane's 16 corners to a new footprint in place, so a moving piece's shadow can change size every frame. */
export function resizeContact(geometry: THREE.BufferGeometry, w: number, d: number, margin: number) {
  const p = geometry.getAttribute('position');
  const xs = [-w / 2 - margin, -w / 2, w / 2, w / 2 + margin], ys = [d / 2 + margin, d / 2, -d / 2, -d / 2 - margin];
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) p.setXY(row * 4 + col, xs[col], ys[row]);
  p.needsUpdate = true; geometry.computeBoundingSphere();
  return geometry;
}

/** Soft dark halo under raised shapes, standing in for ambient occlusion at almost no cost. */
let contactTexture: THREE.Texture | undefined;
export function contactMaterial(opacity: number) {
  contactTexture ??= (() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d')!;
    // alphaMap reads the green channel: white is the shadow, black is clear.
    g.fillStyle = '#000'; g.fillRect(0, 0, 64, 64); g.filter = 'blur(7px)'; g.fillStyle = '#fff'; g.fillRect(14, 14, 36, 36);
    const texture = new THREE.CanvasTexture(canvas); return texture;
  })();
  return new THREE.MeshBasicMaterial({ color: '#3b2a1a', alphaMap: contactTexture, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
}

/** Additive radial glow for light sources (beams, lit crystals, fire), a cheap stand-in for bloom. */
let glowTexture: THREE.Texture | undefined;
export function glowMaterial(color: string, opacity = .5) {
  glowTexture ??= (() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d')!, gradient = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, '#fff'); gradient.addColorStop(.35, 'rgba(255,255,255,.45)'); gradient.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gradient; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  })();
  return new THREE.SpriteMaterial({ map: glowTexture, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
}

/** Where the sun sits relative to the board centre: upper left of the default view, about 45° up, like the icons. */
export const SUN_OFFSET = new THREE.Vector3(-7, 10, 6);

/**
 * The one light rig for every ceramic board: a warm low sun with blurred (VSM) shadows, a cool sky and a warm
 * ground bounce, and soft studio reflections. Warm light with cooler shade is what makes it read as daylight.
 */
export function ceramicLighting(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.VSMShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = .96;
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
  scene.environmentIntensity = .3;
  const sky = new THREE.HemisphereLight('#e9eefb', '#d9b38c', .6);
  const sun = new THREE.DirectionalLight('#ffe4bf', 3.9);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -.0006; sun.shadow.normalBias = .02; sun.shadow.radius = 8; sun.shadow.blurSamples = 16;
  scene.add(sky, sun, sun.target);
  return { sun, sky };
}
