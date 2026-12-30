// 背景音樂：原創 32 小節，即時合成，不下載檔案。只認得傳進來的 AudioContext，所以離線輸出與測試用同一份。
// 三種情境共用同一個速度與小節位置，換情境時在下一拍淡入淡出，拍子一定接得上：
//   calm 撥弦、木琴、輕貝斯；play 多了走路貝斯與沙鈴；tense 換成小調的急促撥弦與低鼓
const BPM = 100;
const STEP = 60 / BPM / 4; // 十六分音符
const SWING = 0.028; // 後半拍晚一點，才有搖擺感
const BARS = 32;
export const LOOP = BARS * 16 * STEP;
export const BEAT = STEP * 4;
export const SCENES = ['calm', 'play', 'tense'];

// 每小節的和弦（撥弦的三到四個音）與貝斯根音，走 16 小節
export const CHORDS = [
  [[59, 62, 64, 67], 43], [[55, 59, 62, 64], 40], [[57, 60, 64, 67], 45], [[54, 57, 60, 62], 38],
  [[59, 62, 64, 67], 43], [[57, 59, 63, 66], 47], [[55, 60, 64, 67], 48], [[57, 60, 63, 67], 48],
  [[55, 59, 64, 67], 40], [[55, 57, 61, 64], 45], [[57, 62, 66, 69], 38], [[57, 59, 62, 66], 47],
  [[55, 60, 64, 67], 48], [[55, 58, 61, 64], 49], [[59, 62, 67, 71], 50], [[54, 57, 60, 62], 38],
];
// 木琴旋律，每小節 8 個八分音符，0 是休息；32 小節沒有重複
export const TUNE = [
  [71, 0, 74, 0, 76, 74, 0, 71], [0, 67, 0, 71, 74, 0, 71, 0], [72, 0, 76, 0, 79, 76, 0, 72], [0, 74, 72, 0, 69, 0, 66, 0],
  [67, 0, 71, 74, 0, 76, 0, 74], [75, 0, 78, 0, 81, 0, 78, 75], [76, 0, 79, 0, 76, 0, 72, 0], [75, 0, 72, 0, 69, 0, 67, 0],
  [79, 0, 0, 76, 0, 79, 0, 83], [81, 0, 79, 0, 76, 0, 73, 0], [78, 0, 0, 74, 0, 78, 0, 81], [78, 0, 74, 0, 71, 0, 0, 0],
  [72, 0, 76, 79, 0, 76, 0, 72], [73, 0, 76, 79, 0, 82, 0, 79], [79, 0, 74, 0, 71, 0, 74, 0], [72, 0, 69, 0, 66, 0, 62, 0],
  [0, 0, 74, 76, 0, 79, 0, 76], [74, 0, 71, 0, 67, 0, 0, 71], [0, 72, 0, 76, 0, 81, 79, 0], [78, 0, 76, 0, 74, 0, 72, 0],
  [71, 0, 74, 0, 79, 0, 0, 83], [0, 81, 0, 78, 0, 75, 0, 71], [72, 0, 0, 79, 76, 0, 84, 0], [82, 79, 0, 75, 0, 72, 0, 0],
  [83, 0, 79, 0, 76, 0, 0, 79], [76, 0, 0, 81, 0, 79, 0, 85], [86, 0, 81, 0, 78, 0, 0, 74], [0, 78, 0, 83, 81, 0, 78, 0],
  [79, 0, 76, 0, 72, 0, 76, 0], [0, 79, 0, 76, 0, 73, 0, 70], [71, 0, 74, 0, 79, 0, 83, 0], [81, 0, 78, 0, 74, 72, 0, 0],
];
// 緊張版：E 小調，四小節一組的和弦，動機 16 小節不重複
const DARK = [[[52, 55, 59, 64], 40], [[52, 55, 60, 64], 36], [[52, 57, 60, 64], 45], [[51, 57, 59, 63], 47]];
export const MOTIF = [
  [76, 0, 75, 0, 76, 0, 0, 0], [0, 0, 72, 0, 71, 0, 0, 67], [69, 0, 0, 72, 0, 0, 71, 0], [0, 75, 0, 0, 78, 0, 75, 0],
  [79, 0, 78, 0, 76, 0, 0, 0], [0, 76, 0, 72, 0, 0, 67, 0], [0, 0, 69, 0, 76, 0, 74, 0], [75, 0, 0, 71, 0, 66, 0, 0],
  [0, 71, 0, 76, 0, 79, 0, 0], [84, 0, 83, 0, 79, 0, 0, 0], [81, 0, 0, 76, 0, 72, 0, 0], [0, 0, 78, 0, 75, 0, 71, 0],
  [76, 0, 0, 0, 75, 0, 76, 0], [79, 0, 0, 76, 0, 0, 72, 0], [0, 72, 0, 0, 76, 0, 81, 0], [83, 0, 81, 0, 78, 0, 75, 0],
];

const RATE = 32000;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
// 固定的亂數，每次合成都一樣
function noiseMaker(seed) {
  let x = seed;
  return () => { x = (x * 48271) % 2147483647; return (x / 2147483647) * 2 - 1; };
}
function normal(data) {
  let top = 0;
  for (const x of data) top = Math.max(top, Math.abs(x));
  for (let i = 0; i < data.length; i += 1) data[i] /= top || 1;
  return data;
}
const fill = (seconds, wave) => {
  const n = Math.floor(RATE * seconds);
  const data = new Float32Array(n);
  for (let i = 0; i < n; i += 1) data[i] = wave(i / RATE, i) * Math.min(1, (n - i) / 400); // 尾端收乾淨，不會喀一聲
  return normal(data);
};
const TAU = Math.PI * 2;
// 每種音色回傳 { data, rate }：rate 是播放速度的微調，讓音準正確
export const VOICES = {
  // Karplus-Strong 撥弦：一小段雜訊在延遲線裡繞，自然衰減成弦音
  pluck(midi) {
    const f = hz(midi);
    const period = Math.floor(RATE / f + 0.5);
    const rnd = noiseMaker(midi * 977 + 1);
    const line = new Float32Array(period);
    let last = 0;
    for (let i = 0; i < period; i += 1) { last += (rnd() - last) * 0.45; line[i] = last; }
    let p = 0;
    const data = fill(0.95, (t) => {
      const q = (p + 1) % period;
      const y = line[p];
      line[p] = (line[p] + line[q]) * 0.4975;
      p = q;
      return y * Math.exp(-t * 3.4);
    });
    return { data, rate: (f * (period - 0.5)) / RATE };
  },
  // 木琴：基音加上第 4 與第 9.2 倍的泛音，高的先消失，前面有一點敲擊聲
  mallet(midi) {
    const f = hz(midi);
    const rnd = noiseMaker(midi * 31 + 7);
    return { data: fill(0.9, (t) => Math.sin(TAU * f * t) * Math.exp(-t * 6.5) + 0.32 * Math.sin(TAU * f * 4 * t) * Math.exp(-t * 17)
      + 0.1 * Math.sin(TAU * f * 9.2 * t) * Math.exp(-t * 45) + 0.12 * rnd() * Math.exp(-t * 260)), rate: 1 };
  },
  // 貝斯帶一點泛音，手機喇叭才聽得到
  bass(midi) {
    const f = hz(midi);
    return { data: fill(0.75, (t) => Math.min(1, t * 220) * (Math.sin(TAU * f * t) + 0.45 * Math.sin(TAU * f * 2 * t) * Math.exp(-t * 5)
      + 0.2 * Math.sin(TAU * f * 3 * t) * Math.exp(-t * 9)) * Math.exp(-t * 3.6)), rate: 1 };
  },
  shaker() { const rnd = noiseMaker(5); let low = 0; return { data: fill(0.09, (t) => { const x = rnd(); low += (x - low) * 0.5; return (x - low) * Math.min(1, t * 140) * Math.exp(-t * 48); }), rate: 1 }; },
  drum() { return { data: fill(0.32, (t) => Math.sin(TAU * (52 * t + 4.2 * (1 - Math.exp(-t * 28)))) * Math.min(1, t * 400) * Math.exp(-t * 12)), rate: 1 }; },
  wood(midi) { const f = hz(midi); return { data: fill(0.12, (t) => (Math.sin(TAU * f * t) + 0.5 * Math.sin(TAU * f * 2.7 * t)) * Math.min(1, t * 900) * Math.exp(-t * 48)), rate: 1 }; },
};

// 一格十六分音符要彈什麼。n(音色, 音高, 音量, 左右) 交給播放器。
const PARTS = {
  calm(bar, s, n) {
    const [chord, root] = CHORDS[bar % 16];
    if (s === 0) n('bass', root, 0.5);
    if (s === 8) n('bass', root + (bar % 2 ? 0 : 7), 0.36);
    if (s % 4 === 2) n('pluck', chord[(s / 2 + bar) % 4], 0.3, -0.35); // 後半拍分解和弦
    if (s === 4 || s === 12) { n('pluck', chord[1], 0.2, -0.35); n('pluck', chord[3], 0.2, -0.25); }
    if (s % 2 === 0 && TUNE[bar][s / 2]) n('mallet', TUNE[bar][s / 2], s % 8 ? 0.3 : 0.36, 0.25);
    if (s === 4 || s === 12) n('shaker', 0, 0.07, 0.4);
  },
  play(bar, s, n) {
    const [chord, root] = CHORDS[bar % 16];
    const next = CHORDS[(bar + 1) % 16][1];
    const walk = [root, root + 7, root + 12, next + (next > root ? -1 : 1)];
    if (s % 4 === 0) n('bass', walk[s / 4], s ? 0.42 : 0.52);
    if (s % 8 === 0) n('drum', 0, 0.34);
    if (s === 4 || s === 12) chord.slice(1).forEach((m, i) => n('pluck', m, 0.21, -0.4 + i * 0.1));
    if (s === 7 || s === 10 || s === 15) n('pluck', chord[(s + bar) % 4] + 12, 0.15, -0.3);
    if (s % 2 === 0) n('shaker', 0, s % 4 ? 0.13 : 0.07, 0.4);
    if (s === 6 || (s === 14 && bar % 2)) n('wood', 84, 0.12, 0.55);
    if (s % 2 === 0 && TUNE[bar][s / 2]) n('mallet', TUNE[bar][s / 2], s % 8 ? 0.3 : 0.38, 0.2);
  },
  tense(bar, s, n) {
    const [chord, root] = DARK[bar % 4];
    if (s % 2 === 0) n('bass', root + (s === 14 ? 12 : 0), s % 8 ? 0.27 : 0.46);
    n('pluck', chord[[0, 2, 1, 3, 2, 1, 3, 2][(s + (bar % 8 > 3 ? 1 : 0)) % 8]] + (s % 8 === 3 ? 12 : 0), s % 4 ? 0.13 : 0.22, s % 2 ? -0.45 : -0.2);
    if (s === 0 || s === 6 || s === 12) n('drum', 0, s ? 0.26 : 0.4);
    if (s % 4 === 0) n('wood', s ? 79 : 86, 0.09, 0.5);
    if (s % 4 === 2) n('shaker', 0, 0.12, 0.35);
    const m = MOTIF[bar % 16];
    if (s % 2 === 0 && m[s / 2]) n('mallet', m[s / 2], 0.28, 0.25);
  },
};

export function createMusic(ctx, target, volume = 0.48) {
  const master = ctx.createGain();
  const duck = ctx.createGain();
  master.gain.value = 0;
  master.connect(duck).connect(target);
  // 一點點屋頂上的回音
  const echo = ctx.createDelay(1);
  const back = ctx.createGain();
  const dull = ctx.createBiquadFilter();
  const wet = ctx.createGain();
  echo.delayTime.value = STEP * 3;
  back.gain.value = 0.28;
  dull.type = 'lowpass';
  dull.frequency.value = 1900;
  wet.gain.value = 0.2;
  echo.connect(dull).connect(back).connect(echo);
  dull.connect(wet).connect(master);

  // 每個情境一條匯流排；左中右固定三個位置，不必每個音都開一個聲像節點
  const buses = Object.fromEntries(SCENES.map((name) => {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(master);
    gain.connect(echo);
    const pans = [-0.35, 0, 0.35].map((x) => {
      if (!ctx.createStereoPanner) return gain;
      const p = ctx.createStereoPanner();
      p.pan.value = x;
      p.connect(gain);
      return p;
    });
    return [name, { gain, pans, until: -1 }];
  }));
  const buffers = new Map();
  const live = new Set();
  let scene = 'calm';
  let wanted = 'calm';
  let step = 0;
  let time = 0;
  let running = false;

  function voice(kind, midi) {
    const key = `${kind}${midi}`;
    if (!buffers.has(key)) {
      const { data, rate } = VOICES[kind](midi);
      const buffer = ctx.createBuffer(1, data.length, RATE);
      buffer.copyToChannel(data, 0);
      buffers.set(key, { buffer, rate });
    }
    return buffers.get(key);
  }
  function note(bus, at, kind, midi, loud, side = 0) {
    const { buffer, rate } = voice(kind, midi);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    gain.gain.value = loud;
    src.connect(gain).connect(bus.pans[side < -0.1 ? 0 : side > 0.1 ? 2 : 1]);
    src.onended = () => { live.delete(src); src.disconnect(); gain.disconnect(); };
    live.add(src);
    src.start(at);
  }

  return {
    /** 從 at 開始放；停過再開會從下一小節的開頭接著走 */
    start(at) {
      if (running) return;
      running = true;
      step = (Math.ceil(step / 16) * 16) % (BARS * 16);
      time = at;
      scene = wanted;
      for (const name of SCENES) {
        buses[name].until = -1;
        buses[name].gain.gain.cancelScheduledValues(at);
        buses[name].gain.gain.setValueAtTime(name === scene ? 1 : 0, at);
      }
      master.gain.cancelScheduledValues(at);
      master.gain.setTargetAtTime(volume, at, 0.12);
    },
    /** 換情境：下一拍開始淡入淡出 */
    scene(name) { wanted = name; },
    /** 把 until 之前的音都排好。離線輸出時一次排完，即時播放時每 0.2 秒排一點 */
    pump(until) {
      while (running && time < until) {
        if (wanted !== scene && step % 4 === 0) {
          buses[scene].until = time + BEAT * 2;
          buses[scene].gain.gain.setTargetAtTime(0, time, BEAT * 0.45);
          buses[wanted].until = -1;
          buses[wanted].gain.gain.setTargetAtTime(1, time, BEAT * 0.3);
          scene = wanted;
        }
        const bar = Math.floor(step / 16);
        const s = step % 16;
        const at = time + (s % 4 >= 2 ? SWING : 0);
        for (const name of SCENES) {
          if (name === scene || time < buses[name].until) PARTS[name](bar, s, (...x) => note(buses[name], at, ...x));
        }
        step = (step + 1) % (BARS * 16);
        time += STEP;
      }
    },
    /** 分頁停住太久、時間落後時，跳到現在，不要一口氣補彈 */
    catchUp(now) { if (running && time < now) { step = (step + Math.ceil((now - time) / STEP)) % (BARS * 16); time += Math.ceil((now - time) / STEP) * STEP; } },
    /** 音效響的時候先讓一讓 */
    dip(now) {
      duck.gain.cancelScheduledValues(now);
      duck.gain.setTargetAtTime(0.4, now, 0.02);
      duck.gain.setTargetAtTime(1, now + 0.35, 0.25);
    },
    stop(now) {
      if (!running) return;
      running = false;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(0, now, 0.07);
      for (const src of live) { try { src.stop(now + 0.5); } catch { /* 還沒開始就停，沒關係 */ } }
    },
    stats: () => ({ live: live.size, scene, running, buffers: buffers.size }),
  };
}
