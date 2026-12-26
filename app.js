/* Ton nom sur le mât — Initiatives-Cœur
   Mât 3D interactif (modèle réel du bateau), plan des places, parcours de don, base de la générosité. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createSea, swellAt, SEA_Y } from './mer.js?v=91a3be46';
import { createScan } from './scan.js?v=91a3be46';

const $ = id => document.getElementById(id);
const app = $('app'), stage = $('stage'), canvas = $('gl');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isMobile = () => matchMedia('(max-width: 860px)').matches;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt1 = x => x.toFixed(1).replace('.', ',');
const fmtM = h => fmt1(h) + ' m';
const nf = n => Math.round(n).toLocaleString('fr-FR');
const plural = (n, s, p) => nf(n) + ' ' + (n > 1 ? p : s);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const REC = { on: false, draw: null, film: null };
let landingSpin = false, dirty = true, spotSlot = -1, spotWhole = false, hoverSlot = -1, dragging = false;
const getJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u); return r.json(); });
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const fdate = iso => { if (!iso) return ''; const [y, m, d] = iso.split('-').map(Number); return `${d} ${MOIS[m - 1]} ${y}`; };

/* =====================================================================  chargement : tout ce qu'il faut pour la première image part en même temps ;
   le reste (scan du cockpit, portraits, sons) attend que le bateau navigue */
const avance = (() => { const P = {}, bar = $('loadBar'); return (k, f, w) => { P[k] = [f, w ?? P[k]?.[1] ?? 1]; let a = 0, b = 0; for (const q of Object.values(P)) { a += q[0] * q[1]; b += q[1]; } if (bar) bar.style.transform = `scaleX(${(a / b).toFixed(3)})`; }; })();
[['data', 2], ['ciel', 3], ['bateau', 8], ['gpu', 4]].forEach(([k, w]) => avance(k, 0, w));
const DEB = Object.create(null), jalon = k => { DEB[k] = Math.round(performance.now()); };
const enTexte = document.documentElement.dataset.bin === 'js';          // hébergeur qui refuse les fichiers binaires : copies encodées en texte
const b64buf = b => { const t = atob(b), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u.buffer; };
const lireGLB = async () => { if (!enTexte) try { const r = await fetch('assets/imoca.glb'); if (r.ok) { const b = await r.arrayBuffer(); if (new Uint32Array(b, 0, 1)[0] === 0x46546C67) return b; } } catch (e) {} return b64buf((await import('./assets/imoca-glb.js?v=91a3be46')).default); };
const lireImg = u => new Promise((ok, non) => { const i = new Image(); i.onload = () => (i.decode ? i.decode().catch(() => {}) : Promise.resolve()).then(() => ok(i)); i.onerror = () => non(new Error(u)); i.src = u; });
const DEPART = { ciel: Promise.all([lireImg('assets/ciel-base.jpg'), lireImg('assets/ciel-gain.jpg')]).catch(() => null), wn: lireImg('assets/waternormals.png'), ecume: lireImg('assets/ecume.webp'),
  bateau: lireGLB().then(b => { avance('bateau', 0.7); return new GLTFLoader().parseAsync(b, ''); }), pano: getJSON('cockpit360/cockpit360.json').catch(() => null) };
Object.values(DEPART).forEach(p => p.catch(() => {}));

const [MAT, DON, PERS, CTP, CFG, GEO, ENF, WORLD, SOI, VOYJ] = await Promise.all(
  ['mat', 'donateurs', 'personnalites', 'contreparties', 'config', 'geo', 'enfants', 'monde', 'soignants', 'voyages'].map(n => getJSON('data/' + n + '.json').catch(e => { if (n === 'soignants') return { soignants: [] }; if (n === 'voyages') return { segments: [] }; throw e; })));
jalon('data'); avance('data', 1); const PANO = await DEPART.pano;   // le vrai cockpit, scanné (vue à 360°)
const SOIG = new Map(SOI.soignants.filter(x => x.autorise !== false).map(x => [x.id, x]));
// les fiches des personnalités peuvent être complétées sans reconstruire le site (data/personnalites.json + dossier personnalites/)

/* =====================================================================  places et donateurs */
const NR = MAT.NROWS, NC = MAT.COLS, NS = MAT.NSLOTS, Z = MAT.zones, PITCH = MAT.PITCH, CAP = MAT.CAP;
// face 0 = côté +X du modèle = bâbord (l'étrave est vers +Z) ; face 1 = tribord
const FACEN = ['Bâbord', 'Tribord'], COLN = ['A', 'B', 'C'];
const enc = (f, row, c) => (f * NR + row - 1) * NC + c;
const dec = s => { const f = Math.floor(s / (NR * NC)), r = s % (NR * NC); return { f, row: Math.floor(r / NC) + 1, col: r % NC }; };
function rowS(row) { for (const z of Z) if (row >= z.first && row < z.first + z.rows) return z.s0 + CAP + (row - z.first + .5) * PITCH; return NaN; }
function rowAt(s) { for (const z of Z) { const k = Math.floor((s - z.s0 - CAP) / PITCH); if (k >= 0 && k < z.rows) return z.first + k; } return 0; }
const hOf = s => s * MAT.A[1];                       // hauteur au-dessus du pont (le mât est incliné de 6°)
const slotLabel = sl => { const { f, row, col } = dec(sl); return `${FACEN[f]} · rang ${row} · place ${COLN[col]}`; };

const VILLES = DON.villes, DEPS = DON.deps;
const owner = new Int32Array(NS).fill(-1);
const CK = Object.assign({ w: 1.9, h: 0.84, cx: 0, cy: 1.36, z: -4.37, head: 0.085, lh: 19, cw: 122, cells: [], portraits: [] }, MAT.cockpit || {}); CK.n = CK.cells.length;
const ckOwner = new Int32Array(CK.n).fill(-1);
const LIVE = { on: false, p: '', n: '', sl: -1 };       // le nom que le donateur est en train de taper, écrit à sa vraie place
const isCk = o => !!o && o.ck >= 0;
const ckLabel = c => `Cockpit · portrait de ${ckKid(c)} · place ${ckNum(c)}`;
const D = DON.rows.map((r, i) => { const o = { i }; DON.cols.forEach((c, k) => o[c] = r[k]); return o; });
function occupy(o) {
  if (o.ck >= 0) { ckOwner[o.ck] = o.i; return; }
  if (o.perso >= 0) { const { f, row } = dec(o.slot); for (let c = 0; c < NC; c++) owner[enc(f, row, c)] = o.i; }
  else if (o.slot >= 0) owner[o.slot] = o.i;
}
D.forEach(occupy);
// démo : photos fictives de donateurs (data/config.json → photos_demo : dossier, fichiers, part des fiches qui en reçoivent une)
{ const PD = CFG.photos_demo || {}, part = PD.part ?? 0.4;      // une photo qui va avec le prénom (femme, homme ; prénoms mixtes : pas de photo)
  const FEM = new Set('Agnès Alice Ambre Amina Ana Anna Annaïg Anne Anne-Sophie Apolline Aurélie Aïssatou Brigitte Bérénice Capucine Catherine Chloé Christine Clara Clémence Constance Céline Emma Fatima Françoise Gaëlle Giulia Hannah Héloïse Hélène Inès Isabelle Jade Joséphine Julia Juliette Laetitia Leïla Lina Louise Lucie Léa Manon Margaux Marie-Charlotte Marie-Claire Marie-Hélène Marine Marion Martine Mathilde Maëlle Mei Mila Monique Morgane Nathalie Nolwenn Nouchka Pauline Romane Rose Sandrine Sarah Siobhan Sofia Soizic Solène Sophie Sylvie Valérie Yasmine Zoé Élodie Émilie'.split(' '));
  const MIX = new Set(['Camille', 'Sacha', 'Lou', 'Thi', 'Lin', 'Minh']);
  if ((PD.femmes || []).length && (PD.hommes || []).length) D.forEach(o => { if (o.ph || o.perso >= 0 || MIX.has(o.p)) return;
    const h = (Math.imul(o.i + 1, 2654435761) >>> 0) / 4294967296; if (h >= part) return; const L = FEM.has(o.p) ? PD.femmes : PD.hommes;
    o.ph = (PD.dossier || 'donateurs/photos/') + L[Math.floor(h / part * L.length) % L.length]; o.phDemo = true; }); }
const LOCAL_KEY = 'nom-sur-le-mat-dons';
try { (JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]')).forEach(o => { if (o.ck >= 0 ? ckOwner[o.ck] < 0 : owner[o.slot] < 0) { o.i = D.length; o.local = true; D.push(o); occupy(o); } }); } catch (e) {}

const norm = s => (s || '').replace(/œ/g, 'oe').replace(/Œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD')
  .replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
let byKey, bySlug;
function reindex() {
  byKey = new Map();
  D.forEach(o => { const k = norm(o.p + ' ' + o.n); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(o); });
  byKey.forEach(list => list.sort((a, b) => a.slot - b.slot).forEach((o, j) => { o.slug = norm(o.p + ' ' + o.n).replace(/ /g, '-') + (j ? '-' + (j + 1) : ''); o.dup = list.length; }));
  bySlug = new Map(D.map(o => [o.slug, o]));
}
reindex();
const PAR_KEY = 'nom-sur-le-mat-par';
let PAR = null;
try { const q = new URLSearchParams(location.search).get('par'); if (q) localStorage.setItem(PAR_KEY, q); PAR = bySlug.get(q || localStorage.getItem(PAR_KEY) || '') || null; } catch (e) {}
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j), cur = new Array(n + 1);
  for (let i = 1; i <= m; i++) { cur[0] = i; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); [prev, cur] = [cur, prev]; }
  return prev[n];
}
function search(p, n) {
  const q = norm(p + ' ' + n), q2 = norm(n + ' ' + p);
  if (byKey.has(q)) return { hits: byKey.get(q) };
  if (byKey.has(q2)) return { hits: byKey.get(q2) };
  const sims = [];
  byKey.forEach((list, k) => { const d = Math.min(lev(q, k), lev(q2, k)); const s = 1 - d / Math.max(q.length, k.length); if (s >= .78) sims.push([s, list[0]]); });
  sims.sort((a, b) => b[0] - a[0]);
  return { hits: [], close: sims.slice(0, 3).map(s => s[1]) };
}
const freeCount = () => { let n = 0; for (let i = 0; i < NS; i++) if (owner[i] < 0) n++; return n; };

/* =====================================================================  géométrie du mât */
const V3 = a => new THREE.Vector3(a[0], a[1], a[2]);
const B = V3(MAT.B), AX = V3(MAT.A), CH = V3(MAT.C), XS = V3(MAT.X);
const HC = MAT.HALF.map(p => p[0]), HA = MAT.HALF.map(p => p[1]);
const kc = s => 1 - (1 - MAT.KC_TOP) * clamp(s / MAT.L, 0, 1.2);
const kt = s => 1 - (1 - MAT.KT_TOP) * clamp(s / MAT.L, 0, 1.2);
function interp(x, xs, ys) {
  if (x <= xs[0]) return ys[0]; const n = xs.length; if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  return ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / (xs[hi] - xs[lo]);
}
function arcTab(s) {
  const k1 = kc(s), k2 = kt(s), c = HC.map(v => v * k1), a = HA.map(v => v * k2), seg = [0];
  for (let i = 1; i < c.length; i++) seg.push(seg[i - 1] + Math.hypot(c[i] - c[i - 1], a[i] - a[i - 1]));
  return { c, a, seg, a0: interp(MAT.C0 * k1, c, seg) };
}
const zoneW = s => MAT.ZONE_W0 * kc(s);
const TEXW = MAT.ZONE_W0 + 0.012;
const _n = new THREE.Vector3();
function surf(f, s, sig, off = 0, T = arcTab(s)) {
  const arc = T.a0 - sig, c = interp(arc, T.seg, T.c), a = interp(arc, T.seg, T.a);
  const dc = interp(arc + 1e-3, T.seg, T.c) - interp(arc - 1e-3, T.seg, T.c), da = interp(arc + 1e-3, T.seg, T.a) - interp(arc - 1e-3, T.seg, T.a);
  let nc = -da, na = dc; const L = Math.hypot(nc, na) || 1; nc /= L; na /= L;
  const sg = f === 0 ? 1 : -1;
  const N = CH.clone().multiplyScalar(nc).addScaledVector(XS, sg * na);
  const P = B.clone().addScaledVector(AX, s).addScaledVector(CH, c).addScaledVector(XS, sg * a).addScaledVector(N, off);
  return { P, N };
}
function profileRing(s) {           // profil complet (face 0 / bâbord de l'arrière vers l'avant, puis tribord)
  const k1 = kc(s), k2 = kt(s), out = [];
  for (let i = 0; i < HC.length; i++) out.push([HC[i] * k1, HA[i] * k2]);
  for (let i = HC.length - 2; i > 0; i--) out.push([HC[i] * k1, -HA[i] * k2]);
  return out;
}
function radiusAt(s, th) {           // distance de l'axe à la surface dans la direction th (0 = bâbord, π = tribord, π/2 = avant)
  const dc = Math.sin(th), da = Math.cos(th), ring = profileRing(s); let best = 0.14;
  for (let i = 0; i < ring.length; i++) {
    const [c1, a1] = ring[i], [c2, a2] = ring[(i + 1) % ring.length];
    const ex = c2 - c1, ey = a2 - a1, det = dc * (-ey) - da * (-ex);
    if (Math.abs(det) < 1e-9) continue;
    const t = (c1 * (-ey) - a1 * (-ex)) / det, u = (dc * a1 - da * c1) / det;
    if (t > 0 && u >= 0 && u <= 1) { best = t; break; }
  }
  return best;
}
function orient(g) {
  const p = g.attributes.position, n = g.attributes.normal, ix = g.index.array;
  const a = new THREE.Vector3().fromBufferAttribute(p, ix[0]), b = new THREE.Vector3().fromBufferAttribute(p, ix[1]), c = new THREE.Vector3().fromBufferAttribute(p, ix[2]);
  const gn = b.sub(a).cross(c.sub(a)); const vn = new THREE.Vector3().fromBufferAttribute(n, ix[0]);
  if (gn.dot(vn) < 0) for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  return g;
}
function gridGeom(P, N, UV, nr, nc) {
  const g = new THREE.BufferGeometry(), idx = [];
  for (let i = 0; i < nr - 1; i++) for (let j = 0; j < nc - 1; j++) {
    const a = i * nc + j, b = a + 1, c = a + nc, d = c + 1; idx.push(a, c, b, b, c, d);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  if (UV) g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(idx);
  return orient(g);
}

/* =====================================================================  scène */
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); renderer.debug.checkShaderErrors = /[?&]debug/.test(location.search);
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = CFG.exposition ?? 1.0;   // « Neutral » garde les rouges de la décoration
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.03, 20000), FOV0 = camera.fov;
/* ---------- ciel : HDRI « Kloofendal 48d partly cloudy (pure sky) », Poly Haven, CC0 (le ciel du live et du simulateur)
   Fond, lumière d'ambiance du bateau (environnement), reflets de la mer. Le soleil de la scène est celui de l'image. */
const tl = new THREE.TextureLoader();
const SKY_YAW = THREE.MathUtils.degToRad(CFG.ciel_rotation ?? 0);        // tourne le ciel : le soleil, par l'avant bâbord, éclaire les noms de ce flanc
let skyHDR = null, skyLDR = false; const imgTex = (img, o) => { const t = new THREE.Texture(img); Object.assign(t, o); t.needsUpdate = true; return t; };
{ const im = await DEPART.ciel; jalon('ciel'); avance('ciel', 1);
  if (im) try {                                     // image claire + carte de gain (format Ultra HDR, séparé en deux fichiers) → lumière réelle, en une passe
    const [A, G] = im.map(i => imgTex(i, { generateMipmaps: false, minFilter: THREE.LinearFilter, colorSpace: THREE.NoColorSpace }));
    const rt = new THREE.WebGLRenderTarget(A.image.naturalWidth, A.image.naturalHeight, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    const m = new THREE.ShaderMaterial({ uniforms: { A: { value: A }, G: { value: G } }, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `precision highp float; uniform sampler2D A, G; varying vec2 v; void main(){ vec3 s = texture2D(A, v).rgb, h = (s + 6.127e-5) * exp2(texture2D(G, v).rgb * 6.7802) - 6.127e-5;
        gl_FragColor = vec4(min(mix(pow(max(h, 0.) * .9478672986 + .0521327014, vec3(2.4)), h * .0773993808, vec3(lessThan(h, vec3(.04045)))), 65000.), 1.); }` });
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m), sc = new THREE.Scene(); q.frustumCulled = false; sc.add(q); renderer.setRenderTarget(rt); renderer.render(sc, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)); renderer.setRenderTarget(null);
    skyHDR = rt.texture; A.dispose(); G.dispose(); m.dispose(); q.geometry.dispose();
  } catch (e) { skyHDR = null; renderer.setRenderTarget(null); }
  if (!skyHDR) { skyHDR = await tl.loadAsync('assets/sky.jpg'); skyHDR.colorSpace = THREE.SRGBColorSpace; skyHDR.needsUpdate = true; skyLDR = true; } }
skyHDR.mapping = THREE.EquirectangularReflectionMapping; skyHDR.wrapS = THREE.RepeatWrapping; skyHDR.minFilter = THREE.LinearFilter; skyHDR.generateMipmaps = false;
const rotY = (v, a) => new THREE.Vector3(v.x * Math.cos(a) - v.z * Math.sin(a), v.y, v.x * Math.sin(a) + v.z * Math.cos(a));
// le soleil : le point le plus lumineux de l'image (sens de lecture de three : equirectUv)
const sunDir = (() => {
  if (skyLDR) return new THREE.Vector3(0.62, 0.56, 0.55).normalize(); const W = 4096, H = 2048, bx = 2440, by = 478;   // position du soleil, relevée une fois pour toutes dans l'image
  const u = (bx + 0.5) / W, v = 1 - (by + 0.5) / H, phi = (u - 0.5) * 2 * Math.PI, th = (v - 0.5) * Math.PI;   // inverse d'equirectUv (image retournée)
  return rotY(new THREE.Vector3(Math.cos(th) * Math.cos(phi), Math.sin(th), Math.cos(th) * Math.sin(phi)), SKY_YAW).normalize();
})();
// l'heure : jour (0,0), couchant (1,0), nuit (0,1). Le ciel photographié donne les nuages ; le couchant et la nuit sont calculés
let heure = 'jour';
const TODU = { tod: { value: new THREE.Vector2(0, 0) }, tdir: { value: sunDir } }, SUN_DAY = sunDir.clone();
const SKY_GLSL = `uniform sampler2D sky; uniform float skyYaw, skyGain; uniform vec2 tod; uniform vec3 tdir;
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  vec3 todSky(vec3 k, vec3 d){ float y = max(d.y, 0.), cl = clamp((k.r / max(k.b, .01) - .52) * 2.1, 0., 1.) * smoothstep(0., .06, y), m = max(dot(d, tdir), 0.);
    vec3 du = mix(vec3(1.05, .46, .17), mix(vec3(.62, .36, .40), vec3(.10, .17, .36), smoothstep(.12, .7, y)), smoothstep(0., .20, y)); du += vec3(1., .42, .12) * (pow(m, 6.) * .35 + pow(m, 60.) * .9); du = mix(du, vec3(.95, .44, .34) * (.45 + .75 * pow(m, 2.)), cl * .72); du += vec3(12., 6., 2.4) * smoothstep(.99955, .99985, m);
    vec3 ni = mix(vec3(.030, .050, .090), vec3(.0045, .009, .024), smoothstep(0., .5, y)); vec2 g = vec2(atan(d.z, d.x) * 60., asin(clamp(d.y, -1., 1.)) * 60.), c = floor(g); float r = h21(c), s = step(.972, r) * smoothstep(.12, .0, length(fract(g) - .5 - (vec2(h21(c + 7.), h21(c + 3.)) - .5) * .6));
    ni += vec3(.75, .85, 1.) * s * (.25 + r * .0 + .9 * h21(c + 11.)) * (1. - cl) * smoothstep(.02, .2, y); ni = mix(ni, vec3(.040, .055, .085) * (.5 + 1.8 * pow(m, 3.)), cl * .75); ni += vec3(.55, .68, .95) * (pow(m, 90.) * .10 + smoothstep(.99965, .9998, m) * 2.6);
    return mix(mix(k, du, tod.x), ni, tod.y); }
  vec3 skyAt(vec3 d){ float c = cos(-skyYaw), s = sin(-skyYaw); d = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
    vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1., 1.)) * 0.31830988 + 0.5); vec3 k = clamp(texture2D(sky, uv).rgb * skyGain, 0., 60.); float y = max(d.y, 0.);
    k *= mix(vec3(1.), vec3(.93, 1.02, 1.12), (1. - smoothstep(.2, .9, k.r)));                       // bleus un peu plus francs
    k = mix(k, vec3(.60, .74, .88), exp(-y * 9.) * .62); if (tod.x + tod.y > .001) { float c2 = cos(skyYaw), s2 = sin(skyYaw); k = todSky(k, vec3(d.x * c2 - d.z * s2, d.y, d.x * s2 + d.z * c2)); } return k; }`;
const skyU = () => ({ tod: TODU.tod, tdir: TODU.tdir, sky: { value: skyHDR }, skyYaw: { value: SKY_YAW }, skyGain: { value: skyLDR ? 1.0 : 1.12 } });
const mkDome = () => { const m = new THREE.Mesh(new THREE.SphereGeometry(9000, 64, 32), new THREE.ShaderMaterial({ uniforms: skyU(), side: THREE.BackSide, depthWrite: false,
  vertexShader: 'varying vec3 vD; void main(){ vD = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vD, 1.); }',
  fragmentShader: SKY_GLSL + `varying vec3 vD; void main(){ vec3 d = normalize(vD); d.y = max(d.y, 0.002); gl_FragColor = vec4(skyAt(d), 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }` })); m.renderOrder = -1; m.frustumCulled = false; return m; };
const dome = mkDome(); scene.add(dome);
const envScene = new THREE.Scene(); envScene.add(mkDome());
const envSea = new THREE.Mesh(new THREE.CircleGeometry(5000, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x12384f, toneMapped: false }));
envSea.position.y = -2; envScene.add(envSea);
const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }); const cubeCam = new THREE.CubeCamera(0.5, 20000, cubeRT); cubeCam.position.set(0, 15, 0); cubeCam.update(renderer, envScene);
const ENV = cubeRT.texture;
let envRT = null; const envBake = () => { cubeCam.update(renderer, envScene); const pm = new THREE.PMREMGenerator(renderer), o = envRT; envRT = pm.fromCubemap(cubeRT.texture); if (scene.environment || !o) scene.environment = envRT.texture; pm.dispose(); if (o) o.dispose(); };
envBake(); scene.environmentIntensity = 0.72;
const sun = new THREE.DirectionalLight(0xfff0da, 2.45); sun.position.copy(sunDir).multiplyScalar(60); scene.add(sun);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = isMobile() ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap; sun.castShadow = true; { const n = isMobile() ? 1024 : 2048; sun.shadow.mapSize.set(n, n); }
Object.assign(sun.shadow.camera, { left: -21, right: 21, top: 24, bottom: -20, near: 10, far: 140 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.target.position.set(0, 10, 0); sun.position.y += 10; scene.add(sun.target);
const fill = new THREE.DirectionalLight(0xcfe0ff, 0.35); fill.position.set(-35, 14, -18); scene.add(fill);     // lumière renvoyée par le ciel, côté ombre
const hemi0 = new THREE.HemisphereLight(0xcfe2ff, 0x2a5a74, 0.35); scene.add(hemi0);
const frontale = new THREE.PointLight(0xffe2b8, 0, 9, 1.2);          // la nuit, une lampe frontale éclaire ce que l'on regarde de près

/* ---------- mer : voir mer.js */
const wn = imgTex(await DEPART.wn, {}), ecume = imgTex(await DEPART.ecume, {}); wn.wrapS = wn.wrapT = THREE.RepeatWrapping; wn.anisotropy = 4;
ecume.wrapS = ecume.wrapT = THREE.RepeatWrapping; ecume.anisotropy = renderer.capabilities.getMaxAnisotropy();

const BOAT_SPEED = CFG.vitesse_ms ?? 8.2;                       // m/s (≈ 16 nœuds) : la mer défile, le bateau navigue
const rig = new THREE.Group(); scene.add(rig);
const boat = new THREE.Group(); rig.add(boat);
// la caméra : solidaire du bateau de près (les noms ne bougent pas à l'écran), stabilisée comme un drone de loin (horizon droit, c'est le bateau qui gîte et tangue)
const camRig = new THREE.Group(); scene.add(camRig); camRig.add(camera); camera.add(frontale); frontale.position.set(0, 0.12, 0.05);
const _q0 = new THREE.Quaternion(), _cw = new THREE.Vector3();
function placeCamRig() {
  const p = camera.position, dm = Math.hypot(p.x, p.z + 0.9 + 0.107 * p.y) + Math.max(0, p.y - 32), dc = p.distanceTo(CK_EYE0), k = THREE.MathUtils.smoothstep(Math.min(dm, dc), 3, 15);
  camRig.quaternion.copy(rig.quaternion).slerp(_q0, k); camRig.position.copy(rig.position).multiplyScalar(1 - k);
  if (k > 0) { _cw.copy(p).applyQuaternion(camRig.quaternion).add(camRig.position); const lo = SEA_Y + 1.1 + swellAt(_cw.x, _cw.z, seaT, seaT * BOAT_SPEED) - _cw.y; if (lo > 0) camRig.position.y += lo * k; }
}
const CK_EYE0 = new THREE.Vector3(0, 1.36, -4.9); let seaT = 0;
{ const up = rig.updateMatrixWorld.bind(rig); rig.updateMatrixWorld = f => { up(f); placeCamRig(); camRig.updateMatrixWorld(true); }; }
const sea = createSea({ renderer, scene, rig, sun, sunDir, skyGLSL: SKY_GLSL, skyUniforms: skyU, nmap: wn, ecume, mobile: isMobile(), amp: CFG.mer_amplitude ?? 1 });
function seaStep(t) {
  seaT = t; const close = nav.d < 1.3 && !camOverride && !ck.on, inside = ck.on && PANO && pano.a > 0.97;
  rig.updateMatrixWorld(true); sea.update(t, t * BOAT_SPEED, BOAT_SPEED, camera, [dome, cabFond, ...(scan ? [scan.group] : []), ...(cab ? [cab.group] : [])], { calm: close || inside }); if (scan) { const cp = camera.position; scanU.bInv.value.copy(boat.matrixWorld).invert(); scan.U.dehors.value = cp.z < -7.3 || cp.z > -4.2 || Math.abs(cp.x) > 1.95 || cp.y > 2.2 ? 1 : 0; _sph.center.set(0, 1.4, -5.7).applyMatrix4(boat.matrixWorld); _fr.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); scan.group.visible = _fr.intersectsSphere(_sph); layerScans(); scan.update(camera); if (cab) cab.update(camera); placeCabTags(); }
}

// --- modèle du bateau (visite 3D d'Ulysse, déco 2026) : on retire le fût d'origine (très simplifié) et on pose le mât lissé
const gltf = await DEPART.bateau; jalon('bateau'); avance('bateau', 1);
{ const vu = new Set(); gltf.scene.traverse(o => {                       // sommets rangés sur 16 bits (outils : alleger_glb.py) : on les remet en mètres
    const g = o.geometry; if (!g || vu.has(g)) return; vu.add(g); const Q = g.userData.q || {};
    for (const [n, k] of [['position', 'POSITION'], ['uv', 'TEXCOORD_0'], ['uv1', 'TEXCOORD_1'], ['color', 'COLOR_0'], ['normal', null]]) {
      const a = g.attributes[n], q = k && Q[k]; if (!a || (k && !q)) continue; const c = a.itemSize, d = new Float32Array(a.count * c);
      for (let i = 0; i < a.count; i++) for (let j = 0; j < c; j++) { const v = a.getComponent(i, j); d[i * c + j] = q ? q[j] + v * q[c + j] : v; }
      g.setAttribute(n, new THREE.BufferAttribute(d, c)); }
    g.computeBoundingBox(); g.computeBoundingSphere(); }); }
// modèle 2026 (déco actuelle, pièces nommées) : grand-voile haute et J0 du même bord, foil sous le vent baissé,
// les autres voiles (ris, J2-J4, gennakers, spi) masquées ; recalé sur le repère de l'ancien modèle (mât, cockpit, plaques)
{
  let named = false; gltf.scene.traverse(o => { if (o.name === 'sail_MS_R') named = true; });
  if (named) {
    const SHOW = new Set(['sail_MS_R', 'sail_J0_R', 'foils_L_down', 'foils_R_up', 'fin_L_down', 'fin_R_down', 'boat_stick_M']), VAR = /^(sail_|foils_|fin_|boat_stick_)/;
    gltf.scene.traverse(o => { if (VAR.test(o.name)) o.visible = SHOW.has(o.name); });
    gltf.scene.position.set(-0.030, 0.3956, 0.3747);
  }
}
gltf.scene.updateMatrixWorld(true);
gltf.scene.traverse(o => {
  if (!o.isMesh || !o.material || o.material.name !== 'casquette.001') return;
  const g = o.geometry, pos = g.attributes.position, idx = g.index.array, keep = [], v = new THREE.Vector3(), ys = [0, 0, 0];
  for (let i = 0; i < idx.length; i += 3) {
    for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, idx[i + k]).applyMatrix4(o.matrixWorld); ys[k] = v.y; }
    if (Math.max(...ys) - Math.min(...ys) > 20) continue; keep.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  g.setIndex(keep);
});
gltf.scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
// matières : gelcoat verni pour la coque et le roof, voiles mates et translucides (le soleil passe au travers), carbone verni
const SAILU = { sunI: { value: 1 }, amb: { value: 1 }, time: { value: 0 }, sunV: { value: new THREE.Vector3() } };
{
  const seen = new Set();
  gltf.scene.traverse(o => { if (!o.isMesh) return; for (const m of [].concat(o.material)) {
    if (seen.has(m)) continue; seen.add(m); const n = m.name || '';
    for (const k of ['map', 'normalMap']) if (m[k]) { m[k].anisotropy = renderer.capabilities.getMaxAnisotropy(); m[k].needsUpdate = true; }
    if (m.specularColor) m.specularColor.set(1, 1, 1); m.metalness = 0;
    if (/^casquette/.test(n)) Object.assign(m, { roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.07 });
    else if (/^(carbone|manivelle)/.test(n)) Object.assign(m, { roughness: 0.45, clearcoat: 0.7, clearcoatRoughness: 0.2 });
    else if (/^(blanc|jaune|rouge)/.test(n)) Object.assign(m, { roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.12 });
    else if (n === 'panneau_solaire') Object.assign(m, { roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.03 });
    else if (/hublot/.test(n)) Object.assign(m, { roughness: 0.05, clearcoat: 1 });
    else if (/^imoca_bridge|^imoca_nav/.test(n)) m.roughness = 0.4;
    else if (/^(sail_MS|J0|J2|J3|J4|large_g|small_g|spi)/.test(n)) {
      const main = /^sail_MS/.test(n); m.roughness = 0.62; if (m.normalScale) m.normalScale.set(1.15, 1.15);
      m.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, { uT: SAILU.time, uSun: SAILU.sunV, uSunI: SAILU.sunI });
        // frémissement : quelques centimètres près de la chute, l'onde court vers l'arrière
        sh.vertexShader = 'uniform float uT; varying vec3 vSP;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          vSP = (modelMatrix * vec4(position, 1.)).xyz;`);
        sh.fragmentShader = 'uniform vec3 uSun; uniform float uSunI; varying vec3 vSP;\n' + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          { float b = max(dot(-normal, uSun), 0.); vec3 tc = diffuseColor.rgb * diffuseColor.rgb * .55 + diffuseColor.rgb * .45; reflectedLight.directDiffuse += tc * vec3(1., .90, .74) * (.02 + .80 * b) * uSunI * ${main ? '1.15' : '0.95'}; }`);
      };
    }
    m.needsUpdate = true;
  } });
}
boat.add(gltf.scene);

const paint = new THREE.MeshPhysicalMaterial({ color: 0xd3d9df, roughness: 0.36, clearcoat: 0.8, clearcoatRoughness: 0.08 });
{
  const ss = []; for (let s = -0.35; s < MAT.L; s += 0.5) ss.push(s); ss.push(MAT.L);
  const P = [], N = []; let nc = 0;
  for (const s of ss) {
    const ring = profileRing(s); ring.push(ring[0]); nc = ring.length;
    for (let i = 0; i < ring.length; i++) {
      const [c, a] = ring[i], [c2, a2] = ring[(i + 1) % (ring.length - 1)], [c0, a0] = ring[(i - 1 + ring.length - 1) % (ring.length - 1)];
      let tn = [c2 - c0, a2 - a0], nn = [-tn[1], tn[0]]; if (nn[0] * c + nn[1] * a < 0) nn = [-nn[0], -nn[1]]; const L = Math.hypot(...nn) || 1;
      const p = B.clone().addScaledVector(AX, s).addScaledVector(CH, c).addScaledVector(XS, a), n = CH.clone().multiplyScalar(nn[0] / L).addScaledVector(XS, nn[1] / L);
      P.push(p.x, p.y, p.z); N.push(n.x, n.y, n.z);
    }
  }
  const tube = new THREE.Mesh(gridGeom(P, N, null, ss.length, nc), paint); tube.castShadow = true; boat.add(tube);
}
// ferrures de haubans (deux flancs) et tête de mât
const carbon = new THREE.MeshPhysicalMaterial({ color: 0x15171a, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.15 });
const basisAt = (f, P) => { const m = new THREE.Matrix4(); m.makeBasis(CH, AX, XS.clone().multiplyScalar(f === 0 ? 1 : -1)); if (f === 1) m.makeBasis(CH.clone().negate(), AX, XS.clone().negate()); m.setPosition(P); return m; };
for (const f of [0, 1]) {
  const g = new THREE.Group(); g.matrixAutoUpdate = false; g.matrix.copy(basisAt(f, surf(f, MAT.TANG, 0.03).P));
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.16, 0.022), carbon); plate.position.z = 0.004; g.add(plate);
  const lug = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.006, 10, 24), new THREE.MeshPhongMaterial({ color: 0x9aa0a8, specular: 0xffffff, shininess: 120 }));
  lug.position.set(0, -0.05, 0.032); lug.rotation.y = Math.PI / 2; g.add(lug); boat.add(g);
}
const anemo = new THREE.Group();
{
  const grp = new THREE.Group(); grp.matrixAutoUpdate = false; grp.matrix.makeBasis(CH, AX, XS); grp.matrix.setPosition(B);
  const S0 = MAT.S_TOP, C0 = -0.085, white = new THREE.MeshPhongMaterial({ color: 0xf2f2ef, specular: 0x555555, shininess: 60 });
  const add = (geo, mat, c, s, x = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(c, s, x); grp.add(m); return m; };
  add(new THREE.BoxGeometry(0.22, 0.05, 0.12), carbon, C0 + 0.01, S0 + 0.025);
  add(new THREE.BoxGeometry(0.30, 0.04, 0.06), carbon, C0 + 0.16, S0 + 0.06);
  add(new THREE.CylinderGeometry(0.028, 0.032, 0.05, 20), carbon, C0 + 0.02, S0 + 0.075);
  add(new THREE.SphereGeometry(0.03, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x666655 }), C0 + 0.02, S0 + 0.1);
  add(new THREE.CylinderGeometry(0.006, 0.009, 0.78, 10), white, C0 - 0.10, S0 + 0.44);
  add(new THREE.CylinderGeometry(0.016, 0.016, 0.07, 12), carbon, C0 - 0.10, S0 + 0.07);
  const WX = C0 + 0.27, WS = S0 + 0.08;
  add(new THREE.CylinderGeometry(0.011, 0.014, 0.40, 12), carbon, WX, WS + 0.20);
  add(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 14), carbon, WX, WS + 0.43);
  anemo.position.set(WX, WS + 0.50, 0);
  const cupGeo = new THREE.SphereGeometry(0.022, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  for (let k = 0; k < 3; k++) {
    const h = new THREE.Group(); h.rotation.y = k * 2 * Math.PI / 3;
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.08, 6), carbon); arm.rotation.z = Math.PI / 2; arm.position.x = 0.04; h.add(arm);
    const cup = new THREE.Mesh(cupGeo, carbon); cup.position.x = 0.085; cup.rotation.x = Math.PI / 2; h.add(cup); anemo.add(h);
  }
  grp.add(anemo);
  add(new THREE.CylinderGeometry(0.004, 0.004, 0.2, 8), carbon, WX - 0.1, WS + 0.44).rotation.z = Math.PI / 2;
  const fin = new THREE.Shape(); fin.moveTo(0, 0); fin.lineTo(-0.11, 0); fin.lineTo(-0.13, 0.07); fin.lineTo(-0.04, 0.035); fin.lineTo(0, 0);
  add(new THREE.ExtrudeGeometry(fin, { depth: 0.003, bevelEnabled: false }), carbon, WX - 0.17, WS + 0.44);
  boat.add(grp);
}

/* =====================================================================  autocollants (textures dessinées à la volée) */
const STICK_FONT = '"Barlow Condensed", "Arial Narrow", "Roboto Condensed", sans-serif';
try { const f1 = new FontFace('Barlow Condensed', 'url(fonts/barlow-condensed-latin-600-normal.woff2)', { weight: '600' });
      const f2 = new FontFace('Barlow Condensed', 'url(fonts/barlow-condensed-latin-700-normal.woff2)', { weight: '700' });
      document.fonts.add(await f1.load()); document.fonts.add(await f2.load()); } catch (e) {}
const TR = 40, TXD_HI = isMobile() ? 1800 : 2048, TXD_LO = 140, MAXHI = isMobile() ? 8 : 12;
const tiles = [], decalMeshes = [];
let pickMode = false;
for (const f of [0, 1]) for (const z of Z) {
  const nT = Math.ceil(z.rows / TR);
  for (let k = 0; k < nT; k++) {
    const r0 = z.first + k * TR, r1 = Math.min(z.first + z.rows, r0 + TR), last = r1 === z.first + z.rows;
    const sLo = k === 0 ? z.s0 : z.s0 + CAP + (r0 - z.first) * PITCH, sHi = last ? z.s1 : z.s0 + CAP + (r1 - z.first) * PITCH;
    tiles.push({ f, r0, r1, sLo, sHi, capLo: k === 0, capHi: last, zi: Z.indexOf(z) });
  }
}
const maxAniso = renderer.capabilities.getMaxAnisotropy();
for (const t of tiles) {
  const ns = Math.max(2, Math.ceil((t.sHi - t.sLo) / 0.04) + 1), nc = 22, P = [], N = [], UV = [], su = t.f === 0 ? 1 : -1;
  for (let i = 0; i < ns; i++) {
    const s = t.sLo + (t.sHi - t.sLo) * i / (ns - 1), T = arcTab(s), w = zoneW(s);
    for (let j = 0; j < nc; j++) {
      const sig = -w / 2 + w * j / (nc - 1), { P: p, N: n } = surf(t.f, s, sig, 0.0008, T);
      P.push(p.x, p.y, p.z); N.push(n.x, n.y, n.z); UV.push(0.5 + su * sig / TEXW, i / (ns - 1));
    }
  }
  t.lo = document.createElement('canvas'); t.lo.width = Math.round(TEXW * TXD_LO); t.lo.height = Math.max(8, Math.round((t.sHi - t.sLo) * TXD_LO));
  t.loTex = new THREE.CanvasTexture(t.lo); t.loTex.colorSpace = THREE.SRGBColorSpace; t.loTex.anisotropy = maxAniso;
  t.mat = new THREE.MeshStandardMaterial({ map: t.loTex, color: 0xdfe1e2, roughness: 0.55, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  t.mat.onBeforeCompile = sh => { sh.uniforms.uSun = SAILU.sunV; sh.uniforms.uAmb = SAILU.amb;      // côté ombre, la mer et les voiles renvoient de la lumière : les noms restent lisibles
    sh.fragmentShader = 'uniform vec3 uSun; uniform float uAmb;\n' + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      reflectedLight.indirectDiffuse += diffuseColor.rgb * uAmb * vec3(.62, .60, .57) * (1. - clamp(dot(normal, uSun) * 2.2, 0., 1.));`); };
  t.mesh = new THREE.Mesh(gridGeom(P, N, UV, ns, nc), t.mat); t.mesh.userData.tile = t;
  boat.add(t.mesh); decalMeshes.push(t.mesh);
  drawTile(t, t.lo, TXD_LO, false); t.loTex.needsUpdate = true;
}
const hiPool = [];
function heartPath(ctx, cx, cy, size) {
  ctx.beginPath();
  for (let i = 0; i <= 40; i++) { const th = i / 40 * Math.PI * 2, x = 16 * Math.sin(th) ** 3, y = 13 * Math.cos(th) - 5 * Math.cos(2 * th) - 2 * Math.cos(3 * th) - Math.cos(4 * th), k = size / 32;
    i ? ctx.lineTo(cx + k * x, cy - k * y - k * 1.5) : ctx.moveTo(cx + k * x, cy - k * y - k * 1.5); }
  ctx.closePath();
}
const CAPTXT = ['INITIATIVES-CŒUR · MERCI !', 'MÉCÉNAT CHIRURGIE CARDIAQUE', 'ILS ONT DU CŒUR', 'BON VENT VIOLETTE !'];
function fitName(ctx, o, maxW, rowPx, bold) {
  const full = o.p + ' ' + o.n; let size = rowPx * 0.62;
  ctx.font = `${bold ? 700 : 600} ${size}px ${STICK_FONT}`;
  const w = ctx.measureText(full).width;
  if (w <= maxW) return { lines: [full], size };
  const s1 = size * maxW / w;
  if (s1 >= rowPx * 0.46) return { lines: [full], size: s1 };
  ctx.font = `${bold ? 700 : 600} ${rowPx * 0.40}px ${STICK_FONT}`;
  const w2 = Math.max(ctx.measureText(o.p).width, ctx.measureText(o.n).width);
  return { lines: [o.p, o.n], size: rowPx * 0.40 * Math.min(1, maxW / w2) };
}
// places libres : en attendant un nom, on les habille (cœurs pâles, portraits d'enfants, petites phrases) pour que le mât ne paraisse pas vide
function FILL_TXT() { return FILL_TXT.v || (FILL_TXT.v = ['Bon vent Violette !', 'Chaque don compte', 'Un cœur, un enfant', 'Tous dans le même bateau', "Cap sur l'espoir", "Merci d'être à bord", 'Pour les enfants du monde', 'Ton nom ici ?', 'Ensemble, plus loin', 'Le cœur au large']); }
function KIDIMG() {
  if (!KIDIMG.v) KIDIMG.v = ENF.enfants.filter(k => k.photo).map(k => { const im = new Image(); im.kid = k; im.onload = () => { clearTimeout(KIDIMG.t); KIDIMG.t = setTimeout(() => { try { redrawAll(); drawCk(); } catch (e) {} }, 400); }; im.src = k.photo; return im; });
  return KIDIMG.v;
}
function fhash(n) { let x = Math.imul(n + 0x9e37, 2654435761) >>> 0; x ^= x >>> 13; x = Math.imul(x, 0x5bd1e995) >>> 0; return (x ^ (x >>> 15)) >>> 0; }
function drawFiller(ctx, key, x0, x1, yc, rowPx, hi) {
  const h = fhash(key), k = h % 100, cx = (x0 + x1) / 2, cw = x1 - x0;
  if (!hi) { if (k < 60) { ctx.fillStyle = 'rgba(206,17,30,.16)'; heartPath(ctx, cx, yc, rowPx * .5); ctx.fill(); } return; }
  const KI = KIDIMG();
  if (k >= 44 && k < 64 && KI.length) {
    const im = KI[(h >>> 8) % KI.length];
    if (im.complete && im.naturalWidth) { const r = rowPx * .4, W = im.naturalWidth, H = im.naturalHeight, c = kCad(im.kid), S = Math.min(W, H, c.t * W / .6), sx = clamp(c.x * W - S / 2, 0, W - S), sy = clamp(c.y * H - S / 2, 0, H - S);
      ctx.save(); ctx.globalAlpha = .6; ctx.beginPath(); ctx.arc(cx, yc, r, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(im, sx, sy, S, S, cx - r, yc - r, 2 * r, 2 * r); ctx.restore();
      ctx.strokeStyle = 'rgba(206,17,30,.3)'; ctx.lineWidth = Math.max(1, rowPx * .035); ctx.beginPath(); ctx.arc(cx, yc, r, 0, Math.PI * 2); ctx.stroke(); return; }
  }
  if (k >= 64) {
    const FT = FILL_TXT(), txt = FT[(h >>> 4) % FT.length]; let size = rowPx * .4; ctx.font = `italic 500 ${size}px ${STICK_FONT}`;
    const tw = ctx.measureText(txt).width; if (tw > cw * .88) { size *= cw * .88 / tw; ctx.font = `italic 500 ${size}px ${STICK_FONT}`; }
    ctx.fillStyle = txt === 'Ton nom ici ?' ? 'rgba(43,150,98,.75)' : 'rgba(110,122,138,.72)'; ctx.fillText(txt, cx, yc + size * .05); return;
  }
  ctx.fillStyle = 'rgba(206,17,30,.2)'; heartPath(ctx, cx, yc, rowPx * .6); ctx.fill();
}
function drawTile(t, cv, TXD, hi) {
  const ctx = cv.getContext('2d'), W = cv.width, H = cv.height, su = t.f === 0 ? 1 : -1;
  const xOf = sig => (0.5 + su * sig / TEXW) * W, yOf = s => (t.sHi - s) * TXD, rowPx = PITCH * TXD;
  ctx.fillStyle = '#fafaf7'; ctx.fillRect(0, 0, W, H);
  // bords du vinyle
  ctx.strokeStyle = 'rgba(160,165,172,.9)'; ctx.lineWidth = Math.max(1, TXD / 900);
  for (const sg of [-1, 1]) { ctx.beginPath(); ctx.moveTo(xOf(sg * zoneW(t.sLo) / 2) - sg * su * 2, H); ctx.lineTo(xOf(sg * zoneW(t.sHi) / 2) - sg * su * 2, 0); ctx.stroke(); }
  const cap = (sa, sb, kind) => {
    const w = zoneW((sa + sb) / 2), xa = xOf(-w / 2 + 0.008), xb = xOf(w / 2 - 0.008), x0 = Math.min(xa, xb), x1 = Math.max(xa, xb);
    const y0 = yOf(sb) + rowPx * .12, y1 = yOf(sa) - rowPx * .12;
    ctx.fillStyle = '#ce111e'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    if (!hi) return;
    ctx.fillStyle = '#fff';
    if (kind === 'txt') {
      const txt = CAPTXT[(t.zi * 2 + t.f) % CAPTXT.length]; let size = (y1 - y0) * 0.55;
      ctx.font = `700 ${size}px ${STICK_FONT}`; const tw = ctx.measureText(txt).width; if (tw > (x1 - x0) * .9) size *= (x1 - x0) * .9 / tw;
      ctx.font = `700 ${size}px ${STICK_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, (x0 + x1) / 2, (y0 + y1) / 2 + size * .04);
    } else {
      const hs = (y1 - y0) * .62, n = Math.floor((x1 - x0) / (hs * 1.7));
      for (let k = 0; k < n; k++) { heartPath(ctx, (x0 + x1) / 2 + (k - (n - 1) / 2) * hs * 1.7, (y0 + y1) / 2, hs); ctx.fill(); }
    }
  };
  if (t.capLo) cap(t.sLo, t.sLo + CAP, 'txt');
  if (t.capHi) cap(t.sHi - CAP, t.sHi, 'hearts');
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let r = t.r0; r < t.r1; r++) {
    const s = rowS(r), w = zoneW(s), yc = yOf(s);
    const o0 = owner[enc(t.f, r, 0)];
    if (o0 >= 0 && D[o0].perso >= 0) {                                    // personnalité : toute la rangée, autocollant rouge
      const xa = xOf(-w / 2 + 0.006), xb = xOf(w / 2 - 0.006), x0 = Math.min(xa, xb), x1 = Math.max(xa, xb);
      ctx.fillStyle = '#ce111e'; ctx.beginPath(); ctx.roundRect(x0, yc - rowPx * .44, x1 - x0, rowPx * .88, rowPx * .44); ctx.fill();
      if (hi) {
        const o = D[o0], fit = fitName(ctx, o, (x1 - x0) * .7, rowPx * 1.05, true);
        ctx.fillStyle = '#fff'; ctx.font = `700 ${fit.size}px ${STICK_FONT}`; ctx.fillText(fit.lines.join(' '), (x0 + x1) / 2, yc + fit.size * .05);
        heartPath(ctx, x0 + rowPx * .5, yc, rowPx * .5); ctx.fill(); heartPath(ctx, x1 - rowPx * .5, yc, rowPx * .5); ctx.fill();
      }
      continue;
    }
    for (let c = 0; c < NC; c++) {
      const sl = enc(t.f, r, c), lv = LIVE.on && LIVE.sl === sl, o = lv ? 0 : owner[sl], sa = -w / 2 + c * w / 3, sb = sa + w / 3;
      let x0 = xOf(sa), x1 = xOf(sb); if (x0 > x1) [x0, x1] = [x1, x0];
      if (o >= 0) {
        const d = lv ? { p: LIVE.p || (LIVE.n ? '' : 'Ton'), n: LIVE.n || (LIVE.p ? '' : 'nom'), local: true } : D[o];
        if (hi) {
          const fit = fitName(ctx, d, (x1 - x0) - rowPx * .35, rowPx, false);
          ctx.fillStyle = d.local ? '#b0101c' : '#13294b'; ctx.font = `600 ${fit.size}px ${STICK_FONT}`;
          if (fit.lines.length === 1) ctx.fillText(fit.lines[0], (x0 + x1) / 2, yc + fit.size * .05);
          else { ctx.fillText(fit.lines[0], (x0 + x1) / 2, yc - fit.size * .52); ctx.fillText(fit.lines[1], (x0 + x1) / 2, yc + fit.size * .55); }
        } else {
          const len = Math.min(1, (d.p.length + d.n.length + 1) / 18) * (x1 - x0) * .8;
          ctx.fillStyle = 'rgba(19,41,75,.55)'; ctx.fillRect((x0 + x1) / 2 - len / 2, yc - rowPx * .17, len, rowPx * .34);
        }
      } else if (pickMode) {
        ctx.strokeStyle = '#2bb673'; ctx.setLineDash(hi ? [rowPx * .18, rowPx * .12] : []); ctx.lineWidth = hi ? rowPx * .06 : 1;
        if (hi) { ctx.beginPath(); ctx.roundRect(x0 + rowPx * .12, yc - rowPx * .36, x1 - x0 - rowPx * .24, rowPx * .72, rowPx * .2); ctx.stroke(); }
        else { ctx.fillStyle = 'rgba(43,182,115,.55)'; ctx.fillRect(x0 + 1, yc - rowPx * .3, x1 - x0 - 2, rowPx * .6); }
        ctx.setLineDash([]);
      } else drawFiller(ctx, sl, x0, x1, yc, rowPx, hi);
    }
  }
}
function redrawAll() {
  for (const t of tiles) { drawTile(t, t.lo, TXD_LO, false); t.loTex.needsUpdate = true; if (t.hi) { drawTile(t, t.hi.cv, TXD_HI, true); t.hi.tex.needsUpdate = true; } }
  dirty = true;
}
function redrawSlot(sl) {
  const { f, row } = dec(sl);
  for (const t of tiles) if (t.f === f && row >= t.r0 && row < t.r1) { drawTile(t, t.lo, TXD_LO, false); t.loTex.needsUpdate = true; if (t.hi) { drawTile(t, t.hi.cv, TXD_HI, true); t.hi.tex.needsUpdate = true; } }
  dirty = true;
}
function updateLOD() {
  const vis = visH() / 2 + 0.6, sc = nav.s, wantF = [Math.cos(nav.th) > -0.35, Math.cos(nav.th) < 0.35];
  const need = nav.d < 5 ? tiles.filter(t => wantF[t.f] && t.sHi > sc - vis && t.sLo < sc + vis)
    .sort((a, b) => Math.abs((a.sLo + a.sHi) / 2 - sc) - Math.abs((b.sLo + b.sHi) / 2 - sc)).slice(0, MAXHI) : [];
  for (const t of tiles) if (t.hi && !need.includes(t)) { t.mat.map = t.loTex; t.mat.needsUpdate = true; hiPool.push(t.hi); t.hi = null; dirty = true; }
  for (const t of need) if (!t.hi) {
    let h = hiPool.pop();
    const W = Math.round(TEXW * TXD_HI), H = Math.round((t.sHi - t.sLo) * TXD_HI);
    if (!h || h.cv.width !== W || h.cv.height !== H) {
      if (h) h.tex.dispose();
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = maxAniso; h = { cv, tex };
    }
    drawTile(t, h.cv, TXD_HI, true); h.tex.needsUpdate = true; t.hi = h; t.mat.map = h.tex; t.mat.needsUpdate = true; dirty = true;
  }
}

/* =====================================================================  caméra et navigation */
const BOATC = new THREE.Vector3(0, 12.5, -1.0), WUP = new THREE.Vector3(0, 1, 0), _bc = new THREE.Vector3();
const S_MIN = 0.35, S_MAX = 30.6, TH_MIN = -0.55, TH_MAX = Math.PI + 0.55, D_MIN = 0.28, D_MAX = 46;
const D0 = isMobile() ? 0.85 : 1.5;
const nav = { s: 1.3, th: 0.0, d: D0, ts: 1.3, tth: 0.0, td: D0, vs: 0, vth: 0, auto: false };
const visH = (d = nav.d) => 2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
const mpp = () => visH() / stage.clientHeight;                       // mètres par pixel à la surface du mât
function closeD() { return clamp((stage.clientHeight * PITCH / 30) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV0 / 2))), 0.35, 1.6); }   // champ du mât (pas celui du cockpit)
const _m = new THREE.Matrix4(), _t = new THREE.Vector3(), _p = new THREE.Vector3(), _u = new THREE.Vector3();
const NEAR0 = camera.near;
function placeCamera() {
  if (camOverride) { setFov(camOverride.f ?? BASE_FOV); camera.position.copy(camOverride.p); camera.up.copy(camOverride.u); _m.lookAt(camOverride.p, camOverride.t, camOverride.u); camera.quaternion.setFromRotationMatrix(_m); return; }
  if (ck.on) { setFov(ck.fov); camera.position.copy(ckEye); camera.up.copy(WUP); _t.copy(ckEye).add(ckDir(ck.yaw, ck.pitch, _u)); _m.lookAt(ckEye, _t, WUP); camera.quaternion.setFromRotationMatrix(_m); return; }
  setFov(BASE_FOV);
  const k = THREE.MathUtils.smoothstep(nav.d, 2.5, 14);
  const s = lerp(nav.s, clamp(nav.s, 6, 20), k);
  const dir = XS.clone().multiplyScalar(Math.cos(nav.th)).addScaledVector(CH, Math.sin(nav.th));
  const axisP = B.clone().addScaledVector(AX, s);
  _bc.set(BOATC.x, nav.cy ?? BOATC.y, BOATC.z); _t.copy(axisP).lerp(_bc, k);
  _p.copy(_t).addScaledVector(dir, radiusAt(s, nav.th) + nav.d).addScaledVector(WUP, k * nav.d * (nav.el ?? 0.18));
  _u.copy(AX).lerp(WUP, k).normalize();
  camera.position.copy(_p); camera.up.copy(_u);
  _m.lookAt(_p, _t, _u); camera.quaternion.setFromRotationMatrix(_m);
}
const RIGE = new THREE.Euler(), RIGV = new THREE.Vector3();
function setRig(t) {                                    // gîte au vent, tangage et pilonnement : la coque suit la houle sous elle
  const fl = t * BOAT_SPEED, A = CFG.mer_amplitude ?? 1, h = (x, z) => swellAt(x, z, t, fl, A), hb = h(0, 7.5), hs = h(0, -7.5), hp = h(3, 0), ht = h(-3, 0);
  const gust = 0.9 * Math.sin(t * 0.53) + 0.6 * Math.sin(t * 0.91 + 1.3), still = reduce ? 0 : 1;
  const roll = THREE.MathUtils.degToRad((CFG.gite_deg ?? 9) + still * gust) + still * 0.45 * Math.atan2(hp - ht, 6), pitch = still * (-0.75 * Math.atan2(hb - hs, 15) - THREE.MathUtils.degToRad(0.8 + 0.35 * Math.sin(t * 1.7)));
  rig.quaternion.setFromEuler(RIGE.set(pitch, still * THREE.MathUtils.degToRad(0.7 * Math.sin(t * 0.37)), roll, 'YXZ'));
  RIGV.set(0, 0.6, 0); rig.position.copy(RIGV).sub(RIGV.applyQuaternion(rig.quaternion)); rig.position.y += still * 0.8 * (h(0, 0) + hb + hs) / 3 - 0.16;
}
let lastH = 0;
let panPx = 0;
function resize() {
  if (REC.on) return; panPx = innerWidth > 860 ? $('panel').offsetWidth + 24 : 0;
  const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; if (panPx) camera.setViewOffset(w, h, panPx / 2, 0, w, h); else camera.clearViewOffset(); camera.updateProjectionMatrix(); dirty = true;
  if (lastH && spotSlot >= 0 && !nav.auto && Math.abs(h - lastH) > 40) nav.td = closeD();   // le panneau a changé de taille : on garde le nom lisible
  lastH = h;
}
new ResizeObserver(resize).observe(stage); resize();

// projection d'une place à l'écran
const _v = new THREE.Vector3();
function cellPoly(sl, whole) {
  const { f, row, col } = dec(sl), s = rowS(row), w = zoneW(s), T0 = arcTab(s - PITCH * .46), T1 = arcTab(s + PITCH * .46);
  const sa = whole ? -w / 2 : -w / 2 + col * w / 3, sb = whole ? w / 2 : sa + w / 3, pts = [];
  for (const [ss, T] of [[s - PITCH * .46, T0], [s + PITCH * .46, T1]]) for (const sg of [sa, (sa + sb) / 2, sb]) pts.push(surf(f, ss, sg, 0.001, T));
  return pts;
}
function screenRect(sl, whole) {
  rig.updateMatrixWorld(); camera.updateMatrixWorld();
  const pts = cellPoly(sl, whole), r = stage.getBoundingClientRect(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, facing = 0;
  const camW = camera.getWorldPosition(new THREE.Vector3());
  for (const { P, N } of pts) {
    _v.copy(P).applyMatrix4(rig.matrixWorld);
    const nW = N.clone().transformDirection(rig.matrixWorld);
    if (nW.dot(camW.clone().sub(_v)) > 0) facing++;
    _v.project(camera); if (_v.z > 1) return null;
    const x = (_v.x + 1) / 2 * r.width, y = (1 - _v.y) / 2 * r.height;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (facing < 3) return null;
  return { x0, y0, x1, y1 };
}
function placeBox(el, rect, pad = 4) {
  if (!rect || rect.x1 < -50 || rect.x0 > stage.clientWidth + 50 || rect.y1 < -50 || rect.y0 > stage.clientHeight + 50) { el.style.visibility = 'hidden'; return false; }
  el.style.visibility = ''; el.style.left = (rect.x0 - pad) + 'px'; el.style.top = (rect.y0 - pad) + 'px';
  el.style.width = (rect.x1 - rect.x0 + 2 * pad) + 'px'; el.style.height = (rect.y1 - rect.y0 + 2 * pad) + 'px'; return true;
}

function fitLbl(el) {                 // l'étiquette du nom reste entière dans l'écran
  const L = el.firstElementChild; if (!L) return; const w = L.offsetWidth, bx = parseFloat(el.style.left) || 0, bw = parseFloat(el.style.width) || 0;
  const x = clamp(bx + bw / 2 - w / 2, 8, Math.max(8, stage.clientWidth - w - 8)); L.style.left = (x - bx) + 'px'; L.style.transform = 'none';
}
// sélection par rayon
const ray = new THREE.Raycaster(), _ndc = new THREE.Vector2();

/* =====================================================================  cockpit : deux portraits sur les parois intérieures, les logos sur la cloison avant
   Les portraits (une seule texture, calculée par cockpit_cells.py) sont posés sur les parois bâbord et tribord, à plat sur le plan
   de chaque paroi (relevé sur le modèle 3D). On regarde le cockpit à 360° depuis son centre (glisser pour tourner, pincer pour zoomer). */
const ckCanvas = document.createElement('canvas'), CKTX = 4096;
ckCanvas.width = CKTX; ckCanvas.height = Math.round(CKTX * CK.h / CK.w);
const ckTex = new THREE.CanvasTexture(ckCanvas); ckTex.colorSpace = THREE.SRGBColorSpace; ckTex.anisotropy = renderer.capabilities.getMaxAnisotropy(); ckTex.premultiplyAlpha = true;
const printMat = map => new THREE.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.3, transparent: true, premultipliedAlpha: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
const CKR = CK.ref || [4096, Math.round(4096 * CK.h / CK.w)], CKC = CK.cells;
// plans des parois (x = a + bz·z + cy·y, repère du bateau) ; oeil = point de vue de la vue à 360°
const CKG = Object.assign({ oeil: [-0.03, 1.85, -5.65], h: 0.76,
  murs: [{ a: -0.2640, bz: -0.2598, cy: 0.2015, y: 1.46, z: -4.80 }, { a: 0.2039, bz: 0.2598, cy: -0.2014, y: 1.46, z: -4.80 }],
  cloison: { c: [-0.03, 1.55, -4.31], w: 1.7, h: 0.68 } }, CK.geo || {});
const CK_HOME = new THREE.Vector3(-0.03, 1.66, -6.0), ckEye = CK_HOME.clone();      // ckEye : l'œil, qui se déplace dans le cockpit ; CK_HOME : debout, au centre
const ckLamp = new THREE.PointLight(0xfff1dd, 1.6, 3.4, 1.6); ckLamp.position.set(ckEye.x, 2.05, ckEye.z + 0.2); boat.add(ckLamp);
const CKS = CKG.h / ((CK.portraits[0] || { area: [0, 0, 1, 1547] }).area[3]);   // mètres par pixel de référence sur les parois
const ckHeadPx = () => ckCanvas.height * CK.head / CK.h;
/* --- les places du cockpit sont des cases sur deux portraits d'enfants (data/mat.json « cockpit », calculé par cockpit_cells.py) :
   chaque nom dessine un morceau du visage (graisse et couleur suivent l'image) ; une place libre reste un trait pâle, le portrait
   devient plus net à chaque nom. Au centre, les emplacements réservés aux logos (Mécénat Chirurgie Cardiaque, partenaires). */
const POLICES = {}; POLICES.ok = new Promise(r => { POLICES.pret = r; });
const TYPO_KIDS = CK.portraits.map((p, i) => Object.assign({ num: p.num, area: p.area },
  [{ pal: ['#2b0306', '#b5141e', '#f7e6e4'], acc: '#c10f1c' }, { pal: ['#050d24', '#24529e', '#e3eaf6'], acc: '#1b4aa0' }][i % 2], { bg: '#ffffff' }));
TYPO_KIDS.forEach(k => { k.img = new Image(); k.pret = new Promise(r => { k.img.onload = k.img.onerror = () => { k.duo = null; r(); }; }); k.lire = () => { if (!k.img.src) k.img.src = `enfants/typo/${k.num}.png`; }; });
const ckPanels = TYPO_KIDS.map((kid, s) => {
  const a = kid.area; let C, R, U, N, w, h;
  if (PANO && PANO.panneaux[s]) {         // le panneau blanc du vrai cockpit : le portrait en haut, au-dessus de la poche
    const B = PANO.panneaux[s], V3 = v => new THREE.Vector3(...v), TL = V3(B.TL);
    R = V3(B.R).normalize(); U = V3(B.U).normalize(); N = R.clone().cross(U).normalize(); if (N.dot(V3(B.n)) < 0) N.negate();
    h = Math.min(0.71 * B.H, 0.94 * B.W * a[3] / a[2]); w = h * a[2] / a[3];
    C = TL.clone().addScaledVector(R, B.W / 2).addScaledVector(U, -(0.05 * B.H + h / 2)).addScaledVector(N, 0.014);
  } else {
    const M = CKG.murs[s], cx = M.a + M.bz * M.z + M.cy * M.y; N = new THREE.Vector3(1, -M.cy, -M.bz).normalize().multiplyScalar(-Math.sign(cx));
    U = WUP.clone().addScaledVector(N, -N.y).normalize(); R = N.clone().negate().cross(U).normalize();   // regard = −N, droite = regard × haut
    h = CKG.h; w = h * a[2] / a[3]; C = new THREE.Vector3(cx, M.y, M.z).addScaledVector(N, 0.003);
  }
  const geo = new THREE.PlaneGeometry(w, h), uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (a[0] + uv.getX(i) * a[2]) / CKR[0], 1 - (a[1] + (1 - uv.getY(i)) * a[3]) / CKR[1]);
  const mesh = new THREE.Mesh(geo, PANO ? new THREE.MeshBasicMaterial({ map: ckTex, color: 0xe4e4e4, transparent: true, premultipliedAlpha: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }) : printMat(ckTex));
  if (PANO) { mesh.renderOrder = 9; mesh.visible = false; }
  const B4 = new THREE.Matrix4().makeBasis(R, U, N); mesh.matrixAutoUpdate = false; mesh.matrix.copy(B4).setPosition(C); mesh.userData.side = s; boat.add(mesh);
  return { s, mesh, C, R, U, N, w, h, a };
});
const lgCanvas = document.createElement('canvas'); lgCanvas.width = 2048; lgCanvas.height = Math.round(2048 * CKG.cloison.h / CKG.cloison.w);
const lgTex = new THREE.CanvasTexture(lgCanvas); lgTex.colorSpace = THREE.SRGBColorSpace; lgTex.anisotropy = renderer.capabilities.getMaxAnisotropy(); lgTex.premultiplyAlpha = true;
const lgMesh = new THREE.Mesh(new THREE.PlaneGeometry(CKG.cloison.w, CKG.cloison.h), printMat(lgTex));
lgMesh.position.set(...CKG.cloison.c); lgMesh.rotation.y = Math.PI; boat.add(lgMesh); if (PANO) lgMesh.visible = false;   // les vrais logos sont dans la vue à 360°
// ---------- le vrai cockpit : le scan d'Ulysse en volume, à sa place dans le bateau, visible dès que le regard y entre (scan.js)
const pano = { ready: false, loading: null, a: 0 }; let scan = null;
// raccord entre le modèle et le scan : le toit du modèle se voit de dehors, le scan de dedans ; les parois blanches du modèle restent
// derrière le scan et bouchent ses trous ; winchs et accastillage du modèle disparaissent dans le volume scanné
function mergeScan() {
  const U = { bInv: { value: new THREE.Matrix4() }, scanOn: { value: 0 } }, apres = [], mine = m => { const c = m.clone(); c.onBeforeCompile = m.onBeforeCompile; return c; };
  const patch = (m, test) => { m.onBeforeCompile = sh => { sh.uniforms.bInv = U.bInv; sh.uniforms.scanOn = U.scanOn; sh.vertexShader = 'uniform mat4 bInv; varying vec3 vB, vBN;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vec4 b4 = bInv * modelMatrix * vec4(transformed, 1.); vB = b4.xyz; vBN = mat3(bInv) * mat3(modelMatrix) * objectNormal;');
    sh.fragmentShader = 'uniform float scanOn; varying vec3 vB, vBN;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n if (scanOn > .5) { ${test} }`); }; m.customProgramCacheKey = () => test; m.needsUpdate = true; return m; };
  scanU = U; const add = [];
  gltf.scene.traverse(o => { if (!o.isMesh) return; const n = o.parent?.name + '/' + o.name, mn = o.material.name;
    if (/boat_cap\//.test(n)) { const base = o.material, out = 'float s = dot(normalize(vBN), normalize(vB - vec3(0., 1.35, -5.6)));';
      o.material = patch(mine(base), out + ' if (s < .05) discard;');
      if (!/hublot|panneau/.test(mn)) { const k = new THREE.Mesh(o.geometry, patch(Object.assign(mine(base), { depthWrite: false }), out + ' if (s >= .05) discard;')); k.material.color.set(0xb9bcc2); k.material.map = null; k.matrixAutoUpdate = false; k.matrix.copy(o.matrix); k.renderOrder = 1; k.userData.fond = true; k.visible = false; apres.push(() => { k.visible = true; }); add.push([o.parent, k]); } }
    else if (/^boat_details|boat_stick|imoca_bridge/.test(n) || /boat_details$|boat_stick/.test(o.name)) o.material = patch(mine(o.material), 'if (abs(vB.x) < 2.0 && vB.z > -7.3 && vB.z < -4.1 && vB.y > .2 && vB.y < 1.95) discard;');
    else if (!/^boat\/|sail|cabin|cover|^RootNode\/mat$/.test(n) && !/^(mat|boom)/.test(o.name) && !/^sail/.test(mn)) o.material = patch(mine(o.material), 'if (abs(vB.x) < 1.9 && vB.z > -7.2 && vB.z < -4.2 && vB.y > .2 && vB.y < 1.9) discard;');
    else if (/^cabin\//.test(n)) o.material = patch(mine(o.material), 'if (vB.z < -4.2) discard;');
    else if (/^boat\//.test(n) && mn === 'blanc') { o.material = mine(o.material); apres.push(() => { o.material.depthWrite = false; o.renderOrder = 1; o.material.color.set(0xc4c8ce); }); }
  });
  add.forEach(([p, k]) => p.add(k)); return () => { U.scanOn.value = 1; apres.splice(0).forEach(f => f()); };
}
let raccorder = null;
let scanU = null; const _sph = new THREE.Sphere(new THREE.Vector3(), 2.6), _fr = new THREE.Frustum(), _pm = new THREE.Matrix4();
function loadPano() { drawCkDoux();
  if (!PANO || pano.loading) return pano.loading;
  return pano.loading = createScan({ renderer, scene, camera, parent: boat, url: `assets/cockpit${scanSuffix()}.bin` }).then(S => {
    scan = S; S.U.lum.value.set(...HEURES[heure].scan); S.onsort = () => { dirty = true; }; pano.ready = true; dirty = true; ckPanels.forEach(P => P.mesh.visible = true);
    raccorder();
  }).catch(e => console.warn('scan du cockpit indisponible', e));
}
function setPano() {}
let cab = null, cabLoading = null; const M3 = new THREE.Vector3(-0.030, 0.3956, 0.3747), C3 = (x, y, z) => new THREE.Vector3(x, y, z).add(M3);
const cabFond = new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.2, 8.6), new THREE.MeshBasicMaterial({ color: 0x2b2d31, side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false })); cabFond.position.set(0, 1, 0.1); cabFond.renderOrder = 2; cabFond.visible = false; boat.add(cabFond);
const inCabin = () => ck.on && camera.position.z > -4.15 && camera.position.z < 4.6 && camera.position.y < 2.1;
function loadCabin() {
  if (cabLoading) return cabLoading; loadPano();
  return cabLoading = createScan({ renderer, scene, camera, parent: boat, url: `assets/cabine${scanSuffix()}.bin`, order: 5 }).then(S => { cab = S; S.U.lum.value.set(...HEURES[heure].scan); S.onsort = () => { dirty = true; }; dirty = true;
    gltf.scene.traverse(o => { if (o.isMesh && /^cabin/.test(o.parent?.name || o.name)) o.visible = false; }); }).catch(e => console.warn('scan de la cabine indisponible', e));
}
const scanSuffix = () => isMobile() || (navigator.hardwareConcurrency || 8) < 6 || CFG.scan_leger ? '-leger' : '';
function layerScans() { if (HEURES[heure].lamp) frontale.intensity = HEURES[heure].lamp * (ck.on ? 0.22 : 1);                         // de dehors ou du cockpit : la cabine derrière, le cockpit devant ; dans la cabine : l'inverse, et rien du modèle ne la cache
  const inside = camera.position.z > -4.15 && camera.position.z < 4.6 && camera.position.y < 2.1 && Math.abs(camera.position.x) < 2.7; cabFond.visible = inside && !!cab;
  const set = (S, o) => { S.group.children[0].renderOrder = o; S.group.children[1].renderOrder = o + 1; }; if (scan) set(scan, inside ? 3 : 6);
  if (cab) { set(cab, inside ? 6 : 4); cab.group.children[0].material.depthTest = !inside; cab.group.children[1].visible = !inside; cab.U.porte.value = inside ? 0 : 1; cab.U.eyeB.value.copy(camera.position); cab.group.visible = inside || (camera.position.z < -4.15 && camera.position.distanceTo(CK_HOME) < 9); }
}
// pixel de référence (X, Y) d'un portrait → point 3D sur sa paroi
function ckPt(s, X, Y, out = new THREE.Vector3()) { const P = ckPanels[s]; if (!P) return out.copy(ckEye);
  return out.copy(P.C).addScaledVector(P.R, ((X - P.a[0]) / P.a[2] - 0.5) * P.w).addScaledVector(P.U, (0.5 - (Y - P.a[1]) / P.a[3]) * P.h).addScaledVector(P.N, 0.002); }
const ckCellCorners = c => { const q = CKC[c]; return [[q[1], q[2]], [q[3], q[2]], [q[1], q[4]], [q[3], q[4]]].map(([X, Y]) => ckPt(q[0], X, Y)); };
const ckCellCenter3 = c => { const q = CKC[c]; return ckPt(q[0], (q[1] + q[3]) / 2, (q[2] + q[4]) / 2); };
function ckKidName(s) { const k = TYPO_KIDS[s], e = k && ENF.enfants.find(x => x.num === k.num); return e ? e.prenom : ''; }
Promise.all([300, 500, 800].map(w => new FontFace('Barlow Condensed', `url(fonts/barlow-condensed-latin-${w}-normal.woff2)`, { weight: String(w) }).load().then(f => document.fonts.add(f)).catch(() => {})).concat(TYPO_KIDS.map(k => k.pret))).then(() => { POLICES.pret(); });
const hex3 = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const CKSTART = [0, 0]; CKC.forEach((q, i) => { if (q[0] === 1 && !CKSTART[1]) CKSTART[1] = i; });
const ckNum = c => c - CKSTART[CKC[c][0]] + 1;
const ckCellH = c => (CKC[c][4] - CKC[c][2]) * (ckPanels[CKC[c][0]] ? ckPanels[CKC[c][0]].h / ckPanels[CKC[c][0]].a[3] : CKS);
function ckKid(c) { const k = TYPO_KIDS[CKC[c] ? CKC[c][0] : 0], e = k && ENF.enfants.find(x => x.num === k.num); return e ? e.prenom : ''; }
function ckFace(side) { const a = TYPO_KIDS[side].area; return [a[0] + a[2] / 2, a[1] + a[3] * 0.42]; }
function ckNeighbors(c) {                       // voisins dans le portrait : même rangée à gauche et à droite, rangées du dessus et du dessous
  const q = CKC[c], xm = (q[1] + q[3]) / 2, out = []; let L = -1, R = -1, U = -1, Dn = -1, dl = 1e9, dr = 1e9, du = 1e9, dd = 1e9;
  for (let j = 0; j < CKC.length; j++) {
    const r = CKC[j]; if (j === c || r[0] !== q[0]) continue;
    if (Math.abs(r[2] - q[2]) < 3) { if (r[3] <= q[1] && q[1] - r[3] < dl) { dl = q[1] - r[3]; L = j; } if (r[1] >= q[3] && r[1] - q[3] < dr) { dr = r[1] - q[3]; R = j; } }
    else if (r[1] <= xm && xm < r[3]) { if (r[4] <= q[2] && q[2] - r[4] < du) { du = q[2] - r[4]; U = j; } if (r[2] >= q[4] && r[2] - q[4] < dd) { dd = r[2] - q[4]; Dn = j; } }
  }
  for (const [j, w, dist] of [[L, 'à gauche', dl], [R, 'à droite', dr], [U, 'au-dessus', du], [Dn, 'en dessous', dd]]) if (j >= 0 && dist < 40 && ckOwner[j] >= 0) out.push([ckOwner[j], w]);
  return out;
}
function drawCkHead(ctx, W, hp) {
  ctx.fillStyle = '#ce111e'; ctx.fillRect(0, 0, W, hp);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `700 ${hp * 0.5}px ${STICK_FONT}`;
  ctx.fillText("ILS NAVIGUENT AVEC VIOLETTE  ·  COCKPIT D'INITIATIVES-CŒUR", W / 2, hp * 0.54);
  heartPath(ctx, hp * 0.62, hp * 0.52, hp * 0.62); ctx.fill(); heartPath(ctx, W - hp * 0.62, hp * 0.52, hp * 0.62); ctx.fill();
}
function kidDuo(kid, k) {                       // les tons du portrait (calculés hors ligne, cockpit_cells.py) → couleurs, à la taille de la zone
  if (kid.duo && kid.duo.k === k) return kid.duo.cv;
  const w = Math.ceil(kid.area[2] * k), h = Math.ceil(kid.area[3] * k), C = document.createElement('canvas'); C.width = w; C.height = h;
  const c = C.getContext('2d'), [c0, c1, c2] = kid.pal.map(hex3);
  const img = kid.img; if (!(img && img.complete && img.naturalWidth)) return C;
  const P = document.createElement('canvas'); P.width = img.naturalWidth; P.height = img.naturalHeight; const pc = P.getContext('2d', { willReadFrequently: true });
  pc.drawImage(img, 0, 0); const im = pc.getImageData(0, 0, P.width, P.height), a = im.data;
  for (let i = 0; i < a.length; i += 4) {
    const g0 = clamp((a[i] / 255 - 0.1) / 0.8, 0, 1), g = g0 * g0 * (3 - 2 * g0), A = a[i + 3] / 255, lo = g < 0.5, f = lo ? g / 0.5 : (g - 0.5) / 0.5, u = lo ? c0 : c1, v = lo ? c1 : c2;
    for (let j = 0; j < 3; j++) a[i + j] = u[j] + (v[j] - u[j]) * f;
    a[i + 3] = Math.round(A * 255);
  }
  pc.putImageData(im, 0, 0); c.imageSmoothingQuality = 'high'; c.drawImage(P, 0, 0, w, h);
  kid.duo = { k, cv: C }; return C;
}
function* drawPortrait(ctx, kid, side, k) {      // chaque place est une case : le nom la remplit exactement (justifié), aucun mot n'en recouvre un autre
  const X = kid.area[0] * k, Y = kid.area[1] * k, w = Math.ceil(kid.area[2] * k), h = Math.ceil(kid.area[3] * k);
  const T = document.createElement('canvas'); T.width = w; T.height = h; const t = T.getContext('2d'); t.textAlign = 'left'; t.textBaseline = 'middle'; t.fillStyle = '#000';
  for (let c = 0; c < CKC.length; c++) {
    const q = CKC[c]; if (q[0] !== side) continue;
    const lv = LIVE.on && DS.zone === 'ck' && c === DS.ck, i = lv ? 0 : ckOwner[c], nm = lv ? (`${LIVE.p} ${LIVE.n}`.trim() || 'Ton nom') : i >= 0 ? D[i].p + ' ' + D[i].n : 'Ton nom ici', bx = q[1] * k - X, by = q[2] * k - Y, bw = (q[3] - q[1]) * k, bh = (q[4] - q[2]) * k, fz = q[5] * k * 1.12;
    t.font = `800 ${fz}px ${STICK_FONT}`; const tw = t.measureText(nm).width || 1; let sx = bw / tw, sy = 1; if (sx < 0.62) { sy = sx / 0.62; }
    if (c % 24 === 23) yield; t.save(); t.translate(bx, by + bh * 0.53); t.scale(sx, sy); t.globalAlpha = i >= 0 ? 1 : 0.5; t.fillText(nm, 0, 0); t.restore();
  }
  yield; const duo = kidDuo(kid, k); yield; t.globalCompositeOperation = 'source-in'; t.drawImage(duo, 0, 0); t.globalCompositeOperation = 'source-over';
  const fade = (cv, g) => { g.save(); g.globalCompositeOperation = 'destination-in'; const gr = g.createLinearGradient(0, h * 0.84, 0, h); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.restore(); };
  fade(T, t); const W2 = document.createElement('canvas'); W2.width = w; W2.height = h; const w2 = W2.getContext('2d'); w2.drawImage(duo, 0, 0); fade(W2, w2);
  ctx.globalAlpha = 0.3; ctx.drawImage(W2, X, Y); ctx.globalAlpha = 1; ctx.drawImage(T, X, Y);   // lavis léger de la photo sous les noms : sur la coque blanche, le visage reste lisible
  const e = ENF.enfants.find(x => x.num === kid.num); if (!e) return;
  const cs = 30 * k, label = `${e.prenom} · ${e.pays}`, sub = 'portrait dessiné par les noms des donateurs du cockpit';
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = kid.acc; ctx.font = `800 ${cs}px ${STICK_FONT}`; ctx.fillText(label, X + cs * 0.6, Y + cs * 1.4);
  ctx.fillStyle = '#5b6573'; ctx.font = `500 ${cs * 0.62}px ${STICK_FONT}`; ctx.fillText(sub, X + cs * 0.6, Y + cs * 2.1);
}
function drawLogos() {                         // cloison avant : bandeau, Mécénat Chirurgie Cardiaque, Initiatives-Cœur, partenaires
  const ctx = lgCanvas.getContext('2d'), W = lgCanvas.width, H = lgCanvas.height, k = W / 2048, hp = H * 0.17, g = 22 * k;
  ctx.clearRect(0, 0, W, H); drawCkHead(ctx, W, hp);
  const card = (x, y, cw, ch, title, sub, main) => {
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(x, y, cw, ch, 18 * k); ctx.fill();
    ctx.setLineDash([16 * k, 10 * k]); ctx.lineWidth = 4 * k; ctx.strokeStyle = main ? 'rgba(206,17,30,.75)' : 'rgba(19,41,75,.32)'; ctx.stroke(); ctx.setLineDash([]);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; const ts = Math.min(ch * (main ? 0.16 : 0.24), cw * 0.1);
    if (main) { ctx.fillStyle = '#ce111e'; heartPath(ctx, x + cw / 2, y + ch * 0.3, ch * 0.24); ctx.fill(); }
    ctx.fillStyle = main ? '#13294b' : '#3c4a5e'; ctx.font = `800 ${ts}px ${STICK_FONT}`; const tw0 = ctx.measureText(title).width, ts2 = tw0 > cw * 0.88 ? ts * cw * 0.88 / tw0 : ts; ctx.font = `800 ${ts2}px ${STICK_FONT}`; ctx.fillText(title, x + cw / 2, y + ch * (main ? 0.62 : 0.44));
    ctx.fillStyle = '#8a93a0'; ctx.font = `500 ${ts * 0.58}px ${STICK_FONT}`; ctx.fillText(sub, x + cw / 2, y + ch * (main ? 0.8 : 0.7));
  };
  const X = g * 2, Y = hp + g * 1.5, w = W - g * 4, h = H - Y - g * 1.5, mw = w * 0.36;
  card(X, Y, mw, h, 'Mécénat Chirurgie Cardiaque', 'logo · emplacement prioritaire', true);
  const x2 = X + mw + g, w2 = w - mw - g, ih = h * 0.3; card(x2, Y, w2, ih, 'Initiatives-Cœur', 'logo', false);
  const pw = (w2 - g * 2) / 3, ph = (h - ih - g * 2) / 2;
  for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) card(x2 + c * (pw + g), Y + ih + g + r * (ph + g), pw, ph, 'Partenaire', 'logo', false);
  lgTex.needsUpdate = true;
}
function typoLogos(ctx, X, Y, w, h, k) {
  const card = (x, y, cw, ch, title, sub, main) => {
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(x, y, cw, ch, 18 * k); ctx.fill();
    ctx.setLineDash([16 * k, 10 * k]); ctx.lineWidth = 4 * k; ctx.strokeStyle = main ? 'rgba(206,17,30,.75)' : 'rgba(19,41,75,.32)'; ctx.stroke(); ctx.setLineDash([]);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; const ts = Math.min(ch * 0.2, cw * 0.11) * (main ? 1 : 0.9);
    if (main) { ctx.fillStyle = '#ce111e'; heartPath(ctx, x + cw / 2, y + ch * 0.3, ch * 0.22); ctx.fill(); }
    ctx.fillStyle = main ? '#13294b' : '#3c4a5e'; ctx.font = `800 ${ts}px ${STICK_FONT}`; const tw0 = ctx.measureText(title).width, ts2 = tw0 > cw * 0.88 ? ts * cw * 0.88 / tw0 : ts; ctx.font = `800 ${ts2}px ${STICK_FONT}`; ctx.fillText(title, x + cw / 2, y + ch * (main ? 0.62 : 0.44));
    ctx.fillStyle = '#8a93a0'; ctx.font = `500 ${ts * 0.58}px ${STICK_FONT}`; ctx.fillText(sub, x + cw / 2, y + ch * (main ? 0.8 : 0.7));
  };
  const g = 22 * k; let y = Y;
  card(X, y, w, h * 0.34, 'Mécénat Chirurgie Cardiaque', 'logo · emplacement prioritaire', true); y += h * 0.34 + g;
  card(X, y, w, h * 0.15, 'Initiatives-Cœur', 'logo', false); y += h * 0.15 + g;
  const pw = (w - g) / 2, ph = (Y + h - y - g * 2) / 3;
  for (let r = 0; r < 3; r++) for (let cI = 0; cI < 2; cI++) card(X + cI * (pw + g), y + r * (ph + g), pw, ph, 'Partenaire', 'logo', false);
}
let ckSel = -1;
let ckDessin = 0, ckFait = false; POLICES.ok.then(() => { POLICES.la = true; });
function drawCk() { TYPO_KIDS.forEach(k => k.lire()); ckDessin++; ckFait = !!POLICES.la; for (const x of ckEtapes()); }                       // tout de suite (choix d'une place, nom en direct…)
async function drawCkDoux() { TYPO_KIDS.forEach(k => k.lire()); await POLICES.ok; if (ckFait) return; ckFait = true; const my = ++ckDessin; let t0 = performance.now(); for (const x of ckEtapes()) { if (performance.now() - t0 < 5) continue; await new Promise(r => setTimeout(r, 12)); if (my !== ckDessin) return; t0 = performance.now(); } }
function* ckEtapes() {
  const ctx = ckCanvas.getContext('2d'), W = ckCanvas.width, H = ckCanvas.height, hp = ckHeadPx(), k = W / CKR[0];
  ctx.clearRect(0, 0, W, H);
  for (let s = 0; s < TYPO_KIDS.length; s++) yield* drawPortrait(ctx, TYPO_KIDS[s], s, k); drawLogos();
  if (pickMode && DS.zone === 'ck') {                      // choix d'une place : les cases libres en vert, la place choisie en rouge
    for (let c = 0; c < CKC.length; c++) {
      if (ckOwner[c] >= 0 && c !== ckSel) continue;
      const q = CKC[c], x0 = q[1] * k, y0 = q[2] * k, x1 = q[3] * k, y1 = q[4] * k, hh = y1 - y0;
      ctx.beginPath(); ctx.roundRect(x0, y0 + hh * 0.04, x1 - x0, hh * 0.92, hh * 0.3);
      if (c === ckSel) { ctx.fillStyle = '#ce111e'; ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = `800 ${hh * 0.7}px ${STICK_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('TON NOM ICI', (x0 + x1) / 2, y0 + hh * 0.54); }
      else { ctx.fillStyle = 'rgba(43,182,115,.22)'; ctx.fill(); ctx.strokeStyle = 'rgba(22,140,82,.95)'; ctx.lineWidth = Math.max(1, 1.3 * k); ctx.stroke(); }
    }
  }
  if (LIVE.on && DS.step === 3 && DS.zone === 'ck' && DS.ck >= 0) drawLiveCk();
  ckTex.needsUpdate = true; dirty = true;
}
function drawLiveCk() {                        // en rouge sur une étiquette blanche pendant la saisie ; au récapitulatif, il prend sa couleur dans le visage
  const ctx = ckCanvas.getContext('2d'), k = ckCanvas.width / CKR[0], q = CKC[DS.ck], x0 = q[1] * k, y0 = q[2] * k, w = (q[3] - q[1]) * k, h = (q[4] - q[2]) * k, nm = `${LIVE.p} ${LIVE.n}`.trim() || 'Ton nom';
  ctx.save(); ctx.fillStyle = '#fff'; ctx.fillRect(x0 - h * 0.08, y0, w + h * 0.16, h); ctx.fillStyle = '#ce111e'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = `800 ${h * 0.86}px ${STICK_FONT}`;
  const tw = ctx.measureText(nm).width || 1, sx = Math.min(1.25, w / tw), sy = sx < 0.62 ? sx / 0.62 : 1; ctx.translate(x0 + (w - tw * sx) / 2, y0 + h * 0.54); ctx.scale(sx, sy); ctx.fillText(nm, 0, 0); ctx.restore();
}
let liveQ = 0;
function liveType() {                          // à chaque lettre
  LIVE.p = $('dPrenom').value.trim(); LIVE.n = $('dNom').value.trim(); if (!LIVE.on || liveQ) return;
  liveQ = requestAnimationFrame(() => { liveQ = 0; if (!LIVE.on) return; if (DS.zone === 'ck') { drawLiveCk(); ckTex.needsUpdate = true; dirty = true; } else if (LIVE.sl >= 0) redrawSlot(LIVE.sl);
    $('spotTxt').textContent = LIVE.p || LIVE.n ? `${LIVE.p} ${LIVE.n}`.trim() : 'Écris ton nom'; });
}
function liveOff() { if (!LIVE.on) return; const sl = LIVE.sl; LIVE.on = false; LIVE.sl = -1; if (sl >= 0) redrawSlot(sl); else drawCk(); }
function liveStep(n) {                         // étape 3 : la caméra va à la place choisie ; étape 4 : elle recule, le nom est dans le portrait
  if (n < 3) return liveOff();
  LIVE.p = $('dPrenom').value.trim(); LIVE.n = $('dNom').value.trim(); const inCk = DS.zone === 'ck';
  if (inCk) { if (DS.ck < 0) DS.ck = fastest('ck'); if (DS.ck < 0) return; LIVE.on = true; LIVE.sl = -1; drawCk(); const v = n === 3 ? ckViewCell(DS.ck, ckReadVis(DS.ck) * 0.4) : ckViewPanel(CKC[DS.ck][0]);
    enterCockpit(v).then(ok => { if (ok && LIVE.on) { spotCk = DS.ck; $('spotTxt').textContent = n === 3 ? 'Écris ton nom' : 'Ton nom est ici'; $('spot').classList.add('show'); $('spot').classList.toggle('pick', n === 3); liveType(); dirty = true; } }); }
  else { const sl = DS.slot >= 0 ? DS.slot : nextAuto(); if (sl < 0) return; LIVE.on = true; LIVE.sl = sl; redrawSlot(sl); showSlot(sl, true); if (n === 4) nav.td = closeD() * 1.8; liveType(); }
}
function ckRect(c) {
  rig.updateMatrixWorld(); camera.updateMatrixWorld(); const r = stage.getBoundingClientRect(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const P of ckCellCorners(c)) { _v.copy(P).applyMatrix4(rig.matrixWorld).project(camera); if (_v.z > 1) return null;
    const x = (_v.x + 1) / 2 * r.width, y = (1 - _v.y) / 2 * r.height; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}
function ckPick(cx, cy) {
  const r = canvas.getBoundingClientRect(); _ndc.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  rig.updateMatrixWorld(); camera.updateMatrixWorld(); ray.setFromCamera(_ndc, camera);
  const hit = ray.intersectObjects(ckPanels.map(p => p.mesh), false)[0]; if (!hit || !hit.uv) return null;
  const s = hit.object.userData.side, px = hit.uv.x * CKR[0], py = (1 - hit.uv.y) * CKR[1], c = CKC.findIndex(q => q[0] === s && px >= q[1] && px < q[3] && py >= q[2] && py < q[4]);
  return c >= 0 ? c : null;
}
// caméra du cockpit : l'oeil reste au centre du cockpit ; on tourne la tête (cap, site) et on zoome (champ de vision)
const BASE_FOV = camera.fov, CK_FOV_MIN = 2.5, CK_FOV_MAX = 80;
const ck = { eye: CK_HOME.clone(), on: false, yaw: 0, pitch: 0, fov: 40, tyaw: 0, tpitch: 0, tfov: 40 };
function setFov(f) { if (Math.abs(camera.fov - f) > 1e-4) { camera.fov = f; camera.updateProjectionMatrix(); } }
const ckDir = (yaw, pitch, out = new THREE.Vector3()) => out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
function ckLook(P, E = ck.eye) { const d = P.clone().sub(E); return { yaw: Math.atan2(d.x, d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)), dist: d.length() }; }
const ckReadVis = (c = 0) => ckCellH(c) * (isMobile() ? 42 : 60);      // hauteur de paroi visible pour lire un nom (m)
const stageW = () => Math.max(200, stage.clientWidth - panPx), CK_TAN = Math.tan(THREE.MathUtils.degToRad(20));
// devant un portrait : à distance d sur sa normale, un peu en retrait vers l'arrière pour ne pas heurter la colonne de winch
const ckStand = (P, X, d) => X.clone().addScaledVector(P.N.clone().multiplyScalar(0.94).add(new THREE.Vector3(0, 0.04, -0.34)).normalize(), d);
function ckViewCell(c, vis = ckReadVis(c)) { const X = ckCellCenter3(c), P = ckPanels[CKC[c][0]], eye = ckStand(P, X, clamp(vis / 2 / CK_TAN, 0.30, 0.9)), L = ckLook(X, eye); return { eye, yaw: L.yaw, pitch: L.pitch, fov: clamp(2 * THREE.MathUtils.radToDeg(Math.atan(vis / 2 / L.dist)), CK_FOV_MIN, CK_FOV_MAX) }; }
function ckViewPanel(s) {                                      // tout le portrait dans l'écran, vu de près
  const P = ckPanels[s] || ckPanels[0], a = stageW() / Math.max(1, stage.clientHeight), half = Math.max(P.h * 1.3 / 2, P.w * 1.2 / 2 / a), eye = ckStand(P, P.C, clamp(half / CK_TAN, 0.5, 0.95)), L = ckLook(P.C, eye);
  return { eye, yaw: L.yaw, pitch: L.pitch, fov: clamp(2 * THREE.MathUtils.radToDeg(Math.atan(half / L.dist)), 20, CK_FOV_MAX) };
}
const ckViewAll = () => stageW() / stage.clientHeight > 0.9 ? { eye: CK_HOME.clone(), yaw: 0, pitch: -0.2, fov: 62 } : ckViewPanel(0);      // le cockpit entier, un portrait de chaque côté
function ckTurn(v) { let d = v.yaw - ck.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); ck.tyaw = ck.yaw + d; ck.tpitch = v.pitch; ck.tfov = v.fov; if (v.eye) ck.eye.copy(v.eye); dirty = true; }
function ckSet(v) { ck.yaw = ck.tyaw = v.yaw; ck.pitch = ck.tpitch = v.pitch; ck.fov = ck.tfov = v.fov; if (v.eye) { ck.eye.copy(v.eye); ckEye.copy(v.eye); } }
const ckSide = () => Math.sin(ck.yaw) >= 0 ? 0 : 1;           // portrait regardé : bâbord (+x) ou tribord
let camOverride = null;                                        // animation de caméra libre (entrée / sortie du cockpit)
function mastPose(P, T, U, s0 = nav.ts, th = nav.tth, d = nav.td) {   // même calcul que placeCamera, sans toucher la caméra
  const k = THREE.MathUtils.smoothstep(d, 2.5, 14), s = lerp(s0, clamp(s0, 6, 20), k);
  const dir = XS.clone().multiplyScalar(Math.cos(th)).addScaledVector(CH, Math.sin(th)), axisP = B.clone().addScaledVector(AX, s);
  _bc.set(BOATC.x, nav.cy ?? BOATC.y, BOATC.z); T.copy(axisP).lerp(_bc, k);
  P.copy(T).addScaledVector(dir, radiusAt(s, th) + d).addScaledVector(WUP, k * d * (nav.el ?? 0.18)); U.copy(AX).lerp(WUP, k).normalize();
}
const navPose = (s, th, d) => { const P = new THREE.Vector3(), T = new THREE.Vector3(), U = new THREE.Vector3(); mastPose(P, T, U, s, th, d); return { p: P, t: T, u: U, f: BASE_FOV }; };
// tribord : le foc (J0) est établi de ce côté et descend en arrière du mât ; pour rejoindre un nom de tribord, on passe par l'arrière
// du foc, entre sa chute et la grand-voile (écart d'angle vers l'arrière, distance) : d'abord loin, puis dans la fente, puis le nom
const STB_SLOT = [[0.95, 7], [0.45, 1.8]];
const stbIn = (t, sT, thE, dT) => [[t, sT, thE + STB_SLOT[0][0], STB_SLOT[0][1]], [t + 2.2, sT, thE + STB_SLOT[1][0], STB_SLOT[1][1]], [t + 4.2, sT, thE, dT]];
const stbOut = (t, s0, thE, d0) => [[t, s0, thE, d0], [t + 2.0, s0, thE + STB_SLOT[1][0], STB_SLOT[1][1]], [t + 4.0, s0, thE + STB_SLOT[0][0], STB_SLOT[0][1]]];
function flyPath(pts, ms, my, elan = false) {      // pts = [{p, t, u}] ; trajectoire Catmull-Rom pour p, lissée pour t et u
  return new Promise(res => {
    const n = pts.length - 1, t0 = performance.now(); nav.auto = true;
    const cr = (a, b, c, d, u) => { const u2 = u * u, u3 = u2 * u; return b.clone().multiplyScalar(2).add(c.clone().sub(a).multiplyScalar(u)).add(a.clone().multiplyScalar(2).sub(b.clone().multiplyScalar(5)).add(c.clone().multiplyScalar(4)).sub(d).multiplyScalar(u2)).add(b.clone().multiplyScalar(3).sub(a).sub(c.clone().multiplyScalar(3)).add(d).multiplyScalar(u3)).multiplyScalar(0.5); };
    (function st(now) {
      if (my !== token) { camOverride = null; nav.auto = false; return res(false); }
      const e0 = clamp((now - t0) / ms, 0, 1), e = elan ? 1 - Math.pow(1 - e0, 1.7) : e0 * e0 * (3 - 2 * e0), f = e * n, i = Math.min(n - 1, Math.floor(f)), u = f - i;
      const P = cr(pts[Math.max(0, i - 1)].p, pts[i].p, pts[i + 1].p, pts[Math.min(n, i + 2)].p, u);
      const us = u * u * (3 - 2 * u), T = pts[i].t.clone().lerp(pts[i + 1].t, us), U = pts[i].u.clone().lerp(pts[i + 1].u, u).normalize();
      const f0 = pts[i].f ?? BASE_FOV, f1 = pts[i + 1].f ?? BASE_FOV;
      camOverride = { p: P, t: T, u: U, f: Math.exp(lerp(Math.log(f0), Math.log(f1), us)) }; dirty = true;
      if (e0 >= 1) { camOverride = null; nav.auto = false; return res(true); } requestAnimationFrame(st);
    })(t0);
  });
}
function curPose() { const P = camera.position.clone(), D3 = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  return { p: P, t: P.clone().addScaledVector(D3, ck.on ? 1 : Math.max(1, nav.d)), u: camera.up.clone(), f: camera.fov }; }
const ckArrive = v => [{ p: new THREE.Vector3(0, 5.2, -19), t: new THREE.Vector3(0, 1.8, -5), u: WUP.clone(), f: BASE_FOV }, { p: new THREE.Vector3(-0.1, 2.0, -10.2), t: new THREE.Vector3(0, 1.45, -4.6), u: WUP.clone(), f: 44 },
  { p: CK_HOME.clone().add(new THREE.Vector3(0, 0.02, -0.75)), t: new THREE.Vector3(0, 1.4, -4.5).lerp((v.eye || CK_HOME).clone().add(ckDir(v.yaw, v.pitch)), 0.45), u: WUP.clone(), f: 56 },
  { p: (v.eye || CK_HOME).clone(), t: (v.eye || CK_HOME).clone().add(ckDir(v.yaw, v.pitch)), u: WUP.clone(), f: v.fov }];
async function enterCockpit(v = ckViewPanel(0), my = ++token, via = null, intro = false) {
  loadPano();
  stopAuto(); hideTip(); if (!intro) landingSpin = false; spotSlot = -1; $('spot').classList.remove('show');
  if (ck.on && !camOverride) { if (!inCabin()) ckTurn(v); if (inCabin()) { const pts = [curPose(), ...CAB_DOOR(true), { p: v.eye.clone(), t: v.eye.clone().add(ckDir(v.yaw, v.pitch)), u: WUP.clone(), f: v.fov }]; ckSet(v); return flyPath(pts, 4200, my); } await sleep(reduce ? 0 : 1300); return my === token; }   // déjà dans le cockpit : on tourne la tête
  let back = null;
  if (!via && !ck.on && !camOverride && Math.cos(nav.th) < 0 && nav.d < 6) {                        // près du mât à tribord : on ressort par l'arrière du foc
    back = [nav.s, nav.th, nav.d]; if (!await flyKeys(stbOut(0, nav.s, nav.th, nav.d), my)) return false; via = [STB_AFT]; }
  const A = curPose(), out = A.p.clone().add(new THREE.Vector3(A.p.x, 0, A.p.z - B.z).setY(0).normalize().multiplyScalar(3)).setY(Math.max(A.p.y, 4));
  const pts = via ? [A, ...via, ...ckArrive(v).slice(1)] : [A, { p: out, t: A.t.clone().lerp(new THREE.Vector3(0, 3, -4), .5), u: WUP.clone(), f: BASE_FOV }, ...ckArrive(v)];
  setCkMode(true); ckSet(v);
  audioInit(); ambOn(); const fp = flyPath(pts, 7000, my);
  if (back) { nav.s = nav.ts = back[0]; nav.th = nav.tth = back[1]; nav.d = nav.td = back[2]; }      // en ressortant, on retrouvera ce nom
  const ok = await fp; setTimeout(() => ambOff(), 1200); if (ok && !landingSpin) ckHint(); return ok;
}
async function leaveCockpit(my = ++token) {
  if (!ck.on) return true; hideTip(); spotSlot = -1; $('spot').classList.remove('show');
  if (Math.cos(nav.tth) < 0 && nav.td < 6) {                     // retour près du mât à tribord : par l'arrière du bateau et du foc
    const s0 = nav.ts, th = nav.tth, d = nav.td;
    if (!await leaveCockpitVia([STB_AFT], [s0, th + STB_SLOT[0][0], STB_SLOT[0][1]], 4200, my)) return false;
    return flyKeys(stbIn(0, s0, th, d), my); }
  const A = curPose(), P = new THREE.Vector3(), T = new THREE.Vector3(), U = new THREE.Vector3(); mastPose(P, T, U);
  const cabWas = inCabin(), pts = [A, ...(cabWas ? CAB_DOOR(true) : []), { p: CK_HOME.clone().add(new THREE.Vector3(0, 0.1, -0.7)), t: new THREE.Vector3(0, 1.5, -3.5), u: WUP.clone(), f: Math.min(70, Math.max(A.f, BASE_FOV)) },
    { p: new THREE.Vector3(0, 1.9, -10.5), t: new THREE.Vector3(0, 1.6, -4), u: WUP.clone(), f: BASE_FOV }, { p: new THREE.Vector3(0, 6.5, -20), t: new THREE.Vector3(0, 3, -5), u: WUP.clone(), f: BASE_FOV }, { p: P, t: T, u: U, f: BASE_FOV }];
  setCkMode(false); const ok = await flyPath(pts, cabWas ? 6800 : 3800, my); return ok;
}
// ---------- la cabine : on y entre par la porte du cockpit ; points de vue relevés dans le scan (App-Live-Refonte, bateaux.json)
const CAB_PTS = [['La couchette', [1.3, 0.95, -3.4], [0.35, 1.2, -2.3]], ['Le réchaud', [-0.29, 0.6, -4.29], [-0.05, 0.98, -3.75]], ['L\'écran de bord', [-0.55, 0.92, -4.16], [-0.05, 1.12, -3.3]], ['La soute à voiles', [0, 0.6, 3.4], [0, 1.1, 1.2]], ['La porte du cockpit', [0, 0.95, -4.6], [0.1, 1.1, -2.6]]];
const CAB_DOOR = out => { const L = [{ p: new THREE.Vector3(0.36, 1.5, -5.35), t: C3(0, 0.95, -3.5), u: WUP.clone(), f: 56 }, { p: C3(0.02, 1.08, -4.75), t: C3(0, 0.98, -2), u: WUP.clone(), f: 60 }, { p: C3(0.04, 1.1, -4.1), t: C3(0, 0.9, 0), u: WUP.clone(), f: 62 }];
  return out ? L.reverse().map(q => ({ ...q, t: q.p.clone().add(new THREE.Vector3(0, 0, -1.5)) })) : L; };
const cabView = (E, T, f) => { const eye = C3(...E), L = ckLook(C3(...T), eye); return { eye, yaw: L.yaw, pitch: L.pitch, fov: f }; };
const cabStart = () => cabView([0.02, 1.15, -3.1], [0, 0.85, 1.5], stageW() / stage.clientHeight > 0.9 ? 68 : 80);
async function enterCabin(v = cabStart(), my = ++token) {
  loadCabin(); hideTip(); spotSlot = spotCk = -1; $('spot').classList.remove('show');
  if (inCabin() && !camOverride) { ckTurn(v); await sleep(1300); return my === token; }
  if (!ck.on && !await enterCockpit(ckViewAll(), my, null, landingSpin)) return false;
  const t0 = performance.now(); while (!cab && performance.now() - t0 < 20000) { await sleep(200); if (my !== token) return false; }
  const pts = [curPose(), ...CAB_DOOR(false), { p: v.eye.clone(), t: v.eye.clone().add(ckDir(v.yaw, v.pitch)), u: WUP.clone(), f: v.fov }]; ckSet(v); return flyPath(pts, 5200, my);
}
const cabTags = CAB_PTS.map(([nom, at, eye]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cabtag'; b.textContent = nom; b.hidden = true; b.onclick = () => { const v = cabView(eye, at, 58); if (landingSpin) { landingSpin = false; token++; } ckTurn(v); }; stage.appendChild(b); return { b, at: C3(...at) }; });
function placeCabTags() {
  const on = inCabin() && !camOverride, W = stage.clientWidth, H = stage.clientHeight; $('btnCab').setAttribute('aria-pressed', inCabin());
  for (const T of cabTags) { if (!on) { T.b.hidden = true; continue; } _v.copy(T.at).applyMatrix4(boat.matrixWorld); const d = _v.distanceTo(_cw.setFromMatrixPosition(camera.matrixWorld)); _v.project(camera);
    const x = (_v.x + 1) / 2 * W, y = (1 - _v.y) / 2 * H; T.b.hidden = _v.z > 1 || d < 0.9 || x < 70 || x > stageW() - 70 || y < 70 || y > H - 110; T.b.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`; }
}
const CK_AFT = () => [{ p: CK_HOME.clone().add(new THREE.Vector3(0, 0.1, -0.7)), t: new THREE.Vector3(0, 1.5, -3.5), u: WUP.clone(), f: BASE_FOV },
  { p: new THREE.Vector3(0, 1.9, -10.5), t: new THREE.Vector3(0, 1.6, -4), u: WUP.clone(), f: BASE_FOV }];
const STB_AFT = { p: new THREE.Vector3(-5, 4.5, -12), t: new THREE.Vector3(-1, 3.5, -4), u: WUP.clone(), f: BASE_FOV };   // derrière le bateau, à tribord
async function leaveCockpitVia(via, end, ms, my) {          // via : poses de passage après l'arrière du cockpit ; end = [s, th, d] sur le mât
  if (!ck.on) return true; hideTip(); spotCk = -1; $('spot').classList.remove('show');
  const cabWas = inCabin(), E = navPose(...end); setCkMode(false); const ok = await flyPath([curPose(), ...(cabWas ? CAB_DOOR(true) : []), ...CK_AFT(), ...via, E], ms + (cabWas ? 3000 : 0), my);
  if (ok) { nav.s = nav.ts = end[0]; nav.th = nav.tth = end[1]; nav.d = nav.td = end[2]; dirty = true; }
  return ok;
}
const HINT0 = $('hint').textContent;
function ckHint() { $('hint').textContent = 'Glisse pour regarder tout autour de toi (360°) · pince ou molette pour zoomer'; hint(true); clearTimeout(hintTimer); hintTimer = setTimeout(() => hint(false), 7000); }
function setCkMode(on) {
  ck.on = on; app.classList.toggle('in-ck', on); $('ckTxt').textContent = on ? 'Mât' : 'Cockpit';
  $('alti').style.display = on ? 'none' : ''; $('btnFlip').hidden = false; if (!on) { $('hint').textContent = HINT0; hint(false); } dirty = true;
}
let spotCk = -1;
async function travelCk(o) {
  const my = ++token; current = o; audioInit(); spotSlot = -1; spotCk = -1; $('spot').classList.remove('show', 'pick'); hideTip();
  setView('travel'); $('climbWho').textContent = o.p + ' ' + o.n; $('alti').classList.remove('armed');
  if (!await enterCockpit(ckViewCell(o.ck), my) || my !== token) return;
  spotCk = o.ck; $('spotTxt').textContent = (o.local ? 'Tu es ici' : o.p + ' est ici') + ' · cockpit'; $('spot').classList.add('show'); dirty = true;
  renderDone(o); setTimeout(() => { if (my === token) setView('done'); }, reduce ? 0 : 500);
  try { history.replaceState(null, '', '#' + o.slug); } catch (e) {}
}
function ckTap(x, y) {
  const c = ckPick(x, y); if (c == null) { hideTip(); return; }
  const i = ckOwner[c], o = i >= 0 ? D[i] : null, rect = ckRect(c);
  if (pickMode && DS.zone === 'ck') { if (!o) { selectCk(c); return; } showTipRect(rect, `<b>Place prise</b><small>${esc(o.p)} ${esc(o.n)} · ${ckLabel(c)}</small>`); return; }
  if (!o) { showTipRect(rect, `<b>Place libre dans le cockpit</b><small>${ckLabel(c)}</small><button class="btn red small" type="button" id="ckRes">Réserver cette place</button>`);
    $('ckRes').onclick = () => { hideTip(); startDon(); DS.zone = 'ck'; DS.amt = Math.max(DS.amt, CFG.prix_cockpit || 30); renderAmounts(); gotoStep(2); selectCk(c); }; return; }
  hideTip(); openDonor(o);
}
function showTipRect(r, html) {
  const tip = $('tip'); tip.innerHTML = html; tip.hidden = false; r = r || { x0: stage.clientWidth / 2, x1: stage.clientWidth / 2, y0: stage.clientHeight / 2, y1: stage.clientHeight / 2 };
  const tw = tip.offsetWidth, th = tip.offsetHeight; let x = (r.x0 + r.x1) / 2 - tw / 2, y = r.y0 - th - 10; if (y < 50) y = r.y1 + 10;
  tip.style.left = clamp(x, 8, stage.clientWidth - tw - 70) + 'px'; tip.style.top = clamp(y, 50, stage.clientHeight - th - 8) + 'px';
}
function selectCk(c) { if (c < 0 || ckOwner[c] >= 0) return; DS.ck = c; ckSel = c; drawCk(); const v = ckViewCell(c);
  if (!ck.on || camOverride) enterCockpit(v); else ckTurn(v);
  spotCk = c; $('spotTxt').textContent = 'Ta place · cockpit'; $('spot').classList.add('show', 'pick'); renderPlace(); }
// à l'entrée du cockpit : le premier portrait en entier
const ckEntry = ckViewAll;
$('btnCk').onclick = async () => { if (ck.on) { spotCk = -1; await leaveCockpit(); } else { spotSlot = -1; enterCockpit(ckEntry()); } };

function pickAt(cx, cy) {
  const r = canvas.getBoundingClientRect(); _ndc.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  rig.updateMatrixWorld(); camera.updateMatrixWorld(); ray.setFromCamera(_ndc, camera);
  const hit = ray.intersectObjects(decalMeshes, false)[0]; if (!hit || !hit.uv) return null;
  const t = hit.object.userData.tile, s = t.sLo + hit.uv.y * (t.sHi - t.sLo), su = t.f === 0 ? 1 : -1, sig = (hit.uv.x - 0.5) * TEXW * su;
  const row = rowAt(s); if (!row) return null; const w = zoneW(s); const col = Math.floor((sig + w / 2) / (w / 3));
  if (col < 0 || col >= NC) return null;
  return enc(t.f, row, col);
}

/* =====================================================================  boucle de rendu */
const sunView = () => { camera.updateMatrixWorld(); SAILU.sunV.value.copy(sunDir).transformDirection(camera.matrixWorldInverse); };
// fluidité : si l'appareil n'arrive pas à suivre, on allège par étapes (définition, reflet du bateau, ombres) ; jamais pendant un enregistrement
const LQ = { step: 0, d: [], prev: 0, max: Math.min(devicePixelRatio || 1, isMobile() ? 1.75 : 2) };
renderer.setPixelRatio(LQ.max);
function adapt(now) {
  const d = now - LQ.prev; LQ.prev = now; if (REC.on || document.hidden || d > 400 || now - clock0 < 4000) return;
  LQ.d.push(d); if (LQ.d.length < 60) return; const avg = LQ.d.sort((x, y) => x - y)[30]; LQ.d = [];      // durée médiane : quelques à-coups de chargement ne comptent pas
  if (avg < 30 || LQ.step >= 4) return; LQ.step++;
  if (LQ.step === 1) renderer.setPixelRatio(Math.min(LQ.max, 1.25)); else if (LQ.step === 2) sea.quality.reflect = false; else if (LQ.step === 3) renderer.setPixelRatio(1); else { renderer.shadowMap.autoUpdate = false; }
  resize();
}
let lastLOD = 0, clock0 = performance.now(), lastFrame = performance.now(), lastRender = 0;
function frame(now, seule = false) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
  if (!nav.auto) {
    if (!dragging && Math.abs(nav.vs) > 1e-4) { nav.ts += nav.vs * dt; nav.vs *= Math.exp(-dt * 3.5); }
    if (!dragging && Math.abs(nav.vth) > 1e-4) { nav.tth += nav.vth * dt; nav.vth *= Math.exp(-dt * 4); }
    nav.ts = clamp(nav.ts, S_MIN, S_MAX); nav.tth = clamp(nav.tth, TH_MIN, TH_MAX); nav.td = clamp(nav.td, D_MIN, D_MAX);
    const k = 1 - Math.exp(-dt * 12), kd = 1 - Math.exp(-dt * 6);
    nav.s += (nav.ts - nav.s) * k; nav.th += (nav.tth - nav.th) * k; nav.d *= Math.pow(nav.td / nav.d, kd);
  }
  { const dc = camera.position.distanceTo(CK_HOME); pano.a = scan && dc < 1.6 ? 1 : 0; $('ckCredit').hidden = !((scan && dc < 3.2) || (cab && inCabin())); }
  if (ck.on && !nav.auto) { const k2 = 1 - Math.exp(-dt * 4.2); ck.tpitch = clamp(ck.tpitch, -1.3, 1.3); ck.tfov = clamp(ck.tfov, CK_FOV_MIN, CK_FOV_MAX);
    const dy = ck.tyaw - ck.yaw, dp = ck.tpitch - ck.pitch, df = Math.log(ck.tfov / ck.fov); ck.yaw += dy * k2; ck.pitch += dp * k2; ck.fov *= Math.exp(df * k2); if (ckEye.distanceToSquared(ck.eye) > 1e-8) { ckEye.lerp(ck.eye, k2); dirty = true; }
    if (Math.abs(dy) + Math.abs(dp) + Math.abs(df) > 1e-4) dirty = true; }
  const moving = Math.abs(nav.ts - nav.s) > 1e-4 || Math.abs(nav.tth - nav.th) > 1e-4 || Math.abs(nav.td / nav.d - 1) > 1e-4 || nav.auto;
  const t = (now - clock0) / 1000;
  if (moving || dirty || REC.film || now - lastRender > (nav.d < 1.3 || LQ.step > 1 ? 30 : 12)) {
    adapt(now);
    setRig(t); anemo.rotation.y = t * 9;
    if (!window.__freeCam) placeCamera(); seaStep(t); sunView();
    if (now - lastLOD > 120 || dirty) { updateLOD(); lastLOD = now; }
    renderer.render(scene, camera); lastRender = now; dirty = false; if (REC.draw) REC.draw(now);
    updateOverlays();
  }
  if (seule !== true) requestAnimationFrame(frame);
}
function updateOverlays() {
  const h = hOf(nav.s); setAlti(h);
  $('faceLbl').textContent = nav.d > 6 ? 'Vue d\'ensemble' : (Math.cos(nav.th) >= 0 ? FACEN[0] : FACEN[1]);
  $('flipTxt').textContent = ck.on ? ckKidName(1 - ckSide()) : Math.cos(nav.th) >= 0 ? FACEN[1] : FACEN[0];
  if (ck.on || camOverride) $('faceLbl').textContent = ck.on ? (inCabin() ? 'Cabine' : 'Cockpit') : $('faceLbl').textContent;
  const sp = $('spot');
  if (spotCk >= 0 && ck.on && !camOverride) { if (placeBox(sp, ckRect(spotCk), 5)) fitLbl(sp); }
  else if (spotSlot >= 0 && !ck.on) { if (placeBox(sp, screenRect(spotSlot, spotWhole), 5)) fitLbl(sp); }
  const hv = $('hover');
  if (hoverSlot >= 0 && !ck.on && !(spotSlot >= 0 && hoverSlot === spotSlot)) { hv.classList.add('show'); placeBox(hv, screenRect(hoverSlot), 2); } else hv.classList.remove('show');
}

/* =====================================================================  interactions : glisser, molette, pincer, toucher */
const pointers = new Map(); let downInfo = null, pinch0 = 0, lastMoveT = 0;
canvas.addEventListener('pointerdown', e => {
  try { canvas.setPointerCapture(e.pointerId); } catch (err) {} pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) { downInfo = { x: e.clientX, y: e.clientY, t: performance.now() }; nav.vs = nav.vth = 0; stopAuto(); }
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); }
  hideTip();
});
canvas.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) { if (e.pointerType === 'mouse') hoverAt(e.clientX, e.clientY); return; }
  const p = pointers.get(e.pointerId), dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()], dd = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch0 > 0) { if (ck.on) ck.tfov = clamp(ck.tfov * pinch0 / dd, CK_FOV_MIN, CK_FOV_MAX); else nav.td = clamp(nav.td * pinch0 / dd, D_MIN, D_MAX); } pinch0 = dd; dragging = true; return;
  }
  if (!dragging && downInfo && Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y) > 6) { dragging = true; canvas.classList.add('dragging'); hint(false); }
  if (!dragging) return;
  if (ck.on) { const m = THREE.MathUtils.degToRad(ck.fov) / stage.clientHeight; ck.tyaw += dx * m; ck.tpitch += dy * m; dirty = true; return; }
  const now = performance.now(), dtm = Math.max(12, now - lastMoveT) / 1000; lastMoveT = now;
  const ds = dy * mpp(), dth = -dx / stage.clientWidth * 2.2;
  nav.ts = clamp(nav.ts + ds, S_MIN, S_MAX); nav.tth = clamp(nav.tth + dth, TH_MIN, TH_MAX);
  const vcap = Math.max(1.5, visH() * 4);
  nav.vs = clamp(lerp(nav.vs, ds / dtm, 0.5), -vcap, vcap); nav.vth = clamp(lerp(nav.vth, dth / dtm, 0.5), -3, 3);
});
const endPtr = e => {
  if (!pointers.has(e.pointerId)) return; pointers.delete(e.pointerId);
  if (pointers.size === 0) {
    if (!dragging && downInfo && performance.now() - downInfo.t < 600) (ck.on ? ckTap : tapAt)(e.clientX, e.clientY);
    if (performance.now() - lastMoveT > 80) { nav.vs = 0; nav.vth = 0; }
    dragging = false; canvas.classList.remove('dragging'); downInfo = null;
  }
  if (pointers.size < 2) pinch0 = 0;
};
canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
canvas.addEventListener('pointerleave', () => { if (!pointers.size) { hoverSlot = -1; dirty = true; } });
canvas.addEventListener('wheel', e => {
  e.preventDefault(); stopAuto(); hint(false);
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1;
  if (ck.on) { if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) < 1) ck.tfov = clamp(ck.tfov * Math.exp(e.deltaY * k * 0.0016), CK_FOV_MIN, CK_FOV_MAX); else ck.tyaw += e.deltaX * k * THREE.MathUtils.degToRad(ck.fov) / stage.clientWidth; dirty = true; return; }
  if (e.ctrlKey || e.metaKey) { nav.td = clamp(nav.td * Math.exp(e.deltaY * k * 0.004), D_MIN, D_MAX); return; }
  nav.ts = clamp(nav.ts - e.deltaY * k * mpp(), S_MIN, S_MAX);
  nav.tth = clamp(nav.tth + e.deltaX * k / stage.clientWidth * 2, TH_MIN, TH_MAX);
}, { passive: false });
addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || !$('dlg').hidden) return;
  const r = PITCH;
  if (ck.on) { const a = THREE.MathUtils.degToRad(ck.fov) * 0.15;
    if (e.key === 'ArrowLeft') ck.tyaw += a; else if (e.key === 'ArrowRight') ck.tyaw -= a; else if (e.key === 'ArrowUp') ck.tpitch += a; else if (e.key === 'ArrowDown') ck.tpitch -= a;
    else if (e.key === '+' || e.key === '=') ck.tfov /= 1.3; else if (e.key === '-') ck.tfov *= 1.3; else return; e.preventDefault(); dirty = true; return; }
  if (e.key === 'ArrowUp') nav.ts += r * 2; else if (e.key === 'ArrowDown') nav.ts -= r * 2;
  else if (e.key === 'PageUp') nav.ts += visH() * .8; else if (e.key === 'PageDown') nav.ts -= visH() * .8;
  else if (e.key === 'ArrowLeft') nav.tth -= .25; else if (e.key === 'ArrowRight') nav.tth += .25;
  else if (e.key === '+' || e.key === '=') nav.td /= 1.3; else if (e.key === '-') nav.td *= 1.3; else return;
  e.preventDefault(); stopAuto();
});
let hoverT = 0;
function hoverAt(x, y) { if (ck.on) return; const now = performance.now(); if (now - hoverT < 40) return; hoverT = now; const sl = pickAt(x, y); if (sl !== hoverSlot) { hoverSlot = sl ?? -1; $('hover').classList.toggle('free', hoverSlot >= 0 && owner[hoverSlot] < 0); dirty = true; } }
$('btnCab').onclick = () => { if (inCabin()) enterCockpit(ckViewAll()); else enterCabin(); };
$('btnFlip').onclick = () => { if (ck.on) { const v = ckViewPanel(1 - ckSide()); if (inCabin()) enterCockpit(v); else ckTurn(v); return; } stopAuto(); const f = Math.cos(nav.tth) >= 0 ? 1 : 0; nav.tth = f ? Math.PI : 0; if (nav.td > 4) nav.td = D0; nav.ts = namedS(f, nav.ts, 0.35); };
$('btnOver').onclick = () => { stopAuto(); if (ck.on) { spotCk = -1; nav.s = nav.ts = 8; nav.th = nav.tth = 0.55; nav.d = nav.td = 34; leaveCockpit(); return; } if (nav.td > 6) { nav.td = D0; } else { nav.td = 34; nav.tth = 0.55; } };
$('btnIn').onclick = () => { if (ck.on) { ck.tfov /= 1.5; dirty = true; } else nav.td = clamp(nav.td / 1.5, D_MIN, D_MAX); };
$('btnOut').onclick = () => { if (ck.on) { ck.tfov *= 1.5; dirty = true; } else nav.td = clamp(nav.td * 1.5, D_MIN, D_MAX); };
let hintTimer = setTimeout(() => hint(false), 9000);
function hint(on) { $('hint').classList.toggle('gone', !on); }

// altimètre interactif
const ALTI_MAX = 31;
(function buildAlti() {
  const a = $('alti');
  for (let m = 0; m <= ALTI_MAX; m++) {
    const t = document.createElement('div'); t.className = 'tick' + (m % 5 === 0 ? ' big' : ''); t.style.bottom = (m / ALTI_MAX * 100) + '%'; a.appendChild(t);
    if (m % 5 === 0) { const l = document.createElement('div'); l.className = 'lab'; l.textContent = m + (m === 0 ? ' m' : ''); l.style.bottom = (m / ALTI_MAX * 100) + '%'; a.appendChild(l); }
  }
  const go = e => { const r = a.getBoundingClientRect(); const h = clamp((r.bottom - e.clientY) / r.height * ALTI_MAX, 0, ALTI_MAX); stopAuto(); nav.ts = clamp(h / MAT.A[1], S_MIN, S_MAX); if (nav.td > 4) nav.td = 1.6; };
  a.addEventListener('pointerdown', e => { try { a.setPointerCapture(e.pointerId); } catch (err) {} go(e); a.onpointermove = go; });
  a.addEventListener('pointerup', () => { a.onpointermove = null; });
  a.addEventListener('keydown', e => { if (e.key === 'ArrowUp') nav.ts += 0.5; else if (e.key === 'ArrowDown') nav.ts -= 0.5; else return; e.preventDefault(); });
})();
let lastAlti = -1;
function setAlti(h) {
  if (Math.abs(h - lastAlti) < 0.005) return; lastAlti = h;
  $('altiCur').style.bottom = Math.min(100, h / ALTI_MAX * 100) + '%'; $('altiVal').textContent = fmtM(h);
  $('alti').setAttribute('aria-valuenow', h.toFixed(1));
  if (app.dataset.view === 'travel') $('climbH').textContent = fmtM(h) + ' au-dessus du pont';
}

/* =====================================================================  son */
const SND = { ctx: null, buf: {}, raw: {}, on: true, master: null, rope: null, ropeG: null, amb: null, ambG: null };
const lireSons = () => SND.lu ||= Promise.all(['rope_loop', 'brake', 'clack', 'release', 'ambience_loop'].map(n => fetch('audio/' + n + '.wav').then(r => r.arrayBuffer()).then(b => SND.raw[n] = b).catch(() => {})));
function audioInit() {
  try { if (!SND.ctx) { SND.ctx = new (window.AudioContext || window.webkitAudioContext)(); SND.master = SND.ctx.createGain(); SND.master.connect(SND.ctx.destination); }
        SND.ctx.resume && SND.ctx.resume(); SND.master.gain.value = SND.on ? 1 : 0; } catch (e) { SND.ctx = null; }
}
async function decodeAll() { if (!SND.ctx) return; await Promise.race([lireSons(), sleep(1500)]); await Promise.all(Object.keys(SND.raw).map(async n => { if (SND.buf[n]) return; try { SND.buf[n] = await new Promise((res, rej) => SND.ctx.decodeAudioData(SND.raw[n].slice(0), res, rej)); } catch (e) {} })); }
function shot(n, g = 1) { if (!SND.ctx || !SND.buf[n]) return; const s = SND.ctx.createBufferSource(), gg = SND.ctx.createGain(); s.buffer = SND.buf[n]; gg.gain.value = g; s.connect(gg).connect(SND.master); if (SND.recBus) gg.connect(SND.recBus); s.start(); return { s, g: gg }; }
function loopS(n, g) { if (!SND.ctx || !SND.buf[n]) return [null, null]; const s = SND.ctx.createBufferSource(), gg = SND.ctx.createGain(); s.buffer = SND.buf[n]; s.loop = true; gg.gain.value = g; s.connect(gg).connect(SND.master); if (SND.recBus) gg.connect(SND.recBus); s.start(); return [s, gg]; }
function ropeOn() { if (SND.rope || !SND.ctx) return; [SND.rope, SND.ropeG] = loopS('rope_loop', 0); }
function ropeSpeed(v) { if (!SND.rope) return; const t = SND.ctx.currentTime; SND.rope.playbackRate.setTargetAtTime(Math.min(1.9, .45 + .25 * v), t, .05); SND.ropeG.gain.setTargetAtTime(Math.min(1, v / 1.2) * .5, t, .06); }
function ropeOff() { if (!SND.rope) return; const s = SND.rope; SND.ropeG.gain.setTargetAtTime(0, SND.ctx.currentTime, .04); setTimeout(() => { try { s.stop(); } catch (e) {} }, 400); SND.rope = null; }
function ambOn() { if (SND.amb || !SND.ctx) return; [SND.amb, SND.ambG] = loopS('ambience_loop', 0); if (SND.ambG) SND.ambG.gain.setTargetAtTime(.35, SND.ctx.currentTime, .4); }
function ambOff() { if (!SND.amb) return; const s = SND.amb; SND.ambG.gain.setTargetAtTime(0, SND.ctx.currentTime, .3); setTimeout(() => { try { s.stop(); } catch (e) {} }, 1500); SND.amb = null; }
$('sound').onclick = () => { SND.on = !SND.on; $('sound').setAttribute('aria-pressed', SND.on); if (SND.master) SND.master.gain.setTargetAtTime(SND.on ? 1 : 0, SND.ctx.currentTime, .05); };

/* =====================================================================  montée vers une place */
let token = 0, current = null;
// une hauteur où l'on voit une série de noms sur la face f (et pas le pied du mât ni une zone vide), la plus proche de sNear
function namedS(f, sNear, keep = 0) {
  const half = Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2)) * D0 * 0.7, n = new Float32Array(NR + 1), sr = new Float32Array(NR + 1);
  for (let r = 1; r <= NR; r++) { sr[r] = rowS(r); for (let c = 0; c < NC; c++) if (owner[enc(f, r, c)] >= 0) n[r]++; }
  const dens = s0 => { let a = 0, t = 0; for (let r = 1; r <= NR; r++) if (Math.abs(sr[r] - s0) <= half) { a += n[r]; t += NC; } return t ? a / (Math.max(t, 2 * half / PITCH * NC)) : 0; };
  const S_LO = 2.4, cand = []; let best = 0;
  for (let r = 1; r <= NR; r += 2) if (sr[r] >= S_LO) { const d = dens(sr[r]); cand.push([sr[r], d]); if (d > best) best = d; }
  if (!best) return sNear;
  if (keep && sNear >= S_LO && dens(sNear) >= keep * best) return sNear;
  let out = sNear, gap = Infinity; for (const [sc, d] of cand) if (d >= 0.75 * best && Math.abs(sc - sNear) < gap) { gap = Math.abs(sc - sNear); out = sc; }
  return out;
}
function stopAuto() { if (nav.auto) { nav.auto = false; token++; ropeOff(); nav.ts = nav.s; nav.tth = nav.th; nav.td = nav.d; } }
async function glideTo(sTarget, thTarget, dTarget, my, opts = {}) {
  await decodeAll(); if (my !== token) return false;
  if (reduce) { nav.s = nav.ts = sTarget; nav.th = nav.tth = thTarget; nav.d = nav.td = dTarget; dirty = true; return true; }
  nav.auto = true; const s0 = nav.s, th0 = nav.th, d0 = nav.d, dist = Math.abs(sTarget - s0), dir = Math.sign(sTarget - s0) || 1;
  const vmax = clamp(dist / 3.2, 0.8, opts.vmax || 7.5), ACC = 3.0, BRK = 2.6;
  let s = s0, v = 0.3, sq = false, prev = performance.now();
  if (dist > 0.3) { shot('release', .7); ropeOn(); }
  await new Promise(res => { (function step(now) {
    if (my !== token) return res();
    let dt = Math.min(0.25, (now - prev) / 1000); prev = now; let rem = Math.abs(sTarget - s);
    while (dt > 0 && rem > 0) {                            // sous-pas : même durée de montée quel que soit le nombre d'images par seconde
      const h = Math.min(dt, 0.016); dt -= h; const run = Math.abs(s - s0);
      v = Math.max(0.05, Math.min(Math.sqrt(0.09 + 2 * ACC * run), vmax, Math.sqrt(2 * BRK * rem) + 0.02));
      s += dir * Math.min(rem, v * h); rem = Math.abs(sTarget - s);
    }
    const prog = dist > 0 ? 1 - Math.abs(sTarget - s) / dist : 1, e = prog * prog * (3 - 2 * prog);
    nav.s = nav.ts = s; nav.th = nav.tth = lerp(th0, thTarget, Math.min(1, e * 1.6)); nav.d = nav.td = d0 * Math.pow(dTarget / d0, Math.min(1, e * 1.4));
    ropeSpeed(v);
    if (!sq && rem < 0.9 && dist > 1.5) { sq = true; shot('brake', .5); }
    if (rem <= 1e-4) return res();
    requestAnimationFrame(step); })(performance.now()); });
  nav.auto = false; ropeOff();
  if (my !== token) return false;
  nav.s = nav.ts = sTarget; nav.th = nav.tth = thTarget; nav.d = nav.td = dTarget;
  if (dist > 0.3) shot('clack', 1);
  return true;
}
function setView(v) { app.dataset.view = v; $('panel').scrollTop = 0; }
async function travel(o, { fromFoot = false } = {}) {
  if (isCk(o)) return travelCk(o);
  const my = ++token; current = o; audioInit(); ambOn(); spotCk = -1;
  if (ck.on) { setView('travel'); $('climbWho').textContent = o.p + ' ' + o.n; if (!await leaveCockpit(my) || my !== token) return; }
  spotSlot = -1; $('spot').classList.remove('show', 'pick'); hideTip();
  setView('travel'); $('climbWho').textContent = o.p + ' ' + o.n;
  const { f, row } = dec(o.slot), sT = rowS(row);
  $('altiTarget').style.bottom = Math.min(100, hOf(sT) / ALTI_MAX * 100) + '%'; $('alti').classList.add('armed');
  if (fromFoot) { nav.s = nav.ts = 1.0; nav.td = nav.d = Math.max(nav.d, 1.4); dirty = true; await sleep(250); }
  const ok = await glideTo(sT, f === 0 ? 0 : Math.PI, closeD(), my);
  if (!ok || my !== token) return;
  spotSlot = o.slot; spotWhole = o.perso >= 0; $('spotTxt').textContent = (o.perso >= 0 ? o.p + ' est ici · ' : 'Tu es ici · ') + fmtM(hOf(sT));
  $('spot').classList.add('show'); dirty = true;
  renderDone(o);
  setTimeout(() => { if (my === token) { setView('done'); requestAnimationFrame(() => { if (my === token) nav.td = closeD(); }); } }, reduce ? 0 : 500);
  try { history.replaceState(null, '', '#' + o.slug); } catch (e) {}
  setTimeout(() => { if (my === token) ambOff(); }, 9000);
}
async function tour() {        // toute la montée, du pied à la tête de mât
  const my = ++token; audioInit(); spotSlot = -1; $('spot').classList.remove('show');
  nav.s = nav.ts = 1.0; nav.th = nav.tth = 0; nav.td = nav.d = 1.7; dirty = true; ambOn();
  await glideTo(29.9, 0.2, 2.2, my, { vmax: 0.9 });
  if (my === token) { await sleep(800); ambOff(); }
}

async function flyKeys(K, my) {           // K = [[t (s), s, th, d], …] ; d interpolé en log ; tangentes nulles aux extrémités
  const T = K[K.length - 1][0], val = (i, c) => c === 3 ? Math.log(K[i][c]) : K[i][c];
  const tan = (i, c) => i === 0 || i === K.length - 1 ? 0 : (val(i + 1, c) - val(i - 1, c)) / (K[i + 1][0] - K[i - 1][0]);
  const at = (t, c) => { let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++;
    const t0 = K[i][0], h = K[i + 1][0] - t0, u = clamp((t - t0) / h, 0, 1), u2 = u * u, u3 = u2 * u;
    const v = (2 * u3 - 3 * u2 + 1) * val(i, c) + (u3 - 2 * u2 + u) * h * tan(i, c) + (-2 * u3 + 3 * u2) * val(i + 1, c) + (u3 - u2) * h * tan(i + 1, c);
    return c === 3 ? Math.exp(v) : v; };
  const L = K[K.length - 1];
  if (reduce) { nav.s = nav.ts = L[1]; nav.th = nav.tth = L[2]; nav.d = nav.td = L[3]; dirty = true; return my === token; }
  nav.auto = true; const t0 = performance.now();
  await new Promise(res => { (function step(now) { if (my !== token) return res(); const t = Math.min(T, (now - t0) / 1000);
    nav.s = nav.ts = at(t, 1); nav.th = nav.tth = at(t, 2); nav.d = nav.td = at(t, 3); dirty = true;
    if (t >= T) return res(); requestAnimationFrame(step); })(performance.now()); });
  if (my !== token) return false;
  nav.auto = false; nav.s = nav.ts = L[1]; nav.th = nav.tth = L[2]; nav.d = nav.td = L[3]; return true;
}
// « Survol » : vol de drone — recul, tour complet au-dessus du bateau, retour sur le nom recherché
async function survol() {
  stopAuto(); const my = ++token; audioInit(); hideTip(); ambOn();
  const o = current, hadSpot = spotSlot; $('spot').classList.remove('show'); $('btnSurvol').classList.add('on');
  // fin du vol : sur le nom recherché ; sinon dans le cockpit si on en partait ; sinon face bâbord ou tribord, devant une série de noms
  let back = null; const ckBack = o && isCk(o) ? 'nom' : (!o && ck.on ? { yaw: ck.yaw, pitch: ck.pitch, fov: ck.fov } : null);
  if (ck.on) { spotCk = -1; if (!await leaveCockpit(my)) { $('btnSurvol').classList.remove('on'); return; } }
  if (o && !isCk(o)) { const { f, row } = dec(o.slot); back = { s: rowS(row), th: f === 0 ? 0 : Math.PI, d: closeD() }; }
  else if (!ckBack) { const f = Math.cos(nav.th) >= 0 ? 0 : 1; back = { s: namedS(f, nav.s), th: f ? Math.PI : 0, d: D0 }; }
  // départ près du mât à tribord : on sort d'abord par l'arrière du foc
  const out = Math.cos(nav.th) < 0 && nav.d < 6, t = out ? 4.0 : 0, th0 = out ? nav.th + STB_SLOT[0][0] : nav.th, TAU = Math.PI * 2, stb = back && Math.cos(back.th) < 0;
  const thE = !back ? th0 + 4.8 : stb ? back.th + TAU * Math.round((th0 + 3.3 + 1.0 - 0.3 - STB_SLOT[0][0] - back.th) / TAU) : back.th + TAU * Math.round((th0 + TAU - back.th) / TAU);
  const K = [...(out ? stbOut(0, nav.s, nav.th, nav.d) : [[0, nav.s, th0, nav.d]]), [t + 2.6, clamp(nav.s, 4, 20), th0 + 0.35, 13], [t + 6.2, 15, th0 + 1.5, 32], [t + 10.2, 16, th0 + 3.3, 36],
    ...(!back ? [[t + 13.8, 13, thE - 1.5, 24]] : stb ? [[t + 13.8, 13, thE + STB_SLOT[0][0] + 0.3, 22], ...stbIn(t + 16.6, back.s, thE, back.d)]
      : [[t + 13.8, 13, thE - 1.5, 24], [t + 17.2, back.s, thE - 0.25, 5], [t + 19.6, back.s, thE, back.d]])];
  await flyKeys(K, my);
  $('btnSurvol').classList.remove('on'); setTimeout(() => { if (my === token) ambOff(); }, 1500);
  if (my !== token) return;
  if (ckBack === 'nom') { travelCk(o); return; }
  if (ckBack) { enterCockpit(ckBack, my);              // en sortant du cockpit ensuite, on retrouvera une face pleine de noms
    nav.s = nav.ts = namedS(0, 6); nav.th = nav.tth = 0; nav.d = nav.td = D0; return; }
  nav.s = nav.ts = back.s; nav.th = nav.tth = back.th; nav.d = nav.td = back.d;
  if (o && hadSpot >= 0) { spotSlot = hadSpot; $('spot').classList.add('show'); } dirty = true;
}
$('btnSurvol').onclick = () => { if ($('btnSurvol').classList.contains('on')) { stopAuto(); $('btnSurvol').classList.remove('on'); } else survol(); };

/* =====================================================================  bulle d'information sur une place */
function hideTip() { $('tip').hidden = true; }
function showTip(sl, html) {
  const tip = $('tip'); tip.innerHTML = html; tip.hidden = false;
  const r = screenRect(sl, owner[sl] >= 0 && D[owner[sl]].perso >= 0) || { x0: stage.clientWidth / 2, x1: stage.clientWidth / 2, y0: stage.clientHeight / 2, y1: stage.clientHeight / 2 };
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let x = (r.x0 + r.x1) / 2 - tw / 2, y = r.y0 - th - 10; if (y < 50) y = r.y1 + 10;
  tip.style.left = clamp(x, 8, stage.clientWidth - tw - 70) + 'px'; tip.style.top = clamp(y, 50, stage.clientHeight - th - 8) + 'px';
  tip.querySelectorAll('[data-act]').forEach(b => b.onclick = () => { hideTip(); ACT[b.dataset.act](sl); });
}
const ACT = {
  voir: sl => { const o = D[owner[sl]]; travel(o); },
  perso: sl => openPerso(D[owner[sl]].perso),
  choisir: sl => { startDon(); DS.amt = Math.max(DS.amt, CFG.prix_choix); renderAmounts(); gotoStep(2); selectSlot(sl); },
  prendre: sl => selectSlot(sl),
};
function tapAt(x, y) {
  const sl = pickAt(x, y); if (sl == null) { hideTip(); return; }
  const o = owner[sl] >= 0 ? D[owner[sl]] : null, { row } = dec(sl), h = fmtM(hOf(rowS(row)));
  if (pickMode) {
    if (!o) { selectSlot(sl); return; }
    showTip(sl, `<b>Place prise</b><small>${esc(o.p)} ${esc(o.n)} · ${slotLabel(sl)}</small>`); return;
  }
  if (!o) { showTip(sl, `<b>Place libre</b><small>${slotLabel(sl)} · ${h}</small><button class="btn red small" data-act="choisir">Réserver cette place</button>`); return; }
  hideTip(); if (o.perso >= 0) openPerso(o.perso); else openDonor(o);
}

/* =====================================================================  panneau : accueil */
const NKIDS_DONE = ENF.enfants.filter(e => e.finance >= 1).length;
function renderStats() {
  const taken = NS - freeCount();
  $('stats').innerHTML = `<div class="stat"><b>${nf(D.length)}</b><span>noms à bord</span><div class="bar"><i style="width:${(taken / NS * 100).toFixed(1)}%"></i></div></div>
    <div class="stat"><b>${nf(NS - taken)}</b><span>places libres sur ${nf(NS)}</span></div>
    <div class="stat"><b>${nf(ENF.anterieurs + NKIDS_DONE)}</b><span>enfants sauvés avec Initiatives-Cœur</span></div>`;
}
function showMsg(html, buttons) {
  const m = $('msg'); m.innerHTML = ''; const p = document.createElement('p'); p.innerHTML = html; m.appendChild(p);
  if (buttons && buttons.length) { const row = document.createElement('div'); row.className = 'row';
    buttons.forEach(([label, fn]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = label; b.onclick = fn; row.appendChild(b); }); m.appendChild(row); }
  m.classList.add('show');
}
function go(o) { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); $('msg').classList.remove('show'); travel(o, { fromFoot: true }); }
$('form').addEventListener('submit', ev => {
  ev.preventDefault(); audioInit();
  const p = $('prenom').value.trim(), n = $('nom').value.trim();
  if (!p || !n) { showMsg('Saisis ton <strong>prénom</strong> et ton <strong>nom</strong>, tels que tu les as indiqués lors de ton don.'); (p ? $('nom') : $('prenom')).focus(); return; }
  const r = search(p, n);
  if (r.hits.length === 1) return go(r.hits[0]);
  if (r.hits.length > 1) return showMsg(`${r.hits.length} personnes s'appellent <strong>${esc(r.hits[0].p + ' ' + r.hits[0].n)}</strong> sur le mât. Laquelle est la tienne ?`,
    r.hits.map(o => [`${FACEN[dec(o.slot).f]} · ${fmtM(hOf(rowS(dec(o.slot).row)))}${o.v >= 0 ? ' · ' + VILLES[o.v] : ''}`, () => go(o)]));
  if (r.close.length) return showMsg(`Nous ne trouvons pas <strong>${esc(p + ' ' + n)}</strong>. Voulais-tu dire :`, r.close.map(o => [o.p + ' ' + o.n, () => go(o)]));
  showMsg(`<strong>${esc(p + ' ' + n)}</strong> n'est pas encore sur le mât.`, [['Mettre ce nom sur le mât', () => { startDon(); $('dPrenom').value = p; $('dNom').value = n; }]]);
});
function chip(label, cls, fn, href) {
  const b = document.createElement(href ? 'a' : 'button'); if (href) b.href = href; else b.type = 'button';
  b.className = 'chip ' + (cls || ''); b.innerHTML = label; if (fn) b.onclick = fn; return b;
}
(function buildChips() {
  const box = $('examples'), lab = t => { const s = document.createElement('span'); s.className = 'lab2'; s.textContent = t; return s; }, sep = () => { const s = document.createElement('span'); s.className = 'sep'; return s; };
  box.append(chip('Enfants sauvés', 'blue', () => openKids()), chip('Messages', 'blue', () => openMessages()), chip('Contreparties', 'blue', () => openTiers()),
    chip('Carte des donateurs', 'blue', () => openMap()), chip('Le mât en fun facts', 'blue', null, 'mat.html'), chip('Boutique solidaire', 'blue', null, CFG.boutique_url || '#'), chip('Toute la montée', 'blue', () => { audioInit(); tour(); }), sep());
  box.append(lab('Personnalités et influenceurs :')); PERS.forEach((P, k) => box.append(chip('♥ ' + esc(P.prenom + ' ' + P.nom), 'perso', () => go(D.find(o => o.perso === k)))));
  box.append(sep(), lab('Exemples :'));
  const ex = [D.find(o => o.dup > 1), D.find(o => o.p === 'Anna' && o.n === 'Brunet'), D.find(o => o.m && o.pal >= 3)].filter(Boolean);
  ex.forEach(o => box.append(chip(esc(o.p + ' ' + o.n), '', () => { $('prenom').value = o.p; $('nom').value = o.n; $('form').requestSubmit(); })));
})();

/* =====================================================================  panneau : merci / mon don */
const DYK = [
  "Sur un IMOCA, le haut du mât ne doit pas dépasser 29 m au-dessus de l'eau : c'est le tirant d'air maximum fixé par la classe.",
  "Depuis 2013, les mâts des IMOCA sont monotypes : le même pour tous les bateaux, fabriqué à Lorient par Lorima.",
  "Le mât d'un IMOCA est incliné vers l'arrière, entre 2 et 6 degrés selon la jauge : les marins appellent ça la quête.",
  "Un mât monotype de 28,5 m pesait 240 kg : à peu près le poids de trois adultes, pour un tube haut comme un immeuble de 10 étages.",
];
const KG = { 551: 'f', 552: 'm', 553: 'f', 554: 'm', 555: 'm', 556: 'f', 557: 'f', 558: 'm' };
const acc = (k, m, f) => KG[k.num] === 'f' ? f : m;
// date d'une étape : « le 17 sept. 2026 » si elle a eu lieu, « prévue le … » sinon (dates prévisionnelles)
const dq = (d, done, w) => d ? (done ? ' le ' : ` ${w} le `) + fdate(d) : (done ? '' : ' (date à fixer)');
const moisDe = d => { const t = new Date(d + 'T12:00:00'); return 'en ' + t.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); };
function kidStatus(k) {
  const opere = acc(k, 'Opéré', 'Opérée'), rentre = acc(k, 'rentré', 'rentrée');
  return { rentree: `${opere} avec succès, ${rentre} ${k.pays === 'Haïti' ? 'en Haïti' : 'au pays'} le ${fdate(k.retour)}`,
    convalescence: `${opere} le ${fdate(k.operation)}, en convalescence dans sa famille d'accueil`,
    'en-france': `En France depuis le ${fdate(k.arrivee)}, opération prévue le ${fdate(k.operation)}`,
    'arrivee-prevue': `Arrivée en France prévue le ${fdate(k.arrivee)}`,
    dossier: `Dossier médical accepté, arrivée en France prévue le ${fdate(k.arrivee)}`,
    financement: `En cours de financement : ${Math.round(k.finance * 100)} %${k.arrivee ? `, arrivée envisagée ${moisDe(k.arrivee)}` : ''}` }[k.statut];
}
function kidWhere(k) {                // une ligne sur l'enfant, sans numéro
  return ['rentree', 'convalescence'].includes(k.statut) ? `${acc(k, 'Opéré', 'Opérée')} à ${k.hopital}`
    : k.statut === 'en-france' ? `${acc(k, 'Accueilli', 'Accueillie')} à ${k.accueil || k.hopital}` : `${acc(k, 'Attendu', 'Attendue')} à ${k.hopital}`;
}
function kidSteps(k) {
  const st = k.statut, inFr = ['en-france', 'convalescence', 'rentree'].includes(st), op = ['convalescence', 'rentree'].includes(st);
  const L = [[true, 'Dossier médical accepté par Mécénat Chirurgie Cardiaque'], [k.finance >= 1, `Opération financée${k.finance < 1 ? ` (${Math.round(k.finance * 100)} %)` : ''}`],
    [inFr, `Arrivée en France${dq(k.arrivee, inFr, 'prévue')}${k.accueil ? ', famille d\'accueil à ' + k.accueil : ''}`],
    [op, `Opération${dq(k.operation, op, 'prévue')}${k.hopital ? ' à ' + k.hopital : ''}`],
    [st === 'rentree', `Retour ${k.pays === 'Haïti' ? 'en Haïti' : 'au pays'}${dq(k.retour, st === 'rentree', 'prévu')}`]];
  const firstTodo = L.findIndex(x => !x[0]);
  return L.map(([done, txt], j) => `<li class="${done ? 'ok' : j === firstTodo ? 'now' : ''}">${esc(txt)}</li>`).join('');
}
const avatarFor = (txt, col) => `<div class="avatar" style="background:${col}">${esc(txt)}</div>`;
const ageTxt = k => k.age < 1 ? `${Math.max(1, Math.round(k.age * 12))} mois` : k.age < 2 ? '1 an' : `${Math.floor(k.age)} ans`;
// cadrage des photos d'enfants (data/enfants.json → cadrage : centre du visage x, y, largeur du visage t, hauteur/largeur r)
const kCad = k => Object.assign({ x: .5, y: .35, t: .4, r: 1.25 }, k.cadrage || {});
const kPos = k => { const c = kCad(k); return `${(c.x * 100).toFixed(1)}% ${(c.y * 100).toFixed(1)}%`; };
function kBox(k, fill = .5) {          // vignette carrée : place de la photo (en fractions du carré), le visage occupe « fill » de la largeur
  const c = kCad(k), w = Math.max(1, fill / c.t, 1 / c.r), h = w * c.r;
  return { w, h, x: clamp(.5 - c.x * w, 1 - w, 0), y: clamp(.5 - c.y * h, 1 - h, 0) };
}
const kBoxCss = (k, fill) => { const b = kBox(k, fill), P = v => (v * 100).toFixed(1) + '%'; return `position:absolute;max-width:none;object-fit:fill;width:${P(b.w)};height:${P(b.h)};left:${P(b.x)};top:${P(b.y)}`; };
const kidAvatar = (k, cls = '') => k.photo ? `<div class="avatar ${cls}" style="background:#b8323a"><img src="${esc(k.photo)}" alt="" loading="lazy" style="${kBoxCss(k, .5)}" onerror="this.remove()"><span>${esc(k.prenom[0])}</span></div>` : avatarFor(k.prenom[0], '#b8323a');
// lien vers la fiche d'un donateur (prénom seul par défaut)
function saveLocal(o) {               // met à jour un don enregistré dans ce navigateur (prototype)
  try { const L = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'), j = L.findIndex(x => x.p === o.p && x.n === o.n && x.d === o.d && x.slot === o.slot && (x.ck ?? -1) === (o.ck ?? -1));
    if (j >= 0) { L[j].news = o.news; localStorage.setItem(LOCAL_KEY, JSON.stringify(L)); } } catch (e) {}
}
const NEWS_KEY = 'nom-sur-le-mat-nouvelles';
const newsOf = k => { try { return (JSON.parse(localStorage.getItem(NEWS_KEY) || '{}'))[k.num] || null; } catch (e) { return null; } };
const setNews = (k, v) => { try { const N = JSON.parse(localStorage.getItem(NEWS_KEY) || '{}'); if (v) N[k.num] = v; else delete N[k.num]; localStorage.setItem(NEWS_KEY, JSON.stringify(N)); } catch (e) {} };
// « Recevoir des nouvelles » d'un enfant : depuis sa fiche (avec une adresse) ou depuis son propre don
function newsBlock(k) {
  const box = document.createElement('div'); box.className = 'newsbox'; const mine = D.filter(o => o.local && o.e === ENF.enfants.indexOf(k)).slice(-1)[0];
  const draw = () => { const on = mine ? mine.news : !!newsOf(k);
    box.innerHTML = on ? `<b>Tu suis ${esc(k.prenom)}</b><span>Tu recevras un e-mail à chaque étape : arrivée en France, opération, retour chez ${acc(k, 'lui', 'elle')}. <em>Démo : aucun e-mail n'est encore envoyé.</em></span><button class="lk" type="button" data-n="off">Ne plus recevoir</button>`
      : `<b>Recevoir des nouvelles de ${esc(k.prenom)}</b><span>Un e-mail à chaque étape : arrivée en France, opération, retour chez ${acc(k, 'lui', 'elle')}.</span>`
        + (mine ? `<button class="btn small red" type="button" data-n="on">Je veux des nouvelles</button>` : `<form class="nf"><input type="email" required placeholder="ton.adresse@exemple.fr" autocomplete="email" aria-label="Ton adresse e-mail"><button class="btn small red" type="submit">Je veux des nouvelles</button></form>`);
    const off = box.querySelector('[data-n=off]'); if (off) off.onclick = () => { if (mine) { mine.news = false; saveLocal(mine); } else setNews(k, null); draw(); };
    const onB = box.querySelector('[data-n=on]'); if (onB) onB.onclick = () => { mine.news = true; saveLocal(mine); draw(); };
    const f = box.querySelector('form'); if (f) f.onsubmit = e => { e.preventDefault(); const m = f.querySelector('input').value.trim(); if (!m) return; setNews(k, { depuis: new Date().toISOString().slice(0, 10) }); draw(); }; };
  draw(); return box;
}
// écran « Merci » : sa photo, son lien personnel pour revenir, les nouvelles de l'enfant
function renderMine(o) {
  const box = $('tMine'); if (!box) return; if (!o.local) { box.hidden = true; box.innerHTML = ''; return; }
  const k = o.e >= 0 ? ENF.enfants[o.e] : null;
  box.innerHTML = `${o.ph ? `<img class="mephoto" src="${esc(o.ph)}" alt="Ta photo">` : ''}<div><b>Ta fiche t'attend</b><span>Pour la retrouver quand tu reviendras : ton lien personnel t'est envoyé avec ton reçu fiscal, et ce navigateur s'en souvient (bouton « Ma fiche » sur l'accueil).</span>
    <div class="mine-act"><button class="btn small" type="button" data-m="fiche">Voir ma fiche</button><button class="btn small" type="button" data-m="copy">Copier mon lien</button></div></div>`;
  box.hidden = false; box.querySelector('[data-m=fiche]').onclick = () => openDonor(o);
  box.querySelector('[data-m=copy]').onclick = async e => { const b = e.currentTarget; try { await navigator.clipboard.writeText(ficheURL(o)); b.textContent = 'Lien copié'; } catch (x) { b.textContent = ficheURL(o); } };
  if (k) box.appendChild(newsBlock(k));
}
const donLink = (o, txt) => `<a class="dn" href="#fiche-${esc(o.slug)}" data-don="${o.i}" title="${esc(o.p + ' ' + o.n + (o.v >= 0 ? ' · ' + VILLES[o.v] : ''))}">${esc(txt ?? o.p)}</a>`;
document.addEventListener('click', e => { const a = e.target.closest('[data-don]'); if (!a) return; e.preventDefault(); const o = D[+a.dataset.don]; if (o) openDonor(o); });
function kidCard(k, compact) {
  return `<div class="top">${kidAvatar(k)}<div><small>${esc(kidWhere(k))} · histoire fictive (démo)</small><h3>${esc(k.prenom)}, ${ageTxt(k)}</h3><p>${esc(k.ville)}, ${esc(k.pays)}</p></div></div>
    <p><b>${esc(kidStatus(k))}</b></p><div class="prog"><i style="width:${Math.round(k.finance * 100)}%"></i></div>
    ${compact ? '' : `<p>${esc(k.patho)} : ${esc(k.simple)}</p><ul class="timeline">${kidSteps(k)}</ul>`}`;
}
function renderDone(o) {
  renderMine(o); if (isCk(o)) return renderDoneCk(o);
  const { f, row, col } = dec(o.slot), s = rowS(row), h = hOf(s), P = o.perso >= 0 ? PERS[o.perso] : null;
  $('tMerci').textContent = P ? '' : 'Merci '; $('tName').textContent = P ? o.p + ' ' + o.n : o.p + ' !';
  document.querySelector('.thanks .merci').classList.toggle('long', ($('tMerci').textContent + $('tName').textContent).length > 13);
  const pills = [[P ? 'red' : '', FACEN[f]], ['', 'Rang ' + row + (P ? '' : ' · place ' + COLN[col])], ['', fmtM(h)]];
  if (P) pills.unshift(['red', 'Personnalité']);
  else if (CFG.afficher_palier && o.pal >= 0) pills.push(['gold', CTP.paliers[o.pal].nom]);
  if (o.local) pills.push(['red', 'Nouveau à bord']);
  $('tWhere').innerHTML = pills.map(([c, t]) => `<span class="pill ${c}">${esc(t)}</span>`).join('');
  const q = $('tQuote'); q.hidden = !o.m; q.innerHTML = o.m ? `« ${esc(o.m)} »<small>${o.local ? 'En attente de validation avant affichage public' : 'Message laissé lors du don'}${o.d ? ' · ' + fdate(o.d) : ''}</small>` : '';
  const pc = $('tPerso'); pc.hidden = !P; if (P) pc.innerHTML = persoCard(P, true);
  const kidEl = $('tKid'), k = o.e >= 0 ? ENF.enfants[o.e] : null; kidEl.hidden = !k;
  if (k) { kidEl.innerHTML = `<small>${P ? 'Ce don soutient' : 'Ton don participe à sauver'}</small>` + kidCard(k, true) + `<button class="btn small" type="button" id="kidMore">Voir sa fiche et son parcours</button>`; $('kidMore').onclick = () => openKid(k); }
  const horizon = 3.57 * Math.sqrt(Math.max(h, .5)), floors = Math.max(1, Math.round(h / 3));
  $('tFacts').innerHTML = [['Hauteur', fmt1(h), 'm', 'au-dessus du pont'], ['Horizon', '≈ ' + Math.round(horizon), 'km', 'de mer visible depuis ton nom, par temps clair'],
    ['Comme un immeuble', floors, floors > 1 ? 'étages' : 'étage', 'environ 3 m par étage'], ['Ta rangée', row, '', `sur ${NR} de chaque côté du mât`]]
    .map(([l, v, u, sub]) => `<div class="fact"><small>${l}</small><b>${v}<u>${u}</u></b><span>${sub}</span></div>`).join('');
  // voisins de mât
  const nb = [], nm = i => i >= 0 ? `<strong>${donLink(D[i], D[i].p + ' ' + D[i].n)}</strong>` : null;
  if (!P) for (let c = 0; c < NC; c++) if (c !== col) { const w = owner[enc(f, row, c)]; if (w >= 0 && D[w].perso < 0) nb.push(nm(w) + (c < col ? ' juste avant toi' : ' juste après toi')); }
  const up = row < NR ? owner[enc(f, row + 1, P ? 1 : col)] : -1, dn = row > 1 ? owner[enc(f, row - 1, P ? 1 : col)] : -1;
  if (up >= 0) nb.push(nm(up) + ' juste au-dessus'); if (dn >= 0) nb.push(nm(dn) + ' juste en dessous');
  $('tNeigh').innerHTML = nb.length ? (P ? 'Ses voisins de mât : ' : 'Tes voisins de mât : ') + nb.join(', ') + '.' : '';
  // près de chez soi (prénoms seulement)
  const near = $('tNear'); near.innerHTML = '';
  if (o.v >= 0) {
    const ville = VILLES[o.v], dep = DEPS[o.v], sameV = D.filter(x => x.v === o.v && x !== o), sameD = D.filter(x => x.v >= 0 && DEPS[x.v][0] === dep[0] && x !== o);
    const names = list => list.slice(0, 14).map(x => donLink(x)).join(', ');
    near.innerHTML = `<div><strong>${plural(sameV.length, 'autre donateur', 'autres donateurs')} ${esc(deVille(ville))}</strong>${sameV.length ? ' : ' + names(sameV) + (sameV.length > 14 ? '…' : '') : ''}</div>
      <div><strong>${plural(sameD.length, 'donateur', 'donateurs')} dans ${esc(dansDep(dep))}</strong></div>`;
  }
  renderExtras(o); renderMyMap(o); renderVoy(o, !P);
  $('tDyk').textContent = DYK[o.i % DYK.length];
}
function renderDoneCk(o) {
  const num = ckNum(o.ck), kidN = ckKid(o.ck);
  $('tMerci').textContent = 'Merci '; $('tName').textContent = o.p + ' !'; document.querySelector('.thanks .merci').classList.toggle('long', (o.p.length + 7) > 13);
  const pills = [['red', 'Cockpit'], ['', `Portrait de ${kidN} · place ${num}`]]; if (CFG.afficher_palier && o.pal >= 0) pills.push(['gold', CTP.paliers[o.pal].nom]); if (o.local) pills.push(['red', 'Nouveau à bord']);
  $('tWhere').innerHTML = pills.map(([c, t]) => `<span class="pill ${c}">${esc(t)}</span>`).join('');
  const q = $('tQuote'); q.hidden = !o.m; q.innerHTML = o.m ? `« ${esc(o.m)} »<small>${o.local ? 'En attente de validation avant affichage public' : 'Message laissé lors du don'}${o.d ? ' · ' + fdate(o.d) : ''}</small>` : '';
  $('tPerso').hidden = true;
  const kidEl = $('tKid'), k = o.e >= 0 ? ENF.enfants[o.e] : null; kidEl.hidden = !k;
  if (k) { kidEl.innerHTML = `<small>Ton don participe à sauver</small>` + kidCard(k, true) + `<button class="btn small" type="button" id="kidMore">Voir sa fiche et son parcours</button>`; $('kidMore').onclick = () => openKid(k); }
  $('tFacts').innerHTML = [['Sous ses yeux', '≈ 1', 'm', 'de Violette quand elle barre ou règle ses voiles'], ['Autour du monde', '≈ 45 000', 'km', 'au Vendée Globe, dans le cockpit'],
    ['Ta place', `n° ${num}`, '', `dans le portrait de ${kidN}, sur ${nf(CK.n)} places`], ['Le cockpit', nf(ckOwner.filter(i => i >= 0).length), 'noms', 'déjà à bord']]
    .map(([l, v, u, sub]) => `<div class="fact"><small>${l}</small><b>${v}<u>${u}</u></b><span>${sub}</span></div>`).join('');
  const nb = ckNeighbors(o.ck).map(([i, w]) => `<strong>${donLink(D[i], D[i].p + ' ' + D[i].n)}</strong> ${w}`);
  $('tNeigh').innerHTML = nb.length ? 'Tes voisins dans le cockpit : ' + nb.join(', ') + '.' : '';
  const near = $('tNear'); near.innerHTML = '';
  if (o.v >= 0) { const sameV = D.filter(x => x.v === o.v && x !== o); near.innerHTML = `<div><strong>${plural(sameV.length, 'autre donateur', 'autres donateurs')} ${esc(deVille(VILLES[o.v]))}</strong>${sameV.length ? ' : ' + sameV.slice(0, 14).map(x => donLink(x)).join(', ') + (sameV.length > 14 ? '…' : '') : ''}</div>`; }
  renderExtras(o); renderMyMap(o); renderVoy(o, true); $('tDyk').textContent = DYK[o.i % DYK.length];
}
$('replay').onclick = () => current && travel(current, { fromFoot: true });
$('myCard').onclick = () => current && openDonor(current);
$('shop').href = CFG.boutique_url || '#';
$('again').onclick = () => { token++; spotSlot = -1; $('spot').classList.remove('show'); $('alti').classList.remove('armed'); setView('home'); $('prenom').value = ''; $('nom').value = ''; $('prenom').focus();
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} };
$('copy').onclick = () => current ? openShare(current.local ? 'mine' : 'donor', current) : openShare('site');
$('social').onclick = () => current && openSocial(current, current.perso < 0);
$('social2').onclick = () => current && openSocial(current, current.perso < 0);

/* =====================================================================  cartes (France, monde) */
const CNT = VILLES.map(() => 0); D.forEach(o => { if (o.v >= 0) CNT[o.v]++; });
const VXY = Object.fromEntries(Object.entries(GEO.villes));
const NDON = CNT.reduce((a, b) => a + b, 0), NVILLES = CNT.filter(c => c > 0).length;
const VOY = /^[AEIOUYÉÈÊÂÎÔÛ]/i;
function deVille(v) { if (/^Le /.test(v)) return 'du ' + v.slice(3); if (/^Les /.test(v)) return 'des ' + v.slice(4); if (/^La /.test(v)) return 'de La ' + v.slice(3); return (VOY.test(v) ? "d'" : 'de ') + v; }
function dansDep([code, nom]) { const fem = /^(Charente|Côte|Corse|Creuse|Dordogne|Drôme|Gironde|Haute|Loire|Lozère|Manche|Marne|Mayenne|Meuse|Moselle|Nièvre|Oise|Orne|Sarthe|Savoie|Seine|Somme|Vendée|Vienne|Haute-)/.test(nom);
  const plur = /^(Bouches|Alpes|Pyrénées|Côtes|Hautes|Deux|Yvelines|Ardennes|Landes|Vosges)/.test(nom);
  if (code === '75') return 'Paris (75)'; return (plur ? 'les ' : fem ? 'la ' : VOY.test(nom) ? "l'" : 'le ') + nom + ` (${code})`; }
function renderMap(box, me, capEl) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${GEO.w} ${GEO.h}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Carte de France : ${plural(NDON, 'donateur', 'donateurs')} dans ${plural(NVILLES, 'ville', 'villes')}`);
  const land = document.createElementNS(ns, 'path'); land.setAttribute('d', GEO.path); land.setAttribute('class', 'land'); svg.appendChild(land);
  VILLES.map((v, i) => i).filter(i => CNT[i] > 0).sort((a, b) => CNT[b] - CNT[a]).forEach(i => {
    const [x, y] = VXY[VILLES[i]], r = 6 + 3.2 * Math.sqrt(CNT[i]);
    const c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', r); c.setAttribute('class', 'dot' + (i === me ? ' me' : ''));
    const t = document.createElementNS(ns, 'title'); t.textContent = `${VILLES[i]} : ${plural(CNT[i], 'donateur', 'donateurs')}`; c.appendChild(t);
    c.addEventListener('click', () => { svg.querySelectorAll('.dot.sel').forEach(d => d.classList.remove('sel')); c.classList.add('sel');
      if (capEl) { const L = D.filter(o => o.v === i); capEl.innerHTML = `<strong>${esc(VILLES[i])}</strong> : ${plural(CNT[i], 'donateur', 'donateurs')} — ${L.slice(0, 24).map(o => donLink(o)).join(', ')}${L.length > 24 ? '…' : ''}`; } });
    svg.appendChild(c);
  });
  if (me >= 0 && CNT[me]) {
    const [x, y] = VXY[VILLES[me]];
    const ring = document.createElementNS(ns, 'circle'); ring.setAttribute('cx', x); ring.setAttribute('cy', y); ring.setAttribute('r', 6 + 3.2 * Math.sqrt(CNT[me])); ring.setAttribute('class', 'ring'); svg.appendChild(ring);
    const m2 = svg.querySelector('.dot.me'); if (m2) svg.appendChild(m2);
    const lb = document.createElementNS(ns, 'text'); lb.setAttribute('class', 'lbl'); lb.textContent = VILLES[me];
    const right = x < GEO.w * .62; lb.setAttribute('x', right ? x + 26 : x - 26); lb.setAttribute('y', y + 12); lb.setAttribute('text-anchor', right ? 'start' : 'end'); svg.appendChild(lb);
  }
  box.innerHTML = ''; box.appendChild(svg);
}
$('tMap').addEventListener('click', () => openMap(current));
function renderMyMap(o) {
  renderMap($('tMapSvg'), o.v, $('tMapCap'));
  if (o.v >= 0) { const n = CNT[o.v], v = VILLES[o.v];
    $('tMapCap').innerHTML = n > 1 ? `Tu es l'un des <strong>${n} donateurs ${esc(deVille(v))}</strong>, parmi ${plural(NDON, 'donateur', 'donateurs')} dans ${plural(NVILLES, 'ville', 'villes')}.`
      : `Tu es le premier donateur <strong>${esc(deVille(v))}</strong>, parmi ${plural(NDON, 'donateur', 'donateurs')}.`; }
  else $('tMapCap').innerHTML = `Les donateurs viennent de <strong>${plural(NVILLES, 'ville', 'villes')}</strong> de France.`;
}
function worldMap(sel) {
  const W = WORLD, ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', `0 0 ${W.w} ${W.h}`);
  const camp = {}; ENF.enfants.filter(k => k.finance >= 1).forEach(k => camp[k.iso] = (camp[k.iso] || 0) + 1);
  for (const [id, d] of Object.entries(W.pays)) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); p.setAttribute('class', 'c' + (ENF.histo[id] || camp[id] ? ' on' : '')); svg.appendChild(p); }
  const ids = [...new Set([...Object.keys(ENF.histo), ...Object.keys(camp)])].filter(id => W.centres[id]);
  ids.sort((a, b) => ((ENF.histo[b]?.[1] || 0) + (camp[b] || 0)) - ((ENF.histo[a]?.[1] || 0) + (camp[a] || 0)));
  for (const id of ids) {
    const n = (ENF.histo[id]?.[1] || 0) + (camp[id] || 0), [x, y] = W.centres[id];
    const c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 1.6 + 0.9 * Math.sqrt(n));
    c.setAttribute('class', 'b' + (camp[id] ? ' new' : '') + (sel === id ? ' sel' : ''));
    const t = document.createElementNS(ns, 'title'); t.textContent = `${ENF.histo[id]?.[0] || ''} : ${n} enfant${n > 1 ? 's' : ''} opéré${n > 1 ? 's' : ''}${camp[id] ? ` (dont ${camp[id]} grâce au mât)` : ''}`; c.appendChild(t);
    svg.appendChild(c);
  }
  if (sel && W.centres[sel]) { const [x, y] = W.centres[sel]; const r = document.createElementNS(ns, 'circle'); r.setAttribute('cx', x); r.setAttribute('cy', y); r.setAttribute('r', 6); r.setAttribute('class', 'ring'); r.setAttribute('style', 'fill:none;stroke:#e5202e;stroke-width:1.5'); svg.appendChild(r); }
  const box = document.createElement('div'); box.className = 'world'; box.appendChild(svg); return box;
}


/* =====================================================================  carte du monde des enfants (photos, trajets, zoom) */
const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, at = {}, parent) => { const e = document.createElementNS(SVGNS, tag); for (const k in at) e.setAttribute(k, at[k]); if (parent) parent.appendChild(e); return e; };
function wproj(lon, lat) {               // projection Natural Earth I, identique à gen_world.py
  const P = WORLD.proj, l = lon * Math.PI / 180, p = lat * Math.PI / 180, p2 = p * p, p4 = p2 * p2;
  const x = l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)));
  const y = p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
  return [x * P.S - P.x0, -y * P.S - P.y0];
}
const KIDS = ENF.enfants.filter(k => k.lat != null);
const kidXY = k => wproj(k.lon, k.lat), hopXY = k => wproj(k.hop_lon, k.hop_lat);
const kidCol = k => ['rentree', 'convalescence'].includes(k.statut) ? 'var(--vert)' : k.finance < 1 ? '#f2a516' : 'var(--ciel)';
const kidStage = k => ({ rentree: 'Opéré·e et rentré·e', convalescence: 'Opéré·e', 'en-france': 'En France', 'arrivee-prevue': 'Arrivée prévue', dossier: 'Voyage en préparation', financement: 'En cours de financement' }[k.statut] || '');
// courbe pays → hôpital (arc tendu vers le nord)
function arcPath(a, b) { const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, d = Math.hypot(b[0] - a[0], b[1] - a[1]); return `M${a[0]},${a[1]} Q${mx},${my - d * 0.28} ${b[0]},${b[1]}`; }
function drawBase(svg, opts = {}) {
  const camp = {}; KIDS.forEach(k => camp[k.iso] = (camp[k.iso] || 0) + 1);
  const gC = sv('g', { class: 'countries' }, svg);
  for (const [id, d] of Object.entries(WORLD.pays)) sv('path', { d, class: 'c' + (ENF.histo[id] || camp[id] ? ' on' : '') }, gC);
  const gH = sv('g', { class: 'histo' }, svg), bub = [];
  Object.entries(ENF.histo).filter(([id]) => WORLD.centres[id]).sort((a, b) => b[1][1] - a[1][1]).forEach(([id, [nm, n]]) => {
    const [x, y] = WORLD.centres[id], g = sv('g', { class: 'hb', transform: `translate(${x},${y})` }, gH);
    sv('circle', { r: 3 + 1.1 * Math.sqrt(n) }, g); sv('title', {}, g).textContent = `${nm} : ${n} enfants opérés avant la campagne`;
    bub.push({ g, x, y });
  });
  return { gH, bub };
}

// zoom / déplacement d'une carte SVG (molette, pincement, glisser, boutons) ; onApply(vb, u) avec u = unités SVG par pixel
function panZoom(svg, W, H, minW, onApply, onTap) {
  const vb = { x: 0, y: 0, w: W, h: H }; let asp = H / W;
  const maxW = () => Math.max(W, H / Math.max(asp, 0.05)) * 1.15;
  const clampVB = () => { vb.w = clamp(vb.w, minW, maxW()); vb.h = vb.w * asp; vb.x = clamp(vb.x, -vb.w * .5, W - vb.w * .5); vb.y = clamp(vb.y, -vb.h * .5, H - vb.h * .5); };
  const apply = () => { const r = svg.getBoundingClientRect(); if (r.width && r.height) asp = r.height / r.width; clampVB();
    svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`); onApply(vb, vb.w / Math.max(r.width, 1)); };
  const zoomAt = (cx, cy, k) => { const r = svg.getBoundingClientRect(), mx = vb.x + (cx - r.left) / r.width * vb.w, my = vb.y + (cy - r.top) / r.height * vb.h;
    const nw = clamp(vb.w * k, minW, maxW()), kk = nw / vb.w; vb.x = mx - (mx - vb.x) * kk; vb.y = my - (my - vb.y) * kk; vb.w = nw; apply(); };
  let anim = 0;
  const flyTo = (cx, cy, w, ms = 650) => { const a = { ...vb }, my = ++anim, t0 = performance.now(), ax = a.x + a.w / 2, ay = a.y + a.h / 2;
    (function st(now) { if (my !== anim) return; const t = Math.min(1, (now - t0) / ms), e = t * t * (3 - 2 * t), lw = Math.exp(lerp(Math.log(a.w), Math.log(w), e));
      vb.w = lw; vb.h = lw * asp; vb.x = lerp(ax, cx, e) - lw / 2; vb.y = lerp(ay, cy, e) - vb.h / 2; apply(); if (t < 1) requestAnimationFrame(st); })(t0); };
  const fitBox = (x0, y0, x1, y1, pad = 1.3, minWidth = 0) => { const r = svg.getBoundingClientRect(); if (r.width && r.height) asp = r.height / r.width;
    let w = Math.max((x1 - x0) * pad, (y1 - y0) * pad / asp, minWidth); w = Math.min(w, maxW());
    vb.w = w; vb.h = w * asp; vb.x = (x0 + x1) / 2 - w / 2; vb.y = (y0 + y1) / 2 - vb.h / 2; apply(); };
  svg.addEventListener('wheel', e => { e.preventDefault(); anim++; zoomAt(e.clientX, e.clientY, Math.exp(e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016))); }, { passive: false });
  const ptr = new Map(); let pinch = 0, moved = 0, downEl = null;
  svg.addEventListener('pointerdown', e => { anim++; ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (ptr.size === 1) { moved = 0; downEl = e.target; }
    if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); } });
  svg.addEventListener('pointermove', e => { const p = ptr.get(e.pointerId); if (!p) return; const r = svg.getBoundingClientRect();
    if (ptr.size === 1) { const dx = e.clientX - p.x, dy = e.clientY - p.y; moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 4) { try { svg.setPointerCapture(e.pointerId); } catch (er) {} vb.x -= dx / r.width * vb.w; vb.y -= dy / r.height * vb.h; apply(); }
      p.x = e.clientX; p.y = e.clientY; }
    else if (ptr.size === 2) { p.x = e.clientX; p.y = e.clientY; const [a, b] = [...ptr.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinch / d); pinch = d; moved += 10; } });
  const up = e => { ptr.delete(e.pointerId); pinch = 0; };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  // le « toucher » passe par l'événement click : pas de clic fantôme sur la fiche qui s'ouvre ensuite
  svg.addEventListener('click', e => { if (moved <= 6 && onTap) onTap(e.target, e); });
  const ro = new ResizeObserver(() => apply()); ro.observe(svg);
  return { vb, apply, zoomAt, flyTo, fitBox, zoomCenter: k => { const r = svg.getBoundingClientRect(); anim++; zoomAt(r.left + r.width / 2, r.top + r.height / 2, k); } };
}
// petite carte de la fiche enfant : sa photo à sa ville, les autres enfants en points, son trajet vers l'hôpital
function kidsMiniMap(focus) {
  const box = document.createElement('button'); box.type = 'button'; box.className = 'kmini'; box.setAttribute('aria-label', 'Agrandir la carte des enfants');
  const svg = sv('svg', { role: 'img' }); box.appendChild(svg);
  const pts = KIDS.flatMap(k => [kidXY(k), hopXY(k)]); if (focus) pts.push(kidXY(focus));
  let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
  const pad = (x1 - x0) * 0.16; x0 -= pad; x1 += pad; y0 -= pad * 0.9; y1 += pad * 0.7;
  const w = x1 - x0, h = Math.max(y1 - y0, w * 0.56); y0 -= (h - (y1 - y0)) / 2;
  svg.setAttribute('viewBox', `${x0} ${y0} ${w} ${h}`);
  const { bub } = drawBase(svg); const u = w / 420;          // ≈ unités SVG par pixel pour une carte de 420 px
  bub.forEach(b => b.g.setAttribute('transform', `translate(${b.x},${b.y}) scale(${u})`));
  const gA = sv('g', { class: 'arcs' }, svg), gK = sv('g', {}, svg);
  KIDS.forEach(k => sv('path', { d: arcPath(kidXY(k), hopXY(k)), class: 'arc' + (k === focus ? ' on' : '') }, gA));
  KIDS.filter(k => k !== focus).forEach(k => { const [x, y] = kidXY(k); const c = sv('circle', { cx: x, cy: y, r: 4.2 * u, class: 'kdot', style: `fill:${kidCol(k)}` }, gK); sv('title', {}, c).textContent = `${k.prenom}, ${k.ville}`; });
  if (focus) {
    const [hx, hy] = hopXY(focus), hg = sv('g', { class: 'hop', transform: `translate(${hx},${hy}) scale(${u})` }, gK);
    sv('circle', { r: 6 }, hg); const t = sv('text', { x: 10, y: 4 }, hg); t.textContent = focus.hopital;
    const [x, y] = kidXY(focus), g = sv('g', { class: 'km focus', transform: `translate(${x},${y}) scale(${u})` }, gK);
    markerBody(g, focus, 30, true);
  }
  const cap = document.createElement('span'); cap.className = 'kcap'; cap.innerHTML = '<svg viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>Agrandir la carte';
  box.appendChild(cap); box.onclick = () => openKidsMap(focus);
  return box;
}
let kmClip = 0;
function markerBody(g, k, R, focus) {
  const id = 'kc' + (++kmClip), cp = sv('clipPath', { id }, g); sv('circle', { r: R - 3 }, cp);
  if (focus) sv('circle', { r: R + 7, class: 'pulse' }, g);
  sv('circle', { r: R, class: 'ring', style: `stroke:${focus ? 'var(--coeur)' : kidCol(k)}` }, g);
  sv('circle', { r: R - 3, fill: '#b8323a' }, g);
  if (k.photo) { const b = kBox(k, .55), Q = 2 * (R - 3); const im = sv('image', { href: k.photo, x: -(R - 3) + b.x * Q, y: -(R - 3) + b.y * Q, width: b.w * Q, height: b.h * Q, preserveAspectRatio: 'none', 'clip-path': `url(#${id})` }, g); im.addEventListener('error', () => im.remove()); }
  const t = sv('text', { y: R + 15, class: 'nm' }, g); t.textContent = k.prenom;
  sv('title', {}, g).textContent = `${k.prenom}, ${ageTxt(k)} — ${k.ville} (${k.pays}) · ${kidStage(k)}`;
}
// grande carte : zoom, déplacement, photos de tous les enfants, clic → fiche
function openKidsMap(focus) {
  const wrap = document.createElement('div'); wrap.className = 'kmap';
  const svg = sv('svg', { role: 'img', 'aria-label': 'Carte du monde des enfants opérés' }); wrap.appendChild(svg);
  const { bub } = drawBase(svg);
  const gA = sv('g', { class: 'arcs' }, svg), gL = sv('g', { class: 'leads' }, svg), gHop = sv('g', {}, svg), gK = sv('g', {}, svg);
  KIDS.forEach(k => sv('path', { d: arcPath(kidXY(k), hopXY(k)), class: 'arc' + (k === focus ? ' on' : '') }, gA));
  const hops = [...new Set(KIDS.map(k => k.hopital))].map(h => { const k = KIDS.find(x => x.hopital === h), [x, y] = hopXY(k), g = sv('g', { class: 'hop' }, gHop);
    sv('circle', { r: 5 }, g); const t = sv('text', { x: 9, y: 4 }, g); t.textContent = h;
    sv('title', {}, g).textContent = `${h} : chirurgie cardiaque pédiatrique — ${KIDS.filter(x => x.hopital === h).map(x => x.prenom).join(', ')}`; return { g, x, y }; });
  const M = KIDS.map(k => { const [x, y] = kidXY(k), g = sv('g', { class: 'km' + (k === focus ? ' focus' : ''), tabindex: 0, role: 'button', 'aria-label': `Fiche de ${k.prenom}` }, k === focus ? svg : gK);
    markerBody(g, k, k === focus ? 34 : 24, k === focus); const anchor = sv('circle', { r: 3.5, class: 'anchor' }, gL), lead = sv('line', { class: 'lead' }, gL);
    return { k, g, x, y, anchor, lead, R: k === focus ? 34 : 24 }; });
  // vue de départ : l'enfant et son hôpital, ou tous les enfants
  const pts = focus ? [kidXY(focus), hopXY(focus)] : KIDS.flatMap(k => [kidXY(k), hopXY(k)]);
  const Z = panZoom(svg, WORLD.w, WORLD.h, 40, (vb, u) => {
    bub.forEach(b => b.g.setAttribute('transform', `translate(${b.x},${b.y}) scale(${u})`));
    hops.forEach(h => { h.g.setAttribute('transform', `translate(${h.x},${h.y}) scale(${u})`); h.g.classList.toggle('lbl', vb.w < 160); });
    // les photos s'écartent quand elles se chevauchent, un trait les relie à la ville
    const P = M.map(m => ({ m, x: m.x / u, y: m.y / u, ax: m.x / u, ay: m.y / u }));
    for (let it = 0; it < 60; it++) for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const a = P[i], b = P[j]; let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy); const need = a.m.R + b.m.R + 22;
      if (d < need) { if (d < .01) { dx = Math.cos(i + j); dy = Math.sin(i + j); d = 1; } const push = (need - d) / 2; a.x -= dx / d * push; a.y -= dy / d * push; b.x += dx / d * push; b.y += dy / d * push; }
    }
    P.forEach(p => { const m = p.m, x = p.x * u, y = p.y * u, moved = Math.hypot(p.x - p.ax, p.y - p.ay) > 3;
      m.g.setAttribute('transform', `translate(${x},${y}) scale(${u})`);
      m.anchor.setAttribute('cx', m.x); m.anchor.setAttribute('cy', m.y); m.anchor.setAttribute('r', 3.5 * u); m.anchor.style.display = moved ? '' : 'none';
      m.lead.setAttribute('x1', m.x); m.lead.setAttribute('y1', m.y); m.lead.setAttribute('x2', x); m.lead.setAttribute('y2', y); m.lead.style.display = moved ? '' : 'none'; });
  }, el => { const g = el.closest('.km'); const m = g && M.find(x => x.g === g); if (m) openKid(m.k); });
  const fit = () => { const x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
    Z.fitBox(x0, y0, x1, y1, 1.5, focus ? 150 : 220); };
  M.forEach(m => m.g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openKid(m.k); } }));
  const ctr = document.createElement('div'); ctr.className = 'kctrl';
  ctr.innerHTML = '<button type="button" data-z="in" aria-label="Zoomer">+</button><button type="button" data-z="out" aria-label="Dézoomer">−</button><button type="button" data-z="all">Tous les enfants</button><button type="button" data-z="world">Monde</button>';
  ctr.onclick = e => { const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.z === 'in') Z.zoomCenter(0.6); else if (b.dataset.z === 'out') Z.zoomCenter(1.6);
    else if (b.dataset.z === 'all') { pts.length = 0; KIDS.forEach(k => pts.push(kidXY(k), hopXY(k))); fit(); } else Z.fitBox(0, 0, WORLD.w, WORLD.h, 1, 0); };
  wrap.appendChild(ctr);
  const done = KIDS.filter(k => k.finance >= 1).length;
  const sub = document.createElement('p'); sub.className = 'sub';
  sub.textContent = `${nf(ENF.anterieurs + done)} enfants opérés grâce à Initiatives-Cœur et Mécénat Chirurgie Cardiaque. Touche une photo pour ouvrir la fiche de l'enfant ; pince ou utilise la molette pour zoomer.`;
  const leg = document.createElement('div'); leg.className = 'klegend';
  leg.innerHTML = `<span><i class="lg-photo"></i>Enfants du mât (à leur ville)</span><span><i class="lg-histo"></i>Enfants opérés avant la campagne, par pays</span><span><i class="lg-arc"></i>Trajet vers l'hôpital en France</span>
    <span><i class="lg-dot" style="background:var(--vert)"></i>Opéré</span><span><i class="lg-dot" style="background:var(--ciel)"></i>Financé, voyage à venir</span><span><i class="lg-dot" style="background:#f2a516"></i>En cours de financement</span>`;
  openDlg(focus ? `Sur la carte : ${focus.prenom}` : 'Les enfants sur la carte du monde', [sub, wrap, leg], null, true);
  requestAnimationFrame(fit);
}

/* =====================================================================  autocollants et voyages des noms (simulation) */
// Les noms sont posés par autocollants : un autocollant part à l'impression quand toutes ses places ont un nom,
// puis il est posé à la première escale. On sait donc quand chaque nom monte à bord et quels parcours il fait ensuite.
// Programme et traces : data/voyages.json (simulés pour la démo). ?jour=AAAA-MM-JJ simule une autre date.
const SROWS = CFG.autocollant_rangs || 40, BAND = CFG.autocollant_cockpit || 120, DAY = 864e5;
const PRINT = (VOYJ.delai_impression_jours ?? 10) * DAY;
const tOf = iso => Date.parse(iso + 'T12:00:00');
const jourQ = new URLSearchParams(location.search).get('jour');
const NOW = jourQ && /^\d{4}-\d{2}-\d{2}$/.test(jourQ) ? tOf(jourQ) : Date.now();
const SEG = (VOYJ.segments || []).map(s => ({ ...s, t0: tOf(s.du), t1: tOf(s.au) })).sort((a, b) => a.t0 - b.t0);
const isoOf = t => new Date(t).toISOString().slice(0, 10), fd = t => fdate(isoOf(t));
const MOISL = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const fmonth = t => { const d = new Date(t); return `${MOISL[d.getMonth()]} ${d.getFullYear()}`; };
function fRange(a, b) { const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number);
  if (a === b) return fdate(a); if (y1 === y2 && m1 === m2) return `${d1}–${d2} ${MOIS[m1 - 1]} ${y1}`; if (y1 === y2) return `${d1} ${MOIS[m1 - 1]} – ${d2} ${MOIS[m2 - 1]} ${y1}`; return `${fdate(a)} – ${fdate(b)}`; }
const aLieu = l => /^Les /.test(l) ? 'aux ' + l.slice(4) : /^Le /.test(l) ? 'au ' + l.slice(3) : 'à ' + l;
// découpage : mât = SROWS rangs × 3 places ; cockpit = bandes d'environ BAND places (lignes entières), du haut vers le bas de chaque portrait
const STK = [], stkSlot = new Int16Array(NS).fill(-1), stkCk = new Int16Array(CK.n).fill(-1);
for (const f of [0, 1]) Z.forEach((z, zi) => { for (let k = 0; k * SROWS < z.rows; k++) {
  const r0 = z.first + k * SROWS, r1 = Math.min(z.first + z.rows, r0 + SROWS), st = { i: STK.length, n: STK.length + 1, kind: 'mat', f, zi, k, r0, r1, places: [] };
  for (let r = r0; r < r1; r++) for (let c = 0; c < NC; c++) { const sl = enc(f, r, c); st.places.push(sl); stkSlot[sl] = st.i; }
  STK.push(st); } });
[0, 1].forEach(side => {
  const idx = [...CKC.keys()].filter(i => CKC[i][0] === side).sort((a, b) => CKC[a][2] - CKC[b][2] || CKC[a][1] - CKC[b][1] || a - b);
  const lines = []; idx.forEach(i => { const L = lines[lines.length - 1]; if (L && CKC[L[0]][2] === CKC[i][2]) L.push(i); else lines.push([i]); });
  const bands = [[]]; lines.forEach(L => { bands[bands.length - 1].push(...L); if (bands[bands.length - 1].length >= BAND) bands.push([]); });
  if (!bands[bands.length - 1].length) bands.pop(); if (bands.length > 1 && bands[bands.length - 1].length < BAND / 2) bands[bands.length - 2].push(...bands.pop());
  bands.forEach((b, k) => { const st = { i: STK.length, n: STK.length + 1, kind: 'ck', side, k, nb: bands.length, places: b }; b.forEach(c => stkCk[c] = st.i); STK.push(st); });
});
const stkIdx = o => !o ? -1 : isCk(o) ? stkCk[o.ck] : o.slot >= 0 ? stkSlot[o.slot] : -1;
const stkWhere = st => st.kind === 'ck' ? `cockpit, portrait de ${ckKid(st.places[0])}, bande ${st.k + 1} sur ${st.nb}`
  : `mât, côté ${FACEN[st.f].toLowerCase()}, de ${fmt1(hOf(rowS(st.r0)))} à ${fmtM(hOf(rowS(st.r1 - 1)))}`;
function poseAt(t) { for (const s of SEG) if (s.pose && s.t1 > t) return { t: Math.max(t, s.t0), seg: s }; return null; }
// rythme de remplissage : celui de l'autocollant sur 45 jours, au moins une part du rythme général
function globalRate() { const n = D.filter(o => o.d && tOf(o.d) > NOW - 45 * DAY && tOf(o.d) <= NOW).length, open = STK.filter(st => stkState(st, 1).taken < st.places.length).length || 1;
  return Math.max(n / 45, 6) / open; }
let GR = null;
function stkState(st, light) {
  const own = st.kind === 'ck' ? ckOwner : owner, who = new Set(); let taken = 0;
  for (const p of st.places) { const i = own[p]; if (i >= 0) { taken++; who.add(i); } }
  const cap = st.places.length, S = { cap, taken, left: cap - taken, who };
  if (light) return S;
  const ds = [...who].map(i => D[i].d).filter(Boolean).sort();
  if (!S.left) S.done = tOf(ds[ds.length - 1] || isoOf(NOW));
  else { const recent = ds.filter(x => tOf(x) > NOW - 45 * DAY && tOf(x) <= NOW).length; if (GR == null) GR = globalRate();
    S.eta = NOW + S.left / Math.max(recent / 45, GR) * DAY; }
  S.ready = (S.done ?? S.eta) + PRINT; S.pose = poseAt(S.ready); S.posed = !!S.pose && S.pose.t <= NOW;
  return S;
}
const navSegs = () => SEG.filter(s => s.km > 0);
function voyOf(o) {
  const si = stkIdx(o); if (si < 0) return null;
  const st = STK[si], S = stkState(st), tp = S.pose ? S.pose.t : Infinity, te = tp + VALID_DAYS * DAY, list = []; let done = 0, todo = 0, nDone = 0;
  for (const s of navSegs()) {           // le nom est à bord un an, de la pose de son autocollant à te
    const span = Math.max(1, s.t1 - s.t0), a = Math.max(s.t0, tp), e = Math.min(s.t1, te), kd = Math.min(e, NOW) > a ? s.km * (Math.min(e, NOW) - a) / span : 0;
    const b = Math.max(s.t0, tp, NOW), kf = e > b ? s.km * (e - b) / span : 0;
    const status = s.t1 <= tp ? (s.t0 >= NOW ? 'sans' : 'avant') : s.t0 >= te ? 'apres' : s.t0 >= NOW ? 'avenir' : s.t1 <= NOW ? 'fait' : 'encours';
    done += kd; todo += kf; if (status === 'fait') nDone++; list.push({ s, kd, kf, status });
  }
  return { st, S, tp, te, done, todo, nDone, list, over: S.posed && NOW >= te };
}
// position du bateau à une date : au port, ou le long de la trace au prorata du temps
function boatAt(t) {
  const s = SEG.find(x => t >= x.t0 && t < x.t1) || (t < (SEG[0] || {}).t0 ? SEG[0] : SEG[SEG.length - 1]); if (!s) return null;
  if (!s.trace || s.trace.length < 2) return { s, ll: s.xy || (s.trace && s.trace[0]) };
  const f = clamp((t - s.t0) / Math.max(1, s.t1 - s.t0), 0, 1), tr = s.trace, cum = [0];
  for (let i = 1; i < tr.length; i++) { let dl = tr[i][0] - tr[i - 1][0]; if (dl > 180) dl -= 360; if (dl < -180) dl += 360; cum.push(cum[i - 1] + Math.hypot(dl * Math.cos(tr[i][1] * Math.PI / 180), tr[i][1] - tr[i - 1][1])); }
  const L = cum[cum.length - 1] * f; let i = 1; while (i < cum.length - 1 && cum[i] < L) i++;
  const u = (L - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]); let lo1 = tr[i - 1][0], lo2 = tr[i][0]; if (lo2 - lo1 > 180) lo2 -= 360; if (lo2 - lo1 < -180) lo2 += 360;
  return { s, ll: [lo1 + (lo2 - lo1) * u, tr[i - 1][1] + (tr[i][1] - tr[i - 1][1]) * u], moving: !s.pose || s.km > 0 };
}
function tracePath(tr) {           // coupe au passage de l'antiméridien
  let d = '', prev = null;
  for (const [lo, la] of tr) { const [x, y] = wproj(lo, la); d += (prev == null || Math.abs(lo - prev) > 180 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1); prev = lo; }
  return d;
}
const kmTxt = k => (k >= 100 ? '≈ ' : '') + nf(k >= 1000 ? Math.round(k / 10) * 10 : k) + ' km';
// une phrase sur l'état de l'autocollant
function stkLine(st, S, me) {
  if (S.posed) return `Posé le ${fd(S.pose.t)} ${aLieu(S.pose.seg.lieu)}.`;
  if (!S.left) return `Complet depuis le ${fd(S.done)} : il est à l'impression. ${S.pose ? `Pose prévue le ${fd(S.pose.t)} ${aLieu(S.pose.seg.lieu)}.` : ''}`;
  return `${nf(S.taken)} places sur ${nf(S.cap)} ont un nom : encore ${plural(S.left, 'nom', 'noms')} et il part à l'impression.` + (S.pose ? ` Au rythme actuel, pose vers ${fmonth(S.pose.t)} ${aLieu(S.pose.seg.lieu)}.` : '');
}
const VALID_DAYS = CFG.duree_jours || 365;   // un don = un an à bord ; ensuite, participer à nouveau pour poursuivre l'aventure
const nextTrips = V => V.list.filter(x => x.status === 'avenir' || x.status === 'encours');
// bloc de l'écran « Merci » et de la fiche
function voyBlock(o, me) {
  const V = voyOf(o); if (!V) return '';
  const { st, S } = V, nx = nextTrips(V).slice(0, 3).map(x => esc(x.s.titre)), Ton = me ? 'Ton' : 'Son', ton = me ? 'ton' : 'son';
  const head = S.posed ? `<b>${nf(V.done)}<u>km</u></b><span>parcourus par ${ton} nom${V.nDone ? `, en ${plural(V.nDone, 'navigation', 'navigations')}` : ''}</span>`
    : `<b>0<u>km</u></b><span>pour l'instant : ${ton} nom embarque à la pose de ${me ? 'ton' : 'son'} autocollant</span>`;
  return `<div class="voy"><div class="voy-km">${head}</div>
    <div class="voy-stk"><small>Autocollant n°${st.n} · ${esc(stkWhere(st))}</small><div class="bar"><i style="width:${(S.taken / S.cap * 100).toFixed(1)}%"></i></div><span>${stkLine(st, S, me)}</span></div>
    ${nx.length ? `<p class="voy-next">${S.posed ? `Prochains voyages de ${ton} nom` : `${Ton} nom devrait ensuite faire`} : ${nx.join(', ')}${nextTrips(V).length > 3 ? '…' : ''}</p>` : ''}
    <p class="voy-year">${V.over ? `L'année à bord de ${ton} nom s'est terminée le ${fd(V.te)}.` : isFinite(V.te) ? (S.posed ? `${Ton} nom navigue un an, jusqu'au ${fd(V.te)}.` : `${Ton} nom naviguera un an après la pose, jusque vers ${fmonth(V.te)}.`) : `${Ton} nom naviguera un an à partir de la pose.`}
      Pour poursuivre l'aventure${V.list.some(x => x.status === 'apres' && x.s.type === 'course') ? ` (${esc(V.list.filter(x => x.status === 'apres' && x.s.type === 'course').slice(-1)[0].s.titre)}…)` : ''}, ${me ? 'il suffira de participer à nouveau' : 'il faudra participer à nouveau'}.${me ? ` <button class="lk" type="button" data-voy="again">Participer à nouveau</button>` : ''}</p>
    <div class="voy-act"><button class="btn small" type="button" data-voy="open">Le carnet de voyage de ${ton} nom</button>${S.left ? `<button class="btn small red" type="button" data-voy="share">${me ? 'Fais compléter ton autocollant' : 'Aider à compléter cet autocollant'}</button>` : ''}</div></div>`;
}
function bindVoy(box, o, me) {
  const a = box.querySelector('[data-voy=open]'); if (a) a.onclick = () => openVoyage(o, me);
  const b = box.querySelector('[data-voy=share]'); if (b) b.onclick = () => openShare(o.local ? 'mine' : 'donor', o);
  const c = box.querySelector('[data-voy=again]'); if (c) c.onclick = () => { closeDlg(); startDon(); };
}
function renderVoy(o, me) { const box = $('tVoy'); if (!box) return; box.innerHTML = voyBlock(o, me); box.hidden = !box.innerHTML; bindVoy(box, o, me); }
// carte des parcours
function voyMap(V, me) {
  const wrap = document.createElement('div'); wrap.className = 'kmap vmap';
  const svg = sv('svg', { role: 'img', 'aria-label': 'Carte des parcours du bateau' }); wrap.appendChild(svg);
  const gC = sv('g', { class: 'countries' }, svg); for (const d of Object.values(WORLD.pays)) sv('path', { d, class: 'c' }, gC);
  const gDet = sv('g', { class: 'det' }, svg); gDet.style.display = 'none'; let det = null;     // côtes détaillées (Natural Earth 10 m), chargées au premier zoom
  const gT = sv('g', {}, svg), segs = V ? V.list : navSegs().map(s => ({ s, status: s.t1 <= NOW ? 'avant' : s.t0 >= NOW ? 'avenir' : 'encours' }));
  const order = { avant: 0, sans: 1, apres: 2, avenir: 3, fait: 4, encours: 5 }, P = new Map(), gH = sv('g', { class: 'hits' }, svg), sorted = [...segs].sort((a, b) => order[a.status] - order[b.status]);
  sorted.forEach(x => { if (!x.s.trace) return; const d = tracePath(x.s.trace);
    P.set(x.s.id, sv('path', { d, class: 'tr ' + x.status }, gT));
    const h = sv('path', { d, class: 'hit', tabindex: 0, 'aria-label': `${x.s.titre}, ${fRange(x.s.du, x.s.au)}, ${kmTxt(x.s.km)}` }, gH); h.__x = x; });
  // bulle : nature du voyage, dates, départ et arrivée, distance, et ce que ça représente pour le nom
  const tip = document.createElement('div'); tip.className = 'vtip'; tip.hidden = true; wrap.appendChild(tip);
  const TYP = { course: 'Course', convoyage: 'Convoyage', entrainement: 'Entraînement', chantier: 'Chantier', escale: 'Escale' };
  const ton = me ? 'ton' : 'son', Ton = me ? 'Ton' : 'Son';
  const ST = V ? { avant: `Avant ${ton} nom`, sans: `Avant la pose de ${ton} nom`, fait: `${Ton} nom était à bord`, encours: `En cours · ${ton} nom est à bord`, avenir: `${Ton} nom sera à bord`, apres: `Après l'année de ${ton} nom · avec un nouveau don` }
    : { avant: 'Terminé', encours: 'En cours', avenir: 'À venir' };
  let cur = null;
  const tipHtml = x => { const s = x.s, j = Math.round((Date.parse(s.au) - Date.parse(s.du)) / DAY) + 1, boucle = s.de && s.a && s.de === s.a;
    return `<div class="vt-h"><b class="vt-ty ${esc(s.type || '')}">${esc(TYP[s.type] || 'Navigation')}</b><span>${esc(ST[x.status] || '')}${s.t0 > NOW ? ' · prévisionnel' : ''}</span></div>
      <strong>${esc(s.titre)}</strong>
      <dl><dt>Dates</dt><dd>${fRange(s.du, s.au)}${j > 1 ? ` (${j} jours)` : ''}</dd>
      ${boucle ? `<dt>Départ et arrivée</dt><dd>${esc(s.de)}</dd>` : `${s.de ? `<dt>Départ</dt><dd>${esc(s.de)}</dd>` : ''}${s.a ? `<dt>Arrivée</dt><dd>${esc(s.a)}</dd>` : ''}`}
      <dt>Distance</dt><dd>${x.status === 'encours' && x.kd != null ? `${kmTxt(x.kd)} parcourus sur ${kmTxt(s.km)}` : kmTxt(s.km)} · ${nf(Math.round(s.km / 1.852 / 10) * 10)} milles</dd></dl>
      ${s.note ? `<small>${esc(s.note)}</small>` : ''}${s.reel ? '' : '<small class="vt-sim">Trace simulée pour la démo</small>'}`; };
  const place = e => { const r = wrap.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = e.clientX - r.left + 14, y = e.clientY - r.top + 14; if (x + tw > r.width - 8) x = e.clientX - r.left - tw - 14; if (y + th > r.height - 8) y = e.clientY - r.top - th - 14;
    tip.style.left = clamp(x, 8, Math.max(8, r.width - tw - 8)) + 'px'; tip.style.top = clamp(y, 8, Math.max(8, r.height - th - 8)) + 'px'; };
  const show = (h, e) => { if (cur !== h) { if (cur) P.get(cur.__x.s.id)?.classList.remove('hov'); cur = h; P.get(h.__x.s.id)?.classList.add('hov'); tip.innerHTML = tipHtml(h.__x); tip.hidden = false; } place(e); };
  const hide = () => { if (cur) P.get(cur.__x.s.id)?.classList.remove('hov'); cur = null; tip.hidden = true; };
  gH.addEventListener('pointermove', e => { const h = e.target.closest('.hit'); if (h && e.pointerType === 'mouse') show(h, e); });
  gH.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  gH.addEventListener('click', e => { const h = e.target.closest('.hit'); if (h) { e.stopPropagation(); show(h, e); } });
  gH.addEventListener('focusin', e => { const h = e.target.closest('.hit'); if (!h) return; const b = h.getBoundingClientRect(); show(h, { clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }); });
  gH.addEventListener('focusout', hide); svg.addEventListener('click', e => { if (!e.target.closest('.hit')) hide(); });
  const marks = [], mark = (ll, cls, label) => { const [x, y] = wproj(ll[0], ll[1]), g = sv('g', { class: 'vm ' + cls }, svg); sv('circle', { r: 5 }, g);
    if (label) { const t = sv('text', { x: 9, y: cls === 'pose' ? -6 : 14 }, g); t.textContent = label; } marks.push({ g, x, y }); return g; };
  if (V && V.S.pose) { const s = V.S.pose.seg; mark(s.xy || s.trace[0], 'pose', V.S.posed ? (me ? 'Ton nom monte à bord' : 'Son nom monte à bord') : 'Pose prévue'); }
  const B = boatAt(NOW); if (B && B.ll) mark(B.ll, 'boat' + (B.moving ? ' moving' : ''), 'Le bateau aujourd\'hui');
  const ports = new Map(); SEG.forEach(s => { if (s.type === 'escale' && s.xy && s.lieu && !ports.has(s.lieu)) ports.set(s.lieu, s.xy); });
  ports.forEach((ll, lieu) => { const g = mark(ll, 'port', lieu); g.querySelector('text')?.setAttribute('y', -7); });
  const detail = vb => { if (!det) { det = 'charge'; getJSON('data/cotes.json').then(C => { det = C; sv('path', { d: C.path, class: 'c' }, gDet); detail(Zm.vb); }).catch(() => { det = 'non'; }); return; }
    if (typeof det !== 'object') return; const [x0, y0, x1, y1] = det.xy, on = vb.w < 140 && vb.x >= x0 && vb.y >= y0 && vb.x + vb.w <= x1 && vb.y + vb.h <= y1;
    gDet.style.display = on ? '' : 'none'; gC.style.display = on ? 'none' : ''; };
  const Zm = panZoom(svg, WORLD.w, WORLD.h, 0.35, (vb, u) => { marks.forEach(m => m.g.setAttribute('transform', `translate(${m.x},${m.y}) scale(${u})`));
    svg.classList.toggle('near', vb.w < 45); if (vb.w < 160) detail(vb); else if (typeof det === 'object') { gDet.style.display = 'none'; gC.style.display = ''; } });
  const bbox = list => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    list.forEach(s => (s.trace || [s.xy]).forEach(ll => { if (!ll) return; const [x, y] = wproj(ll[0], ll[1]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }));
    return x0 < 1e9 ? [x0, y0, x1, y1] : [0, 0, WORLD.w, WORLD.h]; };
  const fitList = (list, minW = 90) => { const [x0, y0, x1, y1] = bbox(list); Zm.fitBox(x0, y0, x1, y1, 1.25, minW); };
  const upToOcean = list => { const out = []; for (const s of list) { if (s.km > 20000) break; out.push(s); if (s.km >= 3000 && out.length >= 2) break; } return out; };
  const mine = () => { const l = V ? upToOcean(V.list.filter(x => x.status !== 'avant' && x.status !== 'sans').map(x => x.s)) : [];
    return l.length ? l : upToOcean(navSegs().filter(s => s.t1 > NOW - 120 * DAY)); };
  const ctr = document.createElement('div'); ctr.className = 'kctrl';
  ctr.innerHTML = `<button type="button" data-z="in" aria-label="Zoomer">+</button><button type="button" data-z="out" aria-label="Dézoomer">−</button><button type="button" data-z="mine">${V ? (me ? 'Tes parcours' : 'Ses parcours') : 'En ce moment'}</button><button type="button" data-z="all">Jusqu'au Vendée Globe</button>`;
  ctr.onclick = e => { const b = e.target.closest('button'); if (!b) return; const z = b.dataset.z;
    if (z === 'in') Zm.zoomCenter(0.6); else if (z === 'out') Zm.zoomCenter(1.6); else if (z === 'mine') fitList(mine()); else Zm.fitBox(0, 0, WORLD.w, WORLD.h, 1, 0); };
  wrap.appendChild(ctr); wrap.__zm = Zm;
  const focus = id => { P.forEach((p, k) => p.classList.toggle('hl', k === id)); const s = SEG.find(x => x.id === id); if (s) fitList([s], 60); };
  return { wrap, fit: () => fitList(mine()), focus };
}
function voyList(V, me) {
  const ul = document.createElement('ol'); ul.className = 'voylist'; const ton = me ? 'ton' : 'son', Ton = me ? 'Ton' : 'Son';
  const lab = { avant: `avant ${ton} nom`, sans: `avant la pose de ${ton} nom`, fait: `✓ ${ton} nom était à bord`, encours: `en cours · ${ton} nom est à bord`, avenir: `${ton} nom sera à bord`, apres: `après l'année de ${ton} nom : avec un nouveau don` };
  let poseDone = false; const items = [];
  const poseLi = () => { const p = V.S.pose; if (!p) return; poseDone = true;
    items.push(`<li class="pose"><span class="d">${V.S.posed ? fd(p.t) : 'vers ' + fmonth(p.t)}</span><b>${V.S.posed ? `${Ton} nom est posé sur le bateau` : `Pose prévue de ${ton} autocollant`}</b><span class="k">${esc(p.seg.lieu)}</span><em>autocollant n°${V.st.n}</em></li>`); };
  V.list.forEach(x => { if (!poseDone && x.s.t0 >= V.tp) poseLi();
    const k = x.status === 'encours' ? `${kmTxt(x.kd)} sur ${kmTxt(x.s.km)}` : kmTxt(x.s.km);
    items.push(`<li class="${x.status}" data-seg="${esc(x.s.id)}" tabindex="0"><span class="d">${fRange(x.s.du, x.s.au)}</span><b>${esc(x.s.titre)}</b><span class="k">${esc(x.s.de)}${x.s.a && x.s.a !== x.s.de ? ' → ' + esc(x.s.a) : ''}${x.s.lieu && !x.s.de ? esc(x.s.lieu) : ''} · ${k}</span>
      <em>${lab[x.status]}${x.s.t0 > NOW ? ' · prévisionnel' : ''}</em>${x.s.note ? `<small>${esc(x.s.note)}</small>` : ''}</li>`); });
  if (!poseDone) poseLi();
  const pre = V.list.filter(x => x.status === 'avant'), n = pre.length;
  ul.innerHTML = items.join('');
  if (n > 1) { const lis = [...ul.querySelectorAll('li.avant')], det = document.createElement('li'); det.className = 'pre';
    det.innerHTML = `<details><summary>Avant ${ton} nom : ${plural(n, 'navigation', 'navigations')} du bateau cette saison (${kmTxt(pre.reduce((a, x) => a + x.s.km, 0))})</summary><ol class="voylist"></ol></details>`;
    lis[0].before(det); lis.forEach(li => det.querySelector('ol').appendChild(li)); }
  return ul;
}
const openVoyage = dlgNav(function (o, me) {
  const V = voyOf(o); if (!V) return; const { st, S } = V, ton = me ? 'ton' : 'son', Ton = me ? 'Ton' : 'Son';
  const head = document.createElement('div'); head.className = 'voyhead';
  head.innerHTML = `<div class="voy-km big"><b>${nf(V.done)}<u>km</u></b><span>${S.posed ? `parcourus par ${me ? 'ton nom' : 'le nom de ' + esc(o.p + ' ' + o.n)} depuis le ${fd(S.pose.t)}` : `pour l'instant : ${me ? 'ton nom' : 'son nom'} n'est pas encore posé sur le bateau`}</span></div>
    <div class="voy-km"><b>${nf(V.todo)}<u>km</u></b><span>encore prévus d'ici la fin du Vendée Globe ${S.pose && !S.posed ? `(si l'autocollant est posé vers ${fmonth(S.pose.t)})` : ''}</span></div>
    <div class="voy-stk wide"><small>Autocollant n°${st.n} · ${esc(stkWhere(st))}</small><div class="bar"><i style="width:${(S.taken / S.cap * 100).toFixed(1)}%"></i></div><span>${stkLine(st, S, me)}</span>
      <span class="how">Les noms partent à l'impression par autocollants de ${nf(S.cap)} places : un autocollant est imprimé dès que toutes ses places ont un nom, puis posé à la première escale du bateau. Les noms des autocollants pas encore posés sont déjà sur le bateau virtuel.</span>
      <div class="voy-act">${S.left ? `<button class="btn small red" type="button" data-a="share">${me ? 'Fais compléter ton autocollant' : 'Aider à le compléter'}</button>` : ''}<button class="btn small" type="button" data-a="all">Tous les autocollants</button></div></div>`;
  const M = voyMap(V, me), L = voyList(V, me);
  const leg = document.createElement('div'); leg.className = 'klegend';
  leg.innerHTML = `<span><i class="lg-tr fait"></i>${Ton} nom était à bord</span><span><i class="lg-tr avenir"></i>À venir, avec ${ton} nom</span><span><i class="lg-tr avant"></i>Sans ${ton} nom (avant sa pose)</span><span><i class="lg-dot" style="background:#fff"></i>Le bateau aujourd'hui</span>`;
  const fine = document.createElement('p'); fine.className = 'fine'; fine.textContent = (VOYJ.note || '') + ' Touche un parcours de la liste pour le voir sur la carte.';
  openDlg(me ? 'Le carnet de voyage de ton nom' : `Le carnet de voyage de ${o.p} ${o.n}`, [head, M.wrap, leg, L, fine], b => {
    const sh = b.querySelector('[data-a=share]'); if (sh) sh.onclick = () => openShare(o.local ? 'mine' : 'donor', o);
    b.querySelector('[data-a=all]').onclick = () => openStickers(st.i);
    L.addEventListener('click', e => { const li = e.target.closest('li[data-seg]'); if (li) { L.querySelectorAll('li').forEach(x => x.classList.toggle('on', x === li)); M.focus(li.dataset.seg); M.wrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } });
    L.addEventListener('keydown', e => { if (e.key === 'Enter') e.target.click(); });
  }, true);
  requestAnimationFrame(M.fit);
});
const openStickers = dlgNav(function (focusI = -1) {
  const groups = [['Mât · côté bâbord', st => st.kind === 'mat' && st.f === 0], ['Mât · côté tribord', st => st.kind === 'mat' && st.f === 1]];
  TYPO_KIDS.forEach((K, s) => { const e = ENF.enfants.find(x => x.num === K.num); groups.push([`Cockpit · portrait de ${e ? e.prenom : 'l\'enfant'}`, st => st.kind === 'ck' && st.side === s]); });
  const all = STK.map(st => ({ st, S: stkState(st) })), nP = all.filter(x => x.S.posed).length, nC = all.filter(x => !x.S.left && !x.S.posed).length;
  const card = ({ st, S }) => `<li class="${S.posed ? 'posed' : !S.left ? 'full' : ''}${st.i === focusI ? ' me' : ''}"><b>n°${st.n}</b><div class="bar"><i style="width:${(S.taken / S.cap * 100).toFixed(1)}%"></i></div>
    <span>${S.posed ? `posé le ${fd(S.pose.t)}` : !S.left ? `à l'impression` : `${nf(S.taken)}/${nf(S.cap)}`}</span><small>${S.posed ? esc(S.pose.seg.lieu) : S.pose ? (S.left ? 'vers ' : 'pose le ') + (S.left ? fmonth(S.pose.t) : fd(S.pose.t)) : ''}</small></li>`;
  const html = `<p class="sub">${plural(STK.length, 'autocollant', 'autocollants')} : ${plural(nP, 'déjà posé', 'déjà posés')}, ${plural(nC, 'à l\'impression', 'à l\'impression')}, les autres se remplissent. Un autocollant est imprimé dès que toutes ses places ont un nom, puis posé à la première escale du bateau.</p>`
    + groups.map(([t, fn]) => `<h4 class="stkh">${esc(t)}</h4><ol class="stkgrid">${all.filter(x => fn(x.st)).map(card).join('')}</ol>`).join('')
    + `<p class="fine">${esc(VOYJ.note || '')}</p>`;
  openDlg('Les autocollants du bateau', html, b => { const me = b.querySelector('li.me'); if (me) requestAnimationFrame(() => me.scrollIntoView({ block: 'center' })); }, true);
});
// pour le choix de la place : l'autocollant de la place choisie, et la place libre qui embarque le plus tôt
function stkPickLine(si) { if (si < 0) return ''; const st = STK[si], S = stkState(st, 1), left = S.left - 1;
  return `<span class="stkpick">Autocollant n°${st.n} : ${nf(S.taken)}/${nf(S.cap)} places prises. ${left <= 0 ? 'Ton nom le complète : il part à l\'impression !' : `Il sera imprimé et posé sur le bateau dès qu'il aura ses ${nf(S.cap)} noms (encore ${plural(left, 'nom', 'noms')} après toi).`}</span>`; }
function fastest(kind) { let best = -1, bl = 1e9;
  STK.forEach(st => { if ((kind === 'ck') !== (st.kind === 'ck')) return; const S = stkState(st, 1); if (S.left > 0 && S.left < bl) { bl = S.left; best = st.i; } });
  if (best < 0) return -1; const st = STK[best], own = st.kind === 'ck' ? ckOwner : owner; return st.places.find(p => own[p] < 0) ?? -1; }
window.__voy = { STK, stkState, voyOf, openVoyage, openStickers, NOW };

/* =====================================================================  partage (e-mail à plusieurs personnes, SMS, réseaux) */
const siteURL = () => location.href.split('#')[0];
const DE_PAYS = { 'Haïti': "d'Haïti", 'Madagascar': 'de Madagascar', "Côte d'Ivoire": "de Côte d'Ivoire", 'Guinée': 'de Guinée', 'Mauritanie': 'de Mauritanie' };
const dePays = p => DE_PAYS[p] || 'du ' + p;
const ficheURL = o => siteURL() + '#fiche-' + o.slug;
function shareTexts(kind, x) {
  const site = siteURL();
  if (kind === 'mine') { const o = x, k = o.e >= 0 ? ENF.enfants[o.e] : null, amt = o.amt ? ` de ${o.amt} €` : '';
    return { subject: 'Mon nom navigue un an avec Violette Dorange', short: `Mon nom est sur le bateau de Violette Dorange et j'aide à sauver un enfant ❤️ Toi aussi, dès 10 € :`,
      body: `Bonjour,\n\nJe viens d'aider à sauver un enfant ! J'ai fait un don${amt} à Initiatives-Cœur pour Mécénat Chirurgie Cardiaque, et mon nom embarque sur le bateau de Violette Dorange : il va naviguer avec elle pendant un an, sur ses courses et ses traversées.\n\n${k ? `Mon don aide ${k.prenom}, ${ageTxt(k)}, venu${acc(k, '', 'e')} ${dePays(k.pays)} pour être opéré${acc(k, '', 'e')} du cœur en France.\n\n` : ''}Toi aussi, tu peux mettre ton nom sur le bateau, dès 10 €, et aider un enfant : ${refURL(o)}\n\nMon nom est ici : ${ficheURL(o)}\n\nÀ bientôt,\n${o.p}`, url: ficheURL(o) }; }
  if (kind === 'donor') { const o = x;
    return { subject: `${o.p} ${o.n} a son nom sur le bateau de Violette Dorange`, short: `${o.p} ${o.n} a son nom sur le bateau de Violette Dorange et aide à sauver un enfant ❤️`,
      body: `Bonjour,\n\nRegarde : ${o.p} ${o.n} a mis son nom sur le bateau de Violette Dorange pour aider Mécénat Chirurgie Cardiaque à faire opérer du cœur des enfants venus de loin.\n\nSa fiche : ${ficheURL(o)}\n\nToi aussi, dès 10 €, ton nom peut faire le tour du monde avec Violette : ${site}`, url: ficheURL(o) }; }
  if (kind === 'kid') { const k = x;
    return { subject: `L'histoire de ${k.prenom}, ${ageTxt(k)}`, short: `${k.prenom}, ${ageTxt(k)}, est soigné${acc(k, '', 'e')} grâce aux donateurs du bateau de Violette Dorange ❤️`,
      body: `Bonjour,\n\nJe te partage l'histoire de ${k.prenom}, ${ageTxt(k)}, venu${acc(k, '', 'e')} de ${k.ville} (${k.pays}) pour être opéré${acc(k, '', 'e')} du cœur en France grâce à Mécénat Chirurgie Cardiaque et aux donateurs d'Initiatives-Cœur.\n\nEn mettant ton nom sur le bateau de Violette Dorange (dès 10 €), tu peux aider d'autres enfants comme ${acc(k, 'lui', 'elle')} : ${site}`, url: site }; }
  return { subject: 'Ton nom autour du monde sur le bateau de Violette Dorange', short: 'Dès 10 €, ton nom embarque sur le bateau de Violette Dorange et tu aides à sauver un enfant ❤️',
    body: `Bonjour,\n\nTu connais Violette Dorange ? Dès 10 €, ton prénom et ton nom peuvent embarquer sur son bateau, Initiatives-Cœur, et naviguer avec elle pendant un an, sur ses courses, en route vers le Vendée Globe 2028.\n\nChaque don aide Mécénat Chirurgie Cardiaque à faire opérer du cœur des enfants venus de loin. Et 5 donateurs tirés au sort navigueront avec Violette !\n\nC'est par ici : ${site}`, url: site };
}
function openShare(kind, x) {
  const T = shareTexts(kind, x), enc2 = encodeURIComponent;
  const html = `<div class="share">
    ${kind === 'mine' || kind === 'donor' ? `<div class="shsoc"><span><b>Instagram, Facebook :</b> une image ou une vidéo de ${kind === 'mine' || x === current ? 'ton' : 'ce'} nom sur le bateau, prête à publier.</span><button class="btn red small" type="button" id="shSoc">Créer les visuels</button></div>` : ''}
    <p class="sub">Le texte est modifiable avant l'envoi.</p>
    <label>Destinataires <small>(une ou plusieurs adresses e-mail, séparées par des virgules — facultatif)</small><input id="shTo" type="email" multiple placeholder="claire@exemple.fr, marc@exemple.fr" autocomplete="off"></label>
    <label>Objet<input id="shSub" value="${esc(T.subject)}"></label>
    <label>Message<textarea id="shBody" rows="11">${esc(T.body)}</textarea></label>
    <div class="shbtns">
      <a class="btn primary" id="shMail" href="#"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>Envoyer par e-mail</a>
      <a class="btn" id="shSms" href="#"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H8l-4 4z"/></svg>SMS</a>
      <a class="btn" id="shWa" href="#" target="_blank" rel="noopener">WhatsApp</a>
      <a class="btn" id="shFb" href="https://www.facebook.com/sharer/sharer.php?u=${enc2(T.url)}" target="_blank" rel="noopener">Facebook</a>
      <a class="btn" id="shLi" href="https://www.linkedin.com/sharing/share-offsite/?url=${enc2(T.url)}" target="_blank" rel="noopener">LinkedIn</a>
      <button class="btn" id="shCopy" type="button">Copier le texte</button>
      ${navigator.share ? '<button class="btn" id="shNative" type="button">Autres applis…</button>' : ''}
    </div>
    <p class="fine">L'e-mail part de ta propre messagerie : aucune adresse n'est enregistrée par le site.</p></div>`;
  openDlg(kind === 'mine' ? 'Partager mon don' : kind === 'kid' ? `Partager l'histoire de ${x.prenom}` : kind === 'donor' ? `Partager la fiche de ${x.p}` : 'Partager la campagne', html, b => {
    const to = b.querySelector('#shTo'), sub = b.querySelector('#shSub'), body = b.querySelector('#shBody');
    const upd = () => { const dest = to.value.split(/[,;\s]+/).filter(Boolean).join(',');
      b.querySelector('#shMail').href = `mailto:${dest}?subject=${enc2(sub.value)}&body=${enc2(body.value)}`;
      b.querySelector('#shSms').href = `sms:?&body=${enc2(T.short + ' ' + T.url)}`;
      b.querySelector('#shWa').href = `https://wa.me/?text=${enc2(body.value)}`; };
    [to, sub, body].forEach(e => e.addEventListener('input', upd)); upd();
    const cp = b.querySelector('#shCopy'); cp.onclick = async () => { try { await navigator.clipboard.writeText(body.value); cp.textContent = 'Texte copié'; } catch (e) { body.select(); cp.textContent = 'Sélectionné : Ctrl/Cmd + C'; } };
    const ss = b.querySelector('#shSoc'); if (ss) ss.onclick = () => openSocial(x, kind === 'mine' || x === current);
    const nt = b.querySelector('#shNative'); if (nt) nt.onclick = async () => { try { await navigator.share({ title: sub.value, text: body.value }); } catch (e) {} };
  });
}

/* =====================================================================  réseaux sociaux : image et vidéo prêtes à publier (Instagram, Facebook) */
const PUB = () => (CFG.url_publique || siteURL()).split('#')[0].split('?')[0];
const PUB_SHORT = () => PUB().replace(/^https?:\/\//, '').replace(/\/(index\.html)?$/, '');
const refURL = o => PUB() + '?par=' + encodeURIComponent(o.slug);
const IN_FRAME = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
const TAGS = () => CFG.hashtags || '#TonNomAutourDuMonde #InitiativesCoeur';
const F_DISP = '"Big Shoulders Display", "Barlow Condensed", "Arial Narrow", sans-serif', F_BODY = '"Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif';
const C_ABYSSE = '#071629', C_HOULE = '#0f2742', C_COEUR = '#e5202e', C_ECUME = '#f4f1ea', C_BRUME = '#9fb3c9';
const SOC_FMT = {
  post: { w: 1080, h: 1350, nom: 'Publication', sub: 'Instagram · Facebook', file: 'publication' },
  story: { w: 1080, h: 1920, nom: 'Story', sub: 'Instagram · Facebook', file: 'story' },
  fb: { w: 1200, h: 630, nom: 'Bannière', sub: 'Facebook · LinkedIn', file: 'facebook' },
};
let fontsOK = null;
const socFonts = () => fontsOK || (fontsOK = Promise.all(['900 80px "Big Shoulders Display"', '800 40px "Big Shoulders Display"', '700 30px "Atkinson Hyperlegible"', '400 30px "Atkinson Hyperlegible"', '600 30px "Barlow Condensed"']
  .map(f => document.fonts ? document.fonts.load(f).catch(() => null) : null)));
const imgCache = new Map();
const loadImg = src => { if (!src) return Promise.resolve(null); if (!imgCache.has(src)) imgCache.set(src, new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; })); return imgCache.get(src); };
const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

// rendu hors écran : la scène 3D est calculée à la taille voulue, puis l'écran reprend sa taille
function recSize(w, h) { camera.clearViewOffset();
  const pr = renderer.getPixelRatio(), sz = renderer.getSize(new THREE.Vector2()), asp = camera.aspect;
  REC.on = true; renderer.setPixelRatio(1); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  return () => { renderer.setPixelRatio(pr); renderer.setSize(sz.x, sz.y, false); camera.aspect = asp; camera.updateProjectionMatrix(); REC.on = false; resize(); dirty = true; };
}
function nameRect(o, w, h) {               // rectangle du nom dans une image w × h, vu par la caméra actuelle
  rig.updateMatrixWorld(); camera.updateMatrixWorld(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const pts = isCk(o) ? ckCellCorners(o.ck) : cellPoly(o.slot, o.perso >= 0).map(x => x.P);
  for (const P of pts) { _v.copy(P).applyMatrix4(rig.matrixWorld).project(camera); if (_v.z > 1) return null;
    const x = (_v.x + 1) / 2 * w, y = (1 - _v.y) / 2 * h; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}
const tanFov = () => 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
const nameD = (o, rowFrac) => clamp(PITCH / (rowFrac * tanFov()), D_MIN, 3);
const ckNameView = (o, rowFrac) => ckViewCell(o.ck, ckCellH(o.ck) / rowFrac);
function saveCam() { return { s: nav.s, th: nav.th, d: nav.d, ts: nav.ts, tth: nav.tth, td: nav.td, cy: nav.cy, el: nav.el, ck: ck.on, cv: { ...ck, eye: ck.eye.clone() }, pe: ckEye.clone(), ov: camOverride, sp: spotSlot, spw: spotWhole, spc: spotCk }; }
function loadCam(v) { nav.s = v.s; nav.th = v.th; nav.d = v.d; nav.ts = v.ts; nav.tth = v.tth; nav.td = v.td; nav.cy = v.cy; nav.el = v.el; Object.assign(ck, v.cv); ckEye.copy(v.pe); ck.on = v.ck;
  camOverride = v.ov; spotSlot = v.sp; spotWhole = v.spw; spotCk = v.spc; dirty = true; }
function aimAt(o, rowFrac) {               // caméra posée face au nom
  camOverride = null; nav.cy = nav.el = undefined;
  if (isCk(o)) { ck.on = true; ckSet(ckNameView(o, rowFrac)); }
  else { const { f, row } = dec(o.slot); ck.on = false; nav.s = nav.ts = rowS(row); nav.th = nav.tth = f === 0 ? 0 : Math.PI; nav.d = nav.td = nameD(o, rowFrac); }
}
function snap3D(o, w, h, rowFrac) {        // une vue fixe du nom, à la taille w × h
  const sv = saveCam(), restore = recSize(w, h), out = document.createElement('canvas'); out.width = w; out.height = h; let rect = null;
  try {
    aimAt(o, rowFrac); const pa = pano.a; if (PANO && pano.ready) setPano(isCk(o) ? 1 : 0); setRig((performance.now() - clock0) / 1000); placeCamera(); rig.updateMatrixWorld(true); camera.updateMatrixWorld();
    seaStep((performance.now() - clock0) / 1000); sunView(); updateLOD(); renderer.render(scene, camera);
    out.getContext('2d').drawImage(canvas, 0, 0, w, h); rect = nameRect(o, w, h); if (PANO && pano.ready) setPano(pa);
  } finally { loadCam(sv); restore(); updateLOD(); }
  return { cv: out, rect };
}

function snapWide(o, w, h) {                // tout le bateau, de trois quarts, recadré serré, et le point où se trouve le nom
  const RW = Math.round(w * 1.7), RH = Math.round(h * 1.7), sv = saveCam(), restore = recSize(RW, RH), out = document.createElement('canvas'); out.width = w; out.height = h; let pt = null;
  try {
    const thW = isCk(o) ? 2.35 : dec(o.slot).f === 0 ? 0.62 : Math.PI - 0.62;
    camOverride = null; ck.on = false; nav.s = nav.ts = 13; nav.th = nav.tth = thW; nav.cy = 14; nav.el = 0.1; nav.d = nav.td = 46 / (tanFov() * Math.min(1, RW / RH / .75));
    setRig((performance.now() - clock0) / 1000); placeCamera(); rig.updateMatrixWorld(true); camera.updateMatrixWorld();
    seaStep((performance.now() - clock0) / 1000); sunView(); updateLOD(); renderer.render(scene, camera);
    const bb = new THREE.Box3().setFromObject(boat); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < 8; i++) { _v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).project(camera);
      const X = (_v.x + 1) / 2 * RW, Y = (1 - _v.y) / 2 * RH; x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); }
    let cw = (x1 - x0) * 1.04, chh = (y1 - y0) * 1.04; if (cw / chh > w / h) chh = cw * h / w; else cw = chh * w / h;
    cw = Math.min(cw, RW); chh = Math.min(chh, RH); const cx = clamp((x0 + x1) / 2 - cw / 2, 0, RW - cw), cy = clamp((y0 + y1) / 2 - chh / 2 + chh * .03, 0, RH - chh);
    out.getContext('2d').drawImage(canvas, cx, cy, cw, chh, 0, 0, w, h);
    const P = isCk(o) ? ckCellCenter3(o.ck) : cellPoly(o.slot, o.perso >= 0).reduce((a, x) => a.add(x.P), new THREE.Vector3()).multiplyScalar(1 / 4);
    _v.copy(P).applyMatrix4(rig.matrixWorld).project(camera); if (_v.z < 1) pt = { x: ((_v.x + 1) / 2 * RW - cx) * w / cw, y: ((1 - _v.y) / 2 * RH - cy) * h / chh };
  } finally { loadCam(sv); restore(); updateLOD(); }
  return { cv: out, pt };
}
function boatInset(g, o, x, y, w, h, s) {          // vignette « où est mon nom sur le bateau »
  const { cv, pt } = snapWide(o, Math.round(w), Math.round(h));
  g.save(); g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 24 * s; g.fillStyle = C_ABYSSE; rrect(g, x, y, w, h, 18 * s); g.fill(); g.shadowBlur = 0;
  g.save(); rrect(g, x, y, w, h, 18 * s); g.clip(); g.drawImage(cv, x, y, w, h);
  const gr = g.createLinearGradient(0, y + h - 70 * s, 0, y + h); gr.addColorStop(0, 'rgba(7,22,41,0)'); gr.addColorStop(1, 'rgba(7,22,41,.85)'); g.fillStyle = gr; g.fillRect(x, y + h - 70 * s, w, 70 * s);
  if (pt) { const px = x + pt.x, py = y + pt.y; g.fillStyle = 'rgba(229,32,46,.28)'; g.beginPath(); g.arc(px, py, 22 * s, 0, Math.PI * 2); g.fill();
    g.fillStyle = C_COEUR; g.strokeStyle = '#fff'; g.lineWidth = 3.5 * s; g.beginPath(); g.arc(px, py, 10 * s, 0, Math.PI * 2); g.fill(); g.stroke(); }
  g.fillStyle = '#fff'; setFont(g, 800, 24 * s, F_DISP); if (g.letterSpacing !== undefined) g.letterSpacing = 1.5 * s + 'px'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillText(isCk(o) ? 'DANS LE COCKPIT' : 'ICI, SUR LE MÂT', x + w / 2, y + h - 18 * s); if (g.letterSpacing !== undefined) g.letterSpacing = '0px'; g.restore();
  g.lineWidth = 3 * s; g.strokeStyle = 'rgba(244,241,234,.9)'; rrect(g, x, y, w, h, 18 * s); g.stroke(); g.restore();
}

// textes communs aux images, à la vidéo et à la légende
const SOC_PH = { on: true };          // option : la photo du donateur dans ses visuels (s'il en a mis une)
function phBadge(g, img, cx, cy, R, s, a = 1) {   // la photo du donateur, ronde, cerclée de blanc
  if (!img) return; g.save(); g.globalAlpha = a; g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 20 * s; g.fillStyle = '#fff'; g.beginPath(); g.arc(cx, cy, R + 6 * s, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip(); const k = Math.max(2 * R / img.width, 2 * R / img.height); g.drawImage(img, cx - img.width * k / 2, cy - img.height * k * .45, img.width * k, img.height * k); g.restore();
}
function socInfo(o, me) {
  const k = o.e >= 0 ? ENF.enfants[o.e] : null, P = o.perso >= 0, inCk = isCk(o), full = `${o.p} ${o.n}`;
  const h = inCk ? 0 : hOf(rowS(dec(o.slot).row));
  const lieu = inCk ? 'dans le cockpit, sous les yeux de Violette' : `sur le mât, à ${fmtM(h)} au-dessus du pont`;
  const tag = inCk ? 'COCKPIT' : fmtM(h).toUpperCase();
  const kidLine = k ? `${me ? "Et j'aide à sauver" : 'Son don aide à sauver'} ${k.prenom}, ${ageTxt(k)}, venu${acc(k, '', 'e')} ${dePays(k.pays)} pour être opéré${acc(k, '', 'e')} du cœur en France.`
    : P ? `${o.p} soutient Mécénat Chirurgie Cardiaque, qui fait opérer du cœur des enfants venus de loin.` : 'Chaque don aide Mécénat Chirurgie Cardiaque à faire opérer du cœur des enfants venus de loin.';
  const head = me ? ['MON NOM', 'NAVIGUE UN AN', 'AVEC VIOLETTE DORANGE'] : [full.toUpperCase(), P ? 'EST À BORD' : 'NAVIGUE UN AN', 'AVEC VIOLETTE DORANGE'];
  const url = me && !P ? refURL(o) : PUB();
  const caption = (me ? `Mon nom navigue un an sur le bateau de Violette Dorange ⛵ ${lieu}.` : `${full} a son nom sur le bateau de Violette Dorange ⛵ ${lieu}.`)
    + `\n${kidLine.replace(/\.$/, '')} ❤️\n\nToi aussi, dès 10 €, mets ton nom sur le bateau : ${url}\n\n${TAGS()}`;
  return { k, P, inCk, full, h, tag, kidLine, head, url, caption, ph: SOC_PH.on && o.ph ? o.ph : '' };
}

// petits outils de dessin
function setFont(g, w, px, fam) { g.font = `${w} ${Math.round(px)}px ${fam}`; }
function fitPx(g, txt, w, fam, maxW, maxPx, minPx = 14) { let px = maxPx; setFont(g, w, px, fam); while (px > minPx && g.measureText(txt).width > maxW) { px -= 2; setFont(g, w, px, fam); } return px; }
function wrap(g, txt, maxW) { const out = []; let cur = ''; for (const w of txt.split(' ')) { const t = cur ? cur + ' ' + w : w; if (cur && g.measureText(t).width > maxW) { out.push(cur); cur = w; } else cur = t; } if (cur) out.push(cur); return out; }
function rrect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function brand(g, x, y, px, col = '#fff', chip = false) {          // ♥ INITIATIVES-CŒUR × MÉCÉNAT CHIRURGIE CARDIAQUE
  g.save();
  if (chip) { const ls = g.letterSpacing !== undefined; if (ls) g.letterSpacing = px * .08 + 'px'; setFont(g, 800, px, F_DISP); const a = g.measureText('INITIATIVES-CŒUR').width;
    setFont(g, 700, px * .62, F_DISP); const b = g.measureText('× MÉCÉNAT CHIRURGIE CARDIAQUE').width; if (ls) g.letterSpacing = '0px';
    g.fillStyle = 'rgba(7,22,41,.82)'; rrect(g, x - px * .45, y - px * 1.2, px * 1.25 + Math.max(a, b) + px * .9, px * 2.35, px * .5); g.fill(); }
  g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = px * .4; g.fillStyle = C_COEUR; heartPath(g, x + px * .5, y - px * .34, px * .95); g.fill();
  g.fillStyle = col; setFont(g, 800, px, F_DISP); g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  const t1 = 'INITIATIVES-CŒUR'; if (g.letterSpacing !== undefined) g.letterSpacing = px * .08 + 'px'; g.fillText(t1, x + px * 1.25, y);
  const w1 = g.measureText(t1).width; setFont(g, 700, px * .62, F_DISP); g.globalAlpha = .9; g.fillText('× MÉCÉNAT CHIRURGIE CARDIAQUE', x + px * 1.25, y + px * .82);
  if (g.letterSpacing !== undefined) g.letterSpacing = '0px'; g.restore(); return w1;
}
function namePin(g, r, txt, s, a = 1, maxX = g.canvas.width) {   // cadre rouge autour du nom + étiquette
  if (!r) return; const pad = 7 * s, x = r.x0 - pad, y = r.y0 - pad, w = r.x1 - r.x0 + 2 * pad, h = r.y1 - r.y0 + 2 * pad;
  g.save(); g.globalAlpha = a; g.beginPath(); g.rect(0, 0, maxX, g.canvas.height); g.clip(); g.shadowColor = 'rgba(229,32,46,.65)'; g.shadowBlur = 22 * s; g.lineWidth = 5 * s; g.strokeStyle = C_COEUR; rrect(g, x, y, w, h, 8 * s); g.stroke(); g.shadowBlur = 0;
  setFont(g, 800, 30 * s, F_DISP); if (g.letterSpacing !== undefined) g.letterSpacing = 2 * s + 'px';
  const tw = g.measureText(txt).width + 70 * s, th = 52 * s; let px = clamp((Math.max(r.x0, 0) + Math.min(r.x1, maxX)) / 2 - tw / 2, 16 * s, maxX - tw - 16 * s), py = y - th - 12 * s; if (py < 150 * s) py = y + h + 12 * s;
  g.fillStyle = C_COEUR; rrect(g, px, py, tw, th, th / 2); g.fill(); g.fillStyle = '#fff'; heartPath(g, px + 28 * s, py + th * .47, 24 * s); g.fill();
  g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText(txt, px + 50 * s, py + th / 2 + 2 * s); if (g.letterSpacing !== undefined) g.letterSpacing = '0px'; g.restore();
}
function headline(g, x, y, lines, s, maxW, a = 1) {   // trois lignes : blanc, rouge, blanc
  g.save(); g.globalAlpha = a; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; let yy = y;
  const sizes = [104, 104, 50].map(v => v * s);
  lines.forEach((t, i) => { const px = fitPx(g, t, i < 2 ? 900 : 800, F_DISP, maxW, sizes[i], 20); g.fillStyle = i === 1 ? C_COEUR : '#fff'; yy += px * (i === 0 ? .82 : i === 1 ? .92 : 1.2); g.fillText(t, x, yy); });
  g.restore(); return yy;
}
function kidRow(g, x, y, w, s, info, kidImg, a = 1) {  // pastille de l'enfant + phrase
  g.save(); g.globalAlpha = a; const R = 58 * s; let tx = x;
  if (info.k && kidImg) { g.save(); g.beginPath(); g.arc(x + R, y + R, R, 0, Math.PI * 2); g.clip(); const b = kBox(info.k, .5); g.drawImage(kidImg, x + b.x * 2 * R, y + b.y * 2 * R, b.w * 2 * R, b.h * 2 * R); g.restore();
    g.lineWidth = 4 * s; g.strokeStyle = C_COEUR; g.beginPath(); g.arc(x + R, y + R, R, 0, Math.PI * 2); g.stroke(); tx = x + 2 * R + 26 * s; }
  setFont(g, 400, 31 * s, F_BODY); g.fillStyle = C_ECUME; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  const lines = wrap(g, info.kidLine, x + w - tx); let yy = y + (info.k && kidImg ? R - (lines.length - 1) * 21 * s + 10 * s : 30 * s);
  lines.forEach(l => { g.fillText(l, tx, yy); yy += 42 * s; }); g.restore(); return Math.max(y + 2 * R, yy - 30 * s);
}
function cta(g, x, y, w, s, info, a = 1) {           // « Toi aussi, dès 10 € » + adresse + mots-dièse
  g.save(); g.globalAlpha = a; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  setFont(g, 900, 44 * s, F_DISP); g.fillStyle = C_COEUR; if (g.letterSpacing !== undefined) g.letterSpacing = 2 * s + 'px'; g.fillText('TOI AUSSI, DÈS 10 € :', x, y); if (g.letterSpacing !== undefined) g.letterSpacing = '0px';
  const px = fitPx(g, PUB_SHORT(), 700, F_BODY, w, 32 * s, 14); g.fillStyle = '#fff'; g.fillText(PUB_SHORT(), x, y + px * 1.45);
  setFont(g, 400, 24 * s, F_BODY); g.fillStyle = C_BRUME; g.fillText(TAGS(), x, y + px * 1.45 + 40 * s); g.restore();
}

// les trois formats d'image
async function makeCard(...a) { const h0 = heure; setHeure('jour'); try { return await makeCard0(...a); } finally { setHeure(h0); } }
async function makeCard0(fk, o, me) {
  await socFonts(); const F = SOC_FMT[fk], info = socInfo(o, me), kidImg = info.k ? await loadImg(info.k.photo) : null, phImg = info.ph ? await loadImg(info.ph) : null;
  const cv = document.createElement('canvas'); cv.width = F.w; cv.height = F.h; const g = cv.getContext('2d');
  g.fillStyle = C_ABYSSE; g.fillRect(0, 0, F.w, F.h);
  if (fk === 'fb') {                                   // bannière : bateau à gauche, texte à droite
    const W3 = 560, { cv: v, rect } = snap3D(o, W3, F.h, isCk(o) ? 1 / 19 : 1 / 13); g.drawImage(v, 0, 0);
    const gr = g.createLinearGradient(W3 - 140, 0, W3, 0); gr.addColorStop(0, 'rgba(7,22,41,0)'); gr.addColorStop(1, C_ABYSSE); g.fillStyle = gr; g.fillRect(W3 - 140, 0, 140, F.h);
    namePin(g, rect, `${info.full.toUpperCase()} · ${info.tag}`, .78, 1, W3 - 30); boatInset(g, o, 22, F.h - 22 - 216, 162, 216, .62);
    const s = .62, x = W3 + 34, w = F.w - x - 40; brand(g, x, 70, 30);
    let y = headline(g, x, 118, info.head, s, w); y = kidRow(g, x, y + 26, w, .62, info, kidImg); cta(g, x, Math.max(y + 54, F.h - 92), w, .62, info);
    phBadge(g, phImg, W3 - 40 - 64, 40 + 64, 64, .62); return cv;
  }
  const story = fk === 'story', H3 = story ? 1180 : 860, s = 1;
  const { cv: v, rect } = snap3D(o, F.w, H3, (story ? 1 / 18 : 1 / 14) * (isCk(o) ? .78 : 1)); g.drawImage(v, 0, 0);
  const top = g.createLinearGradient(0, 0, 0, 260); top.addColorStop(0, 'rgba(7,22,41,.7)'); top.addColorStop(1, 'rgba(7,22,41,0)'); g.fillStyle = top; g.fillRect(0, 0, F.w, 260);
  const gr = g.createLinearGradient(0, H3 - 280, 0, H3); gr.addColorStop(0, 'rgba(7,22,41,0)'); gr.addColorStop(1, C_ABYSSE); g.fillStyle = gr; g.fillRect(0, H3 - 280, F.w, 280);
  namePin(g, rect, `${info.full.toUpperCase()} · ${info.tag}`, s);
  brand(g, 52, story ? 250 : 92, 40, '#fff', true);
  const iw = story ? 250 : 220, ih = Math.round(iw * 4 / 3); boatInset(g, o, F.w - 52 - iw, H3 - ih + (story ? 40 : 60), iw, ih, s);
  const x = 52, w = F.w - 104; let y = headline(g, x, H3 - 70, info.head, s, w - iw - 30);
  y = kidRow(g, x, y + 34, w, s, info, kidImg); cta(g, x, story ? Math.max(y + 80, 1560) : Math.max(y + 70, F.h - 150), w, s, info);
  const R = story ? 112 : 96; phBadge(g, phImg, F.w - 52 - R, (story ? 200 : 60) + R, R, s); return cv;
}

// la vidéo : survol, montée vers le nom, arrêt sur le nom, carte de fin (format vertical 9:16)
const FILM_MIMES = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const filmMime = () => window.MediaRecorder ? FILM_MIMES.find(m => MediaRecorder.isTypeSupported(m)) || '' : '';
const canFilm = () => !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream);
function drawFilm(F, t) {
  const { g, W, H, o } = F, s = W / 1080, info = F.info;
  g.drawImage(canvas, 0, 0, W, H);
  const top = g.createLinearGradient(0, 0, 0, 300 * s); top.addColorStop(0, 'rgba(7,22,41,.65)'); top.addColorStop(1, 'rgba(7,22,41,0)'); g.fillStyle = top; g.fillRect(0, 0, W, 300 * s);
  brand(g, 56 * s, 210 * s, 40 * s, '#fff', true);
  const a1 = ease(t / 0.6) * (1 - ease((t - 2.7) / 0.5));
  if (a1 > 0) { g.save(); g.globalAlpha = a1; const gb = g.createLinearGradient(0, H * .5, 0, H); gb.addColorStop(0, 'rgba(7,22,41,0)'); gb.addColorStop(.5, 'rgba(7,22,41,.8)'); gb.addColorStop(1, 'rgba(7,22,41,.92)'); g.fillStyle = gb; g.fillRect(0, H * .5, W, H * .5);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 24 * s;
    g.fillStyle = '#fff'; fitPx(g, F.me ? 'MON NOM' : info.full.toUpperCase(), 900, F_DISP, W - 100 * s, 130 * s); g.fillText(F.me ? 'MON NOM' : info.full.toUpperCase(), W / 2, H * .72);
    g.fillStyle = C_COEUR; setFont(g, 900, 130 * s, F_DISP); g.fillText('EMBARQUE…', W / 2, H * .72 + 130 * s); g.restore();
    phBadge(g, F.phImg, W / 2, H * .72 - 250 * s, 110 * s, s, a1); }
  if (!info.inCk && t > 3.1 && t < F.tArr + 0.4) {                // compteur de hauteur pendant la montée
    const a = ease((t - 3.1) / 0.4) * (1 - ease((t - F.tArr) / 0.4)); g.save(); g.globalAlpha = a; g.textAlign = 'right';
    g.fillStyle = 'rgba(7,22,41,.82)'; rrect(g, W - 456 * s, H * .86 - 124 * s, 400 * s, 192 * s, 24 * s); g.fill(); g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 18 * s;
    g.fillStyle = '#fff'; setFont(g, 900, 120 * s, F_DISP); g.fillText(fmtM(hOf(nav.s)).toUpperCase(), W - 84 * s, H * .86); setFont(g, 700, 34 * s, F_DISP); g.fillStyle = C_ECUME; g.fillText('AU-DESSUS DU PONT', W - 84 * s, H * .86 + 46 * s); g.restore(); }
  const a3 = ease((t - F.tArr) / 0.6) * (1 - ease((t - F.tEnd) / 0.4));
  if (a3 > 0) {
    namePin(g, nameRect(o, W, H), `${info.full.toUpperCase()} · ${info.tag}`, s, a3);
    g.save(); g.globalAlpha = a3; const gr = g.createLinearGradient(0, H * .5, 0, H); gr.addColorStop(0, 'rgba(7,22,41,0)'); gr.addColorStop(.45, 'rgba(7,22,41,.85)'); gr.addColorStop(1, C_ABYSSE); g.fillStyle = gr; g.fillRect(0, H * .5, W, H * .5); g.restore();
    phBadge(g, F.phImg, W - 56 * s - 90 * s, 150 * s + 90 * s, 90 * s, s, a3);
    const y = headline(g, 56 * s, H * .66, info.head, s, W - 112 * s, a3); kidRow(g, 56 * s, y + 30 * s, W - 112 * s, s, info, F.kidImg, ease((t - F.tArr - 0.6) / 0.6) * (1 - ease((t - F.tEnd) / 0.4)));
  }
  const a4 = ease((t - F.tEnd) / 0.6);
  if (a4 > 0) { g.save(); g.globalAlpha = a4 * .95; g.fillStyle = C_ABYSSE; g.fillRect(0, 0, W, H); g.globalAlpha = a4; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.fillStyle = C_COEUR; heartPath(g, W / 2, H * .3, 150 * s); g.fill();
    g.fillStyle = '#fff'; setFont(g, 900, 118 * s, F_DISP); g.fillText('TON NOM', W / 2, H * .44); g.fillStyle = C_COEUR; g.fillText('AUTOUR DU MONDE', W / 2, H * .44 + 116 * s);
    g.fillStyle = '#fff'; setFont(g, 800, 46 * s, F_DISP); g.fillText('SUR LE BATEAU DE VIOLETTE DORANGE', W / 2, H * .44 + 196 * s);
    setFont(g, 400, 34 * s, F_BODY); g.fillStyle = C_ECUME; g.fillText("Dès 10 €, et ton don aide à sauver un enfant.", W / 2, H * .44 + 268 * s);
    const px = fitPx(g, PUB_SHORT(), 700, F_BODY, W - 100 * s, 38 * s); g.fillStyle = '#fff'; g.fillText(PUB_SHORT(), W / 2, H * .44 + 340 * s);
    setFont(g, 400, 28 * s, F_BODY); g.fillStyle = C_BRUME; g.fillText(TAGS(), W / 2, H * .44 + 340 * s + px + 14 * s);
    brand(g, W / 2 - 230 * s, H * .86, 40 * s); g.restore(); }
}
async function makeFilm(...a) { const h0 = heure; setHeure('jour'); try { return await makeFilm0(...a); } finally { setHeure(h0); } }
async function makeFilm0(o, me, onFrame) {
  if (!canFilm()) throw new Error('nosupport');
  await socFonts(); const info = socInfo(o, me), kidImg = info.k ? await loadImg(info.k.photo) : null, phImg = info.ph ? await loadImg(info.ph) : null;
  const W = 720, H = 1280, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'); g.fillStyle = C_ABYSSE; g.fillRect(0, 0, W, H);
  audioInit(); await decodeAll();
  const stream = cv.captureStream(30); let dest = null;
  if (SND.ctx) { dest = SND.ctx.createMediaStreamDestination(); SND.recBus = SND.ctx.createGain(); SND.recBus.connect(dest); dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr)); }
  const mime = filmMime(), rec = new MediaRecorder(stream, Object.assign({ videoBitsPerSecond: 7e6 }, mime ? { mimeType: mime } : {}));
  const chunks = []; rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); }; const stopped = new Promise(r => rec.onstop = r);
  const sv = saveCam(); stopAuto(); landingSpin = false; const my = ++token; hideTip(); $('spot').classList.remove('show'); spotSlot = -1; spotCk = -1;
  const restore = recSize(W, H), F = REC.film = { o, me, info, kidImg, phImg, g, W, H, t0: 0, tArr: 1e9, tEnd: 1e9 }, now = () => (performance.now() - F.t0) / 1000;
  REC.draw = ts => { if (!F.t0) F.t0 = ts; const t = (ts - F.t0) / 1000; drawFilm(F, t); if (onFrame) onFrame(cv, t); };
  let amb = null, ambG = null; [amb, ambG] = loopS('ambience_loop', 0); if (ambG) ambG.gain.setTargetAtTime(.32, SND.ctx.currentTime, .3);
  const thT = isCk(o) ? 0 : dec(o.slot).f === 0 ? 0 : Math.PI, thW = isCk(o) ? 2.35 : dec(o.slot).f === 0 ? 0.55 : Math.PI - 0.55, WIDE = 42;
  let ok = true;
  try {
    setCkMode(false); camOverride = null; nav.cy = 12; nav.el = -0.15; nav.auto = false; nav.s = nav.ts = 12; nav.th = nav.tth = thW - 0.45; nav.d = nav.td = WIDE * 1.15; dirty = true;
    rec.start(200); await sleep(60); while (!F.t0 && my === token) await sleep(30);
    ok = await flyKeys([[0, 12, thW - 0.45, WIDE * 1.15], [3.0, 12, thW, WIDE * 0.92]], my);
    if (ok && isCk(o)) {
      const v = ckNameView(o, 1 / 16), A = curPose();
      setCkMode(true); ckSet(v); shot('release', .6);
      ok = await flyPath([A, ...ckArrive(v)], 5200, my);
      if (ok) shot('clack', 1);
    } else if (ok) {
      const sT = rowS(dec(o.slot).row), dT = nameD(o, 1 / 16); shot('release', .7); ropeOn(); ropeSpeed(4);
      const brake = setTimeout(() => { if (my === token) { shot('brake', .5); ropeSpeed(1); } }, 4300);
      ok = await flyKeys([[0, nav.s, nav.th, nav.d], [2.4, lerp(nav.s, sT, 0.6), lerp(nav.th, thT, 0.7), 9], [5.2, sT, thT, dT]], my);
      clearTimeout(brake); ropeOff(); if (ok) shot('clack', 1);
    }
    if (ok) { F.tArr = now(); await sleep(3800); }
    if (ok && my === token) { F.tEnd = now(); await sleep(2900); }
  } finally {
    if (rec.state !== 'inactive') rec.stop(); await stopped;
    try { if (amb) amb.stop(); } catch (e) {} ropeOff(); REC.draw = null; REC.film = null;
    if (SND.recBus) { try { SND.recBus.disconnect(); } catch (e) {} SND.recBus = null; }
    nav.auto = false; loadCam(sv); setCkMode(sv.ck); restore(); updateLOD();
    if (sv.sp >= 0) $('spot').classList.add('show'); if (sv.spc >= 0 && sv.ck) $('spot').classList.add('show');
  }
  if (!ok || my !== token) return null;
  const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
  return { blob: new Blob(chunks, { type }), type, ext: type.includes('mp4') ? 'mp4' : 'webm' };
}

// partage d'un fichier : menu du téléphone si possible, sinon téléchargement + texte copié
async function shareFile(blob, name, text) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'abort'; }
  }
  const a = document.createElement('a'), u = URL.createObjectURL(blob); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 8000);
  try { await navigator.clipboard.writeText(text); } catch (e) {}
  return 'downloaded';
}
const toBlob = (cv, type = 'image/jpeg', q = .92) => new Promise(r => cv.toBlob(r, type, q));

function openSocial(o, me) {
  me = !!me && o.perso < 0; const info = socInfo(o, me);
  const tabs = Object.entries(SOC_FMT).map(([id, f]) => `<button type="button" class="stab" data-f="${id}"><b>${f.nom}</b><small>${f.sub}</small></button>`).join('')
    + `<button type="button" class="stab" data-f="video"><b>Vidéo</b><small>Story · Reel · 15 s</small></button>`;
  const html = `<div class="soc">
    <p class="sub">${me ? 'Tes visuels sont prêts : publie-les sur Instagram ou Facebook pour embarquer tes proches.' : `Des visuels prêts à publier pour faire connaître la campagne.`}</p>
    <div class="stabs">${tabs}</div>
    <div class="sgrid"><div class="sprev" id="sPrev"></div>
    <div class="sside">
    ${IN_FRAME ? `<p class="sframe">Tu es dans un aperçu intégré : le téléchargement et le partage y sont bloqués. <a href="${esc(PUB() + '#' + o.slug)}" target="_blank" rel="noopener">Ouvre la page publique</a> pour enregistrer les images et la vidéo.</p>` : ''}
    ${o.ph ? `<label class="check sph"><input type="checkbox" id="sPh" ${SOC_PH.on ? 'checked' : ''}> Mettre ma photo sur les visuels</label>` : ''}
    <div class="sbtns"><button class="btn red" type="button" id="sShare">Partager…</button><button class="btn" type="button" id="sDl">Télécharger</button><button class="btn" type="button" id="sMake" hidden>Refaire la vidéo</button></div>
    <p class="fine" id="sNote"></p>
    <label class="slab">Texte à coller en légende <small>(modifiable)</small><textarea id="sTxt" rows="7">${esc(info.caption)}</textarea></label>
    <div class="sbtns"><button class="btn" type="button" id="sCopy">Copier le texte</button></div>
    <p class="fine">Sur téléphone, « Partager » ouvre le menu de ton téléphone : choisis Instagram ou Facebook. Instagram ne reprend pas le texte : copie-le d'abord, puis colle-le en légende. Sur ordinateur, le fichier est téléchargé et le texte copié.</p>
    </div></div>
  </div>`;
  openDlg(me ? 'Partager sur les réseaux' : `Partager : ${o.p} ${o.n}`, html, b => {
    const prev = b.querySelector('#sPrev'), note = b.querySelector('#sNote'), txt = b.querySelector('#sTxt'), bShare = b.querySelector('#sShare'), bDl = b.querySelector('#sDl'), bMake = b.querySelector('#sMake');
    const cache = {}; let cur = 'post', busy = false;
    const fname = (fk, ext) => `mon-nom-sur-le-bateau-${o.slug}-${fk === 'video' ? 'video' : SOC_FMT[fk].file}.${ext}`;
    const setBusy = v => { busy = v; b.querySelectorAll('.stab').forEach(x => x.disabled = v); bShare.disabled = bDl.disabled = v; bMake.disabled = v; };
    const show = async fk => {
      cur = fk; b.querySelectorAll('.stab').forEach(x => x.classList.toggle('on', x.dataset.f === fk)); note.textContent = ''; bMake.hidden = true;
      if (fk === 'video') {
        if (cache.video) { prev.innerHTML = ''; const v = document.createElement('video'); v.src = cache.video.url; v.controls = true; v.playsInline = true; v.loop = true; prev.append(v); bMake.hidden = false;
          note.textContent = cache.video.ext === 'mp4' ? 'Vidéo MP4 verticale, prête pour une story ou un reel.' : "Ce navigateur produit une vidéo WebM, qu'Instagram n'accepte pas toujours. Sur iPhone (Safari) ou avec un Chrome à jour, elle sort en MP4."; return; }
        if (!canFilm()) { prev.innerHTML = '<p class="sload">Ce navigateur ne sait pas enregistrer de vidéo. Essaie avec Safari, Chrome ou Edge à jour.</p>'; return; }
        prev.innerHTML = `<div class="sintro"><b>Ton film de 15 secondes</b><span>Survol du bateau, montée jusqu'à ${me ? 'ton' : 'ce'} nom, l'enfant aidé, puis l'adresse de la campagne. La vidéo se fabrique en direct : garde cette fenêtre ouverte.</span><button class="btn red" type="button" id="sGo">Créer la vidéo</button></div>`;
        prev.querySelector('#sGo').onclick = () => film(); return;
      }
      if (!cache[fk]) { prev.innerHTML = '<p class="sload">Préparation de l\'image…</p>'; setBusy(true);
        try { await sleep(30); const cv = await makeCard(fk, o, me), blob = await toBlob(cv); cache[fk] = { blob, url: URL.createObjectURL(blob), ext: 'jpg' }; }
        catch (e) { prev.innerHTML = '<p class="sload">L\'image n\'a pas pu être créée.</p>'; setBusy(false); return; } setBusy(false); if (cur !== fk) return; }
      prev.innerHTML = ''; const im = document.createElement('img'); im.src = cache[fk].url; im.alt = `Aperçu : ${SOC_FMT[fk].nom}`; prev.append(im);
      note.textContent = `${SOC_FMT[fk].nom} · ${SOC_FMT[fk].w} × ${SOC_FMT[fk].h} pixels`;
    };
    const film = async () => {
      setBusy(true); prev.innerHTML = '<div class="slive"><canvas width="360" height="640"></canvas><div class="sbar"><i></i></div><small>Enregistrement en cours…</small></div>';
      const lc = prev.querySelector('canvas'), lg = lc.getContext('2d'), bar = prev.querySelector('.sbar i'); let res = null;
      try { res = await makeFilm(o, me, (cv, t) => { lg.drawImage(cv, 0, 0, lc.width, lc.height); bar.style.width = Math.min(100, t / 15 * 100) + '%'; }); }
      catch (e) { res = null; }
      setBusy(false);
      if (!res) { prev.innerHTML = '<p class="sload">La vidéo a été interrompue. Réessaie en gardant cette fenêtre ouverte.</p>'; return; }
      if (cache.video) URL.revokeObjectURL(cache.video.url); cache.video = { blob: res.blob, url: URL.createObjectURL(res.blob), ext: res.ext }; if (cur === 'video') show('video');
    };
    b.querySelectorAll('.stab').forEach(x => x.onclick = () => { if (!busy) show(x.dataset.f); });
    const ph = b.querySelector('#sPh'); if (ph) ph.onchange = () => { if (busy) { ph.checked = SOC_PH.on; return; } SOC_PH.on = ph.checked;
      Object.keys(cache).forEach(k => { URL.revokeObjectURL(cache[k].url); delete cache[k]; }); show(cur); };
    bMake.onclick = () => { if (!busy) film(); };
    const act = async dl => { const c = cache[cur]; if (!c) { if (cur === 'video') { note.textContent = "Crée d'abord la vidéo."; } return; }
      const name = fname(cur, c.ext);
      if (dl) { const a = document.createElement('a'); a.href = c.url; a.download = name; document.body.append(a); a.click(); a.remove(); note.textContent = 'Fichier téléchargé : publie-le depuis Instagram ou Facebook.'; return; }
      const r = await shareFile(c.blob, name, txt.value); if (r === 'downloaded') note.textContent = 'Fichier téléchargé et texte copié : publie-le depuis Instagram ou Facebook, puis colle le texte en légende.'; };
    bShare.onclick = () => act(false); bDl.onclick = () => act(true);
    const cp = b.querySelector('#sCopy'); cp.onclick = async () => { try { await navigator.clipboard.writeText(txt.value); cp.textContent = 'Texte copié'; } catch (e) { txt.select(); cp.textContent = 'Sélectionné : Ctrl/Cmd + C'; } };
    show('post');
  }, true);
}

/* =====================================================================  parrainage : qui a fait embarquer qui */
const filleuls = o => D.filter(x => x.r === o.i && x !== o);
function refBlock(o) {
  const fl = filleuls(o), names = fl.slice(0, 8).map(x => donLink(x, x.p + ' ' + x.n)).join(', ') + (fl.length > 8 ? ` et ${plural(fl.length - 8, 'autre', 'autres')}` : '');
  return `<small>Embarque tes proches</small>
    <p>${fl.length ? `Grâce à toi, <strong>${plural(fl.length, 'nom a', 'noms ont')}</strong> déjà embarqué : ${names}.` : 'Partage ton lien : chaque proche qui met son nom sur le bateau apparaîtra ici, et sur ta fiche.'}</p>
    <div class="reflink"><code>${esc(refURL(o))}</code><button class="btn small" type="button" data-a="refcopy">Copier mon lien</button></div>`;
}
function bindRef(box, o) { const b = box.querySelector('[data-a=refcopy]'); if (b) b.onclick = async () => { try { await navigator.clipboard.writeText(refURL(o)); b.textContent = 'Lien copié'; } catch (e) { b.textContent = refURL(o); } }; }

/* =====================================================================  phrase-chaîne : du nom à l'enfant */
function chainText(o) {
  if (o.perso >= 0) return '';
  const k = o.e >= 0 ? ENF.enfants[o.e] : null; let a;
  if (isCk(o)) { const n = ckOwner.filter(i => i >= 0 && i !== o.i).length; a = `Ton nom est dans le cockpit, avec ${plural(n, 'autre nom', 'autres noms')} sous les yeux de Violette. Pendant les courses, il pourra apparaître dans ses vidéos tournées à bord.`; }
  else { const { row } = dec(o.slot); let n = 0; for (const ff of [0, 1]) for (let c = 0; c < NC; c++) { const w = owner[enc(ff, row, c)]; if (w >= 0 && w !== o.i) n++; }
    a = `Ton nom est au rang ${row} du mât, ${n ? `avec ${plural(n, 'autre nom', 'autres noms')} à la même hauteur` : 'seul à cette hauteur pour l\'instant'}. Pendant les courses, il pourra apparaître dans les vidéos de Violette.`; }
  const de = k ? (VOY.test(k.prenom) ? "d'" : 'de ') : '';
  const b = k ? ` Ton don rejoint ${k.donateurs > 1 ? `ceux de ${plural(k.donateurs - 1, 'autre donateur', 'autres donateurs')}` : 'les premiers dons'} pour l'opération ${de}<strong>${esc(k.prenom)}, ${ageTxt(k)}</strong>.` : '';
  const c = NKIDS_DONE ? ` Ensemble, les noms du bateau ont déjà financé <strong>${plural(NKIDS_DONE, 'enfant', 'enfants')}</strong>.` : '';
  return a + b + c;
}

/* =====================================================================  un mot de Violette (vidéo de bienvenue après le don) */
function welcomeBlock() {
  const v = CFG.video_bienvenue;
  return `<small>Un mot de Violette</small>` + (v ? `<video src="${esc(v)}" controls playsinline preload="metadata"></video>`
    : `<div class="wph"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M10 8.5v7l6-3.5z"/></svg><span><b>Vidéo de bienvenue de Violette</b>Une vidéo de 20 à 30 secondes, tournée par Violette, accueillera ici chaque nouveau donateur. L'emplacement est prêt : il suffit d'ajouter la vidéo.</span></div>`);
}
function renderExtras(o) {
  const ch = $('tChain'); ch.innerHTML = chainText(o); ch.hidden = !ch.innerHTML;
  $('tSoc').hidden = o.perso >= 0;
  const rb = $('tRef'); rb.hidden = o.perso >= 0; if (!rb.hidden) { rb.innerHTML = refBlock(o); bindRef(rb, o); }
  const wb = $('tWelcome'); wb.hidden = !o.local; if (o.local) wb.innerHTML = welcomeBlock();
}

/* =====================================================================  équipes soignantes */
const ROLECOL = { chir: '#b8323a', cardio: '#2b5a87', anest: '#2f7d6d', inf: '#7b3fa0', accueil: '#9a6a12', local: '#1f7a8c' };
const roleKey = s => s.role.replace('_f', '');
const soiName = s => `${s.titre ? s.titre + ' ' : ''}${s.prenom}${s.nom ? ' ' + s.nom : ''}`;
const soiAv = s => `<div class="avatar" style="background:${ROLECOL[roleKey(s)] || '#2b5a87'}">${esc((s.prenom[0] || '') + (s.nom ? s.nom.replace(/^(Le |Ould )/, '')[0] : ''))}</div>`;
function teamBlock(k) {
  const team = (k.equipe || []).map(id => SOIG.get(id)).filter(Boolean); if (!team.length) return null;
  const box = document.createElement('div'); box.className = 'team';
  const op = ['convalescence', 'rentree'].includes(k.statut);
  box.innerHTML = `<h3>${op ? 'Ils ' + acc(k, "l'ont", "l'ont") + ' soigné' + (k.prenom && acc(k, '', 'e')) : "L'équipe qui va " + acc(k, 'le', 'la') + ' soigner'}</h3>
    <div class="tlist">${team.map(s => `<button type="button" class="tm" data-s="${esc(s.id)}">${soiAv(s)}<span><b>${esc(soiName(s))}</b><small>${esc(s.libelle)}</small><small>${esc(s.ville)}</small></span></button>`).join('')}</div>
    <p class="fine">Personnes fictives (démo). Dans le vrai site, un soignant ou une famille d'accueil n'apparaît qu'avec son autorisation écrite.</p>`;
  box.addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (b) openSoignant(SOIG.get(b.dataset.s)); });
  return box;
}
function openSoignant(s) {
  if (!s) return;
  const kids = ENF.enfants.filter(k => (k.equipe || []).includes(s.id));
  const where = s.role === 'local' ? `${s.ville}` : s.role === 'accueil' ? `${s.ville}` : `Chirurgie cardiaque pédiatrique, ${s.ville}`;
  const html = `<div class="dcard">
    <div class="top">${soiAv(s).replace('class="avatar"', 'class="avatar big"')}<div><h3>${esc(soiName(s))}</h3><p>${esc(s.libelle)}</p><div class="where"><span class="pill">${esc(where)}</span><span class="pill">Fiche fictive</span></div></div></div>
    ${s.mot ? `<blockquote class="quote">« ${esc(s.mot)} »</blockquote>` : ''}
    <h3 class="h3">${kids.length > 1 ? `Les ${kids.length} enfants du mât` : "L'enfant du mât"} ${s.role === 'accueil' ? 'accueilli' + (kids.length > 1 ? 's' : '') : 'suivi' + (kids.length > 1 ? 's' : '')}</h3>
    <div class="kids">${kids.map(k => `<div class="kid" data-k="${ENF.enfants.indexOf(k)}">${kidCard(k, true)}</div>`).join('')}</div>
    <p class="fine">Les soignants, les familles d'accueil et les médecins au pays font partie de la chaîne qui sauve chaque enfant. Ils ne figurent sur le site qu'avec leur accord.</p></div>`;
  openDlg(s.libelle, html, b => b.querySelectorAll('[data-k]').forEach(d => d.onclick = () => openKid(ENF.enfants[+d.dataset.k])));
}

/* =====================================================================  dialogues */
let dlgCur = null, dlgDepth = 0; const dlgHist = [];
function openDlg(title, html, after, wide) {
  $('dlgTitle').textContent = title; $('dlgBody').innerHTML = ''; if (typeof html === 'string') $('dlgBody').innerHTML = html; else $('dlgBody').append(...html);
  $('dlg').classList.toggle('wide', !!wide); $('dlg').hidden = false; $('dlg').querySelector('.dlg-box').scrollTop = 0; $('dlgClose').focus(); if (after) after($('dlgBody'));
}
const closeDlg = () => { $('dlg').hidden = true; dlgHist.length = 0; dlgCur = null; };
// chaque fiche ouverte depuis une autre fiche peut revenir en arrière (‹)
function dlgNav(fn) {
  return function (...a) {
    const re = () => { dlgDepth++; try { fn(...a); } finally { dlgDepth--; } };
    if (dlgDepth === 0) { if (!$('dlg').hidden && dlgCur) dlgHist.push(dlgCur); dlgCur = re; }
    re(); $('dlgBack').hidden = !dlgHist.length;
  };
}
$('dlgBack').onclick = () => { const f = dlgHist.pop(); if (!f) return; dlgCur = f; f(); $('dlgBack').hidden = !dlgHist.length; };
$('dlgClose').onclick = closeDlg; $('dlg').addEventListener('click', e => { if (e.target === $('dlg')) closeDlg(); });
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('dlg').hidden) closeDlg(); });

// carte des donateurs en grand : villes, puis chaque donateur en zoomant (regroupés autour de sa ville, jamais d'adresse)
let DPOS = null; const SPD = 0.34;
function donorPositions() {
  if (DPOS) return DPOS; DPOS = new Map(); const grid = new Map(), key = (x, y) => Math.floor(x / SPD) + ',' + Math.floor(y / SPD);
  const free = (x, y, v) => { const gx = Math.floor(x / SPD), gy = Math.floor(y / SPD);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get((gx + i) + ',' + (gy + j)) || []) if (q[2] !== v && Math.hypot(q[0] - x, q[1] - y) < SPD * 0.95) return false; return true; };
  const byCity = new Map(); D.forEach(o => { if (o.v >= 0) { if (!byCity.has(o.v)) byCity.set(o.v, []); byCity.get(o.v).push(o); } });
  [...byCity.entries()].sort((a, b) => b[1].length - a[1].length).forEach(([v, list]) => {
    const [cx, cy] = VXY[VILLES[v]]; let k = 0;
    list.sort((a, b) => (a.d || '').localeCompare(b.d || '') || a.i - b.i).forEach(o => {
      for (;; k++) { const r = SPD * 0.56 * Math.sqrt(k + 0.5), a = k * 2.39996, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
        if (free(x, y, v)) { const q = [x, y, v]; DPOS.set(o.i, q); const kk = key(x, y); if (!grid.has(kk)) grid.set(kk, []); grid.get(kk).push(q); k++; break; } } });
  });
  return DPOS;
}
function openMap(arg) {
  let meO = null, me = -1; if (arg instanceof Event) arg = undefined;
  if (arg && typeof arg === 'object') { meO = arg; me = arg.v; } else if (typeof arg === 'number') me = arg; else if (current) { meO = current; me = current.v; }
  const POS = donorPositions();
  const wrap = document.createElement('div'); wrap.className = 'kmap fmap';
  const svg = sv('svg', { role: 'img', 'aria-label': `Carte de France : ${plural(NDON, 'donateur', 'donateurs')}` }); wrap.appendChild(svg);
  sv('path', { d: GEO.path, class: 'land' }, svg);
  const gB = sv('g', { class: 'cities' }, svg), gD = sv('g', { class: 'donors' }, svg), gLab = sv('g', { class: 'dlabels' }, svg), gTop = sv('g', {}, svg);
  const cities = VILLES.map((v, i) => i).filter(i => CNT[i] > 0).sort((a, b) => CNT[b] - CNT[a]).map((i, rank) => {
    const [x, y] = VXY[VILLES[i]], c = sv('circle', { cx: x, cy: y, r: 6 + 3.2 * Math.sqrt(CNT[i]), class: 'dot' + (i === me ? ' me' : ''), 'data-v': i }, gB);
    sv('title', {}, c).textContent = `${VILLES[i]} : ${plural(CNT[i], 'donateur', 'donateurs')}`;
    const lg = sv('g', { class: 'clab' + (rank < 10 ? ' top' : ''), 'data-v': i }, gB); const t = sv('text', { x: 0, y: 0, class: 'ov' }, lg); t.textContent = `${VILLES[i]} · ${plural(CNT[i], 'donateur', 'donateurs')}`;
    const dep = DEPS[i] || ['', '']; sv('text', { x: 0, y: -16, class: 'zm' }, lg).textContent = VILLES[i];
    sv('text', { x: 0, y: 0, class: 'zm dep' }, lg).textContent = `${dep[1]}${dep[0] ? ' (' + dep[0] + ')' : ''} · ${plural(CNT[i], 'donateur', 'donateurs')}`;
    return { i, x, y, c, lg, rad: SPD * 0.56 * Math.sqrt(CNT[i] * 1.3) + 1, r0: SPD * 0.56 * Math.sqrt(CNT[i] * 1.3) }; });
  // médaillon : la France en petit, et l'endroit regardé
  const ins = document.createElement('button'); ins.type = 'button'; ins.className = 'finset'; ins.hidden = true; ins.title = 'Revenir à toute la France'; ins.setAttribute('aria-label', 'Revenir à toute la France');
  const isv = sv('svg', { viewBox: `-30 -30 ${GEO.w + 60} ${GEO.h + 60}`, 'aria-hidden': 'true' }); ins.appendChild(isv); sv('path', { d: GEO.path, class: 'land' }, isv);
  const iR = sv('rect', { class: 'vw' }, isv), iC = sv('circle', { class: 'pt', r: 24 }, isv), iT = document.createElement('span'); ins.appendChild(iT);
  const dots = [], labels = new Map(), hint = document.createElement('p'); hint.className = 'fine';
  D.forEach(o => { const q = POS.get(o.i); if (!q) return; const c = sv('circle', { cx: q[0], cy: q[1], r: .1, class: 'pd' + (meO === o ? ' me' : ''), 'data-i': o.i }, meO === o ? gTop : gD); dots.push({ o, c, x: q[0], y: q[1] }); });
  const Z = window.__dbg.fz = panZoom(svg, GEO.w, GEO.h, 2.2, (vb, u) => {
    const px = SPD / u, indiv = px >= 1.6;                                // espacement des donateurs à l'écran
    svg.classList.toggle('indiv', indiv); svg.classList.toggle('names', px >= 30);
    let near = null, nd = 1e9; const vcx = vb.x + vb.w / 2, vcy = vb.y + vb.h / 2;
    cities.forEach(c => {
      if (!indiv) { c.lg.style.display = ''; c.lg.setAttribute('transform', `translate(${c.x + (6 + 3.2 * Math.sqrt(CNT[c.i])) + 3 * u},${c.y + 4 * u}) scale(${u})`); return; }
      const inV = c.x + c.rad > vb.x && c.x - c.rad < vb.x + vb.w && c.y + c.rad > vb.y && c.y - c.rad < vb.y + vb.h; c.lg.style.display = inV ? '' : 'none';
      const dd = Math.hypot(c.x - vcx, c.y - vcy); if (dd < nd) { nd = dd; near = c; }
      if (inV) { const lx = clamp(c.x, vb.x + 90 * u, vb.x + vb.w - 90 * u), ly = clamp(c.y - c.r0 - 12 * u, vb.y + 76 * u, vb.y + vb.h - 20 * u);   // le nom de la ville reste à l'écran
        c.lg.setAttribute('transform', `translate(${lx},${ly}) scale(${u})`); } });
    const zoomed = vb.w < GEO.w * 0.42; ins.hidden = !zoomed;
    if (zoomed) { const m = 14; iR.setAttribute('x', vb.x - m); iR.setAttribute('y', vb.y - m); iR.setAttribute('width', vb.w + 2 * m); iR.setAttribute('height', vb.h + 2 * m);
      iC.setAttribute('cx', vcx); iC.setAttribute('cy', vcy); const dep = near && DEPS[near.i]; iT.textContent = near ? `${VILLES[near.i]}${dep ? ' · ' + dep[0] : ''}` : ''; }
    if (indiv) { const r = clamp(px * 0.36, 1.1, 7) * u, x0 = vb.x - 2, x1 = vb.x + vb.w + 2, y0 = vb.y - 2, y1 = vb.y + vb.h + 2;
      dots.forEach(d => { const inV = d.x > x0 && d.x < x1 && d.y > y0 && d.y < y1; d.c.style.display = inV ? '' : 'none'; if (inV) d.c.setAttribute('r', d.o === meO ? Math.max(r * 1.6, 5 * u) : r); }); }
    // prénoms quand on est assez près
    if (px >= 30) { dots.forEach(d => { const inV = d.c.style.display !== 'none'; let t = labels.get(d.o.i);
        if (inV && !t) { t = sv('text', { 'data-i': d.o.i, class: d.o === meO ? 'me' : '' }, gLab); t.textContent = d.o.p; labels.set(d.o.i, t); }
        if (t) { t.style.display = inV ? '' : 'none'; if (inV) { t.setAttribute('x', d.x); t.setAttribute('y', d.y + clamp(px * 0.36, 1.1, 7) * u + 11 * u); t.setAttribute('font-size', 11 * u); t.setAttribute('stroke-width', 3 * u); } } }); }
    else labels.forEach(t => t.style.display = 'none');
    hint.textContent = indiv ? (px >= 30 ? 'Touche un prénom pour ouvrir la fiche du donateur.' : 'Zoome encore pour lire les prénoms, ou touche un point.') : 'Touche une ville pour zoomer sur ses donateurs.';
  }, el => {
    const i = el.closest('[data-i]')?.dataset.i; if (i != null) return openDonor(D[+i]);
    const v = el.closest('[data-v]')?.dataset.v; if (v != null) { const c = cities.find(x => x.i === +v); Z.flyTo(c.x, c.y, Math.max(c.rad * 5, 6)); }
  });
  const ctr = document.createElement('div'); ctr.className = 'kctrl';
  ctr.innerHTML = `<button type="button" data-z="in" aria-label="Zoomer">+</button><button type="button" data-z="out" aria-label="Dézoomer">−</button><button type="button" data-z="fr">Toute la France</button>${meO && POS.get(meO.i) ? `<button type="button" data-z="me">${esc(meO.p)}</button>` : ''}`;
  wrap.appendChild(ins); ins.onclick = () => Z.fitBox(0, 0, GEO.w, GEO.h, 1.02, 0);
  ctr.onclick = e => { const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.z === 'in') Z.zoomCenter(0.55); else if (b.dataset.z === 'out') Z.zoomCenter(1.8); else if (b.dataset.z === 'fr') Z.fitBox(0, 0, GEO.w, GEO.h, 1.02, 0);
    else { const q = POS.get(meO.i); Z.flyTo(q[0], q[1], 7, 900); } };
  wrap.appendChild(ctr);
  const ol = document.createElement('ol'); ol.className = 'top tops'; const max = Math.max(...CNT);
  cities.slice(0, 12).forEach(c => { const li = document.createElement('li'); li.innerHTML = `<b>${esc(VILLES[c.i])}</b><span>${CNT[c.i]}</span><i style="width:${Math.round(CNT[c.i] / max * 100)}%"></i>`;
    li.onclick = () => Z.flyTo(c.x, c.y, Math.max(c.rad * 5, 6)); ol.appendChild(li); });
  const sub = document.createElement('p'); sub.className = 'sub'; sub.textContent = `${plural(NDON, 'donateur', 'donateurs')} dans ${plural(NVILLES, 'ville', 'villes')}. Chaque point est un donateur, regroupé autour de sa ville : seule la ville est connue, jamais l'adresse (villes fictives dans ce prototype).`;
  openDlg(meO ? `${meO.p} et les donateurs` : 'Les donateurs en France', [sub, wrap, hint, ol], null, true);
  requestAnimationFrame(() => { Z.fitBox(0, 0, GEO.w, GEO.h, 1.02, 0); const q = meO && POS.get(meO.i);
    if (q) setTimeout(() => Z.flyTo(q[0], q[1], 7, 1400), 450); else if (me >= 0) { const c = cities.find(x => x.i === me); if (c) setTimeout(() => Z.flyTo(c.x, c.y, Math.max(c.rad * 5, 6), 1100), 450); } });
}
function openMessages() {
  const list = D.filter(o => o.m && !o.local).sort((a, b) => (b.d || '').localeCompare(a.d || ''));
  const sb = document.createElement('label'); sb.className = 'searchbox'; sb.innerHTML = '<input type="search" placeholder="Chercher un mot, un prénom, une ville…">';
  const grid = document.createElement('div'); grid.className = 'msgs'; const more = document.createElement('button'); more.className = 'btn'; more.textContent = 'Voir plus de messages';
  let shown = 0, filt = list;
  const card = o => { const d = document.createElement('div'); d.className = 'mcard';
    d.innerHTML = `<q>${esc(o.m)}</q><small>${esc(o.p)} ${esc(o.n)} ${o.v >= 0 ? '· ' + esc(VILLES[o.v]) : ''} · ${fdate(o.d)}</small><div class="row"><button class="btn small" type="button" data-a="f">Sa fiche</button><button class="btn small" type="button" data-a="m">${isCk(o) ? 'Voir dans le cockpit' : 'Voir sur le mât'}</button></div>`;
    d.querySelector('[data-a=f]').onclick = () => openDonor(o); d.querySelector('[data-a=m]').onclick = () => { closeDlg(); travel(o); }; return d; };
  const page = () => { filt.slice(shown, shown + 30).forEach(o => grid.appendChild(card(o))); shown += 30; more.hidden = shown >= filt.length; };
  sb.querySelector('input').oninput = e => { const q = norm(e.target.value); filt = q ? list.filter(o => norm(o.m + ' ' + o.p + ' ' + (o.v >= 0 ? VILLES[o.v] : '')).includes(q)) : list; grid.innerHTML = ''; shown = 0; page(); };
  more.onclick = page; page();
  const sub = document.createElement('p'); sub.className = 'sub'; sub.textContent = `${plural(list.length, 'message', 'messages')} laissés par les donateurs. Chaque message est relu avant d'être affiché.`;
  openDlg('Le mur des messages', [sub, sb, grid, more]);
}
function openTiers() {
  const T = CTP.paliers.map(p => `<div class="tier"><span class="amt">${p.min} €</span><b>${esc(p.nom)}</b><em>${esc(p.accroche)}</em><ul>${p.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>`).join('');
  const L = CTP.tirage;
  openDlg('Contreparties', `<p class="sub">Choisis ta place sur le mât à partir de ${CFG.prix_choix} €. Les contreparties s'additionnent d'un palier à l'autre.</p>
    <div class="tiers">${T}</div>
    <h2>${esc(L.titre)}</h2><p class="sub">${esc(L.regle)} Tirage ${esc(L.date)}.</p><ul class="lots">${L.lots.map(l => `<li><b>${l.nb} ×</b> ${esc(l.nom)}</li>`).join('')}</ul>
    <p class="fine">${esc(L.mentions)} Si le don ouvre droit à une réduction d'impôt, la valeur des contreparties doit rester faible (25 % du don au plus, dans la limite d'un plafond annuel) : à valider avec l'expert-comptable.</p>
    <button class="go" type="button" id="tiersGo">Faire un don</button>`, b => b.querySelector('#tiersGo').onclick = () => { closeDlg(); startDon(); });
}
function persoCard(P, compact) {
  const photos = (P.photos || []).filter(p => !(p && p.generique));   // un visuel générique ne remplace pas les initiales
  const img = photos[0] ? `<img src="${esc(typeof photos[0] === 'string' ? photos[0] : photos[0].src)}" alt="">` : esc((P.prenom[0] || '') + (P.nom[0] || ''));
  const lien = P.lien ? `<p><b>Son lien avec Initiatives-Cœur :</b> ${esc(P.lien)}</p>` : `<p><span class="draft">À compléter</span> Son lien avec Initiatives-Cœur.</p>`;
  return `<div class="top"><div class="avatar" style="background:#ce111e">${img}</div><div><small>${P.categorie ? esc(P.categorie) + ' du projet' : 'Personnalité du projet'}</small><h3>${esc(P.prenom)} ${esc(P.nom)}</h3><p>${esc(P.titre)}</p></div></div>
    ${compact ? '' : photoStrip(P)}<p>${esc(P.bio)}</p>${lien}${compact ? `<button class="btn small" type="button" onclick="window.__openPerso(${PERS.indexOf(P)})">Voir sa fiche</button>` : ''}`;
}
function photoStrip(P) {
  const ph = (P.photos || []).map(p => typeof p === 'string' ? { src: p } : p);
  if (!ph.length) return `<div class="photos"><figure><div class="ph"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-8 8"/></svg>Photos à ajouter<br><small>dossier personnalites/ + data/personnalites.json</small></div></figure></div>`;
  return `<div class="photos">${ph.map(p => `<figure><img src="${esc(p.src)}" alt="${esc(P.prenom + ' ' + P.nom)}" loading="lazy">${p.credit ? `<figcaption>${p.generique ? '' : '© '}${esc(p.credit)}</figcaption>` : ''}</figure>`).join('')}</div>`;
}
const PALCOL = ['#2b5a87', '#2f7d6d', '#b8323a', '#9a6a12', '#ce111e'];
function openDonor(o) {
  if (o.perso >= 0) return openPerso(o.perso);
  const inCk = isCk(o), h = inCk ? 0 : hOf(rowS(dec(o.slot).row)), k = o.e >= 0 ? ENF.enfants[o.e] : null;
  const pal = CFG.afficher_palier && o.pal >= 0 ? CTP.paliers[o.pal] : null;
  const ville = o.v >= 0 ? VILLES[o.v] : '', dep = o.v >= 0 ? DEPS[o.v] : null;
  const av = o.ph ? `<img src="${esc(o.ph)}" alt="" ${o.phDemo ? 'title="Photo fictive (démo)"' : ''}>` : esc((o.p[0] || '') + (o.n[0] || ''));
  const voisins = o.v >= 0 ? D.filter(x => x.v === o.v && x !== o).length : 0;
  const html = `<div class="dcard">
    <div class="top"><div class="avatar big" style="background:${PALCOL[o.pal] || '#2b5a87'}">${av}</div>
      <div><h3>${esc(o.p)} ${esc(o.n)}</h3><p>${ville ? esc(ville) + (dep ? ' · ' + esc(dep[1]) : '') : 'Ville non indiquée'}</p>
      <div class="where">${pal ? `<span class="pill gold">${esc(pal.nom)}</span>` : ''}<span class="pill">Inscrit le ${fdate(o.d)}</span>${o.local ? '<span class="pill red">Nouveau</span>' : ''}</div></div></div>
    ${o.b ? `<p class="bio">${esc(o.b)}</p>` : ''}
    ${o.m ? `<blockquote class="quote">« ${esc(o.m)} »<small>${o.local ? 'En attente de validation' : 'Son message'}</small></blockquote>` : ''}
    ${inCk ? `<div class="place"><small>Sa place dans le cockpit</small><b>${ckLabel(o.ck)}</b><span>sous les yeux de Violette, pendant un an de courses</span></div>`
      : `<div class="place"><small>Sa place sur le mât</small><b>${slotLabel(o.slot)}</b><span>${fmtM(h)} au-dessus du pont</span></div>`}
    <div class="voybox">${voyBlock(o, !!o.local)}</div>
    ${k ? `<div class="kid"><small>Son don participe à sauver</small>${kidCard(k, true)}</div>` : ''}
    ${filleuls(o).length ? `<p class="refline">A fait embarquer <strong>${plural(filleuls(o).length, 'nom', 'noms')}</strong> : ${filleuls(o).slice(0, 10).map(x => donLink(x, x.p + ' ' + x.n)).join(', ')}${filleuls(o).length > 10 ? '…' : ''}.</p>` : ''}
    <div class="actions">
      <button class="btn primary" type="button" data-a="mat">${inCk ? 'Voir dans le cockpit' : 'Voir sur le mât'}</button>
      ${k ? `<button class="btn" type="button" data-a="kid">L'enfant aidé : ${esc(k.prenom)}</button>` : ''}
      <button class="btn" type="button" data-a="map">${voisins ? `Carte des donateurs (${voisins + 1} ${esc(deVille(ville))})` : 'Carte des donateurs'}</button>
      <a class="btn" href="${esc(CFG.boutique_url || '#')}" target="_blank" rel="noopener">Boutique solidaire</a>
      <button class="btn" type="button" data-a="send">${o.local ? 'Partager mon don par e-mail' : 'Partager sa fiche'}</button>
      <button class="btn" type="button" data-a="soc">Image et vidéo pour les réseaux</button>
      <button class="btn" type="button" data-a="share">Copier le lien de sa fiche</button>
    </div>
    <p class="fine">La fiche ne montre que ce que le donateur a accepté de rendre public. Jamais de montant ni d'adresse.</p></div>`;
  openDlg('Fiche donateur', html, b => {
    b.querySelector('[data-a=mat]').onclick = () => { closeDlg(); travel(o); }; bindVoy(b.querySelector('.voybox'), o, !!o.local);
    const kb = b.querySelector('[data-a=kid]'); if (kb) kb.onclick = () => openKid(k);
    b.querySelector('[data-a=map]').onclick = () => openMap(o);
    b.querySelector('[data-a=send]').onclick = () => openShare(o.local ? 'mine' : 'donor', o);
    b.querySelector('[data-a=soc]').onclick = () => openSocial(o, !!o.local);
    const sb = b.querySelector('[data-a=share]');
    sb.onclick = async () => { const url = location.href.split('#')[0] + '#fiche-' + o.slug; try { await navigator.clipboard.writeText(url); sb.textContent = 'Lien copié'; } catch (e) { sb.textContent = url; } };
  });
}
window.__openDonor = i => openDonor(D[i]);
function openPerso(k) {
  const P = PERS[k], o = D.find(x => x.perso === k);
  openDlg(P.prenom + ' ' + P.nom, `<div class="pcard">${persoCard(P, false)}</div><button class="go" type="button" id="pGo">Voir son nom sur le mât</button>`, b => b.querySelector('#pGo').onclick = () => { closeDlg(); travel(o); });
}
window.__openPerso = openPerso;
function openKids() {
  const done = ENF.enfants.filter(k => k.finance >= 1).length, tot = ENF.anterieurs + done;
  const head = document.createElement('div'); head.className = 'stats';
  head.innerHTML = `<div class="stat"><b>${nf(tot)}</b><span>enfants opérés avec Initiatives-Cœur</span></div><div class="stat"><b>${done}</b><span>financés grâce au mât</span></div><div class="stat"><b>${nf(ENF.cout)} €</b><span>pour sauver un enfant (voyage, opération, séjour)</span></div>`;
  const two = document.createElement('div'); two.className = 'two';
  const camp = {}; ENF.enfants.filter(k => k.finance >= 1).forEach(k => camp[k.iso] = (camp[k.iso] || 0) + 1);
  const rows = Object.entries(ENF.histo).map(([id, [nm, n]]) => [nm, n + (camp[id] || 0)]).sort((a, b) => b[1] - a[1]);
  const ol = document.createElement('ol'); ol.className = 'top'; const max = rows[0][1];
  rows.slice(0, 12).forEach(([nm, n]) => { const li = document.createElement('li'); li.innerHTML = `<b>${esc(nm)}</b><span>${n}</span><i style="width:${Math.round(n / max * 100)}%"></i>`; ol.appendChild(li); });
  two.append(kidsMiniMap(null), ol);
  const h = document.createElement('h2'); h.textContent = 'Les enfants du mât';
  const grid = document.createElement('div'); grid.className = 'kids';
  ENF.enfants.forEach(k => { const d = document.createElement('div'); d.className = 'kid'; d.innerHTML = kidCard(k, true) + `<small>${plural(k.donateurs, 'donateur', 'donateurs')}</small>`; d.onclick = () => openKid(k); grid.appendChild(d); });
  const note = document.createElement('p'); note.className = 'fine'; note.textContent = ENF.note + ' Les 550 enfants opérés avant la campagne sont comptés par défaut ; répartition par pays illustrative. ● rouge : avant la campagne · ● vert : grâce au mât.';
  openDlg('Enfants sauvés', [head, two, h, grid, note]);
}
function openKid(k) {
  const donors = D.filter(o => o.e === ENF.enfants.indexOf(k)).sort((a, b) => (a.d || '').localeCompare(b.d || '') || a.i - b.i);
  const map = kidsMiniMap(k);
  const card = document.createElement('div'); card.className = 'kid'; card.innerHTML = kidCard(k, false);
  const ph = document.createElement('div'); ph.className = 'photos';
  ph.innerHTML = k.photo ? `<figure><img src="${esc(k.photo)}" alt="Portrait de ${esc(k.prenom)}" style="object-position:${kPos(k)}"><figcaption>${k.photo_illustration ? 'Illustration · enfant fictif (démo)' : k.photo_demo ? 'Photo d\'un enfant opéré grâce à Mécénat Chirurgie Cardiaque · prénom et histoire fictifs (démo)' : 'Photo Mécénat Chirurgie Cardiaque, avec l\'accord de la famille'}</figcaption></figure>`
    : `<figure><div class="ph"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-8 8"/></svg>Photo transmise par Mécénat Chirurgie Cardiaque<br>avec l'accord de la famille</div></figure>`;
  const info = document.createElement('div'); info.className = 'recap';
  const st = k.statut, inFr = ['en-france', 'convalescence', 'rentree'].includes(st), op = ['convalescence', 'rentree'].includes(st);
  const acc2 = k.accueil ? `, famille d'accueil à ${k.accueil}` : '';
  info.innerHTML = [['Pays', `${k.pays} (${k.ville})`], ['Pathologie', k.patho],
    ['Séjour en France', k.arrivee ? (inFr ? `depuis le ${fdate(k.arrivee)}` : `arrivée prévue le ${fdate(k.arrivee)}`) + acc2 : 'date à fixer'],
    ['Opération', k.operation ? (op ? '' : 'prévue le ') + fdate(k.operation) + (k.hopital ? ' à ' + k.hopital : '') : 'date à fixer'],
    ['Retour', k.retour ? (st === 'rentree' ? '' : 'prévu le ') + fdate(k.retour) : 'date à fixer'], ['Financement', `${Math.round(k.finance * 100)} % de ${nf(ENF.cout)} €`]]
    .map(([a, b]) => `<div><span>${a}</span><span>${esc(b)}</span></div>`).join('');
  const who = document.createElement('div'); who.className = 'who'; const N0 = 48;
  const drawWho = all => who.innerHTML = `<h3>Ils ont permis de ${acc(k, 'le', 'la')} sauver</h3><p><strong>${plural(donors.length, 'donateur', 'donateurs')}</strong> ${donors.length > 1 ? 'ont' : 'a'} contribué : `
    + (all ? donors : donors.slice(0, N0)).map(o => donLink(o)).join(', ')
    + (!all && donors.length > N0 ? ` … <button class="lk" type="button">voir les ${donors.length}</button>` : '') + `</p><p class="fine">Touche un prénom pour ouvrir la fiche du donateur et retrouver sa place sur le bateau.</p>`;
  drawWho(false); who.addEventListener('click', e => { if (e.target.closest('.lk')) drawWho(true); });
  const team = teamBlock(k);
  const note = document.createElement('p'); note.className = 'fine'; note.textContent = 'Fiche fictive. Les vraies fiches seront publiées avec l\'accord des familles et de Mécénat Chirurgie Cardiaque, sans donnée médicale détaillée.';
  const two = document.createElement('div'); two.className = 'two kidtwo'; const L = document.createElement('div'), R = document.createElement('div');
  L.style.display = R.style.display = 'grid'; L.style.gap = R.style.gap = '12px'; L.append(ph, map); R.append(card, info); two.append(L, R);
  const shr = document.createElement('div'); shr.className = 'actions'; shr.innerHTML = `<button class="btn primary" type="button">Partager l'histoire de ${esc(k.prenom)}</button><button class="btn" type="button">Mettre mon nom sur le bateau</button>`;
  shr.children[0].onclick = () => openShare('kid', k); shr.children[1].onclick = () => { closeDlg(); if (app.dataset.view === 'landing') leaveLanding(startDon); else startDon(); };
  openDlg(`${k.prenom}, ${ageTxt(k)}`, [two, newsBlock(k), team, who, shr, note].filter(Boolean));
}

openDonor = dlgNav(openDonor); openPerso = dlgNav(openPerso); openKid = dlgNav(openKid); openKids = dlgNav(openKids); openKidsMap = dlgNav(openKidsMap);
openSoignant = dlgNav(openSoignant); openShare = dlgNav(openShare); openMap = dlgNav(openMap); openMessages = dlgNav(openMessages); openTiers = dlgNav(openTiers);

/* =====================================================================  parcours de don */
const DS = { step: 1, amt: 15, slot: -1, ck: -1, zone: 'mat', p: '', n: '', ville: '', msg: '', ok: false };
const palierOf = m => { let k = 0; CTP.paliers.forEach((p, i) => { if (m >= p.min) k = i; }); return k; };
const autoOrder = (() => { const a = []; for (let r = 1; r <= NR; r++) for (const f of [0, 1]) for (let c = 0; c < NC; c++) a.push(enc(f, r, c)); return a; })();
const nextAuto = () => autoOrder.find(sl => owner[sl] < 0) ?? -1;
function startDon() {
  if (ck.on && DS.zone !== 'ck') { spotCk = -1; leaveCockpit(); }
  token++; spotSlot = -1; $('spot').classList.remove('show'); hideTip(); closeDlg(); audioInit();
  setView('don'); gotoStep(1);
  if (!$('villesList').children.length) $('villesList').innerHTML = VILLES.map(v => `<option value="${esc(v)}">`).join('');
}
$('btnDon').onclick = startDon; $('btnDon2').onclick = startDon;
$('donBack').onclick = () => { if (DS.step > 1) gotoStep(DS.step - 1); else { liveOff(); setPick(false); setView('home'); spotSlot = -1; spotCk = -1; $('spot').classList.remove('show', 'pick'); if (ck.on) leaveCockpit(); } };
function gotoStep(n) {
  DS.step = n; document.querySelectorAll('.dstep').forEach(d => d.classList.toggle('on', +d.dataset.step === n));
  $('steps').innerHTML = [1, 2, 3, 4].map(i => `<span class="${i <= n ? 'on' : ''}"></span>`).join('');
  setPick(n === 2 && (DS.zone === 'ck' || DS.amt >= CFG.prix_choix));
  if (n === 2) $('placeTitle').textContent = DS.zone === 'ck' ? 'Ta place dans le cockpit' : 'Ta place sur le mât';
  if (n === 1) renderAmounts();
  if (n === 2) renderPlace();
  if (n === 3) { if (!$('dPrenom').value && $('prenom').value) $('dPrenom').value = $('prenom').value; if (!$('dNom').value && $('nom').value) $('dNom').value = $('nom').value; drawSticker(); checkInfo(); }
  if (n === 2 && DS.zone !== 'ck' && ck.on) { spotCk = -1; $('spot').classList.remove('show'); nav.s = nav.ts = 6; nav.th = nav.tth = 0; nav.d = nav.td = D0; leaveCockpit(); }
  if (n === 4) renderRecap();
  liveStep(n);
  $('panel').scrollTop = 0;
}
document.querySelectorAll('[data-next]').forEach(b => b.onclick = () => gotoStep(DS.step + 1));
const PCK = () => CFG.prix_cockpit || 30;
function renderZone() {
  $('zone').innerHTML = `<button type="button" data-z="mat" class="${DS.zone === 'mat' ? 'on' : ''}"><b>Sur le mât</b><span>dès ${CFG.prix_auto} € · ${nf(freeCount())} places · peut-être dans les vidéos de Violette</span></button>
    <button type="button" data-z="ck" class="${DS.zone === 'ck' ? 'on' : ''}"><b>Dans le cockpit</b><span>dès ${PCK()} € · sous les yeux de Violette, souvent dans ses vidéos du bord · ${nf(ckOwner.filter(i => i < 0).length)} places</span></button>`;
  $('zone').querySelectorAll('button').forEach(b => b.onclick = () => { DS.zone = b.dataset.z; if (DS.zone === 'ck' && DS.amt < PCK()) DS.amt = PCK(); DS.slot = -1; DS.ck = -1; ckSel = -1; renderAmounts(); });
}
function renderAmounts() {
  renderZone(); const min = DS.zone === 'ck' ? PCK() : CFG.prix_auto;
  $('amounts').innerHTML = CFG.montants.map(m => `<button type="button" data-m="${m}" class="${DS.amt === m ? 'on' : ''}" ${m < min ? 'disabled' : ''}>${m} €</button>`).join('');
  $('amounts').querySelectorAll('button').forEach(b => b.onclick = () => { DS.amt = +b.dataset.m; $('amtOther').value = ''; renderAmounts(); });
  const P = CTP.paliers[palierOf(DS.amt)];
  $('tier').innerHTML = `<b>Palier <em>${esc(P.nom)}</em></b><span>${esc(P.accroche)}</span><ul>${P.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul><button class="chip blue" type="button" id="seeTiers">Tous les paliers et le tirage au sort</button>`;
  $('seeTiers').onclick = openTiers;
  const k = ENF.enfants.find(e => e.finance < 1) || ENF.enfants[ENF.enfants.length - 1];
  $('impact').innerHTML = `${nf(ENF.cout)} € permettent de sauver un enfant. Ton don de <strong>${DS.amt} €</strong> rejoint ceux qui financent l'opération de <strong><a class="dn" href="#" id="impactKid" title="Voir la fiche de ${esc(k.prenom)}">${esc(k.prenom)}, ${ageTxt(k)}</a> (${esc(k.pays)})</strong>, déjà financée à ${Math.round(k.finance * 100)} %.`;
  $('impactKid').onclick = e => { e.preventDefault(); openKid(k); };
}
$('amtOther').addEventListener('input', e => { const v = parseInt(e.target.value.replace(/\D/g, ''), 10); if (v >= (DS.zone === 'ck' ? PCK() : CFG.prix_auto)) { DS.amt = v; renderAmounts(); $('amtOther').value = v; } });
function setPick(on) { if (pickMode === on) { drawCk(); return; } pickMode = on; stage.classList.toggle('picking', on); $('pickbar').hidden = !on; redrawAll(); drawCk(); }
function renderPlace() {
  const box = $('placeBox'), q = $('quick');
  if (DS.zone === 'ck') {
    if (DS.ck >= 0 && ckOwner[DS.ck] >= 0) DS.ck = -1;
    const nbN = DS.ck >= 0 ? ckNeighbors(DS.ck).filter(([, w]) => w.startsWith('à ')).map(([i]) => D[i].p + ' ' + D[i].n) : [];
    box.innerHTML = DS.ck >= 0 ? `<div class="place"><small>Ta place</small><b>${ckLabel(DS.ck)}</b><span>Ton nom dessine un morceau du portrait de ${esc(ckKid(DS.ck))}, sur la paroi ${CKC[DS.ck][0] === 0 ? 'bâbord' : 'tribord'} du cockpit, sous les yeux de Violette${nbN.length ? ' · à côté de ' + esc(nbN.join(' et ')) : ''}</span>${stkPickLine(stkCk[DS.ck])}</div>`
      : `<div class="place"><small>Comme dans un avion</small><b>Touche une place libre</b><span>Les places du cockpit dessinent deux portraits d'enfants : chaque nom en est un morceau. Les cases vertes sont libres. Fais glisser pour passer d'un portrait à l'autre, zoome pour lire les noms.</span></div>`;
    q.innerHTML = ''; const frees = [...Array(CK.n).keys()].filter(c => ckOwner[c] < 0);
    const dist = (c, [fx, fy]) => { const q = CKC[c]; return Math.hypot((q[1] + q[3]) / 2 - fx, (q[2] + q[4]) / 2 - fy); };
    TYPO_KIDS.forEach((K, s) => { const e = ENF.enfants.find(x => x.num === K.num), f = ckFace(s), fr = frees.filter(c => CKC[c][0] === s);
      if (fr.length) q.append(chip(`Sur le visage de ${e ? e.prenom : 'l\'enfant'}`, 'blue', () => selectCk(fr.sort((a, b) => dist(a, f) - dist(b, f))[0]))); });
    q.append( chip('Embarquer au plus vite', 'blue', () => selectCk(fastest('ck'))), chip('Au hasard', 'blue', () => selectCk(frees[Math.floor(Math.random() * frees.length)])), chip('Plutôt le mât', 'perso', () => { DS.zone = 'mat'; DS.ck = -1; ckSel = -1; drawCk(); gotoStep(1); }));
    if (!ck.on) enterCockpit(ckEntry());
    $('placeNext').disabled = DS.ck < 0; return;
  }
  if (DS.amt < CFG.prix_choix) {
    const sl = nextAuto(); DS.slot = sl; const { row } = dec(sl);
    box.innerHTML = `<div class="place"><small>Place attribuée automatiquement</small><b>${slotLabel(sl)}</b><span>${fmtM(hOf(rowS(row)))} au-dessus du pont : la prochaine place libre en partant du pied du mât.</span>${stkPickLine(stkSlot[sl])}</div>`;
    q.innerHTML = ''; q.append(chip(`Choisir ma place (dès ${CFG.prix_choix} €)`, 'perso', () => { DS.amt = CFG.prix_choix; DS.slot = -1; gotoStep(2); }));
    showSlot(sl, true); $('placeNext').disabled = false; return;
  }
  if (DS.slot >= 0 && owner[DS.slot] >= 0) DS.slot = -1;
  box.innerHTML = DS.slot >= 0 ? (() => { const { row } = dec(DS.slot); const nb = [0, 1, 2].filter(c => c !== dec(DS.slot).col).map(c => owner[enc(dec(DS.slot).f, row, c)]).filter(i => i >= 0).map(i => D[i].p + ' ' + D[i].n);
      return `<div class="place"><small>Ta place</small><b>${slotLabel(DS.slot)}</b><span>${fmtM(hOf(rowS(row)))} au-dessus du pont${nb.length ? ' · à côté de ' + esc(nb.join(' et ')) : ''}</span>${stkPickLine(stkSlot[DS.slot])}</div>`; })()
    : `<div class="place"><small>Comme dans un avion</small><b>Touche une place libre</b><span>Les cases vertes sont libres. Fais glisser pour monter, tourne pour passer de l'autre côté.</span></div>`;
  q.innerHTML = '';
  const freeNear = (s, f) => { let best = -1, bd = 1e9; for (let sl = 0; sl < NS; sl++) { if (owner[sl] >= 0) continue; const d = dec(sl); if (f != null && d.f !== f) continue; const dd = Math.abs(rowS(d.row) - s); if (dd < bd) { bd = dd; best = sl; } } return best; };
  q.append(chip('Embarquer au plus vite', 'blue', () => selectSlot(fastest('mat'))), chip('Tout en haut', 'blue', () => selectSlot(freeNear(30))), chip('À mi-hauteur', 'blue', () => selectSlot(freeNear(14.5 / MAT.A[1]))),
    chip('Au hasard', 'blue', () => { let sl; do { sl = Math.floor(Math.random() * NS); } while (owner[sl] >= 0); selectSlot(sl); }));
  PERS.forEach((P, k) => { const o = D.find(x => x.perso === k); q.append(chip('Près de ' + esc(P.prenom + ' ' + P.nom), 'perso', () => selectSlot(freeNear(rowS(dec(o.slot).row), 0)))); });
  $('placeNext').disabled = DS.slot < 0;
}
function showSlot(sl, pick) { if (ck.on) { spotCk = -1; leaveCockpit().then(ok => { if (ok) showSlot(sl, pick); }); return; } const { f, row } = dec(sl); spotSlot = sl; spotWhole = false; $('spot').classList.add('show'); $('spot').classList.toggle('pick', !!pick);
  $('spotTxt').textContent = 'Ta place · ' + fmtM(hOf(rowS(row))); const my = ++token; glideTo(rowS(row), f === 0 ? 0 : Math.PI, closeD(), my); }
function selectSlot(sl) { if (sl < 0 || owner[sl] >= 0) return; DS.slot = sl; showSlot(sl, true); renderPlace(); }
function drawSticker() {
  const cv = $('sticker'), ctx = cv.getContext('2d'), W = cv.width, H = cv.height;
  ctx.fillStyle = '#fafaf7'; ctx.fillRect(0, 0, W, H);
  const p = $('dPrenom').value.trim() || 'Prénom', n = $('dNom').value.trim() || 'Nom';
  const sl = DS.slot >= 0 ? DS.slot : nextAuto(), s = rowS(dec(sl).row), inCk = DS.zone === 'ck', cellW = inCk ? (DS.ck >= 0 ? CKC[DS.ck][3] - CKC[DS.ck][1] : CK.cw) * CKS : zoneW(s) / 3, rowH = inCk ? (DS.ck >= 0 ? ckCellH(DS.ck) : CK.lh * CKS) : PITCH;
  const scale = W * 0.8 / cellW, rowPx = Math.min(rowH * scale, H * 0.72);              // échelle : la case occupe 80 % de l'aperçu
  ctx.strokeStyle = '#c9ccd1'; ctx.setLineDash([8, 6]); ctx.lineWidth = 2; ctx.strokeRect(W * .1, H / 2 - rowPx / 2, W * .8, rowPx); ctx.setLineDash([]);
  const fit = fitName(ctx, { p, n }, W * .8 - rowPx * .35, rowPx, false);
  ctx.fillStyle = '#13294b'; ctx.font = `600 ${fit.size}px ${STICK_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (fit.lines.length === 1) ctx.fillText(fit.lines[0], W / 2, H / 2 + fit.size * .05);
  else { ctx.fillText(fit.lines[0], W / 2, H / 2 - fit.size * .52); ctx.fillText(fit.lines[1], W / 2, H / 2 + fit.size * .55); }
  ctx.fillStyle = '#6b7a8c'; ctx.font = '600 20px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(`${inCk ? 'Cockpit · ' : ''}Taille réelle : ${(cellW * 100).toFixed(1).replace('.', ',')} × ${(rowH * 100).toFixed(1).replace('.', ',')} cm · lettres ≈ ${(fit.size / scale * 100 * 0.7).toFixed(1).replace('.', ',')} cm`, 12, H - 12);
}
['dPrenom', 'dNom'].forEach(id => $(id).addEventListener('input', () => { drawSticker(); checkInfo(); liveType(); }));
$('dMsg').addEventListener('input', e => { $('dCount').textContent = `${e.target.value.length} / ${CFG.message_max}`; });
$('dOk').addEventListener('change', checkInfo);
$('dPhoto').addEventListener('change', e => {            // photo réduite à 320 px, gardée dans ce navigateur (prototype)
  const f = e.target.files && e.target.files[0]; if (!f) return;
  const img = new Image(); img.onload = () => { const k = 320 / Math.max(img.width, img.height), cv = document.createElement('canvas');
    cv.width = Math.round(img.width * Math.min(1, k)); cv.height = Math.round(img.height * Math.min(1, k)); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    DS.photo = cv.toDataURL('image/jpeg', 0.82); $('dPhotoPrev').src = DS.photo; $('dPhotoPrev').hidden = false; URL.revokeObjectURL(img.src); };
  img.onerror = () => { $('dPhotoPrev').hidden = true; DS.photo = ''; $('dPhotoMsg').hidden = false; };
  $('dPhotoMsg').hidden = true; img.src = URL.createObjectURL(f);
}); $('dVille').addEventListener('input', checkInfo);
function checkInfo() { $('infoNext').disabled = !($('dPrenom').value.trim() && $('dNom').value.trim() && $('dOk').checked); }
function renderRecap() {
  DS.p = $('dPrenom').value.trim(); DS.n = $('dNom').value.trim(); DS.ville = $('dVille').value.trim(); DS.msg = $('dMsg').value.trim();
  const sl = DS.slot >= 0 ? DS.slot : nextAuto(), P = CTP.paliers[palierOf(DS.amt)];
  const inCk = DS.zone === 'ck' && DS.ck >= 0;
  $('recap').innerHTML = [['Don', `${DS.amt} € · palier ${P.nom}`], [inCk ? 'Dans le cockpit' : 'Sur le mât', `${DS.p} ${DS.n}`], ['Place', inCk ? ckLabel(DS.ck) : `${slotLabel(sl)} · ${fmtM(hOf(rowS(dec(sl).row)))}`],
    ['Ville', DS.ville || '—'], ['Message', DS.msg || '—']].map(([a, b]) => `<div><span>${a}</span><span>${esc(b)}</span></div>`).join('');
  $('pay').textContent = `Payer ${DS.amt} € en toute sécurité`;
  $('payNote').textContent = CFG.don_url ? 'Tu vas être redirigé vers la page de dons sécurisée d\'Initiatives-Cœur. Ta place est réservée pendant ' + CFG.reservation_minutes + ' minutes.'
    : 'Prototype : le paiement n\'est pas encore branché au système de dons d\'Initiatives-Cœur. Le bouton simule un don accepté (enregistré seulement dans ce navigateur).';
}
$('pay').onclick = async () => {
  const inCk = DS.zone === 'ck' && DS.ck >= 0 && ckOwner[DS.ck] < 0, sl = inCk ? -1 : DS.slot >= 0 && owner[DS.slot] < 0 ? DS.slot : nextAuto(), ref = 'MAT-' + Date.now().toString(36).toUpperCase();
  if (CFG.don_url) {
    const u = CFG.don_url.replace('{montant}', DS.amt).replace('{ref}', ref);
    const q = new URLSearchParams({ emplacement: inCk ? ckLabel(DS.ck) : slotLabel(sl), zone: inCk ? 'cockpit' : 'mat', place: inCk ? DS.ck : sl, prenom: DS.p, nom: DS.n, ville: DS.ville, message: DS.msg, nouvelles: $('dNews').checked ? '1' : '0' });
    location.href = u + (u.includes('?') ? '&' : '?') + q.toString(); return;
  }
  const vi = VILLES.findIndex(v => norm(v) === norm(DS.ville));
  const kid = ENF.enfants.findIndex(e => e.finance < 1);
  const pub = $('dPub').checked;
  const o = { slot: sl, p: DS.p, n: DS.n, v: vi, pal: palierOf(DS.amt), m: DS.msg, perso: -1, d: new Date().toISOString().slice(0, 10), e: kid >= 0 ? kid : ENF.enfants.length - 1, local: true, amt: DS.amt, ck: inCk ? DS.ck : -1, i: D.length, r: PAR ? PAR.i : -1,
              b: pub ? $('dBio').value.trim() : '', ph: pub ? DS.photo || '' : '', news: $('dNews').checked };
  liveOff(); D.push(o); occupy(o); reindex();
  try { const saved = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); saved.push(o); localStorage.setItem(LOCAL_KEY, JSON.stringify(saved)); } catch (e) {}
  setPick(false); if (sl >= 0) redrawSlot(sl); DS.ck = -1; ckSel = -1; drawCk(); renderStats(); $('dPrenom').value = $('dNom').value = $('dMsg').value = $('dBio').value = ''; $('dOk').checked = false; DS.photo = ''; $('dPhotoPrev').hidden = true;
  travel(o);
};

/* =====================================================================  démarrage */
function renderLanding() {
  $('lStats').innerHTML = `<div><b>${nf(D.length)}</b><span>noms déjà à bord</span></div><div><b>${nf(ENF.anterieurs + NKIDS_DONE)}</b><span>enfants opérés avec Initiatives-Cœur</span></div><div><b>≈ 45 000 km</b><span>autour du monde au Vendée Globe</span></div>`;
  $('lExploreTxt').textContent = `les ${nf(D.length)} noms déjà à bord, les enfants qu'ils aident, la carte du monde`;
  const mine = D.filter(o => o.local).slice(-1)[0], lm = $('lMine');
  if (lm) { lm.hidden = !mine; if (mine) { lm.innerHTML = `${mine.ph ? `<img src="${esc(mine.ph)}" alt="">` : ''}<span>Bon retour${mine.p ? `, <b>${esc(mine.p)}</b>` : ''} : ma fiche</span>`; lm.onclick = () => leaveLanding(() => openDonor(mine)); } }
  const li = $('lInvite'); if (PAR) { li.innerHTML = `<svg viewBox="0 0 32 30"><path d="M16 29 3 16C-1 12 0 4 7 2c4-1 7 1 9 4 2-3 5-5 9-4 7 2 8 10 4 14Z"/></svg><span><b>${esc(PAR.p)} ${esc(PAR.n)}</b> a mis son nom sur le bateau et t'invite à embarquer.</span>`; li.hidden = false; }
}
function showLanding() { closeDlg(); renderLanding(); setView('landing'); landingSpin = true; spotSlot = -1; $('spot').classList.remove('show'); $('alti').classList.remove('armed'); dirty = true; introLoop(); }
function leaveLanding(to) { landingSpin = false; nav.cy = nav.el = undefined; stopAuto(); token++; spotSlot = -1; spotCk = -1; $('spot').classList.remove('show'); nav.tth = 0; nav.ts = 1.3; nav.td = D0; setView('home');
  const tk = token; if (to) to(); if (ck.on && token === tk) { nav.s = nav.ts; nav.th = nav.tth; nav.d = nav.td; leaveCockpit(); } }
// intro : plan large sur le bateau qui navigue, puis un cycle : un nom à bâbord, un nom du portrait bâbord du cockpit,
// un nom à tribord (en passant par l'arrière du foc), un nom du portrait tribord ; et on recommence avec d'autres noms
/* ouverture (4,2 s) : le bateau en plan large, puis on fond sur le mât en tournant un peu, jusqu'à un nom. Le même mouvement existe en film
   (assets/ouverture-*.mp4, fabriqué par outils-scan/ouverture.py) : il joue pendant que la 3D se charge, et la 3D prend la suite sur la même vue. */
const OUV_MS = 4200, OUV_NOM = (() => {             // le nom d'arrivée : colonne du milieu, là où le mât est le plus rempli (entre 4 et 16 m)
  const plein = new Int16Array(NR + 12), noms = D.filter(o => o.slot >= 0 && !o.local && !isCk(o) && dec(o.slot).f === 0); for (const o of noms) plein[dec(o.slot).row]++;
  let b = null, m = -1; for (const o of noms) { const { row, col } = dec(o.slot), h = rowS(row), l = o.p.length + o.n.length; if (o.perso >= 0 || col !== 1 || h < 4 || h > 16 || l > 16) continue;
    let q = 0; for (let k = -6; k <= 6; k++) q += (plein[row + k] || 0) * (7 - Math.abs(k)); if (q > m) { m = q; b = o; } }
  return b; })();
function poseOuverture(x) {                            // x de 0 à 1 ; déjà en mouvement au départ, arrivée en douceur
  const m = isMobile(), sT = OUV_NOM ? rowS(dec(OUV_NOM.slot).row) : 9.5, e = 0.4 * (x * x * x - 2 * x * x + x) + 3 * x * x - 2 * x * x * x, u = Math.min(1, e * 1.12), t = u * u * (3 - 2 * u);
  return { s: lerp(12, sT, t), th: 0.95 * Math.pow(1 - e, 1.15), d: Math.exp(lerp(Math.log(m ? 46 : 44), Math.log(m ? 0.5 : 0.72), e)) };
}
const poserOuverture = x => { const q = poseOuverture(x); nav.cy = 12; nav.el = -0.15; nav.s = nav.ts = q.s; nav.th = nav.tth = q.th; nav.d = nav.td = q.d; dirty = true; };
const ouverture3D = my => new Promise(res => { const t0 = performance.now(); nav.auto = true; (function st(now) { if (my !== token) return res(false); const x = clamp((now - t0) / OUV_MS, 0, 1); poserOuverture(x);
  if (x >= 1) { nav.auto = false; return res(true); } requestAnimationFrame(st); })(t0); });
let filmVu = false;                                    // vrai si le film a déjà amené le visiteur devant le nom
async function introLoop(go = -1) {
  const my = ++token, WIDE = isMobile() ? 46 : 44, TAU = Math.PI * 2;
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const mastPool = [0, 1].map(f => D.filter(o => o.perso < 0 && !o.local && o.slot >= 0 && !isCk(o) && dec(o.slot).f === f));
  const ckPool = [0, 1].map(k => { const a = []; for (let c = 0; c < CK.n; c++) { const i = ckOwner[c]; if (i >= 0 && CKC[c][0] === k && D[i].perso < 0 && !D[i].local) a.push(c); } return a; });
  const live = () => my === token && landingSpin && app.dataset.view === 'landing';
  const near = (th, ref) => th + TAU * Math.round((ref - th) / TAU);      // même angle, au tour le plus proche de ref
  const label = o => `${o.p} ${o.n}${o.v >= 0 ? ' · ' + VILLES[o.v] : ''}`;
  const hold = async () => { await sleep(3400); $('spot').classList.remove('show'); spotSlot = -1; spotCk = -1; dirty = true; return live(); };
  if (go >= 0) loadPano(); const chap = k => document.querySelectorAll('#chap button').forEach((b, i) => b.setAttribute('aria-pressed', i === k)); chap(Math.max(0, go));
  nav.cy = 12; nav.el = -0.15;                        // plan large : on vise la coque et les voiles, horizon dans le cadre
  const V = (x, y, z) => new THREE.Vector3(x, y, z); let ouvert = false;
  const montrer = o => { spotSlot = o.slot; spotWhole = false; $('spotTxt').textContent = label(o); $('spot').classList.add('show'); dirty = true; return hold(); };
  if (go < 0) { const vu = filmVu; filmVu = false; if (vu || reduce) poserOuverture(1); else if (!await ouverture3D(my) || !live()) return;
    if (OUV_NOM) { chap(1); ouvert = true; if (!await montrer(OUV_NOM)) return; } }
  if (go === 0) {                                     // « Le bateau » : tour au large, puis le cycle reprend
    if (ck.on) { if (!await leaveCockpitVia([{ p: V(6, 5, -18), t: V(0, 4, -3), u: WUP.clone(), f: BASE_FOV }], [12, 0.2, WIDE], 5200, my) || !live()) return; }
    else if (Math.cos(nav.th) < 0 && nav.d < 6) { if (!await flyKeys([...stbOut(0, nav.s, nav.th, nav.d), [7.5, 12, near(4.4, nav.th), WIDE]], my) || !live()) return; }
    else if (!await flyKeys([[0, nav.s, nav.th, nav.d], [4.5, 12, near(0.5, nav.th), WIDE]], my) || !live()) return;
    if (!await flyKeys([[0, nav.s, nav.th, nav.d], [9, 12, nav.th + 0.9, WIDE * 0.9]], my) || !live()) return;
  }
  async function mastName(f) {                        // un nom sur le mât, face f
    chap(1); const pool = mastPool[f]; if (!pool.length) return true;
    const o = pick(pool), { row } = dec(o.slot), sT = rowS(row), dT = closeD() * 1.1, thF = f === 0 ? 0 : Math.PI;
    if (ck.on) {                                      // on sort du cockpit par l'arrière du bateau
      if (f === 1) { if (!await leaveCockpitVia([STB_AFT], [sT, thF + STB_SLOT[0][0], STB_SLOT[0][1]], 4200, my) || !live()) return false;
        if (!await flyKeys(stbIn(0, sT, nav.th - STB_SLOT[0][0], dT), my) || !live()) return false; }
      else { const sM = clamp(sT, 6, 16);
        if (!await leaveCockpitVia([{ p: new THREE.Vector3(0, 6.5, -20), t: new THREE.Vector3(0, 3, -5), u: WUP.clone(), f: BASE_FOV }], [sM, -0.5, 16], 3800, my) || !live()) return false;
        if (!await flyKeys([[0, nav.s, nav.th, nav.d], [2.6, lerp(nav.s, sT, 0.6), -0.15, 6], [5.0, sT, 0, dT]], my) || !live()) return false; }
    } else if (f === 0) {                             // depuis le plan large, côté bâbord (loin du foc)
      const thW = near(0.55, nav.th), pres = Math.abs(nav.th - thW) < 1;
      if (!pres && (!await flyKeys([[0, nav.s, nav.th, nav.d], [2.6, 12, thW, Math.max(16, nav.d * 0.8)]], my) || !live())) return false;
      if (!await flyKeys([[0, nav.s, nav.th, nav.d], [4.2, sT, near(0, thW), dT]], my) || !live()) return false;
    } else {                                          // depuis le plan large, côté tribord : tour par l'arrière
      const thE = near(Math.PI, nav.th + 1);
      if (!await flyKeys([[0, nav.s, nav.th, nav.d], [3.4, lerp(nav.s, sT, 0.5), thE + STB_SLOT[0][0] + 0.3, 20], ...stbIn(6.2, sT, thE, dT)], my) || !live()) return false;
    }
    return montrer(o);
  }
  async function ckName(k) {                          // le portrait k du cockpit (0 = bâbord, 1 = tribord), puis un nom dessus
    if (loadPano()) await Promise.race([pano.loading, sleep(12000)]); if (!live()) return false; chap(2); const v = ckViewPanel(k);
    if (Math.cos(nav.th) < 0 && nav.d < 6) {          // depuis un nom de tribord : on ressort par l'arrière du foc
      if (!await flyKeys(stbOut(0, nav.s, nav.th, nav.d), my) || !live()) return false;
      if (!await enterCockpit(v, my, [STB_AFT], true) || !live()) return false;
    } else if (!await enterCockpit(v, my, null, true) || !live()) return false;
    await sleep(1600); if (!live()) return false;
    const pool = ckPool[k]; if (!pool.length) return true;
    const c = pick(pool), o = D[ckOwner[c]];
    ckTurn(ckViewCell(c, ckReadVis(c) * 0.5)); await sleep(1600); if (!live()) return false;
    spotCk = c; $('spotTxt').textContent = label(o); $('spot').classList.add('show'); dirty = true;
    return hold();
  }
  if (go === 2 && (!await ckName(0) || !await mastName(1) || !await ckName(1))) return;
  async function cabTour() { chap(3); if (!await enterCabin(cabStart(), my) || !live()) return false; await sleep(2600); if (!live()) return false;
    for (const i of [0, 3]) { ckTurn(cabView(CAB_PTS[i][2], CAB_PTS[i][1], 60)); await sleep(4200); if (!live()) return false; } return true; }
  if (go === 3 && !await cabTour()) return;
  while (live()) {
    const deja = ouvert; ouvert = false;
    if ((!deja && !await mastName(0)) || !await ckName(0) || !await mastName(1) || !await ckName(1) || (!isMobile() && !await cabTour())) return;
  }
}
document.querySelectorAll('#chap button').forEach((b, i) => b.onclick = () => { token++; stopAuto(); camOverride = null; landingSpin = true; spotSlot = spotCk = -1; $('spot').classList.remove('show'); setTimeout(() => introLoop(i), 30); });
$('lDon').onclick = () => leaveLanding(startDon);
$('lExplore').onclick = () => leaveLanding(() => { nav.ts = 6; });
$('lFind').onclick = () => leaveLanding(() => setTimeout(() => $('prenom').focus(), 50));
$('lTiers').onclick = () => openTiers();
$('lShare').onclick = () => openShare('site');
document.querySelector('.tag').addEventListener('click', () => { if (app.dataset.view !== 'don') showLanding(); });
$('gl').addEventListener('pointerdown', () => { if (landingSpin && app.dataset.view === 'landing') document.querySelectorAll('#chap button').forEach(b => b.setAttribute('aria-pressed', false)); if (landingSpin) { landingSpin = false; stopAuto(); token++; } });

renderStats();
function fromHash() {
  const h = decodeURIComponent(location.hash.slice(1)); if (!h) return;
  if (h === 'don') return startDon();
  if (h.startsWith('place-')) { const sl = +h.slice(6); if (sl >= 0 && sl < NS) { showSlot(sl, owner[sl] < 0); } return; }
  if (h.startsWith('fiche-')) { const o = bySlug.get(h.slice(6)); if (o) openDonor(o); return; }
  const o = bySlug.get(h); if (o) { $('prenom').value = o.p; $('nom').value = o.n; current = o; travel(o); }
}
addEventListener('hashchange', fromHash);
// contrôle au démarrage : on photographie le bateau seul en petit ; s'il sort noir (pilote graphique capricieux), on change d'éclairage jusqu'à une image correcte
const RENDU = { etape: 0, mesures: [] }, LOIN = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e5)];
function mesureRendu() {
  const S = 48, rt = new THREE.WebGLRenderTarget(S, S), cam = new THREE.PerspectiveCamera(40, 1, 0.05, 200), px = new Uint8Array(S * S * 4), vis = [], out = [];
  scene.traverse(o => { if (o === dome || o === sea.mesh || o === sea.spray) { vis.push([o, o.visible]); o.visible = false; } });
  const bg = scene.background; scene.background = null; setRig(0); rig.updateMatrixWorld(true); renderer.clippingPlanes = LOIN;
  for (const [P, T] of [[[30, 6, 4], [0, 9, 0]], [[1.7, 9, -0.9], [0.05, 9, -0.95]]]) {
    cam.position.set(...P).applyMatrix4(boat.matrixWorld); cam.lookAt(new THREE.Vector3(...T).applyMatrix4(boat.matrixWorld)); cam.updateMatrixWorld(true);
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.readRenderTargetPixels(rt, 0, 0, S, S, px);
    const m = []; for (let i = 0; i < px.length; i += 4) m.push(Math.max(px[i], px[i + 1], px[i + 2])); m.sort((a, b) => b - a); out.push(m[Math.floor(m.length * 0.06)]);
  }
  renderer.clippingPlanes = []; renderer.setRenderTarget(null); rt.dispose(); scene.background = bg; vis.forEach(([o, v]) => o.visible = v); RENDU.mesures.push(out.join('/')); return Math.min(...out);
}
function simplifier(garderEnv) {                       // matières simples, sans ambiance calculée : le rendu le plus sûr
  const cache = new Map(); scene.traverse(o => { if (!o.isMesh || !o.material || !o.material.isMeshStandardMaterial) return; const m = o.material; let n = cache.get(m);
    if (!n) { n = new THREE.MeshLambertMaterial({ map: m.map, color: m.color, side: m.side, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, vertexColors: m.vertexColors, polygonOffset: m.polygonOffset, polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits, depthWrite: m.depthWrite }); n.name = m.name; if (m.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey) { n.onBeforeCompile = m.onBeforeCompile; n.customProgramCacheKey = m.customProgramCacheKey; } cache.set(m, n); }
    o.material = n; if (o.userData.tile) o.userData.tile.mat = n; });
}
function controleRendu() {
  try {
    const f = +(new URLSearchParams(location.search).get('rendu') || 0), hemi = RENDU.hemi = new THREE.HemisphereLight(0xe6f0ff, 0x4d7388, 2.0);
    const etapes = [() => { renderer.shadowMap.enabled = false; sun.castShadow = false; scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => m.needsUpdate = true); }); }, () => { scene.environment = null; scene.add(hemi); }, () => simplifier()];
    while (RENDU.etape < 3 && (RENDU.etape < f || mesureRendu() < 45)) etapes[RENDU.etape++]();
    if (RENDU.etape) mesureRendu();
  } catch (e) { RENDU.mesures.push(String(e)); }
  app.dataset.rendu = RENDU.etape; console.info('rendu', RENDU.etape, RENDU.mesures.join(' '));
}
const HEURES = {      //        soleil/lune : couleur, force, hauteur ; ambiance ; mer ; scan ; lampe
  jour: { t: [0, 0], c: 0xfff0da, i: 2.45, el: null, env: 0.72, hemi: 0.35, fill: 0.35, sail: 1, amb: 1, mer: [1, 1, 1], sp: [1, .92, .78], scan: [1, 1, 1], lamp: 0, nom: 'Jour' },
  couchant: { t: [1, 0], c: 0xffa060, i: 2.1, el: 9, env: 0.85, hemi: 0.22, fill: 0.22, sail: 0.95, amb: 0.8, mer: [.52, .40, .42], sp: [1, .55, .26], scan: [.96, .80, .68], lamp: 0.2, nom: 'Couchant' },
  nuit: { t: [0, 1], c: 0x9fbcff, i: 0.75, el: 34, env: 2.0, hemi: 0.10, fill: 0.05, sail: 0.10, amb: 0.16, mer: [.055, .075, .115], sp: [.10, .13, .19], scan: [.66, .54, .45], lamp: 2.6, nom: 'Nuit' } };
function hauteurSoleil(d = new Date(), lat = 47.7, lon = -3.4) {      // degrés au-dessus de l'horizon à Lorient, le port d'attache
  const j = (d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5, B = 2 * Math.PI * (j - 81) / 365, dec = 23.45 * Math.sin(B) * Math.PI / 180, eq = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B), h = (d.getUTCHours() * 60 + d.getUTCMinutes() + eq + 4 * lon) / 4 - 180, a = lat * Math.PI / 180;
  return Math.asin(Math.sin(a) * Math.sin(dec) + Math.cos(a) * Math.cos(dec) * Math.cos(h * Math.PI / 180)) * 180 / Math.PI; }
const heureAuto = () => { const a = hauteurSoleil(); return a > 7 ? 'jour' : a > -6 ? 'couchant' : 'nuit'; };

function setHeure(k) {
  const H = HEURES[k]; if (!H || k === heure) return; heure = k; TODU.tod.value.set(...H.t); const az = Math.atan2(SUN_DAY.z, SUN_DAY.x), el = H.el == null ? Math.asin(SUN_DAY.y) : THREE.MathUtils.degToRad(H.el);
  sunDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)); sun.position.copy(sunDir).multiplyScalar(60); sun.position.y += 10; sun.color.set(H.c); sun.intensity = H.i; fill.intensity = H.fill; hemi0.intensity = H.hemi; if (RENDU.hemi) RENDU.hemi.intensity = 2.0 * (H.t[1] ? 0.16 : H.t[0] ? 0.6 : 1);
  scene.environmentIntensity = H.env; SAILU.sunI.value = H.sail; SAILU.amb.value = H.amb; frontale.intensity = H.lamp; envSea.material.color.set(0x12384f).multiply(new THREE.Color(...H.mer)); envBake(); sea.setLight(H.mer, H.sp);
  for (const S of [scan, cab]) if (S) S.U.lum.value.set(...H.scan); ckPanels.forEach(P => P.mesh.material.color.setRGB(...H.scan.map(x => x * 0.78))); cabFond.material.color.set(0x2b2d31).multiplyScalar(H.scan[0]); renderer.shadowMap.needsUpdate = true; dirty = true;
  app.dataset.heure = k; const b = $('btnHeure'); b.title = `Lumière : ${H.nom}. Toucher pour changer`; b.setAttribute('aria-label', b.title); $('heureTxt').textContent = H.nom;
}
$('btnHeure').onclick = () => { const o = ['jour', 'couchant', 'nuit']; setHeure(o[(o.indexOf(heure) + 1) % 3]); };
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); let n = 9; try { n = +(sessionStorage.getItem('ic-gl') || 0); sessionStorage.setItem('ic-gl', n + 1); } catch (x) {} if (n < 2) location.reload(); });
/* ---------- lever de rideau : les programmes de la carte graphique se préparent en parallèle, deux images sont calculées sous le rideau,
   puis le bateau apparaît déjà en route. Rien de lourd ensuite : cockpit, portraits et sons arrivent par petits morceaux. */
async function preparer() {
  const vide = new THREE.Scene(), rt = new THREE.WebGLRenderTarget(4, 4), limite = (p, ms) => Promise.race([p, sleep(ms)]);
  const etat = (cible, plans) => { renderer.clippingPlanes = plans; renderer.setRenderTarget(cible); renderer.render(vide, camera); };
  try {
    etat(null, []); const p1 = renderer.compileAsync(scene, camera); sea.compile();
    etat(rt, LOIN); const p2 = renderer.compileAsync(scene, camera); renderer.clippingPlanes = []; renderer.setRenderTarget(null);
    await limite(p2, 9000); avance('gpu', 0.45); jalon('gpu1'); controleRendu(); if (RENDU.etape) { etat(null, []); await limite(renderer.compileAsync(scene, camera), 9000); }
    etat(null, []); await limite(Promise.all([p1, renderer.compileAsync(scene, camera)]), 9000); avance('gpu', 0.8); jalon('gpu2');
  } catch (e) { console.warn('préparation', e); renderer.clippingPlanes = []; renderer.setRenderTarget(null); }
  rt.dispose();
}
const accueil = !location.hash;
raccorder = mergeScan(); await preparer();                    // le contrôle se fait de jour ; l'heure du visiteur est posée ensuite
{ const q = new URLSearchParams(location.search).get('heure') || CFG.heure || 'auto'; app.dataset.heure = 'jour'; setHeure(HEURES[q] ? q : heureAuto()); }
/* le film d'ouverture : s'il joue, on le laisse finir (sauf clic) ; s'il n'a pas pu partir, la 3D fait elle-même le mouvement */
const film = $('film'), filmJoue = () => !!film && !reduce && !film.error && film.currentTime > 0.03 && (film.ended || !film.paused);
filmVu = accueil && filmJoue(); if (accueil) poserOuverture(filmVu || reduce ? 1 : 0);
for (let i = 0; i < (filmVu ? 4 : 2); i++) { clock0 = lastFrame = performance.now(); dirty = true; frame(performance.now(), true); await new Promise(r => setTimeout(r, 0)); }
jalon('image'); avance('gpu', 1);
if (filmVu) { const fin = performance.now() + OUV_MS + 1500; while (!film.ended && !window.__clic && performance.now() < fin) await sleep(30); jalon('film'); dirty = true; frame(performance.now(), true); }
camOverride = null; avance('gpu', 1); clock0 = lastFrame = performance.now();
if (accueil) showLanding(); else fromHash();
requestAnimationFrame(frame);
requestAnimationFrame(() => requestAnimationFrame(() => { $('loading').classList.add('done'); if (film) setTimeout(() => film.remove(), 1200); jalon('rideau'); app.dataset.pret = 1; setTimeout(() => { app.dataset.fini = 1; }, 1000); const c = window.__clic; window.__clic = null; document.removeEventListener('click', window.__garde, true); if (c && c.isConnected) c.click(); console.info('chargement (ms)', JSON.stringify(DEB)); }));
setTimeout(loadPano, accueil ? 1800 : 300); setTimeout(lireSons, 6000);
window.__dbg = {}; window.__mat = { DEB, poserOuverture, OUV_NOM, dessiner: t => { dirty = true; frame(t, true); }, camPos: () => camera.position.toArray(), setHeure, hauteurSoleil, enterCabin, get cab() { return cab; }, loadCabin, DS, LIVE, RENDU, mesureRendu, get scan() { return scan; }, loadPano, LQ, wproj, navPose, survol, camera, rig, boat, THREE, nav, D, owner, dec, enc, rowS, travel, tour, startDon, pickAt, screenRect, tiles, renderer, ck, ckTurn, ckViewPanel, ckPanels, makeCard, openSocial, pano, ckEye, get dirty() { return dirty; }, set dirty(v) { dirty = v; } };
