/* Le vrai cockpit, en volume : affiche le scan (nuage de taches gaussiennes) dans la scène 3D, avec la même caméra et la même
   profondeur que le bateau. Tri d'arrière en avant dans un fil séparé. Scan : Ulysse Nizet, CC BY 4.0 (préparé par outils-scan/). */
import * as THREE from 'three';

// lecture et décodage : dans le fil séparé, pour que le bateau continue de naviguer pendant ce temps
async function lire(url, texte) {
  let buf = null; if (!texte) { const r = await fetch(url).catch(() => null); if (r && r.ok) buf = await r.arrayBuffer(); }
  if (!buf || new Uint8Array(buf, 0, 1)[0] === 0x3c) {              // hébergeur qui refuse les fichiers binaires : copie encodée en texte
    const r = await fetch(url.replace(/\.bin$/, '-bin.js')); if (!r.ok) throw new Error(url); const s = new Uint8Array(await r.arrayBuffer()), T = new Uint8Array(256), a = s.indexOf(34) + 1; let z = s.lastIndexOf(34); while (s[z - 1] === 61) z--;
    for (let i = 0; i < 64; i++) T['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.charCodeAt(i)] = i;
    const o = new Uint8Array((z - a) * 3 >> 2); for (let i = a, j = 0; i < z; i += 4) { const v = T[s[i]] << 18 | T[s[i + 1]] << 12 | (i + 2 < z ? T[s[i + 2]] << 6 : 0) | (i + 3 < z ? T[s[i + 3]] : 0); o[j++] = v >> 16; if (j < o.length) o[j++] = v >> 8; if (j < o.length) o[j++] = v; } buf = o.buffer; }
  const h = new Uint8Array(buf, 0, 2); if (h[0] === 0x1f && h[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const dv = new DataView(buf), n = dv.getUint32(4, true), f = o => dv.getFloat32(o, true), mn = [f(8), f(12), f(16)], mx = [f(20), f(24), f(28)], ls = [f(32), f(36)], b = new Uint8Array(buf); let o = 40;
  const pos = new Uint16Array(n * 3), W = 2048, H = Math.ceil(n / W), tex = new Uint32Array(W * H * 4);
  for (let k = 0; k < 3; k++) { let v = 0; for (let i = 0; i < n; i++) { v = (v + (b[o + i] << 8 | b[o + n + i])) & 65535; pos[i * 3 + k] = v; } o += 2 * n; }
  const q = o, s = o + 4 * n, c = o + 7 * n;
  for (let i = 0; i < n; i++) { const j = i * 4; tex[j] = pos[i * 3] | pos[i * 3 + 1] << 16; tex[j + 1] = pos[i * 3 + 2] | b[s + i] << 16 | b[s + n + i] << 24;
    tex[j + 2] = b[q + i] | b[q + n + i] << 8 | b[q + 2 * n + i] << 16 | b[c + 3 * n + i] << 24; tex[j + 3] = b[c + i] | b[c + n + i] << 8 | b[c + 2 * n + i] << 16 | b[s + 2 * n + i] << 24; }
  return { n, mn, mx, ls, pos, tex, W, H };
}
const WORKER = `let P, n, mn, sc, idx, cnt; const poser = D => { P = D.pos; n = D.n; mn = D.mn; sc = D.mx.map((v, i) => (v - D.mn[i]) / 65535); idx = new Uint16Array(n); cnt = new Uint32Array(65536); };
  onmessage = async e => { const d = e.data; if (d.D) return poser(d.D); if (d.url) { try { const D = await lire(d.url, d.texte); poser(D); postMessage({ n: D.n, mn: D.mn, mx: D.mx, ls: D.ls, W: D.W, H: D.H, tex: D.tex }, [D.tex.buffer]); } catch (x) { postMessage({ erreur: String(x) }); } return; }
  const [a, b, c] = d.dir, x = a * sc[0], y = b * sc[1], z = c * sc[2]; let lo = Math.min(x, 0) + Math.min(y, 0) + Math.min(z, 0), hi = Math.max(x, 0) + Math.max(y, 0) + Math.max(z, 0); const k = 65535 / (65535 * (hi - lo) || 1), l = lo * 65535;
  cnt.fill(0); for (let i = 0, j = 0; i < n; i++, j += 3) { const v = 65535 - ((P[j] * x + P[j + 1] * y + P[j + 2] * z - l) * k | 0); idx[i] = v; cnt[v]++; }
  let s = 0; for (let i = 0; i < 65536; i++) { const t = cnt[i]; cnt[i] = s; s += t; } const o = new Uint32Array(d.buf); for (let i = 0; i < n; i++) o[cnt[idx[i]]++] = i; postMessage(o.buffer, [o.buffer]); };\n` + lire.toString();

export async function createScan({ renderer, scene, camera, parent, url, order = 5 }) {
  const abs = new URL(url, import.meta.url).href, texte = document.documentElement.dataset.bin === 'js', w = new Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })));
  let D = await new Promise(r => { w.onmessage = e => r(e.data); w.onerror = () => r({ erreur: 1 }); w.postMessage({ url: abs, texte }); });
  if (D.erreur) { D = await lire(abs, texte); w.postMessage({ D: { pos: D.pos, n: D.n, mn: D.mn, mx: D.mx } }); }      // fil séparé sans accès au réseau : on lit ici
  const sc = D.mx.map((v, i) => (v - D.mn[i]) / 65535);
  const tex = new THREE.DataTexture(D.tex, D.W, D.H, THREE.RGBAIntegerFormat, THREE.UnsignedIntType); tex.internalFormat = 'RGBA32UI'; tex.needsUpdate = true;
  const geo = new THREE.InstancedBufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); geo.setIndex([0, 1, 2, 0, 2, 3]);
  const ia = new THREE.InstancedBufferAttribute(new Uint32Array(D.n), 1); ia.gpuType = THREE.IntType; ia.setUsage(THREE.DynamicDrawUsage); for (let i = 0; i < D.n; i++) ia.array[i] = i; geo.setAttribute('id', ia); geo.instanceCount = D.n;
  const U = { tx: { value: tex }, mn: { value: new THREE.Vector3(...D.mn) }, sc: { value: new THREE.Vector3(...sc) }, ls: { value: new THREE.Vector2(...D.ls) }, vp: { value: new THREE.Vector2() }, dehors: { value: 0 }, porte: { value: 0 }, eyeB: { value: new THREE.Vector3() }, a: { value: 1 }, lum: { value: new THREE.Vector3(1, 1, 1) } };
  const vs = `precision highp float; precision highp usampler2D; uniform usampler2D tx; uniform vec3 mn, sc; uniform vec2 ls, vp; uniform float dehors, porte; uniform vec3 eyeB; in uint id; out vec2 vP; out vec4 vC;
    void main(){ uvec4 T = texelFetch(tx, ivec2(int(id) & 2047, int(id) >> 11), 0); vec3 p = mn + sc * vec3(float(T.x & 65535u), float(T.x >> 16), float(T.y & 65535u));
      vec4 c = modelViewMatrix * vec4(p, 1.); gl_Position = vec4(0., 0., 2., 1.); if (porte > .5) { vec3 v = p - eyeB; vec2 h = eyeB.xy + v.xy * ((-4.24 - eyeB.z) / max(v.z, .001)); if (abs(h.x + .03) > .30 || h.y < .62 || h.y > 1.66 || p.z < -4.22) return; }      // la cabine, vue du cockpit : seulement par la porte
 if (c.z > -.04) return; vec4 q0 = projectionMatrix * c; if (dehors > .5 && p.y > 1.5) { vec4 qz = projectionMatrix * vec4(c.xyz * (1. + .14 / length(c.xyz)), 1.); q0.z = qz.z / qz.w * q0.w; } 
      vC = vec4(float(T.w & 255u), float(T.w >> 8 & 255u), float(T.w >> 16 & 255u), float(T.z >> 24)) / 255.;
      vec3 s = exp(mix(vec3(ls.x), vec3(ls.y), vec3(float(T.y >> 16 & 255u), float(T.y >> 24), float(T.w >> 24)) / 255.));
      vec3 qv = vec3(ivec3(int(T.z << 24) >> 24, int(T.z << 16) >> 24, int(T.z << 8) >> 24)) / 127.; vec4 q = normalize(vec4(qv, sqrt(max(0., 1. - dot(qv, qv)))));
      mat3 R = mat3(1. - 2. * (q.y * q.y + q.z * q.z), 2. * (q.x * q.y + q.z * q.w), 2. * (q.x * q.z - q.y * q.w), 2. * (q.x * q.y - q.z * q.w), 1. - 2. * (q.x * q.x + q.z * q.z), 2. * (q.y * q.z + q.x * q.w), 2. * (q.x * q.z + q.y * q.w), 2. * (q.y * q.z - q.x * q.w), 1. - 2. * (q.x * q.x + q.y * q.y));
      mat3 M = mat3(modelViewMatrix) * R * mat3(s.x, 0., 0., 0., s.y, 0., 0., 0., s.z); vec2 f = vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * vp * .5;
      vec3 jx = vec3(f.x / -c.z, 0., f.x * c.x / (c.z * c.z)), jy = vec3(0., f.y / -c.z, f.y * c.y / (c.z * c.z)), u = jx * M, v = jy * M;
      float A = dot(u, u) + .28, B = dot(u, v), C = dot(v, v) + .28, m = .5 * (A + C), r = sqrt(max(.25 * (A - C) * (A - C) + B * B, 1e-9)), l1 = m + r, l2 = max(m - r, .1);
      vec2 e = abs(B) < 1e-5 ? (A >= C ? vec2(1., 0.) : vec2(0., 1.)) : normalize(vec2(B, l1 - A)); float k = 2.6; vP = position.xy * k; vec2 ext = vec2(sqrt(l1) * 3.) / vp * 2., nd = abs(q0.xy / q0.w); if (nd.x - ext.x > 1. || nd.y - ext.y > 1.) return; float big = sqrt(l1) * 3. / f.y; if (big > .8) return; vC.a *= 1. - smoothstep(.45, .8, big);
      vec2 o = e * min(sqrt(l1) * k, 900.) * position.x + vec2(-e.y, e.x) * min(sqrt(l2) * k, 900.) * position.y; gl_Position = vec4(q0.xy / q0.w + o / vp * 2., q0.z / q0.w, 1.); }`;
  const mk = (frag, o) => { const m = new THREE.ShaderMaterial(Object.assign({ glslVersion: THREE.GLSL3, uniforms: U, vertexShader: vs, toneMapped: false, transparent: true, side: THREE.DoubleSide, fragmentShader: 'precision highp float; in vec2 vP; in vec4 vC; uniform float a; uniform vec3 lum; out vec4 o;' + frag }, o)); return m; };
  // 1) les couleurs, mélangées d'arrière en avant ; 2) la profondeur du cœur des taches, pour que noms et portraits passent derrière les bouts et les winchs
  const m1 = new THREE.Mesh(geo, mk('void main(){ float d = dot(vP, vP); if (d > 6.76) discard; float k = vC.a * exp(-.5 * d) * a; if (k < .004) discard; o = vec4(vC.rgb * lum * k, k); }', { depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
  const m2 = new THREE.Mesh(geo, mk('void main(){ float d = dot(vP, vP); if (vC.a * exp(-.5 * d) * a < .5) discard; o = vec4(0.); }', { depthWrite: true, colorWrite: false }));
  m1.renderOrder = order; m2.renderOrder = order + 1; const g = new THREE.Group(); for (const m of [m1, m2]) { m.frustumCulled = false; g.add(m); }
  if (camera) await Promise.race([renderer.compileAsync(g, camera, scene).catch(() => {}), new Promise(r => setTimeout(r, 6000))]); parent.add(g);
  let busy = false, spare = new Uint32Array(D.n).buffer, last = new THREE.Vector3(), waiters = []; const mv = new THREE.Matrix4(), dir = new THREE.Vector3();
  w.onmessage = e => { spare = ia.array.buffer; ia.array = new Uint32Array(e.data); ia.needsUpdate = true; busy = false; waiters.splice(0).forEach(f => f()); if (api.onsort) api.onsort(); };
  const api = { group: g, U, n: D.n,
    update(camera) { if (!g.visible) return; const rt = renderer.getRenderTarget(); if (rt) U.vp.value.set(rt.width, rt.height); else renderer.getDrawingBufferSize(U.vp.value);
      mv.multiplyMatrices(camera.matrixWorldInverse, g.matrixWorld); dir.set(-mv.elements[2], -mv.elements[6], -mv.elements[10]);        // éloignement le long du regard
      if (busy || dir.dot(last) > .9995) return; last.copy(dir); busy = true; w.postMessage({ dir: dir.toArray(), buf: spare }, [spare]); },
    sorted: () => busy ? new Promise(r => waiters.push(r)) : Promise.resolve() };
  return api;
}
