// Low-precision astronomy, good to a few arcminutes for 1800-2050. That is far finer
// than a pixel at the widest view and more than enough to be honest about the sky.

export const RAD = Math.PI / 180;
export const HOUR = 3600000;
export const DAY = 24 * HOUR;

const J2000 = Date.UTC(2000, 0, 1, 12);
const sin = (deg) => Math.sin(deg * RAD);
const cos = (deg) => Math.cos(deg * RAD);
export const wrap360 = (deg) => ((deg % 360) + 360) % 360;
export const wrap180 = (deg) => wrap360(deg + 180) - 180;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const normalize = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const mul = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];

export const days = (ms) => (ms - J2000) / DAY;

export function equatorial(ra, dec) {
  return [cos(dec) * cos(ra), cos(dec) * sin(ra), sin(dec)];
}

function eclipticToEquatorial(lon, lat) {
  const e = 23.4393;
  const x = cos(lat) * cos(lon);
  const y = cos(lat) * sin(lon);
  const z = sin(lat);
  return [x, y * cos(e) - z * sin(e), y * sin(e) + z * cos(e)];
}

/** Rows are east, up and south, so the result is a right-handed frame looking along -z. */
export function horizonMatrix(ms, lat, lon) {
  const t = 280.46061837 + 360.98564736629 * days(ms) + lon;
  return [
    [-sin(t), cos(t), 0],
    [cos(lat) * cos(t), cos(lat) * sin(t), sin(lat)],
    [sin(lat) * cos(t), sin(lat) * sin(t), -cos(lat)],
  ];
}

export const altitude = (dir) => Math.asin(clamp(dir[1], -1, 1)) / RAD;
export const azimuth = (dir) => wrap360(Math.atan2(dir[0], -dir[2]) / RAD);
export function fromAltAz(alt, az) {
  return [sin(az) * cos(alt), sin(alt), -cos(az) * cos(alt)];
}

export function sunLongitude(ms) {
  const d = days(ms);
  const g = 357.529 + 0.98560028 * d;
  // Referred to J2000, which is how meteor-shower peaks are published.
  return wrap360(280.459 + 0.98564736 * d + 1.915 * sin(g) + 0.02 * sin(2 * g) - 3.82e-5 * d);
}

export const sun = (ms) => eclipticToEquatorial(sunLongitude(ms), 0);

export function moon(ms) {
  const T = days(ms) / 36525;
  const lon =
    218.32 + 481267.881 * T + 6.29 * sin(135 + 477198.87 * T) - 1.27 * sin(259.3 - 413335.36 * T) +
    0.66 * sin(235.7 + 890534.22 * T) + 0.21 * sin(269.9 + 954397.74 * T) -
    0.19 * sin(357.5 + 35999.05 * T) - 0.11 * sin(186.5 + 966404.03 * T);
  const lat =
    5.13 * sin(93.3 + 483202.02 * T) + 0.28 * sin(228.2 + 960400.89 * T) -
    0.28 * sin(318.3 + 6003.15 * T) - 0.17 * sin(217.6 - 407332.21 * T);
  return eclipticToEquatorial(lon - 1.397 * T, lat);
}

export const moonIllumination = (ms) => (1 - dot(sun(ms), moon(ms))) / 2;

// a, e, I, L, long. of perihelion, long. of node: value at J2000 and rate per century.
const ORBITS = {
  Mercury: [[0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593], [3.7e-7, 1.906e-5, -0.00594749, 149472.67411175, 0.16047689, -0.12534081], -0.4, 0.9],
  Venus: [[0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255], [3.9e-6, -4.107e-5, -0.0007889, 58517.81538729, 0.00268329, -0.27769418], -4.3, 0.8],
  Earth: [[1.00000261, 0.01671123, -1.531e-5, 100.46457166, 102.93768193, 0], [5.62e-6, -4.392e-5, -0.01294668, 35999.37244981, 0.32327364, 0]],
  Mars: [[1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [1.847e-5, 7.882e-5, -0.00813131, 19140.30268499, 0.44441088, -0.29257343], -1.5, 1.4],
  Jupiter: [[5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-1.1607e-4, -1.3253e-4, -0.00183714, 3034.74612775, 0.21252668, 0.20469106], -9.4, 0.85],
  Saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -5.0991e-4, 0.00193609, 1222.49362201, -0.41897216, -0.28867794], -9.2, 1.0],
};

function heliocentric(name, T) {
  const [base, rate] = ORBITS[name];
  const [a, e, inc, L, peri, node] = base.map((v, i) => v + rate[i] * T);
  const M = wrap180(L - peri) * RAD;
  let E = M;
  for (let i = 0; i < 6; i += 1) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const x = a * (Math.cos(E) - e);
  const y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const w = peri - node;
  const u = x * cos(w) - y * sin(w);
  const v = x * sin(w) + y * cos(w);
  return [u * cos(node) - v * cos(inc) * sin(node), u * sin(node) + v * cos(inc) * cos(node), v * sin(inc)];
}

export function planets(ms) {
  const T = days(ms) / 36525;
  const earth = heliocentric("Earth", T);
  return ["Mercury", "Venus", "Mars", "Jupiter", "Saturn"].map((name) => {
    const p = heliocentric(name, T);
    const g = p.map((v, i) => v - earth[i]);
    const distance = Math.hypot(...g);
    return {
      name,
      eq: eclipticToEquatorial(Math.atan2(g[1], g[0]) / RAD, Math.asin(g[2] / distance) / RAD),
      mag: Math.max(-4.6, ORBITS[name][2] + 5 * Math.log10(Math.hypot(...p) * distance)),
      bv: ORBITS[name][3],
    };
  });
}

/** The night containing (or following) a moment: sunset to sunrise at this place. */
export function nightAround(ms, lat, lon) {
  const shift = lon * 240000 - 12 * HOUR;
  const noon = Math.floor((ms + shift) / DAY) * DAY - shift;
  const sunAlt = (t) => altitude(mul(horizonMatrix(t, lat, lon), sun(t)));
  let start = 0;
  let end = 0;
  for (let t = noon; t <= noon + DAY; t += 5 * 60000) {
    if (sunAlt(t) < -2) {
      if (!start) start = t;
      end = t;
    }
  }
  if (end - start < 2 * HOUR) {
    start = noon + 10 * HOUR;
    end = noon + 14 * HOUR;
  }
  return { start, end, noon };
}

/** Next moment after ms when the sun reaches a given ecliptic longitude. */
export function nextSolarLongitude(ms, target) {
  let t = ms + (wrap360(target - sunLongitude(ms)) / 0.98565) * DAY;
  for (let i = 0; i < 5; i += 1) t += (wrap180(target - sunLongitude(t)) / 0.98565) * DAY;
  return t;
}

export const compass = (az) =>
  ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"][Math.round(az / 22.5) % 16];
