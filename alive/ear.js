// Takes a known sound (what the app itself plays) out of the microphone. 16 kHz, blocks of 256 (16 ms).
// A frequency-domain Kalman filter in partitions: it learns the way from the loudspeaker to the microphone and holds still when somebody else talks.
(function (root) {
  function FFT(n) {
    const lg = Math.log2(n), rev = new Uint16Array(n), c = new Float64Array(n / 2), s = new Float64Array(n / 2);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < lg; b++) if (i >> b & 1) r |= 1 << (lg - 1 - b); rev[i] = r; }
    for (let i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); s[i] = Math.sin(2 * Math.PI * i / n); }
    return function (re, im, inv) {
      for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (let h = 1; h < n; h <<= 1) for (let k = 0, st = n / (2 * h); k < h; k++) {
        const wr = c[k * st], wi = inv ? s[k * st] : -s[k * st];
        for (let i = k; i < n; i += 2 * h) { const j = i + h, xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr; re[j] = re[i] - xr; im[j] = im[i] - xi; re[i] += xr; im[i] += xi; }
      }
      if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
    };
  }
  class Aec {
    constructor(o) {
      o = o || {}; this.N = 256; this.P = o.P || 24; this.C = o.C || 1; this.Q = 64; this.bulk = 0; this.dry = false;      // bulk: how many blocks later than the first partition he is heard
       this.A = o.A || .9998; const M = this.M = 512, K = this.K = 257, n = this.P * this.C;
      this.fft = FFT(M); const F = () => new Float64Array(K);
      this.X = []; this.Y = []; this.W = []; this.Wi = []; this.V = [];
      for (let i = 0; i < this.Q * this.C; i++) { this.X.push(F()); this.Y.push(F()); } for (let i = 0; i < n; i++) { this.W.push(F()); this.Wi.push(F()); this.V.push(F().fill(o.v0 || .3)); }
      this.last = []; for (let c = 0; c < this.C; c++) this.last.push(new Float64Array(256));
      this.head = 0; this.S = F().fill(1e-3); this.a = new Float64Array(M); this.b = new Float64Array(M); this.er = F(); this.ei = F(); this.yr = F(); this.yi = F(); this.den = F();
      this.e = new Float32Array(256); this.y = new Float32Array(256); this.turn = 0; this.k = 0;
    }
    // refs: one array of 256 for every channel; d: the microphone
    process(refs, d) {
      const { N, P, C, M, K, Q, bulk, a, b, fft } = this; this.k++; this.dry = false;
      this.head = (this.head + Q - 1) % Q;
      for (let c = 0; c < C; c++) {
        a.set(this.last[c], 0); for (let i = 0; i < N; i++) a[N + i] = refs[c][i]; b.fill(0); this.last[c].set(refs[c]); fft(a, b, false);
        const x = this.X[c * Q + this.head], y = this.Y[c * Q + this.head]; for (let i = 0; i < K; i++) { x[i] = a[i]; y[i] = b[i]; }
      }
      const yr = this.yr.fill(0), yi = this.yi.fill(0), den = this.den.fill(0);
      for (let c = 0; c < C; c++) for (let p = 0; p < P; p++) {
        const q = c * Q + (this.head + p + bulk) % Q, w = c * P + p, xr = this.X[q], xi = this.Y[q], wr = this.W[w], wi = this.Wi[w], v = this.V[w];
        for (let i = 0; i < K; i++) { yr[i] += xr[i] * wr[i] - xi[i] * wi[i]; yi[i] += xr[i] * wi[i] + xi[i] * wr[i]; den[i] += .5 * (xr[i] * xr[i] + xi[i] * xi[i]) * v[i]; }
      }
      for (let i = 0; i < K; i++) { a[i] = yr[i]; b[i] = yi[i]; } for (let i = 1; i < K - 1; i++) { a[M - i] = yr[i]; b[M - i] = -yi[i]; }
      fft(a, b, true); for (let i = 0; i < N; i++) { this.y[i] = a[N + i]; this.e[i] = d[i] - a[N + i]; }
      a.fill(0, 0, N); b.fill(0); for (let i = 0; i < N; i++) a[N + i] = this.e[i]; fft(a, b, false);
      const er = this.er, ei = this.ei, S = this.S; for (let i = 0; i < K; i++) { er[i] = a[i]; ei[i] = b[i]; const p = a[i] * a[i] + b[i] * b[i]; S[i] = .85 * S[i] + .15 * p; }
      const A2 = this.A * this.A, one = this.turn = (this.turn + 1) % 2;
      for (let c = 0; c < C; c++) for (let p = 0; p < P; p++) {
        const q = c * Q + (this.head + p + bulk) % Q, w = c * P + p, xr = this.X[q], xi = this.Y[q], wr = this.W[w], wi = this.Wi[w], v = this.V[w];
        for (let i = 0; i < K; i++) {
          const mu = v[i] / (den[i] + S[i] + 1e-9), kr = mu * xr[i], ki = -mu * xi[i];
          wr[i] += kr * er[i] - ki * ei[i]; wi[i] += kr * ei[i] + ki * er[i];
          v[i] = A2 * (1 - .5 * mu * (xr[i] * xr[i] + xi[i] * xi[i])) * v[i] + (1 - A2) * (wr[i] * wr[i] + wi[i] * wi[i]) + 1e-10;
        }
        if (p % 2 === one || this.k < 200) {      // the answer of a room is one-sided: every partition is held to 256 samples, half of them each time
          for (let i = 0; i < K; i++) { a[i] = wr[i]; b[i] = wi[i]; } for (let i = 1; i < K - 1; i++) { a[M - i] = wr[i]; b[M - i] = -wi[i]; } b[0] = b[256] = 0;
          fft(a, b, true); a.fill(0, N); b.fill(0); fft(a, b, false); for (let i = 0; i < K; i++) { wr[i] = a[i]; wi[i] = b[i]; }
        }
      }
      return this.e;
    }
    path() { const { N, P, M, K, a, b, fft } = this, h = new Float32Array(P * N); for (let p = 0; p < P; p++) { const r = this.W[p], q = this.Wi[p]; for (let i = 0; i < K; i++) { a[i] = r[i]; b[i] = q[i]; } for (let i = 1; i < K - 1; i++) { a[M - i] = r[i]; b[M - i] = -q[i]; } b[0] = b[256] = 0; fft(a, b, true); for (let i = 0; i < N; i++) h[p * N + i] = a[i]; } return h; }
    // h, n samples later. How far it may be wrong goes with how much there is in every place
    take(h, n) { const { N, P, K, a, b, fft } = this; for (let p = 0; p < P; p++) { for (let i = 0; i < N; i++) { const k = p * N + i - n; a[i] = k >= 0 && k < h.length ? h[k] : 0; } a.fill(0, N); b.fill(0); fft(a, b, false); const r = this.W[p], q = this.Wi[p], v = this.V[p]; for (let i = 0; i < K; i++) { r[i] = a[i]; q[i] = b[i]; v[i] = .002 + .05 * (a[i] * a[i] + b[i] * b[i]); } } }
    idle(d) { const { N, K, a, b, fft, e, y } = this; if (!this.dry) { this.dry = true; for (const x of this.X) x.fill(0); for (const x of this.Y) x.fill(0); for (const x of this.last) x.fill(0); } for (let i = 0; i < N; i++) { e[i] = d[i]; y[i] = 0; a[i] = 0; a[N + i] = d[i]; } b.fill(0); fft(a, b, false); const S = this.S; for (let i = 0; i < K; i++) S[i] = .85 * S[i] + .15 * (a[i] * a[i] + b[i] * b[i]); const A2 = this.A * this.A, p = this.k++ % this.P, v = this.V[p], r = this.W[p], q = this.Wi[p], g = Math.pow(A2, this.P); for (let i = 0; i < K; i++) v[i] = g * v[i] + (1 - g) * (r[i] * r[i] + q[i] * q[i]) + 1e-10; return e; }
    ghost(W, Wi, out, bulk) { const { N, P, M, K, Q, a, b, fft } = this, yr = this.yr.fill(0), yi = this.yi.fill(0); for (let p = 0; p < P; p++) { const q = (this.head + p + bulk) % Q, xr = this.X[q], xi = this.Y[q], wr = W[p], wi = Wi[p]; for (let i = 0; i < K; i++) { yr[i] += xr[i] * wr[i] - xi[i] * wi[i]; yi[i] += xr[i] * wi[i] + xi[i] * wr[i]; } } for (let i = 0; i < K; i++) { a[i] = yr[i]; b[i] = yi[i]; } for (let i = 1; i < K - 1; i++) { a[M - i] = yr[i]; b[M - i] = -yi[i]; } fft(a, b, true); for (let i = 0; i < N; i++) out[i] = a[N + i]; }
  }
  // Is somebody else talking? What is left after the known sound was taken out, against what usually stays of it, band by band.
  // It learns a quarter of a second late, and only from moments in which nobody turned out to be cutting in, so his first word does not raise the bar against him.
  class Gate {
    constructor(o) {
      o = o || {}; this.edge = []; for (let i = 0; i <= 16; i++) this.edge.push(Math.round(300 * Math.pow(4200 / 300, i / 16) / 31.25)); for (let i = 1; i <= 16; i++) if (this.edge[i] <= this.edge[i - 1]) this.edge[i] = this.edge[i - 1] + 1;
      const F = () => new Float64Array(16); this.leak = F().fill(.3); this.room = F().fill(1e-7); this.hold = F(); this.fft = FFT(512); this.a = new Float64Array(512); this.b = new Float64Array(512); this.Eb = F(); this.Yb = F(); this.db = F();
      this.pe = new Float32Array(256); this.py = new Float32Array(256); this.win = new Float64Array(512); for (let i = 0; i < 512; i++) this.win[i] = Math.sin(Math.PI * (i + .5) / 512);
      this.hist = new Uint8Array(64); this.of = o.of || 10; this.need = o.need || 6; this.margin = o.margin || 4; this.min = o.min || 1.8; this.up = o.up || .25; this.down = o.down || .04; this.floor = o.floor || 1e-7; this.late = o.late || 16; this.n = this.sum = this.score = this.many = 0; this.still = false;
      this.oe = []; this.oh = []; for (let i = 0; i < this.late; i++) { this.oe.push(F()); this.oh.push(F()); } this.busyAt = -99;
      this.fall = o.fall || .72; this.guard = F().fill(1);      // what a breath taught: these sounds of his own voice are not somebody else
    }
    bands(last, now, out) {
      const { a, b, win } = this; for (let i = 0; i < 256; i++) { a[i] = last[i] * win[i]; a[256 + i] = now[i] * win[256 + i]; } b.fill(0); this.fft(a, b, false);
      for (let j = 0; j < 16; j++) { let s = 0; for (let i = this.edge[j]; i < this.edge[j + 1]; i++) s += a[i] * a[i] + b[i] * b[i]; out[j] = s / (this.edge[j + 1] - this.edge[j]) / 65536; } last.set(now);
    }
    step(e, y) {
      this.bands(this.pe, e, this.Eb); this.bands(this.py, y, this.Yb); let tot = 0; for (let j = 0; j < 16; j++) tot += this.Yb[j] / 16; const k = this.n++ % this.late, oe = this.oe[k], oh = this.oh[k];
      if (this.n > this.late && !this.still) {      // both follow the mark that is seldom passed while nobody cuts in, each by its share: Atlas's leftovers, and whatever else sounds in the room (a song)
        const f = this.n - this.busyAt > this.late + 4 ? 1 : .05, U = this.up * f, D = this.up * this.down * f;
        for (let j = 0; j < 16; j++) { const l = this.leak[j] * oh[j], bar = l + this.room[j] + this.floor, sh = l / bar; if (oe[j] > bar) { this.leak[j] = Math.min(4, this.leak[j] * (1 + U * sh)); this.room[j] *= 1 + U * (1 - sh); } else { this.leak[j] = Math.max(1e-4, this.leak[j] * (1 - D * sh)); this.room[j] = Math.max(1e-9, this.room[j] * (1 - D * (1 - sh))); } }
      }
      let s = 0, many = 0; for (let j = 0; j < 16; j++) { const h = this.hold[j] = Math.max(this.Yb[j] + .05 * tot, this.hold[j] * this.fall), db = this.db[j] = 10 * Math.log10(this.Eb[j] / (this.leak[j] * this.guard[j] * h + this.room[j] + this.floor) + 1e-9); this.guard[j] = 1 + (this.guard[j] - 1) * .9998; if (db > this.margin) { s += Math.min(db - this.margin, 12); many++; } oe[j] = this.Eb[j]; oh[j] = h; }
      this.score = s / 16; this.many = many; this.hist[this.n % 64] = this.score > this.min && many >= 5 ? 1 : 0; this.sum = 0; for (let i = 0; i < this.of; i++) this.sum += this.hist[(this.n - i + 64) % 64]; if (this.sum >= 3) this.busyAt = this.n; return this.sum >= this.need;
    }
    // it was nobody: the bands that raised the alarm get a higher bar, and forget it slowly
    wrong(over) { for (let j = 0; j < 16; j++) if (over[j] > 0) this.guard[j] = Math.min(6, this.guard[j] * Math.pow(10, Math.min(5, over[j] + 1) / 10)); }
    calm() { this.hist.fill(0); this.sum = 0; }
  }
  const o = { Aec, Gate, FFT }; if (typeof module !== "undefined") module.exports = o; else root.AEC = o;
})(typeof globalThis !== "undefined" ? globalThis : this);
// ---- is this a human voice? Silero VAD v6 (MIT licence, Silero Team), rewritten in plain JavaScript. 16 kHz, 512 samples at a time.
// MIT License. Copyright (c) 2020-present Silero Team. Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"),
// to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons
// to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
// IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
// SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
(function (root) {
  class Vad {
    // a second listener may share the numbers of the first
    constructor(from) {
      if (from instanceof Vad) for (const k of ["C", "W", "R", "B", "dw", "db", "cos", "sin", "win", "rev"]) this[k] = from[k]; else {
        let at = 0; const get = (rows, cols) => { const s = new Float32Array(from.slice(at, at + 4 * rows)); at += 4 * rows; const n = rows * cols, q = new Int16Array(from.slice(at, at + 2 * n)); at += 2 * (n + n % 2); const w = new Float32Array(n); for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) w[r * cols + c] = q[r * cols + c] * s[r]; return w; };
        const turn = (w, o, i) => { const v = new Float32Array(w.length); for (let r = 0; r < o; r++) for (let c = 0; c < i; c++) for (let k = 0; k < 3; k++) v[(r * 3 + k) * i + c] = w[(r * i + c) * 3 + k]; return v; };
        this.C = [[129, 128, 1], [128, 64, 2], [64, 64, 2], [64, 128, 1]].map(([i, o, st]) => ({ i, o, st, w: turn(get(o, i * 3), o, i), b: get(1, o) })); this.W = get(512, 128); this.R = get(512, 128); const b = get(1, 1024); this.B = new Float32Array(512); for (let i = 0; i < 512; i++) this.B[i] = b[i] + b[512 + i]; this.dw = get(1, 128); this.db = get(1, 1)[0];
        this.cos = new Float32Array(256); this.sin = new Float32Array(256); this.win = new Float32Array(256); this.rev = new Uint8Array(256); for (let n = 0; n < 256; n++) { this.cos[n] = Math.cos(2 * Math.PI * n / 256); this.sin[n] = Math.sin(2 * Math.PI * n / 256); this.win[n] = .5 - .5 * this.cos[n]; let r = 0; for (let b = 0; b < 8; b++) r |= (n >> b & 1) << (7 - b); this.rev[n] = r; }
      }
      this.re = new Float32Array(256); this.im = new Float32Array(256); this.x = new Float32Array(832); this.ctx = new Float32Array(64); this.g = new Float32Array(512); this.h = new Float32Array(128); this.c = new Float32Array(128); this.a0 = new Float32Array(129 * 4); this.y = this.C.map(({ o, st }, k) => new Float32Array(o * [4, 2, 1, 1][k]));
    }
    reset() { this.h.fill(0); this.c.fill(0); this.ctx.fill(0); }
    fft() { const { re, im, cos, sin } = this; for (let n = 2; n <= 256; n <<= 1) { const m = n >> 1, s = 256 / n; for (let k = 0; k < m; k++) { const c = cos[k * s], d = -sin[k * s]; for (let a = k; a < 256; a += n) { const b = a + m, r = re[b] * c - im[b] * d, q = re[b] * d + im[b] * c; re[b] = re[a] - r; im[b] = im[a] - q; re[a] += r; im[a] += q; } } } }
    step(p) {
      const { x, re, im, win, rev } = this; for (let i = 0; i < 64; i++) x[128 + i] = this.ctx[i]; for (let i = 0; i < 512; i++) x[192 + i] = p[i]; for (let i = 0; i < 128; i++) { x[127 - i] = x[129 + i]; x[704 + i] = x[702 - i]; } for (let i = 0; i < 64; i++) this.ctx[i] = p[448 + i];
      // two frames at once in one transform
      let a = this.a0, T = 4; for (let t = 0; t < 4; t += 2) { const o = (t + 1) * 128; for (let n = 0; n < 256; n++) { const r = rev[n]; re[r] = x[o + n] * win[n]; im[r] = x[o + 128 + n] * win[n]; } this.fft(); for (let k = 0; k < 129; k++) { const m = (256 - k) & 255, A = re[k], B = im[k], C = re[m], D = im[m]; a[t * 129 + k] = .5 * Math.sqrt((A + C) * (A + C) + (B - D) * (B - D)); a[(t + 1) * 129 + k] = .5 * Math.sqrt((B + D) * (B + D) + (C - A) * (C - A)); } }
      for (let l = 0; l < 4; l++) { const { i, o, st, w, b } = this.C[l], y = this.y[l], U = Math.floor((T - 1) / st) + 1; for (let u = 0; u < U; u++) for (let r = 0; r < o; r++) { let s = b[r]; for (let k = 0; k < 3; k++) { const t = u * st - 1 + k; if (t < 0 || t >= T) continue; const q = (r * 3 + k) * i, e = t * i; let s0 = 0, s1 = 0, c = 0; for (; c + 1 < i; c += 2) { s0 += w[q + c] * a[e + c]; s1 += w[q + c + 1] * a[e + c + 1]; } if (c < i) s0 += w[q + c] * a[e + c]; s += s0 + s1; } y[u * o + r] = s > 0 ? s : 0; } a = y; T = U; }
      const { W, R, B, h, c, g } = this; for (let r = 0; r < 512; r++) { let s = 0, v = 0; const q = r * 128; for (let k = 0; k < 128; k++) { s += W[q + k] * a[k]; v += R[q + k] * h[k]; } g[r] = s + v + B[r]; } let z = this.db; const S = v => 1 / (1 + Math.exp(-v));
      for (let k = 0; k < 128; k++) { c[k] = S(g[256 + k]) * c[k] + S(g[k]) * Math.tanh(g[384 + k]); h[k] = S(g[128 + k]) * Math.tanh(c[k]); if (h[k] > 0) z += this.dw[k] * h[k]; } return S(z);
    }
  }
  root.Vad = Vad; if (typeof module !== "undefined" && module) module.exports = { Vad };
})(typeof globalThis !== "undefined" ? globalThis : this);

// ---- What is left of the room when Atlas is taken out of it while he talks. The canceller knows the way from the loudspeaker to the microphone;
// the phone changes its own loudness from moment to moment, so a small gain follows it in every band; and what still stays of him sits on the tones
// of his own voice, so it is pressed down tone by tone, and the holes are filled with the room's own level.
(function (root) {
  const W = 512, H = 256, BW = 6, LO = 3, HI = 240, K = 4;
  class Open {
    constructor(o) {
      this.o = Object.assign({ T: 4, knee: 2, fill: 1, hold: .5, up: .12, down: .012, tot: .02, near: .1, rmax: .6, floor: 1e-7, fg: .08 }, o || {}); this.fft = root.AEC.FFT(W); this.w = new Float64Array(W); for (let i = 0; i < W; i++) this.w[i] = Math.sin(Math.PI * (i + .5) / W);
      this.ed = []; for (let b = LO; b < HI; b += BW) this.ed.push(b); this.ed.push(HI); const J = this.J = this.ed.length - 1, F = () => new Float64Array(J), G = n => new Float64Array(n); this.cr = []; this.ci = []; this.pp = []; for (let k = 0; k < K; k++) { this.cr.push(F()); this.ci.push(F()); this.pp.push(F()); }
      this.lm = G(H); this.ly = G(H); this.ov = G(H); this.r = F().fill(.08); this.N = F().fill(1e-7); this.gr = F().fill(1); this.gi = F(); this.yb = F(); this.hb = G(H + 1); this.py = G(H + 2); this.a = G(W); this.b = G(W); this.c = G(W); this.d = G(W); this.out = new Float32Array(H); this.n = 0; this.busy = false; this.seed = 7; this.sc = 0; this.room = -70; this.cx = this.cp = this.ct = 0; this.fit = 1; this.sure = false;
    }
    step(m, y) {
      const { w, ed, J, a, b, c, d, o, yb, hb, py } = this; for (let i = 0; i < H; i++) { a[i] = this.lm[i] * w[i]; a[H + i] = m[i] * w[H + i]; c[i] = this.ly[i] * w[i]; c[H + i] = y[i] * w[H + i]; this.lm[i] = m[i]; this.ly[i] = y[i]; } b.fill(0); d.fill(0); this.fft(a, b, false); this.fft(c, d, false);
      const k = this.n++ % K; let tot = 0, su = 0, sp = 0, sm = 0; for (let j = 0; j < J; j++) { let u = 0, v = 0, p = 0; for (let i = ed[j]; i < ed[j + 1]; i++) { u += a[i] * c[i] + b[i] * d[i]; v += b[i] * c[i] - a[i] * d[i]; p += py[i] = c[i] * c[i] + d[i] * d[i]; sm += a[i] * a[i] + b[i] * b[i]; } su += u; sp += p; this.cr[k][j] = u; this.ci[k][j] = v; this.pp[k][j] = p; yb[j] = p / (ed[j + 1] - ed[j]); tot += yb[j] / J; } py[ed[0] - 1] = py[ed[0]]; py[ed[J]] = py[ed[J] - 1];
      // does the way that was learned still explain what comes back? Somebody talking on top does not change this; a sudden new delay does
      this.su = su; this.sp = sp; this.sm = sm; this.cx = this.cx * .8 + su; this.cp = this.cp * .8 + sp; this.ct = Math.max(this.ct * .999, this.cp); this.sure = this.cp > this.o.fg * this.ct && this.cp > J * 6 * 65536 * 2e-6; if (this.sure) this.fit = this.cx / this.cp; else this.fit += .01 * (1 - this.fit);
      const slow = this.busy ? .15 : 1; let sum = 0, room = 0; for (let j = 0; j < J; j++) {
        // the gain of the last 64 ms; in a loud room it leans on what it usually is
        let u = 0, v = 0, p = 0; for (let q = 0; q < K; q++) { u += this.cr[q][j]; v += this.ci[q][j]; p += this.pp[q][j]; } const n = ed[j + 1] - ed[j], lam = n * K * this.N[j] * 655360, gr = (u + lam * this.gr[j]) / (p + lam + 1e-9), gi = (v + lam * this.gi[j]) / (p + lam + 1e-9), g2 = Math.min(9, gr * gr + gi * gi); if (p > 4 * lam) { this.gr[j] += .005 * (gr - this.gr[j]); this.gi[j] += .005 * (gi - this.gi[j]); }
        let E = 0, R = 0; const r = this.r[j], add = (o.near * g2 * yb[j] + o.tot * tot) / 65536; for (let i = ed[j]; i < ed[j + 1]; i++) { a[i] -= gr * c[i] - gi * d[i]; b[i] -= gr * d[i] + gi * c[i]; E += a[i] * a[i] + b[i] * b[i]; hb[i] = Math.max(g2 * (.25 * py[i - 1] + .5 * py[i] + .25 * py[i + 1]) / 65536 + add, hb[i] * o.hold); R += hb[i]; } E /= n * 65536; R *= r / n;
        // his leftovers and the room are learned apart, each by its share in what was expected
        const x = E / (6 * R + this.N[j] + o.floor); if (x > 1) sum += Math.min(12, 10 * Math.log10(x)); const bar = R + this.N[j], sh = R / bar; if (E > bar) { this.r[j] = Math.min(o.rmax, r * (1 + o.up * slow * sh)); this.N[j] *= 1 + o.up * slow * (1 - sh); } else { this.r[j] = Math.max(.003, r * (1 - o.down * slow * sh)); this.N[j] = Math.max(1e-10, this.N[j] * (1 - 2 * o.down * slow * (1 - sh))); }
        const f = Math.sqrt(o.fill * this.N[j]) * 256 * .7071 * 1.18; for (let i = ed[j]; i < ed[j + 1]; i++) { const e = (a[i] * a[i] + b[i] * b[i]) / 65536, G = Math.max(0, Math.min(1, (e / (o.T * r * hb[i] + o.floor) - 1) * o.knee)); a[i] *= G; b[i] *= G; if (G < 1) { this.seed = (Math.imul(this.seed, 1103515245) + 12345) | 0; const q = (this.seed >>> 8) / 16777216 * 6.283185, z = f * Math.sqrt((1 - G * G) * -Math.log(((Math.imul(this.seed, 69069) >>> 8) + 1) / 16777217)); a[i] += z * Math.cos(q); b[i] += z * Math.sin(q); } } }
      this.sc = Math.max(this.sc * .5, sum / J); for (let j = 0; j < J; j++) room += this.N[j] / J; this.room = 10 * Math.log10(room + 1e-12);
      for (let i = 0; i < LO; i++) a[i] = b[i] = 0; for (let i = HI; i <= H; i++) a[i] = b[i] = 0; for (let i = 1; i < H; i++) { a[W - i] = a[i]; b[W - i] = -b[i]; } this.fft(a, b, true); for (let i = 0; i < H; i++) { this.out[i] = a[i] * w[i] + this.ov[i]; this.ov[i] = a[H + i] * w[H + i]; } return this.out;
    }
  }
  root.Open = Open; if (typeof module !== "undefined" && module) module.exports = { Open };
})(typeof globalThis !== "undefined" ? globalThis : this);

// ---- Atlas's voice and ear together, inside the sound thread. One listener never closes: it hears the room with Atlas taken out of it, also
// while he talks. When it hears a voice he takes a breath at the end of the word, and in that short silence it is decided whether it was somebody.
// Thirty seconds of exact nothing, and the browser lets the loudspeaker go to sleep. It wakes with another delay, and all that was learned of the way back is wrong:
// he heard himself, and stopped himself. So there is always something, far below what a loudspeaker can say.
const WHISPER = 1e-7;
class Ear extends AudioWorkletProcessor {
  constructor(options) {
    super(); const { Aec, Gate } = globalThis.AEC; this.aec = new Aec({ P: 24 }); this.gate = new Gate(); this.open = new globalThis.Open(); this.ps = new Float32Array(16); this.ss = new Float32Array(16); this.k = 0; this.rx = 0; this.lock = 0; this.calmFor = 0; this.lost = 0; this.LV = new Float32Array(128 * 16); this.LH = new Float32Array(128 * 16); this.hp = new Float32Array(256); this.hE = new Float64Array(16); this.rq = new Float64Array(16).fill(3e-8); this.wet = new Float64Array(16); this.cs = 0;
    const T = this.T = 60; this.h = new Float64Array(T); let s = 0; for (let i = 0; i < T; i++) { const x = i - (T - 1) / 2, w = .54 - .46 * Math.cos(2 * Math.PI * i / (T - 1)); s += this.h[i] = Math.sin(2 * Math.PI * 7200 / 48000 * x) / (Math.PI * x) * w; } for (let i = 0; i < T; i++) this.h[i] /= s;
    this.mz = new Float64Array(T); this.vz = new Float64Array(T); this.at = 0; this.third = 0; this.m = new Float32Array(256); this.v = new Float32Array(256); this.n = 0;
    this.lines = {}; this.line = null; this.pos = 0; this.mode = "idle"; this.g = 0; this.cut = 0; this.armed = false; this.blocks = 0; this.loud = 0; this.D = 14; this.rest = 0; this.hits = new Uint8Array(32); this.near = 0; this.M = this.E = 0; this.C = 0; this.under = -90; this.breaths = 0; this.from = 0; const S = {}; this.qr = S.qr || -60; this.tr = S.tr || 40; this.early = S.early === undefined ? 1 : S.early; this.cm = S.cm || 0; this.un = S.un || 0; this.lq = S.lq || 0; this.ep = S.ep || .3; this.s1 = S.s1 || .15; this.s2 = S.s2 || .2; this.vd = S.vd || .9992; this.v1 = S.v1 || .4; this.ow = S.ow || .85; this.long = 0; this.fs = S.fs === undefined ? .5 : S.fs; this.lg = S.lg || .45; this.sd = S.sd === undefined ? .005 : S.sd; this.kp = S.kp === undefined ? 5 : S.kp; this.ft = S.ft === undefined ? .1 : S.ft; this.a5 = S.a5 === undefined ? 1 : S.a5; this.se = S.se || 1.5; this.vs = S.vs === undefined ? 1 : S.vs; this.lk0 = S.lk0 || 30; this.tr = S.tr || 40; this.nz = S.nz || -46; this.least = S.least || 1e-7; this.lk = S.lk || .8; this.ln = S.ln || 3; this.b1 = S.b1 || .4; this.b2 = S.b2 || .5; this.b3 = S.b3 || .95; this.b4 = S.b4 || 3.2; this.tail = 0; this.tm = 6; this.bp = 11; this.rp = 1e-6;
    const w = options.processorOptions.vad; this.fd = 1; this.v2 = new globalThis.Vad(w); this.vad = new globalThis.Vad(this.v2); this.two = new Float32Array(512); this.tw = new Float32Array(512); this.top = new Float64Array(3); this.po = this.pf = this.pg = this.sure = this.sing = 0; this.stopped = false; this.held = 0; this.vain = 0; this.loudRoom = false; this.dc = S.dc || .01; this.dt = S.dt || .002; this.on = false; this.back = 0; this.lv = new Float64Array(156); this.lw = new Float64Array(156); this.lc = 0; this.rp0 = 1e-6; this.heard = 0; this.peak = 0; this.fell = 0;
    this.his = new Float32Array(32000); this.often = 48 * (S.often || 1200); this.lastEar = 0; this.next = 0; this.noisy = -90;
    this.port.onmessage = e => { const d = e.data; if (d.load) { const l = this.lines[d.load] = d.map || this.map(d.pcm); l.n = l.pcm.length; l.open = false; } if (d.more) this.more(d); if (d.drop) delete this.lines[d.drop];
      if (d.his) { this.armed = false; if (!this.stopped) { this.stopped = true; this.rp0 = this.rp; } this.lc = 0; this.tv = this.sing >= .5 && this.tq[0] > -50 && this.tn[0] >= 50; this.till = d.on ? this.ti + 60 : 0; this.far = 0; this.best = !d.on ? -99 : d.on > 1 ? 99 : Math.max(this.hitD, ...this.td); this.tg.fill(0); } if (d.his === 0) { this.stopped = false; this.heard = 0; this.tv = false; this.far = 0; } if (d.vain) { if (this.others()) { this.shy = Math.min(6, this.shy + this.ns); const u = Math.max(0, Math.min(4 - this.rose, this.hitD)); this.tq[0] += u; this.tq[1] += u; this.rose += u; } this.hitD = 0; } if (d.say) this.want = -99; if (d.say && !this.lines[d.say]) this.port.postMessage({ said: true }); else if (d.say) { this.cut = 0; if (this.stopped && d.gaveUp && this.blocks - this.heard < 30) this.sing = 1; this.line = this.lines[d.say]; this.pos = d.again ? this.back : 0; this.mode = "talk"; this.armed = !!d.armed; this.lastEar = this.pos; this.next = this.armed ? this.comma() : 0; this.rest = this.blocks + 6; this.rx = 0; this.ps.fill(0); this.ss.fill(0); this.stopped = this.bye = this.hole = false; this.dry = 0; this.loud = this.blocks - this.D; this.top.fill(0); this.hits.fill(0); this.th.fill(0); this.hitD = 0; } if (d.hush) { this.fade(); this.armed = false; } };
    this.pc = new Int16Array(1536); this.pm = this.dry = 0; this.bye = this.hole = this.cw = false; this.cp = 0; this.wx = this.wy = this.wm = this.wn = this.wa = this.anew = this.share = 0; this.gain = 1;
    this.tq = new Float64Array(2).fill(-60); this.tn = new Float64Array(2); this.tz = new Float64Array(2); this.tp = new Float64Array(3); this.ty = new Float64Array(4); this.td = new Float64Array(8).fill(-99); this.th = new Uint8Array(8); this.tg = new Uint8Array(8);
    // the last way that was good, what it would have heard (yg) beside what was heard (mg), one second of both
    this.bad = 0; this.xa = this.xc = this.prior = 0; this.tiny = false; this.flat = false; this.movedAt = -99; this.odd = 0; this.pend = 0; this.seenD = this.seenN = -9999; this.sh = S.sh === undefined ? .66 : S.sh; this.gap = this.worst = this.clock0 = 0; this.lastHole = -999; this.sf0 = this.sfl = -99; this.rat = this.rnow = 0; this.good = null; this.kept = 0; this.want = -99; this.mg = new Float32Array(16384); this.yg = new Float32Array(16384); this.gy = new Float32Array(256); this.gn = this.gl = 0; this.fat = -99; this.rho = [0, 0, 0]; this.known = false; this.moves = 0; this.doubt = 0; this.sf = globalThis.AEC.FFT(4096); this.sa = new Float64Array(4096); this.sb = new Float64Array(4096); this.pa = new Float64Array(1921); this.pb = new Float64Array(2945); this.t0 = 0; this.slip = this.slip0 = 0; this.low = 1e9; this.work = 0;
    this.quick = !!options.processorOptions.quick; if (options.processorOptions.path) { this.aec.take(options.processorOptions.path, 0); this.keep(); }
    this.kn = S.kn === undefined ? 1 : S.kn; this.hw = S.hw === undefined ? 1 : S.hw; this.fd = S.fd === undefined ? 1 : S.fd; this.sg = S.sg || .5; this.wt = S.wt || 100; this.wd = S.wd === undefined ? .5 : S.wd; this.w2 = S.w2 || 45; this.rn = S.rn || .9; this.els = S.els === undefined ? .72 : S.els; this.am = S.am === undefined ? 70 : S.am; this.zs = S.zs || .45; this.el1 = S.el1 || .88; this.w0 = S.w0 || 12;
    this.ti = this.pow = this.yy = this.loudHim = this.till = this.far = this.hitD = this.rose = 0; this.best = -99; this.tv = false; this.by = ""; this.shy = options.processorOptions.shy || 0; this.nv = S.nv || 4; this.nh = S.nh || 2; this.nt = S.nt || 3; this.nn = S.nn || 5; this.ns = S.ns === undefined ? 1 : S.ns;
  }
  // his voice ends within 6 ms and not at once, so that nothing clicks
  fade() { if ((this.mode === "talk" || this.mode === "end") && this.g > 0 && this.line && this.pos < this.line.n) { this.mode = "end"; this.bye = true; } else { this.mode = "idle"; this.g = 0; this.cut = 0; this.bye = false; } }
  // where a word ends: the loudness of every 5 ms
  map(pcm) { const n = Math.floor(pcm.length / 240), f = new Float32Array(n); let top = 0; for (let i = 0; i < n; i++) { let s = 0; for (let j = -240; j < 480; j += 3) { const v = pcm[i * 240 + j] || 0; s += v * v; } f[i] = s / 240; if (f[i] > top) top = f[i]; } // his own commas: soft for 55 ms or more, away from the ends
    const soft = top * .0025, stops = []; let a = -1; for (let i = 0; i <= n; i++) { const q = i < n && f[i] < soft; if (q && a < 0) a = i; if (!q && a >= 0) { if (a > 40 && i < n - 30 && i - a >= 11) stops.push([a * 240, (i - 2) * 240]); a = -1; } } return { pcm, f, soft, stops }; }
  // a line whose end has not arrived: { more: id, from: how much of it is here already, pcm, map: { f, soft, stops } of all that has come, end }. n is how much there is, open: more will come
  more(d) {
    let l = this.lines[d.more]; if (!l) { if (d.from) return; l = this.lines[d.more] = { pcm: d.end ? d.pcm : new Float32Array(Math.max(192000, 2 * d.pcm.length)), n: 0, open: true }; } if (!l.open || d.from !== l.n) return;
    const n = l.n + d.pcm.length; if (n > l.pcm.length) { const p = new Float32Array(2 * n); p.set(l.pcm.subarray(0, l.n)); l.pcm = p; } if (l.pcm !== d.pcm) l.pcm.set(d.pcm, l.n); l.n = n; l.f = d.map.f; l.soft = d.map.soft; l.stops = d.map.stops; l.open = !d.end;
    // a comma that was not known yet when the next one was looked for
    if (this.line === l && this.mode === "talk" && this.armed && !this.cut) this.next = this.comma(true);
  }
  // the next comma worth listening in: a long one always, a short one only when he has not listened for a while (again: more of the line has come, the question is the one from before)
  comma(again) { if (!again) { this.cw = !!(this.cm || this.sing > .3 || this.vain > 1.5); this.cp = this.pos; } for (const [a, b] of this.line.stops) if (b > Math.max(this.cp, this.pos) + 480 && this.cw && (b - a > 9600 || a - this.lastEar > this.often)) return b; return 0; }
  // the first soft spot in the next 220 ms, or the softest one
  spot() { const { f, soft } = this.line, a = Math.ceil(this.pos / 240) + 1, b = Math.min(f.length - 1, a + 44); let best = a; for (let i = a; i <= b; i++) { if (f[i] < soft) return i * 240; if (f[i] < f[best]) best = i; } return best * 240; }
  // the end of a word in the next 220 ms, if there is one; and the next pause of his own, a second and a half ahead at the most
  soft() { const { f, soft } = this.line, a = Math.ceil(this.pos / 240) + 1, b = Math.min(f.length - 1, a + 44); for (let i = a; i <= b; i++) if (f[i] < soft) return i * 240; return 0; }
  pause() { for (const [a, b] of this.line.stops) if (b > this.pos + 480) return a - this.pos < 72000 ? b : 0; return 0; }
  fir(z) { let s = 0, k = this.at; for (let i = 0; i < this.T; i++) { s += this.h[i] * z[k]; k = k ? k - 1 : this.T - 1; } return s; }
  process(I, O) {
    const wall = Date.now(); if (this.clock0 && wall - this.clock0 > this.gap) this.gap = wall - this.clock0; this.clock0 = wall;      // how long the sound thread was not called: more than it needs, and there was a hole in his voice
    const mic = I[0] && I[0][0], out = O[0], n = out[0].length;
    for (let i = 0; i < n; i++) {
      let v = 0; if (this.mode === "talk" || this.mode === "end") {
        if (this.mode === "talk" && this.next && !this.cut && this.pos >= this.next - 480) { this.cut = this.next; this.why = null; } if (this.mode === "talk" && this.cut && this.pos >= this.cut) this.mode = "end";
        if (this.bye && this.g <= 1 / 288) { this.bye = false; this.mode = "idle"; this.g = 0; this.cut = 0; } else {
        const l = this.line, thin = l.open && this.mode === "talk" && l.n - this.pos < (this.hole ? 48000 : 289); this.g += this.mode === "end" || thin ? -1 / 288 : (1 - this.g) * .01; this.hole = thin && this.g <= 0;
        if (this.hole) { this.g = 0; this.dry++; } else if (this.g <= 0) { this.g = 0; this.mode = "hear"; this.pos = this.cut; this.cut = 0; this.from = this.blocks; }
        else if (this.pos < l.n) v = l.pcm[this.pos++] * this.g; else if (!l.open) { if (!this.bye) this.port.postMessage({ said: true, dry: Math.round(this.dry / 48) }); this.bye = false; this.mode = "idle"; this.cut = 0; } }
      }
      for (const c of out) c[i] = v || WHISPER; this.at = (this.at + 1) % this.T; this.mz[this.at] = mic ? mic[i] : 0; this.vz[this.at] = v;
      if (++this.third === 3) { this.third = 0; this.m[this.n] = this.fir(this.mz); this.v[this.n] = this.fir(this.vz); if (++this.n === 256) { this.n = 0; this.block(); } }
    }
    return true;
  }
  block() {
    const clock = Date.now(), G = this.gate, e = this.fd && this.blocks > 120 && this.blocks - this.loud > 28 + this.aec.bulk && !this.v.some(x => x) ? this.aec.idle(this.m) : this.aec.process([this.v], this.m); G.bands(G.pe, e, G.Eb); let a = 0, b = 0, c = 0; for (let i = 0; i < 256; i++) { a += this.m[i] * this.m[i]; b += e[i] * e[i]; c += this.v[i] * this.v[i]; } a /= 256; b /= 256; c /= 256; const n = ++this.blocks; { if (!this.t0) this.t0 = clock - n * 16; this.low = Math.min(this.low, clock - this.t0 - n * 16); if (!(n & 127)) { if (n === 128) this.slip0 = this.low; this.slip = this.low - this.slip0; this.low = 1e9; } } if (c > 2e-7) this.loud = n;
    if (this.fd) { const q = (n & 63) * 256; this.mg.set(this.m, q); if (this.good && n - this.loud < 26 + this.good.bulk) this.aec.ghost(this.good.W, this.good.Wi, this.gy, this.good.bulk); else this.gy.fill(0); this.yg.set(this.gy, q); if (c > 1e-4) { this.gl++; if (!this.good && !this.prior) { this.xa = Math.max(this.xa, a); this.xc = Math.max(this.xc, c); if (this.gl >= (this.anew ? 89 : 24)) { this.prior = 1; const most = 3 * this.xa / this.xc; this.tiny = most < .1; if (most < .1) { const A = this.aec; for (const w of A.W) w.fill(0); for (const w of A.Wi) w.fill(0); for (const v of A.V) for (let i = 0; i < v.length; i++) if (v[i] > most) v[i] = most; this.wx = this.wy = this.wm = this.wn = 0; } } } } }

    const since = n - this.loud; if (!since) this.tail = 0; else if (since < 60 && a > 4 * this.rp) this.tail = since;

    // 1. the listener that never closes: every 32 ms it hears the room with Atlas taken out of it, whether he talks or not
    const heard = this.open.step(this.m, this.aec.y); this.his.set(heard, (n * 256) % 32000); { const q = (n - 1) % 6 * 256; for (let i = 0; i < 256; i++) { const v = heard[i] * 32767; this.pc[q + i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; } } if (c > 1e-4) this.way(a); if (this.fd) { if (!this.known && (this.wn >= 40 && this.share >= .4 || this.gl >= 125)) { this.known = true; if (this.share >= .4) this.flat = false; } if (this.known && this.share >= .5 && this.wn >= 60 && !(n & 31) && (this.po < .5 || this.share >= .65)) { this.keep(); if (n - this.kept > 300 && this.share >= .55) { this.kept = n; this.port.postMessage({ path: this.aec.path() }); } } if (this.good && this.gl >= 16 && n - this.loud < 3 && n - this.fat >= 8 && (!this.known || this.wn >= 12 && this.share < .42)) this.look(); } if (this.open.sure && this.open.fit < this.ft) this.lost = Math.max(this.lost, 30); else if (this.lost) this.lost--; this.tw.set(heard, n & 1 ? 0 : 256);
    { const q = n & 127, x = this.aec.X[this.aec.head], y = this.aec.Y[this.aec.head], g = G.edge; G.bands(this.hp, heard, this.hE); for (let j = 0; j < 16; j++) { let s = 0; for (let i = g[j]; i < g[j + 1]; i++) s += x[i] * x[i] + y[i] * y[i]; this.LV[q * 16 + j] = Math.log(s / (g[j + 1] - g[j]) / 65536 + 1e-7); this.LH[q * 16 + j] = Math.log(this.hE[j] + 1e-8 + .5 * Math.pow(10, this.open.room / 10)); } } for (let j = 0; j < 16; j++) this.pow += this.hE[j] * (G.edge[j + 1] - G.edge[j]); for (let i = 0; i < 256; i++) this.yy += this.aec.y[i] * this.aec.y[i] / 256;
    const up = (v, yes) => yes ? Math.min(9, v + 1) : Math.max(0, v - 1), quiet = this.open.room < this.qr;
    if (!(n & 1)) { const p = this.po = this.v2.step(this.tw), x = this.open.sc; this.open.busy = p > .5; const k = ++this.k & 15; this.ps[k] = p; this.ss[k] = x; this.rx = up(this.rx, p > .8 && x > 1.5); if (this.lock && (--this.lock < 1 || p < .35 && x < .6)) { this.lock = 0; this.rx = 0; this.ps.fill(0); this.ss.fill(0); }
      // as long as he talks and the listener stays calm, what it says later can be trusted; when the way back suddenly changed, what is heard may be Atlas himself, and then only the silence decides
      if (p > this.pm) this.pm = p; this.long += ((p > .5 ? 1 : 0) - this.long) * .004; // how much of the last 8 seconds sounded like a voice: a singer fills them, a person who cuts in does not
      this.over(p);
      if (this.armed && this.mode === "talk" && this.sing > 0) this.sing = Math.max(0, Math.min(1, this.sing + (p < .15 ? -this.sd : p > .7 && this.sing > .3 && this.long > this.lg ? .02 : 0)));
      if (c > 1e-4 && this.mode === "talk") this.calmFor = p < .4 ? Math.min(200, this.calmFor + 1) : Math.max(0, this.calmFor - 2); }
    if (n % 6 === 0) { const pcm = this.pc.buffer; this.port.postMessage({ pcm, n, p: this.pm, far: this.far }, [pcm]); this.pc = new Int16Array(1536); this.pm = 0; }
    const P = (L, of) => { let s = 0; for (let i = 0; i < of; i++) if (this.ps[(this.k - i) & 15] > L) s++; return s; }, X = (L, of) => { let s = 0; for (let i = 0; i < of; i++) if (this.ss[(this.k - i) & 15] > L) s++; return s; }, tired = Math.floor(this.vain); this.vain *= this.vd;

    // 2. in the silence: the way back to the microphone takes D blocks, and from then on whatever sounds is not Atlas
    const clean = n - this.loud - this.D, rq = this.rq, wet = this.wet, E = G.Eb; let s3 = 0, n3 = 0, room = 0; for (let j = 0; j < 16; j++) { wet[j] = Math.max(clean > 0 ? 0 : E[j], wet[j] * .62); const d = 10 * Math.log10(E[j] / (rq[j] * 2.5 + .12 * wet[j] + this.least) + 1e-9); if (d > 0) { s3 += Math.min(12, d); n3++; } room += rq[j]; }
    const here = clean > 0 && s3 / 16 > this.lk && n3 >= this.ln ? 1 : 0; this.cs = s3 / 16; this.hits[n & 31] = here; let got = 0, all = 0; for (let i = 0; i < Math.min(16, clean); i++) { const v = this.hits[(n - i) & 31]; all += v; if (i < 8) got += v; }
    // is it a human voice? A second listener starts afresh in every silence, on the bare microphone
    if (clean <= 0) { this.pf = this.pg = 0; this.top.fill(0); this.on = false; } else { if (!this.on && !(n & 1)) { this.on = true; this.vad.reset(); } if (this.on) { this.two.set(this.m, n & 1 ? 256 : 0); if (n & 1) { this.pg = this.pf; this.pf = this.vad.step(this.two); } } const q = this.top, x = s3 / 16; if (x > q[0]) { q[2] = q[1]; q[1] = q[0]; q[0] = x; } else if (x > q[1]) { q[2] = q[1]; q[1] = x; } else if (x > q[2]) q[2] = x; }
    const now = Math.max(this.pf, this.pg), sure = this.sure = now < .12 ? Math.min(.2, now) : .5 * this.po + .5 * now; this.noisy = 10 * Math.log10(room + 1e-12); const loud = this.loudRoom = this.noisy > this.nz, sings = this.sing > .5;      // sings: the room itself sounds like a voice, so a voice alone proves nothing
    // maybe: worth a breath. surely: worth stopping in the breath. at once: worth stopping in the middle of a word. In a quiet room a weak voice is enough if something also stands out of the room; over a song the voice alone has to be clear
    const sus = this.lock || tired > 2 ? 0 : sings ? (this.rx >= 6 ? 3 : 0) : quiet ? (P(this.s1, 4) >= 3 + tired || P(this.s1, 3) >= 2 && X(.6, 8) >= 1 + tired || P(this.s2, 3) >= 2 + tired ? 1 : X(this.se, 3) >= 2 + tired ? 2 : 0) : (tired > 1 ? P(.8, 3) >= 2 : P(.7, 3) >= 2 + tired || this.un && !tired && P(.5, 6) >= 5) ? 1 : 0;
    const surely = this.mode !== "talk" && !this.lost && this.calmFor >= this.tr / 2 && (quiet ? (this.lq ? P(.4, 3) >= 2 && X(.6, 8) >= 2 || P(.6, 4) >= 3 || P(.4, 5) >= 4 : P(.5, 4) >= 3 && X(.6, 8) >= 2 || P(.4, 3) >= 2 && X(.6, 4) >= 2 && clean > 0 || P(.7, 4) >= 3) : this.vs > 1 ? P(.85, 3) >= 2 || P(.8, 4) >= 3 && X(.6, 8) >= 1 || P(.7, 5) >= 4 && X(1, 8) >= 1 : this.vs ? P(.85, 3) >= 2 || P(.8, 5) >= 4 || P(.75, 5) >= 4 && X(1, 8) >= 1 : P(.8, 3) >= 2 || P(.7, 5) >= 4 && X(.6, 8) >= 1), atOnce = !this.lost && this.calmFor >= this.tr && (quiet ? P(.5, 4) >= 3 && X(.6, 8) >= (this.lq ? 1 : 2) || this.lq && P(.7, 4) >= 3 : P(.8, this.a5 ? 5 : 4) >= (this.a5 ? 4 : 3));
    const known = !this.fd || this.known; let voice = known && this.armed && this.sing < .3 && !this.lock && this.open.fit > this.fs && this.open.fit < 1.7 && (surely || atOnce), self = 0;
    // in the first seconds, and after a stumble, it has not been calm for long enough to trust a voice. Then the way tells: a voice, and most of what is heard is not what the loudspeaker played
    if (this.fd && this.wd && this.good && known && this.armed && quiet && !voice && !this.lost && !this.lock && this.sing < .3 && this.calmFor < this.tr && P(.5, 4) >= 3) { if (n - this.fat >= 3) { if (this.look()) this.odd = 0; else this.odd = this.rnow < this.wd && (Math.abs(this.rat) <= 6 || this.rho[0] < .5) ? this.odd + 1 : 0; } if (this.odd >= (this.rho[1] < .62 ? 2 : 4) && this.open.fit > this.fs && this.open.fit < 1.7) voice = true; } else if (P(.5, 4) < 2) this.odd = 0;
    if (voice && Math.max(this.own(30), this.own(44)) > this.ow) { if (!(this.fd && this.good && known)) { voice = false; self = 4; this.lost = 90; this.calmFor = 0; } else { if (n - this.sfl > 30) this.sf0 = n; this.sfl = n; if (n - this.fat > 5 && this.look()) { voice = false; self = 4; } else if (!(this.rnow > .45 && Math.abs(this.rat) <= 6 || n - this.sf0 > 25 && (this.rho[0] < .35 || Math.abs(this.rat) <= 6))) voice = false; } }
    if (voice && this.fd && this.good && n - this.movedAt < this.am) { if (n - this.fat > 1 && this.look() || Math.abs(this.rnow) >= .5) voice = false; }
    const tv = this.others(); if (voice && tv && this.loudHim < this.nv) voice = false;
    this.by = ""; if (known && !voice && !self && this.armed && (tv || this.sing >= .3) && !this.lost && !this.lock && !(n & 1) && this.open.fit > this.fs && this.open.fit < 1.7 && this.loudHim >= this.nn) { if (Math.max(this.own(30), this.own(44)) > this.ow) this.th.fill(0); else { voice = true; this.by = "near"; } }
    const him = voice || (!tv || this.loudHim >= this.nh) && clean >= (loud ? 8 : 6) && all >= 3 && (sings ? this.po > this.b3 && this.top[2] > this.b4 : sure > (loud ? this.b2 : this.b1)) && (!this.fd || this.tiny || Math.max(this.own(30), this.own(44)) < this.els), maybe = clean > 0 && (sings ? this.po > .9 && this.top[2] > .6 * this.b4 : sure > .22);
    // the room as it is without him: its louder moments, band by band, and whether it sounds like a voice
    if (clean > 0) { const his = him && this.armed || this.mode === "idle" && this.stopped && this.po > .4 && !sings; this.held = his ? 25 : Math.max(0, this.held - 1); const f = this.held ? .04 : clean < 3 ? .3 : maybe && !sings && (this.armed || this.stopped) ? .15 : 1, up = 1 + .3 * f; for (let j = 0; j < 16; j++) rq[j] = E[j] > rq[j] ? rq[j] * up : Math.max(1e-10, rq[j] * Math.pow(E[j] / rq[j] + 1e-6, this.dc * f) * (1 - .002 * f)); this.rp = Math.max(1e-9, this.rp * (a > this.rp ? up : 1 - .035 * f));
      // a voice while nobody is expected to talk, or one that is not louder than the room was: it is a song or a radio, and that is not forgotten quickly
      if (!(n & 1)) { if (this.stopped) ; else if (!this.armed) { if (clean > 8) this.sing = Math.max(0, Math.min(1, this.sing + (this.po > .6 ? .12 : -.004))); } else if (clean === 8 || clean === 9) this.sing = Math.max(0, Math.min(1, this.sing + (sure > .6 && !all ? .2 : sure < .2 ? -.03 : 0))); }
    } else for (let j = 0; j < 16; j++) if (E[j] < rq[j]) rq[j] *= Math.pow(E[j] / rq[j] + 1e-6, this.dt);

    // he has stopped, and in all this time the sound never fell back to the quiet that was there before. A person has gaps; this is a song that has just started
    if (this.stopped && clean > 0) { if (this.po > .5) this.heard = n; this.lv[this.lc++ % 156] = a; if (this.lc >= 100 && !(n & 7) && this.sing < .9) { const L = Math.min(156, this.lc), w = this.lw.subarray(0, L); w.set(this.lv.subarray(0, L)); w.sort(); let mean = 0; for (let i = 0; i < L; i++) mean += w[i] / L; const low = w[Math.floor(L / 10)]; if (mean < 32 * low && low > (this.rp0 > 2.5e-5 ? 8 : 2.5) * this.rp0) { this.sing = .8; this.top.fill(0); this.hits.fill(0); } } }
    // two silences in a row far under what was learned: the song is over, and he should not have to shout over a song that is not there
    if (clean > 0 && !this.stopped) { let s = 0; for (let j = 0; j < 16; j++) s += E[j]; this.peak = clean === 1 ? s : Math.max(this.peak, s); if (clean === 6) { this.fell = this.peak * 40 < room ? this.fell + 1 : 0; if (this.fell > 1) { const k = 4 * this.peak / room; for (let j = 0; j < 16; j++) rq[j] = Math.max(1e-10, rq[j] * k); this.rp = Math.max(1e-9, 4 * a); this.sing = 0; this.fell = 0; } } }

    // before he stops: is this voice his own, a little later than it used to be?
    if (this.armed && him) { if (this.fd && (n === this.movedAt || this.good && n - this.fat > 2 && this.look())) { this.hits.fill(0); if (this.mode === "hear") { this.mode = "talk"; this.rest = n + 6; } return; } return this.stop(a, b, all); }
    if (this.hw) {      // a silence in the middle of his words sounds like a fault. A weak sign waits for the next place where he is silent anyway, and is forgotten if nothing follows it; a clear one takes the end of a word
      const strong = sus && !tv && P(.5, 4) >= 3, lasts = strong && P(.5, 8) >= 6; if (lasts && this.good && known && this.mode === "talk" && !this.cut && n - this.fat >= 3 && n - this.lastHole > this.w2) this.look();
      const his = lasts && this.good && n - this.fat < 3 && Math.abs(this.rat) <= 6 && this.rnow > this.rn; if (sus && !his && this.movedAt !== n) { this.want = n; this.why2 = sus; } const alien = !this.good && strong && !(n & 1) && this.mode === "talk" && !this.cut && n > this.rest && n - this.lastHole > this.w0 && Math.max(this.own(30), this.own(44)) < this.el1;
      if (this.mode === "talk" && this.cut && this.why && n - this.want > 40 && this.pos < this.cut - 2400) this.cut = 0;
      if (this.mode === "talk" && !this.cut && this.armed && (known || alien) && !(!this.good && this.line.open && this.line.n - this.pos < 12000) && n > this.rest && n - this.want < 30 && n - this.lastHole > (alien ? this.w0 : lasts && !his || !this.good ? this.w2 : this.wt)) { const at = !this.good ? this.spot() : strong ? this.soft() : this.pause(); if (at) { this.cut = at; this.why = this.why2; } }
    } else if (this.mode === "talk" && !this.cut && this.armed && (sus || self) && n > this.rest && !(this.line.open && this.line.n - this.pos < 12000)) { this.cut = this.spot(); this.why = self || sus; }
    if (clean === 6 && !maybe && !all && since > this.tail + 3) { this.tm = Math.max(this.tail, this.tm - .2); this.D = Math.min(48, Math.max(this.bp + 3, Math.ceil(this.tm) + 1)); }
    if (this.mode === "hear" && (this.early && this.why && !sings && n - this.from > 5 && P(this.ep, 3) === 0 && X(.5, 2) === 0 || clean >= (loud ? 8 : 7) && !maybe && !(this.kp && !sings && P(.7, 14) >= this.kp) || clean >= 18)) { this.breaths++; this.lastHole = n; if (this.why) { this.vain += this.v1; this.lock = this.lk0; } this.mode = "talk"; this.lastEar = this.pos; this.next = this.comma(); this.rest = n + 6; this.port.postMessage({ breath: (n - this.from) * 16, own: !this.why, why: this.why || 0, all, pm: sure, top: this.top[2], sing: this.sing, room: this.noisy }); }

    this.near = him || this.po > .6 && !sings ? 12 : Math.max(0, this.near - 1); if (!this.near && a > 3e-4) { this.M = this.M * .996 + a; this.E = this.E * .996 + b; this.C++; }
    { const took = Date.now() - clock; this.work += (took - this.work) * .004; if (took > this.worst) this.worst = took; }
    // what is used for the first time is slow the first time: that is over before he begins to talk
    const n0 = this.quick ? 8 : 40; if (this.fd && n >= n0 && n < n0 + 32 && !this.line) { const A = this.aec; A.ghost(A.W, A.Wi, this.gy, 0); this.gy.fill(0); if (!(n & 7)) { this.find(); this.tight(); this.nigh = 0; this.own(30); this.own(44); A.path(); } if (n === n0 + 31 || this.quick && !(n & 7)) { this.rho = [0, 0]; this.rat = this.rnow = 0; this.fat = -99; } }
    if (n % 6 === 0) this.port.postMessage({ gap: this.gap, worst: this.worst, slip: this.slip, work: this.work, known: this.known, moves: this.moves, hole: this.mode === "talk" && this.hole, dry: Math.round(this.dry / 48), share: this.share, gain: this.gain, mark: this.tq[0], best: this.best, tv: this.tv, shut: this.far, shy: this.shy, at: this.pos / 48000, fit: this.open.fit, near: this.near > 0, mic: 10 * Math.log10(a + 1e-12), left: 10 * Math.log10(b + 1e-12), voice: 10 * Math.log10(c + 1e-12), score: this.open.sc, open: this.po, room: this.open.room, calm: this.calmFor, gone: this.C > 60 ? 10 * Math.log10(this.E / (this.M + 1e-12)) : null, under: this.noisy, delay: this.bp * 16, D: this.D, tail: Math.round(this.tm * 16), mode: this.mode, p: clean > 0 ? sure : null, sing: this.sing }), this.gap = this.worst = 0;
    if (n % 60 === 0) { let best = 0, bp = 0, sum = 0; for (let p = 0; p < this.aec.P; p++) { let s = 0; const w = this.aec.W[p], q = this.aec.Wi[p]; for (let i = 8; i < 200; i += 3) s += w[i] * w[i] + q[i] * q[i]; sum += s; if (s > best) { best = s; bp = p; } } if (best > .5 * sum) { this.bp = bp + this.aec.bulk; this.D = Math.min(48, Math.max(this.bp + 3, Math.ceil(this.tm) + 1)); } }
  }
  keep() { const A = this.aec, g = this.good || (this.good = { W: A.W.map(() => new Float64Array(257)), Wi: A.W.map(() => new Float64Array(257)), V: A.W.map(() => new Float64Array(257)) }); g.bulk = A.bulk; for (let p = 0; p < A.P; p++) g.V[p].set(A.V[p]); for (let p = 0; p < A.P; p++) { g.W[p].set(A.W[p]); g.Wi[p].set(A.Wi[p]); } }
  // When the sound of the phone stumbles, everything after it comes later, by a tenth of a second and more, on the very same way. The last half second that was heard, against one second of
  // what the good way expected, at every delay up to a quarter of a second to both sides (at 4000 a second, then exactly). rho: how alike at the best place, at the place where it should be
  find() {
    const e4 = (this.blocks + 1) * 64, T = e4 - 1920, { sa: a, sb: b, pa, pb, mg, yg } = this, q = (x, j) => { j <<= 2; return .25 * (x[j & 16383] + x[(j + 1) & 16383] + x[(j + 2) & 16383] + x[(j + 3) & 16383]); }; this.fat = this.blocks; a.fill(0); b.fill(0);
    for (let i = 0; i < 1920; i++) { const v = a[i] = q(mg, T + i); pa[i + 1] = pa[i] + v * v; } for (let j = 0; j < 2944; j++) { const v = b[j] = q(yg, T - 1024 + j); pb[j + 1] = pb[j] + v * v; } this.sf(a, b, false);
    for (let k = 0; k <= 2048; k++) { const l = (4096 - k) & 4095, zr = a[k], zi = b[k], wr = a[l], wi = b[l], mr = zr + wr, mi = zi - wi, yr = zi + wi, yi = wr - zr, r = (mr * yr + mi * yi) / 4, i = (mr * yi - mi * yr) / 4; a[k] = r; b[k] = i; a[l] = r; b[l] = -i; } this.sf(a, b, true);
    let best = 0, at = 0, zero = 0; const top = pb[2944]; for (let s = 0; s <= 1984; s++) { const c = Math.min(1920, 2944 - s), ey = pb[Math.min(2944, s + 1920)] - pb[s]; if (ey < .12 * top) continue; const r = a[s] / Math.sqrt(pa[c] * ey + 1e-9); if (Math.abs(s - 1024) <= 6 && r > zero) zero = r; if (r > best) { best = r; at = 1024 - s; } } this.rho = [best, zero]; this.rat = at; { let m = 0, u = 0, v = 0; for (let i = 1280; i < 1920; i++) { const x = q(mg, T + i); for (const k of [0]) { const y = q(yg, T + i - k); m += x * y; u += x * x; v += y * y; } } this.rnow = m / Math.sqrt(u * v + 1e-9); } this.nigh = 0; if (Math.abs(at) <= 6 && best >= this.sg) { this.tight(); return 0; } if (Math.abs(at) <= 6 || best < this.sg || best - zero < .15) return 0;
    const E = (this.blocks + 1) * 256; let m = -1, d = 4 * at; for (let k = 4 * at - 6; k <= 4 * at + 6; k++) { let s = 0; for (let t = E - 7680; t < E; t++) if (t - k < E) s += mg[t & 16383] * yg[(t - k) & 16383]; if (s > m) { m = s; d = k; } } return d;
  }
  tight() { const { mg, yg } = this, E = (this.blocks + 1) * 256, A = E - 5120, Z = E - 26, sq = i => yg[i & 16383] * yg[i & 16383]; let m = -1, d = 0, z = 0, u = 0, v = 0; for (let t = A; t < Z; t++) { u += mg[t & 16383] * mg[t & 16383]; v += sq(t + 26); } for (let k = -26; k <= 26; k++) { let s = 0; for (let t = A; t < Z; t++) s += mg[t & 16383] * yg[(t - k) & 16383]; s /= Math.sqrt(u * v + 1e-9); v += sq(A - k - 1) - sq(Z - k - 1); if (k === 0) z = s; if (s > m) { m = s; d = k; } } if (Math.abs(d) >= 3 && Math.abs(d) < 26 && m >= this.sg && m - z > .15) this.nigh = d; }
  look() { const d = this.find(), [best, zero] = this.rho; if (this.nigh) { this.pend = 0; this.move(this.nigh); return true; } if (!d || best < this.sg || best - zero < .15) { if (this.known === false && zero >= .5) this.known = true; if (zero >= .45 && this.share < .25 && this.wn >= 30) this.move(0); this.pend = 0; return false; }
    if (best < this.sh && !(Math.abs(this.seenD - d) <= 60 && this.blocks - this.seenN <= 30)) { this.seenD = d; this.seenN = this.blocks; return ++this.pend < 3; }
    this.pend = 0; this.move(d); return true; }
  // the good way, d samples later
  move(d) {
    const A = this.aec, g = this.good, O = this.open; for (let p = 0; p < A.P; p++) { A.W[p].set(g.W[p]); A.Wi[p].set(g.Wi[p]); } const w = Math.max(0, Math.min(A.Q - A.P - 2, g.bulk + Math.round(d / 256))); A.take(A.path(), d - 256 * (w - g.bulk)); A.bulk = w; for (let p = 0; p < A.P; p++) { const v = A.V[p], u = g.V[p]; for (let i = 0; i < v.length; i++) if (u[i] > v[i]) v[i] = Math.min(.3, u[i]); } this.keep(); if (d) { const y = new Float32Array(16384), E = (this.blocks + 1) * 256; for (let t = E - 16384 + Math.max(0, d); t < E + Math.min(0, d); t++) y[t & 16383] = this.yg[(t - d) & 16383]; this.yg = y; }
    const k = d / 256; this.bp = Math.max(0, Math.round(this.bp + k)); this.tm = Math.max(4, Math.min(47, this.tm + k)); this.D = Math.min(48, Math.max(this.bp + 3, Math.ceil(this.tm) + 1)); O.r.fill(.08); O.gr.fill(1); O.gi.fill(0); for (let i = 0; i < 4; i++) { O.cr[i].fill(0); O.ci[i].fill(0); O.pp[i].fill(0); } O.cx = O.cp = 0; O.fit = 1;
    this.wx = this.wy = this.wm = this.wn = 0; this.share = 1; this.gain = 1; this.known = true; this.calmFor = Math.min(this.calmFor, 24); this.lost = Math.max(this.lost, 12); this.M = this.E = this.C = 0; this.vain = Math.max(0, this.vain - .8); this.ps.fill(0); this.ss.fill(0); this.want = -99; if (this.cut && this.why && this.mode === "talk") this.cut = 0; this.movedAt = this.blocks; if (d) this.port.postMessage({ moved: ++this.moves, by: d / 16, rho: this.rho });
  }
  // Is the way back to the microphone still the one that was learned? Over half a second of his loud words: how much of what the microphone hears it explains (share), and with
  // what gain. Measured on made-up phones: in a quiet room .43 and more, with somebody talking loudly on top .24, over a loud song .07, but there the gain stays at .73 and more.
  // After a sudden change of the delay both fall, to .25 and .65 and less. When hardly anything of him comes back (the volume is low) there is nothing to learn. Then it learns from nothing, as at the beginning of a talk; not more often than every three seconds of him
  size(k) { const A = this.aec, g = this.good, O = this.open; for (let p = 0; p < A.P; p++) for (let i = 0; i < 257; i++) { A.W[p][i] *= k; A.Wi[p][i] *= k; A.V[p][i] *= k * k; g.W[p][i] *= k; g.Wi[p][i] *= k; g.V[p][i] *= k * k; } for (let i = 0; i < 16384; i++) this.yg[i] *= k; this.wx *= k; this.wy *= k * k; this.gain = 1; O.cx *= k; O.cp *= k * k; O.fit = 1; this.M = this.E = this.C = 0; }
  way(a) {
    const o = this.open; this.wa = this.wa * .97 + a * .03; this.wx = this.wx * .97 + o.su; this.wy = this.wy * .97 + o.sp; this.wm = this.wm * .97 + o.sm; this.wn++; this.share = this.wx > 0 ? this.wx * this.wx / (this.wy * this.wm + 1e-9) : 0; this.gain = this.wx / (this.wy + 1e-9); if (this.fd && this.good && this.wn >= 16 && this.share >= this.zs && (this.gain > 1.5 || this.gain < .5) && this.gain > .003) this.size(this.gain); this.bad = this.share < .35 ? this.bad + 1 : 0;      // for how much of his talk the way has not fitted
    if (this.wn < 190 || this.wa < 4 * this.rp || !(this.share < .3 && (this.gain < .66 || this.gain > 1.7)) || this.fd && this.good && (this.bad < 75 || this.bad < 250 && (this.rho[1] >= .45 || this.rho[0] >= this.sg && this.rho[0] - this.rho[1] >= .15))) return; this.known = false; this.good = null; this.gl = 65; this.prior = this.xa = this.xc = 0; this.tiny = false;
    const A = this.aec, B = this.aec = new globalThis.AEC.Aec({ P: A.P }), O = this.open = new globalThis.Open(); B.bulk = this.flat ? 0 : A.bulk; this.flat = !this.flat; if (B.bulk !== A.bulk) { this.bp = Math.max(0, this.bp - A.bulk); this.tm = Math.max(4, this.tm - A.bulk); this.D = Math.min(48, Math.max(this.bp + 3, Math.ceil(this.tm) + 1)); } B.X = A.X; B.Y = A.Y; B.head = A.head; B.last = A.last; B.S.set(A.S); O.N.set(o.N); O.lm.set(o.lm); O.ov.set(o.ov); O.room = o.room; O.n = o.n;
    this.port.postMessage({ anew: ++this.anew, share: this.share, gain: this.gain }); this.wx = this.wy = this.wm = this.wn = 0; this.calmFor = 0; this.lost = Math.max(this.lost, 40); this.M = this.E = this.C = 0;
  }
  // Over a television or a singer a voice alone proves nothing. But he is beside the phone: he stands out of the loud moments that the room has had. Two marks are kept, one for
  // when Atlas is loud and one for when he is not, for a little of him is always left. A mark climbs three decibels a second and falls ten times slower, and waits while somebody
  // seems to talk, and in his turn. A stop that was for nobody teaches: that loudness was the room's, and for a while more is asked (shy, half of it is forgotten in 45 seconds).
  // In his turn the same marks say what is beside the phone and what is across the room (far): only the first is his
  over(p) {
    const i = this.ti++; this.tp[i % 3] = this.pow / 2; this.ty[i & 3] = this.yy / 2; this.pow = this.yy = 0; this.shy *= .9995; this.rose = Math.max(0, this.rose - .01);
    const s = 10 * Math.log10((this.tp[0] + this.tp[1] + this.tp[2]) / 3 + 1e-12), y = 10 * Math.log10(Math.max(this.ty[0], this.ty[1], this.ty[2], this.ty[3]) + 1e-12), k = y - 8 > this.tq[0] ? 1 : 0, d = s - this.tq[k], sure = this.tn[k] >= 50, j = i & 7;
    this.th[j] = sure && p > .75 && d > this.nt + this.shy ? 1 : 0; this.td[j] = d; let near = 0; for (const x of this.th) near += x; this.loudHim = near;
    if (this.stopped) { this.tg[j] = sure && p > .6 && d > 2.5 ? 1 : 0; let g = 0; for (const x of this.tg) g += x; if (g > 3 || i < this.till && p > .5 && d > 0) this.till = Math.max(this.till, i + 38); this.far = this.tv && i >= this.till ? 1 : 0; if (sure && p > .6 && d > this.best) this.best = d; return; }
    // a room that has been quiet for a second and a half is quiet: a mark from before (a television that was turned off, his own voice in the first moment) goes quickly
    this.tz[k] = d < -10 ? this.tz[k] + 1 : 0; const fast = this.tn[k]++ < 50, maybe = this.th[j] + this.th[(i - 1) & 7] + this.th[(i - 2) & 7] + this.th[(i - 3) & 7] > 1; this.tq[k] += d > 0 ? Math.min(d, fast ? 1.5 : maybe ? .03 : .1) : this.tz[k] > 45 ? -.5 : -(fast ? .15 : .01);
  }
  // a television or a singer is on, whatever is heard of it at this moment
  others() { return this.tn[0] >= 50 && this.tq[0] > -50; }
  // is what the listener hears simply Atlas himself, some way later? The rise and fall of every band over the last T blocks, against what he said at every possible delay
  own(T) {
    const { LV, LH } = this, n = this.blocks; let best = -1, at = 0; const mh = this.mh || (this.mh = new Float64Array(16)), mv = this.mv || (this.mv = new Float64Array(16)); mh.fill(0); for (let t = 0; t < T; t++) for (let j = 0; j < 16; j++) mh[j] += LH[((n - t) & 127) * 16 + j] / T; let hh = 0; for (let t = 0; t < T; t++) for (let j = 0; j < 16; j++) { const x = LH[((n - t) & 127) * 16 + j] - mh[j]; hh += x * x; }
    for (let d = 0; d <= 31; d++) { mv.fill(0); for (let t = 0; t < T; t++) for (let j = 0; j < 16; j++) mv[j] += LV[((n - t - d) & 127) * 16 + j] / T; let vv = 0, hv = 0; for (let t = 0; t < T; t++) for (let j = 0; j < 16; j++) { const x = LH[((n - t) & 127) * 16 + j] - mh[j], y = LV[((n - t - d) & 127) * 16 + j] - mv[j]; hv += x * y; vv += y * y; } const c = hv / Math.sqrt(hh * vv + 1e-9); if (c > best) { best = c; at = d; } } this.ownAt = at; return best;
  }
  stop(a, b, all) { this.hitD = Math.max(...this.td); this.armed = false; this.stopped = true; this.rp0 = this.rp; const from = this.mode, at = this.pos; this.back = 0; for (const [x, y] of this.line.stops) if (y < at - 4800) this.back = y - 480; this.cut = 0; this.fade(); const end = (this.blocks * 256 + 256) % 32000, his = new Float32Array(32000); his.set(this.his.subarray(end)); his.set(this.his.subarray(0, end), 32000 - end); this.port.postMessage({ hit: this.blocks, by: this.by, mark: this.tq[0], over: this.hitD, shy: this.shy, his, from, at: at / 48000, all, mic: 10 * Math.log10(a + 1e-12), left: 10 * Math.log10(b + 1e-12), under: this.noisy, sure: this.sure, top: this.top[2], sing: this.sing, open: Array.from({ length: 8 }, (_, i) => Math.round(100 * this.ps[(this.k - 7 + i) & 15])), calm: this.calmFor, own: [16, 24, 30, 36, 44, 56].map(T => +this.own(T).toFixed(2)), bp: this.bp, fit: this.open.fit, lost: this.lost }); }
}
registerProcessor("ear", Ear);
