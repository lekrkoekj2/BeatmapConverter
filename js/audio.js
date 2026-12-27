// The length of the song, and translating BPM changes between "events" (v3) and "regions" (v4 and BPMInfo.dat).

const text = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));

/** Reads the number of samples and the sample rate from an OGG/EGG or WAV file, or returns null. */
export function readAudio(bytes) {
  if (!bytes || bytes.length < 64) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (text(bytes, 0, 4) === "OggS") {
    let at = 0;
    while (at < 256 && text(bytes, at, 7) !== "\x01vorbis") at++;
    if (at === 256) return null;
    const frequency = view.getUint32(at + 12, true);
    for (let page = bytes.length - 27; page > 0; page--) {
      if (bytes[page] !== 79 || text(bytes, page, 4) !== "OggS") continue;
      const samples = view.getUint32(page + 6, true) + view.getInt32(page + 10, true) * 2 ** 32;
      if (samples > 0 && frequency) return { samples, frequency };
    }
  } else if (text(bytes, 0, 4) === "RIFF" && text(bytes, 8, 4) === "WAVE") {
    let frequency, block;
    for (let at = 12; at + 8 <= bytes.length;) {
      const id = text(bytes, at, 4), size = view.getUint32(at + 4, true);
      if (id === "fmt " && at + 24 <= bytes.length) { frequency = view.getUint32(at + 12, true); block = view.getUint16(at + 20, true); }
      if (id === "data" && frequency && block) return { samples: Math.floor(Math.min(size, bytes.length - at - 8) / block), frequency };
      at += 8 + size + (size & 1);
    }
  }
  return null;
}

/** BPM events as a list that starts at beat 0 and has the time in seconds of every change. */
export function timeline(events, songBpm) {
  const steps = [];
  const sorted = (events ?? []).filter((e) => e?.m > 0 && (e.b ?? 0) >= 0).map((e) => ({ b: e.b ?? 0, m: e.m })).sort((a, b) => a.b - b.b);
  if (!sorted.length || sorted[0].b > 0) sorted.unshift({ b: 0, m: songBpm });
  for (const { b, m } of sorted) {
    const last = steps.at(-1);
    if (last?.m === m) continue;
    if (last?.b === b) last.m = m;
    else steps.push({ b, m, s: last ? last.s + ((b - last.b) * 60) / last.m : 0 });
  }
  return steps;
}
export function secondsAt(steps, beat) {
  const step = steps.findLast((s) => s.b <= beat) ?? steps[0];
  return step.s + ((beat - step.b) * 60) / step.m;
}
/** Whether every beat falls on the same time, within a few milliseconds. */
export function sameTiming(a, b) {
  const beats = [...a, ...b].map((step) => step.b);
  beats.push(Math.max(...beats) + 500);
  return beats.every((beat) => Math.abs(secondsAt(a, beat) - secondsAt(b, beat)) < 0.005);
}

export function toRegions(steps, { samples, frequency }) {
  // Every region needs at least one sample: some maps skip a bit of a beat with an extremely high BPM
  const starts = [];
  for (const step of steps) starts.push(Math.max(Math.round(step.s * frequency), starts.length ? starts.at(-1) + 1 : 0));
  return steps.flatMap((step, i) => {
    if (starts[i] >= samples) return [];
    const next = steps[i + 1], ends = !next || starts[i + 1] >= samples;
    return [{
      si: starts[i], ei: ends ? samples : starts[i + 1],
      sb: step.b, eb: ends ? step.b + ((samples - starts[i]) / frequency) * (step.m / 60) : next.b,
    }];
  });
}

export function toEvents(regions, frequency) {
  return regions.flatMap(({ si = 0, ei = 0, sb = 0, eb = 0 }) => {
    const seconds = (ei - si) / frequency, beats = eb - sb;
    if (!(seconds > 0 && beats > 0)) return [];
    const exact = (beats * 60) / seconds;
    // Sample positions are whole numbers, so 120 BPM comes out as 120.0003. Take the roundest BPM that is less than a sample off.
    for (let digits = 0; digits < 7; digits++) {
      const rounded = Number(exact.toFixed(digits));
      if (rounded > 0 && Math.abs((beats * 60) / rounded - seconds) * frequency < 1) return [{ b: sb, m: rounded }];
    }
    return [{ b: sb, m: exact }];
  });
}
