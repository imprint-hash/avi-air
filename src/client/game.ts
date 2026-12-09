import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { connectRealtime, navigateTo } from '@devvit/web/client';
import {
  BUILD_RINGS,
  ITEMS,
  PAD,
  PAD_Y,
  SKIES,
  SKY_MESSAGES,
  SPRINT_RINGS,
  cleanName,
  courseName,
  type BoardRow,
  type CourseDef,
  type FinishResponse,
  type InitResponse,
  type LiveMsg,
  type LobbyResponse,
  type Profile,
  type PublishResponse,
  type RunInfo,
  type RunKind,
  type ShopResponse,
  type Sky,
  type Twist,
  type VoteResponse,
  type World,
} from '../shared/api';

// ---------- tiny helpers ----------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);
let seedState = 1;
const seeded = (s: number) => { seedState = s % 2147483647 || 1; };
const rnd = (a = 0, b = 1) => a + ((seedState = (seedState * 16807) % 2147483647) / 2147483647) * (b - a);
const fmt = (ms: number) => (ms / 1000).toFixed(1) + 's';
const ord = (n: number) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// ---------- state from server ----------
const emptyRun = (): RunInfo => ({ ranked: false, myBest: null, board: [], ghosts: [], pilots: 0 });
let init: InitResponse = {
  type: 'init', postId: '', username: null, avatar: null, day: 1, sky: 'clear', streak: 0, notes: [],
  votes: { clear: 0, golden: 0, storm: 0 }, myVote: null, channel: '', start: 'full', runs: { full: emptyRun(), sprint: emptyRun() },
  custom: null, profile: { coins: 0, own: ['paint-red', 'pet-none'], paint: 'paint-red', pet: 'pet-none' },
};
let run: RunKind = 'full';
let draft: CourseDef | null = null; // the course being built
let testing = false; // flying the draft from the builder
const R = (): RunInfo => (testing ? emptyRun() : (init.runs[run] ??= emptyRun()));
async function api<T>(path: string, body?: unknown): Promise<T | null> {
  try {
    const r = await fetch(`/api/${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch { return null; }
}

// ---------- renderer / scene ----------
const canvas = $<HTMLCanvasElement>('bg');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 3000);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

type Look = { name: string; fog: number; fogNear: number; fogFar: number; hemi: [number, number, number]; sun: [number, number]; sunDir: [number, number, number]; ring: number; cloud: [number, number]; env: number };
const LOOKS: Record<Sky, Look> = {
  clear: { name: 'Clear day', fog: 0xc9dcef, fogNear: 180, fogFar: 1100, hemi: [0xdfeeff, 0x7a8a6a, 0.6], sun: [0xfff3e0, 2.6], sunDir: [0.5, 1, 0.35], ring: 0xffc24a, cloud: [0xffffff, 0xb9c6d8], env: 0.9 },
  golden: { name: 'Golden hour', fog: 0xe9c9a2, fogNear: 150, fogFar: 950, hemi: [0xffe2c0, 0x6a5a6a, 0.55], sun: [0xffc58a, 2.8], sunDir: [-0.7, 0.45, -0.6], ring: 0xffd27a, cloud: [0xfff0dc, 0xc9a08a], env: 0.9 },
  storm: { name: 'Stormy', fog: 0x8e99a6, fogNear: 70, fogFar: 650, hemi: [0xc9d4e2, 0x3a4048, 0.8], sun: [0xdfe8ff, 1.1], sunDir: [0.2, 1, 0.2], ring: 0x8fe8ff, cloud: [0xdde3ea, 0x6b7380], env: 0.7 },
};

const VALLEY: Look = { name: 'Snow Valley', fog: 0xbdb6cc, fogNear: 160, fogFar: 1400, hemi: [0xf1ecf8, 0x606a86, 0.85], sun: [0xffd8c4, 2.1], sunDir: [-0.5, 0.32, -0.8], ring: 0xffc24a, cloud: [0xfff0f6, 0xb9a3c0], env: 0.8 };
let world: World = (() => { try { return localStorage.getItem('avi-world') === 'valley' ? 'valley' : 'islands'; } catch { return 'islands'; } })();
const lookNow = (): Look => (world === 'valley' ? VALLEY : LOOKS[init.sky]);
const deco = new THREE.Group(); // everything that changes between worlds
scene.add(deco);

const sunLight = new THREE.DirectionalLight(0xffffff, 2);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
sunLight.shadow.bias = -0.0005;
Object.assign(sunLight.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, far: 400 });
scene.add(sunLight, sunLight.target);
const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
scene.add(hemi);
let rain: THREE.Points | null = null;
let flashT = 0;

let snowing = false;
function flakeTex() {
  const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c);
}
function applyLook() {
  const L = lookNow(); const file = world === 'valley' ? 'valley' : init.sky;
  rain = null; snowing = false;
  scene.fog = new THREE.Fog(L.fog, L.fogNear, L.fogFar);
  scene.background = new THREE.Color(L.fog);
  hemi.color.set(L.hemi[0]); hemi.groundColor.set(L.hemi[1]); hemi.intensity = L.hemi[2];
  sunLight.color.set(L.sun[0]); sunLight.intensity = L.sun[1];
  return new Promise<void>((res) => {
    new THREE.TextureLoader().load(`/models/sky_${file}.jpg`, (t) => {
      t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
      scene.background = t;
      const pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromEquirectangular(t).texture; scene.environmentIntensity = L.env;
      pm.dispose(); res();
    }, undefined, () => res());
    window.setTimeout(res, 4000);
  }).then(() => {
    if (world === 'valley' || init.sky === 'storm') {
      snowing = world === 'valley';
      const pts: number[] = []; for (let i = 0; i < 2500; i++) pts.push(rnd(-60, 60), rnd(-30, 40), rnd(-60, 30));
      const gs = new THREE.BufferGeometry(); gs.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      rain = new THREE.Points(gs, new THREE.PointsMaterial(snowing ? { color: 0xffffff, size: 0.42, transparent: true, opacity: 0.95, depthWrite: false, map: flakeTex() } : { color: 0xdfe8ff, size: 0.14, transparent: true, opacity: 0.55 }));
      deco.add(rain);
    }
  });
}

// soft painted cloud billboards (canvas, no files)
function cloudTexture(top: number, bottom: number, seed: number) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d')!;
  seeded(seed);
  const ct = new THREE.Color(top), cb = new THREE.Color(bottom);
  for (let i = 0; i < 26; i++) {
    const x = rnd(90, 422), y = rnd(110, 170) - Math.sin(((x - 90) / 332) * Math.PI) * 50, r = rnd(38, 80);
    const k = Math.min(1, Math.max(0, (y - 60) / 140));
    const col = ct.clone().lerp(cb, k * 0.8);
    const gr = g.createRadialGradient(x, y - r * 0.3, r * 0.1, x, y, r);
    gr.addColorStop(0, `rgba(${col.r * 255 | 0},${col.g * 255 | 0},${col.b * 255 | 0},0.95)`);
    gr.addColorStop(0.6, `rgba(${col.r * 255 | 0},${col.g * 255 | 0},${col.b * 255 | 0},0.6)`);
    gr.addColorStop(1, `rgba(${col.r * 255 | 0},${col.g * 255 | 0},${col.b * 255 | 0},0)`);
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---------- the day's course ----------
const COURSE_PTS = 17;
let curve: THREE.CatmullRomCurve3;
let totalLen = 1;
// `off` = beyond the finish line of a sprint: hidden and skipped
type Ring = { u: number; x: number; y: number; obj: THREE.Object3D; done: boolean; hit: boolean; off: boolean };
type Star = { u: number; x: number; y: number; obj: THREE.Object3D; got: boolean; off: boolean };
type Rock = { u: number; x: number; y: number; ax: number; ay: number; w: number; ph: number; r: number; obj: THREE.Object3D; done: boolean; off: boolean };
let endU = 1; // where this run's finish line is along the course
const nRings = () => rings.filter((r) => !r.off).length;
const rings: Ring[] = [];
const stars: Star[] = [];
const rocks: Rock[] = [];
const UP = new THREE.Vector3(0, 1, 0);

function frameAt(u: number) {
  const p = curve.getPointAt(u); const t = curve.getTangentAt(u);
  const right = new THREE.Vector3().crossVectors(t, UP).normalize();
  const up = new THREE.Vector3().crossVectors(right, t).normalize();
  return { p, t, right, up };
}
function offsetPoint(u: number, x: number, y: number) {
  const f = frameAt(u); return f.p.clone().addScaledVector(f.right, x).addScaledVector(f.up, y);
}

const TWIST_AMP: Record<Twist, number> = { calm: 0.4, wavy: 0.8, wild: 1.2 };
function buildCourse(day: number, n = COURSE_PTS, amp = 1) {
  seeded(day * 7919 + 17);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const z = -i * 80;
    const x = i < 2 ? 0 : Math.sin(i * 0.95 + rnd(0, 1.5)) * rnd(22, 42) * amp;
    const y = i < 2 ? 0 : Math.cos(i * 0.75 + rnd(0, 2)) * rnd(10, 22) * amp;
    pts.push(new THREE.Vector3(x, y, z));
  }
  curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  totalLen = curve.getLength();
}

// ---------- models ----------
const loader = new GLTFLoader();
const load = (name: string) => new Promise<THREE.Group>((res, rej) => loader.load(`/models/${name}.glb`, (g) => res(g.scene), undefined, rej));
const models: Record<string, THREE.Group> = {};
const ISLANDS = ['island_snow', 'island_jungle', 'island_neon', 'island_blossom', 'island_desert'];

async function loadModels() {
  const names = ['plane', 'ring', 'star', 'boulder', ...ISLANDS];
  const got = await Promise.all(names.map(load));
  names.forEach((n, i) => {
    const m = got[i]!;
    m.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = n === 'plane' || n === 'boulder'; o.receiveShadow = n !== 'ring'; } });
    models[n] = m;
  });
}

const RING_R = 3.9; // fly within this of the ring centre
function addRing(u: number, x: number, y: number) {
  const L = lookNow();
  const obj = models.ring!.clone(true);
  obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = new THREE.MeshStandardMaterial({ color: L.ring, emissive: L.ring, emissiveIntensity: 0.35, metalness: 0.85, roughness: 0.25 }); } });
  obj.position.copy(offsetPoint(u, x, y));
  obj.lookAt(obj.position.clone().add(frameAt(u).t));
  scene.add(obj); rings.push({ u, x, y, obj, done: false, hit: false, off: false });
  for (let s = 1; s <= 3; s++) {
    const su = u - s * 0.008, sx = x * (1 - s * 0.15), sy = y * (1 - s * 0.15);
    const st = models.star!.clone(true); st.position.copy(offsetPoint(su, sx, sy)); scene.add(st);
    stars.push({ u: su, x: sx, y: sy, obj: st, got: false, off: false });
  }
}
function addRock(u: number, x: number, y: number, ax: number, ay: number, r: number) {
  const rock: Rock = { u, x, y, ax, ay, w: rnd(0.8, 1.8), ph: rnd(0, 6), r, obj: models.boulder!.clone(true), done: false, off: false };
  rock.obj.scale.setScalar(r); rock.obj.rotation.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
  scene.add(rock.obj); rocks.push(rock);
}
function clearCourse() {
  [...rings, ...stars, ...rocks].forEach((o) => scene.remove(o.obj));
  rings.length = 0; stars.length = 0; rocks.length = 0;
}
function populateCourse() {
  seeded(init.day * 104729 + 3);
  const NR = 14;
  for (let i = 0; i < NR; i++) {
    const u = 0.07 + i * (0.88 / NR) + rnd(-0.008, 0.008);
    addRing(u, rnd(-9, 9), rnd(-6, 6));
    // rocks guard the gap between this ring and the next; later rings get more and they move
    const nRocks = i < 2 ? 1 : i < 6 ? 2 : 3;
    for (let k = 0; k < nRocks; k++) {
      const ru = u + (0.88 / NR) * rnd(0.35, 0.8);
      const ang = rnd(0, Math.PI * 2), d = rnd(0, 7);
      const moving = i >= 4 && rnd() < 0.55;
      addRock(ru, Math.cos(ang) * d, Math.sin(ang) * d * 0.7, moving ? rnd(3, 7) : 0, moving ? rnd(0, 3) : 0, rnd(0.8, 1.25));
    }
  }
}
// a player-made course: rings and rocks sit on a 3x3 pad, rocks guard the gap after each ring
const cellXY = (c: number) => [PAD[c % 3]!, PAD_Y[Math.floor(c / 3)]!] as const;
function populateCustom(d: CourseDef) {
  seeded(d.seed + 5);
  const N = BUILD_RINGS, gap = 0.86 / N;
  d.rings.forEach((cell, i) => {
    const u = 0.08 + i * gap; const [x, y] = cellXY(cell);
    addRing(u, x, y);
    (d.rocks[i] ?? []).forEach((rc, j) => { const [rx, ry] = cellXY(rc); addRock(u + gap * (0.5 + j * 0.08), rx, ry, 0, 0, 1.05); });
  });
}

function buildIslands(L: Look) {
  seeded(init.day * 977 + 11);
  for (let i = 0; i < 18; i++) {
    const u = (i + 0.5) / 18, side = i % 2 ? 1 : -1;
    const f = frameAt(u);
    const isl = models[ISLANDS[(i + init.day) % ISLANDS.length]!]!.clone(true);
    isl.scale.setScalar(rnd(1.2, 2.2));
    isl.position.copy(f.p).addScaledVector(f.right, side * rnd(38, 75)).add(new THREE.Vector3(0, rnd(-30, -10), 0));
    isl.rotation.y = rnd(0, Math.PI * 2);
    deco.add(isl);
  }
  for (let i = 0; i < 12; i++) {
    const isl = models[ISLANDS[i % ISLANDS.length]!]!.clone(true);
    isl.scale.setScalar(rnd(3, 5));
    isl.position.set(rnd(-500, 500), rnd(-110, 30), -rnd(100, 1300));
    if (Math.abs(isl.position.x) < 140) isl.position.x += 280 * Math.sign(isl.position.x || 1);
    deco.add(isl);
  }
  // cloud sea below and drifting clouds around
  const texs = [0, 1, 2, 3].map((n) => cloudTexture(L.cloud[0], L.cloud[1], 31 + n * 7));
  seeded(init.day * 31 + 5);
  for (let i = 0; i < 70; i++) {
    const m = new THREE.SpriteMaterial({ map: texs[i % 4]!, transparent: true, depthWrite: false, opacity: 0.95 });
    const s = new THREE.Sprite(m); const w = rnd(120, 260); s.scale.set(w, w / 2, 1);
    s.position.set(rnd(-450, 450), rnd(-120, -85), -rnd(-100, 1450));
    deco.add(s);
  }
  for (let i = 0; i < 36; i++) {
    const m = new THREE.SpriteMaterial({ map: texs[i % 4]!, transparent: true, depthWrite: false, opacity: 0.85 });
    const s = new THREE.Sprite(m); const w = rnd(40, 90); s.scale.set(w, w / 2, 1);
    const f = frameAt(rnd(0, 1));
    s.position.copy(f.p).addScaledVector(f.right, (rnd() < 0.5 ? -1 : 1) * rnd(45, 140)).add(new THREE.Vector3(0, rnd(-25, 30), 0));
    deco.add(s);
  }
}

// ---------- Snow Valley: fly low between snowy peaks, pine forests, a frozen lake at the end ----------
function hash2(x: number, y: number) { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); }
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
const ridge = (x: number, y: number) => { let v = 0, a = 1, f = 1; for (let o = 0; o < 5; o++) { v += a * (1 - Math.abs(vnoise(x * f, y * f) * 2 - 1)); a *= 0.5; f *= 2.1; } return v; };

function buildValley() {
  // course centre by z, so the valley floor follows the route
  const N = 1600, cz: number[] = [], cx: number[] = [], cy: number[] = [];
  for (let i = 0; i <= N; i++) { const p = curve.getPointAt(i / N); cz.push(p.z); cx.push(p.x); cy.push(p.y); }
  const zEnd = cz[N]!;
  const at = (z: number) => {
    const t = Math.min(1, Math.max(0, z / zEnd)) * N; const i = Math.min(N - 1, Math.floor(t)), k = t - i;
    return { x: cx[i]! + (cx[i + 1]! - cx[i]!) * k, y: cy[i]! + (cy[i + 1]! - cy[i]!) * k };
  };
  const lakeZ = zEnd * 0.86;
  const height = (x: number, z: number) => {
    const c = at(z); const d = Math.abs(x - c.x);
    const floor = c.y - 30 + vnoise(x * 0.03, z * 0.03) * 4;
    const wall = d > 40 ? Math.pow(d - 40, 1.22) * 0.62 : 0;
    const peaks = ridge(x * 0.006 + 3, z * 0.006) * Math.min(1, Math.max(0, (d - 50) / 120)) * 150;
    let h = floor + wall + peaks;
    if (z < zEnd - 40) h += (zEnd - 40 - z) * 1.4 + ridge(x * 0.01, z * 0.01) * 80; // a peak rises behind the lake
    if (z < lakeZ && d < 120) h = Math.max(Math.min(h, floor - 2), floor - 2); // frozen lake
    return h;
  };
  const W = 1500, D = Math.abs(zEnd) + 700, SX = 220, SZ = 300;
  const g = new THREE.PlaneGeometry(W, D, SX, SZ); g.rotateX(-Math.PI / 2); g.translate(0, 0, zEnd / 2 - 150);
  const pos = g.attributes.position!;
  for (let i = 0; i < pos.count; i++) pos.setY(i, height(pos.getX(i), pos.getZ(i)));
  g.computeVertexNormals();
  const nrm = g.attributes.normal!; const sk: number[] = [];
  for (let i = 0; i < pos.count; i++) { const ny = nrm.getY(i); sk.push(Math.min(1, Math.max(0, (ny - 0.5) / 0.22 + (hash2(i, 9) - 0.5) * 0.35))); }
  g.setAttribute('snowk', new THREE.Float32BufferAttribute(sk, 1));
  const terrain = new THREE.Mesh(g, terrainMaterial());
  terrain.receiveShadow = true; deco.add(terrain);
  // frozen lake
  const lc = at(lakeZ - 60);
  const lake = new THREE.Mesh(new THREE.CircleGeometry(150, 48), new THREE.MeshStandardMaterial({ color: 0xbcd3ec, roughness: 0.06, metalness: 0.1 }));
  lake.rotation.x = -Math.PI / 2; lake.position.set(lc.x, lc.y - 31.5, lakeZ - 80); lake.scale.set(1, 1.6, 1); deco.add(lake);
  // snowy firs: trunk + layers of drooping needle branches (instanced)
  const fir = firGeometry();
  const TREES = 1100;
  const im = [
    new THREE.InstancedMesh(fir.trunk, new THREE.MeshStandardMaterial({ color: 0x3b2a20, roughness: 0.95 }), TREES),
    new THREE.InstancedMesh(fir.branches, new THREE.MeshStandardMaterial({ map: needleTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, color: 0xffffff }), TREES),
  ];
  const leafCol = new THREE.Color();
  seeded(init.day * 53 + 9);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  let n = 0;
  for (let tries = 0; tries < TREES * 4 && n < TREES; tries++) {
    const z = rnd(zEnd - 60, 260), c = at(z), side = rnd() < 0.5 ? -1 : 1, x = c.x + side * rnd(16, 300);
    if (z < lakeZ && Math.abs(x - c.x) < 130) continue;
    const y = height(x, z);
    if (y - (c.y - 30) > 120) continue; // only below the snowline
    const s = rnd(0.8, 1.6);
    p.set(x, y - 0.6, z); q.setFromAxisAngle(UP, rnd(0, 6)); sc.set(s * rnd(0.85, 1.1), s * rnd(0.9, 1.3), s * rnd(0.85, 1.1));
    m4.compose(p, q, sc); im.forEach((m) => m.setMatrixAt(n, m4));
    leafCol.setHSL(0.36 + rnd(-0.04, 0.05), rnd(0.15, 0.35), rnd(0.75, 1.0)); im[1]!.setColorAt(n, leafCol);
    n++;
  }
  im.forEach((m) => { m.count = n; m.castShadow = false; m.receiveShadow = true; deco.add(m); });
  // a few low pink-lit clouds caught on the peaks
  const texs = [0, 1, 2].map((k) => cloudTexture(lookNow().cloud[0], lookNow().cloud[1], 71 + k * 5));
  for (let i = 0; i < 18; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: texs[i % 3]!, transparent: true, depthWrite: false, opacity: 0.7 }));
    const z = rnd(zEnd, 0), c = at(z), x = c.x + (rnd() < 0.5 ? -1 : 1) * rnd(160, 420), w = rnd(120, 240);
    sp.scale.set(w, w / 2.4, 1); sp.position.set(x, height(x, z) + rnd(10, 50), z); deco.add(sp);
  }
}

// shared photo textures for the valley
const texL = new THREE.TextureLoader();
let snowTex: THREE.Texture | null = null, snowNrm: THREE.Texture | null = null, rockTex: THREE.Texture | null = null;
function valleyTex() {
  const rep = (t: THREE.Texture, srgb: boolean) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  snowTex ??= rep(texL.load('/models/tex_snow.jpg'), true);
  snowNrm ??= rep(texL.load('/models/tex_snow_n.jpg'), false);
  rockTex ??= rep(texL.load('/models/tex_rock.jpg'), true);
}
function terrainMaterial() {
  valleyTex();
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0, normalMap: snowNrm!, normalScale: new THREE.Vector2(0.7, 0.7) });
  snowNrm!.repeat.set(70, 90);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.snowMap = { value: snowTex }; sh.uniforms.rockMap = { value: rockTex };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float snowk; varying float vSnow; varying vec2 vTex;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSnow = snowk; vTex = uv * vec2(70.0, 90.0);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D snowMap; uniform sampler2D rockMap; varying float vSnow; varying vec2 vTex;')
      .replace('#include <map_fragment>', `vec3 sn = texture2D(snowMap, vTex).rgb * vec3(1.03, 1.0, 1.08);
        vec3 rk0 = texture2D(rockMap, vTex * 0.6).rgb; float lum = dot(rk0, vec3(0.299, 0.587, 0.114)); vec3 rk = mix(vec3(lum), rk0, 0.25) * vec3(0.72, 0.72, 0.84);
        diffuseColor.rgb *= mix(rk, sn, smoothstep(0.0, 1.0, vSnow));`);
  };
  return m;
}

// an ice tunnel the course flies through, about halfway
function iceTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512; const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#d9f1ff'); gr.addColorStop(0.5, '#9fd3f2'); gr.addColorStop(1, '#e8f7ff');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 512);
  seeded(77);
  for (let i = 0; i < 160; i++) { g.strokeStyle = `rgba(255,255,255,${rnd(0.08, 0.35)})`; g.lineWidth = rnd(1, 5); g.beginPath(); const x = rnd(0, 256); g.moveTo(x, rnd(0, 512)); g.bezierCurveTo(x + rnd(-30, 30), rnd(0, 512), x + rnd(-30, 30), rnd(0, 512), x + rnd(-20, 20), rnd(0, 512)); g.stroke(); }
  for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(60,130,190,${rnd(0.05, 0.18)})`; g.beginPath(); g.ellipse(rnd(0, 256), rnd(0, 512), rnd(6, 30), rnd(20, 70), rnd(0, 3), 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
const TUNNEL: [number, number] = [0.44, 0.58];
function buildTunnel() {
  valleyTex();
  const pts: THREE.Vector3[] = []; for (let i = 0; i <= 60; i++) pts.push(curve.getPointAt(TUNNEL[0] + (TUNNEL[1] - TUNNEL[0]) * (i / 60)));
  const sub = new THREE.CatmullRomCurve3(pts);
  const ice = iceTexture(); ice.repeat.set(26, 3);
  const inner = new THREE.Mesh(new THREE.TubeGeometry(sub, 260, 17, 36, false), new THREE.MeshStandardMaterial({ map: ice, color: 0xffffff, emissive: 0x2a6f9e, emissiveIntensity: 0.45, roughness: 0.1, metalness: 0.05, side: THREE.BackSide, envMapIntensity: 1.4 }));
  const shellSnow = snowTex!.clone(); shellSnow.repeat.set(40, 4);
  const outer = new THREE.Mesh(new THREE.TubeGeometry(sub, 160, 19.5, 28, false), new THREE.MeshStandardMaterial({ map: shellSnow, color: 0xf2f2fb, roughness: 0.85 }));
  deco.add(inner, outer);
  // snow-crusted arches at both mouths
  for (const uu of TUNNEL) {
    const f = frameAt(uu);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(18.5, 3.2, 14, 48), new THREE.MeshStandardMaterial({ map: shellSnow, color: 0xffffff, emissive: 0x9aa0b8, emissiveIntensity: 0.35, roughness: 0.8 }));
    arch.position.copy(f.p); arch.lookAt(f.p.clone().add(f.t)); deco.add(arch);
  }
  // icicles hanging from the roof
  const ic = new THREE.InstancedMesh(new THREE.ConeGeometry(0.45, 1, 7).rotateX(Math.PI), new THREE.MeshStandardMaterial({ color: 0xe6f6ff, emissive: 0x6fb8e6, emissiveIntensity: 0.4, roughness: 0.05, transparent: true, opacity: 0.9 }), 420);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(); seeded(init.day * 13 + 1);
  for (let i = 0; i < 420; i++) {
    const uu = TUNNEL[0] + rnd(0.003, 0.997) * (TUNNEL[1] - TUNNEL[0]); const f = frameAt(uu);
    const a = rnd(-1.25, 1.25), len = rnd(1.4, 3.2), r = 16.6 - len / 2;
    const dir = f.up.clone().multiplyScalar(Math.cos(a)).addScaledVector(f.right, Math.sin(a));
    p.copy(f.p).addScaledVector(dir, r); q.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().negate());
    sc.set(rnd(0.7, 1.4), len, rnd(0.7, 1.4)); m4.compose(p, q, sc); ic.setMatrixAt(i, m4);
  }
  deco.add(ic);
  // cool light inside
  const glow = new THREE.PointLight(0x9fd8ff, 3, 120, 1.5); glow.position.copy(curve.getPointAt((TUNNEL[0] + TUNNEL[1]) / 2)); deco.add(glow);
}

const ICE_ROCK = new THREE.MeshStandardMaterial({ color: 0xbfe3fb, emissive: 0x1d4a6e, emissiveIntensity: 0.35, roughness: 0.15, metalness: 0.05 });
// a needle-covered branch with snow along its top edge, painted on a canvas
function needleTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d')!;
  seeded(4242);
  const greens = ['#1f3a2c', '#24442f', '#2c4f36', '#183326', '#335a3e'];
  // twigs fanning off the main branch, each covered in needles
  for (let t = 0; t < 9; t++) {
    const x0 = 10 + t * 26, y0 = 64, ang = (t % 2 ? -1 : 1) * rnd(0.35, 0.8), len = rnd(40, 70) * (1 - t / 14);
    for (let k = 0; k < 70; k++) {
      const f = rnd(0, 1), x = x0 + Math.cos(ang) * len * f + f * 18, y = y0 + Math.sin(ang) * len * f;
      const a = ang + (rnd() < 0.5 ? -1 : 1) * rnd(0.6, 1.2), l = rnd(7, 14);
      g.strokeStyle = greens[(k + t) % greens.length]!; g.lineWidth = rnd(1.4, 2.4);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  }
  for (let k = 0; k < 500; k++) { // main needle mass along the branch
    const x = rnd(4, 250), y = 64 + rnd(-1, 1) * (40 - x * 0.12), a = rnd(0, 6.28), l = rnd(6, 12);
    g.strokeStyle = greens[k % greens.length]!; g.lineWidth = rnd(1.2, 2.2); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  g.strokeStyle = '#3a2a1e'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 64); g.lineTo(250, 66); g.stroke();
  for (let k = 0; k < 160; k++) { // snow resting on top
    const x = rnd(6, 240), y = 64 - (40 - x * 0.12) * rnd(0.1, 0.9);
    g.fillStyle = `rgba(250,251,255,${rnd(0.7, 1)})`; g.beginPath(); g.ellipse(x, y, rnd(4, 11), rnd(2, 4.5), rnd(-0.3, 0.3), 0, 7); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
// a fir: tapering trunk + rings of drooping branch cards, shorter towards the top
function firGeometry() {
  const trunk = new THREE.CylinderGeometry(0.12, 0.55, 13.5, 7).translate(0, 6.75, 0);
  const cards: THREE.BufferGeometry[] = [];
  seeded(99);
  const layers = 16;
  for (let k = 0; k < layers; k++) {
    const t = k / (layers - 1), y = 1.6 + t * 12.4, len = 4.8 * (1 - t) + 1.0, per = Math.max(5, Math.round(11 - t * 5));
    for (let j = 0; j < per; j++) {
      const g = new THREE.PlaneGeometry(len, Math.max(1.2, len * 0.8));
      g.translate(len / 2, 0, 0); // hinge at the trunk
      g.rotateX(Math.PI / 2 - 0.25); // lie mostly flat, slightly tilted up so the snow side faces the sky
      g.rotateZ(-(0.35 + (1 - t) * 0.25)); // droop
      g.rotateY((j / per) * Math.PI * 2 + k * 0.7 + rnd(-0.2, 0.2));
      g.translate(0, y, 0);
      cards.push(g);
    }
  }
  const top = new THREE.ConeGeometry(0.2, 0.8, 5).translate(0, 13.6, 0);
  const branches = mergeGeometries(cards.map((c) => c.toNonIndexed()));
  return { trunk: mergeGeometries([trunk, top]) ?? trunk, branches: branches ?? new THREE.BufferGeometry() };
}

function tintRocks() {
  rocks.forEach((r) => r.obj.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const mat = (m.userData.base ??= m.material) as THREE.MeshStandardMaterial;
    if (world === 'valley') { m.material = ICE_ROCK; } else m.material = mat;
  }));
}

function buildDeco() {
  if (world === 'valley') { buildValley(); buildTunnel(); } else buildIslands(lookNow());
  tintRocks();
}

async function setWorld(w: World, keep = true) {
  if (w === world && deco.children.length) return;
  world = w; if (keep) { try { localStorage.setItem('avi-world', w); } catch { /* optional */ } }
  deco.clear();
  await applyLook();
  buildDeco();
  const L = lookNow();
  rings.forEach((r) => r.obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { const mt = m.material as THREE.MeshStandardMaterial; mt.color.set(L.ring); mt.emissive.set(L.ring); } }));
  renderWorldPick();
}
function renderWorldPick() {
  document.querySelectorAll<HTMLButtonElement>('#world-pick button').forEach((b) => b.classList.toggle('on', b.dataset.world === world));
  if (init.custom) {
    $('start-day').textContent = `Player course · u/${init.custom.by}`;
    $('start-title').textContent = init.custom.name;
  } else {
    $('start-day').textContent = `Day ${init.day} · ${lookNow().name}`;
    $('start-title').textContent = run === 'sprint' ? `${courseName(init.day)} sprint` : courseName(init.day);
  }
}

// ---------- the plane + avatar pilot ----------
type Tex = { tex: THREE.Texture; aspect: number };
function avatarTexture(url: string | null, name: string | null): Promise<Tex> {
  const fallback = (): Tex => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!;
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(128, 128, 104, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#d9381e'; g.font = '700 120px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText((name ?? '?').slice(0, 1).toUpperCase(), 128, 138);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return { tex: t, aspect: 1 };
  };
  if (!url) return Promise.resolve(fallback());
  return new Promise((res) => {
    let done = false; const fin = (t: Tex) => { if (!done) { done = true; res(t); } };
    window.setTimeout(() => fin(fallback()), 3000);
    const l = new THREE.TextureLoader(); l.setCrossOrigin('anonymous');
    l.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      // show the head and shoulders only: the rest of the body is inside the cockpit
      const CROP = 0.5; t.repeat.set(1, CROP); t.offset.set(0, 1 - CROP);
      const img = t.image as HTMLImageElement;
      fin({ tex: t, aspect: img && img.height ? img.width / (img.height * CROP) : 1 });
    }, undefined, () => fin(fallback()));
  });
}

// ---------- hangar looks: paint on the plane, a pet in the back seat ----------
function petTexture(id: string) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!;
  const P: Record<string, { fur: string; inner: string; ears: 'cat' | 'dog' | 'bunny' | 'fox' | 'owl' }> = {
    'pet-cat': { fur: '#8d929c', inner: '#f4c3cf', ears: 'cat' },
    'pet-dog': { fur: '#b07a4a', inner: '#f3dcc0', ears: 'dog' },
    'pet-bunny': { fur: '#f4f1ec', inner: '#f6b9c6', ears: 'bunny' },
    'pet-fox': { fur: '#e2611c', inner: '#ffffff', ears: 'fox' },
    'pet-owl': { fur: '#8a6a4a', inner: '#e9d8b8', ears: 'owl' },
  };
  const p = P[id]; if (!p) return null;
  const ear = (pts: number[], col: string) => { g.fillStyle = col; g.beginPath(); g.moveTo(pts[0]!, pts[1]!); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i]!, pts[i + 1]!); g.closePath(); g.fill(); };
  g.lineJoin = 'round';
  if (p.ears === 'cat' || p.ears === 'fox') { ear([62, 120, 78, 30, 122, 92], p.fur); ear([194, 120, 178, 30, 134, 92], p.fur); ear([76, 108, 84, 56, 108, 92], p.inner); ear([180, 108, 172, 56, 148, 92], p.inner); }
  if (p.ears === 'bunny') { g.fillStyle = p.fur; g.beginPath(); g.ellipse(96, 60, 20, 58, -0.15, 0, 7); g.ellipse(160, 60, 20, 58, 0.15, 0, 7); g.fill(); g.fillStyle = p.inner; g.beginPath(); g.ellipse(96, 64, 9, 44, -0.15, 0, 7); g.ellipse(160, 64, 9, 44, 0.15, 0, 7); g.fill(); }
  if (p.ears === 'owl') { ear([70, 100, 66, 46, 110, 84], p.fur); ear([186, 100, 190, 46, 146, 84], p.fur); }
  g.fillStyle = p.fur; g.beginPath(); g.ellipse(128, 150, 78, 70, 0, 0, 7); g.fill();
  if (p.ears === 'dog') { g.fillStyle = '#6e4628'; g.beginPath(); g.ellipse(58, 140, 22, 46, 0.35, 0, 7); g.ellipse(198, 140, 22, 46, -0.35, 0, 7); g.fill(); }
  if (p.ears === 'fox') { g.fillStyle = p.inner; g.beginPath(); g.moveTo(52, 160); g.quadraticCurveTo(128, 250, 204, 160); g.quadraticCurveTo(128, 200, 52, 160); g.fill(); }
  if (p.ears === 'owl') { g.fillStyle = p.inner; g.beginPath(); g.arc(98, 140, 30, 0, 7); g.arc(158, 140, 30, 0, 7); g.fill(); }
  else { g.fillStyle = p.inner; g.beginPath(); g.ellipse(128, 178, 34, 24, 0, 0, 7); g.fill(); }
  g.fillStyle = '#1a1a1a'; g.beginPath(); g.arc(p.ears === 'owl' ? 98 : 100, 140, p.ears === 'owl' ? 13 : 10, 0, 7); g.arc(p.ears === 'owl' ? 158 : 156, 140, p.ears === 'owl' ? 13 : 10, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(p.ears === 'owl' ? 102 : 103, 136, 4, 0, 7); g.arc(p.ears === 'owl' ? 162 : 159, 136, 4, 0, 7); g.fill();
  if (p.ears === 'owl') { ear([118, 162, 138, 162, 128, 182], '#e8a33a'); }
  else { g.fillStyle = p.ears === 'bunny' ? '#e07a90' : '#2a1a14'; g.beginPath(); g.ellipse(128, 168, 10, 7, 0, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function dress(craft: Craft, prof: Profile) {
  const paint = ITEMS.find((i) => i.id === prof.paint) ?? ITEMS[0]!;
  craft.root.children[0]!.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const base = (m.userData.base ??= m.material) as THREE.MeshStandardMaterial;
    if (base.name === 'paint' || base.name === 'cream') {
      const mt = base.clone(); mt.color.setHex(base.name === 'paint' ? paint.color! : paint.trim!); m.material = mt;
    }
  });
  if (craft.pet) { craft.root.remove(craft.pet); craft.pet = null; }
  const tex = petTexture(prof.pet);
  if (tex) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, alphaTest: 0.05 }));
    s.scale.set(0.8, 0.8, 1); s.center.set(0.5, 0); s.position.set(1.15, 0.28, 0.05); // on the wing, beside the pilot
    craft.root.add(s); craft.pet = s;
  }
}

type Craft = { root: THREE.Group; prop: THREE.Object3D | null; label: THREE.Sprite | null; pet: THREE.Sprite | null };
async function makeCraft(avatar: string | null, name: string | null, tint: number | null, tag: string | null): Promise<Craft> {
  const root = new THREE.Group();
  const body = models.plane!.clone(true);
  if (tint !== null) body.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.62 }); m.castShadow = false; } });
  root.add(body);
  let prop: THREE.Object3D | null = null;
  const blades: THREE.Object3D[] = [];
  body.traverse((o) => { if (/^prop/.test(o.name)) blades.push(o); });
  if (blades.length) { prop = new THREE.Group(); prop.position.set(0, 0, 2.28); body.add(prop); blades.forEach((b) => { b.position.sub(prop!.position); prop!.add(b); }); }
  const { tex, aspect } = await avatarTexture(avatar, name);
  const pilot = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: tint !== null ? 0.8 : 1, alphaTest: 0.05 }));
  const h = 1.45; pilot.scale.set(h * aspect, h, 1);
  pilot.center.set(0.5, 0); pilot.position.set(0, 0.38, -0.2);
  root.add(pilot);
  let label: THREE.Sprite | null = null;
  if (tag) { label = labelSprite(tag, tint === null); label.position.set(0, 3.1, 0); root.add(label); }
  scene.add(root);
  return { root, prop, label, pet: null };
}

function labelSprite(text: string, live: boolean) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d')!;
  g.font = '600 38px system-ui, -apple-system, sans-serif';
  const w = Math.min(500, g.measureText(text).width + 56);
  g.fillStyle = live ? 'rgba(217,56,30,0.92)' : 'rgba(16,24,40,0.62)'; g.beginPath(); g.roundRect(256 - w / 2, 14, w, 68, 34); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 49);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false })); s.scale.set(5.2, 0.98, 1); return s;
}

// ---------- sky messages ----------
function skyText(text: string, by: string) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 300; const g = c.getContext('2d')!;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = 'rgba(255,255,255,0.9)'; g.shadowBlur = 24; g.fillStyle = 'rgba(255,255,255,0.96)';
  g.font = 'italic 700 116px Georgia, serif'; g.fillText(text, 512, 120);
  g.shadowBlur = 0; g.font = '600 44px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,0.88)'; g.fillText(`u/${by}`, 512, 240);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false }));
  s.scale.set(48, 14, 1); return s;
}
const notesGroup = new THREE.Group(); scene.add(notesGroup);
function placeNotes() {
  const notes = init.notes.slice(-10);
  notes.forEach((n, i) => {
    const f = frameAt(0.12 + (i / Math.max(notes.length, 1)) * 0.8);
    const s = skyText(SKY_MESSAGES[n.msg] ?? 'gg', n.user);
    s.position.copy(f.p).addScaledVector(f.right, (i % 2 ? 1 : -1) * 24).add(new THREE.Vector3(0, 26 + (i % 3) * 6, 0));
    notesGroup.add(s);
  });
}

// ---------- racers: ghosts of today's best, pace pilots, live players ----------
type Racer = { name: string; craft: Craft; path: number[]; kind: 'ghost' | 'pace' | 'live'; u: number; x: number; y: number; last: number; done: number | null; out: boolean };
const racers: Racer[] = [];
const BASE = 28, TOP = 56, MAX_R = 12;

// a pace pilot flies a clean line through every ring; `speed` is its edge over the course's rising cruise speed
function pacePath(speed: number, wobble: number, x0: number, y0: number) {
  const out: number[] = []; let uu = 0, x = x0, y = y0, t = 0;
  while (uu < endU && t < 600) {
    const next = rings.find((r) => !r.off && r.u > uu + 0.002);
    const tx = next ? next.x : 0, ty = next ? next.y : 0;
    x += (tx - x) * 0.11 + Math.sin(t * 1.7) * wobble; y += (ty - y) * 0.11 + Math.cos(t * 1.3) * wobble * 0.6;
    uu = Math.min(endU, uu + ((BASE + (TOP - BASE) * Math.pow(uu, 0.8) + speed) * 0.25) / totalLen); t += 0.25;
    out.push(uu, x, y);
  }
  return out;
}
const pathAt = (p: number[], t: number) => {
  const n = p.length / 3; if (n < 2) return { u: 0, x: 0, y: 0, end: true };
  const f = t * 4, i = Math.min(Math.floor(f), n - 1), j = Math.min(i + 1, n - 1), k = f - Math.floor(f);
  const a = (q: number) => p[i * 3 + q]! + (p[j * 3 + q]! - p[i * 3 + q]!) * k;
  return { u: Math.min(a(0), 1), x: a(1), y: a(2), end: i >= n - 1 };
};

// ---------- audio (tiny synth, no files) ----------
let ac: AudioContext | null = null;
let engine: { osc: OscillatorNode; osc2: OscillatorNode; gain: GainNode; wind: GainNode; filt: BiquadFilterNode } | null = null;
let muted = (() => { try { return localStorage.getItem('avi-mute') === '1'; } catch { return false; } })();
function startEngine() {
  try {
    ac ??= new AudioContext(); void ac.resume();
    if (engine) return;
    const gain = ac.createGain(); gain.gain.value = 0; gain.connect(ac.destination);
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.connect(gain);
    const osc = ac.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 62; osc.connect(lp); osc.start();
    const osc2 = ac.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 31; const g2 = ac.createGain(); g2.gain.value = 0.35; osc2.connect(g2).connect(lp); osc2.start();
    // wind: looping filtered noise
    const buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
    const filt = ac.createBiquadFilter(); filt.type = 'bandpass'; filt.frequency.value = 500; filt.Q.value = 0.6;
    const wind = ac.createGain(); wind.gain.value = 0; src.connect(filt).connect(wind).connect(ac.destination); src.start();
    engine = { osc, osc2, gain, wind, filt };
  } catch { /* audio is optional */ }
}
function engineUpdate(on: boolean) {
  if (!engine || !ac) return;
  const k = Math.max(0, Math.min(1, (speed - BASE) / (TOP - BASE))), t = ac.currentTime;
  const vol = muted || !on ? 0 : 1;
  engine.osc.frequency.setTargetAtTime(58 + k * 60, t, 0.1); engine.osc2.frequency.setTargetAtTime(29 + k * 30, t, 0.1);
  engine.gain.gain.setTargetAtTime(0.05 * vol, t, 0.2);
  engine.wind.gain.setTargetAtTime((0.025 + k * 0.08) * vol, t, 0.2); engine.filt.frequency.setTargetAtTime(400 + k * 900, t, 0.2);
}
const buzz = (ms: number) => { try { navigator.vibrate?.(ms); } catch { /* not supported */ } };
function beep(freq: number, dur = 0.12, type: OscillatorType = 'sine', vol = 0.12) {
  if (muted) return;
  try {
    ac ??= new AudioContext();
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
    o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
  } catch { /* audio is optional */ }
}

// ---------- flight ----------
let me: Craft;
let mode: 'menu' | 'count' | 'fly' | 'done' = 'menu';
let u = 0, speed = 0, tFly = 0, penalty = 0, ringsHit = 0, starsGot = 0, lives = 3, shake = 0, hurtT = 0, crashT = 0;
let ox = 0, oy = 0, tx = 0, ty = 0, vx = 0;
let sampleT = 0; let path: number[] = [];
let counted = true;
let liveRace: string | null = null;
let snapCam = true;
const keys = new Set<string>();
let drag: { x: number; y: number; ox: number; oy: number } | null = null;
window.addEventListener('keydown', (e) => keys.add(e.key));
window.addEventListener('keyup', (e) => keys.delete(e.key));
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox: tx, oy: ty }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const k = 30 / Math.min(window.innerWidth, 520);
  tx = drag.ox + (e.clientX - drag.x) * k; ty = drag.oy - (e.clientY - drag.y) * k;
});
const endDrag = () => { drag = null; };
canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);

function toast(text: string, bad = false) {
  const t = $('toast'); t.textContent = text; t.classList.toggle('bad', bad); show('toast', true);
  clearTimeout((toast as unknown as { h?: number }).h); (toast as unknown as { h?: number }).h = window.setTimeout(() => show('toast', false), 1100);
}
function renderLives() {
  $('hud-lives').innerHTML = [0, 1, 2].map((i) => `<i class="${i < lives ? 'on' : ''}"></i>`).join('');
}

function resetRun() {
  u = 0; speed = BASE; tFly = 0; penalty = 0; ringsHit = 0; starsGot = 0; lives = 3; shake = 0; hurtT = 0; crashT = 0;
  ox = oy = tx = ty = vx = 0; sampleT = 0; path = [];
  rings.forEach((r) => { r.done = r.off; r.hit = false; r.obj.scale.setScalar(1); r.obj.visible = !r.off; });
  stars.forEach((s) => { s.got = s.off; s.obj.visible = !s.off; });
  rocks.forEach((r) => { r.done = r.off; r.obj.visible = !r.off; });
  for (let i = racers.length - 1; i >= 0; i--) if (racers[i]!.kind === 'live') { scene.remove(racers[i]!.craft.root); racers.splice(i, 1); }
  racers.forEach((r) => { r.u = 0; r.done = null; r.out = false; });
  renderLives();
}

function startCountdown(delayMs = 2100) {
  resetRun(); startEngine(); snapCam = true;
  let firstTime = true; try { firstTime = localStorage.getItem('avi-tut') !== '1'; localStorage.setItem('avi-tut', '1'); } catch { /* optional */ }
  if (firstTime && delayMs < 4000) delayMs = 4200;
  show('tut', firstTime);
  counted = !testing && !R().ranked;
  $('hud-mode').textContent = testing ? 'test flight' : liveRace ? 'live race' : counted ? 'counted run' : 'practice';
  show('start', false); show('result', false); show('builder', false); show('hangar', false); show('hud', true); show('count', true);
  $('hud-hint').style.opacity = firstTime ? '0' : '1';
  mode = 'count';
  const goAt = performance.now() + delayMs;
  const tick = () => {
    const left = goAt - performance.now();
    if (left > 0) { const n = Math.ceil(left / 700); const txt = String(Math.min(n, 9)); if ($('count').textContent !== txt) { $('count').textContent = txt; beep(440); } requestAnimationFrame(tick); }
    else { $('count').textContent = 'Go!'; beep(880, 0.25); show('tut', false); setTimeout(() => show('count', false), 500); mode = 'fly'; setTimeout(() => ($('hud-hint').style.opacity = '0'), 3500); }
  };
  tick();
}

function myPlace() {
  const field = racers.filter((r) => r.kind !== 'live' || r.last > performance.now() - 4000);
  const ahead = field.filter((r) => (r.done !== null && r.done < tFly * 1000 + penalty) || (r.done === null && !r.out && r.u > u)).length;
  return { place: ahead + 1, of: field.length + 1 };
}

let lastSend = 0, sending = false;
function sendPos(extra: { done?: number; out?: boolean } = {}) {
  if (!liveRace) return;
  if (sending && !extra.done && !extra.out) return;
  sending = true;
  void api<LobbyResponse>('live', { kind: 'pos', race: liveRace, u, x: ox, y: oy, ...extra }).finally(() => { sending = false; });
}

function hurt(msg: string) {
  lives--; renderLives(); shake = 0.45; hurtT = 0.35; speed *= 0.55; buzz(lives <= 0 ? 300 : 90);
  beep(140, 0.3, 'sawtooth', 0.1);
  if (lives <= 0) { crash(); return; }
  toast(msg, true);
}

const STREAKS = 140;
const streakGeo = new THREE.BufferGeometry();
const streakPos = new Float32Array(STREAKS * 6);
const streakSeed: number[] = [];
for (let i = 0; i < STREAKS; i++) { const a = Math.random() * 6.283, r = 4 + Math.random() * 10; streakSeed.push(Math.cos(a) * r, Math.sin(a) * r * 0.7, -5 - Math.random() * 70); }
streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
const streakMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false });
const streaks = new THREE.LineSegments(streakGeo, streakMat); streaks.frustumCulled = false;
camera.add(streaks); scene.add(camera);
function updateStreaks(dt: number) {
  const k = mode === 'fly' ? Math.max(0, Math.min(1, (speed - BASE - 4) / (TOP - BASE))) : 0;
  streakMat.opacity = THREE.MathUtils.damp(streakMat.opacity, k * 0.55, 5, dt);
  if (streakMat.opacity < 0.01) { streaks.visible = false; return; }
  streaks.visible = true;
  const len = 1.5 + k * 7;
  for (let i = 0; i < STREAKS; i++) {
    let z = streakSeed[i * 3 + 2]! + speed * dt * 1.6; if (z > -2) z -= 72; streakSeed[i * 3 + 2] = z;
    const x = streakSeed[i * 3]!, y = streakSeed[i * 3 + 1]!;
    streakPos.set([x, y, z, x, y, z - len], i * 6);
  }
  streakGeo.attributes.position!.needsUpdate = true;
}

function update(dt: number) {
  const time = performance.now() / 1000;
  updateStreaks(dt); engineUpdate(mode === 'fly' || mode === 'count');
  const next = rings.find((r) => !r.done);
  rings.forEach((r, i) => {
    if (!r.done) {
      r.obj.rotation.z = time * 0.5 + i;
      r.obj.scale.setScalar(r === next && mode === 'fly' ? 1.06 + Math.sin(time * 6) * 0.05 : 1);
    } else if (r.hit && r.obj.visible) {
      const s = r.obj.scale.x + dt * 3.5; r.obj.scale.setScalar(s); if (s > 2.2) r.obj.visible = false;
    } else if (!r.hit) r.obj.scale.setScalar(Math.max(0.6, r.obj.scale.x - dt));
  });
  rocks.forEach((r) => {
    const x = r.x + Math.sin(time * r.w + r.ph) * r.ax, y = r.y + Math.cos(time * r.w * 0.8 + r.ph) * r.ay;
    r.obj.position.copy(offsetPoint(r.u, x, y)); r.obj.rotation.x += dt * 0.3; r.obj.rotation.y += dt * 0.2;
  });
  stars.forEach((s, i) => { s.obj.rotation.y = time * 2 + i; });
  camera.fov = THREE.MathUtils.damp(camera.fov, 60 + Math.max(0, speed - BASE) * 0.7, 4, dt); camera.updateProjectionMatrix();
  if (rain) { rain.position.copy(me.root.position); const a = rain.geometry.attributes.position!; for (let i = 0; i < a.count; i++) { let y = a.getY(i) - dt * (snowing ? 7 : 60); if (y < -30) y += 70; a.setY(i, y); if (snowing) a.setX(i, a.getX(i) + Math.sin(time + i) * dt * 0.8); } a.needsUpdate = true; }
  if (flashT > 0) { flashT -= dt; hemi.intensity = LOOKS.storm.hemi[2] + Math.max(flashT, 0) * 6; }
  else if (world === 'islands' && init.sky === 'storm' && Math.random() < dt * 0.08) flashT = 0.25;
  hurtT = Math.max(0, hurtT - dt); $('hurt').style.opacity = String(hurtT * 2);

  if (mode === 'fly') {
    const kx = (keys.has('ArrowRight') || keys.has('d') ? 1 : 0) - (keys.has('ArrowLeft') || keys.has('a') ? 1 : 0);
    const ky = (keys.has('ArrowUp') || keys.has('w') ? 1 : 0) - (keys.has('ArrowDown') || keys.has('s') ? 1 : 0);
    tx += kx * dt * 20; ty += ky * dt * 20;
    const m = Math.hypot(tx, ty); if (m > MAX_R) { tx *= MAX_R / m; ty *= MAX_R / m; }
    const nx = THREE.MathUtils.damp(ox, tx, 7, dt); vx = (nx - ox) / Math.max(dt, 1e-3); ox = nx; oy = THREE.MathUtils.damp(oy, ty, 7, dt);
    const cruise = BASE + (TOP - BASE) * Math.pow(u, 0.8); // the course keeps getting faster: about 2x by the last ring
    speed = THREE.MathUtils.damp(speed, cruise, 0.9, dt);
    u = Math.min(endU, u + (speed * dt) / totalLen); tFly += dt;
    sampleT += dt; if (sampleT >= 0.25) { sampleT = 0; path.push(Math.round(u * 1e4) / 1e4, Math.round(ox * 100) / 100, Math.round(oy * 100) / 100); }
    for (const r of rings) {
      if (r.done || u < r.u) continue;
      r.done = true;
      const d = Math.hypot(ox - r.x, oy - r.y);
      if (d < RING_R) { r.hit = true; ringsHit++; speed += d < 1.4 ? 8 : 4; beep(d < 1.4 ? 1175 : 988, 0.18, 'triangle'); buzz(d < 1.4 ? 25 : 12); toast(d < 1.4 ? 'Perfect ring  +boost' : 'Ring'); }
      else { penalty += 3000; beep(196, 0.25, 'sawtooth', 0.06); toast('Missed a ring  +3s', true); }
    }
    for (const s of stars) {
      if (s.got || Math.abs(u - s.u) * totalLen > 2.2) continue;
      if (Math.hypot(ox - s.x, oy - s.y) < 2.2) { s.got = true; s.obj.visible = false; starsGot++; speed += 1.5; beep(1568, 0.08, 'sine', 0.06); }
    }
    for (const r of rocks) {
      if (r.done || u < r.u) continue;
      r.done = true;
      const x = r.x + Math.sin(time * r.w + r.ph) * r.ax, y = r.y + Math.cos(time * r.w * 0.8 + r.ph) * r.ay;
      if (Math.hypot(ox - x, oy - y) < 2.7 * r.r) { hurt(lives > 1 ? `Hit a rock  ${lives - 1} left` : ''); if (mode !== 'fly') break; }
    }
    if (mode === 'fly') {
      $('hud-time').textContent = ((tFly * 1000 + penalty) / 1000).toFixed(1);
      $('hud-rings').textContent = `${ringsHit}/${nRings()}`;
      $('hud-progress').style.width = ((u / endU) * 100).toFixed(1) + '%';
      const p = myPlace(); $('hud-pos').textContent = p.of > 1 ? `${ord(p.place)} of ${p.of}` : 'solo';
      if (time - lastSend > 0.25) { lastSend = time; sendPos(); }
      if (u >= endU) void finish();
    }
  }
  if (mode === 'done' && crashT > 0) crashT += dt;

  // racers
  racers.forEach((r) => {
    if (r.kind !== 'live') {
      if (mode === 'fly' || mode === 'done') { const s = pathAt(r.path, tFly); r.u = s.u; r.x = s.x; r.y = s.y; if (s.end && r.done === null) r.done = (r.path.length / 3) * 250; }
      else { r.u = 0; }
    }
    const vis = (mode === 'fly' || mode === 'done') && r.u < Math.min(endU, 0.999) && (r.kind !== 'live' || r.last > performance.now() - 4000) && !r.out;
    r.craft.root.visible = vis;
    if (!vis) return;
    const gf = frameAt(Math.min(Math.max(r.u, 0.0005), 0.999));
    const gp = gf.p.clone().addScaledVector(gf.right, r.x).addScaledVector(gf.up, r.y);
    r.craft.root.position.lerp(gp, r.kind === 'live' ? 1 - Math.exp(-dt * 8) : 1);
    r.craft.root.lookAt(r.craft.root.position.clone().add(gf.t));
    if (r.craft.prop) r.craft.prop.rotation.z += dt * 40;
    if (r.kind === 'live') r.u += (speed * dt) / totalLen * 0.9; // dead-reckon between updates
  });

  // my plane
  const uu = mode === 'menu' || mode === 'count' ? (mode === 'menu' ? (time * 0.004) % 0.25 : 0) : u;
  const f = frameAt(Math.min(uu, 0.999));
  const pos = f.p.clone().addScaledVector(f.right, ox).addScaledVector(f.up, oy);
  if (crashT > 0) pos.y -= crashT * crashT * 9;
  me.root.position.copy(pos);
  me.root.lookAt(pos.clone().add(f.t));
  me.root.rotateZ(crashT > 0 ? crashT * 5 : THREE.MathUtils.clamp(-vx * 0.05, -0.75, 0.75));
  me.root.rotateX(THREE.MathUtils.clamp((ty - oy) * -0.05, -0.3, 0.3));
  if (me.prop) me.prop.rotation.z += dt * (crashT > 0 ? 6 : 40);
  // camera: behind and a little above, smoothed, with shake on hits
  const camPos = f.p.clone().addScaledVector(f.right, ox * 0.85).addScaledVector(f.up, oy * 0.85).addScaledVector(f.t, -12).addScaledVector(f.up, 3.6);
  if (snapCam) { camera.position.copy(camPos); snapCam = false; } else camera.position.lerp(camPos, 1 - Math.exp(-dt * 6));
  shake = Math.max(0, shake - dt);
  if (shake > 0) camera.position.add(new THREE.Vector3((Math.random() - 0.5) * shake * 2, (Math.random() - 0.5) * shake * 2, 0));
  camera.lookAt(pos.clone().addScaledVector(f.t, 14).addScaledVector(f.up, 1.2));
  const L = lookNow();
  sunLight.position.copy(pos).add(new THREE.Vector3(...L.sunDir).multiplyScalar(120)); sunLight.target.position.copy(pos);
}

// ---------- results ----------
function medalFor(ms: number) {
  const gold = racers.find((r) => r.name === 'Gold pace');
  const par = gold ? (gold.path.length / 3) * 250 : (totalLen / (BASE + 8)) * 1000;
  return ms <= par ? ['gold', 'Gold run'] : ms <= par * 1.1 ? ['silver', 'Silver run'] : ['bronze', 'Landed'];
}
const runLabel = () => (testing ? 'test flight' : run === 'custom' ? `u/${init.custom?.by ?? ''}’s course` : run === 'sprint' ? `Day ${init.day} sprint` : `Day ${init.day}`);
const coinToast = (n: number) => { if (n > 0) setTimeout(() => toast(`+${n} coins`), 900); };
function renderCoins() { document.querySelectorAll('.coin-n').forEach((e) => { e.textContent = String(init.profile.coins); }); }
function backToBuilder(msg: string, good: boolean) {
  mode = 'menu'; resetRun(); show('hud', false); show('result', false); show('builder', true);
  renderBuilder(); toast(msg, !good);
}
function crash() {
  mode = 'done'; crashT = 0.01; if (liveRace) sendPos({ out: true });
  const pct = Math.round((u / endU) * 100);
  if (testing) { setTimeout(() => backToBuilder('Crashed. Make it a little easier, or try again', false), 1300); return; }
  setTimeout(() => {
    $('res-medal').className = 'medal crash'; $('res-medal').textContent = `${pct}%`;
    $('res-title').textContent = 'Out of the sky';
    $('res-day').textContent = `${runLabel()} · three rock hits`;
    $('res-time').textContent = fmt(tFly * 1000 + penalty); $('res-rings').textContent = `${ringsHit}/${nRings()}`;
    $('res-rank').textContent = `${pct}%`; ($('res-rank').nextElementSibling as HTMLElement).textContent = 'of the course';
    $('res-note').textContent = R().ranked ? 'Practice flight. Your landed time from earlier still stands.' : 'Crashes don’t count. Your first landed flight goes on the board.';
    show('res-flair', false); show('res-sky-wrap', false); show('share', false);
    $('again').textContent = 'Try again';
    show('hud', false); show('result', true); renderVotes();
  }, 1300);
}

async function finish() {
  mode = 'done';
  const ms = Math.round(tFly * 1000 + penalty);
  if (testing) { draftLanded = true; beep(660, 0.15); setTimeout(() => backToBuilder(`Landed in ${fmt(ms)}. You can publish it now`, true), 900); return; }
  sendPos({ done: ms });
  beep(660, 0.15); setTimeout(() => beep(990, 0.3), 140);
  const [cls, title] = medalFor(ms);
  const p = myPlace();
  const daily = run === 'full';
  $('res-medal').className = `medal ${cls}`; $('res-medal').textContent = p.of > 1 ? ord(p.place) : '';
  $('res-title').textContent = title!;
  $('res-time').textContent = fmt(ms); $('res-rings').textContent = `${ringsHit}/${nRings()}`;
  $('res-day').textContent = `${runLabel()} · ${liveRace ? 'live race' : counted ? 'landed' : 'practice'}${p.of > 1 ? ` · ${ord(p.place)} of ${p.of}` : ''}`;
  $('res-rank').textContent = '…';
  $('again').textContent = 'Fly again (practice)';
  show('share', true); show('res-sky-wrap', daily); show('res-vote-wrap', run !== 'custom');
  show('hud', false); show('result', true);
  renderVotes(); renderMsgs(!counted && !(init.runs.full?.ranked ?? false));
  const req = api<FinishResponse>('finish', { run, ms, rings: ringsHit, stars: starsGot, path });
  if (!counted) {
    $('res-rank').textContent = R().myBest ? fmt(R().myBest!) : '–';
    ($('res-rank').nextElementSibling as HTMLElement).textContent = 'your counted run';
    $('res-note').textContent = 'Practice flight. Only your first landed flight counts for the board. Rings still earn coins.';
    show('res-flair', false);
    const r = await req; if (r) { init.profile.coins = r.coins; renderCoins(); coinToast(r.earned); }
    return;
  }
  ($('res-rank').nextElementSibling as HTMLElement).textContent = run === 'custom' ? 'on this course' : 'on today’s board';
  const r = await req;
  if (r) {
    const cur = R(); cur.ranked = cur.ranked || r.ranked; if (r.ranked) cur.myBest = ms;
    cur.board = r.board; cur.pilots = r.pilots; init.streak = r.streak || init.streak;
    init.profile.coins = r.coins; renderCoins(); coinToast(r.earned);
    $('res-rank').textContent = r.rank ? `#${r.rank}` : '–';
    $('res-note').textContent = run === 'custom'
      ? `${r.pilots} pilot${r.pilots === 1 ? '' : 's'} landed this course. Build your own from the start screen.`
      : `${r.pilots} pilot${r.pilots === 1 ? '' : 's'} flew today’s ${run === 'sprint' ? 'sprint' : 'course'}. A new course opens tomorrow.`;
    if (r.flair) { $('res-flair').innerHTML = `Your flair here is now <b></b>`; ($('res-flair').querySelector('b') as HTMLElement).textContent = r.flair; show('res-flair', true); }
    else show('res-flair', false);
  } else {
    $('res-rank').textContent = '–'; $('res-note').textContent = 'Could not save this flight. Check your connection and fly again.';
  }
  renderMsgs(!(init.runs.full?.ranked ?? false));
}

function renderMsgs(locked: boolean) {
  const box = $('res-msgs'); box.innerHTML = '';
  SKY_MESSAGES.forEach((m, i) => {
    const b = document.createElement('button'); b.textContent = m; b.disabled = locked;
    b.addEventListener('click', async () => {
      box.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on');
      const ok = await api<{ ok: boolean }>('note', { msg: i });
      toast(ok?.ok ? 'Written in the sky for today’s pilots' : 'Land today’s counted flight first');
    });
    box.appendChild(b);
  });
}
function renderVotes() {
  const box = $('res-votes'); box.innerHTML = '';
  const total = SKIES.reduce((a, s) => a + init.votes[s], 0);
  SKIES.forEach((s) => {
    const b = document.createElement('button');
    const pct = total ? Math.round((init.votes[s] / total) * 100) : 0;
    b.innerHTML = `<span class="sw sw-${s}"></span>${LOOKS[s].name}<small>${total ? pct + '%' : 'no votes yet'}</small>`;
    if (init.myVote === s) b.classList.add('on');
    b.addEventListener('click', async () => {
      const r = await api<VoteResponse>('vote', { sky: s });
      if (r) { init.votes = r.votes; init.myVote = r.myVote; renderVotes(); toast('Vote saved for tomorrow’s sky'); }
    });
    box.appendChild(b);
  });
}
function renderBoard(rows: BoardRow[], title: string) {
  const box = $('start-board'); box.innerHTML = rows.length ? `<div class="eyebrow">${esc(title)}</div>` : '';
  rows.slice(0, 5).forEach((r, i) => {
    const line = document.createElement('div'); line.className = 'line';
    line.innerHTML = `<span class="n">${i + 1}</span>${r.avatar ? `<img src="${esc(r.avatar)}" alt="">` : '<i></i>'}<span></span><b>${fmt(r.ms)}</b>`;
    (line.children[2] as HTMLElement).textContent = `u/${r.user}`;
    box.appendChild(line);
  });
}

// ---------- live lobby (Devvit realtime) ----------
const lobby = new Map<string, { avatar: string | null; last: number }>();
let clockSkew = 0; // server time minus local time
function renderLobby() {
  const now = Date.now();
  for (const [k, v] of lobby) if (now - v.last > 9000) lobby.delete(k);
  const n = lobby.size;
  $('lobby-faces').innerHTML = [...lobby.entries()].slice(0, 6).map(([u, v]) => v.avatar ? `<img src="${esc(v.avatar)}" alt="" title="u/${esc(u)}">` : `<i>${esc(u.slice(0, 1).toUpperCase())}</i>`).join('');
  $('lobby-text').textContent = n ? `${n} pilot${n === 1 ? '' : 's'} on this screen now` : 'Nobody else here yet. Share the post and race when they join.';
  ($('race-live') as HTMLButtonElement).disabled = n === 0;
}
async function liveRacer(user: string, avatar: string | null) {
  let r = racers.find((x) => x.kind === 'live' && x.name === user);
  if (!r) {
    const craft = await makeCraft(avatar, user, null, `u/${user}  LIVE`);
    if (racers.find((x) => x.kind === 'live' && x.name === user)) { scene.remove(craft.root); return racers.find((x) => x.kind === 'live' && x.name === user)!; }
    r = { name: user, craft, path: [], kind: 'live', u: 0, x: 0, y: 0, last: performance.now(), done: null, out: false };
    racers.push(r);
  }
  return r;
}
function onLive(msg: LiveMsg) {
  if (!msg || ('user' in msg && msg.user === init.username)) return;
  if (msg.kind === 'here') { lobby.set(msg.user, { avatar: msg.avatar, last: Date.now() }); if (mode === 'menu') renderLobby(); return; }
  if (msg.kind === 'go') {
    if (mode !== 'menu' || testing || msg.by === init.username) return;
    const go = () => { joinRace(msg.race, msg.at); toast(`u/${msg.by} started a live race`); };
    if (!init.custom && msg.run && msg.run !== run && (msg.run === 'full' || msg.run === 'sprint')) void applyRun(msg.run).then(go); else go();
    return;
  }
  if (msg.kind === 'pos' && liveRace && msg.race === liveRace) {
    void liveRacer(msg.user, msg.avatar).then((r) => {
      if (msg.u > r.u - 0.02 || msg.done) r.u = msg.u;
      r.x = msg.x; r.y = msg.y; r.last = performance.now();
      if (msg.done) r.done = msg.done; if (msg.out) r.out = true;
    });
  }
}
function joinRace(race: string, atServer: number) {
  liveRace = race;
  const delay = Math.max(1500, atServer - (Date.now() + clockSkew));
  startCountdown(delay);
}

// ---------- switching courses and runs ----------
let courseKey = '';
let prefWorld: World = world;
async function setCourse(def: CourseDef | null) {
  const key = def ? `${def.seed}|${def.twist}|${def.world}` : `day${init.day}`;
  const fresh = key !== courseKey;
  if (fresh) { if (def) buildCourse(def.seed, 9, TWIST_AMP[def.twist]); else buildCourse(init.day); }
  clearCourse();
  if (def) populateCustom(def); else populateCourse();
  notesGroup.clear(); if (!def) placeNotes();
  if (fresh) { courseKey = key; deco.clear(); await setWorld(def ? def.world : prefWorld, !def); }
  else tintRocks();
}
async function applyRun(r: RunKind) {
  run = r;
  const last = rings[SPRINT_RINGS - 1];
  endU = r === 'sprint' && last ? Math.min(1, last.u + 0.03) : 1;
  rings.forEach((x) => { x.off = x.u > endU; }); stars.forEach((x) => { x.off = x.u > endU; }); rocks.forEach((x) => { x.off = x.u > endU; });
  resetRun();
  await setupRacers();
  renderStart();
}
let racerGen = 0;
async function setupRacers() {
  const gen = ++racerGen;
  for (let i = racers.length - 1; i >= 0; i--) if (racers[i]!.kind !== 'live') { scene.remove(racers[i]!.craft.root); racers.splice(i, 1); }
  const fresh: Racer[] = [];
  const tints = [0x9fd8ff, 0xffd59a, 0xc7f2b0];
  for (const [i, g] of R().ghosts.slice(0, 3).entries()) {
    fresh.push({ name: g.user, craft: await makeCraft(g.avatar, g.user, tints[i]!, `u/${g.user}`), path: g.path, kind: 'ghost', u: 0, x: 0, y: 0, last: 0, done: null, out: false });
  }
  const paces: [string, number, number, number, number][] = [['Gold pace', 6, 0.05, -7, 3], ['Silver pace', 2.5, 0.12, 7, 3], ['Bronze pace', -1, 0.2, 0, 7]];
  for (const [i, [name, sp, wob, x0, y0]] of paces.entries()) {
    if (fresh.length >= 3 && i > 0) break; // always race the gold pace; fill to three racers
    fresh.push({ name, craft: await makeCraft(null, name.slice(0, 1), [0xffd24a, 0xdfe6ef, 0xe0a070][i]!, name), path: pacePath(sp, wob, x0, y0), kind: 'pace', u: 0, x: 0, y: 0, last: 0, done: null, out: false });
  }
  if (gen !== racerGen) { fresh.forEach((f) => scene.remove(f.craft.root)); return; }
  racers.push(...fresh);
}
function renderStart() {
  const ri = R(), custom = init.custom;
  show('run-pick', !custom); show('world-pick', !custom);
  document.querySelectorAll<HTMLButtonElement>('#run-pick button').forEach((b) => b.classList.toggle('on', b.dataset.run === run));
  renderWorldPick();
  $('start-lede').textContent = custom
    ? `Built by u/${custom.by}. Thread all ${nRings()} rings, dodge the rocks, set the best time.`
    : run === 'sprint' ? 'The first six rings of today’s course. About 20 seconds, the same for every pilot.' : 'A new course every day, the same for every pilot. Thread the rings, dodge the rocks, beat today’s best.';
  const g = ri.ghosts.length;
  const facts = [`${ri.pilots} pilot${ri.pilots === 1 ? '' : 's'}${custom ? '' : ' today'}`, `${nRings()} rings`, '3 lives', g ? `race ${g} ghost${g > 1 ? 's' : ''}` : 'race the pace pilots'];
  if (ri.ranked && ri.myBest) facts.push(`your time ${fmt(ri.myBest)}`);
  $('start-facts').innerHTML = facts.map((f) => `<span>${esc(f)}</span>`).join('');
  const what = custom ? 'this course' : run === 'sprint' ? 'the sprint' : 'today’s course';
  $('fly').textContent = ri.ranked ? `Practice ${what}` : `Fly ${what}`;
  renderBoard(ri.board, custom ? 'Fastest on this course' : run === 'sprint' ? 'Today’s fastest sprints' : 'Today’s fastest');
  $('hud-day').textContent = testing ? 'Test flight' : custom ? custom.name : run === 'sprint' ? `Day ${init.day} sprint` : `Day ${init.day} · ${courseName(init.day)}`;
  $('hud-streak').textContent = init.streak > 0 ? `${init.streak}-day streak` : 'first flight';
  renderCoins();
}

// ---------- hangar ----------
function renderHangar() {
  const p = init.profile;
  renderCoins();
  (['paint', 'pet'] as const).forEach((kind) => {
    const box = $(`hangar-${kind}`); box.innerHTML = '';
    ITEMS.filter((i) => i.kind === kind).forEach((it) => {
      const owned = p.own.includes(it.id), on = p[kind] === it.id;
      const b = document.createElement('button'); b.className = 'item' + (on ? ' on' : '');
      const hex = (n: number) => n.toString(16).padStart(6, '0');
      const t = kind === 'pet' ? petTexture(it.id) : null;
      const art = kind === 'paint'
        ? `<span class="swatch" style="background:linear-gradient(135deg,#${hex(it.color!)} 62%,#${hex(it.trim!)} 62%)"></span>`
        : t ? `<img class="pet" alt="" src="${(t.image as HTMLCanvasElement).toDataURL()}">` : '<span class="pet none"></span>';
      b.innerHTML = `${art}<b></b><small>${on ? 'Flying' : owned ? 'Owned' : `${it.price} coins`}</small>`;
      (b.querySelector('b') as HTMLElement).textContent = it.name;
      b.addEventListener('click', async () => {
        if (on) return;
        if (!owned && p.coins < it.price) { toast(`You need ${it.price - p.coins} more coins`, true); return; }
        const r = await api<ShopResponse>('buy', { item: it.id });
        if (r?.ok) { init.profile = r.profile; dress(me, init.profile); renderHangar(); toast(owned ? `${it.name} equipped` : `Bought ${it.name}`); buzz(20); }
        else toast(r?.message ?? 'Could not reach the hangar. Try again', true);
      });
      box.appendChild(b);
    });
  });
}

// ---------- course builder ----------
let gate = 0;
let draftLanded = false;
const rint = (n: number) => Math.floor(Math.random() * n);
function randomDraft(): CourseDef {
  const ringsD = Array.from({ length: BUILD_RINGS }, (_, i) => (i === 0 ? 4 : rint(9)));
  const rocksD = ringsD.map((_, i) => {
    const next = ringsD[i + 1] ?? 4, n = i < 2 ? 1 : 1 + rint(2), out: number[] = [];
    while (out.length < n) { const c = rint(9); if (c !== next && !out.includes(c)) out.push(c); }
    return out;
  });
  return { name: '', twist: 'wavy', world: prefWorld, seed: 1 + rint(999999), rings: ringsD, rocks: rocksD };
}
const saveDraft = () => { try { localStorage.setItem('avi-draft', JSON.stringify(draft)); } catch { /* optional */ } };
function loadDraft(): CourseDef | null {
  try { const d = JSON.parse(localStorage.getItem('avi-draft') ?? 'null') as CourseDef | null; return d && d.rings?.length === BUILD_RINGS ? d : null; } catch { return null; }
}
async function openBuilder() {
  if (!init.username) { toast('Sign in to Reddit to build a course', true); return; }
  draft ??= loadDraft() ?? randomDraft();
  testing = true; draftLanded = false; gate = 0; liveRace = null;
  show('start', false); show('hangar', false); show('builder', true);
  await setCourse(draft); await applyRun('custom');
  renderBuilder();
}
async function closeBuilder() {
  testing = false; show('builder', false);
  await setCourse(init.custom); await applyRun(init.custom ? 'custom' : init.start === 'sprint' ? 'sprint' : 'full');
  show('start', true); renderLobby();
}
async function refreshDraft(full: boolean) {
  draftLanded = false; saveDraft();
  if (full) await setCourse(draft); else { clearCourse(); populateCustom(draft!); tintRocks(); }
  await applyRun('custom'); renderBuilder();
}
function renderBuilder() {
  const d = draft!;
  ($('b-name') as HTMLInputElement).value = d.name;
  document.querySelectorAll<HTMLButtonElement>('#b-twist button').forEach((b) => b.classList.toggle('on', b.dataset.twist === d.twist));
  document.querySelectorAll<HTMLButtonElement>('#b-world button').forEach((b) => b.classList.toggle('on', b.dataset.world === d.world));
  $('b-gate').textContent = `Ring ${gate + 1} of ${BUILD_RINGS}`;
  $('b-dots').innerHTML = d.rings.map((_, i) => `<button class="${i === gate ? 'on' : ''}" data-g="${i}" aria-label="Ring ${i + 1}"></button>`).join('');
  $('b-ring').innerHTML = Array.from({ length: 9 }, (_, c) => `<button class="${d.rings[gate] === c ? 'ring on' : ''}" data-c="${c}" aria-label="Ring spot ${c + 1}"></button>`).join('');
  $('b-rocks').innerHTML = Array.from({ length: 9 }, (_, c) => `<button class="${d.rocks[gate]!.includes(c) ? 'rock on' : ''}" data-c="${c}" aria-label="Rock spot ${c + 1}"></button>`).join('');
  const pub = $('b-publish') as HTMLButtonElement;
  pub.disabled = !draftLanded || !cleanName(d.name);
  $('b-note').textContent = !cleanName(d.name) ? 'Name your course, then land a test flight to publish it.' : draftLanded ? 'Landed. Publishing posts it to this community under your name, +100 coins.' : 'Land a test flight to prove it can be done, then publish.';
}
function wireBuilder() {
  $('b-name').addEventListener('input', (e) => { draft!.name = (e.target as HTMLInputElement).value.slice(0, 28); saveDraft(); renderBuilder(); });
  $('b-twist').addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest('button')?.dataset.twist as Twist | undefined; if (t && t !== draft!.twist) { draft!.twist = t; void refreshDraft(true); } });
  $('b-world').addEventListener('click', (e) => { const w = (e.target as HTMLElement).closest('button')?.dataset.world as World | undefined; if (w && w !== draft!.world) { draft!.world = w; void refreshDraft(true); } });
  $('b-dots').addEventListener('click', (e) => { const g = (e.target as HTMLElement).dataset.g; if (g !== undefined) { gate = Number(g); renderBuilder(); } });
  $('b-prev').addEventListener('click', () => { gate = (gate + BUILD_RINGS - 1) % BUILD_RINGS; renderBuilder(); });
  $('b-next').addEventListener('click', () => { gate = (gate + 1) % BUILD_RINGS; renderBuilder(); });
  $('b-ring').addEventListener('click', (e) => { const c = (e.target as HTMLElement).dataset.c; if (c !== undefined) { draft!.rings[gate] = Number(c); void refreshDraft(false); } });
  $('b-rocks').addEventListener('click', (e) => {
    const c = (e.target as HTMLElement).dataset.c; if (c === undefined) return;
    const g = draft!.rocks[gate]!, n = Number(c), i = g.indexOf(n);
    if (i >= 0) g.splice(i, 1); else if (g.length < 3) g.push(n); else { toast('Up to 3 rocks per gap', true); return; }
    void refreshDraft(false);
  });
  $('b-shuffle').addEventListener('click', () => { const name = draft!.name; draft = { ...randomDraft(), name, world: draft!.world }; gate = 0; void refreshDraft(true); });
  $('b-test').addEventListener('click', () => { if (mode === 'menu') { show('builder', false); startCountdown(); } });
  $('b-back').addEventListener('click', () => { void closeBuilder(); });
  $('b-publish').addEventListener('click', async () => {
    const btn = $('b-publish') as HTMLButtonElement; btn.disabled = true; btn.textContent = 'Publishing…';
    const r = await api<PublishResponse>('course', { ...draft!, name: cleanName(draft!.name) });
    btn.textContent = 'Publish to the community';
    if (r?.ok && r.url) {
      if (r.coins !== undefined) { init.profile.coins = r.coins; renderCoins(); }
      try { localStorage.removeItem('avi-draft'); } catch { /* optional */ }
      draft = null; toast('Published. +100 coins');
      setTimeout(() => navigateTo(r.url!), 700);
    } else { toast(r?.message ?? 'Could not publish. Try again', true); renderBuilder(); }
  });
}

$('fly').addEventListener('click', () => { liveRace = null; startCountdown(); });
const renderMute = () => { $('mute').textContent = muted ? 'Sound off' : 'Sound on'; $('mute').setAttribute('aria-pressed', String(!muted)); };
$('mute').addEventListener('click', () => { muted = !muted; try { localStorage.setItem('avi-mute', muted ? '1' : '0'); } catch { /* optional */ } renderMute(); });
renderMute();
$('again').addEventListener('click', () => { liveRace = null; startCountdown(); });
$('race-live').addEventListener('click', async () => {
  const r = await api<LobbyResponse>('live', { kind: 'go', run });
  if (r?.at && r.race) { clockSkew = r.now - Date.now(); joinRace(r.race, r.at); }
  else toast('Could not start the race. Try again', true);
});
$('share').addEventListener('click', async () => {
  const r = await api<{ ok: boolean; text?: string; bonus?: number }>('share', { run });
  if (r?.ok) { toast(r.bonus ? `Shared in the comments  +${r.bonus} coins` : 'Shared in the comments'); if (r.bonus) { init.profile.coins += r.bonus; renderCoins(); } }
  else if (r?.text) { try { await navigator.clipboard.writeText(r.text); toast('Copied. Paste it in the comments'); } catch { toast(r.text); } }
  else toast('Land a counted flight first');
});
$('menu').addEventListener('click', () => { liveRace = null; mode = 'menu'; resetRun(); renderStart(); show('result', false); show('start', true); renderLobby(); });
$('run-pick').addEventListener('click', (e) => {
  const r = (e.target as HTMLElement).closest('button')?.dataset.run as RunKind | undefined;
  if (r && r !== run && mode === 'menu') void applyRun(r);
});
$('open-hangar').addEventListener('click', () => { show('start', false); show('hangar', true); renderHangar(); });
$('hangar-close').addEventListener('click', () => { show('hangar', false); show('start', true); });
$('open-build').addEventListener('click', () => { void openBuilder(); });
wireBuilder();

// ---------- boot ----------
async function boot() {
  const r = await api<InitResponse>('init');
  if (r) init = r;
  run = init.start;
  await loadModels();
  await setCourse(init.custom);
  me = await makeCraft(init.avatar, init.username, null, null);
  dress(me, init.profile);
  // start sheet
  const av = init.avatar ?? '';
  ($('start-avatar') as HTMLImageElement).src = av; ($('res-avatar') as HTMLImageElement).src = av;
  if (!av) { $('start-avatar').style.visibility = 'hidden'; $('res-avatar').style.visibility = 'hidden'; }
  document.querySelectorAll<HTMLButtonElement>('#world-pick button').forEach((b) => b.addEventListener('click', () => {
    if (mode !== 'menu' || init.custom) return;
    prefWorld = b.dataset.world === 'valley' ? 'valley' : 'islands'; void setWorld(prefWorld);
  }));
  await applyRun(run);
  renderLives();
  // live lobby
  if (init.channel) {
    try { connectRealtime<LiveMsg>({ channel: init.channel, onMessage: onLive }); } catch { /* live racing is optional */ }
    const ping = async () => {
      if (mode === 'menu' && !testing) { const p = await api<LobbyResponse>('live', { kind: 'here' }); if (p) clockSkew = p.now - Date.now(); renderLobby(); }
    };
    void ping(); window.setInterval(ping, 4000);
  }
  renderLobby();
  document.body.classList.add('ready');
  Object.assign(window, { avPeek: (x: number) => { u = x; } }); // used by our screenshot script
  let last = performance.now();
  const loop = (now: number) => { const dt = Math.min((now - last) / 1000, 0.05); last = now; update(dt); renderer.render(scene, camera); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
function showErr(m: string) {
  let d = document.getElementById('errbox');
  if (!d) { d = document.createElement('div'); d.id = 'errbox'; document.body.appendChild(d); }
  d.textContent += m + '\n';
}
window.addEventListener('error', (e) => showErr('ERR ' + e.message));
window.addEventListener('unhandledrejection', (e) => showErr('REJ ' + String((e.reason as Error)?.message ?? e.reason)));
boot().catch((e: unknown) => showErr('BOOT ' + String((e as Error)?.message ?? e)));
