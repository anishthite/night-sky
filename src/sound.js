// Everything is synthesised: filtered noise for wind and water, short chirps for crickets,
// and a far-off chime when something crosses the sky.

export class Soundscape {
  constructor() {
    this.ctx = null;
    this.on = false;
    this.scene = "lake";
  }

  async start(scene) {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return false;
    if (!this.ctx) this.build(new Context());
    await this.ctx.resume();
    this.on = true;
    this.setScene(scene);
    this.fade(this.master, 0.9, 2.5);
    this.scheduleCricket();
    return true;
  }

  stop() {
    this.on = false;
    clearTimeout(this.timer);
    this.fade(this.master, 0, 0.8);
    setTimeout(() => !this.on && this.ctx.suspend(), 1200);
  }

  fade(node, value, seconds) {
    const now = this.ctx.currentTime;
    node.gain.cancelScheduledValues(now);
    node.gain.setTargetAtTime(value, now, seconds / 3);
  }

  build(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    const seconds = 8;
    const buffer = ctx.createBuffer(2, ctx.sampleRate * seconds, ctx.sampleRate);
    for (let c = 0; c < 2; c += 1) {
      const data = buffer.getChannelData(c);
      let last = 0;
      for (let i = 0; i < data.length; i += 1) {
        last = last * 0.98 + (Math.random() * 2 - 1) * 0.02;
        data[i] = last * 4;
      }
      // Cross-fade the ends so the loop is silent about being a loop.
      const n = ctx.sampleRate / 2;
      for (let i = 0; i < n; i += 1) data[data.length - n + i] = data[data.length - n + i] * (1 - i / n) + data[i] * (i / n);
    }

    const noise = (type, frequency, level, breathing, depth) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = 0.5;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = 0.6;
      const swell = ctx.createGain();
      swell.gain.value = 1;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = breathing;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = depth;
      lfo.connect(lfoDepth).connect(swell.gain);
      const out = ctx.createGain();
      out.gain.value = level;
      source.connect(filter).connect(swell).connect(out).connect(this.master);
      source.start(0, Math.random() * seconds);
      lfo.start();
      return out;
    };
    this.wind = noise("lowpass", 420, 0.1, 0.07, 0.55);
    this.leaves = noise("bandpass", 1900, 0, 0.043, 0.8);
    this.water = noise("bandpass", 640, 0, 0.31, 0.75);

    this.echo = ctx.createDelay(2);
    this.echo.delayTime.value = 0.47;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.55;
    const soften = ctx.createBiquadFilter();
    soften.frequency.value = 1500;
    this.echo.connect(soften).connect(feedback).connect(this.echo);
    soften.connect(this.master);
  }

  setScene(scene) {
    this.scene = scene;
    if (!this.ctx) return;
    this.fade(this.wind, { lake: 0.07, pines: 0.1, desert: 0.16 }[scene], 2);
    this.fade(this.leaves, { lake: 0.03, pines: 0.16, desert: 0.015 }[scene], 2);
    this.fade(this.water, { lake: 0.13, pines: 0, desert: 0 }[scene], 2);
  }

  scheduleCricket() {
    clearTimeout(this.timer);
    if (!this.on) return;
    if (!document.hidden) this.cricket();
    const base = { lake: 1500, pines: 1000, desert: 2100 }[this.scene];
    this.timer = setTimeout(() => this.scheduleCricket(), base * (0.4 + Math.random() * 1.3));
  }

  cricket() {
    const { ctx } = this;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.8 - 0.9;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const osc = ctx.createOscillator();
    osc.frequency.value = 4100 + Math.random() * 500;
    osc.connect(gain).connect(pan).connect(this.master);
    const level = 0.003 + Math.random() * 0.008;
    const start = ctx.currentTime + 0.05;
    const pulses = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < pulses; i += 1) {
      const t = start + i * 0.062;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(level, t + 0.012);
      gain.gain.linearRampToValueAtTime(0, t + 0.042);
    }
    osc.start(start);
    osc.stop(start + pulses * 0.062 + 0.05);
  }

  /** Real meteors are silent. This one is a small liberty. */
  meteor(brightness, pan) {
    if (!this.on || brightness < 0.25) return;
    const { ctx } = this;
    const now = ctx.currentTime;
    const notes = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    const osc = ctx.createOscillator();
    osc.frequency.value = notes[Math.floor(Math.random() * notes.length)];
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.007 + 0.016 * Math.min(1, brightness), now + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
    const place = ctx.createStereoPanner();
    place.pan.value = Math.max(-1, Math.min(1, pan));
    osc.connect(gain).connect(place).connect(this.master);
    place.connect(this.echo);
    osc.start(now);
    osc.stop(now + 2.5);
  }
}
