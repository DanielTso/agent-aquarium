// The chime, made here rather than loaded. Browsers allow sound only after a tap,
// so it is off at every load until the owner turns it on.

const START_MS = 1500;
const REST_MS = 3000;

// `changed(on)` is called whenever sound goes on or off, including when the browser
// takes it away: the page must not say "on" for a chime nobody would hear.
export function makeSound(changed) {
  let audio = null;
  let on = false;
  let resting;

  function set(value) {
    if (on === value) return;
    on = value;
    changed(on);
  }

  // Audio left running all day costs battery, so it runs only for a sound.
  async function start() {
    clearTimeout(resting);
    audio ??= new AudioContext();
    // Resuming can wait for ever when the browser wants a tap first.
    if (audio.state !== 'running') await Promise.race([audio.resume(), new Promise((r) => setTimeout(r, START_MS))]);
    if (audio.state !== 'running') throw new Error('no sound');
    clearTimeout(resting);
    resting = setTimeout(() => audio.suspend().catch(() => {}), REST_MS);
  }

  function note(pitch, delay, seconds, loudness, slideTo) {
    const from = audio.currentTime + 0.05 + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.setValueAtTime(pitch, from);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, from + seconds);
    gain.gain.setValueAtTime(0.0001, from);
    gain.gain.exponentialRampToValueAtTime(loudness, from + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, from + seconds);
    osc.connect(gain).connect(audio.destination);
    osc.start(from);
    osc.stop(from + seconds + 0.05);
  }

  async function play(notes) {
    try {
      await start();
    } catch {
      return false;
    }
    notes();
    return true;
  }

  return {
    // Turning it on answers with a small bubble, so that the owner hears whether
    // the tablet's volume is up.
    async toggle() {
      if (on) return set(false);
      set(await play(() => note(420, 0, 0.14, 0.3, 900)));
    },
    // Two knocks on glass, then a rising pair of bells.
    async chime() {
      if (!on) return;
      const rang = await play(() => {
        for (const delay of [0, 0.16]) {
          note(2350, delay, 0.07, 0.25);
          note(3730, delay, 0.04, 0.12);
        }
        for (const [pitch, delay] of [[784, 0.36], [1175, 0.54]]) {
          note(pitch, delay, 1.3, 0.32);
          note(pitch * 2.76, delay, 0.45, 0.07);
        }
      });
      if (!rang) set(false);
    },
  };
}
