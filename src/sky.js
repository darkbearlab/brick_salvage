// ---------- 天空（2026-12-07）：每種地圖骨架一片天空 + 對應的光線、風沙 ----------
// 天空是一顆畫在最遠處的球（不跟鏡頭位置走、永遠在所有東西後面）：天頂 → 地平線的漸層，太陽的光暈，夜裡加星星，
//   haze：地平線往上那段的霧（沙塵、霧氣），地平線以下用 ground 色（看到地圖外面的空洞時不會是一片黑）
// 光線：半球光（天空色 / 地面色、強度）、太陽（顏色、強度）；地面風沙（haze.js）的顏色和濃度
// setSky(null) 還原成原本的（深色背景、預設燈光）：非市區 / 野外的地圖
import * as THREE from 'three';
import { HEADLESS, hemi, scene, sun } from './core.js';
import { setHaze } from './haze.js';
import { setGrade } from './grade.js';
import { FXC } from './fx.js';

// zen 天頂、hor 地平線、gnd 地平線以下、sun 太陽光暈的顏色（null = 看不到太陽）、az / el 太陽的方位 / 仰角（度，只是天空上的樣子）
// light：[半球光天空色, 地面色, 強度, 太陽顏色, 太陽強度]；dust：[風沙顏色, 濃度]；stars：星星
// grade：後製調色（grade.js：lift 暗部偏色、gamma 中間調、gain 亮部白平衡、sat 飽和度、vig 暗角），2026-12-07 畫面打磨
export const SKIES = {
  core: { name: '晴天午後', zen: 0x2f5f9e, hor: 0xbcd0e2, gnd: 0x6a727c, sun: 0xfff1d0, az: 210, el: 28, haze: 0.15, light: [0xc8daff, 0x3a3428, 1.35, 0xfff0dc, 2.4], dust: [0xb0aea6, 0.07], grade: { lift: [0.01, 0.01, 0.02], gain: [1.03, 1.0, 0.96], sat: 1.05 } },
  river: { name: '薄雲', zen: 0x4d6a88, hor: 0xc6cdd2, gnd: 0x5e666c, sun: 0xf4f0e6, az: 140, el: 22, haze: 0.35, light: [0xd0dae6, 0x343a36, 1.4, 0xf0ece4, 2.0], dust: [0xb4b8b8, 0.08], grade: { lift: [0.015, 0.018, 0.026], gain: [0.97, 1.0, 1.03], sat: 0.92 } },
  port: { name: '海邊', zen: 0x1f5c8c, hor: 0xa8d4e4, gnd: 0x2a4a5a, sun: 0xffffff, az: 90, el: 35, haze: 0.25, light: [0xc0e0ff, 0x2a3a40, 1.4, 0xfffaf0, 2.5], dust: [0xa8b8bc, 0.07], grade: { lift: [0, 0.014, 0.026], gain: [0.98, 1.01, 1.04], sat: 1.04 } },
  oldtown: { name: '黃昏', zen: 0x3a3a6e, hor: 0xf0a868, gnd: 0x5a4a44, sun: 0xffc080, az: 250, el: 8, haze: 0.3, light: [0xffd4b0, 0x3a2c28, 1.15, 0xffb070, 2.1], dust: [0xc8a080, 0.09], grade: { lift: [0.03, 0.01, 0.04], gamma: [1.02, 1, 0.98], gain: [1.08, 0.98, 0.88], sat: 1.08 } },
  grid: { name: '正午', zen: 0x2a66b4, hor: 0xc4dcf0, gnd: 0x707880, sun: 0xffffff, az: 180, el: 55, haze: 0.12, light: [0xd4e4ff, 0x404038, 1.4, 0xffffff, 2.6], dust: [0xb4b4ac, 0.06], grade: { gamma: [1.03, 1.03, 1.03], gain: [1.02, 1.02, 1.0], sat: 1.02 } },
  canyon: { name: '乾燥的藍天', zen: 0x1e4f96, hor: 0xe8b888, gnd: 0x7a4e36, sun: 0xfff0c8, az: 120, el: 32, haze: 0.22, light: [0xd8d0c0, 0x5a3a28, 1.3, 0xffe8c4, 2.7], dust: [0xc49a74, 0.1], grade: { lift: [0.02, 0.008, 0], gain: [1.06, 0.99, 0.9], sat: 1.1 } },
  outskirts: { name: '沙漠的霧霾', zen: 0x6a8aac, hor: 0xe8d8b0, gnd: 0x9a8460, sun: 0xfff4d8, az: 260, el: 20, haze: 0.45, light: [0xe8e0cc, 0x5a4a34, 1.35, 0xfff0d0, 2.4], dust: [0xd0b88c, 0.12], grade: { lift: [0.04, 0.035, 0.02], gain: [1.04, 1.0, 0.92], sat: 0.9 } },
  strip: { name: '入夜', zen: 0x0c0a24, hor: 0x8a3a7a, gnd: 0x241a2a, sun: 0xff7050, az: 280, el: -2, haze: 0.35, stars: true, light: [0x8a7ac8, 0x2a1c2a, 0.85, 0xffa080, 1.2], dust: [0x6a4a70, 0.07], grade: { lift: [0.02, 0, 0.05], gamma: [1.04, 1.0, 1.06], gain: [1.0, 0.93, 1.08], sat: 1.15, vig: 0.3 } },
  forest: { name: '晨霧', zen: 0x6a8aa4, hor: 0xd4dccc, gnd: 0x3a4a34, sun: 0xfff6dc, az: 70, el: 14, haze: 0.55, light: [0xd8e4d0, 0x2a3424, 1.3, 0xfff0d0, 1.9], dust: [0xb8c4ae, 0.12], grade: { lift: [0.02, 0.03, 0.02], gain: [0.97, 1.02, 0.98], sat: 0.95 } },

  grove: { name: '林間晨光', zen: 0x6a8aa4, hor: 0xd4dccc, gnd: 0x3a4a34, sun: 0xfff6dc, az: 70, el: 14, haze: 0.4, light: [0xd8e4d0, 0x2a3424, 1.3, 0xfff0d0, 1.9], dust: [0xb8c4ae, 0.12], grade: { lift: [0.02, 0.03, 0.02], gain: [0.97, 1.02, 0.98], sat: 0.95 } },
  buried: { name: '沙塵暴', zen: 0x9a7a54, hor: 0xd8b07a, gnd: 0x8a6a46, sun: 0xffe0a0, az: 200, el: 30, haze: 0.8, light: [0xe0c8a0, 0x5a4430, 1.25, 0xffd8a0, 1.6], dust: [0xc8a070, 0.2], grade: { lift: [0.05, 0.035, 0.01], gain: [1.05, 0.97, 0.84], sat: 0.8, vig: 0.3 } },
};
const DEF = { bg: 0x0b0d12, hemiSky: 0xc8d8ff, hemiGnd: 0x2a2018, sunCol: 0xfff2e0 };

const VS = `varying vec3 vDir;
void main() { vDir = normalize(position); vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`;
const FS = `uniform vec3 zen, hor, gnd, sunCol, sunDir; uniform float haze, sunOn, stars;
varying vec3 vDir;
float h3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 c = mix(hor, zen, pow(clamp(y, 0.0, 1.0), 0.55));
  c = mix(c, hor, haze * exp(-max(y, 0.0) * 9.0));
  if (y < 0.0) c = mix(hor, gnd, clamp(-y * 6.0, 0.0, 1.0));
  float s = max(dot(d, sunDir), 0.0);
  c += sunCol * sunOn * (pow(s, 900.0) * 1.2 + pow(s, 40.0) * 0.35 + pow(s, 6.0) * 0.12);
  if (stars > 0.5 && y > 0.05) { vec3 q = floor(d * 260.0); float st = step(0.9975, h3(q)); c += vec3(st) * smoothstep(0.05, 0.4, y) * 0.8; }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
let dome = null, mat = null, now = null;
function ensure() {
  if (dome || HEADLESS) return;
  mat = new THREE.ShaderMaterial({
    vertexShader: VS, fragmentShader: FS, depthWrite: false, depthTest: true, side: THREE.BackSide,
    uniforms: { zen: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, gnd: { value: new THREE.Color() }, sunCol: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, haze: { value: 0 }, sunOn: { value: 1 }, stars: { value: 0 } },
  });
  dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  dome.frustumCulled = false; dome.renderOrder = -1000;
}
export const skyNow = () => now;
export function setSky(key) {
  if (HEADLESS) return;
  const S = key && SKIES[key];
  now = S ? key : null;
  setGrade(S?.grade ?? null);
  if (!S) {
    if (dome?.parent) scene.remove(dome);
    scene.background?.setHex?.(DEF.bg);
    hemi.color.setHex(DEF.hemiSky); hemi.groundColor.setHex(DEF.hemiGnd); sun.color.setHex(DEF.sunCol);
    FXC.dust = 0x9a9284;
    return;
  }
  ensure();
  const U = mat.uniforms;
  U.zen.value.setHex(S.zen); U.hor.value.setHex(S.hor); U.gnd.value.setHex(S.gnd);
  U.sunCol.value.setHex(S.sun ?? 0); U.sunOn.value = S.sun != null && S.el > -4 ? 1 : 0; U.haze.value = S.haze; U.stars.value = S.stars ? 1 : 0;
  const az = THREE.MathUtils.degToRad(S.az), el = THREE.MathUtils.degToRad(S.el);
  U.sunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
  if (!dome.parent) scene.add(dome);
  scene.background?.setHex?.(S.gnd);
  const [hs, hg, hi, sc, si] = S.light;
  hemi.color.setHex(hs); hemi.groundColor.setHex(hg); hemi.intensity = hi;
  sun.color.setHex(sc); sun.intensity = si;
  setHaze(...S.dust);
  FXC.dust = new THREE.Color(S.dust[0]).multiplyScalar(0.85).getHex();   // 爆炸、腳步揚起的塵跟地圖的風沙同色（fx.js）
}
