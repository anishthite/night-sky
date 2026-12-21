// Paints a 360-degree horizon into a canvas: x is azimuth, y is altitude from +55 down
// to -35 degrees. Red holds distance (0 near, 1 far) and green holds coverage, so the
// shader can light the land from the sky that is actually behind it.

export const TOP = 55;
export const BOTTOM = -35;
const SPAN = TOP - BOTTOM;

export const SCENES = {
  lake: { name: "Still water", water: true },
  pines: { name: "Pine clearing", water: false },
  desert: { name: "High desert", water: false },
};

function mulberry32(seed) {
  return () => {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Value noise over azimuth that joins up with itself at 360 degrees. */
function ring(random, cells) {
  const v = Array.from({ length: cells }, random);
  return (deg) => {
    const x = ((((deg / 360) % 1) + 1) % 1) * cells;
    const i = Math.floor(x);
    const f = x - i;
    const s = f * f * (3 - 2 * f);
    return v[i % cells] * (1 - s) + v[(i + 1) % cells] * s;
  };
}

function ridge(random, cells, octaves, sharp) {
  const layers = Array.from({ length: octaves }, (_, i) => ring(random, cells * 2 ** i));
  return (deg) => {
    let sum = 0;
    let amp = 0.5;
    let weight = 1;
    for (const n of layers) {
      const raw = n(deg);
      const value = sharp ? (1 - Math.abs(raw * 2 - 1)) ** 1.35 : raw;
      sum += value * amp * weight;
      if (sharp) weight = 0.35 + 0.65 * value;
      amp *= 0.5;
    }
    return sum;
  };
}

export function paintLandscape(scene, width) {
  const height = Math.round(width / 4);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  const ppd = width / 360;
  const X = (az) => az * ppd;
  const Y = (alt) => (TOP - alt) * (height / SPAN);
  const shade = (far) => `rgb(${Math.round(far * 255)},255,0)`;
  const random = mulberry32({ lake: 71, pines: 1187, desert: 402 }[scene]);
  const rand = (a, b) => a + random() * (b - a);

  // Everything drawn near an edge is drawn twice so the panorama has no seam.
  const wrapped = (az, reach, draw) => {
    for (const o of [-360, 0, 360]) if (az + o > -reach && az + o < 360 + reach) draw(az + o);
  };

  function fillRidge(profile, base, far) {
    ctx.fillStyle = shade(far);
    ctx.beginPath();
    ctx.moveTo(0, Y(base));
    for (let x = 0; x <= width; x += 1) ctx.lineTo(x, Y(profile(x / ppd)));
    ctx.lineTo(width, Y(base));
    ctx.fill();
  }

  // The view flattens a sphere, so tall things must widen with altitude to stay upright.
  const spread = (alt) => 1 / Math.max(0.35, Math.cos((alt * Math.PI) / 180));

  function spruce(az, base, tall, far, fullness = 1) {
    wrapped(az, tall, (a) => {
      const lean = rand(-0.012, 0.012) * tall;
      ctx.fillStyle = ctx.strokeStyle = shade(far);
      ctx.lineCap = "round";
      const px = (dx, alt) => X(a + dx * spread(alt));
      const trunk = tall * 0.011;
      ctx.beginPath();
      ctx.moveTo(px(-trunk, base), Y(base));
      ctx.lineTo(px(lean, base + tall), Y(base + tall));
      ctx.lineTo(px(trunk, base), Y(base));
      ctx.fill();
      if (tall * ppd < 26) {
        ctx.beginPath();
        ctx.moveTo(px(lean, base + tall), Y(base + tall));
        ctx.lineTo(px(tall * 0.17, base), Y(base));
        ctx.lineTo(px(-tall * 0.17, base), Y(base));
        ctx.fill();
        return;
      }
// Boughs leave the trunk at irregular heights on each side and carry ragged,
      // hanging foliage; regular pairs would read as a feather.
      const boughs = Math.round(Math.min(210, 40 + tall * ppd * 0.42));
      const gaps = Array.from({ length: 5 }, () => rand(0.2, 1));
      for (let i = 0; i < boughs; i += 1) {
        const t = 0.015 + 0.95 * ((i + rand(0, 1)) / boughs) ** 0.9;
        const side = random() < 0.5 ? -1 : 1;
        const thin = gaps.some((g, k) => Math.abs(g - t) < 0.018 && (k % 2 ? 1 : -1) === side) ? 0.3 : 1;
        const reach = tall * 0.172 * t ** 0.88 * rand(0.5, 1.1) * fullness * thin;
        const alt = base + tall * (1 - t);
        const rise = reach * rand(-0.05, 0.22) * (1 - t);
        const droop = reach * rand(0.12, 0.5) * (0.4 + t);
        const cx = lean * (1 - t);
        const bend = (f) => alt + rise * Math.sin(f * Math.PI) - droop * f * f;
        ctx.lineWidth = Math.max(0.6, tall * ppd * 0.0042 * (0.25 + t));
        ctx.beginPath();
        ctx.moveTo(px(cx, alt), Y(alt));
        for (let f = 0.25; f <= 1; f += 0.25) ctx.lineTo(px(cx + side * reach * f, alt), Y(bend(f)));
        ctx.stroke();
        ctx.lineWidth = Math.max(0.5, tall * ppd * 0.0034 * (0.3 + t));
        ctx.beginPath();
        const sprays = Math.round(5 + reach * ppd * 0.3);
        for (let k = 0; k < sprays; k += 1) {
          const f = rand(0.05, 1);
          const long = tall * 0.021 * rand(0.35, 1.15) * (1.2 - f * 0.75) * (0.3 + t);
          const x = cx + side * reach * f;
          const y = bend(f);
          const down = random() < 0.72 ? -1 : 0.55;
          ctx.moveTo(px(x, alt), Y(y));
          ctx.lineTo(px(x + side * long * rand(0.1, 0.9), alt), Y(y + down * long));
        }
        ctx.stroke();
      }
    });
  }

  function joshua(az, base, tall, far) {
    const plan = [];
    const grow = (x, y, angle, length, thick, depth) => {
      const nx = x + Math.sin(angle) * length;
      const ny = y + Math.cos(angle) * length;
      plan.push([x, y, nx, ny, thick]);
      if (depth === 0 || (depth < 3 && random() < 0.16)) {
        const spikes = [];
        for (let i = 0; i < 46; i += 1) spikes.push([rand(-2.5, 2.5) + angle, tall * rand(0.05, 0.105)]);
        plan.push([nx, ny, spikes]);
        return;
      }
      const forks = random() < 0.25 ? 3 : 2;
      for (let i = 0; i < forks; i += 1) {
        const turn = (i - (forks - 1) / 2) * rand(0.7, 1.15) + rand(-0.2, 0.2);
        grow(nx, ny, angle * 0.62 + turn, length * rand(0.62, 0.86), thick * 0.78, depth - 1);
      }
    };
    grow(0, 0, rand(-0.12, 0.12), tall * 0.34, tall * 0.075, 3);
    wrapped(az, tall * 2, (a) => {
      ctx.strokeStyle = shade(far);
      ctx.lineCap = "round";
      for (const part of plan) {
        if (part.length === 5) {
          const [x, y, nx, ny, thick] = part;
          ctx.lineWidth = Math.max(1, thick * ppd);
          ctx.beginPath();
          ctx.moveTo(X(a + x), Y(base + y));
          ctx.lineTo(X(a + nx), Y(base + ny));
          ctx.stroke();
        } else {
          const [x, y, spikes] = part;
          ctx.lineWidth = Math.max(0.8, tall * ppd * 0.008);
          ctx.beginPath();
          for (const [angle, length] of spikes) {
            ctx.moveTo(X(a + x), Y(base + y));
            ctx.lineTo(X(a + x + Math.sin(angle) * length), Y(base + y + Math.cos(angle) * length));
          }
          ctx.stroke();
        }
      }
    });
  }

  function grass(count, baseOf, min, max, far) {
    ctx.strokeStyle = shade(far);
    for (let i = 0; i < count; i += 1) {
      const az = rand(0, 360);
      const base = baseOf(az) - 0.4;
      const tall = rand(min, max);
      const bend = rand(-0.5, 0.5) * tall;
      ctx.lineWidth = rand(0.7, 1.7) * (width / 8192);
      ctx.beginPath();
      ctx.moveTo(X(az), Y(base));
      ctx.quadraticCurveTo(X(az + bend * 0.15), Y(base + tall * 0.7), X(az + bend), Y(base + tall));
      ctx.stroke();
    }
  }

  if (scene === "lake") {
    const farPeaks = ridge(random, 11, 8, true);
    const midPeaks = ridge(random, 9, 7, true);
    const shore = ridge(random, 14, 5, false);
    fillRidge((a) => 1.2 + farPeaks(a) * 10.5, -0.2, 0.78);
    fillRidge((a) => 0.4 + midPeaks(a + 40) ** 1.25 * 7.6, -0.2, 0.42);
    fillRidge((a) => 0.15 + shore(a) * 1.5, -0.2, 0.14);
    for (let i = 0; i < 1500; i += 1) {
      const az = rand(0, 360);
      const s = shore(az);
      if (s < 0.3 + random() * 0.16) continue;
      spruce(az, 0, rand(0.5, 1.25) + s * 1.7, 0.13);
    }
    // Two stands of trees on the near bank give the open water a sense of scale.
    const bankLine = ridge(random, 9, 6, false);
    const near = (a) => {
      const d1 = Math.abs(((a - 118 + 540) % 360) - 180);
      const d2 = Math.abs(((a - 292 + 540) % 360) - 180);
      const lift = 21 * Math.exp(-((d1 / 24) ** 2)) + 18 * Math.exp(-((d2 / 19) ** 2));
      return -25 + lift + bankLine(a) * 4;
    };
    fillRidge(near, BOTTOM, 0.02);
    for (const [mid, half, count, tall] of [[118, 21, 26, 27], [292, 16, 19, 23]]) {
      for (let i = 0; i < count; i += 1) {
        const off = rand(-1, 1) * half;
        const az = mid + off;
        spruce(az, near(az) - 0.6, tall * rand(0.42, 1.08) * (1 - 0.42 * Math.abs(off / half)), 0.015);
      }
    }
    grass(5200, near, 0.4, 2.4, 0.02);
  } else if (scene === "pines") {
    const hill = ridge(random, 8, 6, false);
    fillRidge((a) => 1 + hill(a) * 5, BOTTOM, 0.4);
    // Gaps between the stands keep a few long views open.
    const stand = ridge(random, 7, 3, false);
    for (const [count, low, high, far] of [[620, 4, 10, 0.3], [250, 8, 20, 0.13], [92, 18, 41, 0.02]]) {
      for (let i = 0; i < count; i += 1) {
        const az = (i / count) * 360 + rand(-2, 2);
        const s = stand(az);
        const tall = rand(low, high) * (0.42 + s * 1.15);
        if (s < 0.36 && random() < 0.7) continue;
        spruce(az, -2.5, tall + 2.5, far, 1.05);
      }
    }
    fillRidge((a) => -1.6 + hill(a + 90) * 1.7, BOTTOM, 0.03);
    grass(9000, (a) => -1.6 + hill(a + 90) * 1.7, 0.2, 1.3, 0.03);
  } else {
    const plain = ridge(random, 7, 6, false);
    const crumble = ridge(random, 150, 5, false);
    const strata = ridge(random, 60, 3, false);
    const mesa = (list, far) => {
      fillRidge((a) => {
        let top = plain(a) * 1.3;
        for (const [mid, half, tall] of list) {
          const d = Math.abs(((a - mid + 540) % 360) - 180) + (crumble(a) - 0.5) * 0.7 + (strata(a) - 0.45) * 1.3;
          // A cliff band over a talus slope, the way sandstone weathers.
          const step = d < half * 0.82 ? 1 : 0.9;
          const slope = Math.max(0, 1 - (d - half) / (tall * 1.15));
          const cliff = d < half ? step : 0.52 * slope ** 1.7;
          top = Math.max(top, cliff * tall * (0.86 + 0.12 * crumble(a) + 0.1 * strata(a)) + plain(a) * 0.6);
        }
        return top;
      }, BOTTOM, far);
    };
    mesa([[12, 9, 3.4], [58, 3, 4.2], [96, 12, 2.8], [171, 7, 3.6], [205, 2, 4.4], [260, 14, 3], [322, 5, 3.8]], 0.72);
    mesa([[38, 2.6, 7.4], [47, 0.7, 6.2], [148, 6, 6.6], [231, 1.2, 8.2], [238, 3.4, 6.4], [301, 8, 5.4], [347, 1, 5.8]], 0.36);
    const ground = (a) => -2.2 + plain(a + 120) * 2.6;
    fillRidge(ground, BOTTOM, 0.05);
    for (let i = 0; i < 60; i += 1) {
      const az = rand(0, 360);
      joshua(az, ground(az) - 0.2, rand(1.2, 3.4), 0.06);
    }
    for (const [az, tall] of [[22, 15], [84, 11], [126, 20], [187, 14], [214, 9], [268, 17], [333, 12]]) joshua(az, ground(az) - 1.4, tall, 0.02);
    grass(7000, ground, 0.15, 0.9, 0.05);
  }
  return canvas;
}
