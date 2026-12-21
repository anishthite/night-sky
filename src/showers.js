import { nextSolarLongitude, sunLongitude, wrap180, altitude, horizonMatrix, equatorial, mul, sun, moon, moonIllumination, DAY } from "./astro.js";

// Radiant, peak solar longitude, entry speed (km/s), zenithal hourly rate, population
// index and activity slope, after the International Meteor Organization working list.
// "tint" is the colour of the early part of the streak: fast meteors excite green oxygen,
// slow ones burn sodium yellow.
export const SHOWERS = [
  { id: "quadrantids", name: "Quadrantids", peak: 283.15, ra: 230, dec: 49, speed: 41, zhr: 80, r: 2.1, slope: 1.2, tint: [0.72, 0.86, 1.0], parent: "asteroid 2003 EH1" },
  { id: "lyrids", name: "Lyrids", peak: 32.32, ra: 271, dec: 34, speed: 49, zhr: 18, r: 2.1, slope: 0.22, tint: [0.78, 0.92, 1.0], parent: "comet Thatcher" },
  { id: "eta-aquariids", name: "Eta Aquariids", peak: 45.5, ra: 338, dec: -1, speed: 66, zhr: 50, r: 2.4, slope: 0.08, tint: [0.45, 1.0, 0.72], parent: "Halley's comet" },
  { id: "delta-aquariids", name: "Delta Aquariids", peak: 127, ra: 340, dec: -16, speed: 41, zhr: 25, r: 2.5, slope: 0.09, tint: [1.0, 0.93, 0.8], parent: "comet Machholz" },
  { id: "perseids", name: "Perseids", peak: 140, ra: 48, dec: 58, speed: 59, zhr: 100, r: 2.2, slope: 0.2, tint: [0.42, 1.0, 0.66], parent: "comet Swift-Tuttle" },
  { id: "orionids", name: "Orionids", peak: 208, ra: 95, dec: 16, speed: 66, zhr: 20, r: 2.5, slope: 0.12, tint: [0.45, 1.0, 0.74], parent: "Halley's comet" },
  { id: "leonids", name: "Leonids", peak: 235.27, ra: 152, dec: 22, speed: 71, zhr: 10, r: 2.5, slope: 0.39, tint: [0.36, 1.0, 0.68], parent: "comet Tempel-Tuttle" },
  { id: "geminids", name: "Geminids", peak: 262.2, ra: 112, dec: 33, speed: 35, zhr: 150, r: 2.6, slope: 0.55, tint: [1.0, 0.88, 0.62], parent: "asteroid Phaethon" },
  { id: "ursids", name: "Ursids", peak: 270.7, ra: 217, dec: 76, speed: 33, zhr: 10, r: 2.8, slope: 0.61, tint: [1.0, 0.95, 0.82], parent: "comet Tuttle" },
];

export const SPORADIC = { id: "sporadic", name: "Quiet sky", ra: 0, dec: 0, speed: 40, zhr: 0, r: 3, slope: 0, tint: [1, 0.95, 0.86] };

/** 12-13 November 1833, when the Leonids fell "like snowflakes". */
export const STORM = {
  ...SHOWERS.find((s) => s.id === "leonids"),
  id: "leonids-1833",
  name: "Leonids, 1833",
  zhr: 70000,
  slope: 0,
  at: Date.UTC(1833, 10, 13, 9),
};

export const zhrAt = (shower, ms) =>
  shower.id === "sporadic" ? 0 : shower.zhr * 10 ** (-shower.slope * Math.abs(wrap180(sunLongitude(ms) - (shower.peak ?? 0))));

export function strongest(ms) {
  const best = SHOWERS.map((s) => [zhrAt(s, ms), s]).sort((a, b) => b[0] - a[0])[0];
  return best[0] > 0.5 ? best[1] : SPORADIC;
}

/** What one person under a dark sky could expect to count in an hour. */
export function hourlyRate(shower, ms, lat, lon) {
  if (shower.id === "sporadic") return 7;
  const alt = altitude(mul(horizonMatrix(ms, lat, lon), equatorial(shower.ra, shower.dec)));
  return 7 + zhrAt(shower, ms) * Math.max(0, Math.sin((alt * Math.PI) / 180));
}

/** Peak of this shower on the night nearest ms, or the next one. */
export function nextPeak(shower, ms) {
  if (shower.at) return shower.at;
  return nextSolarLongitude(ms - 1.5 * DAY, shower.peak);
}

/** Pick the darkest moment with the radiant highest. */
export function bestMoment(shower, night, lat, lon) {
  let best = (night.start + night.end) / 2;
  let bestScore = -1;
  const radiant = equatorial(shower.ra, shower.dec);
  for (let t = night.start; t <= night.end; t += 600000) {
    const m = horizonMatrix(t, lat, lon);
    const sunAlt = altitude(mul(m, sun(t)));
    const dark = sunAlt < -16 ? 1 : sunAlt < -11 ? 0.4 : 0.02;
    const up = shower.id === "sporadic" ? 0.5 : Math.max(0, mul(m, radiant)[1]);
    const moonUp = altitude(mul(m, moon(t))) > -3 ? 1 - 0.65 * moonIllumination(t) : 1;
    const score = dark * (0.15 + up) * moonUp;
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}
