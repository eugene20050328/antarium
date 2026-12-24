// 3D 房間的繪圖：一份事先建好的模型（img/room.bin）、兩張已經把光影算好的貼圖（room-a.jpg、room-b.jpg），
// 加上桌上縮小的巢。只用瀏覽器內建的 WebGL，沒有外部程式庫。沒有人叫它畫，它就不畫。
const VS = `attribute vec3 p; attribute vec2 t; uniform mat4 m; uniform float unit; varying vec2 uv;
void main(){ uv = vec2(t.x, 1.0 - t.y); gl_Position = m * vec4(p * unit, 1.0); }`;
// 牆淡出時用網點：不必排序，看起來像慢慢變透明
const FS = `precision mediump float; varying vec2 uv; uniform sampler2D s; uniform float fade;
void main(){ if (fade < 0.99) { vec2 q = mod(gl_FragCoord.xy, 4.0); float d = mod(q.x * 2.0 + q.y * 5.0 + floor(q.y * 0.5) * 3.0, 16.0) / 16.0; if (d >= fade) discard; } gl_FragColor = vec4(texture2D(s, uv).rgb, 1.0); }`;
const VS2 = `attribute vec3 p; attribute vec2 t; attribute vec4 c; uniform mat4 m; varying vec2 uv; varying vec4 col; void main(){ uv = t; col = c; gl_Position = m * vec4(p, 1.0); }`;
// 貼圖座標小於 0 的面只用顏色；其餘是巢的俯視圖，再疊上螞蟻
const FS2 = `precision mediump float; varying vec2 uv; varying vec4 col; uniform sampler2D a; uniform sampler2D b; uniform float shadow;
void main(){ if (shadow > 0.5) { gl_FragColor = vec4(0.27, 0.16, 0.05, texture2D(a, uv).a); return; }
if (uv.x < 0.0) { gl_FragColor = col; return; } vec4 l = texture2D(b, uv); vec3 q = texture2D(a, uv).rgb * (1.0 - l.a) + l.rgb; gl_FragColor = vec4(q * col.rgb, col.a); }`;

export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2); const d = near - far;
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / d, -1, 0, 0, (2 * far * near) / d, 0];
}
export function lookAt(e, t) {
  const n = (v) => { const l = Math.hypot(...v) || 1; return v.map((q) => q / l); }; const x3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const f = n([t[0] - e[0], t[1] - e[1], t[2] - e[2]]); const s = n(x3(f, [0, 0, 1])); const u = x3(s, f); const d = (a) => a[0] * e[0] + a[1] * e[1] + a[2] * e[2];
  return [s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -d(s), -d(u), d(f), 1];
}
export function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

export class Room3D {
  constructor(canvas) {
    this.cv = canvas; this.gl = null; this.data = null; this.head = null; this.images = []; this.mini = null; this.fade = {}; this.frames = 0;
    // 手機把遊戲放到背景時，系統可能收回顯示記憶體；回來時重新放一次
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; });
    canvas.addEventListener('webglcontextrestored', () => { if (this.data) { this.start(); if (this.onRestore) this.onRestore(); } });
  }

  async load(base = 'img/') {
    if (!this.data) {
      const image = async (name) => { const im = new Image(); im.src = base + name; await im.decode(); return im; };
      const [buf, a, b] = await Promise.all([fetch(base + 'room.bin').then((r) => { if (!r.ok) throw new Error('room.bin ' + r.status); return r.arrayBuffer(); }), image('room-a.jpg'), image('room-b.jpg')]);
      this.head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, new Uint32Array(buf, 0, 1)[0]))); this.images = [a, b]; this.data = buf;
    }
    if (!this.gl) this.start();
    return !!this.gl;
  }

  start() {
    const opt = { antialias: true, alpha: false, powerPreference: 'low-power' };
    const gl = this.cv.getContext('webgl2', opt) || this.cv.getContext('webgl', opt); if (!gl || gl.isContextLost()) return;
    if (!(window.WebGL2RenderingContext && gl instanceof window.WebGL2RenderingContext) && !gl.getExtension('OES_element_index_uint')) return;
    const make = (vs, fs, attrs) => {
      const pr = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(pr, s); }
      attrs.forEach((n, i) => gl.bindAttribLocation(pr, i, n)); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('3D 房間無法啟動：' + gl.getProgramInfoLog(pr));
      return { pr, u: (n) => gl.getUniformLocation(pr, n) };
    };
    const A = make(VS, FS, ['p', 't']); const B = make(VS2, FS2, ['p', 't', 'c']);
    this.pa = { ...A, m: A.u('m'), unit: A.u('unit'), s: A.u('s'), fade: A.u('fade') }; this.pb = { ...B, m: B.u('m'), a: B.u('a'), b: B.u('b'), shadow: B.u('shadow') };
    const H = this.head; const off = 4 + new Uint32Array(this.data, 0, 1)[0];
    this.vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(this.data, off, H.verts * 12), gl.STATIC_DRAW);
    this.ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(this.data, off + H.verts * 12, H.index * 4), gl.STATIC_DRAW);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    this.tex = this.images.map((im) => {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      return t;
    });
    this.mb = gl.createBuffer(); this.canvasTex = {}; this.gl = gl; this.mini = null;
    gl.enable(gl.DEPTH_TEST); gl.clearColor(0.937, 0.894, 0.796, 1);
  }

  // 畫布 → 貼圖。大小沒變時只更新內容
  upload(name, canvas, mip) {
    const gl = this.gl; if (!gl) return;
    let q = this.canvasTex[name]; if (!q) { q = this.canvasTex[name] = { t: gl.createTexture(), w: 0, h: 0 }; }
    gl.bindTexture(gl.TEXTURE_2D, q.t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, name !== 'shadow');
    if (q.w === canvas.width && q.h === canvas.height) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); q.w = canvas.width; q.h = canvas.height;
      for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE);
    }
    const can = mip && window.WebGL2RenderingContext && gl instanceof window.WebGL2RenderingContext;
    if (can) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, can ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  }

  // 桌上的巢：solid 不透明的三角形、clear 半透明的三角形、shade 影子；每個頂點 9 個數字（位置 3、貼圖 2、顏色 4）
  setMini(shade, solid, clear) {
    const gl = this.gl; if (!gl) return;
    const all = new Float32Array([...shade, ...solid, ...clear]); gl.bindBuffer(gl.ARRAY_BUFFER, this.mb); gl.bufferData(gl.ARRAY_BUFFER, all, gl.DYNAMIC_DRAW);
    this.mini = [shade.length / 9, solid.length / 9, clear.length / 9];
  }

  // hidden：這次要隱藏的組；回傳是否還在淡出或淡入
  render(view, hidden, dt) {
    const gl = this.gl; if (!gl) return false; let busy = false; this.frames++;
    gl.viewport(0, 0, this.cv.width, this.cv.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND); gl.depthMask(true);
    gl.useProgram(this.pa.pr); gl.uniformMatrix4fv(this.pa.m, false, view); gl.uniform1f(this.pa.unit, this.head.unit); gl.uniform1i(this.pa.s, 0); gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ib);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.SHORT, false, 12, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, true, 12, 8); gl.disableVertexAttribArray(2);
    for (const q of this.head.parts) {
      const want = hidden.has(q.group) ? 0 : 1; let f = this.fade[q.group]; if (f === undefined) f = want;
      const step = Math.min(1, dt / 0.25); f = want > f ? Math.min(want, f + step) : Math.max(want, f - step); this.fade[q.group] = f; if (f !== want) busy = true;
      if (f <= 0) continue;
      gl.uniform1f(this.pa.fade, f); gl.bindTexture(gl.TEXTURE_2D, this.tex[q.atlas]); gl.drawElements(gl.TRIANGLES, q.count, gl.UNSIGNED_INT, q.start * 4);
    }
    if (this.mini && this.canvasTex.live) {
      const [s, o, c] = this.mini; const bind = (unit, name) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, this.canvasTex[name].t); };
      gl.useProgram(this.pb.pr); gl.uniformMatrix4fv(this.pb.m, false, view); gl.uniform1i(this.pb.a, 0); gl.uniform1i(this.pb.b, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.mb); gl.enableVertexAttribArray(2); [[0, 3, 0], [1, 2, 12], [2, 4, 20]].forEach(([i, n, at]) => gl.vertexAttribPointer(i, n, gl.FLOAT, false, 36, at));
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.uniform1f(this.pb.shadow, 1); bind(0, 'shadow'); gl.drawArrays(gl.TRIANGLES, 0, s);
      gl.uniform1f(this.pb.shadow, 0); gl.disable(gl.BLEND); gl.depthMask(true); bind(1, 'live'); bind(0, 'still'); gl.drawArrays(gl.TRIANGLES, s, o);
      gl.enable(gl.BLEND); gl.depthMask(false); gl.drawArrays(gl.TRIANGLES, s + o, c); gl.depthMask(true); gl.disable(gl.BLEND);
    }
    return busy;
  }
}
