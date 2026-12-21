import { TOP, BOTTOM, SCENES, paintLandscape } from "./landscape.js";
import { RAD } from "./astro.js";

const VERSION = "#version 300 es\nprecision highp float;\nprecision highp int;\n";

// Shared by every pass: a stereographic camera, which keeps constellations and trees in
// shape even at very wide angles, and the way still water returns the sky.
const COMMON = `
uniform mat3 uView;      // horizon frame -> camera (right, up, forward)
uniform vec2 uScale;     // ndc per unit of stereographic plane
uniform vec2 uSize;      // target size in pixels
uniform float uTime;
uniform float uWater;
const float PI = 3.14159265;

vec4 project(vec3 dir) {
  vec3 c = uView * dir;
  float w = 1.0 + c.z;
  if (w < 0.12) return vec4(2.0, 2.0, 2.0, 1.0);
  return vec4(c.xy / w * uScale, 0.0, 1.0);
}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float reflectance(float down) { return mix(0.74, 0.2, smoothstep(0.0, 0.55, down)); }
`;

const QUAD = `
out vec2 vNdc;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vNdc = p * 2.0 - 1.0;
  gl_Position = vec4(vNdc, 0.0, 1.0);
}`;

const UNPROJECT = `
in vec2 vNdc;
out vec4 outColor;
vec3 rayDir() {
  vec2 q = vNdc / uScale;
  float r2 = dot(q, q);
  return transpose(uView) * (vec3(2.0 * q, 1.0 - r2) / (1.0 + r2));
}
// Tilt of the water where this ray meets it. Calm: a slow swell under a fine ripple.
vec2 ripple(vec3 dir) {
  vec2 p = dir.xz / max(0.012, -dir.y);
  float fade = smoothstep(0.0, 0.10, -dir.y);
  vec2 a = p * 2.3 + vec2(uTime * 0.11, uTime * 0.07);
  vec2 b = p * vec2(7.0, 8.0) - vec2(uTime * 0.21, -uTime * 0.13);
  return (vec2(noise(a), noise(a + 19.7)) - 0.5) * 0.022 * fade + (vec2(noise(b), noise(b + 7.1)) - 0.5) * 0.009 * fade;
}`;

const SKY = `
uniform sampler2D uMilkyWay;
uniform mat3 uToEquatorial;
uniform vec3 uSun, uMoon;
uniform float uMoonlight, uAdapt, uGalaxy, uFlash;
uniform vec3 uFlashDir;

vec3 skyColor(vec3 d) {
  float up = max(d.y, 0.0);
  float airmass = 1.0 / (up + 0.06);
  vec3 extinction = exp(-vec3(0.045, 0.075, 0.125) * airmass);

  vec3 e = uToEquatorial * d;
  vec2 uv = vec2(0.5 - atan(e.y, e.x) / (2.0 * PI), 0.5 - asin(clamp(e.z, -1.0, 1.0)) / PI);
  vec3 mw = pow(textureLod(uMilkyWay, uv, 0.0).rgb, vec3(2.2));
  mw = max(mw - vec3(0.017, 0.017, 0.018), 0.0);
  float l = dot(mw, vec3(0.333));
  mw = mix(vec3(l), mw, 1.18) * (0.8 + 0.6 * smoothstep(0.0, 0.25, l)) / (1.0 + 1.5 * l) * mix(vec3(1.0), vec3(1.08, 1.0, 0.86), smoothstep(0.1, 0.6, l));
  vec3 color = mw * vec3(0.96, 0.98, 1.1) * 0.50 * extinction * uGalaxy;

  // Airglow: the upper atmosphere is never perfectly black, and is brightest low down.
  float band = exp(-up * 5.5);
  color += mix(vec3(0.0022, 0.0036, 0.0075), vec3(0.0095, 0.0150, 0.0175), band) * mix(0.35, 1.0, uAdapt);
  color += vec3(0.013, 0.010, 0.0065) * exp(-up * 17.0) * uAdapt;

  // Twilight, thickest towards the sun.
  float s = asin(clamp(uSun.y, -1.0, 1.0)) / PI * 180.0;
  if (s > -18.0) {
    float k = pow(clamp((s + 18.0) / 17.0, 0.0, 1.0), 2.6);
    float toward = 0.5 + 0.5 * dot(normalize(vec3(d.x, 0.001, d.z)), normalize(vec3(uSun.x, 0.0, uSun.z)));
    color += k * (vec3(0.10, 0.19, 0.42) * (0.45 + 0.55 * band)
      + vec3(1.05, 0.42, 0.13) * exp(-up * 9.0) * pow(toward, 4.0)
      + vec3(0.42, 0.20, 0.22) * exp(-up * 3.6) * pow(toward, 2.0) * 0.6);
  }

  // Moonlight scatters blue across the sky and gathers around the disc.
  float cm = dot(d, uMoon);
  color += uMoonlight * (vec3(0.0036, 0.0064, 0.0135) * (1.0 + 0.9 * band)
    + vec3(0.050, 0.055, 0.062) * exp((cm - 1.0) * 34.0) + vec3(0.16, 0.155, 0.14) * exp((cm - 1.0) * 900.0));
  float radius = 0.0098;
  if (uMoonlight > 0.0 && cm > 0.9997) {
    vec3 off = (d - uMoon * cm) / radius;
    float r2 = dot(off, off);
    if (r2 < 1.0) {
      vec3 n = off - uMoon * sqrt(1.0 - r2);
      float lit = smoothstep(-0.03, 0.22, dot(n, uSun));
      vec2 m = vec2(dot(n, normalize(cross(uMoon, vec3(0, 1, 0)))), n.y);
      float maria = smoothstep(0.42, 0.68, noise(m * 2.1 + 4.3) * 0.65 + noise(m * 5.0 + 1.7) * 0.35);
      float edge = smoothstep(1.0, 0.9, r2);
      color = mix(color, vec3(1.45, 1.36, 1.2) * (1.0 - 0.52 * maria) * lit * extinction + vec3(0.012, 0.015, 0.02), edge);
    }
  }
  color += uFlash * vec3(0.10, 0.16, 0.17) * (0.25 + exp((dot(d, uFlashDir) - 1.0) * 14.0));
  return color;
}

void main() {
  vec3 d = rayDir();
  float dim = 1.0;
  if (d.y < 0.0) {
    if (uWater < 0.5) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    dim = reflectance(-d.y);
    vec2 tilt = ripple(d);
    d = normalize(vec3(d.x + tilt.x * 0.5, -d.y + tilt.y * 2.0, d.z + tilt.x * 0.5));
    d.y = abs(d.y);
  }
  outColor = vec4(skyColor(d) * dim, 1.0);
}`;

const STAR_VS = `
layout(location = 0) in vec3 aEq;
layout(location = 1) in vec2 aMagBv;
uniform mat3 uToHorizon;
uniform float uLimit, uDpr, uMirror, uZoom, uTwinkle;
out vec3 vColor;
out float vRadius, vGlow, vSize;

vec3 tint(float bv) {
  vec3 blue = vec3(0.62, 0.76, 1.0), white = vec3(1.0, 0.98, 0.95), amber = vec3(1.0, 0.77, 0.50), red = vec3(1.0, 0.58, 0.32);
  if (bv < 0.4) return mix(blue, white, smoothstep(-0.25, 0.4, bv));
  return mix(mix(white, amber, smoothstep(0.4, 1.25, bv)), red, smoothstep(1.25, 1.9, bv));
}

void main() {
  vec3 d = uToHorizon * aEq;
  float mag = aMagBv.x;
  float alt = d.y;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = 1.0;
  vColor = vec3(0.0); vRadius = 1.0; vGlow = 0.0; vSize = 1.0;
  if (alt < 0.0 || mag > uLimit + 0.5) return;

  float airmass = 1.0 / (alt + 0.05);
  vec3 extinction = exp(-vec3(0.05, 0.085, 0.14) * airmass);
  // The human eye gets nowhere near this range, so compress it a little.
  float flux = pow(10.0, -0.4 * 0.95 * (mag - 3.0)) * uZoom;
  flux *= smoothstep(uLimit + 0.5, uLimit - 1.0, mag);

  float id = float(gl_VertexID);
  float wobble = uTwinkle * (0.07 + 0.42 * exp(-alt * 3.6));
  float a = uTime * (3.1 + fract(id * 0.137) * 4.0) + id;
  vec3 shimmer = vec3(sin(a) + sin(a * 1.71 + 1.3), sin(a + 0.5) + sin(a * 1.71 + 1.7), sin(a + 1.0) + sin(a * 1.71 + 2.2)) * 0.5;
  vec3 color = tint(aMagBv.y) * extinction * max(vec3(0.1), 1.0 + wobble * shimmer);

  if (uMirror > 0.5) {
    d.y = -d.y;
    float sway = exp(-alt * 2.0);
    d.x += sin(uTime * 0.8 + id * 1.7) * 0.0011 * sway;
    d.y += sin(uTime * 1.1 + id * 2.3) * 0.0020 * sway;
    d = normalize(d);
    flux *= reflectance(alt) * 0.78;
  }
  // Below saturation a star only gets brighter; above it, it grows.
  float peak = min(flux, 1.5);
  float grow = pow(max(flux / 1.5, 1.0), 0.30);
  vRadius = 0.82 * uDpr * grow;
  vGlow = clamp((flux - 2.0) * 0.012, 0.0, 0.26);
  vSize = ceil(vRadius * (vGlow > 0.0 ? 15.0 : 5.6)) + 2.0;
  vColor = color * peak;
  gl_Position = project(d);
  gl_PointSize = vSize;
}`;

const STAR_FS = `
in vec3 vColor;
in float vRadius, vGlow, vSize;
out vec4 outColor;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * vSize;
  float r2 = dot(p, p) / (vRadius * vRadius);
  float edge = smoothstep(vSize * 0.5, vSize * 0.30, length(p));
  float core = exp(-r2 * 0.62);
  float glow = vGlow * (exp(-sqrt(r2) * 0.62) + 0.45 / (1.0 + r2 * 0.55));
  outColor = vec4((mix(vColor, vec3(dot(vColor, vec3(0.333))), core * 0.35) * core + vColor * glow) * edge, 0.0);
}`;

const METEOR_VS = `
uniform vec3 uFrom, uAcross;   // radiant, and the direction of travel away from it
uniform vec2 uArc;             // start and end angle from the radiant
uniform float uHalfWidth, uMirror, uLengthPx;
out float vS, vAcross;
const float N = 40.0;
vec3 at(float s) {
  float a = mix(uArc.x, uArc.y, s);
  vec3 d = cos(a) * uFrom + sin(a) * uAcross;
  if (uMirror > 0.5) d.y = -d.y;
  return d;
}
void main() {
  float pad = uHalfWidth / max(uLengthPx, 1.0);
  float s = mix(-pad, 1.0 + pad, float(gl_VertexID / 2) / N);
  float side = float(gl_VertexID % 2) * 2.0 - 1.0;
  vec4 p = project(at(s));
  vec4 q = project(at(s + 0.01));
  vec2 t = normalize((q.xy - p.xy) * uSize + 1e-5);
  vS = s;
  vAcross = side * uHalfWidth;
  gl_Position = p + vec4(vec2(-t.y, t.x) * vAcross * 2.0 / uSize, 0.0, 0.0);
}`;

const METEOR_FS = `
in float vS, vAcross;
uniform float uFilm, uAge, uDuration, uBright, uTrain, uFireball, uLengthPx, uDpr, uMirror, uHalfWidth;
uniform vec3 uTint;
out vec4 outColor;

float curve(float s) {
  float c = smoothstep(0.0, 0.42, s) * smoothstep(1.0, 0.86, s);
  c += uFireball * 1.6 * exp(-pow((s - 0.81) / 0.035, 2.0)) + uFireball * 0.7 * exp(-pow((s - 0.60) / 0.03, 2.0));
  return c * step(0.0, s) * step(s, 1.0);
}

void main() {
  // Each point of the path lights up as the meteoroid passes, then cools. A long exposure
  // of this is a full streak; a live view is a bright point with a short wake.
  float since = uAge - vS * uDuration;
  float light = curve(vS);
  float hot = since > 0.0 ? exp(-since / (0.085 + 0.06 * uBright)) : 0.0;
  // Film never forgets, and frames are too far apart to sample the wake.
  if (uFilm > 0.5) hot = step(0.0, since) * 0.8;
  float lingering = since > 0.0 ? uTrain * exp(-since / (0.5 + 2.6 * uTrain)) * smoothstep(0.25, 0.6, vS) : 0.0;

  // High winds pull a lingering train out of line.
  float drift = (sin(vS * 11.0 + 1.0) + 0.6 * sin(vS * 23.0)) * since * 0.7 * uDpr;
  float d = vAcross - (since > 0.0 ? drift * step(0.3, since) * smoothstep(0.3, 2.0, since) : 0.0);
  float w = uDpr * (0.52 + 0.17 * uBright);
  // The wake narrows to nothing behind the head.
  float taper = uFilm > 0.5 ? 0.9 : max(0.45, 1.0 - max(since, 0.0) * 2.2);
  float streak = exp(-vAcross * vAcross / (2.0 * w * w * taper * taper));
  float tw = w * (0.8 + max(since, 0.0) * 0.28);
  float train = exp(-d * d / (2.0 * tw * tw)) * w / tw * (0.65 + 0.35 * sin(vS * 31.0 + sin(vS * 17.0) * 2.0));

  float head = uAge / uDuration;
  float dx = (vS - head) * uLengthPx;
  float r = length(vec2(dx, vAcross)) / w;
  float alive = head < 1.0 && uFilm < 0.5 ? curve(head) : 0.0;
  float glow = alive * (1.3 * exp(-r * r * 0.35) + 0.030 * uBright * exp(-r * 0.30));

  vec3 white = vec3(1.0, 0.97, 0.92);
  vec3 hue = mix(mix(uTint, white, 0.35), white, smoothstep(0.25, 0.75, vS));
  vec3 color = hue * light * hot * streak * 1.5 + mix(uTint, vec3(0.6, 0.85, 0.8), 0.5) * light * lingering * train * 0.24 + mix(hue, white, 0.6) * glow;
  float edge = smoothstep(uHalfWidth, uHalfWidth * 0.6, abs(vAcross));
  outColor = vec4(color * uBright * edge * (uMirror > 0.5 ? 0.42 : 1.0), 0.0);
}`;

const LAND = `
uniform sampler2D uLand;
uniform float uMoonlight, uFlash, uTwilight, uCabin, uAdapt;
vec2 landAt(vec3 d, float blur) {
  float az = atan(d.x, -d.z) / (2.0 * PI);
  float alt = asin(clamp(d.y, -1.0, 1.0)) / PI * 180.0;
  float v = (${TOP.toFixed(1)} - alt) / ${(TOP - BOTTOM).toFixed(1)};
  // Take whichever derivative does not cross the seam at due south.
  vec2 a = vec2(fract(az), v), b = vec2(fract(az + 0.5) - 0.5, v);
  vec2 dx = abs(dFdx(a.x)) < abs(dFdx(b.x)) ? dFdx(a) : dFdx(b);
  vec2 dy = abs(dFdy(a.x)) < abs(dFdy(b.x)) ? dFdy(a) : dFdy(b);
  return textureGrad(uLand, a, dx * blur, dy * blur).rg * step(0.0, v);
}
void main() {
  vec3 d = rayDir();
  vec2 land = landAt(d, 1.0);
  vec3 haze = vec3(0.0085, 0.0125, 0.0175) * mix(0.5, 1.0, uAdapt) + uMoonlight * vec3(0.009, 0.0125, 0.019) + uTwilight * vec3(0.05, 0.065, 0.12);
  vec3 near = vec3(0.0006, 0.0008, 0.0011) + uMoonlight * vec3(0.0011, 0.0015, 0.0021) + uFlash * vec3(0.010, 0.016, 0.017);
  vec3 color = near * land.g + haze * land.r;
  float alpha = land.g;
  float solid = land.g * (1.0 - smoothstep(0.05, 0.12, land.r / max(land.g, 0.01)));

  if (d.y < 0.0) {
    vec2 ground = d.xz / max(0.02, -d.y);
    if (uWater > 0.5) {
      vec2 tilt = ripple(d);
      vec3 m = normalize(vec3(d.x + tilt.x * 0.5, abs(-d.y + tilt.y * 2.0), d.z + tilt.x * 0.5));
      vec2 mirrored = landAt(m, 1.6);
      float open = 1.0 - alpha;
      color += (near * mirrored.g + haze * mirrored.r * 0.62) * open;
      alpha += mirrored.g * open;
      // Mist lying on the far water.
      float mist = exp(-abs(d.y) * 46.0) * (0.45 + 0.55 * noise(vec2(atan(d.x, -d.z) * 9.0 + uTime * 0.015, d.y * 40.0)));
      color += haze * mist * 0.55 * (1.0 - solid);
      alpha = mix(alpha, 1.0, mist * 0.28 * (1.0 - solid));
    } else {
      float grain = noise(ground * 3.0) * 0.5 + noise(ground * 11.0) * 0.5;
      color += (near * 1.6 + haze * 0.10) * grain * smoothstep(0.0, 0.12, -d.y);
      alpha = 1.0;
    }
  } else {
    float mist = exp(-d.y * 46.0) * 0.55 * uWater * (land.g - solid);
    color += haze * mist;
  }

  // One lit window across the water.
  if (uCabin > 0.5) {
    vec3 window = normalize(vec3(-0.300, 0.0052, -0.954));
    vec3 c = vec3(1.0, 0.50, 0.17);
    vec2 o = vec2(dot(d, normalize(cross(window, vec3(0, 1, 0)))), d.y - window.y) * step(0.0, dot(d, window));
    float r = length(o);
    color += c * (0.62 * smoothstep(0.0017, 0.0009, max(abs(o.x), abs(o.y) * 0.8)) + 0.030 * exp(-r * 210.0)) * step(0.0, dot(d, window));
    if (d.y < 0.0 && dot(d, window) > 0.9) {
      float x = o.x + (noise(vec2(d.y * 900.0, uTime * 0.9)) - 0.5) * 0.004;
      color += c * 0.17 * exp(-abs(x) * 900.0) * exp(d.y * 34.0) * (0.35 + 0.65 * noise(vec2(d.y * 700.0 - uTime * 0.4, 3.0))) * (1.0 - land.g);
    }
  }
  outColor = vec4(color, alpha);
}`;

const COPY = `
in vec2 vNdc;
out vec4 outColor;
uniform sampler2D uImage;
void main() { outColor = texelFetch(uImage, ivec2(gl_FragCoord.xy), 0); }`;

const FINISH = `
in vec2 vNdc;
out vec4 outColor;
uniform sampler2D uImage;
uniform float uExposure, uFrame;
float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 c = texture(uImage, vNdc * 0.5 + 0.5).rgb * uExposure;
  c *= 1.0 - 0.20 * smoothstep(0.55, 1.6, length(vNdc));
  c = 1.0 - exp(-c * 1.55);
  c = pow(c, vec3(1.0 / 2.15));
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.28);
  // Noise under one 8-bit step hides banding in the darkest gradients.
  float n = hash1(gl_FragCoord.xy + fract(uFrame * 0.618) * 211.0) + hash1(gl_FragCoord.yx + 71.0) - 1.0;
  outColor = vec4(c + n * 1.4 / 255.0, 1.0);
}`;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL 2 is not available");
    this.gl = gl;
    this.float = Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    this.programs = {
      sky: this.program(COMMON + QUAD, COMMON + UNPROJECT + SKY),
      star: this.program(COMMON + STAR_VS, STAR_FS),
      meteor: this.program(COMMON + METEOR_VS, METEOR_FS),
      land: this.program(COMMON + QUAD, COMMON + UNPROJECT + LAND),
      copy: this.program(QUAD, COPY),
      finish: this.program(QUAD, FINISH),
    };
    this.empty = gl.createVertexArray();
    this.starCount = 0;
    this.stars = null;
    this.planets = this.points(new Float32Array(25), gl.DYNAMIC_DRAW);
    this.milkyWay = this.texture(new Uint8Array([0, 0, 0, 255]));
    this.land = this.texture(new Uint8Array([0, 0, 0, 255]));
    this.lands = {};
    this.targets = [];
    this.exposing = false;
    this.frame = 0;
  }

  program(vs, fs) {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, VERSION + source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
    const uniforms = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i += 1) {
      const { name, type } = gl.getActiveUniform(program, i);
      uniforms[name] = [gl.getUniformLocation(program, name), type];
    }
    return { program, uniforms };
  }

  use(name, ...sets) {
    const { gl } = this;
    const { program, uniforms } = this.programs[name];
    gl.useProgram(program);
    for (const values of sets) this.set(uniforms, values);
    return uniforms;
  }

  set(uniforms, values) {
    const { gl } = this;
    for (const key in values) {
      const u = uniforms[key];
      if (!u) continue;
      const v = values[key];
      if (u[1] === gl.FLOAT) gl.uniform1f(u[0], v);
      else if (u[1] === gl.FLOAT_VEC2) gl.uniform2fv(u[0], v);
      else if (u[1] === gl.FLOAT_VEC3) gl.uniform3fv(u[0], v);
      else if (u[1] === gl.FLOAT_MAT3) gl.uniformMatrix3fv(u[0], true, v.flat());
      else gl.uniform1i(u[0], v);
    }
  }

  texture(pixel) {
    const { gl } = this;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return t;
  }

  points(data, usage) {
    const { gl } = this;
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    gl.bindVertexArray(null);
    return { vao, buffer };
  }

  /** Six bytes a star: right ascension, declination, magnitude, colour. Brightest first. */
  setStars(buffer) {
    const view = new DataView(buffer);
    const n = Math.floor(buffer.byteLength / 6);
    const data = new Float32Array(n * 5);
    this.magnitudes = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const ra = (view.getUint16(i * 6, true) / 65536) * 2 * Math.PI;
      const dec = (view.getInt16(i * 6 + 2, true) / 32767) * 90 * RAD;
      const mag = view.getUint8(i * 6 + 4) / 25 - 2;
      data.set([Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec), mag, view.getInt8(i * 6 + 5) / 50], i * 5);
      this.magnitudes[i] = mag;
    }
    this.stars = this.points(data, this.gl.STATIC_DRAW);
    this.starCount = n;
  }

  setPlanets(list) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.planets.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(list.flatMap((p) => [...p.eq, p.mag, p.bv])));
  }

  setMilkyWay(image) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.milkyWay);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  setScene(scene) {
    const { gl } = this;
    this.scene = scene;
    if (!this.lands[scene]) {
      const small = Math.min(screen.width, screen.height) < 600;
      const width = Math.min(small ? 4096 : 8192, gl.getParameter(gl.MAX_TEXTURE_SIZE));
      // Keep one landscape in memory at a time.
      for (const key in this.lands) {
        gl.deleteTexture(this.lands[key]);
        delete this.lands[key];
      }
      const t = this.texture(new Uint8Array([0, 0, 0, 255]));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, paintLandscape(scene, width));
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.lands[scene] = t;
    }
    this.land = this.lands[scene];
  }

  resize(width, height) {
    const { gl, canvas } = this;
    canvas.width = width;
    canvas.height = height;
    for (const t of this.targets) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.framebuffer);
    }
    this.targets = [0, 1].map(() => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, this.float ? gl.RGBA16F : gl.RGBA8, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, framebuffer };
    });
  }

  beginExposure() {
    const { gl } = this;
    this.exposing = true;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[1].framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  bind(unit, texture) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
    return unit;
  }

  render(state, develop = true) {
    const { gl, canvas } = this;
    if (gl.isContextLost()) return;
    const water = SCENES[this.scene].water;
    const common = {
      uView: state.view, uScale: state.scale, uSize: [canvas.width, canvas.height], uTime: state.seconds,
      uWater: water ? 1 : 0, uDpr: state.dpr, uMoonlight: state.moonlight, uFlash: state.flash,
      uFlashDir: state.flashDir, uAdapt: state.adapt,
    };
    this.frame += 1;
    gl.viewport(0, 0, canvas.width, canvas.height);

    if (develop) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[0].framebuffer);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.empty);
      this.use("sky", common, {
        uMilkyWay: this.bind(0, this.milkyWay), uToEquatorial: state.toEquatorial, uSun: state.sun, uMoon: state.moon, uGalaxy: state.galaxy,
      });
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      const mirrors = water ? [0, 1] : [0];
      let visible = this.starCount;
      while (visible > 0 && this.magnitudes[visible - 1] > state.limit + 0.5) visible -= Math.min(visible, 256);
      const star = this.use("star", common, { uToHorizon: state.toHorizon, uLimit: state.limit, uZoom: state.zoom, uTwinkle: state.twinkle });
      for (const uMirror of mirrors) {
        this.set(star, { uMirror });
        if (this.stars) {
          gl.bindVertexArray(this.stars.vao);
          gl.drawArrays(gl.POINTS, 0, Math.min(this.starCount, visible + 256));
        }
        gl.bindVertexArray(this.planets.vao);
        gl.drawArrays(gl.POINTS, 0, 5);
      }

      gl.bindVertexArray(this.empty);
      const meteor = this.use("meteor", common, { uFilm: this.exposing ? 1 : 0 });
      for (const m of state.meteors) {
        this.set(meteor, m.uniforms);
        for (const uMirror of mirrors) {
          this.set(meteor, { uMirror });
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 82);
        }
      }

      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.use("land", common, { uLand: this.bind(0, this.land), uTwilight: state.twilight, uCabin: water ? 1 : 0 });
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (this.exposing) {
        // The film keeps the brightest light each point has ever received.
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[1].framebuffer);
        gl.blendEquation(gl.MAX);
        this.use("copy", { uImage: this.bind(0, this.targets[0].texture) });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.blendEquation(gl.FUNC_ADD);
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.empty);
    this.use("finish", {
      uImage: this.bind(0, this.targets[this.exposing ? 1 : 0].texture), uExposure: state.exposure, uFrame: state.still ? 0 : this.frame,
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
