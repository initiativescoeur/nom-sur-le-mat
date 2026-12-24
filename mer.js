/* Mer de la version 2 — houle longue (Gerstner, connue aussi du processeur : le bateau la suit) + mer du vent simulée par
   transformée de Fourier sur la carte graphique (spectre de Phillips, deux échelles), écume qui naît aux crêtes et s'efface,
   sillage, vague d'étrave, ombre et reflet du bateau, embruns. Code écrit pour ce site, libre de droits. */
import * as THREE from 'three';

export const SEA_Y = 0.45;                                       // niveau moyen de la mer
const G = 9.81;
// houle : longueur d'onde (m), amplitude (m), écart d'angle (°), cambrure
const SWELL = [[86, .52, 0, 1], [57, .36, 24, 1.1], [38, .22, -28, 1.2], [25, .13, 41, 1.2]];
const SWELL_DIR = -118;                                          // la houle vient de l'avant bâbord (degrés, 0 = vers +x)
const SW = SWELL.map(([L, A, ang, q]) => { const a = THREE.MathUtils.degToRad(SWELL_DIR + ang), k = 2 * Math.PI / L; return { x: Math.cos(a), z: Math.sin(a), k, A, om: Math.sqrt(G * k), q }; });

export function swellAt(x, z, t, flow, amp = 1) {                // hauteur de la houle, pour poser le bateau dessus
  let y = 0; for (const w of SW) y += w.A * amp * Math.sin(w.k * (w.x * x + w.z * (z + flow)) - w.om * t); return y;
}

const VS_QUAD = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

class Ocean {                                                    // une échelle de vagues : carreau de L mètres, N × N points
  constructor(renderer, { N, L, kMin, kMax, rms, wind, dir, spread, lambda, type, seed }) {
    Object.assign(this, { r: renderer, N, L, lambda });
    const rt = (o = {}) => { const t = new THREE.WebGLRenderTarget(N, N, Object.assign({ type, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, generateMipmaps: false }, o)); return t; };
    this.a = rt(); this.b = rt();
    this.disp = rt({ type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const nrm = () => rt({ type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: 8 });
    this.n0 = nrm(); this.n1 = nrm();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.scene = new THREE.Scene(); this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene.add(this.quad);
    const M = (u, f) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS_QUAD, fragmentShader: 'precision highp float; precision highp sampler2D; varying vec2 vUv;\n' + f, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
    this.mSpec = M({ h0: { value: this.spectrum(kMin, kMax, rms, wind, dir, spread, seed) }, t: { value: 0 }, N: { value: N }, L: { value: L } },
      `uniform sampler2D h0; uniform float t, N, L; vec2 mul(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
       void main(){ vec4 s = texture2D(h0, vUv); vec2 n = floor(vUv * N); n -= step(N * .5, n) * N; vec2 k = n * 6.28318531 / L; float kl = max(length(k), 1e-4), ph = sqrt(9.81 * kl) * t;
         vec2 e = vec2(cos(ph), sin(ph)), h = mul(s.xy, e) + mul(s.zw, vec2(e.x, -e.y));
         vec2 ih = vec2(-h.y, h.x), dx = ih * k.x / kl, dz = ih * k.y / kl; gl_FragColor = vec4(h, dx + vec2(-dz.y, dz.x)); }`);
    this.mFFT = M({ src: { value: null }, S: { value: 2 }, N: { value: N }, hor: { value: 1 } },
      `uniform sampler2D src; uniform float S, N, hor; vec2 mul(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
       void main(){ float i = floor((hor > .5 ? vUv.x : vUv.y) * N), e = floor(i / S) * (S * .5) + mod(i, S * .5); vec2 a = vUv, b = vUv;
         if (hor > .5) { a.x = (e + .5) / N; b.x = (e + N * .5 + .5) / N; } else { a.y = (e + .5) / N; b.y = (e + N * .5 + .5) / N; }
         vec4 A = texture2D(src, a), B = texture2D(src, b); float th = 6.28318531 * i / S; vec2 w = vec2(cos(th), sin(th)); gl_FragColor = A + vec4(mul(w, B.xy), mul(w, B.zw)); }`);
    this.mCopy = M({ src: { value: null }, lam: { value: lambda } }, `uniform sampler2D src; uniform float lam; void main(){ vec4 s = texture2D(src, vUv); gl_FragColor = vec4(s.z * lam, s.x, s.w * lam, 1.); }`);
    this.mNorm = M({ d: { value: this.disp.texture }, prev: { value: null }, px: { value: 1 / N }, cell: { value: L / N }, decay: { value: 1 }, seuil: { value: 0.62 } },
      `uniform sampler2D d, prev; uniform float px, cell, decay, seuil; void main(){
         vec3 r = texture2D(d, vUv + vec2(px, 0.)).xyz, l = texture2D(d, vUv - vec2(px, 0.)).xyz, u = texture2D(d, vUv + vec2(0., px)).xyz, b = texture2D(d, vUv - vec2(0., px)).xyz;
         vec3 dx = (r - l) / (2. * cell), dz = (u - b) / (2. * cell); float J = (1. + dx.x) * (1. + dz.z) - dx.z * dz.x;
         float f = max(texture2D(prev, vUv).z * decay, clamp((seuil - J) * 2.6, 0., 1.)); gl_FragColor = vec4(dx.y / max(1. + dx.x, .3), dz.y / max(1. + dz.z, .3), f, 1.); }`);
    this.last = 0;
  }
  spectrum(kMin, kMax, rms, wind, dir, spread, seed) {           // amplitudes au repos : Phillips, étalement autour du vent, hauteur efficace imposée
    const { N, L } = this, d = new Float32Array(N * N * 4), h = new Float32Array(N * N * 2); let x = seed >>> 0, sum = 0;
    const rnd = () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ x >>> 15, 1 | x); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const wx = Math.cos(dir), wz = Math.sin(dir), Lw = wind * wind / G;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const n = i < N / 2 ? i : i - N, m = j < N / 2 ? j : j - N, kx = n * 2 * Math.PI / L, kz = m * 2 * Math.PI / L, k = Math.hypot(kx, kz), g = Math.sqrt(-2 * Math.log(rnd() + 1e-9)), a = rnd() * 2 * Math.PI;
      if (k < kMin || k >= kMax || i === N / 2 || j === N / 2) continue;
      const c = (kx * wx + kz * wz) / k, P = Math.exp(-1 / (k * Lw) ** 2) / k ** 4 * (c > 0 ? Math.pow(c, spread) : 0.04 * Math.pow(-c, spread)) + Math.exp(-1 / (k * Lw) ** 2) / k ** 4 * 0.03, A = Math.sqrt(P);
      h[(j * N + i) * 2] = A * g * Math.cos(a); h[(j * N + i) * 2 + 1] = A * g * Math.sin(a); sum += 2 * A * A * g * g;
    }
    const s = rms / Math.sqrt(sum || 1);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const p = (j * N + i), q = ((N - j) % N) * N + (N - i) % N; d[p * 4] = h[p * 2] * s; d[p * 4 + 1] = h[p * 2 + 1] * s; d[p * 4 + 2] = h[q * 2] * s; d[p * 4 + 3] = -h[q * 2 + 1] * s; }
    const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t;
  }
  pass(mat, dst) { this.quad.material = mat; this.r.setRenderTarget(dst); this.r.render(this.scene, this.cam); }
  compile() { this.r.setRenderTarget(this.a); for (const m of [this.mSpec, this.mFFT, this.mCopy, this.mNorm]) { this.quad.material = m; this.r.compile(this.scene, this.cam); } this.r.setRenderTarget(null); }
  update(t) {
    const dt = Math.min(Math.max(t - this.last, 0), 0.25); this.last = t; const { N, mFFT } = this;
    this.mSpec.uniforms.t.value = t; this.pass(this.mSpec, this.a); let s = this.a, d = this.b;
    for (const hor of [1, 0]) for (let S = 2; S <= N; S *= 2) { mFFT.uniforms.src.value = s.texture; mFFT.uniforms.S.value = S; mFFT.uniforms.hor.value = hor; this.pass(mFFT, d); [s, d] = [d, s]; }
    this.mCopy.uniforms.src.value = s.texture; this.pass(this.mCopy, this.disp);
    this.mNorm.uniforms.prev.value = this.n0.texture; this.mNorm.uniforms.decay.value = Math.exp(-dt / 1.7); this.pass(this.mNorm, this.n1); [this.n0, this.n1] = [this.n1, this.n0];
  }
}

export function createSea({ renderer, scene, rig, sun, sunDir, skyGLSL, skyUniforms, nmap, ecume, mobile, amp = 1 }) {
  const gl = renderer.getContext(), full = !!gl.getExtension('EXT_color_buffer_float'); gl.getExtension('OES_texture_float_linear');
  const type = full ? THREE.FloatType : THREE.HalfFloatType, N = mobile ? 128 : 256, wdir = THREE.MathUtils.degToRad(-160);
  const c0 = new Ocean(renderer, { N, L: 61, kMin: 2 * Math.PI / 24, kMax: 2 * Math.PI / 2.4, rms: 0.23 * amp, wind: 10, dir: wdir, spread: 4, lambda: 1.15, type, seed: 7 });
  const c1 = new Ocean(renderer, { N, L: 11.3, kMin: 2 * Math.PI / 2.4, kMax: 1e3, rms: 0.030 * amp, wind: 10, dir: wdir + 0.35, spread: 2, lambda: 1.0, type, seed: 41 });
  c1.mNorm.uniforms.seuil.value = 0.45;

  // le ciel flouté pour les reflets d'une mer agitée : petite copie de l'image avec ses réductions
  const skyRT = new THREE.WebGLRenderTarget(1024, 512, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, wrapS: THREE.RepeatWrapping, depthBuffer: false });
  const bakeSky = () => { const q = c0.quad, m = new THREE.ShaderMaterial({ uniforms: skyUniforms(), vertexShader: VS_QUAD, toneMapped: false, depthTest: false, fragmentShader: skyGLSL + `varying vec2 vUv; void main(){ float a = (vUv.x - .5) * 6.2831853, b = vUv.y * 1.5707963; vec3 c = skyAt(vec3(cos(b) * cos(a), max(sin(b), .004), cos(b) * sin(a))); gl_FragColor = vec4(min(c, vec3(6.)), 1.); }` });
    q.material = m; renderer.setRenderTarget(skyRT); renderer.render(c0.scene, c0.cam); renderer.setRenderTarget(null); m.dispose(); }; bakeSky();

  const U = Object.assign(skyUniforms(), { lumM: { value: new THREE.Vector3(1, 1, 1) }, spC: { value: new THREE.Vector3(1, .92, .78) },
    sky2: { value: skyRT.texture }, nmap: { value: nmap }, ecume: { value: ecume }, time: { value: 0 }, flow: { value: 0 }, speed: { value: 1 }, sunDir: { value: sunDir }, camPos: { value: new THREE.Vector3() },
    sw: { value: SW.map(w => new THREE.Vector4(w.x, w.z, w.k, w.A * amp)) }, swPh: { value: SW.map(() => 0) }, swQ: { value: SW.map(w => w.q) },
    d0: { value: null }, d1: { value: null }, n0: { value: null }, n1: { value: null }, o0: { value: 0 }, o1: { value: 0 }, L0: { value: c0.L }, L1: { value: c1.L },
    boatInv: { value: new THREE.Matrix4() }, plough: { value: 1 },
    refl: { value: null }, reflOn: { value: 0 }, reflM: { value: new THREE.Matrix4() }, shMap: { value: null }, shOn: { value: 0 }, shM: { value: new THREE.Matrix4() },
    deep: { value: new THREE.Color(0.0040, 0.0215, 0.0400) }, scatter: { value: new THREE.Color(0.010, 0.085, 0.098) } });
  const HULL = `float hullW(float z){ return z < -2. ? mix(2.55, 2.9, clamp((z + 8.8) / 6.8, 0., 1.)) : 2.9 * sqrt(max(0., 1. - pow((z + 2.) / 13.4, 2.))); }`;
  const mat = new THREE.ShaderMaterial({ uniforms: U,
    vertexShader: `uniform vec4 sw[4]; uniform float swPh[4], swQ[4]; uniform float o0, o1, L0, L1, plough; uniform vec3 camPos; uniform sampler2D d0, d1;
    varying vec3 vW; varying vec2 vP; varying vec2 vS; varying float vH; varying float vNear;
    ${HULL}
    void main(){
      vec3 w = (modelMatrix * vec4(position, 1.)).xyz; vec2 p = w.xz; vP = p;
      float r = length(p - camPos.xz), far = 1. - smoothstep(700., 3200., r), near = mix(.45, 1., smoothstep(.95, 2.4, length(vec2(p.x / 5., (p.y - 1.4) / 13.5)))); vNear = near;
      vec3 d = vec3(0.); vec2 s = vec2(0.);
      for (int i = 0; i < 4; i++) { vec4 W = sw[i]; float th = W.z * dot(W.xy, p) + swPh[i], c = cos(th), a = W.w * far, q = .16 * swQ[i] / W.z / 4.; d.y += a * sin(th); d.xz += q * W.xy * c * far; s += W.xy * W.z * a * c; }
      vS = s;
      vec3 a0 = texture2D(d0, vec2(p.x, p.y + o0) / L0).xyz, a1 = texture2D(d1, vec2(p.x, p.y + o1) / L1).xyz;
      d += a0 * near * (1. - smoothstep(180., 900., r)) + a1 * near * (1. - smoothstep(25., 90., r));
      // vague d'étrave et moustaches : la coque soulève l'eau, la crête s'écarte vers l'arrière
      float ax = abs(p.x), z = p.y, back = 11.2 - z;
      if (back > -1.5) { float cx = (z > -8.8 ? hullW(z) : 2.55) + .25 + max(0., back) * .13, g = (ax - cx) / (.55 + max(0., back) * .05); d.y += plough * .62 * exp(-g * g) * smoothstep(-1.5, 1., back) * exp(-max(0., back) / 26.); }
      if (z < -5.) { float t = -z - 8.; d.y += plough * smoothstep(-3., .6, t) * (.30 * exp(-pow((t - 7.) / 4.5, 2.)) - .30 * exp(-pow(t / 2.6, 2.))) * exp(-pow(p.x / 2.6, 2.)); }
      vH = d.y; w += d; vW = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
    }`,
    fragmentShader: skyGLSL + `
    #include <packing>
    precision highp sampler2D;
    uniform sampler2D sky2, nmap, ecume, n0, n1, refl, shMap; uniform vec3 lumM, spC; uniform float time, flow, o0, o1, L0, L1, reflOn, shOn, speed; uniform vec3 sunDir, camPos, deep, scatter; uniform mat4 boatInv, reflM, shM;
    varying vec3 vW; varying vec2 vP; varying vec2 vS; varying float vH; varying float vNear;
    ${HULL}
    vec3 skyB(vec3 d, float lod){ return textureLod(sky2, vec2(atan(d.z, d.x) * .15915494 + .5, asin(clamp(d.y, 0., 1.)) * .63661977), lod).rgb; }
    float shade(vec3 p){ if (shOn < .5) return 1.; vec4 q = shM * vec4(p, 1.); q.xyz /= q.w; if (q.x < .01 || q.x > .99 || q.y < .01 || q.y > .99) return 1.; float s = 0.;
      for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? -.6 : .6, (i == 0 || i == 2) ? -.6 : .6) / 1024.; s += step(q.z - .002, unpackRGBAToDepth(texture2D(shMap, q.xy + o))); } return s * .25; }
    void main(){
      vec3 toC = camPos - vW; float dist = length(toC); vec3 V = toC / dist;
      vec4 b = boatInv * vec4(vW, 1.);                              // repère du bateau : pas de mer dans la coque
      if (b.z > -8.6 && b.z < 11. && abs(b.x) < hullW(b.z) - .45 && b.y < 2.2 && b.y > .09 + .002 * b.z * b.z + .25 * smoothstep(8., 11., b.z) + .045 * b.x * b.x) discard;   // sous la carène, l'eau reste
      vec2 P = vP; vec4 A = texture2D(n0, vec2(P.x, P.y + o0) / L0), C = texture2D(n1, vec2(P.x, P.y + o1) / L1);
      vec2 uvn = vec2(P.x, P.y + flow); float dn = 1. - smoothstep(8., 70., dist);
      vec2 r1 = texture2D(nmap, uvn * .23 + vec2(time * .031, time * .022)).xy + texture2D(nmap, uvn * .41 - vec2(time * .027, -time * .035)).xy - 1.;
      vec2 sl = vS + (A.xy + C.xy) * vNear + r1 * .22 * dn;
      float turb = 0., cov = 0.;
      // ---- sillage et vague d'étrave : quantité d'écume (0 à 1), en repère de route
      float ax = abs(vP.x), z = vP.y;
      vec4 ec = texture2D(ecume, uvn * vec2(.085, .055)), e2 = texture2D(ecume, uvn * vec2(.27, .19) + .37), e3 = texture2D(ecume, uvn * .021 + .11);
      if (z < -8.) { float t = -z - 8., wd = 2.1 + t * .055 + (e3.b - .5) * t * .05, g = ax / wd; float core = exp(-g * g * g * g) * exp(-t / 60.) * smoothstep(.1, 1.6, t + (e3.b - .5) * .8); turb = max(turb, exp(-g * g) * exp(-t / 150.));
        cov += core * (.92 - .25 * e3.b); cov += exp(-pow((ax - wd) / (.5 + t * .02), 2.)) * exp(-t / 60.) * .45; }
      float back = 11.2 - z; if (back > -1.2) { float cx = (z > -8.8 ? hullW(z) : 2.55) + .25 + max(0., back) * .13, g = (ax - cx) / (.45 + max(0., back) * .035), g2 = (ax - cx + .5) / (.8 + max(0., back) * .05);
        cov += (exp(-g * g) * 1.15 + (g2 < 0. ? exp(-g2 * g2 * .35) * .62 : 0.)) * smoothstep(-1.2, 1.5, back) * exp(-max(0., back) / 26.) * (.62 + .8 * e3.b); turb = max(turb, exp(-g2 * g2) * exp(-max(0., back) / 30.) * .8); }
      cov *= speed;
      float vis = 1. - smoothstep(250., 1500., dist), crest = (A.z * smoothstep(.2, .7, e3.b + .15) * 1.1 + C.z * .10) * vis;
      cov = clamp(cov + crest, 0., 1.);
      // dentelle : le motif apparaît d'abord en filaments, puis en nappe
      float lace = mix(ec.r, e2.r, .38), soft = .10 + .22 * smoothstep(20., 160., dist), fo = smoothstep(1. - cov - soft, 1. - cov + soft, lace) * smoothstep(.02, .16, cov);
      fo *= .72 + .28 * e2.g;
      sl *= 1. - .35 * fo; vec3 N = normalize(vec3(-sl.x, 1., -sl.y));
      float far = smoothstep(30., 900., dist), rough = mix(.10, .34, far);
      float cosT = max(dot(N, V), .015), F = .02 + .98 * pow(1. - cosT, 5. * exp(-2.69 * rough)) / (1. + 22.7 * pow(rough, 1.5));
      vec3 R = reflect(-V, N); R.y = abs(R.y); R = normalize(R + vec3(0., rough * .45, 0.));
      vec3 rf = skyB(R, mix(1.2, 4.2, far));
      if (reflOn > .5) { vec4 q = reflM * vec4(vW.x, ${SEA_Y.toFixed(2)}, vW.z, 1.); vec2 u = q.xy / q.w + N.xz * vec2(.075, .13) * min(1., 14. / dist + .35); vec4 m = texture2D(refl, clamp(u, .002, .998)); rf = mix(rf, m.rgb / max(m.a, .001), m.a * .92); }
      float sh = shade(vW), ndl = max(dot(N, sunDir), 0.);
      float hgt = clamp((vH + .7) / 1.9, 0., 1.), sss = pow(max(dot(V, -vec3(sunDir.x, 0., sunDir.z)) * .5 + .5, 0.), 3.);
      vec3 body = deep * (.55 + .75 * ndl * sh) + scatter * (hgt * hgt * (.35 + 1.5 * sss) + .16) * (.35 + .65 * sh);
      body += vec3(.020, .165, .170) * turb * speed * (.25 + .5 * ec.g) * (.4 + .6 * sh);       // eau brassée, pleine de bulles
      vec3 H = normalize(V + sunDir); float nh = max(dot(N, H), 0.), a2 = mix(.0035, .035, smoothstep(5., 700., dist)), c2 = nh * nh, D = exp((c2 - 1.) / (a2 * c2)) / (a2 * c2 * c2);
      float Fs = .02 + .98 * pow(1. - max(dot(V, H), 0.), 5.); body *= lumM; vec3 spec = spC * min(D * Fs * .55 / max(4. * cosT, .12), 9.) * sh * ndl;
      vec3 col = mix(body, rf, F) + spec * (1. - fo);
      vec3 fcol = vec3(.88, .92, .95) * (.46 + .74 * ndl * sh) * (.80 + .20 * e2.b) * mix(lumM, vec3(dot(lumM, vec3(.333))), .3) * (lumM.x < .2 ? 1.8 : lumM.x < .9 ? 1.45 : 1.); col = mix(col, fcol, fo * .94);
      vec3 hz = skyB(normalize(vec3(-V.x, .022, -V.z)), 2.); col = mix(col, hz, 1. - exp(-dist * dist / 3.4e7));
      gl_FragColor = vec4(col, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });

  // grille en anneaux : pas proportionnel à la distance, la finesse est toujours là où l'on regarde
  const geo = (() => { const NA = mobile ? 288 : 480, q = mobile ? 1.036 : 1.021, P = [0, 0, 0], I = []; let nr = 0; for (let r = .5; r < 14000; r = r * q + .05) { nr++; for (let j = 0; j < NA; j++) { const a = j / NA * Math.PI * 2; P.push(r * Math.cos(a), 0, r * Math.sin(a)); } }
    for (let j = 0; j < NA; j++) I.push(0, 1 + (j + 1) % NA, 1 + j);
    for (let i = 0; i < nr - 1; i++) for (let j = 0; j < NA; j++) { const a = 1 + i * NA + j, b = 1 + i * NA + (j + 1) % NA, c = a + NA, d = b + NA; I.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); return g; })();
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.position.y = SEA_Y; scene.add(mesh);

  // embruns : gouttes lancées par l'étrave, plus nombreuses quand elle retombe dans la vague
  const NS = mobile ? 260 : 700, seed = new Float32Array(NS * 4), pz = new Float32Array(NS * 3); for (let i = 0; i < NS * 4; i++) seed[i] = Math.random();
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pz, 3)); sg.setAttribute('sd', new THREE.BufferAttribute(seed, 4));
  const sm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { lumM: U.lumM, time: U.time, force: { value: .5 }, px: { value: 800 }, bow: { value: 0 }, spd: { value: 9 }, sunDir: { value: sunDir } },
    vertexShader: `attribute vec4 sd; uniform float time, force, px, bow, spd; varying float vA; void main(){ float life = .7 + sd.x * .8, a = fract(time / life + sd.y), t = a * life, side = sd.z < .5 ? -1. : 1., z0 = 10.6 - sd.w * sd.w * 7.5, s = fract(sd.x * 17.3 + sd.y * 9.1);
      float pw = force * (.45 + .75 * s); vec3 p = vec3(side * (.45 + (10.9 - z0) * .24), ${SEA_Y.toFixed(2)} + bow + .15, z0); p += vec3(side * (1.2 + 2.2 * s) * (.5 + pw), (1.0 + 3.9 * fract(sd.y * 31.7)) * pw, -spd * .55) * t; p.y -= 4.9 * t * t * .8;
      vA = smoothstep(0., .08, a) * (1. - a) * clamp(force * 1.2, 0., 1.) * step(fract(sd.w * 53.1), .25 + force); vec4 q = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * q; gl_PointSize = min(px * (.05 + .22 * a * (.4 + s)) / -q.z, 90.); }`,
    fragmentShader: `uniform vec3 lumM; varying float vA; void main(){ vec2 c = gl_PointCoord - .5; float d = dot(c, c) * 4.; if (d > 1.) discard; gl_FragColor = vec4(vec3(.93, .96, 1.) * lumM, vA * .5 * (1. - d) * (1. - d));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });
  const spray = new THREE.Points(sg, sm); spray.frustumCulled = false; spray.renderOrder = 3; scene.add(spray);

  // reflet du bateau : la scène vue depuis sous la surface, sans la mer ni le ciel
  const rr = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: mobile ? 0 : 2 }), mcam = new THREE.PerspectiveCamera(), S0 = new THREE.Vector3(), bias = new THREE.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1), mir = new THREE.Matrix4().makeScale(1, -1, 1).setPosition(0, 2 * SEA_Y, 0), clr = new THREE.Color();
  const size = new THREE.Vector2();
  function reflect(camera, hide) {
    renderer.getDrawingBufferSize(size); const w = Math.round(size.x * .5), h = Math.round(size.y * .5); if (rr.width !== w || rr.height !== h) rr.setSize(w, h);
    // caméra miroir : même projection, monde retourné ; l'image est lue avec la même matrice
    mcam.matrixAutoUpdate = false; const m = mir.clone().multiply(camera.matrixWorld).multiply(new THREE.Matrix4().makeScale(1, -1, 1)); mcam.matrixWorld.copy(m); m.decompose(mcam.position, mcam.quaternion, mcam.scale); mcam.matrix.copy(m); mcam.projectionMatrix.copy(camera.projectionMatrix); mcam.projectionMatrixInverse.copy(camera.projectionMatrixInverse); mcam.matrixWorldInverse.copy(m).invert();
    U.reflM.value.copy(bias).multiply(mcam.projectionMatrix).multiply(mcam.matrixWorldInverse);
    const vis = hide.map(o => o.visible); hide.forEach(o => o.visible = false); mesh.visible = spray.visible = false; const a = renderer.getClearAlpha(); renderer.getClearColor(clr); const au = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
    const bg = scene.background; scene.background = null; clip.constant = -SEA_Y + .12; const cp = renderer.clippingPlanes; renderer.clippingPlanes = [clip];
    renderer.setClearColor(0, 0); renderer.setRenderTarget(rr); renderer.clear(); renderer.render(scene, mcam); renderer.setRenderTarget(null);
    renderer.clippingPlanes = cp; renderer.setClearColor(clr, a); renderer.shadowMap.autoUpdate = au; scene.background = bg; hide.forEach((o, i) => o.visible = vis[i]); mesh.visible = spray.visible = true; U.refl.value = rr.texture;
  }
  const clip = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  const inv = new THREE.Matrix4(); let lastT = -1, bowPrev = 0, force = .4;
  return { mesh, U, spray, compile() { c0.compile(); c1.compile(); }, setLight(m, s) { U.lumM.value.set(...m); U.spC.value.set(...s); bakeSky(); }, quality: { reflect: true, fft: true },
    update(t, flow, speed, camera, hide, { calm = false, still = false } = {}) {
      camera.getWorldPosition(U.camPos.value); mesh.position.x = U.camPos.value.x; mesh.position.z = U.camPos.value.z;
      U.time.value = t % 3600; U.flow.value = flow % 1000; U.speed.value = Math.min(1, speed / 7); U.plough.value = Math.min(1, speed / 8);
      SW.forEach((w, i) => { U.swPh.value[i] = (w.k * w.z * flow - w.om * t) % (2 * Math.PI); });
      if (t !== lastT && (this.quality.fft || lastT < 0)) { c0.update(t); if (!calm) c1.update(t); renderer.setRenderTarget(null); }
      U.o0.value = flow % c0.L; U.o1.value = flow % c1.L; U.d0.value = c0.disp.texture; U.d1.value = c1.disp.texture; U.n0.value = c0.n0.texture; U.n1.value = c1.n0.texture;
      U.boatInv.value.copy(inv.copy(rig.matrixWorld).invert());
      const bow = new THREE.Vector3(0, .4, 10.6).applyMatrix4(rig.matrixWorld), rel = bow.y - SEA_Y - swellAt(0, 10.6, t, flow, amp), dt = Math.max(1e-3, t - lastT), vy = lastT < 0 ? 0 : (rel - bowPrev) / dt; bowPrev = rel;
      force += (Math.min(1, Math.max(.18, .3 - vy * .7)) - force) * Math.min(1, dt * 3); sm.uniforms.force.value = force; sm.uniforms.bow.value = swellAt(0, 10, t, flow, amp); sm.uniforms.spd.value = speed;
      renderer.getDrawingBufferSize(size); sm.uniforms.px.value = size.y / (2 * Math.tan(camera.fov * Math.PI / 360)); lastT = t;
      U.shOn.value = sun.castShadow && sun.shadow.map ? 1 : 0; if (U.shOn.value) { U.shMap.value = sun.shadow.map.texture; U.shM.value = sun.shadow.matrix; }
      if (this.quality.reflect && !calm) { camera.updateMatrixWorld(); reflect(camera, hide); U.reflOn.value = 1; } else U.reflOn.value = 0;
    } };
}
