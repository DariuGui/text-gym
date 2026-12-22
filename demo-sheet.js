import { matchExerciseMedia } from './media.js';
import { enableSheetSwipeToClose } from './ui-dialogs.js';

export function initDemoSheet() {
  const sheet = document.getElementById('exerciseDemoSheet');
  if (!sheet) {
    return { open() {}, close() {}, isOpen: () => false };
  }

  let demoTimer = null;
  let demoPlaying = true;
  let demoShowFull = false;
  let demoContractPhase = false;

  const viewport = document.getElementById('demoViewport');
  const badge = document.getElementById('demoPhaseBadge');
  const playBtn = document.getElementById('btnDemoTogglePlay');
  const viewBtn = document.getElementById('btnDemoToggleView');
  const musclesEl = document.getElementById('demoMuscles');
  const titleEl = document.getElementById('demoTitle');
  const imgEl = document.getElementById('demoSpriteImg');
  const noteEl = document.getElementById('demoNote');

  function syncDemoUi() {
    viewport.classList.toggle('full-sheet', demoShowFull);
    viewport.classList.toggle('phase-contract', !demoShowFull && demoContractPhase);

    if (demoShowFull) {
      badge.textContent = 'Início · Contração';
      badge.classList.remove('contract');
    } else {
      badge.textContent = demoContractPhase ? 'Contração' : 'Alongamento';
      badge.classList.toggle('contract', demoContractPhase);
    }

    playBtn.disabled = demoShowFull;
    playBtn.textContent = demoPlaying ? 'Pausar' : 'Animar';
    viewBtn.textContent = demoShowFull ? 'Ver animada' : 'Ver lado a lado';
  }

  function startDemoLoop() {
    clearInterval(demoTimer);
    demoTimer = setInterval(() => {
      if (!demoPlaying || demoShowFull) return;
      demoContractPhase = !demoContractPhase;
      syncDemoUi();
    }, 1250);
  }

  function open(ex) {
    const media = matchExerciseMedia(ex?.name);
    if (!media) return;

    musclesEl.textContent = media.muscles || 'Execução';
    titleEl.textContent = ex.name;

    imgEl.src = media.src;
    imgEl.alt = `Demonstração: ${ex.name}`;

    if (ex.notes) {
      noteEl.textContent = ex.notes;
      noteEl.classList.remove('hidden');
    } else {
      noteEl.textContent = '';
      noteEl.classList.add('hidden');
    }

    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    demoShowFull = Boolean(reducedMotion);
    demoPlaying = !reducedMotion;
    demoContractPhase = false;

    syncDemoUi();
    startDemoLoop();

    sheet.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');
  }

  function close() {
    clearInterval(demoTimer);
    demoTimer = null;
    sheet.classList.remove('open');
    sheet.setAttribute('aria-hidden', 'true');
  }

  function isOpen() {
    return sheet.classList.contains('open');
  }

  document.getElementById('btnCloseExerciseDemo').addEventListener('click', close);
  sheet.addEventListener('click', (e) => {
    if (e.target.id === 'exerciseDemoSheet') close();
  });

  playBtn.addEventListener('click', () => {
    if (demoShowFull) return;
    demoPlaying = !demoPlaying;
    if (!demoPlaying) demoContractPhase = true;
    syncDemoUi();
  });

  viewBtn.addEventListener('click', () => {
    demoShowFull = !demoShowFull;
    if (demoShowFull) {
      demoPlaying = false;
    } else {
      const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      demoPlaying = !reducedMotion;
      demoContractPhase = false;
    }
    syncDemoUi();
  });

  enableSheetSwipeToClose(sheet, close);

  return { open, close, isOpen };
}
