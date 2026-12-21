import {
  RAD, HOUR, DAY, clamp, dot, normalize, mul, wrap180, wrap360, equatorial, horizonMatrix, altitude, azimuth, fromAltAz,
  sun, moon, moonIllumination, planets, nightAround, compass,
} from "./astro.js";
import { SHOWERS, SPORADIC, STORM, strongest, hourlyRate, nextPeak, bestMoment } from "./showers.js";
import { SCENES } from "./landscape.js";
import { Renderer } from "./renderer.js";
import { Soundscape } from "./sound.js";

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const capture = query.has("capture");
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const transpose = (m) => [0, 1, 2].map((i) => m.map((row) => row[i]));

let renderer;
try {
  renderer = new Renderer($("view"));
} catch (error) {
  console.error(error);
  $("sky").innerHTML = '<p class="fallback">This sky is drawn with WebGL 2, which this browser has turned off or does not support.</p>';
  throw error;
}

// ---------------------------------------------------------------- where and when

// A guess from the clock alone: longitude from the offset, latitude from the region.
// Nothing is requested or sent; the exact place is only used if the visitor offers it.
function guessPlace() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  const year = new Date().getFullYear();
  const offset = Math.max(new Date(year, 0, 1).getTimezoneOffset(), new Date(year, 6, 1).getTimezoneOffset());
  const table = [
    [/Sao_Paulo|Argentina|Buenos|Santiago|Montevideo|Asuncion/, -30], [/Lima|Bogota|Caracas|Guayaquil|La_Paz/, -5],
    [/Mexico|Havana|Puerto_Rico|Panama|Costa_Rica|Guatemala/, 19], [/Anchorage/, 61], [/^America/, 38],
    [/Johannesburg|Harare|Maputo/, -28], [/Cairo|Casablanca|Algiers|Tunis/, 31], [/^Africa/, 2],
    [/Kolkata|Calcutta|Dhaka|Karachi|Colombo/, 21], [/Singapore|Jakarta|Kuala|Manila|Bangkok|Ho_Chi|Saigon/, 7], [/^Asia/, 35],
    [/Perth|Sydney|Melbourne|Adelaide|Hobart|Auckland/, -35], [/^Australia/, -26], [/Honolulu/, 21], [/^Pacific/, -15],
    [/Madrid|Rome|Athens|Lisbon|Istanbul/, 40], [/^Europe/, 50],
  ];
  const lat = table.find(([pattern]) => pattern.test(zone))?.[1] ?? 38;
  return { lat, lon: clamp(-offset / 4, -179, 179), exact: false };
}

const place = guessPlace();
if (query.has("lat")) place.lat = clamp(Number(query.get("lat")) || 0, -89, 89);
if (query.has("lon")) place.lon = clamp(Number(query.get("lon")) || 0, -180, 180);

const OLD_SCENES = { "open-sky": "lake", "distant-butte": "desert", "desert-tree": "desert" };
let scene = OLD_SCENES[query.get("scene")] || query.get("scene");
if (!Object.keys(SCENES).includes(scene)) scene = "lake";

const PACES = {
  real: { name: "true rate", note: "The true rate. Bring a blanket; most of a meteor shower is waiting." },
  kind: { name: "frequent", gap: 7, note: "One every few seconds, wherever you happen to be looking." },
  storm: { name: "storm", gap: 0.16, note: "Thousands an hour, as on a handful of nights in recorded history." },
};

let tonight = true;
let shower = SPORADIC;
let pace = "kind";
let night;
let time = Date.now(); // simulated moment
let timeTarget = null; // where the dial is easing to
let live = false;
let showMoon = true;

const real = Date.now();
const longDate = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const inHorizon = (eq, t = time) => mul(horizonMatrix(t, place.lat, place.lon), eq);
const sunAltitude = (t) => altitude(inHorizon(sun(t), t));

function choose(next) {
  tonight = next === null;
  const now = Date.now();
  if (tonight) {
    night = nightAround(now, place.lat, place.lon);
    // After sunrise, "tonight" is the night to come.
    if (now > night.end) night = nightAround(now + DAY / 2, place.lat, place.lon);
    shower = strongest((night.start + night.end) / 2);
    live = sunAltitude(now) < -12;
    time = live ? now : bestMoment(shower, night, place.lat, place.lon);
    if (pace === "storm") pace = "kind";
  } else {
    shower = next;
    live = false;
    night = nightAround(nextPeak(shower, now), place.lat, place.lon);
    time = bestMoment(shower, night, place.lat, place.lon);
    pace = shower === STORM ? "storm" : pace === "storm" ? "kind" : pace;
  }
  timeTarget = null;
  nextMeteor = clockSeconds + 3;
  drawDial();
  syncPanel();
  syncUrl();
}

function syncUrl() {
  if (capture) return;
  const params = new URLSearchParams();
  if (!tonight) params.set("shower", shower.id);
  if (scene !== "lake") params.set("scene", scene);
  history.replaceState(null, "", params.size ? `?${params}` : location.pathname);
}

// ---------------------------------------------------------------- camera

const camera = { az: 180, alt: 30, fov: 62 };
const glide = { az: 0, alt: 0 };
let intro = null;
let size = { w: 1, h: 1, dpr: 1 };
let quality = 1;

function baseFov() {
  return size.w < size.h ? 84 : 64;
}

/** Face the best of the Milky Way with the radiant near enough to matter. */
function bestView() {
  const m = horizonMatrix(time, place.lat, place.lon);
  const radiant = mul(m, equatorial(shower.ra, shower.dec));
  const moonDir = mul(m, moon(time));
  const glare = showMoon && moonDir[1] > 0 ? moonIllumination(time) : 0;
  const galaxy = [];
  for (let l = -180; l < 180; l += 8) {
    // Galactic plane in equatorial coordinates, from its centre and its pole.
    const centre = equatorial(266.4, -28.94);
    const pole = equatorial(192.86, 27.13);
    const side = [pole[1] * centre[2] - pole[2] * centre[1], pole[2] * centre[0] - pole[0] * centre[2], pole[0] * centre[1] - pole[1] * centre[0]];
    const p = centre.map((v, i) => v * Math.cos(l * RAD) + side[i] * Math.sin(l * RAD));
    galaxy.push([mul(m, p), 0.4 + 1.6 * Math.exp(-((l / 45) ** 2))]);
  }
  let best = 0;
  let bestScore = -Infinity;
  for (let az = 0; az < 360; az += 10) {
    const look = fromAltAz(32, az);
    let score = 0;
    for (const [p, w] of galaxy) if (p[1] > 0.08) score += w * Math.exp((dot(p, look) - 1) * 7);
    score += (shower === SPORADIC ? 0 : 1.5) * Math.exp((dot(radiant, look) - 1) * 2.2);
    score -= 5 * glare * Math.exp((dot(moonDir, look) - 1) * 6);
    if (score > bestScore) {
      bestScore = score;
      best = az;
    }
  }
  return best;
}

function viewMatrix() {
  const a = camera.az * RAD;
  const e = camera.alt * RAD;
  return [
    [Math.cos(a), 0, Math.sin(a)],
    [-Math.sin(a) * Math.sin(e), Math.cos(e), Math.cos(a) * Math.sin(e)],
    [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)],
  ];
}
let view = viewMatrix();
let scale = [1, 1];

function updateCamera() {
  camera.az = wrap360(camera.az);
  camera.alt = clamp(camera.alt, -18, 89);
  camera.fov = clamp(camera.fov, 18, 120);
  view = viewMatrix();
  const k = 1 / Math.tan((camera.fov * RAD) / 4);
  scale = [(k * size.h) / size.w, k];
}

/** Direction in the horizon frame to css pixels; third value is false when behind us. */
function toScreen(dir) {
  const c = mul(view, dir);
  const w = 1 + c[2];
  if (w < 0.2) return [0, 0, false];
  return [((c[0] / w) * scale[0] * 0.5 + 0.5) * size.w, (0.5 - (c[1] / w) * scale[1] * 0.5) * size.h, true];
}

function fromScreen(x, y) {
  const qx = ((x / size.w) * 2 - 1) / scale[0];
  const qy = (1 - (y / size.h) * 2) / scale[1];
  const r2 = qx * qx + qy * qy;
  return mul(transpose(view), [2 * qx, 2 * qy, 1 - r2].map((v) => v / (1 + r2)));
}

const pixelsPerDegree = () => size.h / camera.fov;

function resize() {
  const w = Math.max(1, $("sky").clientWidth);
  const h = Math.max(1, $("sky").clientHeight);
  const portraitBefore = size.w < size.h;
  const first = size.w === 1;
  const dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(5.2e6 / (w * h))) * quality;
  size = { w, h, dpr };
  if (first || portraitBefore !== w < h) camera.fov = baseFov();
  renderer.resize(Math.round(w * dpr), Math.round(h * dpr));
  const ratio = Math.min(devicePixelRatio || 1, 2);
  chart.width = Math.round(w * ratio);
  chart.height = Math.round(h * ratio);
  chartCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  updateCamera();
  dirty = true;
}

// ---------------------------------------------------------------- meteors

let meteors = [];
let nextMeteor = 6;
let seen = 0;
let flash = 0;
let flashDir = [0, 1, 0];

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function launch(point = null, options = {}) {
  let source = shower;
  let radiant = inHorizon(equatorial(shower.ra, shower.dec));
  // Sporadics belong to no shower, and no shower is visible with its radiant down.
  if (shower === SPORADIC || radiant[1] < -0.05 || (!point && pace !== "storm" && Math.random() < 0.1)) {
    source = { ...SPORADIC, speed: 22 + Math.random() * 45 };
    radiant = fromAltAz(12 + Math.random() * 65, Math.random() * 360);
  }

  if (!point) {
    for (let i = 0; i < 40; i += 1) {
      const inView = pace !== "real" && Math.random() < 0.8;
      point = inView
        ? fromScreen(size.w * (0.06 + Math.random() * 0.88), size.h * (0.04 + Math.random() * 0.8))
        : fromAltAz(Math.asin(Math.random()) / RAD, Math.random() * 360);
      if (point[1] > 0.12 && dot(point, radiant) > -0.5 && dot(point, radiant) < 0.995) break;
    }
  }
  if (point[1] < 0.02) return null;

  const elongation = Math.acos(clamp(dot(point, radiant), -1, 1));
  const axis = normalize(cross(radiant, point));
  const across = normalize(cross(axis, radiant));
  // Most are faint. Each magnitude brighter is about "r" times rarer.
  const rarity = Math.log(Math.random() + 1e-6) / Math.log(source.r);
  const magnitude = options.magnitude ?? clamp(4.2 + rarity, -6, 4.2) - (point === null ? 0 : 0.4);
  const fireball = magnitude < -2.2;
  const bright = clamp(10 ** (-0.4 * 0.5 * (magnitude - 1.4)), 0.3, 3.2);
  // They burn about 95 km up, so one low in the sky is farther off and seems slower.
  const distance = 95 / Math.max(0.16, point[1]);
  const speed = (source.speed * Math.max(0.07, Math.sin(elongation))) / distance;
  const duration = clamp((0.34 + Math.random() * 0.42 + bright * 0.16) * (48 / source.speed) ** 0.5, 0.25, 1.7);
  const arc = clamp(speed * duration * 1.35, options.magnitude === undefined ? 0.03 : 0.16, 0.8);
  const start = Math.max(0.01, elongation - arc * (0.35 + Math.random() * 0.2));
  const train = source.speed > 45 || fireball ? clamp((bright - 0.62) * 0.42, 0, 1) : clamp((bright - 1.3) * 0.2, 0, 0.4);

  const at = (a) => radiant.map((v, i) => v * Math.cos(a) + across[i] * Math.sin(a));
  const [x0, y0] = toScreen(at(start));
  const [x1, y1, front] = toScreen(at(start + arc));
  const visible = front && x1 > -50 && x1 < size.w + 50 && y1 > -50 && y1 < size.h + 50;
  const meteor = {
    age: options.age ?? 0,
    duration,
    bright,
    fireball,
    end: at(start + arc * 0.8),
    life: duration + 0.5 + train * 9,
    uniforms: {
      uFrom: radiant, uAcross: across, uArc: [start, start + arc], uDuration: duration, uBright: bright, uTrain: train, uTint: source.tint,
      uFireball: fireball ? 1 : 0, uHalfWidth: (10 + 12 * bright) * size.dpr, uLengthPx: Math.max(4, Math.hypot(x1 - x0, y1 - y0) * size.dpr), uAge: 0,
    },
  };
  meteors.push(meteor);
  if (meteors.length > 70) meteors.shift();
  if (visible) {
    seen += 1;
    if (pace !== "storm" || Math.random() < 0.12) sound.meteor(bright * 0.6, (x1 / size.w) * 2 - 1);
  }
  return meteor;
}

function gapSeconds() {
  const mean = pace === "real" ? 3600 / hourlyRate(shower, time, place.lat, place.lon) : PACES[pace].gap;
  return -Math.log(1 - Math.random()) * mean + (pace === "kind" ? 1.6 : 0);
}

function updateMeteors(dt) {
  for (const m of meteors) {
    m.age += dt;
    m.uniforms.uAge = m.age;
  }
  meteors = meteors.filter((m) => m.age < m.life);
  let light = 0;
  for (const m of meteors) {
    const s = m.age / m.duration;
    if (m.fireball && s < 1.25) {
      const value = m.bright * 0.3 * Math.exp(-(((s - 0.81) / 0.08) ** 2));
      if (value > light) {
        light = value;
        flashDir = m.end;
      }
    }
  }
  flash = light;
  for (let i = 0; i < 6 && clockSeconds >= nextMeteor; i += 1) {
    launch();
    nextMeteor = Math.max(nextMeteor, clockSeconds - 0.3) + gapSeconds() * (exposure ? 0.22 : 1);
  }
}

// ---------------------------------------------------------------- star chart overlay

const chart = $("chart");
const chartCtx = chart.getContext("2d");
let atlas = null;
let chartLevel = 0;
let chartOn = false;
let compassLevel = 0;

function drawChart(toHorizon) {
  const ctx = chartCtx;
  ctx.clearRect(0, 0, size.w, size.h);
  ctx.textAlign = "center";
  const compassAlpha = Math.max(compassLevel, chartLevel);
  if (compassAlpha > 0.01) {
    ctx.font = '500 12px "Term", monospace';
    for (let az = 0; az < 360; az += 45) {
      const [x, y, ok] = toScreen(fromAltAz(-2.6, az));
      if (!ok) continue;
      ctx.fillStyle = `rgba(255,143,115,${0.9 * compassAlpha})`;
      ctx.fillText(compass(az), x, y);
    }
  }
  if (chartLevel < 0.01 || !atlas) return;

  const see = (eq) => {
    const d = mul(toHorizon, eq);
    if (d[1] < 0.1) return null;
    const [x, y, ok] = toScreen(d);
    return ok && x > -200 && x < size.w + 200 && y > -200 && y < size.h + 200 ? [x, y] : null;
  };
  ctx.strokeStyle = `rgba(176,198,228,${0.34 * chartLevel})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const [a, b] of atlas.segments) {
    const p = see(a);
    const q = p && see(b);
    if (!q) continue;
    // Stop short of the stars so the lines never cover them.
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length < 14) continue;
    const u = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
    ctx.moveTo(p[0] + u[0] * 5, p[1] + u[1] * 5);
    ctx.lineTo(q[0] - u[0] * 5, q[1] - u[1] * 5);
  }
  ctx.stroke();

  const placed = [];
  const label = (text, x, y, color, font) => {
    ctx.font = font;
    const half = ctx.measureText(text).width / 2 + 6;
    if (placed.some(([px, py, ph]) => Math.abs(px - x) < ph + half && Math.abs(py - y) < 16)) return;
    placed.push([x, y, half]);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };
  const mono = '400 11px "Term", monospace';
  if (shower !== SPORADIC) {
    const p = see(equatorial(shower.ra, shower.dec));
    if (p) {
      ctx.strokeStyle = `rgba(255,143,115,${0.9 * chartLevel})`;
      ctx.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const a = (i * Math.PI) / 4;
        ctx.moveTo(p[0] + Math.cos(a) * 7, p[1] + Math.sin(a) * 7);
        ctx.lineTo(p[0] + Math.cos(a) * 13, p[1] + Math.sin(a) * 13);
      }
      ctx.stroke();
      label(`${shower.name} radiant`, p[0], p[1] + 29, `rgba(255,143,115,${chartLevel})`, mono);
    }
  }
  for (const planet of planetList) {
    const p = see(planet.eq);
    if (p) label(planet.name, p[0], p[1] + 20, `rgba(255,226,180,${0.95 * chartLevel})`, mono);
  }
  const names = atlas.names.slice(0, camera.fov < 45 ? 98 : 34);
  for (const [name, eq] of names) {
    const p = see(eq);
    if (p) label(name, p[0], p[1] + 18, `rgba(214,224,238,${0.82 * chartLevel})`, mono);
  }
  for (const [name, eq, rank] of atlas.constellations) {
    if (rank > (camera.fov < 50 ? 3 : 2)) continue;
    const p = see(eq);
    if (p) label(name, p[0], p[1], `rgba(160,182,214,${0.8 * chartLevel})`, 'italic 300 17px "Newsreader", serif');
  }
}

// ---------------------------------------------------------------- the frame

let clockSeconds = 0;
let last = performance.now();
let paused = false;
let dirty = true;
let adapted = 0;
let galaxyIn = 0;
let starsIn = 0;
let assets = { stars: false, galaxy: false };
let planetList = planets(time);
let planetsAt = 0;
let exposure = null;
let idleSince = performance.now();
let slow = 0;
let frames = 0;

const skyState = () => {
  const toHorizon = horizonMatrix(time, place.lat, place.lon);
  const sunDir = mul(toHorizon, sun(time));
  const moonDir = mul(toHorizon, moon(time));
  const sunAlt = altitude(sunDir);
  const moonlight = showMoon ? moonIllumination(time) ** 1.5 * smooth(-0.02, 0.35, moonDir[1]) : 0;
  const twilight = clamp((sunAlt + 18) / 17, 0, 1) ** 2.6;
  const zoom = clamp(62 / camera.fov, 0.75, 2.6) ** 0.7 * (size.h * size.dpr < 700 ? 0.85 : 1);
  let limit = 1 + 7.2 * smooth(0, 1, adapted) - moonlight * 0.9 - twilight ** 0.4 * 6;
  if (exposure) limit = Math.min(limit, 5.6);
  return {
    toHorizon,
    toEquatorial: transpose(toHorizon),
    view, scale, limit, zoom, twilight, moonlight, flash, flashDir,
    sun: sunDir,
    moon: showMoon ? moonDir : [0, -1, 0],
    seconds: clockSeconds % 4000,
    dpr: size.dpr,
    adapt: smooth(0, 1, adapted),
    galaxy: smooth(0.3, 1, adapted) * galaxyIn * (1 - 0.5 * moonlight) * (1 - twilight ** 0.35) * (exposure ? 0.4 : 1),
    twinkle: exposure || calm.matches ? 0 : 1,
    exposure: 1.32 - 0.25 * twilight,
    meteors: starsIn > 0 ? meteors : [],
    still: calm.matches || paused,
  };
};

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (document.hidden) return;

  let moving = !paused;
  if (!drag && (Math.abs(glide.az) > 0.02 || Math.abs(glide.alt) > 0.02)) {
    camera.az += glide.az * elapsed;
    camera.alt += glide.alt * elapsed;
    const damp = Math.exp(-elapsed * 3.4);
    glide.az *= damp;
    glide.alt *= damp;
    moving = true;
  }
  if (keys.size) {
    const step = camera.fov * 0.55 * elapsed;
    camera.az += ((keys.has("ArrowRight") ? 1 : 0) - (keys.has("ArrowLeft") ? 1 : 0)) * step;
    camera.alt += ((keys.has("ArrowUp") ? 1 : 0) - (keys.has("ArrowDown") ? 1 : 0)) * step;
    moving = true;
  }
  if (intro) {
    intro.t += elapsed;
    const k = smooth(0, 1, intro.t / intro.length);
    camera.alt = intro.from + (intro.to - intro.from) * k;
    if (intro.t >= intro.length) intro = null;
    moving = true;
  }

  // Eyes adjust only once there is something to see.
  if (assets.stars && adapted < 1) {
    adapted = calm.matches || capture ? 1 : Math.min(1, adapted + elapsed / 13);
    starsIn = 1;
    moving = true;
  }
  if (assets.galaxy && galaxyIn < 1) {
    galaxyIn = calm.matches || capture ? 1 : Math.min(1, galaxyIn + elapsed / 4);
    moving = true;
  }

  const wantChart = chartOn && !exposure ? 1 : 0;
  const wantCompass = (drag?.moved || keys.size) && !exposure ? 1 : 0;
  const ease = 1 - Math.exp(-elapsed * 5);
  if (Math.abs(chartLevel - wantChart) + Math.abs(compassLevel - wantCompass) > 0.005) {
    chartLevel += (wantChart - chartLevel) * ease;
    compassLevel += (wantCompass - compassLevel) * (wantCompass ? ease : ease * 0.3);
    moving = true;
  }

  if (timeTarget !== null) {
    time += (timeTarget - time) * (1 - Math.exp(-elapsed * 7));
    if (Math.abs(timeTarget - time) < 1500) {
      time = timeTarget;
      timeTarget = null;
    }
    moving = true;
  }

  if (!paused) {
    clockSeconds += elapsed;
    if (exposure && !exposure.done) {
      // About eight minutes of night a second, but never fast enough to break a trail.
      const step = Math.min(elapsed * 8 * 60000, (0.9 / (pixelsPerDegree() * size.dpr)) * 240000);
      time += step;
      exposure.length += step;
      if (time > night.end || sunAltitude(time) > -11) closeShutter();
    } else if (!exposure) {
      time = live && timeTarget === null ? Date.now() : time + elapsed * 1000;
      if (time > night.end) time = night.end;
      if (!drag && !intro && !calm.matches && now - idleSince > 12000) camera.az += elapsed * 0.03;
    }
    if (!exposure?.done) updateMeteors(capture ? 0 : elapsed);
  }

  if (!moving && !dirty) return;
  dirty = false;
  updateCamera();
  if (Math.abs(time - planetsAt) > 600000) {
    planetsAt = time;
    planetList = planets(time);
    renderer.setPlanets(planetList);
  }
  const state = skyState();
  renderer.render(state, !exposure?.done);
  drawChart(state.toHorizon);
  tickText(now);

  // Trade resolution for smoothness on slower machines, never during an exposure.
  if (!exposure && !capture && adapted > 0.2) {
    frames += 1;
    slow += elapsed;
    if (frames === 50) {
      if (slow / 50 > 0.026 && quality > 0.6) {
        quality = Math.max(0.6, quality * 0.85);
        resize();
      }
      frames = 0;
      slow = 0;
    }
  }
}

// ---------------------------------------------------------------- words and dial

let textAt = 0;
function tickText(now) {
  if (now - textAt < 200) return;
  textAt = now;
  const set = (id, text) => {
    if ($(id).textContent !== text) $(id).textContent = text;
  };
  set("when-date", longDate.format(time));
  set("when-time", clock.format(time));
  if (document.activeElement !== $("time") || timeTarget === null) $("time").value = String(((time - night.start) / (night.end - night.start)) * 1000);
  $("time").style.setProperty("--at", `${clamp((time - night.start) / (night.end - night.start), 0, 1) * 100}%`);
  $("time").setAttribute("aria-valuetext", clock.format(time));

  $("now").style.visibility = live ? "hidden" : "visible";
  set("shower-name", shower.name);
  const rate = Math.round(hourlyRate(shower, time, place.lat, place.lon));
  let info;
  if (shower === SPORADIC) info = "No shower tonight, only strays";
  else {
    const radiant = inHorizon(equatorial(shower.ra, shower.dec));
    const alt = Math.round(altitude(radiant));
    info = alt > 0 ? `Radiant ${alt}° up in the ${compass(azimuth(radiant))}` : "Radiant below the horizon";
  }
  set("shower-info", `${info}. ${rate > 5000 ? "Tens of thousands" : `About ${rate}`} an hour under a dark sky. ${seen ? `${seen} seen.` : ""}`.trim());

  if (exposure) {
    const minutes = Math.round(exposure.length / 60000);
    set("exposure-time", `${exposure.done ? "Exposed for" : "Exposing"} ${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ""}${minutes % 60} min`);
  }
}

function drawDial() {
  const steps = 60;
  const radiant = equatorial(shower.ra, shower.dec);
  const path = (fn) => {
    let d = "";
    for (let i = 0; i <= steps; i += 1) {
      const t = night.start + ((night.end - night.start) * i) / steps;
      const alt = Math.asin(clamp(fn(t)[1], -1, 1)) / RAD;
      d += `${i ? "L" : "M"}${(i / steps) * 600} ${(39 - (clamp(alt, -4, 90) / 90) * 37).toFixed(1)}`;
    }
    return d;
  };
  $("radiant-curve").setAttribute("d", shower === SPORADIC ? "" : path((t) => inHorizon(radiant, t)));
  $("moon-curve").setAttribute("d", showMoon ? path((t) => inHorizon(moon(t), t)) : "");
  $("dusk").textContent = clock.format(night.start);
  $("dawn").textContent = clock.format(night.end);
  $("now").hidden = !(tonight && sunAltitude(Date.now()) < -2);
}

// ---------------------------------------------------------------- panel

function radio(container, name, options, current, pick) {
  container.replaceChildren(
    ...options.map(([value, title, detail]) => {
      const label = document.createElement("label");
      const input = Object.assign(document.createElement("input"), { type: "radio", name, value, checked: value === current });
      input.addEventListener("change", () => pick(value));
      const text = document.createElement("span");
      text.textContent = title;
      label.append(input, text);
      if (detail) {
        const small = document.createElement("small");
        small.textContent = detail;
        label.append(small);
      }
      return label;
    }),
  );
}

function buildPanel() {
  const now = Date.now();
  const upcoming = SHOWERS.map((s) => [s, nextPeak(s, now)]).sort((a, b) => a[1] - b[1]);
  const moonWord = (t) => {
    const lit = moonIllumination(t);
    return lit < 0.3 ? "dark sky" : lit < 0.7 ? "half moon" : "bright moon";
  };
  radio(
    $("showers"), "shower",
    [
      ["tonight", "Tonight", strongest(now).name],
      ...upcoming.map(([s, t]) => [s.id, s.name, `${shortDate.format(t)}, ${moonWord(t)}`]),
      [STORM.id, STORM.name, "the great storm"],
    ],
    tonight ? "tonight" : shower.id,
    (id) => {
      choose(id === "tonight" ? null : id === STORM.id ? STORM : SHOWERS.find((s) => s.id === id));
      lookAround();
    },
  );
  radio($("scenes"), "scene", Object.entries(SCENES).map(([id, s]) => [id, s.name]), scene, (id) => {
    scene = id;
    renderer.setScene(id);
    sound.setScene(id);
    syncUrl();
    dirty = true;
  });
  radio($("paces"), "pace", Object.entries(PACES).map(([id, p]) => [id, p.name]), pace, (id) => {
    pace = id;
    nextMeteor = clockSeconds + Math.min(gapSeconds(), 4);
    syncPanel();
  });
}

function syncPanel() {
  for (const [name, value] of [["shower", tonight ? "tonight" : shower.id], ["pace", pace]]) {
    const input = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (input) input.checked = true;
  }
  $("pace-note").textContent = PACES[pace].note;
  const ns = `${Math.abs(place.lat).toFixed(place.exact ? 1 : 0)}° ${place.lat < 0 ? "S" : "N"}`;
  $("locate").textContent = place.exact ? `Your location, ${ns}` : `Guessing ${ns} from your clock. Use my location`;
  $("locate").disabled = place.exact;
}

let panelOpener = null;
function togglePanel(open, opener) {
  const panel = $("panel");
  if (open === !panel.hidden) return;
  panel.hidden = !open;
  $("sky").classList.toggle("has-panel", open);
  for (const id of ["when", "sky-button"]) $(id).setAttribute("aria-expanded", String(open));
  if (open) {
    panelOpener = opener;
    panel.querySelector("input:checked")?.focus({ preventScroll: true });
    panel.scrollTop = 0;
  } else panelOpener?.focus();
}

/** Swing towards the best part of a newly chosen sky. */
function lookAround() {
  adapted = Math.min(adapted, 0.45);
  meteors = [];
  const turn = wrap180(bestView() - camera.az);
  if (calm.matches) camera.az += turn;
  else glide.az = turn * 3.4;
  if (camera.alt < 15) camera.alt = 25;
  dirty = true;
}

// ---------------------------------------------------------------- long exposure

function openShutter() {
  togglePanel(false);
  intro = null;
  glide.az = glide.alt = 0;
  // Nothing useful gathers in twilight, so begin when the sky is properly dark.
  let t = timeTarget ?? time;
  while (sunAltitude(t) > -13 && t < night.end) t += 300000;
  if (night.end - t < 1.5 * HOUR) t = Math.max(night.start, night.end - 4.5 * HOUR);
  time = t;
  timeTarget = null;
  live = false;
  if (paused) togglePause();
  adapted = 1;
  exposure = { length: 0, done: false };
  meteors = [];
  nextMeteor = clockSeconds + 0.4;
  renderer.beginExposure();
  $("sky").classList.add("is-exposing");
  $("controls").hidden = true;
  $("exposure").hidden = false;
  $("close-shutter").hidden = false;
  $("save-photo").hidden = $("discard-photo").hidden = true;
  $("close-shutter").focus({ preventScroll: true });
  $("announce").textContent = "Shutter open. The night is passing quickly.";
}

function closeShutter() {
  if (!exposure || exposure.done) return;
  exposure.done = true;
  $("close-shutter").hidden = true;
  $("save-photo").hidden = $("discard-photo").hidden = false;
  $("save-photo").focus({ preventScroll: true });
  $("announce").textContent = "Shutter closed. Your photograph is ready.";
  textAt = 0;
  dirty = true;
}

function endExposure() {
  if (!exposure) return;
  exposure = null;
  renderer.exposing = false;
  meteors = [];
  nextMeteor = clockSeconds + 2;
  $("sky").classList.remove("is-exposing");
  $("controls").hidden = false;
  $("exposure").hidden = true;
  $("expose-button").focus({ preventScroll: true });
  dirty = true;
}

function savePhoto() {
  renderer.render(skyState(), false);
  $("view").toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    const day = new Date(time);
    link.download = `nocturne-${shower.id}-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }, "image/png");
}

// ---------------------------------------------------------------- input

const sound = new Soundscape();
const canvas = $("view");
const keys = new Set();
const pointers = new Map();
let drag = null;
let pinch = 0;
let idleTimer = 0;

function wake(_, patience = 6000) {
  idleSince = performance.now();
  $("sky").classList.remove("is-idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const busy = !$("panel").hidden || document.activeElement?.matches(":focus-visible:not(#view)");
    if (!busy) $("sky").classList.add("is-idle");
  }, patience);
}

function stopIntro() {
  intro = null;
  $("intro").classList.add("is-gone");
}

canvas.addEventListener("pointerdown", (event) => {
  if (exposure || event.button > 0) return;
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch { /* the pointer has already gone */ }
  pointers.set(event.pointerId, [event.clientX, event.clientY]);
  glide.az = glide.alt = 0;
  if (pointers.size === 1) drag = { x: event.clientX, y: event.clientY, at: performance.now(), moved: false };
  else {
    const [a, b] = [...pointers.values()];
    pinch = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (drag) drag.moved = true;
  }
});

canvas.addEventListener("pointermove", (event) => {
  const previous = pointers.get(event.pointerId);
  if (!previous || !drag) return;
  pointers.set(event.pointerId, [event.clientX, event.clientY]);
  if (pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const spread = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch && spread) camera.fov = clamp(camera.fov * (pinch / spread), 18, 120);
    pinch = spread;
    dirty = true;
    return;
  }
  if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
  if (!drag.moved) {
    drag.moved = true;
    stopIntro();
    $("hint").classList.add("is-gone");
  }
  const perPixel = 1 / pixelsPerDegree();
  const dx = -(event.clientX - previous[0]) * perPixel / Math.max(0.3, Math.cos(camera.alt * RAD));
  const dy = (event.clientY - previous[1]) * perPixel;
  camera.az += dx;
  camera.alt += dy;
  const now = performance.now();
  const dt = Math.max(0.008, (now - drag.at) / 1000);
  drag.at = now;
  glide.az = glide.az * 0.6 + (dx / dt) * 0.4;
  glide.alt = glide.alt * 0.6 + (dy / dt) * 0.4;
  dirty = true;
});

function release(event) {
  if (!pointers.delete(event.pointerId) || pointers.size) return;
  if (drag && !drag.moved && event.type === "pointerup") {
    if (!$("panel").hidden) togglePanel(false);
    else wish(event.clientX, event.clientY);
  }
  if (calm.matches || (drag && performance.now() - drag.at > 80)) glide.az = glide.alt = 0;
  glide.az = clamp(glide.az, -160, 160);
  glide.alt = clamp(glide.alt, -120, 120);
  drag = null;
  dirty = true;
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);

function wish(x, y) {
  if (exposure) return;
  if (paused) togglePause();
  const point = fromScreen(x, y);
  if (point[1] < 0.02) return;
  launch(point, { magnitude: Math.random() < 0.12 ? -3.5 : 1.6 - Math.random() * 2.6 });
  $("hint").classList.add("is-gone");
}

canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  if (exposure) return;
  camera.fov = clamp(camera.fov * Math.exp(clamp(event.deltaY, -90, 90) * 0.0016), 18, 120);
  dirty = true;
}, { passive: false });

canvas.addEventListener("keydown", (event) => {
  if (exposure || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key.startsWith("Arrow")) {
    keys.add(event.key);
    stopIntro();
  } else if (event.key === "+" || event.key === "=") camera.fov *= 0.9;
  else if (event.key === "-") camera.fov /= 0.9;
  else if (event.key === "Enter") wish(size.w * (0.25 + Math.random() * 0.5), size.h * (0.15 + Math.random() * 0.4));
  else return;
  event.preventDefault();
  dirty = true;
});
addEventListener("keyup", (event) => keys.delete(event.key));
addEventListener("blur", () => keys.clear());
addEventListener("keydown", (event) => {
  wake();
  if (event.key !== "Escape") return;
  if (exposure) {
    if (exposure.done) endExposure();
    else closeShutter();
  } else togglePanel(false);
});
for (const type of ["pointermove", "pointerdown"]) addEventListener(type, wake, { passive: true });

function togglePause() {
  paused = !paused;
  $("pause-button").textContent = paused ? "play" : "pause";
  $("pause-button").setAttribute("aria-pressed", String(paused));
  dirty = true;
}

$("pause-button").addEventListener("click", togglePause);
$("sky-button").addEventListener("click", (e) => togglePanel($("panel").hidden, e.currentTarget));
$("when").addEventListener("click", (e) => togglePanel($("panel").hidden, e.currentTarget));
$("panel-close").addEventListener("click", () => togglePanel(false));
$("chart-button").addEventListener("click", (event) => {
  chartOn = !chartOn;
  event.currentTarget.setAttribute("aria-pressed", String(chartOn));
  dirty = true;
});
$("sound-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (sound.on) sound.stop();
  else await sound.start(scene);
  button.setAttribute("aria-pressed", String(sound.on));
});
$("expose-button").addEventListener("click", openShutter);
$("close-shutter").addEventListener("click", closeShutter);
$("save-photo").addEventListener("click", savePhoto);
$("discard-photo").addEventListener("click", endExposure);
$("moon-toggle").addEventListener("change", (event) => {
  showMoon = event.target.checked;
  drawDial();
  dirty = true;
});
$("time").addEventListener("input", (event) => {
  live = false;
  timeTarget = night.start + (Number(event.target.value) / 1000) * (night.end - night.start);
  if (calm.matches) time = timeTarget;
});
$("now").addEventListener("click", () => {
  timeTarget = Date.now();
  live = true;
});
$("locate").addEventListener("click", () => {
  if (!navigator.geolocation) {
    $("locate").textContent = "This browser cannot share a location.";
    return;
  }
  $("locate").textContent = "Finding you…";
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      Object.assign(place, { lat: coords.latitude, lon: coords.longitude, exact: true });
      choose(tonight ? null : shower);
      lookAround();
    },
    () => {
      syncPanel();
      $("locate").textContent = "Location was not shared. Try again";
    },
    { maximumAge: HOUR, timeout: 12000 },
  );
});

new ResizeObserver(() => {
  if (exposure) endExposure();
  resize();
}).observe($("sky"));
canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
canvas.addEventListener("webglcontextrestored", () => location.reload());

// ---------------------------------------------------------------- begin

const asked = query.get("shower");
const initial = asked === STORM.id ? STORM : SHOWERS.find((s) => s.id === asked) || null;
choose(initial);
buildPanel();
syncPanel();
resize();
camera.az = bestView();
paused = calm.matches && !capture;
if (paused) {
  paused = false;
  togglePause();
}
const lift = (scene === "pines" ? 38 : 21) + (size.w < size.h ? 8 : 0);
if (calm.matches || capture) camera.alt = lift;
else {
  camera.alt = 4;
  intro = { t: -1.2, length: 9, from: 4, to: lift };
}
if (query.has("az")) camera.az = Number(query.get("az"));
if (query.has("alt")) {
  camera.alt = Number(query.get("alt"));
  intro = null;
}
if (query.has("fov")) camera.fov = Number(query.get("fov"));
renderer.setPlanets(planetList);
renderer.setScene(scene);
wake(null, 26000);
if (capture) document.documentElement.classList.add("is-capture");
setTimeout(() => $("intro").classList.add("is-gone"), 9500);
setTimeout(() => $("hint").classList.add("is-gone"), 22000);
requestAnimationFrame(frame);

fetch("./assets/stars.bin")
  .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`stars: ${r.status}`))))
  .then((buffer) => {
    renderer.setStars(buffer);
    assets.stars = true;
    nextMeteor = clockSeconds + (capture ? 1e9 : 5.5);
    dirty = true;
    if (capture) launch(fromScreen(size.w * Number(query.get("mx") ?? 0.4), size.h * Number(query.get("my") ?? 0.3)), { magnitude: Number(query.get("mag") ?? -1.2), age: 0.34 });
  })
  .catch((error) => {
    console.error(error);
    $("announce").textContent = "The star catalogue did not load. Reload to try again.";
  });

const galaxy = new Image();
galaxy.src = Math.min(screen.width, screen.height) < 600 ? "./assets/milkyway-2k.webp" : "./assets/milkyway.webp";
galaxy.decode().then(() => {
  renderer.setMilkyWay(galaxy);
  assets.galaxy = true;
  dirty = true;
}, console.error);

fetch("./assets/constellations.json").then((r) => r.json()).then((data) => {
  atlas = {
    segments: data.lines.flat().flatMap((line) => line.slice(1).map((p, i) => [equatorial(...line[i]), equatorial(...p)])),
    names: data.names.map(([name, ra, dec]) => [name, equatorial(ra, dec)]),
    constellations: data.constellations.map(([name, ra, dec, rank]) => [name, equatorial(ra, dec), rank]),
  };
  dirty = true;
}, console.error);
