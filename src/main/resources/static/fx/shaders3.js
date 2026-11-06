// 教程页 9.6~9.9 用的着色器（GLSL ES 1.0）：移植自 MEAC 模组的 Trail / KnifeLight / RainbowLaser / Fire / Vortex。
// 原作的形状图、颜色图（Color_Red 等 1D 色带）、噪声图在这里一律用程序生成的近似物代替，未与游戏逐像素比对（未实测）。

// ───────── 共用：程序化「形状图」（横截面亮、沿长度有拉伸的细丝）和「静态叠加图」 ─────────
SH.mCommon = `
float shapeTex(float x, float y) {
	float cross = pw(1.0 - abs(y - 0.5) * 2.0, 0.9);
	float streak = fbmN(vec2(x * 3.0, y * 7.0), 3.0) / 0.875;
	return clamp(cross * (0.25 + 1.0 * streak), 0.0, 1.0);
}
float staticTex(float x, float y) {
	float n = fbmN(vec2(x * 1.5 + 3.0, y * 5.0), 3.0) / 0.875;
	return pw(1.0 - abs(2.0 * n - 1.0), 3.0);
}
vec3 hsv(float h, float s, float v) {
	vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
	return v * mix(vec3(1.0), k, s);
}
`;

// ───────── Trail.fx / KnifeLight.fx：四种 Pass ─────────
SH.mTrail = SH.mCommon + `
uniform float uMode; uniform float uZ; uniform float uScroll; uniform float uFade; uniform float uStatic; uniform float uView;
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3;
vec3 ramp(float x) {
	x = clamp(x, 0.0, 1.0);
	if (x < 0.35) return mix(uC0, uC1, x / 0.35);
	if (x < 0.7) return mix(uC1, uC2, (x - 0.35) / 0.35);
	return mix(uC2, uC3, (x - 0.7) / 0.3);
}
void main() {
	vec2 uv = UV();
	float x = uv.x; float y = uv.y;
	float t = uTime * uScroll;
	float zz = uZ * pw(1.0 - x, uFade);
	float sh = shapeTex(x + t, y);
	float st = staticTex(1.0 - x * 5.0, y) * uStatic;
	vec3 c;
	if (uMode < 0.5) {
		float g = (sh + st) * zz;
		c = vec3(g) * ramp(g);
	} else if (uMode < 1.5) {
		c = ramp(sh * zz);
	} else if (uMode < 2.5) {
		vec3 rb = hsv(fract(x + t * 0.5), 0.75, 1.0);
		c = sh * rb + vec3(sh * 0.7);
		c *= zz;
		c += vec3(st * 0.4);
	} else {
		float s2 = shapeTex(x, y);
		c = vec3(s2) * ramp(s2 * zz);
		c *= zz;
	}
	vec3 bg = vec3(0.02, 0.025, 0.04);
	vec3 o = bg + c;
	if (uView > 0.5 && uView < 1.5) o = vec3(sh);
	if (uView > 1.5) o = vec3(staticTex(1.0 - x * 5.0, y));
	gl_FragColor = vec4(o, 1.0);
}
`;

// ───────── RainbowLaser.fx ─────────
SH.mLaser = SH.mCommon + `
uniform float uScroll; uniform float uTile; uniform float uAlphaMode; uniform float uRainbow; uniform float uMul; uniform float uAdd; uniform float uStretch;
uniform vec3 uColor;
void main() {
	vec2 uv = UV();
	float x = uv.x; float y = uv.y;
	float t = uTime * uScroll;
	float sh = shapeTex((x + t) * uStretch, y);
	vec3 colTex = uRainbow > 0.5 ? hsv(fract(x * uTile + t), 0.8, 1.0) : uColor;
	vec3 c = vec3(sh) * colTex * uMul + vec3(sh * uAdd);
	float a = x < 0.002 ? x * 475.0 : 0.95;
	float a2 = x < 0.02 ? x * 50.0 : 1.0;
	if (uAlphaMode > 0.5 && uAlphaMode < 1.5) c *= a2;
	else if (uAlphaMode > 1.5) c *= a;
	gl_FragColor = vec4(vec3(0.02, 0.025, 0.04) + c, 1.0);
}
`;

// ───────── Fire.fx：|sin(噪声 × 频率 + 时间)| 做等值线，沿高度衰减，再查色带 ─────────
SH.mFire = `
uniform float uTi; uniform float uT1; uniform float uT2; uniform float uH; uniform float uNx; uniform float uNy; uniform float uMask; uniform float uView;
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3;
vec3 ramp(float x) {
	x = clamp(x, 0.0, 1.0);
	if (x < 0.35) return mix(uC0, uC1, x / 0.35);
	if (x < 0.7) return mix(uC1, uC2, (x - 0.35) / 0.35);
	return mix(uC2, uC3, (x - 0.7) / 0.3);
}
void main() {
	vec2 uv = UV();
	float n = fbm(vec2(uv.x * uNx, uv.y * uNy + uTime * uT2)) / 0.9375;
	float a = abs(sin(n * uTi + uTime * uT1));
	a -= (1.0 - uv.y) * (1.0 - uH);
	if (uMask > 0.5) a *= ss(0.5, 0.18, abs(uv.x - 0.5)) * ss(0.0, 0.12, uv.y);
	a = clamp(a, 0.0, 1.0);
	vec3 c = ramp(a);
	if (uView > 0.5 && uView < 1.5) c = vec3(a);
	if (uView > 1.5) c = vec3(n);
	gl_FragColor = vec4(c, 1.0);
}
`;

// ───────── Vortex.fx：极坐标取样 + 旋转滞后 + 环形窗口 + colorize ─────────
SH.mVortex = `
uniform float uRot; uniform float uExp; uniform float uMulti; uniform float uWidth; uniform float uCenter; uniform float uSpeed; uniform float uUvx; uniform float uAngF; uniform float uSat;
uniform vec3 uTint;
vec3 colorize(vec3 base, vec3 col, float sat) {
	float lum = dot(base, vec3(0.3, 0.6, 0.1));
	vec3 midColor = mix(vec3(0.5), col, sat);
	return lum < 0.5 ? mix(vec3(0.0), midColor, lum * 2.0) : mix(midColor, vec3(1.0), (lum - 0.5) * 2.0);
}
void main() {
	vec2 coord = UV();
	vec2 uv1 = (coord - 0.5) * uUvx;
	vec2 uv2 = 1.5 * (coord - 0.5);
	vec2 puv;
	puv.x = atan(uv1.y, uv1.x) / 6.283;
	puv.y = length(uv1);
	puv.x += puv.y * uRot;
	float ang = puv.x * 6.2832;
	float n = fbm(vec2(cos(ang), sin(ang)) * uAngF + vec2(0.0, puv.y * 3.0 + uTime * uSpeed)) / 0.9375;
	float col0 = pow(n, uExp) * uMulti * ss(uWidth, 0.0, abs(length(uv2) - uCenter) * 5.0);
	vec3 col = colorize(vec3(col0), uTint, uSat);
	float a = min(max(col.r, max(col.g, col.b)) * 3.0, 1.0);
	vec3 bg = vec3(0.02, 0.025, 0.04);
	gl_FragColor = vec4(bg * (1.0 - a) + col, 1.0);
}
`;
