import { playRestDoneBeep, unlockAudio } from './audio.js';

function formatClock(sec) {
  const clamped = Math.max(0, Math.round(sec));
  const m = String(Math.floor(clamped / 60)).padStart(2, '0');
  const s = String(clamped % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function initIsoTimer({ getSoundEnabled, onElapsedUpdate }) {
  const wrap = document.getElementById('isoTimerBar');
  const displayEl = document.getElementById('isoTimerDisplay');
  const statusEl = document.getElementById('isoTimerStatus');
  const btnToggle = document.getElementById('btnIsoToggle');
  const btnReset = document.getElementById('btnIsoReset');

  if (!wrap || !displayEl || !btnToggle || !btnReset) {
    return {
      configure() {},
      stop() {},
      isRunning: () => false
    };
  }

  let targetSeconds = 0;
  let elapsedMs = 0;
  let running = false;
  let startedAt = 0;
  let intervalId = null;
  let targetAlerted = false;

  function currentElapsedMs() {
    return running ? elapsedMs + (Date.now() - startedAt) : elapsedMs;
  }

  function render() {
    if (targetSeconds <= 0) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    const ms = currentElapsedMs();
    const elapsedSec = Math.floor(ms / 1000);
    const remainingSec = Math.max(0, Math.ceil((targetSeconds * 1000 - ms) / 1000));
    const reached = ms >= targetSeconds * 1000;

    if (reached) {
      const extraSec = Math.max(0, elapsedSec - targetSeconds);
      displayEl.textContent = extraSec > 0 ? `+${formatClock(extraSec)}` : '00:00';
      statusEl.textContent = `Meta ${targetSeconds}s atingida (${elapsedSec}s)`;
    } else {
      displayEl.textContent = formatClock(remainingSec);
      statusEl.textContent = running
        ? `Contando · alvo ${targetSeconds}s`
        : (elapsedSec > 0 ? `Pausado em ${elapsedSec}s / ${targetSeconds}s` : `Isometria · alvo ${targetSeconds}s`);
    }

    wrap.classList.toggle('is-running', running);
    wrap.classList.toggle('is-done', reached);
    btnToggle.textContent = running ? 'Pausar' : (elapsedSec > 0 ? 'Retomar' : 'Iniciar');
    btnReset.disabled = !running && elapsedMs === 0;
  }

  function tick() {
    const ms = currentElapsedMs();
    const elapsedSec = Math.floor(ms / 1000);
    if (elapsedSec > 0 && typeof onElapsedUpdate === 'function') {
      onElapsedUpdate(elapsedSec);
    }
    if (!targetAlerted && ms >= targetSeconds * 1000) {
      targetAlerted = true;
      if (navigator.vibrate) navigator.vibrate([180, 90, 260]);
      playRestDoneBeep({ enabled: Boolean(getSoundEnabled?.()) });
    }
    render();
  }

  function pause() {
    if (!running) return;
    elapsedMs = currentElapsedMs();
    running = false;
    clearInterval(intervalId);
    intervalId = null;
    const elapsedSec = Math.max(1, Math.round(elapsedMs / 1000));
    if (elapsedMs >= 500 && typeof onElapsedUpdate === 'function') {
      onElapsedUpdate(elapsedSec);
    }
    render();
  }

  function start() {
    if (running || targetSeconds <= 0) return;
    unlockAudio();
    running = true;
    startedAt = Date.now();
    clearInterval(intervalId);
    intervalId = setInterval(tick, 200);
    render();
  }

  function stop() {
    clearInterval(intervalId);
    intervalId = null;
    running = false;
    elapsedMs = 0;
    startedAt = 0;
    targetAlerted = false;
    render();
  }

  function configure(seconds) {
    clearInterval(intervalId);
    intervalId = null;
    running = false;
    elapsedMs = 0;
    startedAt = 0;
    targetAlerted = false;
    targetSeconds = seconds && seconds > 0 ? Math.round(seconds) : 0;
    render();
  }

  btnToggle.addEventListener('click', () => {
    if (running) pause();
    else start();
  });

  btnReset.addEventListener('click', () => {
    stop();
    if (targetSeconds > 0 && typeof onElapsedUpdate === 'function') {
      onElapsedUpdate(targetSeconds);
    }
  });

  return {
    configure,
    stop,
    isRunning: () => running
  };
}
