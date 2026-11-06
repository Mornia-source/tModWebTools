// 教程页用的片元着色器（GLSL ES 1.0）。全部由项目 / 其它模组的 HLSL .fx 手工移植而来：
//   frac→fract  lerp→mix  saturate→clamp  atan2→atan  smoothstep(a>b) → 自写 ss()（GLSL 规定 edge0>=edge1 未定义，HLSL 则按反向处理）
//   pow(负数) → pw()/sq()，uv 统一成 HLSL 的「左上角为原点、y 向下」。
// 没有和游戏逐像素比对过（未实测）。
window.SH = {};

SH.common = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
vec2 UV() { return vec2(gl_FragCoord.x / uRes.x, 1.0 - gl_FragCoord.y / uRes.y); }
float sq(float x) { return x * x; }
float pw(float x, float e) { return pow(max(x, 0.0), e); }
float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// 可调层数的 fbm（教学用）；返回值没归一化，与模组里的 fbm 在 oct = 4 时完全一致
float fbmN(vec2 p, float oct) {
	float s = 0.0;
	float a = 0.5;
	for (int i = 0; i < 8; i++) {
		if (float(i) >= oct) break;
		s += a * vnoise(p);
		p = p * 2.03 + vec2(7.1, 3.7);
		a *= 0.5;
	}
	return s;
}
float fbm(vec2 p) { return fbmN(p, 4.0); }
// Voronoi 的 F2 - F1：细胞边缘处接近 0
float cellEdge(vec2 p, float t) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	float d1 = 8.0;
	float d2 = 8.0;
	for (int y = -1; y <= 1; y++) {
		for (int x = -1; x <= 1; x++) {
			vec2 g = vec2(float(x), float(y));
			vec2 o = hash2(i + g);
			o = 0.5 + 0.42 * sin(t + 6.2831 * o);
			vec2 r = g + o - f;
			float d = dot(r, r);
			if (d < d1) { d2 = d1; d1 = d; }
			else if (d < d2) { d2 = d; }
		}
	}
	return sqrt(d2) - sqrt(d1);
}
float boxSd(vec2 p, vec2 h, float r) {
	vec2 q = abs(p) - h + r;
	return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
`;

// ───────── 第 1 章：乱图图鉴 ─────────
SH.gallery = `
uniform float uScale;
uniform float uSpeed;
uniform float uMode;
uniform float uThr;
uniform float uContrast;
float tileVal(int k, vec2 lp, float t, float s) {
	vec2 p = lp * s;
	if (k == 0) return vnoise(p * 1.5 + vec2(0.0, -t));
	if (k == 1) return fbm(p + vec2(0.0, -t));
	if (k == 2) { float n = fbm(p + vec2(0.0, -t)); return pw(1.0 - abs(2.0 * n - 1.0), 5.0); }
	if (k == 3) {
		vec2 q = p + vec2(0.0, -t);
		vec2 w = vec2(fbm(q + vec2(0.0, t * 0.25)), fbm(q + vec2(5.2, 1.3 - t * 0.2))) - 0.5;
		return fbm(q + w * 2.4);
	}
	if (k == 4) return pw(clamp(1.0 - cellEdge(p * 1.2, t * 0.5) / 0.2, 0.0, 1.0), 2.0);
	if (k == 5) return fbm(vec2(lp.x * s * 0.6 - t * 1.5, lp.y * s * 5.0));
	if (k == 6) { float m = fbm(p * vec2(0.8, 1.0) + vec2(0.0, -t)); return ss(0.80, 0.97, 1.0 - abs(2.0 * m - 1.0)); }
	if (k == 7) {
		vec2 cell = vec2(lp.x * s * 1.5, lp.y * s * 1.5 - t * 2.4);
		return step(0.45, hash(floor(cell))) * ss(0.22, 0.04, length(fract(cell) - 0.5));
	}
	if (k == 8) { float sd = boxSd((lp - 0.5) * 2.0, vec2(0.55, 0.35), 0.25); return 1.0 - ss(-0.15, 0.5, sd); }
	if (k == 9) {
		vec2 px = lp * 40.0;
		return 0.04 + hash(floor(px / vec2(5.0, 4.0)) + 113.0) * 0.72 + hash(floor(px / 2.0) + 271.0) * 0.22;
	}
	if (k == 10) { float x = lp.x * 2.0 - 1.0; return ss(1.0, 0.55, abs(x)) * ss(0.0, 0.45, lp.y) * (0.25 + 0.75 * lp.y); }
	vec2 d = lp - 0.5;
	return exp(-dot(d, d) * 16.0);
}
void main() {
	vec2 uv = UV();
	vec2 g4 = vec2(uv.x * 4.0, uv.y * 3.0);
	vec2 cell = floor(g4);
	vec2 lp = fract(g4);
	int k = int(cell.x + 4.0 * cell.y);
	float v = tileVal(k, lp, uTime * uSpeed, uScale);
	v = clamp((v - 0.5) * uContrast + 0.5, 0.0, 1.0);
	vec3 c = vec3(v);
	if (uMode > 1.5) c = vec3(step(uThr, v));
	vec2 e = min(lp, 1.0 - lp) * vec2(uRes.x / 4.0, uRes.y / 3.0);
	if (min(e.x, e.y) < 1.5) c = vec3(0.04, 0.05, 0.08);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 1 章：同一张噪声的四种解释 ─────────
SH.interpret = `
uniform float uScale; uniform float uOct; uniform float uThr; uniform float uSoft; uniform float uAmt; uniform float uSpeed;
float line(vec2 q) {
	vec2 f = abs(fract(q * 8.0) - 0.5);
	return ss(0.43, 0.5, max(f.x, f.y));
}
void main() {
	vec2 uv = UV();
	float pn = floor(uv.x * 4.0);
	vec2 lp = vec2(fract(uv.x * 4.0), uv.y);
	float t = uTime * uSpeed;
	float norm = 1.0 / (1.0 - pow(0.5, uOct));
	vec2 p = lp * uScale + vec2(0.0, -t);
	float n = fbmN(p, uOct) * norm;
	vec3 c = vec3(0.0);
	if (pn < 0.5) {
		c = vec3(n);
	} else if (pn < 1.5) {
		c = vec3(0.25, 0.7, 1.0) * ss(uThr, uThr + uSoft + 0.0001, n);
	} else if (pn < 2.5) {
		vec2 off = (vec2(n, fbmN(p + vec2(5.2, 1.3), uOct) * norm) - 0.5) * uAmt;
		float l = line(lp + off);
		c = mix(vec3(0.05, 0.07, 0.12), vec3(0.8, 0.9, 1.0), l);
	} else {
		vec3 c0 = vec3(0.0); vec3 c1 = vec3(0.45, 0.04, 0.1); vec3 c2 = vec3(1.0, 0.45, 0.1); vec3 c3 = vec3(1.0, 0.97, 0.85);
		if (n < 0.4) c = mix(c0, c1, n / 0.4);
		else if (n < 0.7) c = mix(c1, c2, (n - 0.4) / 0.3);
		else c = mix(c2, c3, clamp((n - 0.7) / 0.3, 0.0, 1.0));
	}
	vec2 e = vec2(fract(uv.x * 4.0), 0.5) * uRes.x / 4.0;
	if (min(e.x, uRes.x / 4.0 - e.x) < 1.5) c = vec3(0.04, 0.05, 0.08);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 2 章：SDF 遮罩 4 联 ─────────
SH.maskPanels = `
uniform sampler2D uImage0;
uniform vec2 uAspect; uniform float uScale; uniform float uAmp; uniform float uThr; uniform float uSpeed;
void main() {
	vec2 uv = UV();
	float pn = floor(uv.x * 4.0);
	vec2 lp = vec2(fract(uv.x * 4.0), uv.y);
	vec4 m = texture2D(uImage0, lp);
	vec3 c = vec3(0.0);
	if (pn < 0.5) c = vec3(m.r);
	else if (pn < 1.5) c = vec3(m.g);
	else if (pn < 2.5) c = vec3(step(uThr, m.r));
	else {
		float n = fbm(lp * uAspect * uScale + vec2(0.0, -uTime * uSpeed));
		float field = m.r + (n - 0.5) * uAmp;
		c = vec3(0.3, 0.75, 1.0) * ss(uThr - 0.1, uThr + 0.1, field) * (0.5 + 0.5 * m.g);
	}
	vec2 e = vec2(fract(uv.x * 4.0)) * uRes.x / 4.0;
	if (min(e.x, uRes.x / 4.0 - e.x) < 1.5) c = vec3(0.3, 0.1, 0.1);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 3 章：QiGas（林德薇恩的气） ─────────
SH.qi = `
uniform sampler2D uImage0;
uniform float uForm; uniform float uAlpha; uniform float uNoiseScale; uniform float uWarp; uniform float uSeed;
uniform float uMixBias; uniform float uMixFromB; uniform float uMixTurb; uniform float uView;
uniform vec2 uFlow; uniform vec2 uAspect; uniform vec2 uOffset; uniform vec2 uMixAxis;
uniform vec3 uBlue; uniform vec3 uOrange;
void main() {
	vec2 uv = UV();
	vec4 mask = texture2D(uImage0, uv);
	float m = mask.r;
	float depth = mask.g;
	float t = uTime + uSeed;
	vec2 q = uv * uAspect * uNoiseScale;
	vec2 p = q + uOffset + uFlow * t;
	vec2 w = vec2(fbm(p + vec2(0.0, t * 0.25)), fbm(p + vec2(5.2, 1.3 - t * 0.2))) - 0.5;
	float n = fbm(p + w * uWarp);
	vec2 flowDir = normalize(uFlow + vec2(0.0001, 0.0001));
	vec2 across = vec2(-flowDir.y, flowDir.x);
	float along = dot(q, flowDir) * 0.5 - t * length(uFlow) * 0.6;
	float side = dot(q, across) * 2.6;
	float streak = fbm(vec2(along + w.x * 1.5, side + w.y));
	float hole = fbm(p * 1.6 + vec2(3.3, -t * 0.35));
	float amp = mix(2.1, 0.85, uForm);
	float field = m * mix(0.8, 1.0, uForm) + (n - 0.5) * amp + (streak - 0.5) * 0.35 * uForm;
	float thr = mix(0.74, 0.42, uForm);
	float body = ss(thr - 0.2, thr + 0.22, field);
	body *= 1.0 - 0.55 * uForm * ss(0.55, 0.8, hole) * ss(0.1, 0.5, depth);
	float rim = exp(-sq((field - (thr + 0.14)) / 0.13)) * (0.2 + 0.85 * streak) * 0.75;
	float wisp = ss(0.3, 0.7, m) * (1.0 - body) * pw(n, 3.0) * 1.6;
	float halo = ss(0.02, 0.55, m) * (0.3 + 0.7 * n) * 0.2;
	float mixBase = mix(dot(uv - 0.5, uMixAxis) + 0.5, mask.b, uMixFromB);
	float mixv = mixBase + (uMixBias - 0.5) + (n - 0.5) * uMixTurb;
	float orange = ss(0.38, 0.62, mixv);
	vec3 gas = mix(uBlue, uOrange, orange);
	vec3 hot = mix(gas, vec3(1.0), 0.6);
	float cloud = 0.12 + 1.6 * pw(n, 1.6);
	vec3 rgb = gas * body * cloud * (0.62 + 0.38 * depth) * (0.55 + 0.45 * uForm);
	rgb += hot * rim * (0.5 + 0.6 * uForm);
	rgb += hot * body * depth * ss(0.42, 0.85, n) * 0.9 * uForm;
	rgb += gas * (halo + wisp) * (0.5 + 0.5 * uForm);
	rgb *= uAlpha;
	vec3 bg = vec3(0.025, 0.03, 0.05);
	vec3 c = bg + rgb;
	if (uView > 0.5) {
		if (uView < 1.5) c = vec3(m);
		else if (uView < 2.5) c = vec3(depth);
		else if (uView < 3.5) c = vec3(n);
		else if (uView < 4.5) c = vec3(w + 0.5, 0.5);
		else if (uView < 5.5) c = vec3(clamp(field, 0.0, 1.0));
		else if (uView < 6.5) c = vec3(body);
		else if (uView < 7.5) c = vec3(clamp(rim, 0.0, 1.0));
		else if (uView < 8.5) c = vec3(streak);
		else c = mix(uBlue, uOrange, orange);
	}
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 3 章：溶解工作台（通用） ─────────
SH.dissolve = `
uniform float uProgress; uniform float uEdge; uniform float uKind; uniform float uScale; uniform float uNormalize; uniform float uView;
uniform vec3 uEdgeColor;
uniform sampler2D uImage0;
void main() {
	vec2 uv = UV();
	vec4 spr = texture2D(uImage0, uv);
	float cov = spr.a;
	float n;
	if (uKind < 0.5) {
		n = fbm(uv * uScale + 3.0);
		if (uNormalize > 0.5) n = clamp((n - 0.2) / 0.6, 0.0, 1.0);
	} else if (uKind < 1.5) {
		n = hash(floor(uv * uScale * 5.0) + 7.0);
	} else {
		n = fbm(vec2(uv.x * uScale * 0.5, uv.y * uScale * 9.0) + 3.0);
		if (uNormalize > 0.5) n = clamp((n - 0.2) / 0.6, 0.0, 1.0);
	}
	float thr = uProgress * (1.0 + uEdge);
	float vis = ss(thr - uEdge - 0.01, thr - uEdge + 0.01, n) ;
	float edgeBand = (1.0 - step(thr, n)) * vis;
	vec3 body = spr.rgb;
	vec3 bg = vec3(0.03, 0.035, 0.06) + 0.03 * step(0.5, fract(uv.x * 10.0)) * step(0.5, fract(uv.y * 10.0));
	vec3 col = mix(body, uEdgeColor, edgeBand);
	vec3 c = mix(bg, col, cov * vis);
	if (uView > 0.5) c = vec3(n);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 3 章：CorpseSignal（尸块信号消解） ─────────
SH.corpse = `
uniform sampler2D uImage0;
uniform vec2 uTexSize; uniform float uProgress; uniform float uClock; uniform float uSeed; uniform float uView;
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed * 17.13) * 43758.5453); }
void main() {
	vec2 uv = UV();
	vec2 px = uv * uTexSize;
	float coverage = clamp(uProgress * 2.8, 0.0, 1.0);
	float dissolve = clamp((uProgress - 0.26) / 0.74, 0.0, 1.0);
	float clock = floor(uClock * 0.22);
	vec3 bg = vec3(0.03, 0.035, 0.06) + 0.025 * step(0.5, fract(uv.x * 6.0)) * step(0.5, fract(uv.y * 7.0));
	float coarse = hash21(floor(px / vec2(5.0, 4.0)) + 113.0);
	float fine = hash21(floor(px / 2.0) + 271.0);
	float threshold = 0.04 + coarse * 0.72 + fine * 0.22;
	vec2 drift = vec2(clock * 1.7, clock * 1.1);
	vec2 warpCell = floor((px + drift) / 8.0);
	vec2 warp = vec2(hash21(warpCell + 31.0), hash21(warpCell + 79.0)) * 3.0;
	vec2 block = floor((px + drift + warp) / vec2(3.5, 4.0));
	float selector = hash21(block + vec2(clock, 0.0));
	vec3 signal = vec3(1.0, 0.17, 0.32);
	signal = mix(signal, vec3(0.65, 1.0, 0.12), step(0.25, selector));
	signal = mix(signal, vec3(0.08, 0.95, 1.0), step(0.50, selector));
	signal = mix(signal, vec3(0.72, 0.22, 1.0), step(0.75, selector));
	if (uView > 0.5 && uView < 1.5) { gl_FragColor = vec4(vec3(threshold), 1.0); return; }
	if (uView > 1.5) { gl_FragColor = vec4(signal, 1.0); return; }
	vec2 patch = floor(px / 7.0);
	float jitter = (hash21(patch + clock) - 0.5) * 1.4 * coverage;
	vec2 hf = 0.5 / uTexSize;
	vec2 shifted = clamp(uv + vec2(jitter, 0.0) / uTexSize, hf, 1.0 - hf);
	vec4 original = texture2D(uImage0, uv);
	vec4 source = texture2D(uImage0, shifted);
	float alpha = original.a;
	if (alpha < 0.015) { gl_FragColor = vec4(bg, 1.0); return; }
	float scan = mix(0.78, 1.0, hash21(floor(px / 2.0) + clock));
	float dropout = mix(0.32, 1.0, step(0.10, hash21(block + clock + 43.0)));
	float replace = coverage * step(1.0 - coverage, hash21(block + 19.0));
	vec3 rgb = mix(source.rgb, signal * alpha * scan * dropout, replace);
	if (threshold - dissolve < 0.0) { gl_FragColor = vec4(bg, 1.0); return; }
	float edge = step(threshold - dissolve, 0.055) * step(0.001, dissolve);
	rgb = mix(rgb, mix(signal, vec3(1.0), 0.55) * alpha, edge * 0.9);
	gl_FragColor = vec4(rgb + bg * (1.0 - alpha), 1.0);
}
`;

// ───────── 第 3 章：PRTS 护盾 ─────────
SH.shield = `
uniform float uStrength; uniform float uSeed; uniform float uView;
uniform vec3 uMid; uniform vec3 uEdge; uniform vec3 uHot;
uniform vec4 uImpacts[4];
void main() {
	vec2 uv = UV();
	vec2 p = (uv - 0.5) * 2.0;
	float r = length(p);
	float theta = atan(p.y, p.x);
	float t = uTime;
	float inside = step(r, 1.0);
	float dn = fbm(vec2(p.x * 2.2 + 2.0, p.y * 2.2 + uSeed));
	float thresh = (1.0 - uStrength) * 1.1;
	float vis = ss(thresh - 0.02, thresh + 0.04, dn);
	float dissolveEdge = ss(thresh, thresh + 0.03, dn) * (1.0 - ss(thresh + 0.03, thresh + 0.1, dn)) * step(0.001, 1.0 - uStrength);
	float rim = exp(-sq((r - 0.95) / 0.027));
	float halo = exp(-sq((r - 0.95) / 0.09)) * 0.22;
	float edgeFade = pw(clamp(r, 0.0, 1.0), 4.0);
	float vein = pw(clamp(1.0 - cellEdge(vec2(theta / 6.2831 * 9.0 + t * 0.13 * 9.0 + uSeed, r * 3.2 - t * 0.7), t * 0.45) / 0.2, 0.0, 1.0), 2.0);
	float blot = ss(0.4, 0.75, fbm(vec2(p.x * 1.6 + t * 0.05, p.y * 1.6 - t * 0.24 + uSeed)));
	float fill = edgeFade * (0.05 + 0.17 * vein + 0.07 * blot);
	float ripple = 0.0;
	float hot = 0.0;
	for (int i = 0; i < 4; i++) {
		vec4 im = uImpacts[i];
		float d = length(p - im.xy);
		float act = im.w * step(im.z, 1.0);
		ripple += act * exp(-sq((d - im.z * 1.4) / 0.05)) * (1.0 - im.z);
		hot += act * exp(-d * d * 80.0) * (1.0 - im.z) * 2.0;
	}
	vec3 light = uMid * fill + uEdge * (rim * 0.75 + halo) + uHot * (hot * 0.9) + uEdge * ripple * 0.9;
	light += uEdge * dissolveEdge * 1.4;
	vec3 rgb = light * inside * vis * uStrength;
	float a = inside * vis * uStrength * 0.35;
	rgb += (uEdge * ripple * 0.9 + uHot * hot * 0.9) * inside * (1.0 - vis) * uStrength;
	vec3 bg = vec3(0.07, 0.08, 0.12) + 0.06 * step(0.5, fract(uv.x * 12.0)) * step(0.5, fract(uv.y * 12.0));
	bg += vec3(0.5, 0.5, 0.55) * ss(0.3, 0.0, length(p - vec2(0.0, 0.05)));
	vec3 c = bg * (1.0 - a) + rgb;
	if (uView > 0.5) {
		if (uView < 1.5) c = vec3(dn) * inside;
		else if (uView < 2.5) c = vec3(vein * edgeFade) * inside;
		else c = vec3(blot * edgeFade) * inside;
	}
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 4 章：域扭曲对比 ─────────
SH.warp = `
uniform float uScale; uniform float uWarp; uniform float uSpeed; uniform float uView;
void main() {
	vec2 uv = UV();
	float pn = floor(uv.x * 3.0);
	vec2 lp = vec2(fract(uv.x * 3.0), uv.y);
	float t = uTime * uSpeed;
	vec2 p = lp * uScale + vec2(0.0, -t);
	vec2 w = vec2(fbm(p + vec2(0.0, t * 0.25)), fbm(p + vec2(5.2, 1.3 - t * 0.2))) - 0.5;
	vec3 c;
	if (pn < 0.5) {
		c = vec3(fbm(p));
	} else if (pn < 1.5) {
		c = vec3(w + 0.5, 0.5);
	} else {
		float n = fbm(p + w * uWarp);
		c = vec3(n);
		if (uView > 0.5) c = mix(vec3(0.02, 0.03, 0.06), vec3(0.3, 0.75, 1.0), pw(n, 1.6) * 1.6);
	}
	vec2 e = vec2(fract(uv.x * 3.0)) * uRes.x / 3.0;
	if (min(e.x, uRes.x / 3.0 - e.x) < 1.5) c = vec3(0.3, 0.1, 0.1);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 4 章：PRTS 激光 ─────────
SH.laser = `
uniform float uLength; uniform float uHalfWidth; uniform float uSeed; uniform float uFade; uniform float uBright;
uniform vec3 uCore; uniform vec3 uMid; uniform vec3 uEdge;
void main() {
	vec2 uv = UV();
	float x = uv.x * uLength;
	float r = abs(uv.y - 0.5) * 2.0 * 3.2;
	float y = (uv.y - 0.5) * 2.0 * 3.2 * uHalfWidth;
	float t = uTime + uSeed;
	float warp = fbm(vec2(x * 0.010 - t * 2.4, y * 0.045 + uSeed * 9.0));
	float warp2 = fbm(vec2(x * 0.028 + t * 3.3 + warp * 2.0, y * 0.11 - t * 0.7));
	float pulse = pow(vnoise(vec2(x * 0.011 - t * 11.0, uSeed * 3.0)), 2.2);
	float wide = 0.78 + 0.55 * pulse;
	float rr = r / wide;
	float rag = 0.65 + 0.7 * warp2;
	float glow = exp(-sq(rr * 0.62 / rag)) * (0.30 + 1.0 * warp2);
	float env = exp(-sq(rr / (0.62 + 0.38 * (warp - 0.5))));
	float hw = max(uHalfWidth, 1.0);
	float s1 = 0.5 + 0.5 * sin(y * 0.55 / hw * 6.2832 + warp * 7.0 + t * 6.0 + sin(x * 0.02 - t * 3.0) * 2.0);
	float s2 = 0.5 + 0.5 * sin(y * 1.3 / hw * 6.2832 - warp2 * 8.0 - t * 9.0 + x * 0.006);
	float fil = (pw(s1, 7.0) * 0.8 + pw(s2, 9.0) * 0.7) * ss(1.9, 0.15, rr);
	float n1 = fbm(vec2(x * 0.034 - t * 8.0, y * 0.17 / max(uHalfWidth * 0.2, 1.0) + warp * 3.0 + uSeed));
	float n2 = fbm(vec2(x * 0.085 + t * 13.0, y * 0.42 / max(uHalfWidth * 0.2, 1.0) - warp2 * 4.0));
	float vein1 = pw(1.0 - abs(2.0 * n1 - 1.0), 5.0) * ss(1.7, 0.1, rr);
	float vein2 = pw(1.0 - abs(2.0 * n2 - 1.0), 7.0) * ss(1.3, 0.0, rr);
	float flick = 0.55 + 0.9 * vnoise(vec2(x * 0.07 - t * 24.0, uSeed * 5.0)) * (0.6 + 0.8 * vnoise(vec2(x * 0.21 + t * 31.0, 3.0)));
	float core = exp(-sq(rr / 0.13)) * flick;
	float slot = floor(t * 9.0);
	float arcOn = step(0.5, hash(vec2(slot, uSeed)));
	float arcY = sin(x * 0.021 + slot * 1.7 + warp * 4.0) * 1.35 * uHalfWidth;
	float arc = arcOn * pw(clamp(1.0 - abs(y - arcY) / (uHalfWidth * 0.08 + 0.6), 0.0, 1.0), 2.0) * ss(0.0, 60.0, x);
	vec2 cell = vec2(x / 9.0 - t * 22.0, y / 4.5 + uSeed * 7.0);
	float spark = step(0.985, hash(floor(cell))) * pw(clamp(1.0 - length(fract(cell) - 0.5) * 2.0, 0.0, 1.0), 2.0) * ss(3.0, 0.8, rr);
	float head = exp(-sq(x / (uHalfWidth * 3.0 + 1.0))) * 1.2 * exp(-sq(r * 0.7));
	float reach = uFade * uLength;
	float tailRag = 0.55 + 0.45 * vnoise(vec2(y * 0.2 + t * 4.0, x * 0.01));
	float tail = clamp((reach - x) / (uHalfWidth * 6.0 * tailRag + 4.0), 0.0, 1.0);
	float start = ss(0.0, uHalfWidth * 1.5 + 2.0, x);
	vec3 rgb = uEdge * glow + uMid * (env * 0.6 + fil * 0.4 + vein1 * 0.75) + uCore * (core * 0.95 + arc * 1.4 + vein2 * 0.55 + spark * 1.5);
	rgb = rgb * tail * (0.55 + 0.45 * start) + uCore * head * tail;
	rgb *= 0.8 * uBright;
	gl_FragColor = vec4(vec3(0.02, 0.025, 0.04) + rgb, 1.0);
}
`;

// ───────── 第 4 章：PRTS 光球 ─────────
SH.orb = `
uniform float uSeed; uniform float uBright; uniform float uSwirl;
uniform vec3 uCore; uniform vec3 uMid; uniform vec3 uEdge;
void main() {
	vec2 uv = UV();
	vec2 p = (uv - 0.5) * 2.0;
	float r = length(p);
	float a = atan(p.y, p.x);
	float t = uTime + uSeed;
	float swirl = a + r * uSwirl - t * 2.3;
	vec2 q = vec2(cos(swirl), sin(swirl)) * r;
	float n = fbm(q * 3.0 + vec2(t * 0.7, uSeed * 5.0));
	float n2 = fbm(q * 7.0 - vec2(t * 1.5, 0.0) + n * 2.2);
	float body = ss(0.98, 0.72, r);
	float ridge = pw(1.0 - abs(2.0 * n2 - 1.0), 4.0);
	float rim = pw(clamp(r / 0.95, 0.0, 1.0), 3.0) * body;
	float core = exp(-r * r * 20.0) * (0.85 + 0.3 * vnoise(vec2(t * 14.0, uSeed)));
	float halo = exp(-r * r * 2.3) * (1.0 - body) * 0.8;
	vec3 rgb = uEdge * (rim * 1.1 + halo) + uMid * body * (0.12 + 0.75 * n + ridge * 0.7) + uCore * (core * 0.85 + ridge * body * 0.3 * (1.0 - r));
	rgb *= 1.15 * uBright;
	gl_FragColor = vec4(vec3(0.02, 0.025, 0.04) + rgb, 1.0);
}
`;

// ───────── 第 5 章：色带映射 ─────────
SH.ramp = `
uniform float uSrc; uniform float uScale; uniform float uSpeed; uniform float uP1; uniform float uP2; uniform float uContrast;
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3;
vec3 ramp(float x) {
	if (x < uP1) return mix(uC0, uC1, x / max(uP1, 0.001));
	if (x < uP2) return mix(uC1, uC2, (x - uP1) / max(uP2 - uP1, 0.001));
	return mix(uC2, uC3, (x - uP2) / max(1.0 - uP2, 0.001));
}
void main() {
	vec2 uv = UV();
	if (uv.y > 0.9) { gl_FragColor = vec4(ramp(uv.x), 1.0); return; }
	vec2 lp = vec2(fract(uv.x * 3.0), uv.y / 0.9);
	float pn = floor(uv.x * 3.0);
	float v;
	if (uSrc < 0.5) v = fbm(lp * uScale + vec2(0.0, -uTime * uSpeed)) / 0.9375;
	else if (uSrc < 1.5) v = 1.0 - clamp(length(lp - 0.5) * 2.0, 0.0, 1.0) + (fbm(lp * uScale + uTime * uSpeed) - 0.5) * 0.4;
	else v = lp.x;
	v = clamp((v - 0.5) * uContrast + 0.5, 0.0, 1.0);
	vec3 c;
	if (pn < 0.5) c = vec3(v);
	else if (pn < 1.5) c = uC2 * v;
	else c = ramp(v);
	vec2 e = vec2(fract(uv.x * 3.0)) * uRes.x / 3.0;
	if (min(e.x, uRes.x / 3.0 - e.x) < 1.5) c = vec3(0.04, 0.05, 0.08);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 5 章：蓝橙过渡（QiGas 的 mixv） ─────────
SH.mix = `
uniform float uBias; uniform float uTurb; uniform float uScale; uniform float uSpeed;
uniform vec3 uBlue; uniform vec3 uOrange;
void main() {
	vec2 uv = UV();
	float pn = floor(uv.x * 3.0);
	vec2 lp = vec2(fract(uv.x * 3.0), uv.y);
	float n = fbm(lp * uScale + vec2(0.0, -uTime * uSpeed));
	float axis = dot(lp - 0.5, vec2(0.0, -1.0)) + 0.5;
	float mixv = axis + (uBias - 0.5) + (n - 0.5) * uTurb;
	float orange = ss(0.38, 0.62, mixv);
	vec3 c;
	if (pn < 0.5) c = vec3(axis);
	else if (pn < 1.5) c = vec3(n);
	else c = mix(uBlue, uOrange, orange) * (0.35 + 0.9 * pw(n, 1.6));
	vec2 e = vec2(fract(uv.x * 3.0)) * uRes.x / 3.0;
	if (min(e.x, uRes.x / 3.0 - e.x) < 1.5) c = vec3(0.04, 0.05, 0.08);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 6 章：AuraColumn ─────────
SH.aura = `
uniform float uStrength; uniform float uSeed; uniform float uMazeLo;
uniform float uLb; uniform float uLm; uniform float uLd; uniform float uLt; uniform float uLr;
uniform vec3 uMid; uniform vec3 uEdge; uniform vec3 uCore;
void main() {
	vec2 uv = UV();
	float x = (uv.x - 0.5) * 2.0;
	float y = uv.y;
	float t = uTime + uSeed;
	float side = ss(1.0, 0.55, abs(x));
	float top = ss(0.0, 0.45, y);
	float body = side * top * (0.25 + 0.75 * y);
	float m = fbm(vec2(x * 2.4 + uSeed, y * 3.2 + t * 1.1));
	float maze = ss(uMazeLo, 0.97, 1.0 - abs(2.0 * m - 1.0));
	float maze2 = ss(uMazeLo + 0.04, 0.98, 1.0 - abs(2.0 * fbm(vec2(x * 5.0 - 3.0, y * 6.0 + t * 1.7)) - 1.0));
	vec2 cell = vec2(x * 6.0, y * 11.0 + t * 2.4);
	vec2 g = fract(cell) - 0.5;
	float dotOn = step(0.45, hash(floor(cell) + uSeed));
	float dots = dotOn * ss(0.22, 0.04, length(g)) * side * top;
	float wisp = fbm(vec2(x * 3.0 + (vnoise(vec2(y * 6.0, t * 0.4)) - 0.5) * 0.6, y * 2.2 - t * 3.2));
	float tongue = ss(0.5, 0.8, wisp) * ss(1.05, 0.5, abs(x)) * ss(0.1, 0.5, y) * (1.0 - y * 0.35);
	vec2 ep = vec2(x / 0.98, (y - 0.94) / 0.055);
	float er = length(ep);
	float ring = exp(-sq((er - 1.0) / 0.16)) * (0.7 + 0.5 * vnoise(vec2(atan(ep.y, ep.x) * 4.0 + t * 2.0, 3.0)));
	float baseFill = ss(1.0, 0.0, er) * 0.35;
	vec3 rgb = uEdge * (body * 0.35 * uLb + ring * 1.1 * uLr + tongue * 0.6 * uLt)
		+ uMid * (body * 0.5 * uLb + maze * side * top * 0.9 * uLm + maze2 * side * top * 0.5 * uLm + baseFill * uLr)
		+ uCore * (dots * 1.1 * uLd + ring * 0.3 * uLr);
	rgb *= uStrength;
	gl_FragColor = vec4(vec3(0.02, 0.025, 0.04) + rgb, 1.0);
}
`;

// ───────── 第 7 章：混合方式 ─────────
SH.blend = `
uniform float uBright; uniform float uLayers; uniform float uSpread; uniform float uAsp;
vec3 bgScene(vec2 lp) {
	vec3 c = mix(vec3(0.05, 0.07, 0.13), vec3(0.14, 0.11, 0.2), lp.y);
	c += 0.05 * mod(floor(lp.x * 8.0) + floor(lp.y * 8.0), 2.0);
	float blk = step(0.62, lp.x) * step(lp.x, 0.78) * step(0.18, lp.y) * step(lp.y, 0.82);
	return mix(c, vec3(0.62, 0.66, 0.72), blk);
}
void main() {
	vec2 uv = UV();
	float pn = floor(uv.x * 4.0);
	vec2 lp = vec2(fract(uv.x * 4.0), uv.y);
	vec3 dst = bgScene(lp);
	for (int i = 0; i < 6; i++) {
		if (float(i) >= uLayers) break;
		vec2 c = vec2(0.5) + vec2(sin(float(i) * 2.1), cos(float(i) * 1.7)) * uSpread * 0.1;
		vec2 d = (lp - c) * vec2(uAsp, 1.0);
		float r = length(d);
		float cov = clamp(exp(-sq(r * 3.4)) * uBright, 0.0, 1.0);
		vec3 col = mix(vec3(1.0, 0.25, 0.38), vec3(1.0, 0.93, 0.95), exp(-r * r * 40.0));
		vec3 rgb = col * cov;
		if (pn < 0.5) dst = dst + rgb;
		else if (pn < 1.5) dst = rgb + dst * (1.0 - cov);
		else if (pn < 2.5) dst = dst + rgb * cov;
		else dst = rgb;
	}
	vec2 e = vec2(fract(uv.x * 4.0)) * uRes.x / 4.0;
	if (min(e.x, uRes.x / 4.0 - e.x) < 1.5) dst = vec3(0.3, 0.1, 0.1);
	gl_FragColor = vec4(dst, 1.0);
}
`;

// ───────── 第 7 章：MagicPixel 不是 1×1 ─────────
SH.magic = `
uniform float uN;
vec3 pattern(vec2 u) {
	vec2 p = (u - 0.5) * 2.0;
	float r = length(p);
	float ring = exp(-sq((r - 0.7) / 0.06));
	float crs = exp(-sq(p.x / 0.04)) + exp(-sq(p.y / 0.04));
	vec3 c = vec3(0.9, 0.2, 0.3) * ring + vec3(0.3, 0.8, 1.0) * crs * step(r, 1.0) + vec3(1.0, 0.8, 0.4) * exp(-r * r * 3.0) * 0.4;
	if (max(abs(p.x), abs(p.y)) > 0.97) c = vec3(0.2, 0.5, 0.25);
	return c;
}
void main() {
	vec2 uv = UV();
	float pn = floor(uv.x * 2.0);
	vec2 lp = vec2(fract(uv.x * 2.0), uv.y);
	vec3 c = pattern(pn < 0.5 ? lp : lp / uN);
	vec2 e = vec2(fract(uv.x * 2.0)) * uRes.x / 2.0;
	if (min(e.x, uRes.x / 2.0 - e.x) < 1.5) c = vec3(0.3, 0.1, 0.1);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 8 章：位移控制图（R = 方向角，G = 幅度；KScreen0 的编码） ─────────
SH.distort = `
uniform float uStrength; uniform float uR0; uniform float uW; uniform float uWrong;
vec3 scene(vec2 q) {
	vec2 f = abs(fract(q * 10.0) - 0.5);
	float l = ss(0.44, 0.5, max(f.x, f.y));
	vec3 base = mix(vec3(0.1, 0.12, 0.25), vec3(0.35, 0.15, 0.2), q.x * 0.6 + q.y * 0.4);
	return mix(base, vec3(0.9), l * 0.8);
}
void main() {
	vec2 uv = UV();
	float pn = floor(uv.x * 3.0);
	vec2 lp = vec2(fract(uv.x * 3.0), uv.y);
	vec2 d = lp - 0.5;
	float r = length(d) * 2.0;
	float G = exp(-sq((r - uR0) / uW));
	float R = fract(atan(d.y, d.x) / 6.2832);
	vec3 c;
	if (pn < 0.5) {
		c = vec3(R, G, 0.5) * step(r, 1.4);
	} else if (pn < 1.5) {
		c = scene(lp);
	} else {
		vec2 off = vec2(cos(R * 6.2832), sin(R * 6.2832)) * G * uStrength;
		if (uWrong > 0.5) off = vec2(G, G) * uStrength;
		c = scene(lp + off);
	}
	vec2 e = vec2(fract(uv.x * 3.0)) * uRes.x / 3.0;
	if (min(e.x, uRes.x / 3.0 - e.x) < 1.5) c = vec3(0.04, 0.05, 0.08);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 9 章：其它模组 · 灵灾 Dissolve.fx（噪声图在 s1，阈值 + 过渡色） ─────────
SH.calDissolve = `
uniform sampler2D uImage0; uniform sampler2D uNoise;
uniform float uNoiseScale; uniform float uIntensity; uniform float uTransOffset; uniform vec2 uSampleOffset; uniform vec3 uTransColor; uniform float uView;
void main() {
	vec2 uv = UV();
	vec4 color = texture2D(uImage0, uv);
	float noise = texture2D(uNoise, uv * uNoiseScale + uSampleOffset).r;
	vec3 bg = vec3(0.03, 0.035, 0.06) + 0.025 * step(0.5, fract(uv.x * 6.0)) * step(0.5, fract(uv.y * 7.0));
	if (uView > 0.5) { gl_FragColor = vec4(vec3(noise), 1.0); return; }
	if (uIntensity > noise) {
		if (uIntensity - uTransOffset < noise) color.rgb = uTransColor;
		else color.a = 0.0;
	}
	gl_FragColor = vec4(mix(bg, color.rgb, color.a), 1.0);
}
`;

// ───────── 第 9 章：其它模组 · 星河 MagmaCracks.fx（进度图当「到达时间」） ─────────
SH.slCracks = `
uniform sampler2D uImage0; uniform sampler2D uCrack; uniform sampler2D uProg;
uniform float uProgress; uniform float uView;
void main() {
	vec2 uv = UV();
	vec4 color = texture2D(uImage0, uv);
	float dist = texture2D(uProg, uv).x;
	float factor = min(1.0, (uProgress - dist) * 4.0);
	vec3 bg = vec3(0.03, 0.035, 0.06) + 0.025 * step(0.5, fract(uv.x * 6.0)) * step(0.5, fract(uv.y * 7.0));
	if (uProgress > dist) {
		float cr = texture2D(uCrack, uv).x;
		color.r += pow(cr * 1.4, 2.0) * factor;
		color.g += pow(cr * 1.4, 5.0) * 0.5 * factor;
	}
	vec3 c = mix(bg, color.rgb, color.a);
	if (uView > 0.5 && uView < 1.5) c = vec3(dist);
	if (uView > 1.5) c = vec3(texture2D(uCrack, uv).x);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 第 9 章：其它模组 · 灵灾 ArtemisLaserShader.fx（frac 滚动的流纹图 + 电弧图） ─────────
SH.calTrail = `
uniform sampler2D uFade; uniform sampler2D uElec;
uniform float uFadeTile; uniform float uFadeSpeed; uniform float uElecTile; uniform float uElecSpeed; uniform float uLo; uniform float uHi; uniform vec3 uColor; uniform float uView;
void main() {
	vec2 uv = UV();
	vec2 coords = uv;
	float bloomFadeout = pow(sin(coords.y * 3.141), 4.0);
	vec4 fadeMapColor = texture2D(uFade, vec2(fract(coords.x * uFadeTile - uTime * uFadeSpeed), coords.y));
	float opacity = (0.5 + fadeMapColor.g) * bloomFadeout;
	float electricityFade = texture2D(uElec, vec2(fract(coords.x * uElecTile - uTime * uElecSpeed), coords.y)).r;
	float e = clamp((electricityFade * bloomFadeout - uLo) / (uHi - uLo), 0.0, 1.0);
	vec3 electricityColor = e * uColor;
	if (coords.x < 0.018) opacity *= pow(coords.x / 0.018, 6.0);
	if (coords.x > 0.95) opacity *= pow(1.0 - (coords.x - 0.95) / 0.05, 6.0);
	vec3 rgb = uColor * opacity * 2.0 + electricityColor * opacity;
	vec3 c = vec3(0.02, 0.025, 0.04) + rgb;
	if (uView > 0.5 && uView < 1.5) c = vec3(fadeMapColor.g * bloomFadeout);
	if (uView > 1.5) c = vec3(electricityFade);
	gl_FragColor = vec4(c, 1.0);
}
`;
