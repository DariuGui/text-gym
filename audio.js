let wakeLock = null;
let audioCtx = null;
let fallbackAudioUrl = null;

export function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch {}
}

function createBeepWavBlobUrl() {
  const sampleRate = 22050;
  const durationSec = 0.45;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    if (t < 0.18) {
      const env = Math.min(1, t / 0.015) * Math.min(1, (0.18 - t) / 0.02);
      sample = Math.sin(2 * Math.PI * 880 * t) * 0.55 * env;
    } else if (t >= 0.23 && t < 0.43) {
      const lt = t - 0.23;
      const env = Math.min(1, lt / 0.015) * Math.min(1, (0.20 - lt) / 0.02);
      sample = Math.sin(2 * Math.PI * 1175 * lt) * 0.55 * env;
    }
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
  }

  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

function playFallbackAudio() {
  try {
    if (!fallbackAudioUrl) fallbackAudioUrl = createBeepWavBlobUrl();
    const audio = new Audio(fallbackAudioUrl);
    audio.volume = 0.85;
    audio.play().catch(() => {});
  } catch {}
}

export async function playRestDoneBeep({ enabled = true, force = false } = {}) {
  if (!force && !enabled) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      playFallbackAudio();
      return;
    }
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    if (audioCtx.state !== 'running') {
      playFallbackAudio();
      return;
    }
    const now = audioCtx.currentTime + 0.02;
    [0, 0.24].forEach((offset, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = idx === 0 ? 880 : 1175;
      gain.gain.setValueAtTime(0, now + offset);
      gain.gain.linearRampToValueAtTime(0.5, now + offset + 0.015);
      gain.gain.linearRampToValueAtTime(0, now + offset + 0.2);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.22);
    });
  } catch {
    playFallbackAudio();
  }
}

export async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      if (wakeLock && !wakeLock.released) return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch {}
}

export function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

export function triggerHaptic(ms = 14) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {}
}
