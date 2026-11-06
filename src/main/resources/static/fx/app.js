// 教程页引擎：一个共用的离屏 WebGL 上下文渲染所有示例，再 drawImage 到各自的 2D 画布（避免浏览器对 WebGL 上下文数量的限制）。
// 只渲染进入视口且未暂停的示例。遮罩 / 噪声贴图全部用 JS 程序生成，不依赖任何外部图片。
(function () {
	'use strict';
	var SH = window.SH;
	var clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };
	var glc = document.createElement('canvas');
	glc.width = 1024; glc.height = 1024;
	var gl = glc.getContext('webgl', { antialias: false, preserveDrawingBuffer: true, alpha: false });
	var demos = [];
	window.__demos = demos;   // 自查用：可在控制台逐个调用 d.render()
	var globalPaused = false;

	// ───────── GL 基础 ─────────
	var vbuf = null;
	if (gl) {
		vbuf = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	}
	var VERT = 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }';

	function compile(type, src) {
		var s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
		return s;
	}
	function makeProgram(frag) {
		var p = gl.createProgram();
		gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
		gl.attachShader(p, compile(gl.FRAGMENT_SHADER, SH.common + frag));
		gl.bindAttribLocation(p, 0, 'a');
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
		p.locs = {};
		return p;
	}
	function loc(p, name) {
		if (!(name in p.locs)) p.locs[name] = gl.getUniformLocation(p, name);
		return p.locs[name];
	}
	function setU(p, name, v) {
		var l = loc(p, name);
		if (l === null) return;
		if (typeof v === 'number') gl.uniform1f(l, v);
		else if (v instanceof Float32Array) gl.uniform4fv(l, v);
		else if (v.length === 2) gl.uniform2f(l, v[0], v[1]);
		else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]);
		else if (v.length === 4) gl.uniform4f(l, v[0], v[1], v[2], v[3]);
	}
	function newTex(w, h, data, opts) {
		var t = gl.createTexture();
		uploadTex(t, w, h, data, opts);
		return t;
	}
	function uploadTex(t, w, h, data, opts) {
		opts = opts || {};
		gl.bindTexture(gl.TEXTURE_2D, t);
		if (data instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
		else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, data);
		var f = opts.nearest ? gl.NEAREST : gl.LINEAR;
		var wrap = opts.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
	}

	// ───────── 程序生成的遮罩（与 QiMasks.cs 同一套 SDF） ─────────
	function sm(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
	function box(px, py, cx, cy, hx, hy, r) {
		var qx = Math.abs(px - cx) - hx + r, qy = Math.abs(py - cy) - hy + r;
		return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
	}
	var MASKS = {
		hammer: { w: 256, h: 448, inner: 14, outer: 26, depth: 40, name: '锤子',
			sdf: function (x, y) {
				x -= 32; y -= 32;
				var d = box(x, y, 96, 78, 66, 44, 14);
				d = Math.min(d, box(x, y, 24, 78, 16, 56, 8));
				d = Math.min(d, box(x, y, 168, 78, 16, 56, 8));
				d = Math.min(d, box(x, y, 96, 142, 22, 20, 6));
				d = Math.min(d, box(x, y, 96, 262, 11, 120, 5));
				d = Math.min(d, box(x, y, 96, 366, 24, 11, 8));
				return d;
			} },
		column: { w: 96, h: 256, inner: 10, outer: 22, depth: 24, name: '气流柱',
			sdf: function (x, y) { return box(x - 16, y, 32, 128, 18, 140, 16); } },
		capsule: { w: 64, h: 64, inner: 6, outer: 14, depth: 12, name: '胶囊（鞭节）',
			sdf: function (x, y) { var dx = Math.max(Math.abs(x - 32) - 22, 0); return Math.hypot(dx, y - 32) - 10; } },
		cloud: { w: 128, h: 128, inner: 30, outer: 28, depth: 50, name: '圆（云团）',
			sdf: function (x, y) { return Math.hypot(x - 64, y - 64) - 30; } }
	};
	var maskCache = {};
	function getMask(kind, inner, outer, depth) {
		var d = MASKS[kind];
		var key = [inner, outer, depth].join('|');
		var c = maskCache[kind];
		if (c && c.key === key) return c;
		if (!c) c = maskCache[kind] = { tex: gl.createTexture(), w: d.w, h: d.h };
		var data = new Uint8Array(d.w * d.h * 4);
		for (var y = 0; y < d.h; y++) {
			for (var x = 0; x < d.w; x++) {
				var sd = d.sdf(x + 0.5, y + 0.5);
				var m = 1 - sm(-inner, outer, sd);
				var dep = clamp(-sd / depth, 0, 1);
				var i = (y * d.w + x) * 4;
				data[i] = Math.round(m * 255); data[i + 1] = Math.round(dep * 255); data[i + 2] = 0; data[i + 3] = 255;
			}
		}
		uploadTex(c.tex, d.w, d.h, data);
		c.key = key;
		return c;
	}

	// ───────── 程序生成的噪声贴图（可平铺） ─────────
	function ihash(x, y, s) { var v = Math.sin(x * 127.1 + y * 311.7 + s * 17.3) * 43758.5453; return v - Math.floor(v); }
	function pvnoise(x, y, Px, Py, s) {
		var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
		fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
		function L(a, b) { return ihash(((a % Px) + Px) % Px, ((b % Py) + Py) % Py, s); }
		var a = L(ix, iy), b = L(ix + 1, iy), c = L(ix, iy + 1), d = L(ix + 1, iy + 1);
		return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
	}
	function pfbm(u, v, px, py, oct, s) {
		var sum = 0, a = 0.5, tot = 0;
		for (var o = 0; o < oct; o++) { sum += a * pvnoise(u * px, v * py, px, py, s + o); tot += a; px *= 2; py *= 2; a *= 0.5; }
		return sum / tot;
	}
	function genNoise(kind, size) {
		var n = size, f = new Float32Array(n * n), x, y;
		for (y = 0; y < n; y++) for (x = 0; x < n; x++) {
			var u = x / n, v = y / n, g = 0;
			if (kind === 'blobby' || kind === 'blobbyStretch') g = pfbm(u, v, 4, 4, 4, 1);
			else if (kind === 'streak') g = pfbm(u, v, 3, 14, 4, 5);
			else if (kind === 'ridge') { g = pfbm(u, v, 3, 6, 4, 9); g = Math.pow(1 - Math.abs(2 * g - 1), 3); }
			else if (kind === 'crack') { g = pfbm(u, v, 5, 5, 4, 13); g = Math.pow(1 - Math.abs(2 * g - 1), 9); }
			else if (kind === 'white') g = ihash(x, y, 3);
			else if (kind === 'worley') {
				var P = 8, px = u * P, py = v * P, ix = Math.floor(px), iy = Math.floor(py), best = 9;
				for (var j = -1; j <= 1; j++) for (var i = -1; i <= 1; i++) {
					var cx = ((ix + i) % P + P) % P, cy = ((iy + j) % P + P) % P;
					var ox = ix + i + ihash(cx, cy, 21), oy = iy + j + ihash(cx, cy, 22);
					best = Math.min(best, Math.hypot(ox - px, oy - py));
				}
				g = clamp(1 - best * 1.25, 0, 1);
			}
			f[y * n + x] = g;
		}
		if (kind === 'blobbyStretch' || kind === 'streak') {
			var mn = 9, mx = -9, k;
			for (k = 0; k < f.length; k++) { mn = Math.min(mn, f[k]); mx = Math.max(mx, f[k]); }
			for (k = 0; k < f.length; k++) f[k] = (f[k] - mn) / (mx - mn);
		}
		var data = new Uint8Array(n * n * 4);
		for (var q = 0; q < f.length; q++) { var b = Math.round(clamp(f[q], 0, 1) * 255); data[q * 4] = data[q * 4 + 1] = data[q * 4 + 2] = b; data[q * 4 + 3] = 255; }
		return data;
	}
	var noiseCache = {};
	function getNoise(kind) {
		if (!noiseCache[kind]) noiseCache[kind] = newTex(256, 256, genNoise(kind, 256), { repeat: true });
		return noiseCache[kind];
	}
	var progTex = null;
	function getProg() {
		if (progTex) return progTex;
		var n = 256, data = new Uint8Array(n * n * 4);
		for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
			var u = x / n, v = y / n;
			var d = Math.hypot(u - 0.32, v - 0.4) / 0.85 + (pfbm(u, v, 4, 4, 3, 31) - 0.5) * 0.35;
			var b = Math.round(clamp(d, 0, 1) * 255), i = (y * n + x) * 4;
			data[i] = data[i + 1] = data[i + 2] = b; data[i + 3] = 255;
		}
		progTex = newTex(n, n, data, {});
		return progTex;
	}
	// 精灵：一个粗糙的像素小怪（尸块消解用，小图、最近邻）与一个大石像（溶解 / 裂纹用）
	var spriteSmall = null, spriteBig = null;
	// 原版 NPC 渔夫第 0 帧（56×72，含透明边）：用于 3.1~3.4 的示例人物，加载完成前先用程序画的小怪顶替
	var anglerTex = null;
	(function () {
		var im = new Image();
		im.onload = function () { if (!gl) return; anglerTex = newTex(im.width, im.height, im, { nearest: true }); demos.forEach(function (d) { d.dirty = true; }); };
		if (window.ANGLER_PNG) im.src = window.ANGLER_PNG;
	})();
	function getSpriteSmall() {
		if (anglerTex) return anglerTex;
		if (spriteSmall) return spriteSmall;
		var c = document.createElement('canvas'); c.width = 36; c.height = 40;
		var x = c.getContext('2d');
		function R(col, a, b, w, h) { x.fillStyle = col; x.fillRect(a + 6, b + 6, w, h); }
		R('#4d3366', 6, 22, 4, 6); R('#4d3366', 14, 22, 4, 6);
		R('#6b4a8a', 6, 8, 12, 16); R('#6b4a8a', 2, 10, 4, 9); R('#6b4a8a', 18, 10, 4, 9);
		R('#8e63b3', 5, 2, 14, 9);
		R('#ffe28a', 8, 5, 2, 2); R('#ffe28a', 14, 5, 2, 2);
		R('#2a1a3a', 9, 9, 6, 1); R('#a07ac8', 7, 12, 10, 1);
		spriteSmall = newTex(36, 40, c, { nearest: true });
		return spriteSmall;
	}
	function getSpriteBig() {
		if (anglerTex) return anglerTex;
		if (spriteBig) return spriteBig;
		var c = document.createElement('canvas'); c.width = 128; c.height = 128;
		var x = c.getContext('2d');
		var g = x.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, '#7f8ba8'); g.addColorStop(1, '#3b4560');
		x.fillStyle = g;
		function rr(a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); x.fill(); }
		rr(34, 40, 60, 66, 14); rr(44, 12, 40, 36, 12); rr(14, 46, 22, 48, 9); rr(92, 46, 22, 48, 9); rr(40, 100, 20, 22, 6); rr(68, 100, 20, 22, 6);
		x.fillStyle = '#ffd36a'; x.fillRect(52, 26, 7, 6); x.fillRect(69, 26, 7, 6);
		x.strokeStyle = 'rgba(20,25,40,.6)'; x.lineWidth = 2; x.beginPath(); x.moveTo(50, 70); x.lineTo(78, 70); x.moveTo(64, 56); x.lineTo(64, 96); x.stroke();
		spriteBig = newTex(128, 128, c, {});
		return spriteBig;
	}

	// ───────── 控件定义 ─────────
	function R(k, label, min, max, step, val, tag, note) { return { t: 'range', k: k, label: label, min: min, max: max, step: step, val: val, tag: tag || 'uniform', note: note || '' }; }
	function C(k, label, val, tag, note) { return { t: 'color', k: k, label: label, val: val, tag: tag || 'uniform', note: note || '' }; }
	function K(k, label, val, tag, note) { return { t: 'check', k: k, label: label, val: val ? 1 : 0, tag: tag || '教学', note: note || '' }; }
	function S(k, label, opts, val, tag, note) { return { t: 'select', k: k, label: label, opts: opts, val: val, tag: tag || '教学', note: note || '' }; }
	function hex(a) { return '#' + a.map(function (x) { return Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, '0'); }).join(''); }
	function unhex(h) { return [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255]; }
	var TAGS = { uniform: '模组 uniform', '常数': '模组里写死的常数', '教学': '教学扩展' };

	// ───────── 示例类 ─────────
	function Demo(root, cfg) {
		this.root = root; this.cfg = cfg; this.t = 0; this.paused = false; this.dirty = true; this.visible = false;
		this.v = {}; this.ui = {};
		var self = this;
		root.classList.add('demo');
		root.innerHTML = '<div class="stage"><canvas></canvas></div><div class="panel"><div class="ctrls"></div><div class="btns"></div></div>';
		this.canvas = root.querySelector('canvas');
		this.ctx = this.canvas.getContext('2d');
		this.stage = root.querySelector('.stage');
		if (!gl) { this.stage.innerHTML = '<p class="err">此浏览器不支持 WebGL，无法显示实时示例。</p>'; return; }
		var ctrls = root.querySelector('.ctrls'), btns = root.querySelector('.btns');
		cfg.controls.forEach(function (c) { self.v[c.k] = c.val; self.buildControl(ctrls, c); });
		var b = document.createElement('button'); b.type = 'button'; b.textContent = '复位为模组实际值';
		b.title = '把所有参数改回模组里 / 源文件里的实际值'; b.onclick = function () { self.reset(); };
		btns.appendChild(b);
		(cfg.presets || []).forEach(function (p) {
			var pb = document.createElement('button'); pb.type = 'button'; pb.textContent = p.label; pb.className = 'preset';
			pb.onclick = function () { self.apply(p.v); };
			btns.appendChild(pb);
		});
		var sv = document.createElement('button'); sv.type = 'button'; sv.textContent = '保存当前画面 PNG'; sv.title = '把此刻的画面存成图片，方便贴进不支持脚本的在线文档';
		sv.onclick = function () {
			if (!self.prog) return;
			self.canvas.toBlob(function (bl) { var a = document.createElement('a'); a.href = URL.createObjectURL(bl); a.download = '特效示例_' + (root.dataset.demo || 'demo') + '.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000); });
		};
		btns.appendChild(sv);
		if (!cfg.still) {
			var pz = document.createElement('button'); pz.type = 'button'; pz.textContent = '暂停'; pz.className = 'pz';
			pz.onclick = function () { self.paused = !self.paused; pz.textContent = self.paused ? '继续' : '暂停'; };
			btns.appendChild(pz);
		}
		if (cfg.overlay) cfg.overlay(this.stage, this);
		if (cfg.onClick) {
			this.canvas.style.cursor = 'crosshair';
			this.canvas.addEventListener('pointerdown', function (e) {
				var r = self.canvas.getBoundingClientRect();
				cfg.onClick(self, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
			});
		}
		new IntersectionObserver(function (es) { self.visible = es[0].isIntersecting; if (self.visible) self.dirty = true; }, { rootMargin: '120px' }).observe(root);
		demos.push(this);
	}
	Demo.prototype.buildControl = function (host, c) {
		var self = this, row = document.createElement('label'); row.className = 'row';
		var head = '<span class="lab">' + c.label + (c.tag ? ' <i class="tag t-' + (c.tag === 'uniform' ? 'u' : c.tag === '常数' ? 'c' : 'e') + '">' + TAGS[c.tag] + '</i>' : '') + '</span>';
		var inp, out = null;
		if (c.t === 'range') {
			inp = document.createElement('input'); inp.type = 'range'; inp.min = c.min; inp.max = c.max; inp.step = c.step; inp.value = c.val;
			out = document.createElement('output');
		} else if (c.t === 'color') {
			inp = document.createElement('input'); inp.type = 'color'; inp.value = hex(c.val);
		} else if (c.t === 'check') {
			inp = document.createElement('input'); inp.type = 'checkbox'; inp.checked = !!c.val;
		} else {
			inp = document.createElement('select');
			c.opts.forEach(function (o) { var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; inp.appendChild(op); });
			inp.value = c.val;
		}
		row.innerHTML = head;
		var box = document.createElement('span'); box.className = 'inp'; box.appendChild(inp); if (out) box.appendChild(out);
		row.appendChild(box);
		if (c.note) { var nt = document.createElement('small'); nt.textContent = c.note; row.appendChild(nt); }
		host.appendChild(row);
		var dec = c.t === 'range' ? (String(c.step).split('.')[1] || '').length : 0;
		this.ui[c.k] = { inp: inp, out: out, c: c, dec: dec };
		var onIn = function () {
			var val;
			if (c.t === 'range') val = parseFloat(inp.value); else if (c.t === 'color') val = unhex(inp.value);
			else if (c.t === 'check') val = inp.checked ? 1 : 0; else val = isNaN(parseFloat(inp.value)) ? inp.value : parseFloat(inp.value);
			self.v[c.k] = val; self.refreshOut(c.k); self.dirty = true;
			if (self.cfg.onChange) self.cfg.onChange(c.k, self);
		};
		inp.addEventListener('input', onIn); inp.addEventListener('change', onIn);
		this.refreshOut(c.k);
	};
	Demo.prototype.refreshOut = function (k) { var u = this.ui[k]; if (u && u.out) u.out.textContent = Number(this.v[k]).toFixed(u.dec); };
	Demo.prototype.set = function (k, val) {
		var u = this.ui[k]; if (!u) { this.v[k] = val; return; }
		this.v[k] = val;
		if (u.c.t === 'color') u.inp.value = hex(val); else if (u.c.t === 'check') u.inp.checked = !!val; else u.inp.value = val;
		this.refreshOut(k); this.dirty = true;
	};
	Demo.prototype.apply = function (obj) { for (var k in obj) this.set(k, obj[k]); if (this.cfg.onChange) this.cfg.onChange('*', this); };
	Demo.prototype.reset = function () { var self = this; this.cfg.controls.forEach(function (c) { self.set(c.k, c.val); }); if (this.cfg.onReset) this.cfg.onReset(this); if (this.cfg.onChange) this.cfg.onChange('*', this); };
	Demo.prototype.render = function () {
		var cfg = this.cfg;
		try { if (!this.prog) this.prog = makeProgram(cfg.frag); } catch (e) {
			this.stage.innerHTML = '<pre class="err">着色器编译失败：\n' + String(e.message).slice(0, 600) + '</pre>'; this.visible = false; this.broken = true; console.error(e); return;
		}
		var sz = cfg.size(this.v, this), w = Math.round(sz[0]), h = Math.round(sz[1]);
		if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
		this.canvas.style.maxWidth = (cfg.cssMax ? cfg.cssMax(this.v, w, h) : w) + 'px';
		this.canvas.style.aspectRatio = w + ' / ' + h;
		var p = this.prog;
		gl.useProgram(p);
		gl.viewport(0, 0, w, h);
		gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		setU(p, 'uRes', [w, h]); setU(p, 'uTime', this.t);
		var k;
		for (k in this.v) { var vv = this.v[k]; if (typeof vv === 'number' || Array.isArray(vv)) setU(p, k, vv); }
		if (cfg.extra) { var ex = cfg.extra(this.v, this, w, h); for (k in ex) setU(p, k, ex[k]); }
		if (cfg.tex) {
			var tx = cfg.tex(this.v, this), unit = 0;
			for (k in tx) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tx[k]); gl.uniform1i(loc(p, k), unit); unit++; }
		}
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		this.ctx.drawImage(glc, 0, glc.height - h, w, h, 0, 0, w, h);
	};

	var last = performance.now(), lastRaf = last;
	// 兜底：窗格被隐藏等情况下 rAF 会停摆，此时改由定时器驱动（只用于预览 / 自查）
	setInterval(function () { var n = performance.now(); if (n - lastRaf > 400) frame(n, true); }, 100);
	function frame(now, fromTimer) {
		if (!fromTimer) lastRaf = now;
		var dt = Math.min(0.05, (now - last) / 1000); last = now;
		for (var i = 0; i < demos.length; i++) {
			var d = demos[i];
			if (fromTimer) { var rc = d.root.getBoundingClientRect(); d.visible = rc.bottom > -120 && rc.top < innerHeight + 120; }
			if (!d.visible || d.broken) continue;
			var run = !d.paused && !globalPaused && !d.cfg.still;
			if (run) d.t += dt;
			if (run || d.dirty) { d.render(); d.dirty = false; }
		}
		if (!fromTimer) requestAnimationFrame(frame);
	}
	if (gl) requestAnimationFrame(frame);

	var pa = document.getElementById('pauseAll');
	if (pa) pa.onclick = function () { globalPaused = !globalPaused; pa.textContent = globalPaused ? '继续全部动画' : '暂停全部动画'; };

	function mount(id, cfg) { var r = document.querySelector('[data-demo="' + id + '"]'); if (r) new Demo(r, cfg); }
	function captions(list, cols, rows) {
		return function (stage) {
			var ov = document.createElement('div'); ov.className = 'overlay';
			ov.style.gridTemplateColumns = 'repeat(' + cols + ',1fr)'; ov.style.gridTemplateRows = 'repeat(' + rows + ',1fr)';
			list.forEach(function (s) { var d = document.createElement('div'); d.innerHTML = '<b>' + s[0] + '</b>' + (s[1] ? '<span>' + s[1] + '</span>' : ''); ov.appendChild(d); });
			stage.appendChild(ov);
		};
	}
	var BLUE = [0.22, 0.6, 1], ORANGE = [1, 0.52, 0.12];
	var KIND_OPTS = [['hammer', '锤子 192×384'], ['column', '气流柱 96×256'], ['capsule', '胶囊（鞭节）'], ['cloud', '圆（云团）']];

	if (!gl) { document.querySelectorAll('[data-demo]').forEach(function (r) { r.innerHTML = '<p class="err">此浏览器不支持 WebGL，无法显示实时示例。</p>'; }); return; }

	// ═════════ 第 1 章 ═════════
	mount('gallery', {
		frag: SH.gallery, size: function () { return [880, 660]; },
		controls: [
			R('uScale', '缩放（噪声密度）', 1, 16, 0.5, 4, '教学'), R('uSpeed', '流动速度', 0, 1.5, 0.05, 0.25, '教学'),
			R('uContrast', '对比度（把灰度拉开）', 0.5, 5, 0.1, 1, '教学', '大多数噪声图对比度其实很低，用起来都要再拉一遍'),
			S('uMode', '显示方式', [[0, '灰度（图本来的样子）'], [2, '二值化（阈值切开）']], 0), R('uThr', '二值化阈值', 0, 1, 0.01, 0.5)
		],
		overlay: captions([
			['值噪声 vnoise', '一切噪声的基石'], ['分形噪声 fbm', 'QiGas / 激光 / 光球的底料'], ['脊状 1-|2n-1|', '激光电脉络、光柱迷宫纹'], ['域扭曲 fbm', 'QiGas 的翻卷云纹'],
			['Voronoi 边 F2-F1', '护盾的亮脉络'], ['拉伸细丝', 'QiGas streak、光柱火舌'], ['迷宫纹', 'AuraColumn pattern_06'], ['点阵', '光柱上升的点'],
			['SDF 软边遮罩', 'QiMasks 的 R 通道'], ['两级块状阈值', '尸块信号消解'], ['竖向渐变', '光柱柱身包络'], ['光晕', '光球核心 / 外晕']
		], 4, 3)
	});
	mount('interpret', {
		frag: SH.interpret, size: function () { return [880, 260]; },
		controls: [
			R('uScale', '频率（缩放）', 1, 16, 0.5, 4, '教学'), R('uOct', '叠加层数（低频→高频）', 1, 6, 1, 4, '教学', '模组着色器里 fbm 固定 4 层'),
			R('uThr', '② 阈值', 0, 1, 0.01, 0.5), R('uSoft', '② 软边宽度', 0, 0.4, 0.01, 0.06), R('uAmt', '③ 位移幅度', 0, 0.8, 0.01, 0.25), R('uSpeed', '流动速度', 0, 1, 0.05, 0.3)
		],
		overlay: captions([['① 当亮度', 'n 直接当灰度'], ['② 当遮罩 / 溶解', 'smoothstep(阈值, 软边, n)'], ['③ 当位移', 'uv + n·幅度（网格被扭弯）'], ['④ 查色带', 'n 当横坐标去取颜色']], 4, 1)
	});

	// ═════════ 第 2 章 ═════════
	var maskDims = function (v) { var d = MASKS[['hammer', 'column', 'capsule', 'cloud'][v.kind]]; return d; };
	mount('mask', {
		frag: SH.maskPanels,
		size: function (v) { var d = maskDims(v); return [4 * Math.round(300 * d.w / d.h), 300]; },
		controls: [
			S('kind', '形体', [[0, '锤子 192×384'], [1, '气流柱 96×256'], [2, '胶囊（鞭节）'], [3, '圆（云团）']], 0, '教学'),
			R('inner', 'SDF 软边：向内宽度（像素）', 1, 40, 1, 14, '常数', 'QiMasks.Build 的 inner'), R('outer', 'SDF 软边：向外宽度（像素）', 1, 60, 1, 26, '常数', 'QiMasks.Build 的 outer'),
			R('depth', '深度通道范围（像素）', 4, 80, 1, 40, '常数', 'G 通道从边缘到中心要走多少像素'),
			R('uThr', '阈值', 0.1, 0.9, 0.01, 0.5, '教学'), R('uAmp', '④ 噪声扰动幅度', 0, 2, 0.05, 0.85, '教学'), R('uScale', '④ 噪声密度', 1, 8, 0.1, 3, '教学'), R('uSpeed', '④ 流动速度', 0, 1, 0.05, 0.45, '教学')
		],
		onChange: function (k, d) {
			if (k === 'kind') { var m = maskDims(d.v); d.set('inner', m.inner); d.set('outer', m.outer); d.set('depth', m.depth); }
		},
		tex: function (v) { var kn = ['hammer', 'column', 'capsule', 'cloud'][v.kind]; return { uImage0: getMask(kn, v.inner, v.outer, v.depth).tex }; },
		extra: function (v) { var m = maskDims(v); return { uAspect: [m.w / Math.max(m.w, m.h), m.h / Math.max(m.w, m.h)] }; },
		overlay: captions([['R：形体（软边）', ''], ['G：内部深度', ''], ['硬切 step(0.5, R)', '锯齿 / 没有过渡'], ['R + 噪声 → 阈值', '边界被啃出毛边']], 4, 1)
	});

	// ═════════ 第 3 章 ═════════
	var qiKinds = ['hammer', 'column', 'capsule', 'cloud'];
	mount('qi', {
		frag: SH.qi,
		size: function (v) { var d = MASKS[qiKinds[v.kind]]; return [Math.round(480 * d.w / d.h), 480]; },
		cssMax: function (v, w, h) { return Math.max(w, 280); },
		controls: [
			S('kind', '遮罩形体', KIND_OPTS.map(function (o, i) { return [i, o[1]]; }), 0, '教学', '换成别的 SDF 外形，着色器不用改'),
			R('uForm', '化形程度 uForm', 0, 1, 0.01, 1, 'uniform', '0 = 无形气团（只剩翻卷的云），1 = 外形完全显现'),
			R('uAlpha', '总亮度 uAlpha', 0, 1.5, 0.01, 1), R('uNoiseScale', '噪声密度 uNoiseScale', 0.5, 8, 0.1, 3.0), R('uWarp', '域扭曲强度 uWarp', 0, 4, 0.05, 1.9),
			R('fx', '气流方向 X（uFlow.x）', -2, 2, 0.05, 0), R('fy', '气流方向 Y（uFlow.y，负 = 向上）', -2, 2, 0.05, -0.45),
			S('axis', '蓝→橙的过渡轴', [[0, '竖向（uMixAxis = 0,-1）'], [1, '无（只由偏置决定）']], 0, 'uniform'),
			R('uMixBias', '过渡偏置 uMixBias', 0, 1, 0.01, 0.5, 'uniform', '0 偏蓝，1 偏橙'), R('uMixTurb', '湍流搅乱交界的强度', 0, 2, 0.05, 0.8, '常数'),
			R('uSeed', '随机偏移 uSeed', 0, 20, 0.1, 0), C('uBlue', '蓝 uBlue', BLUE), C('uOrange', '橙 uOrange', ORANGE),
			S('uView', '看哪张中间图', [[0, '最终效果'], [1, '遮罩 R'], [2, '遮罩 G（深度）'], [3, '噪声 n'], [4, '域扭曲向量 w'], [5, '形体场 field（遮罩+噪声）'], [6, '阈值后的 body'], [7, '边缘亮带 rim'], [8, '拉伸细丝 streak'], [9, '蓝橙混合权重']], 0, '教学')
		],
		presets: [
			{ label: '锤子（成形）', v: { kind: 0, uForm: 1, uAlpha: 1, uNoiseScale: 3, uWarp: 1.9, fx: 0, fy: -0.45, axis: 0, uMixBias: 0.5 } },
			{ label: '正在化形', v: { kind: 0, uForm: 0.45, uAlpha: 0.9, uNoiseScale: 2.8, uWarp: 2.4, fx: 0.5, fy: -0.3, axis: 0, uMixBias: 0.5 } },
			{ label: '气团', v: { kind: 3, uForm: 0, uAlpha: 0.55, uNoiseScale: 2.4, uWarp: 1.9, fx: 0.2, fy: -0.4, axis: 1, uMixBias: 0.15 } },
			{ label: '气流柱（蓝）', v: { kind: 1, uForm: 1, uAlpha: 1, uNoiseScale: 3, uWarp: 2.4, fx: -0.35, fy: -1.1, axis: 1, uMixBias: 0.16 } },
			{ label: '气流柱（橙）', v: { kind: 1, uForm: 1, uAlpha: 1, uNoiseScale: 3, uWarp: 2.4, fx: 0.35, fy: -1.1, axis: 1, uMixBias: 0.84 } }
		],
		tex: function (v) { return { uImage0: getMask(qiKinds[v.kind], MASKS[qiKinds[v.kind]].inner, MASKS[qiKinds[v.kind]].outer, MASKS[qiKinds[v.kind]].depth).tex }; },
		extra: function (v) {
			var d = MASKS[qiKinds[v.kind]], m = Math.max(d.w, d.h);
			return { uFlow: [v.fx, v.fy], uAspect: [d.w / m, d.h / m], uOffset: [0, 0], uMixAxis: v.axis === 0 ? [0, -1] : [0, 0], uMixFromB: 0 };
		}
	});
	mount('dissolve', {
		frag: SH.dissolve, size: function () { return [392, 504]; }, cssMax: function () { return 420; },
		tex: function () { return { uImage0: getSpriteSmall() }; },
		extra: function (v, d) { return v.auto ? { uProgress: 0.5 - 0.5 * Math.cos(d.t * 1.6) } : {}; },
		controls: [
			K('auto', '自动循环播放（溶解 ↔ 重建）', 1), R('uProgress', '溶解进度（阈值上升；关掉自动后用它）', 0, 1, 0.005, 0.4, '教学'), R('uEdge', '亮边宽度', 0, 0.3, 0.005, 0.08, '教学'),
			S('uKind', '消失顺序图用哪种噪声', [[0, '云状 fbm（成团蚀退）'], [1, '颗粒（细碎散落）'], [2, '拉伸条纹（出现条带）']], 0),
			R('uScale', '噪声密度', 1, 16, 0.5, 4, '教学'), K('uNormalize', '把噪声拉伸到 0~1 满范围', 1, '教学', '关掉：fbm 实际只在 0.2~0.8，进度头尾会「空转」'),
			C('uEdgeColor', '亮边颜色', [1, 0.85, 0.4], '教学'), K('uView', '只看消失顺序图（噪声本身）', 0)
		]
	});
	mount('corpse', {
		frag: SH.corpse, size: function () { return [392, 504]; }, cssMax: function () { return 420; },
		controls: [
			R('uProgress', '进度 uProgress', 0, 1, 0.005, 0.5, 'uniform'), K('auto', '自动循环播放', 1), R('uSeed', '随机种子 uSeed', 0, 20, 0.5, 0),
			S('uView', '看哪一层', [[0, '最终效果'], [1, '消解阈值图（粗块×细块两级）'], [2, '信号色块（四色）']], 0)
		],
		tex: function () { return { uImage0: getSpriteSmall() }; },
		extra: function (v, d) {
			var p = v.auto ? ((d.t * 0.28) % 1.25) : v.uProgress;
			return { uTexSize: anglerTex ? [56, 72] : [36, 40], uProgress: clamp(p, 0, 1), uClock: d.t * 60 };
		}
	});
	var shieldImpacts = [];
	mount('shield', {
		frag: SH.shield, size: function () { return [440, 440]; },
		controls: [
			R('uStrength', '护盾强度 uStrength（下降 = 按噪声溶解）', 0, 1, 0.01, 1, 'uniform'), K('auto', '自动让护盾碎裂 / 重建', 0), R('uSeed', '随机偏移 uSeed', 0, 20, 0.5, 0),
			C('uMid', '内部流纹 uMid', [0.9, 0.14, 0.26]), C('uEdge', '亮边 uEdge', [1, 0.45, 0.55]), C('uHot', '受击热点 uHot', [1, 0.85, 0.88]),
			S('uView', '看哪一层', [[0, '最终效果'], [1, '溶解噪声 dn'], [2, 'Voronoi 亮脉络'], [3, 'fbm 云斑']], 0)
		],
		onClick: function (d, x, y) { shieldImpacts.push({ x: x * 2 - 1, y: y * 2 - 1, t0: d.t }); if (shieldImpacts.length > 4) shieldImpacts.shift(); d.dirty = true; },
		// 预览窗口内的文字提示本身也能点：点一下就在盾面随机位置打一发
		overlay: function (stage, d) {
			var b = document.createElement('button');
			b.type = 'button'; b.className = 'hint'; b.textContent = '👆 点击这里 / 盾面：打一发看受击涟漪';
			b.onclick = function () {
				var a = Math.random() * 6.2832, r = 0.15 + Math.random() * 0.6;
				shieldImpacts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, t0: d.t });
				if (shieldImpacts.length > 4) shieldImpacts.shift();
				d.dirty = true;
			};
			stage.appendChild(b);
		},
		extra: function (v, d) {
			var arr = new Float32Array(16);
			shieldImpacts.forEach(function (im, i) { var age = (d.t - im.t0) / 1.3; arr[i * 4] = im.x; arr[i * 4 + 1] = im.y; arr[i * 4 + 2] = Math.max(0, age); arr[i * 4 + 3] = age < 1 ? 1 : 0; });
			var s = v.auto ? clamp(0.5 + 0.75 * Math.cos(d.t * 0.7), 0, 1) : v.uStrength;
			return { uImpacts: arr, uStrength: s };
		}
	});

	// ═════════ 第 4 章 ═════════
	mount('warp', {
		frag: SH.warp, size: function () { return [900, 300]; },
		controls: [R('uScale', '噪声密度', 1, 10, 0.5, 3, '教学'), R('uWarp', '域扭曲强度 uWarp', 0, 5, 0.05, 1.9, 'uniform', 'QiGas 里是 1.9 ~ 2.4'), R('uSpeed', '流动速度', 0, 1, 0.05, 0.3, '教学'), K('uView', '右图染成蓝色发光', 0)],
		overlay: captions([['fbm(p)', '普通云纹'], ['w：两张 fbm 当 XY 偏移', '红 = x，绿 = y'], ['fbm(p + w·uWarp)', '被自己扭曲 → 卷起来']], 3, 1)
	});
	mount('laser', {
		frag: SH.laser,
		size: function (v) { return [v.uLength, Math.round(v.uHalfWidth * 6.4)]; },
		cssMax: function (v, w) { return w * 1.7; },
		controls: [
			R('uLength', '光束长度 uLength（像素）', 200, 720, 10, 480, 'uniform', '示例值，实际长度由 AI 决定'), R('uHalfWidth', '名义半宽 uHalfWidth（像素）', 4, 30, 1, 14, 'uniform', '示例值，实际由攻击决定'),
			R('uFade', '点亮进度 uFade', 0, 1, 0.01, 1), R('uSeed', '随机偏移 uSeed', 0, 10, 0.1, 0.3), R('uBright', '总亮度（顶点色）', 0, 1.5, 0.05, 1),
			C('uCore', '核心 uCore', [1, 0.93, 0.95]), C('uMid', '中层 uMid', [1, 0.25, 0.38]), C('uEdge', '外辉 uEdge', [0.8, 0.08, 0.2])
		]
	});
	mount('orb', {
		frag: SH.orb, size: function () { return [360, 360]; },
		controls: [
			R('uSeed', '随机偏移 uSeed', 0, 10, 0.1, 0), R('uBright', '总亮度', 0, 1.5, 0.05, 1), R('uSwirl', '螺旋卷曲程度（半径×该值）', 0, 10, 0.1, 3.6, '常数'),
			C('uCore', '核心 uCore', [1, 0.93, 0.95]), C('uMid', '中层 uMid', [1, 0.22, 0.36]), C('uEdge', '外缘 uEdge', [0.9, 0.1, 0.24])
		]
	});

	// ═════════ 第 5 章 ═════════
	var rampPresets = [
		{ label: '深红 → 近白', v: { uC0: [0, 0, 0], uC1: [0.8, 0.08, 0.2], uC2: [1, 0.25, 0.38], uC3: [1, 0.93, 0.95] } },
		{ label: '冷蓝', v: { uC0: [0, 0, 0], uC1: [0.22, 0.6, 1], uC2: [0.69, 0.84, 1], uC3: [1, 1, 1] } },
		{ label: '橙金', v: { uC0: [0, 0, 0], uC1: [1, 0.52, 0.12], uC2: [1, 0.81, 0.47], uC3: [1, 1, 1] } },
		{ label: '火焰', v: { uC0: [0, 0, 0], uC1: [0.55, 0.06, 0.04], uC2: [1, 0.5, 0.1], uC3: [1, 0.97, 0.8] } },
		{ label: '冰霜', v: { uC0: [0, 0.02, 0.06], uC1: [0.1, 0.35, 0.7], uC2: [0.5, 0.85, 1], uC3: [0.95, 1, 1] } }
	];
	mount('ramp', {
		frag: SH.ramp, size: function () { return [900, 330]; },
		controls: [
			S('uSrc', '灰度来源', [[0, 'fbm 云纹'], [1, '径向 + 噪声'], [2, '横向渐变']], 0), R('uScale', '噪声密度', 1, 10, 0.5, 4), R('uSpeed', '流动速度', 0, 1, 0.05, 0.3), R('uContrast', '对比度', 0.5, 4, 0.1, 1.4),
			R('uP1', '第 2 个色标位置', 0.05, 0.9, 0.01, 0.35), R('uP2', '第 3 个色标位置', 0.1, 0.95, 0.01, 0.7),
			C('uC0', '色标 0（灰度 0）', [0, 0, 0]), C('uC1', '色标 1', [0.8, 0.08, 0.2]), C('uC2', '色标 2', [1, 0.25, 0.38]), C('uC3', '色标 3（灰度 1）', [1, 0.93, 0.95])
		],
		presets: rampPresets,
		overlay: captions([['灰度', '图里只有明暗'], ['灰度 × 单色', '只有亮度变化'], ['色带映射', '低 = 深红，中 = 红，高 = 近白']], 3, 1)
	});
	mount('mix', {
		frag: SH.mix, size: function () { return [900, 300]; },
		controls: [
			R('uBias', '过渡偏置 uMixBias', 0, 1, 0.01, 0.5, 'uniform'), R('uTurb', '湍流强度', 0, 2, 0.05, 0.8, '常数'), R('uScale', '噪声密度', 1, 8, 0.1, 3, '教学'), R('uSpeed', '流动速度', 0, 1, 0.05, 0.3, '教学'),
			C('uBlue', '蓝', BLUE), C('uOrange', '橙', ORANGE)
		],
		overlay: captions([['过渡轴', '一条干净的渐变'], ['噪声 n', ''], ['结果', '(n-0.5)·湍流 把交界搅乱']], 3, 1)
	});

	// ═════════ 第 6 章 ═════════
	mount('aura', {
		frag: SH.aura, size: function () { return [300, 460]; }, cssMax: function () { return 420; },
		controls: [
			R('uStrength', '强度 uStrength', 0, 1.5, 0.01, 1, 'uniform'), R('uSeed', '随机偏移 uSeed', 0, 10, 0.1, 0), R('uMazeLo', '迷宫纹线宽（越小越粗）', 0.5, 0.95, 0.01, 0.8, '常数', 'smoothstep(下限, 0.97, 脊状噪声)'),
			K('uLb', '柱身包络', 1), K('uLm', '迷宫纹脉络', 1), K('uLd', '上升点阵', 1), K('uLt', '边缘火舌', 1), K('uLr', '脚下底环', 1),
			C('uMid', '中层 uMid', [0.95, 0.16, 0.3]), C('uEdge', '外缘 uEdge', [0.8, 0.08, 0.2]), C('uCore', '核心 uCore', [1, 0.75, 0.8])
		]
	});

	// ═════════ 第 7 章 ═════════
	mount('blend', {
		frag: SH.blend, size: function () { return [880, 300]; },
		controls: [R('uBright', '光的亮度', 0.2, 3, 0.05, 1.2, '教学'), R('uLayers', '叠加层数', 1, 6, 1, 1, '教学', '多叠几层看看哪种混合会变白 / 变黑'), R('uSpread', '各层错开的距离', 0, 3, 0.1, 1, '教学')],
		extra: function () { return { uAsp: 220 / 300 }; },
		overlay: captions([['预乘加法 alpha=0', '模组发光层：dst + rgb'], ['AlphaBlend 预乘', 'rgb + dst·(1-a)'], ['SourceAlpha 加法 + 预乘 rgb', '多乘一次 a → 偏暗'], ['黑底不透明', '黑色盖住背景']], 4, 1)
	});
	mount('magic', {
		frag: SH.magic, size: function () { return [700, 350]; },
		controls: [R('uN', 'MagicPixel 边长 N（示意值）', 1, 32, 1, 8, '教学', '实际边长以游戏为准，只要不是 1 就会出问题')],
		overlay: captions([['正确：整张贴图作源矩形', '着色器看到 uv 0~1'], ['错误：new Rectangle(0,0,1,1)', 'uv 只有 0~1/N → 只看见图案一角']], 2, 1)
	});

	// ═════════ 第 8 章 ═════════
	mount('distort', {
		frag: SH.distort, size: function () { return [900, 300]; },
		controls: [R('uStrength', '扭曲强度（uv 单位）', 0, 0.3, 0.005, 0.08, '教学'), R('uR0', '环半径', 0.1, 1.2, 0.01, 0.55, '教学'), R('uW', '环宽度', 0.02, 0.5, 0.01, 0.12, '教学'), K('uWrong', '错误做法：XY 偏移都取同一灰度', 0, '教学', '于是偏移全朝对角线')],
		overlay: captions([['控制图 R=方向 G=幅度', '颜色不是最终颜色'], ['原画面', ''], ['按 KScreen0 规则取样', '偏移 = (cos R·2π, sin R·2π)·G']], 3, 1)
	});

	// ═════════ 第 9 章 ═════════
	var noiseOpts = [['blobby', '云团（原样，值域窄）'], ['blobbyStretch', '云团（拉伸到满范围+对比）'], ['worley', '细胞'], ['white', '颗粒']];
	mount('calDissolve', {
		frag: SH.calDissolve, size: function () { return [392, 504]; }, cssMax: function () { return 420; },
		controls: [
			S('kind', '噪声贴图（槽 s1）', noiseOpts.map(function (o) { return [o[0], o[1]]; }), 'blobbyStretch', '教学', '常见的灰度噪声素材（云团 / 高对比 / 细胞 / 白噪声），这里用程序近似'),
			K('auto', '自动循环播放（溶解 ↔ 重建）', 1), R('uNoiseScale', 'noiseScale', 0.25, 6, 0.05, 1.5, 'uniform'), R('uIntensity', 'dissolveIntensity（关掉自动后用它）', 0, 1.05, 0.005, 0.45, 'uniform'), R('uTransOffset', 'transitionOffset（亮边宽度）', 0, 0.3, 0.005, 0.05, 'uniform'),
			R('ox', 'sampleOffset.x', 0, 1, 0.01, 0, 'uniform'), R('oy', 'sampleOffset.y', 0, 1, 0.01, 0, 'uniform'), C('uTransColor', 'transitionColor', [1, 0.55, 0.2]), K('uView', '只看噪声贴图', 0)
		],
		tex: function (v) { return { uImage0: getSpriteBig(), uNoise: getNoise(v.kind) }; },
		extra: function (v, d) { var o = { uSampleOffset: [v.ox, v.oy] }; if (v.auto) o.uIntensity = (0.5 - 0.5 * Math.cos(d.t * 1.6)) * 1.05; return o; }
	});
	// select 的值是字符串：这里的 kind 直接当贴图名
	mount('slCracks', {
		frag: SH.slCracks, size: function () { return [392, 504]; }, cssMax: function () { return 420; },
		controls: [K('auto', '自动循环播放（裂纹蔓延）', 1), R('uProgress', 'uTime（模组里 = (GlobalTimer-160)/600；关掉自动后用它）', 0, 1.3, 0.005, 0.5, 'uniform'), S('uView', '看哪张图', [[0, '最终效果'], [1, '进度图 ProgressionMap'], [2, '裂纹图 CrackMap']], 0)],
		extra: function (v, d) { return v.auto ? { uProgress: Math.min(1.3, (d.t * 0.5) % 1.5) } : {}; },
		tex: function () { return { uImage0: getSpriteBig(), uCrack: getNoise('crack'), uProg: getProg() }; }
	});
	mount('calTrail', {
		frag: SH.calTrail, size: function () { return [880, 120]; }, cssMax: function () { return 1100; },
		controls: [
			R('uFadeTile', '流纹图沿拖尾重复次数', 2, 40, 1, 20, '常数'), R('uFadeSpeed', '流纹图滚动速度', 0, 12, 0.1, 5.5, '常数'),
			R('uElecTile', '电弧图重复次数', 1, 20, 1, 6, '常数'), R('uElecSpeed', '电弧图滚动速度', 0, 8, 0.1, 2.5, '常数'),
			R('uLo', '电弧阈值下限 InverseLerp(0.4, …)', 0.1, 0.8, 0.01, 0.4, '常数'), R('uHi', '电弧阈值上限', 0.2, 0.95, 0.01, 0.5, '常数'),
			C('uColor', '拖尾颜色 uColor', [0.3, 0.85, 1], 'uniform'), S('uView', '看哪张图', [[0, '最终效果'], [1, '流纹图 × 横向包络'], [2, '电弧图']], 0)
		],
		tex: function () { return { uFade: getNoise('streak'), uElec: getNoise('ridge') }; }
	});

	// ═════════ 第 9 章：刀光 / 激光 / 机关 / Boss 护盾 / 火焰 ═════════
	var swooshPresets = [
		{ label: '冰蓝刀光', v: { uMode: 0, uC0: [0.02, 0.05, 0.2], uC1: [0.1, 0.4, 0.95], uC2: [0.55, 0.9, 1], uC3: [1, 1, 1] } },
		{ label: '炽红金', v: { uMode: 0, uC0: [0.15, 0, 0.02], uC1: [0.85, 0.1, 0.1], uC2: [1, 0.6, 0.15], uC3: [1, 0.97, 0.8] } },
		{ label: '紫金', v: { uMode: 0, uC0: [0.08, 0, 0.2], uC1: [0.55, 0.15, 0.9], uC2: [1, 0.55, 0.9], uC3: [1, 0.95, 0.6] } },
		{ label: '单色顶点色（无色带）', v: { uMode: 1, uVColor: [0.3, 0.8, 1] } }
	];
	mount('swoosh', {
		frag: SH.swoosh, size: function () { return [600, 440]; },
		controls: [
			K('auto', '自动挥一刀并循环', 1), R('uHeadManual', '手动：刀头角度（弧度）', -3, 3, 0.01, 0.4, '教学', '关掉自动后用它'),
			R('uSpan', '刀光张角（弧度）', 0.4, 3.5, 0.05, 2.0, '教学', '拖尾的长度，对应拖尾网格点数'),
			R('uFadePow', '沿拖尾淡出的指数', 0.3, 4, 0.05, 0.9, '教学', '形状图沿 x 的衰减'),
			R('uNoiseX', '噪声沿拖尾的频率', 0.5, 10, 0.1, 3, '教学'), R('uNoiseY', '噪声横向频率', 0.5, 10, 0.1, 3, '教学'), R('uScroll', '噪声滚动速度', -3, 3, 0.05, 0.8, '常数', 'uImage1 的 x 坐标 + uTime'),
			R('uLightShift', '亮度整体偏移 lightShift', -0.5, 0.6, 0.01, 0.12, 'uniform'), R('uAlphaFactor', '透明度系数 alphaFactor', 0.2, 3, 0.05, 1.8, 'uniform'),
			K('uGather', '尾端收窄 gather', 1, 'uniform'),
			S('uMode', '上色方式', [[0, '热力图 HeatMap：亮度 → 色带'], [1, '顶点色 VertexColor2：亮度 → 加亮 / 压暗'], [2, '拖尾位置 → 色带 MapColor']], 0, 'uniform'),
			C('uC0', '热力图 色标 0（最暗）', [0.02, 0.05, 0.2], 'uniform'), C('uC1', '热力图 色标 1', [0.1, 0.4, 0.95], 'uniform'), C('uC2', '热力图 色标 2', [0.55, 0.9, 1], 'uniform'), C('uC3', '热力图 色标 3（最亮）', [1, 1, 1], 'uniform'),
			C('uVColor', '顶点色（模式 1）', [0.3, 0.8, 1], 'uniform'), K('uShow', '画出刀身', 1),
			S('uView', '看哪张中间图', [[0, '最终效果'], [1, '形状图 shape'], [2, '噪声图 noise'], [3, '亮度 light = shape×noise + 偏移']], 0)
		],
		presets: swooshPresets,
		extra: function (v, d) {
			var ph = (d.t * 0.8) % 2, s = clamp(ph / 1.1, 0, 1), e = 1 - Math.pow(1 - s, 3);
			return { uHead: v.auto ? -2.4 + 3.4 * e : v.uHeadManual, uInner: 0.25, uOuter: 0.8, uAsp: 600 / 440 };
		}
	});
	mount('breach', {
		frag: SH.breach, size: function () { return [760, 130]; }, cssMax: function () { return 1000; },
		controls: [
			R('uStretch', '沿光束拉伸 stretch', 0.5, 12, 0.1, 4, 'uniform', '示例值（实际由弹幕长度决定）'), R('uDilation', '膨胀指数 dilation', 0.3, 4, 0.01, 1.37, 'uniform', '参考实现默认 1.37'), R('uFalloff', '横向衰减 falloff', 1, 16, 0.5, 6, 'uniform', '参考实现默认 6'),
			R('uSpeed', '时间流速', 0, 4, 0.05, 1, '教学'),
			C('uC0', '色带 0', [0.05, 0.1, 0.5], '教学'), C('uC1', '色带 1', [0.3, 0.7, 1], '教学'), C('uC2', '色带 2', [1, 1, 1], '教学'),
			S('uView', '看哪一层', [[0, '最终效果'], [1, '噪声 offset（把亮线挤向中线的力度）'], [2, '第二层 Color2（被挤过的亮线）']], 0)
		]
	});
	mount('brain', {
		frag: SH.brain, size: function () { return [420, 420]; }, cssMax: function () { return 480; },
		controls: [
			R('uPixel', '像素化格子 pixelRes（像素）', 1, 16, 1, 4, 'uniform'), R('uOpacity', '不透明度 opacity', 0, 1.5, 0.05, 1, 'uniform'),
			R('uPost', '色阶分层步长（0 = 关闭）', 0, 0.4, 0.01, 0.1, '常数', '原作写死 0.1：final - fmod(final, 0.1)'), R('uSpeed', '时间流速', 0, 3, 0.05, 1, '教学'),
			C('uColor', '颜色 color', [0.55, 0.75, 1], 'uniform')
		],
		extra: function () { return { uSize: 420 }; }
	});
	mount('runes', {
		frag: SH.runes, size: function () { return [420, 420]; }, cssMax: function () { return 480; },
		controls: [
			R('uIntensity', '位移强度 intensity（像素）', 0, 30, 0.5, 8, 'uniform'), R('uOpacity', '不透明度 opacity', 0, 2, 0.05, 1, 'uniform'), K('uDrawOrig', '保留原图（drawOriginal）', 0, 'uniform'),
			C('uColor1', '颜色 1', [0.4, 0.7, 1], 'uniform'), C('uColor2', '颜色 2', [0.9, 0.5, 1], 'uniform'), K('uView', '只看噪声', 0)
		],
		extra: function () { return { uSize: 420 }; }
	});
	mount('flame', {
		frag: SH.flame, size: function () { return [420, 460]; }, cssMax: function () { return 480; },
		controls: [
			K('uUpgrade', '升级版：色带 + 亮带（对比原版）', 0, '教学'),
			R('uM', '边缘阈值 m', 0.1, 1, 0.01, 0.5, 'uniform', '示例值'), R('uN', '边缘宽度 n', 0.05, 0.5, 0.01, 0.25, 'uniform', '示例值'), R('uSpeed', '时间流速', 0, 3, 0.05, 1, 'uniform'),
			R('uGrad', '渐变强度 gradientPower', 0, 3, 0.05, 1.5, 'uniform'), R('uTurb', '湍流强度 turbulencePower', 0, 5, 0.1, 1.5, 'uniform'), R('uGain', '分形增益 fractalGain', 0, 1.5, 0.05, 0.5, 'uniform'),
			C('uStart', '起始色 startColor', [1, 0.35, 0.05], 'uniform'), C('uEnd', '终点色 endColor', [1, 0.85, 0.3], 'uniform'), C('uGlow', '辉光色 glowColor', [1, 0.5, 0.1], 'uniform')
		]
	});
	// ═════════ 9.6~9.9：拖尾 / 刀光 / 彩虹激光 / 火焰 / 漩涡 ═════════
	// 原作的 1D 颜色图（Color_Red 等）在这里用 4 个色标近似
	var meacRamps = [
		{ label: '红', v: { uC0: [0.05, 0, 0], uC1: [0.7, 0.05, 0.05], uC2: [1, 0.35, 0.2], uC3: [1, 0.9, 0.8] } },
		{ label: '青', v: { uC0: [0, 0.03, 0.08], uC1: [0.05, 0.45, 0.8], uC2: [0.3, 0.95, 1], uC3: [0.95, 1, 1] } },
		{ label: '粉', v: { uC0: [0.08, 0, 0.06], uC1: [0.8, 0.15, 0.55], uC2: [1, 0.5, 0.8], uC3: [1, 0.95, 0.98] } },
		{ label: '血', v: { uC0: [0, 0, 0], uC1: [0.35, 0, 0.02], uC2: [0.85, 0.05, 0.1], uC3: [1, 0.6, 0.5] } },
		{ label: '黄', v: { uC0: [0.06, 0.03, 0], uC1: [0.8, 0.45, 0.02], uC2: [1, 0.85, 0.2], uC3: [1, 1, 0.85] } },
		{ label: '天顶（金紫）', v: { uC0: [0.04, 0, 0.1], uC1: [0.45, 0.1, 0.8], uC2: [1, 0.6, 0.85], uC3: [1, 0.95, 0.6] } }
	];
	mount('mTrail', {
		frag: SH.mTrail, size: function () { return [760, 150]; }, cssMax: function () { return 1000; },
		controls: [
			S('uMode', 'Pass（着色方式）', [[0, 'Trail：形状图(+静态图) × 颜色图(亮度)'], [1, 'Trail0：形状图 → 直接查颜色图'], [2, 'Trail2：彩虹拖尾（颜色图沿拖尾滚动）'], [3, 'KnifeLight：颜色图坐标 = 亮度 × z']], 0, 'uniform'),
			R('uZ', 'coord.z：整体透明 / 寿命权重', 0, 1.5, 0.01, 1, 'uniform', '代码里每个顶点各给一个值，通常沿拖尾递减、随寿命递减'), R('uFade', '沿拖尾的 z 衰减指数', 0, 3, 0.05, 0.8, '教学'),
			R('uScroll', '形状图滚动速度 t', -2, 2, 0.02, 0.5, 'uniform', '代码里 t = timeLeft × 0.04'), R('uStatic', '静态叠加图强度（uImage2）', 0, 1.5, 0.05, 0.6, 'uniform'),
			C('uC0', '颜色图 色标 0（亮度 0）', [0.05, 0, 0], '教学'), C('uC1', '色标 1', [0.7, 0.05, 0.05], '教学'), C('uC2', '色标 2', [1, 0.35, 0.2], '教学'), C('uC3', '色标 3（亮度 1）', [1, 0.9, 0.8], '教学'),
			S('uView', '看哪张图', [[0, '最终效果'], [1, '形状图（滚动后）'], [2, '静态叠加图']], 0)
		],
		presets: meacRamps
	});
	mount('mLaser', {
		frag: SH.mLaser, size: function () { return [760, 120]; }, cssMax: function () { return 1000; },
		controls: [
			K('uRainbow', '颜色图用彩虹（关 = 单色）', 1, '教学'), C('uColor', '单色颜色', [0.4, 0.8, 1], '教学'),
			R('uScroll', '滚动速度 t', -3, 3, 0.05, 1.0, 'uniform'), R('uTile', '彩虹沿光束重复次数', 0.2, 8, 0.1, 1, '教学', '原作里 colorTex 直接用 x + t，等于 1 次'),
			R('uMul', '颜色层系数', 0, 1.5, 0.05, 0.8, '常数'), R('uAdd', '白色层系数（形状图原样加回去）', 0, 1.5, 0.05, 0.8, '常数'), R('uStretch', '形状图沿光束拉伸', 0.5, 6, 0.1, 2, '教学'),
			S('uAlphaMode', '起点淡入 useAlpha', [[0, '0：不淡入'], [1, '1：前 2% 线性淡入'], [2, '2：前 0.2% 极快淡入，之后 0.95']], 0, 'uniform')
		]
	});
	var fireRamps = [
		{ label: '火焰', v: { uC0: [0, 0, 0], uC1: [0.6, 0.06, 0.02], uC2: [1, 0.5, 0.08], uC3: [1, 0.95, 0.7] } },
		{ label: '蓝焰', v: { uC0: [0, 0, 0.03], uC1: [0.05, 0.2, 0.7], uC2: [0.3, 0.7, 1], uC3: [0.95, 1, 1] } },
		{ label: '紫焰', v: { uC0: [0.02, 0, 0.04], uC1: [0.4, 0.05, 0.6], uC2: [0.9, 0.35, 1], uC3: [1, 0.9, 1] } }
	];
	mount('mFire', {
		frag: SH.mFire, size: function () { return [420, 460]; }, cssMax: function () { return 480; },
		controls: [
			R('uTi', '噪声频率 uTi（越大，条纹越密）', 1, 20, 0.5, 8, 'uniform'), R('uT1', '条纹相位流速 uTime1', -6, 6, 0.1, 2, 'uniform'), R('uT2', '噪声纵向滚动 uTime2', -2, 2, 0.02, -0.5, 'uniform'),
			R('uH', '火焰高度 uH', 0.1, 1.5, 0.01, 0.85, 'uniform'),
			R('uNx', '噪声横向密度', 1, 10, 0.1, 4, '教学'), R('uNy', '噪声纵向密度', 1, 10, 0.1, 3, '教学'), K('uMask', '套一个柱形遮罩（原作用精灵形状）', 1, '教学'),
			C('uC0', '颜色图 色标 0', [0, 0, 0], '教学'), C('uC1', '色标 1', [0.6, 0.06, 0.02], '教学'), C('uC2', '色标 2', [1, 0.5, 0.08], '教学'), C('uC3', '色标 3', [1, 0.95, 0.7], '教学'),
			S('uView', '看哪一层', [[0, '最终效果（Fire pass）'], [1, 'a：条纹灰度（Fire1 pass）'], [2, '噪声 n']], 0)
		],
		presets: fireRamps
	});
	mount('mVortex', {
		frag: SH.mVortex, size: function () { return [420, 420]; }, cssMax: function () { return 480; },
		controls: [
			R('uRot', '旋转滞后 Rotation', -4, 4, 0.05, 1.2, 'uniform', '示例值'), R('uExp', '指数 Exponent', 0.5, 6, 0.05, 2, 'uniform', '示例值'), R('uMulti', '倍率 Multi', 0.5, 8, 0.1, 3, 'uniform', '示例值'),
			R('uUvx', 'UVMulti（采样半径缩放）', 0.5, 5, 0.05, 2, 'uniform', '示例值'), R('uWidth', '环宽 Width', 0.3, 4, 0.05, 1.8, 'uniform', '源码注释 1.8'), R('uCenter', '环半径 WidthCenter', 0.05, 0.9, 0.01, 0.4, 'uniform', '源码注释 0.4'),
			R('uSpeed', '向外流速 iTime', -2, 2, 0.05, 0.5, 'uniform'), R('uAngF', '角向噪声频率', 0.5, 6, 0.1, 2, '教学'), R('uSat', 'colorize 饱和度', 0, 1, 0.01, 0.8, '常数'),
			C('uTint', '色调 drawColor', [0.45, 0.6, 1], 'uniform')
		]
	});
})();
