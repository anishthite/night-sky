# Nocturne

Tonight's real sky, in the browser. Look around, wait for a meteor, or open the shutter and let the stars draw circles.

- **Real stars.** 41,000 stars to magnitude 8, placed for your date, time and latitude, with the Moon and planets where they belong.
- **Real showers.** Nine annual meteor showers, each on its next peak night with its true radiant, speed, colour and hourly rate. Also the Leonid storm of 1833.
- **Long exposure.** "Open shutter" runs the night at about eight minutes a second and keeps every photon. Save the result as a PNG.
- **Three places.** A still lake, a pine clearing and the high desert, generated as full 360° horizons.

Your place is guessed from the clock's time zone. Precise location is only used if you offer it, and it never leaves the page.

## Run locally

```bash
npm run dev
```

Then open <http://localhost:4173>. There is no build step and there are no dependencies. It needs WebGL 2.

Drag or use the arrow keys to look, scroll or pinch to zoom, tap for a meteor.

URL options: `?shower=perseids`, `?scene=lake|pines|desert`, `?lat=`, `?lon=`, `?az=`, `?alt=`, `?fov=`. Add `&capture` for a still frame without the interface.

## Layout

| File | What it does |
| --- | --- |
| `src/astro.js` | Sun, Moon, planets, sidereal time, night length |
| `src/showers.js` | Shower table, rates, choosing the best moment |
| `src/landscape.js` | Paints the horizons |
| `src/renderer.js` | WebGL passes: sky, stars, meteors, land and water, film |
| `src/sound.js` | Synthesised wind, water and crickets |
| `src/main.js` | Camera, meteors, chart, controls |

## Credits

- Milky Way: [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851), NASA/Goddard Space Flight Center Scientific Visualization Studio. Gaia DR2: ESA/Gaia/DPAC.
- Star catalogue and constellation figures: [d3-celestial](https://github.com/ofrohn/d3-celestial), Olaf Frohn, BSD 3-Clause (see `assets/LICENSE-d3-celestial`).
- Shower data after the International Meteor Organization.
- Type: Newsreader and Ioskeley Mono, both SIL Open Font License.
