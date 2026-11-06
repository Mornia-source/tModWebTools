// 教程页第 9 章用的着色器（GLSL ES 1.0）：刀光 / 纹理激光 / 机关符文 / Boss 护盾 / 森罗火焰。
// 与 shaders.js 一样由各参考实现的 HLSL 手工移植，未与游戏逐像素比对（未实测）。
// 原作里的采样贴图（形状图、热力图、噪声图、符文图）在这里一律用程序生成的近似物代替。

// ───────── 刀光（LogSpiralLibrary 的 ShaderSwooshEffectUL：形状图 × 噪声图 → 亮度 → 热力图色带） ─────────
SH.swoosh = `
uniform float uHead; uniform float uSpan; uniform float uFadePow; uniform float uNoiseX; uniform float uNoiseY; uniform float uScroll;
uniform float uLightShift; uniform float uAlphaFactor; uniform float uGather; uniform float uMode; uniform float uInner; uniform float uOuter; uniform float uShow; uniform float uView; uniform float uAsp;
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3; uniform vec3 uVColor;
vec3 heat(float x) {
	x = clamp(x, 0.005, 0.995);
	if (x < 0.4) return mix(uC0, uC1, x / 0.4);
	if (x < 0.75) return mix(uC1, uC2, (x - 0.4) / 0.35);
	return mix(uC2, uC3, (x - 0.75) / 0.25);
}
vec3 lightInterp(vec3 c, float l) {
	if (l >= 0.5) return mix(c, vec3(1.0), 2.0 * l - 1.0);
	return mix(vec3(0.0), c, 2.0 * l);
}
void main() {
	vec2 uv = UV();
	vec2 p = vec2((uv.x - 0.5) * 2.0 * uAsp, (uv.y - 0.62) * 2.0);
	float r = length(p);
	float ang = atan(p.y, p.x);
	float d = mod(uHead - ang, 6.28318);
	float x = d / uSpan;
	float y = (r - uInner) / (uOuter - uInner);
	vec3 bg = vec3(0.03, 0.035, 0.06) + 0.02 * step(0.5, fract(uv.x * 10.0)) * step(0.5, fract(uv.y * 8.0));
	vec3 c = bg;
	float inTrail = step(x, 1.0) * step(0.0, y) * step(y, 1.0);
	if (inTrail > 0.5) {
		float y2 = y;
		if (uGather > 0.5) y2 = (y - x) / max(1.0 - x, 0.001);
		if (y2 > 0.005 && y2 < 0.995) {
			float shape = pw(1.0 - x, uFadePow) * ss(0.0, 0.55, y2) * (1.0 - ss(0.9, 1.0, y2));
			float nz = clamp((fbm(vec2(x * uNoiseX + uTime * uScroll, y2 * uNoiseY)) - 0.2) / 0.6, 0.0, 1.0);
			float light = clamp(shape * (0.25 + 0.95 * nz) + uLightShift, 0.0, 1.0);
			vec3 col;
			if (uMode < 0.5) col = heat(light);
			else if (uMode < 1.5) col = lightInterp(uVColor, light);
			else col = heat(x);
			float a = clamp(light * uAlphaFactor, 0.0, 1.0);
			c = mix(bg, col, a);
			if (uView > 0.5) {
				if (uView < 1.5) c = vec3(shape);
				else if (uView < 2.5) c = vec3(nz);
				else c = vec3(light);
			}
		}
	}
	if (uShow > 0.5) {
		vec2 dir = vec2(cos(uHead), sin(uHead));
		float t = clamp(dot(p, dir), 0.0, uOuter + 0.1);
		float dl = length(p - dir * t);
		c = mix(c, vec3(0.85, 0.9, 1.0), ss(0.012, 0.004, dl) * step(0.0, dot(p, dir)) * step(r, uOuter + 0.1));
	}
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 纹理激光（星河 BreachLaser：噪声把横截面亮线挤向中线） ─────────
SH.breach = `
uniform float uStretch; uniform float uDilation; uniform float uFalloff; uniform float uSpeed; uniform float uView;
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2;
vec3 beamRamp(float x) {
	x = clamp(x, 0.0, 1.0);
	if (x < 0.5) return mix(uC0, uC1, x / 0.5);
	return mix(uC1, uC2, (x - 0.5) / 0.5);
}
float nz(vec2 p) { return fbm(p * vec2(1.0, 4.0)) / 0.9375; }
void main() {
	vec2 uv = UV();
	float time = uTime * uSpeed;
	vec2 st = vec2(uv.x * uStretch, uv.y);
	float offset = nz(vec2(st.x, time * 0.4 + uv.y));
	float ny = mix(uv.y, 0.5 + sign(uv.y - 0.5) * 0.25, pw(offset / 2.0, uDilation));
	float prof = 1.0 - abs(uv.y - 0.5) * 2.0;
	vec3 color1 = beamRamp(pw(prof, 1.6)) * ss(0.0, 0.5, prof);
	float v = nz(vec2(time - abs(uv.y - 0.5), ny));
	vec3 color2 = beamRamp(v) * pw(sin(uv.y * 3.14159), uFalloff);
	vec3 total = color1 + color2;
	vec3 bg = vec3(0.02, 0.025, 0.04);
	vec3 c = mix(bg, total, clamp(total.x, 0.0, 1.0));
	if (uView > 0.5 && uView < 1.5) c = vec3(offset);
	if (uView > 1.5) c = color2;
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── Boss 护盾（星河 BrainShield：像素化 + 三通道噪声 + 条纹 + 色阶分层） ─────────
SH.brain = `
uniform float uPixel; uniform float uOpacity; uniform float uPost; uniform float uSpeed; uniform float uSize;
uniform vec3 uColor;
void main() {
	vec2 st = UV();
	st = st - mod(st, uPixel / uSize);
	float time = uTime * uSpeed;
	vec2 middif = st - vec2(0.5);
	float dist = length(middif);
	float mx = abs(middif.x) < 0.0001 ? 0.0001 : middif.x;
	float rot = atan(middif.y / mx);
	rot = st.x > 0.5 ? -rot : rot;
	st -= (-0.05 + sin(rot * 8.0 + time * 10.0) * 0.08) * middif * max(0.0, dist - 0.1) * sin(st.y * 3.14159);
	st -= (-0.05 + sin(rot * 12.0 + time * 8.0) * 0.04) * middif * max(0.0, dist - 0.1) * sin(st.y * 3.14159);
	vec2 oldst = st;
	float d2 = length(st - vec2(0.5));
	st += d2 * d2 * d2 * d2 * d2 * d2 * d2 * middif * 300.0;
	vec3 noise = vec3(0.0);
	noise.r = 0.5 * fbm((st + vec2(time * 0.1)) * 4.0);
	noise.g = 0.5 * fbm((st + 0.2 + vec2(0.0, time * -0.17)) * 4.0);
	noise.b = 0.5 * fbm((st + 0.4 + vec2(time * -0.13, 0.0)) * 4.0);
	noise += (noise.r + noise.g + noise.b) / 3.0 * 1.5;
	noise *= uColor;
	float rr = length(oldst - vec2(0.5));
	float map = ss(0.47, 0.42, rr);
	float outline = exp(-sq((rr - 0.45) / 0.012));
	float under = fbm(st * 4.0 + 3.0);
	float saved = under * 3.0 + sin(st.x * 3.14159);
	float shined = 0.5 + 0.5 * sin(st.y * 8.0 + saved - time * 3.0);
	shined += max(0.0, -20.0 + 20.8 * sin(st.y * 12.0 + saved - time * 9.0));
	float bloomEdge = ss(0.15, 0.45, rr) * 0.8;
	vec3 bloom = vec3(bloomEdge) * clamp(1.0 - shined, 0.0, 1.0) * 0.15;
	vec3 fin = (bloom * map * uOpacity) + noise * shined * map * uOpacity;
	float dd = length(st - vec2(0.5));
	fin *= 1.0 + max(0.0, (dd - 0.45) * 10.0);
	fin += outline * fin + outline * uColor * 0.5 * uOpacity;
	if (uPost > 0.001) fin = fin - mod(fin, uPost);
	gl_FragColor = vec4(fin, 1.0);
}
`;

// ───────── 机关符文（星河 MoonstoneRunes：噪声位移采样两次，两种颜色叠加） ─────────
SH.runes = `
uniform float uIntensity; uniform float uOpacity; uniform float uDrawOrig; uniform float uSize; uniform float uView;
uniform vec3 uColor1; uniform vec3 uColor2;
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
float glyph(vec2 uv) {
	vec2 p = uv - 0.5;
	float r = length(p);
	float a = ss(0.012, 0.004, abs(r - 0.38)) + ss(0.010, 0.003, abs(r - 0.27));
	for (int i = 0; i < 6; i++) {
		float an = float(i) * 1.0472;
		vec2 d = vec2(cos(an), sin(an));
		a += ss(0.010, 0.003, seg(p, d * 0.27, d * 0.38));
		vec2 d2 = vec2(cos(an + 2.0944), sin(an + 2.0944));
		a += ss(0.009, 0.003, seg(p, d * 0.27, d2 * 0.27)) * 0.8;
	}
	a += ss(0.05, 0.03, r);
	return clamp(a, 0.0, 1.0);
}
void main() {
	vec2 uv = UV();
	float n1 = fbm(uv * 3.0) / 0.9375;
	float n2 = fbm(uv * 3.0 + 9.0) / 0.9375;
	vec2 c1 = uv;
	c1.x += (uIntensity * (sin(n1 * 6.2832 + 4.0 + 0.1 * uTime) * n2)) / uSize;
	c1.y += (uIntensity * (cos(n2 * 6.2832 * 1.1 + 3.0 + 0.2 * uTime) * n1)) / uSize;
	vec2 c2 = uv;
	c2.x += (uIntensity * (sin(n2 * 6.2832 * 0.9 + 1.0 + 0.17 * uTime) * n1)) / uSize;
	c2.y += (uIntensity * (cos(n1 * 6.2832 * 1.05 + 2.0 + 0.12 * uTime) * n2)) / uSize;
	vec3 bg = vec3(0.02, 0.025, 0.04);
	float g0 = glyph(uv);
	vec3 c;
	if (g0 > 0.01 && uDrawOrig > 0.5) c = vec3(g0);
	else c = bg + (glyph(c1) * uColor1 + glyph(c2) * uColor2) * uOpacity;
	if (uView > 0.5) c = vec3(n1);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── 森罗万象的火焰（噪声湍流 + 流动扭曲采样火焰图），带「升级版」对比开关 ─────────
SH.flame = `
uniform float uM; uniform float uN; uniform float uSpeed; uniform float uGrad; uniform float uTurb; uniform float uGain; uniform float uUpgrade;
uniform vec3 uStart; uniform vec3 uEnd; uniform vec3 uGlow;
vec2 nrg(vec2 p) { return vec2(fbm(p), fbm(p + vec2(5.2, 1.3))) / 0.9375; }
float body(vec2 c) {
	vec2 d = (c - vec2(0.5, 0.62)) * vec2(1.0, 1.1);
	return clamp(1.0 - length(d) * 2.1, 0.0, 1.0);
}
void main() {
	vec2 coords = UV();
	float time = uTime * uSpeed;
	float fractal = 0.0;
	float amp = 1.0;
	fractal += (fbm(coords * 3.0 + time * 0.2) / 0.9375 - 0.5) * amp;
	amp *= uGain;
	fractal += (fbm(coords * 6.0 + time * 0.3) / 0.9375 - 0.5) * amp;
	fractal = clamp(fractal * 1.8, 0.0, 1.0);
	vec2 turb = (nrg(coords * 9.0 + time * 0.3) * 2.0 - 1.0) * uTurb * 0.1;
	coords += turb + fractal * 0.05;
	vec2 noise = (nrg(coords * 6.0 + time * 0.5) * 2.0 - 1.0) * 0.2;
	vec2 fc = coords + noise;
	float flameV = clamp(fbm(vec2(fc.x * 5.0, fc.y * 3.0 + time * 1.6)) / 0.9375 * (1.2 + fractal), 0.0, 1.0);
	flameV = clamp(flameV * 1.3, 0.0, 1.0);
	float gradient = clamp(coords.y * uGrad, 0.0, 1.0);
	vec3 flameColor = mix(uStart, uEnd, gradient);
	float baseV = body(coords);
	float edge = clamp((baseV - (uM - uN)) / (uN * 2.0), 0.0, 1.0);
	vec3 bg = vec3(0.03, 0.035, 0.06);
	vec3 col = flameV * flameColor;
	vec3 fin = mix(vec3(baseV), col, edge);
	fin += edge * edge * uGlow * 0.5;
	float a = edge;
	if (uUpgrade > 0.5) {
		vec3 c1 = vec3(0.45, 0.04, 0.04); vec3 c2 = uStart; vec3 c3 = uEnd; vec3 c4 = vec3(1.0, 0.95, 0.8);
		float v = clamp(flameV * 1.1, 0.0, 1.0);
		vec3 rc;
		if (v < 0.4) rc = mix(c1, c2, v / 0.4);
		else if (v < 0.75) rc = mix(c2, c3, (v - 0.4) / 0.35);
		else rc = mix(c3, c4, (v - 0.75) / 0.25);
		float rim = exp(-sq((edge - 0.55) / 0.2)) * (0.4 + 0.9 * flameV);
		fin = rc * (0.35 + 0.9 * edge) + c4 * rim * 0.55 + uGlow * edge * edge * 0.4;
	}
	gl_FragColor = vec4(mix(bg, fin, a), 1.0);
}
`;
