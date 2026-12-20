import { getCoachSuggestion, getNextWorkoutCoachPlan } from './coach.js';
import { matchExerciseMedia } from './media.js';
import { DEFAULT_MD, TEMPLATE_MD, normalizeKey, parseMarkdown } from './parser.js';
import { initProgressView } from './progress-ui.js';
import { computeSessionPRs, formatShortDate, isNewExercisePR } from './progress.js';
import {
  getGroupRestSeconds,
  getLocalDateString,
  getNextStep,
  getWorkoutProgress,
  parseDecimal,
  parseTargetReps,
  roundKg
} from './scheduler.js';
import {
  clearActiveSession,
  computeExerciseEvolution,
  deleteHistoryEntry,
  deletePlan,
  formatPtNumber,
  getHistory,
  getLastPerformance,
  getPreviousExerciseSets,
  loadActiveSession,
  loadPrefs,
  loadSavedPlans,
  replaceHistory,
  saveActiveSession as persistActiveSession,
  saveHistoryEntry,
  savePlan,
  savePrefs,
  validateHistoryImport
} from './storage.js';
import { estimate, formatTimePlanBanner, initTempoSheet } from './tempo.js';

// Estado da aplicação
const prefs = loadPrefs();
function applyFontScale() {
  const large = Boolean(prefs.largeText);
  document.documentElement.classList.toggle('font-lg', large);
  const el = document.getElementById('toggleLargeText');
  if (el) el.checked = large;
}
applyFontScale();
let currentPlan = null;
let workoutDays = [];
let currentDay = null;
let exIndex = 0;
let completedSetsMap = {}; // { "exIdx": [{ kg, reps }] }
let undoStack = []; // [{ exIdx, prevExIdx }]
let workoutStartTime = null;
let workoutTimerInterval = null;
const REST_RING_CIRCUMFERENCE = 2 * Math.PI * 104;
const KG_STEPS = [1, 2, 2.5, 5];

let restInterval = null;
let restEndAt = null;
let restTotalSeconds = 0;
let restNextLabel = 'Próxima série';
let restNextTarget = '';
let currentLastPerf = null;
let currentCoachSuggestion = null;
let lastSummaryState = null;
let pendingRestPulseExIdx = null;
let pendingRestPulseSetIdx = null;
let editSetTarget = null;
let demoTimer = null;
let demoPlaying = true;
let demoShowFull = false;
let demoContractPhase = false;
let pendingServiceWorker = null;
let swRegistration = null;
let swReloading = false;
let wakeLock = null;
let audioCtx = null;

function saveActiveSession() {
  if (!currentDay || !workoutStartTime) return;
  persistActiveSession({
    day: currentDay,
    exIndex,
    completedSetsMap,
    undoStack,
    workoutStartTime,
    restEndAt,
    restTotalSeconds,
    restNextLabel,
    restNextTarget
  });
}

// --- Áudio & Wake Lock ---

function unlockAudio() {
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

let fallbackAudioUrl = null;

function playFallbackAudio() {
  try {
    if (!fallbackAudioUrl) fallbackAudioUrl = createBeepWavBlobUrl();
    const audio = new Audio(fallbackAudioUrl);
    audio.volume = 0.85;
    audio.play().catch(() => {});
  } catch {}
}

async function playRestDoneBeep(force = false) {
  if (!force && !prefs.soundEnabled) return;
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

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      if (wakeLock && !wakeLock.released) return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch {}
}

function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

// --- UI Helpers ---

function showView(id) {
  ['view-home', 'view-plan', 'view-workout', 'view-summary', 'view-progress'].forEach(v => {
    document.getElementById(v).classList.toggle('hidden', v !== id);
  });
}

function setInlineError(elId, msg) {
  const el = document.getElementById(elId);
  if (!msg) {
    el.textContent = '';
    el.classList.add('hidden');
  } else {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

function formatTime(sec) {
  const clamped = Math.max(0, sec);
  const m = Math.floor(clamped / 60).toString().padStart(2, '0');
  const s = (clamped % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function getCurrentSetNumber(idx) {
  return (completedSetsMap[idx]?.length || 0) + 1;
}

function updateTempoBanner() {
  updateWorkoutTimerDisplay();
}

function updateWorkoutTimerDisplay() {
  const timerEl = document.getElementById('workoutTimer');
  if (!timerEl || !workoutStartTime) return;
  const elapsed = Math.floor((Date.now() - workoutStartTime) / 1000);
  const elapsedStr = formatTime(elapsed);
  const info = currentDay?.timePlan
    ? formatTimePlanBanner(currentDay.timePlan, workoutStartTime)
    : null;

  if (!info) {
    timerEl.textContent = elapsedStr;
    timerEl.classList.remove('has-tempo', 'overtime');
    timerEl.setAttribute('aria-label', `Tempo decorrido ${elapsedStr}`);
    timerEl.removeAttribute('title');
    return;
  }

  const deltaPrefix = info.overtime ? '+' : '−';
  const deltaStr = `${deltaPrefix}${formatTime(Math.abs(info.remainingSec))}`;
  timerEl.textContent = `${elapsedStr} · ${deltaStr}`;
  timerEl.classList.add('has-tempo');
  timerEl.classList.toggle('overtime', info.overtime);
  timerEl.setAttribute('aria-label', `Tempo decorrido ${elapsedStr}. ${info.text}`);
  timerEl.title = info.text;
}

function startWorkoutTimerLoop() {
  clearInterval(workoutTimerInterval);
  updateWorkoutTimerDisplay();
  workoutTimerInterval = setInterval(updateWorkoutTimerDisplay, 1000);
}

function createSvgIcon(paths, cls = 'icon') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  paths.forEach((d) => {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  });
  return svg;
}

function updateSoundButtons() {
  const enabled = Boolean(prefs.soundEnabled);
  document.getElementById('toggleSound').checked = enabled;
  const quick = document.getElementById('btnSoundQuick');
  const iconOn = document.getElementById('iconSoundOn');
  const iconOff = document.getElementById('iconSoundOff');
  if (iconOn) iconOn.classList.toggle('hidden', !enabled);
  if (iconOff) iconOff.classList.toggle('hidden', enabled);
  quick.classList.toggle('active-toggle', enabled);
  quick.setAttribute('aria-pressed', String(enabled));
  quick.setAttribute('aria-label', enabled ? 'Som ativado — tocar para silenciar' : 'Som silenciado — tocar para ativar');
}

function renderWeeklyConsistency(hist) {
  const daysEl = document.getElementById('weekDays');
  const countEl = document.getElementById('weekCount');
  if (!daysEl || !countEl) return;

  daysEl.replaceChildren();
  const now = new Date();
  const todayStr = getLocalDateString(now);
  const dayOfWeek = now.getDay(); // 0=Dom..6=Sab
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const letters = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
  const dayNames = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
  const trainedDates = new Set(hist.map(h => h.date));

  let doneCount = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday + i);
    const dateStr = getLocalDateString(d);
    const isDone = trainedDates.has(dateStr);
    const isToday = dateStr === todayStr;
    const isFuture = dateStr > todayStr;
    if (isDone) doneCount++;

    const cell = document.createElement('div');
    cell.className = 'week-day'
      + (isDone ? ' done' : '')
      + (isToday ? ' today' : '')
      + (isFuture ? ' future' : '');

    const statusLabel = isDone ? 'concluído' : (isToday ? 'hoje, sem treino registrado' : 'sem treino');
    cell.setAttribute('aria-label', `${dayNames[i]} ${d.getDate()}: ${statusLabel}`);

    const letterEl = document.createElement('span');
    letterEl.className = 'week-day-letter';
    letterEl.textContent = letters[i];

    const dotEl = document.createElement('span');
    dotEl.className = 'week-day-dot';
    dotEl.textContent = String(d.getDate());

    cell.appendChild(letterEl);
    cell.appendChild(dotEl);
    daysEl.appendChild(cell);
  }

  countEl.textContent = `${doneCount}/7`;
  countEl.classList.toggle('has-sessions', doneCount > 0);
}

function updateStepChips() {
  const btn = document.getElementById('btnStepCycle');
  if (!btn) return;
  const step = Number(prefs.kgStep) || 2.5;
  const ptStep = formatPtNumber(step);
  btn.textContent = `±${step}`;
  btn.setAttribute('aria-label', `Incremento de carga: ${ptStep} kg — tocar para alternar`);
  btn.title = `Incremento de carga: ±${ptStep} kg`;
}

// --- Tela 1: Home (Início e Atalhos) ---

function syncResumeCard(cardId, titleId, metaId) {
  const session = loadActiveSession();
  const card = document.getElementById(cardId);
  if (session) {
    const prog = getWorkoutProgress(session.day.exercises, session.completedSetsMap || {});
    document.getElementById(titleId).textContent = `Treino em andamento: ${session.day.title.split('(')[0].trim()}`;
    document.getElementById(metaId).textContent = `${prog.done}/${prog.total} séries concluídas • toque para retomar de onde parou.`;
    card.classList.remove('hidden');
  } else {
    card.classList.add('hidden');
  }
}

function renderHome() {
  const plans = loadSavedPlans();
  setInlineError('homeError', '');

  document.getElementById('toggleWarmup').checked = Boolean(prefs.includeWarmup);
  document.getElementById('toggleCoach').checked = Boolean(prefs.coachEnabled);
  applyFontScale();
  updateSoundButtons();
  syncResumeCard('resumeCard', 'resumeTitle', 'resumeMeta');
  document.getElementById('templatePreview').textContent = TEMPLATE_MD;

  const plansSection = document.getElementById('savedPlansSection');
  const plansList = document.getElementById('savedPlansList');
  plansList.replaceChildren();

  if (plans.length) {
    plansSection.classList.remove('hidden');
    document.getElementById('addCardKicker').textContent = 'Adicionar outro treino';
    document.getElementById('emptyCardTitle').textContent = 'Importar novo arquivo';

    plans.forEach((plan) => {
      const days = parseMarkdown(plan.md, { includeWarmup: prefs.includeWarmup });
      const totalEx = days.reduce((acc, d) => acc + d.exercises.length, 0);

      const card = document.createElement('div');
      card.className = 'plan-card';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'plan-btn';

      const nameEl = document.createElement('strong');
      nameEl.textContent = plan.name;

      const metaEl = document.createElement('span');
      metaEl.textContent = `${days.length} dia(s) · ${totalEx} exercícios · abrir →`;

      btn.appendChild(nameEl);
      btn.appendChild(metaEl);
      btn.addEventListener('click', () => openPlan(plan));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'plan-delete';
      delBtn.appendChild(createSvgIcon(['M18 6 6 18', 'm6 6 12 12'], 'icon sm'));
      delBtn.setAttribute('aria-label', `Remover atalho ${plan.name}`);
      delBtn.addEventListener('click', () => {
        if (confirm(`Remover o atalho "${plan.name}"? Seu histórico de cargas será mantido.`)) {
          deletePlan(plan.id);
          if (currentPlan && currentPlan.id === plan.id) currentPlan = null;
          renderHome();
        }
      });

      card.appendChild(btn);
      card.appendChild(delBtn);
      plansList.appendChild(card);
    });
  } else {
    plansSection.classList.add('hidden');
    document.getElementById('addCardKicker').textContent = 'Primeiro acesso';
    document.getElementById('emptyCardTitle').textContent = 'Nenhum treino carregado';
  }

  refreshHomeHistorySection();

  showView('view-home');
}

function refreshHomeHistorySection() {
  const hist = getHistory();
  renderWeeklyConsistency(hist);
  const last = hist[hist.length - 1];
  const btnHistory = document.getElementById('btnOpenHistory');
  if (last) {
    document.getElementById('lastWorkoutInfo').textContent =
      `Último: ${last.dayTitle.split('(')[0].trim()} (${last.date}) • ${last.durationMin} min • ${hist.length} sessão(ões)`;
    btnHistory.classList.remove('hidden');
  } else {
    document.getElementById('lastWorkoutInfo').textContent = 'Nenhum treino concluído ainda.';
    btnHistory.classList.add('hidden');
  }
}

// --- Tela 1B: Dias do Arquivo de Treino ---

function openPlan(plan) {
  currentPlan = plan;
  renderPlan();
}

function renderPlan() {
  if (!currentPlan) {
    renderHome();
    return;
  }

  workoutDays = parseMarkdown(currentPlan.md, { includeWarmup: prefs.includeWarmup });
  const dayList = document.getElementById('dayList');
  dayList.replaceChildren();
  syncResumeCard('planResumeCard', 'planResumeTitle', 'planResumeMeta');

  const totalExercises = workoutDays.reduce((acc, d) => acc + d.exercises.length, 0);
  document.getElementById('planTitle').textContent = currentPlan.name;
  document.getElementById('planSubtitle').textContent = `${workoutDays.length} dia(s) · ${totalExercises} exercícios`;

  const hist = getHistory();
  renderWeeklyConsistency(hist);
  const last = hist[hist.length - 1];
  let nextIdx = 0;
  if (last) {
    const lastIdx = workoutDays.findIndex(d => d.id === last.dayId);
    if (lastIdx >= 0 && workoutDays.length > 0) nextIdx = (lastIdx + 1) % workoutDays.length;
  }

  workoutDays.forEach((day, idx) => {
    const card = document.createElement('div');
    card.className = 'day-card' + (idx === nextIdx ? ' next' : '');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'day-btn';
    const totalSets = day.exercises.reduce((acc, e) => acc + e.sets, 0);

    const numEl = document.createElement('div');
    numEl.className = 'day-num';
    numEl.textContent = String(idx + 1).padStart(2, '0');

    const parenMatch = day.title.match(/^(.+?)\s*\((.+)\)\s*$/);
    const mainTitle = parenMatch ? parenMatch[1].trim() : day.title;
    const muscles = parenMatch ? parenMatch[2].trim() : '';

    const infoEl = document.createElement('div');
    infoEl.className = 'day-info';

    const titleRow = document.createElement('div');
    titleRow.className = 'day-title-row';

    const titleEl = document.createElement('strong');
    titleEl.textContent = mainTitle;
    titleRow.appendChild(titleEl);

    if (idx === nextIdx) {
      const nextTag = document.createElement('span');
      nextTag.className = 'day-next-tag';
      nextTag.textContent = 'Próximo';
      titleRow.appendChild(nextTag);
    }

    infoEl.appendChild(titleRow);

    if (muscles) {
      const musclesEl = document.createElement('span');
      musclesEl.className = 'day-muscles';
      musclesEl.textContent = muscles;
      infoEl.appendChild(musclesEl);
    }

    const metaEl = document.createElement('div');
    metaEl.className = 'day-meta';
    const exLine = document.createElement('div');
    exLine.textContent = `${day.exercises.length} EX`;
    const setsLine = document.createElement('div');
    setsLine.textContent = `${totalSets} SÉR`;
    metaEl.appendChild(exLine);
    metaEl.appendChild(setsLine);

    btn.appendChild(numEl);
    btn.appendChild(infoEl);
    btn.appendChild(metaEl);
    btn.addEventListener('click', () => startWorkout(day));
    card.appendChild(btn);

    const dayEst = estimate(day, {
      secPerSet: Number(prefs.tempoSecPerSet) || 40,
      transitionSec: Number(prefs.tempoTransitionSec ?? 30)
    });
    const tempoBtn = document.createElement('button');
    tempoBtn.type = 'button';
    tempoBtn.className = 'day-tempo-btn';
    tempoBtn.setAttribute('aria-label', `Adaptar ${mainTitle} no tempo disponível`);

    const tempoLeft = document.createElement('span');
    tempoLeft.className = 'day-tempo-left';
    tempoLeft.appendChild(createSvgIcon(['M12 6v6l4 2', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z'], 'icon sm'));
    tempoLeft.appendChild(document.createTextNode('Treino no tempo'));

    const tempoRight = document.createElement('span');
    tempoRight.className = 'day-tempo-right';
    tempoRight.textContent = `≈ ${dayEst.totalMinutes} min ›`;

    tempoBtn.appendChild(tempoLeft);
    tempoBtn.appendChild(tempoRight);
    tempoBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      tempoController.open(day);
    });
    card.appendChild(tempoBtn);

    const preview = document.createElement('details');
    preview.className = 'day-preview';

    const summary = document.createElement('summary');
    summary.textContent = `Ver ${day.exercises.length} exercícios`;
    preview.appendChild(summary);

    const list = document.createElement('ul');
    list.className = 'day-preview-list';

    day.exercises.forEach((ex) => {
      const li = document.createElement('li');
      li.className = 'day-preview-item';

      const ord = document.createElement('span');
      ord.className = 'day-preview-order' + (ex.supersetGroup ? ' ss' : '');
      ord.textContent = ex.order;

      const name = document.createElement('span');
      name.className = 'day-preview-name';
      name.textContent = ex.name;

      const sets = document.createElement('span');
      sets.className = 'day-preview-sets';
      sets.textContent = `${ex.sets}×${ex.reps}`;

      li.appendChild(ord);
      li.appendChild(name);
      li.appendChild(sets);

      if (matchExerciseMedia(ex.name)) {
        li.classList.add('has-demo');
        const demoBtn = document.createElement('button');
        demoBtn.type = 'button';
        demoBtn.className = 'day-preview-demo';
        demoBtn.setAttribute('aria-label', `Ver demonstração de ${ex.name}`);
        demoBtn.title = 'Ver demonstração';
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('class', 'icon sm');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        const poly = document.createElementNS(ns, 'polygon');
        poly.setAttribute('points', '6 4 20 12 6 20 6 4');
        svg.appendChild(poly);
        demoBtn.appendChild(svg);
        demoBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openExerciseDemoSheet(ex);
        });
        li.appendChild(demoBtn);
      }

      list.appendChild(li);
    });

    preview.appendChild(list);
    card.appendChild(preview);
    dayList.appendChild(card);
  });

  showView('view-plan');
}

// --- Tela 2: Execução ---

function startWorkout(day) {
  unlockAudio();
  currentDay = day;
  exIndex = 0;
  completedSetsMap = {};
  undoStack = [];
  workoutStartTime = Date.now();
  restEndAt = null;
  restTotalSeconds = 0;
  saveActiveSession();
  startWorkoutTimerLoop();
  requestWakeLock();
  updateStepChips();
  updateSoundButtons();
  renderExercise();
  showView('view-workout');
}

function resumeWorkout() {
  const session = loadActiveSession();
  if (!session) return;
  unlockAudio();
  currentDay = session.day;
  exIndex = Math.min(Math.max(0, session.exIndex || 0), currentDay.exercises.length - 1);
  completedSetsMap = session.completedSetsMap || {};
  undoStack = Array.isArray(session.undoStack) ? session.undoStack : [];
  workoutStartTime = session.workoutStartTime || Date.now();
  restEndAt = session.restEndAt || null;
  restTotalSeconds = session.restTotalSeconds || 0;
  restNextLabel = session.restNextLabel || 'Próxima série';
  restNextTarget = session.restNextTarget || '';
  startWorkoutTimerLoop();
  requestWakeLock();
  updateStepChips();
  updateSoundButtons();
  renderExercise();
  showView('view-workout');
  if (restEndAt) {
    if (restEndAt > Date.now()) {
      startRestOverlayLoop();
    } else {
      restEndAt = null;
      saveActiveSession();
    }
  }
}

function resolveDefaultInputs(idx) {
  const ex = currentDay.exercises[idx];
  const doneSets = completedSetsMap[idx] || [];
  const setNum = doneSets.length + 1;

  const inputKg = document.getElementById('inputKg');
  const inputReps = document.getElementById('inputReps');

  if (doneSets.length > 0) {
    const prev = doneSets[doneSets.length - 1];
    inputKg.value = String(prev.kg);
    inputReps.value = String(prev.reps);
    return;
  }

  const last = getLastPerformance(ex.name, setNum);
  if (last) {
    inputKg.value = String(last.kg);
    inputReps.value = String(last.reps);
  } else {
    inputKg.value = '0';
    inputReps.value = String(parseTargetReps(ex.reps));
  }
}

function flashInputs(els) {
  els.forEach((el) => {
    el.classList.remove('input-flash');
    void el.offsetWidth;
    el.classList.add('input-flash');
  });
}

function applyCoachSuggestion(suggestion) {
  if (!suggestion || !suggestion.actionable) return;
  const inputKg = document.getElementById('inputKg');
  const inputReps = document.getElementById('inputReps');
  if (suggestion.suggestedKg !== null && suggestion.suggestedKg !== undefined) {
    inputKg.value = String(roundKg(suggestion.suggestedKg));
  }
  if (suggestion.suggestedReps !== null && suggestion.suggestedReps !== undefined) {
    inputReps.value = String(Math.max(1, Math.round(suggestion.suggestedReps)));
  }
  syncLiveEvolution();
  flashInputs([inputKg, inputReps]);
}

function formatTargetRepsLabel(repsStr) {
  const raw = String(repsStr || '').trim();
  if (!raw) return '—';
  if (/\b(?:reps?|seg(?:undos?)?|min(?:utos?)?|m[aá]x(?:imo)?|amrap|falha|livre)\b|\d+\s*:\s*\d+|\d+\s*[sm](?![a-z])/i.test(raw)) {
    return raw;
  }
  if (/\/\s*(?:lado|cada|perna|bra[cç]o)s?\b/i.test(raw)) {
    return raw.replace(/(\d+)\s*(\/\s*(?:lado|cada|perna|bra[cç]o)s?)/i, '$1 reps$2');
  }
  return `${raw} reps`;
}

function getCompactCoachCue(suggestion, last, kgStep) {
  if (!suggestion) return '';
  const stepText = formatPtNumber(Math.max(0.5, Number(kgStep) || 2.5));
  if (suggestion.tone === 'up') {
    return `subir +${stepText} kg`;
  }
  if (suggestion.tone === 'down') {
    return `aliviar −${stepText} kg`;
  }
  if (suggestion.tone === 'reps') {
    return '+1 rep';
  }
  if (last && suggestion.suggestedReps > last.reps) {
    return '+1 rep';
  }
  if (/estagnad|plat[oô]|3 sess/i.test(suggestion.reason || '')) {
    return 'consolidar';
  }
  if (/Complete todas/i.test(suggestion.reason || '')) {
    return 'fechar séries';
  }
  return 'manter';
}

function renderCoachCard() {
  const card = document.getElementById('coachCard');
  const lastPerfRow = document.getElementById('lastPerfRow');
  const lastPerfEl = document.getElementById('lastPerformance');
  const evoTag = document.getElementById('liveEvolutionTag');
  if (!card || !lastPerfRow || !lastPerfEl || !currentDay) return;

  // Garante que #liveEvolutionTag nunca seja removido por replaceChildren()
  if (evoTag && evoTag.parentNode !== lastPerfRow) {
    lastPerfRow.appendChild(evoTag);
  }

  const ex = currentDay.exercises[exIndex];
  const doneSets = completedSetsMap[exIndex] || [];
  const last = currentLastPerf;

  const suggestion = prefs.coachEnabled
    ? getCoachSuggestion({
      exercise: ex,
      history: getHistory(),
      todaySets: doneSets,
      kgStep: prefs.kgStep
    })
    : null;
  currentCoachSuggestion = suggestion;

  // Estado 2: Coach ativo com sugestão acionável (unifica última vez + meta)
  if (prefs.coachEnabled && suggestion && suggestion.actionable) {
    lastPerfRow.classList.add('hidden');

    const toneIcons = { up: '↑', keep: '→', down: '↓', reps: '+' };
    card.className = `coach-card coach-compact tone-${suggestion.tone}`;
    card.disabled = false;
    card.replaceChildren();

    const mainRow = document.createElement('div');
    mainRow.className = 'coach-compact-main';

    const left = document.createElement('span');
    left.className = 'coach-compact-left';
    const iconEl = document.createElement('span');
    iconEl.className = 'coach-icon';
    iconEl.textContent = toneIcons[suggestion.tone] || '→';
    const targetEl = document.createElement('span');
    targetEl.className = 'coach-compact-target';
    targetEl.textContent = `Meta: ${suggestion.targetLabel}`;
    left.appendChild(iconEl);
    left.appendChild(targetEl);

    const right = document.createElement('span');
    right.className = 'coach-compact-right';
    if (evoTag) right.appendChild(evoTag);
    const useEl = document.createElement('span');
    useEl.className = 'coach-use-tag';
    useEl.textContent = 'Usar';
    right.appendChild(useEl);

    mainRow.appendChild(left);
    mainRow.appendChild(right);

    const subRow = document.createElement('div');
    subRow.className = 'coach-compact-sub';
    const cue = getCompactCoachCue(suggestion, last, prefs.kgStep);
    let refText = '';
    if (last) {
      const shortDate = formatShortDate(last.date);
      refText = last.kg > 0
        ? `Última (${shortDate}): ${formatPtNumber(last.kg)} kg × ${last.reps}`
        : `Última (${shortDate}): ${last.reps} reps`;
    } else if (doneSets.length > 0) {
      const prev = doneSets[doneSets.length - 1];
      refText = prev.kg > 0
        ? `Anterior hoje: ${formatPtNumber(prev.kg)} kg × ${prev.reps}`
        : `Anterior hoje: ${prev.reps} reps`;
    }
    const subText = [refText, cue].filter(Boolean).join(' · ');
    subRow.textContent = subText;

    card.setAttribute(
      'aria-label',
      `Coach: Meta ${suggestion.targetLabel}. ${subText}. Toque para aplicar.`
    );

    card.appendChild(mainRow);
    if (subText) card.appendChild(subRow);
    card.classList.remove('hidden');
    return;
  }

  // Estados 1 e 3: apenas uma linha enxuta sem caixa do Coach
  card.replaceChildren();
  card.classList.add('hidden');
  lastPerfRow.classList.remove('hidden');

  if (last) {
    // Estado 3: com histórico + Coach desligado (ou sem faixa numérica)
    const shortDate = formatShortDate(last.date);
    const kgText = formatPtNumber(last.kg);
    lastPerfEl.className = 'last-perf';
    lastPerfEl.textContent = last.kg > 0
      ? `Última (${shortDate}): ${kgText} kg × ${last.reps}`
      : `Última (${shortDate}): ${last.reps} reps`;
    lastPerfEl.disabled = false;
    lastPerfEl.title = 'Toque para copiar carga e repetições';
    lastPerfEl.setAttribute(
      'aria-label',
      last.kg > 0
        ? `Última vez em ${last.date}: ${kgText} kg por ${last.reps} repetições. Toque para copiar.`
        : `Última vez em ${last.date}: ${last.reps} repetições. Toque para copiar.`
    );
  } else {
    // Estado 1: primeira vez (sem histórico)
    lastPerfEl.className = 'last-perf is-first';
    lastPerfEl.textContent = (prefs.coachEnabled && suggestion?.range?.max)
      ? `1ª vez · mire ${suggestion.range.max} reps (1–2 na reserva)`
      : 'Primeiro registro deste exercício';
    lastPerfEl.disabled = true;
    lastPerfEl.removeAttribute('title');
    lastPerfEl.removeAttribute('aria-label');
  }
}

function syncLiveEvolution() {
  const tag = document.getElementById('liveEvolutionTag');
  if (!tag) return;
  const ex = currentDay?.exercises?.[exIndex];
  const kg = roundKg(parseDecimal(document.getElementById('inputKg').value));
  const reps = Math.max(0, parseInt(String(document.getElementById('inputReps').value).replace(',', '.'), 10) || 0);

  if (ex && !ex.isWarmup && reps > 0) {
    const pr = isNewExercisePR(getHistory(), ex.key || ex.name, kg, reps);
    if (pr) {
      tag.textContent = pr.label;
      tag.classList.add('pr-badge');
      tag.classList.remove('hidden');
      return;
    }
  }

  tag.classList.remove('pr-badge');
  if (!currentLastPerf) {
    tag.textContent = '';
    tag.classList.add('hidden');
    return;
  }
  const evo = computeExerciseEvolution(
    [{ kg, reps }],
    [{ kg: currentLastPerf.kg, reps: currentLastPerf.reps }]
  );
  if (evo) {
    tag.textContent = evo.label;
    tag.classList.remove('hidden');
  } else {
    tag.textContent = '';
    tag.classList.add('hidden');
  }
}

function triggerSetPillPulse(pillIdx) {
  if (pillIdx < 0) return;
  const pills = document.getElementById('setPills').children;
  const pill = pills[pillIdx];
  if (!pill) return;
  pill.classList.remove('just-done');
  void pill.offsetWidth;
  pill.classList.add('just-done');
}

function renderExercise({ animateSwitch = false, pulseSetIdx = -1 } = {}) {
  const ex = currentDay.exercises[exIndex];
  const doneSets = completedSetsMap[exIndex] || [];
  const setNum = doneSets.length + 1;
  const isComplete = doneSets.length >= ex.sets;

  const prog = getWorkoutProgress(currentDay.exercises, completedSetsMap);
  document.getElementById('progressFill').style.width = `${prog.pct}%`;
  document.getElementById('dayTitleSmall').textContent = `${currentDay.title.split('(')[0].trim()} • ${prog.done}/${prog.total} séries`;
  document.getElementById('exerciseCounter').textContent = `Ex. ${exIndex + 1}/${currentDay.exercises.length}`;

  const badges = document.getElementById('exerciseBadges');
  badges.replaceChildren();

  const makeBadge = (text, cls) => {
    const sp = document.createElement('span');
    sp.className = 'badge' + (cls ? ` ${cls}` : '');
    sp.textContent = text;
    return sp;
  };

  const exCard = document.getElementById('exerciseCard');
  exCard.classList.remove('state-superset', 'state-failure', 'state-done');
  if (isComplete) exCard.classList.add('state-done');
  else if (ex.isFailure) exCard.classList.add('state-failure');
  else if (ex.supersetGroup) exCard.classList.add('state-superset');

  if (animateSwitch) {
    exCard.classList.remove('ex-switching');
    void exCard.offsetWidth;
    exCard.classList.add('ex-switching');
  }

  if (ex.isWarmup) badges.appendChild(makeBadge('Aquecimento', 'warmup'));
  if (ex.supersetGroup) badges.appendChild(makeBadge(`Superset ${ex.supersetGroup}`, 'superset'));
  if (isComplete) badges.appendChild(makeBadge('Concluído', 'done'));
  badges.classList.toggle('hidden', badges.children.length === 0);

  const demoBtnEl = document.getElementById('btnExerciseDemo');
  if (demoBtnEl) {
    demoBtnEl.classList.toggle('hidden', !matchExerciseMedia(ex.name));
  }

  document.getElementById('exerciseName').textContent = ex.name;
  const noteEl = document.getElementById('exerciseNote');
  const noteText = ex.notes || (ex.isFailure ? 'Falha / intensidade' : '');
  noteEl.textContent = noteText;
  noteEl.classList.toggle('is-failure', Boolean(ex.isFailure));
  noteEl.classList.toggle('hidden', !noteText);

  const pillsEl = document.getElementById('setPills');
  pillsEl.replaceChildren();
  const pillCount = Math.max(ex.sets, doneSets.length);
  for (let i = 0; i < pillCount; i++) {
    const pill = document.createElement('span');
    pill.className = 'set-pill';
    if (i < doneSets.length) pill.classList.add('done');
    else if (i === doneSets.length) pill.classList.add('current');
    if (i === pulseSetIdx) pill.classList.add('just-done');
    pillsEl.appendChild(pill);
  }

  const shownRest = ex.supersetGroup ? getGroupRestSeconds(currentDay.exercises, ex.supersetGroup) : ex.restSeconds;
  const restLabel = ex.supersetGroup
    ? (shownRest ? `Descanso ${shownRest}s/volta` : 'Direto')
    : (shownRest ? `Descanso ${shownRest}s` : 'Direto');
  document.getElementById('exerciseMetaLine').textContent = `Alvo ${formatTargetRepsLabel(ex.reps)} · ${restLabel}`;

  // Contexto claro do próximo passo no superset
  const ssHintEl = document.getElementById('supersetHint');
  if (ex.supersetGroup && !isComplete) {
    const preview = getNextStep(currentDay.exercises, {
      ...completedSetsMap,
      [exIndex]: [...doneSets, { kg: 0, reps: 0 }]
    }, exIndex);
    if (preview.nextIdx >= 0 && preview.nextIdx !== exIndex) {
      const nextEx = currentDay.exercises[preview.nextIdx];
      ssHintEl.textContent = preview.restSeconds > 0
        ? `Após esta série: descanso de ${preview.restSeconds}s → ${nextEx.order} ${nextEx.name}`
        : `Após esta série: direto para ${nextEx.order} ${nextEx.name} (sem descanso)`;
    } else if (preview.nextIdx === exIndex) {
      ssHintEl.textContent = `Bloco desigual: próximo é mais uma série de ${ex.order} após ${preview.restSeconds}s`;
    } else {
      ssHintEl.textContent = 'Última série do bloco e do treino!';
    }
    ssHintEl.classList.remove('hidden');
  } else {
    ssHintEl.classList.add('hidden');
  }

  currentLastPerf = getLastPerformance(ex.name, setNum);

  const sessionSetsEl = document.getElementById('sessionSets');
  sessionSetsEl.replaceChildren();
  if (doneSets.length) {
    const lbl = document.createElement('span');
    lbl.className = 'session-sets-label';
    lbl.textContent = 'Hoje';
    sessionSetsEl.appendChild(lbl);

    doneSets.forEach((s, i) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'session-set-chip';
      const kgText = formatPtNumber(s.kg);
      chip.textContent = `S${i + 1} · ${kgText}kg×${s.reps}`;
      chip.setAttribute('aria-label', `Editar série ${i + 1}: ${kgText} kg por ${s.reps} reps`);
      chip.addEventListener('click', () => openEditSetSheet(exIndex, i));
      sessionSetsEl.appendChild(chip);
    });
    sessionSetsEl.classList.remove('hidden');
  } else {
    sessionSetsEl.classList.add('hidden');
  }

  document.getElementById('btnCompleteSet').textContent = isComplete
    ? `Adicionar série extra (${setNum})`
    : `Concluir série (${setNum}/${ex.sets})`;

  document.getElementById('btnUndoSet').disabled = undoStack.length === 0;
  document.getElementById('btnUndoDuringRest').disabled = undoStack.length === 0;
  document.getElementById('btnPrevEx').disabled = exIndex === 0;
  document.getElementById('btnSkipEx').disabled = exIndex >= currentDay.exercises.length - 1;

  resolveDefaultInputs(exIndex);
  renderCoachCard();
  syncLiveEvolution();
  updateTempoBanner();
}

function openExerciseListSheet() {
  if (!currentDay) return;
  const sheet = document.getElementById('exerciseListSheet');
  const listEl = document.getElementById('sheetExerciseList');
  document.getElementById('sheetDayTitle').textContent = currentDay.title.split('(')[0].trim();
  listEl.replaceChildren();

  currentDay.exercises.forEach((ex, idx) => {
    const doneCount = completedSetsMap[idx]?.length || 0;
    const isDone = doneCount >= ex.sets;
    const isPartial = doneCount > 0 && !isDone;
    const isCurrent = idx === exIndex;

    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'sheet-item'
      + (isCurrent ? ' current' : '')
      + (isDone ? ' done' : isPartial ? ' partial' : '');

    const orderEl = document.createElement('span');
    orderEl.className = 'sheet-item-order';
    orderEl.textContent = ex.order;

    const infoEl = document.createElement('div');
    infoEl.className = 'sheet-item-info';

    const nameEl = document.createElement('span');
    nameEl.className = 'sheet-item-name';
    nameEl.textContent = ex.name;

    const subEl = document.createElement('span');
    subEl.className = 'sheet-item-sub';
    const tags = [`${ex.sets}×${ex.reps}`];
    if (ex.supersetGroup) tags.push(`Superset ${ex.supersetGroup}`);
    if (isCurrent) tags.push('Atual');
    subEl.textContent = tags.join(' · ');

    infoEl.appendChild(nameEl);
    infoEl.appendChild(subEl);

    const statusEl = document.createElement('span');
    statusEl.className = 'sheet-item-status';
    statusEl.textContent = isDone ? `${doneCount}/${ex.sets} ✓` : `${doneCount}/${ex.sets}`;

    item.appendChild(orderEl);
    item.appendChild(infoEl);
    item.appendChild(statusEl);

    item.addEventListener('click', () => {
      const switched = idx !== exIndex;
      exIndex = idx;
      saveActiveSession();
      renderExercise({ animateSwitch: switched });
      closeExerciseListSheet();
    });

    listEl.appendChild(item);
  });

  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
}

function closeExerciseListSheet() {
  const sheet = document.getElementById('exerciseListSheet');
  sheet.classList.remove('open');
  sheet.setAttribute('aria-hidden', 'true');
}

function openEditSetSheet(targetExIdx, targetSetIdx) {
  if (!currentDay) return;
  const ex = currentDay.exercises[targetExIdx];
  const setData = completedSetsMap[targetExIdx]?.[targetSetIdx];
  if (!ex || !setData) return;

  editSetTarget = { exIdx: targetExIdx, setIdx: targetSetIdx };
  document.getElementById('editSetKicker').textContent = ex.name;
  document.getElementById('editSetTitle').textContent = `Corrigir série ${targetSetIdx + 1}`;
  document.getElementById('editSetKg').value = String(setData.kg);
  document.getElementById('editSetReps').value = String(setData.reps);

  const sheet = document.getElementById('editSetSheet');
  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
}

function closeEditSetSheet() {
  const sheet = document.getElementById('editSetSheet');
  sheet.classList.remove('open');
  sheet.setAttribute('aria-hidden', 'true');
  editSetTarget = null;
}

function saveEditedSet() {
  if (!editSetTarget) return;
  const list = completedSetsMap[editSetTarget.exIdx];
  if (!Array.isArray(list) || !list[editSetTarget.setIdx]) {
    closeEditSetSheet();
    return;
  }
  const kg = roundKg(parseDecimal(document.getElementById('editSetKg').value));
  const reps = Math.max(1, parseInt(String(document.getElementById('editSetReps').value).replace(',', '.'), 10) || 1);
  list[editSetTarget.setIdx] = { kg, reps };
  saveActiveSession();
  closeEditSetSheet();
  renderExercise();
}

function syncDemoUi() {
  const viewport = document.getElementById('demoViewport');
  const badge = document.getElementById('demoPhaseBadge');
  const playBtn = document.getElementById('btnDemoTogglePlay');
  const viewBtn = document.getElementById('btnDemoToggleView');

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

function openExerciseDemoSheet(ex) {
  const media = matchExerciseMedia(ex?.name);
  if (!media) return;

  document.getElementById('demoMuscles').textContent = media.muscles || 'Execução';
  document.getElementById('demoTitle').textContent = ex.name;

  const img = document.getElementById('demoSpriteImg');
  img.src = media.src;
  img.alt = `Demonstração: ${ex.name}`;

  const noteEl = document.getElementById('demoNote');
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

  const sheet = document.getElementById('exerciseDemoSheet');
  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
}

function closeExerciseDemoSheet() {
  clearInterval(demoTimer);
  demoTimer = null;
  const sheet = document.getElementById('exerciseDemoSheet');
  sheet.classList.remove('open');
  sheet.setAttribute('aria-hidden', 'true');
}

// --- Timer de descanso por timestamp ---

function syncRestOverlay() {
  if (!restEndAt) {
    closeRest(false);
    return;
  }
  const msLeft = restEndAt - Date.now();
  const left = Math.ceil(msLeft / 1000);
  if (left <= 0) {
    const endedAt = restEndAt;
    closeRest(true);
    if (!window.__treinoShouldSuppressRestAlert?.(endedAt)) {
      if (navigator.vibrate) navigator.vibrate([250, 120, 250, 120, 400]);
      playRestDoneBeep();
    }
    return;
  }
  const overlay = document.getElementById('restOverlay');
  document.getElementById('restNextLabel').textContent = restNextLabel;
  const targetEl = document.getElementById('restNextTarget');
  if (targetEl) {
    if (restNextTarget) {
      targetEl.textContent = restNextTarget;
      targetEl.classList.remove('hidden');
    } else {
      targetEl.textContent = '';
      targetEl.classList.add('hidden');
    }
  }
  document.getElementById('restDisplay').textContent = formatTime(left);

  const totalMs = Math.max(1000, (restTotalSeconds || left) * 1000);
  const ratio = Math.min(1, Math.max(0, msLeft / totalMs));
  const ring = document.getElementById('restRingProgress');
  if (ring) {
    ring.style.strokeDasharray = String(REST_RING_CIRCUMFERENCE);
    ring.style.strokeDashoffset = String(REST_RING_CIRCUMFERENCE * (1 - ratio));
  }
  overlay.classList.toggle('ending', left <= 5);
  overlay.classList.add('active');
}

function startRestOverlayLoop() {
  clearInterval(restInterval);
  syncRestOverlay();
  restInterval = setInterval(syncRestOverlay, 250);
}

function openRest(seconds, nextLabel, nextTarget = '') {
  if (!seconds || seconds <= 0) {
    restEndAt = null;
    restTotalSeconds = 0;
    restNextTarget = '';
    saveActiveSession();
    return;
  }
  restTotalSeconds = seconds;
  restEndAt = Date.now() + seconds * 1000;
  restNextLabel = nextLabel;
  restNextTarget = nextTarget;
  saveActiveSession();
  startRestOverlayLoop();
}

function closeRest(clearSaved = true) {
  clearInterval(restInterval);
  restInterval = null;
  const overlay = document.getElementById('restOverlay');
  const wasActive = overlay.classList.contains('active');
  overlay.classList.remove('active', 'ending');
  if (clearSaved) {
    restEndAt = null;
    restTotalSeconds = 0;
    restNextTarget = '';
    saveActiveSession();
  }
  if (wasActive && pendingRestPulseExIdx !== null && pendingRestPulseExIdx === exIndex) {
    const idxToPulse = pendingRestPulseSetIdx;
    pendingRestPulseExIdx = null;
    pendingRestPulseSetIdx = null;
    triggerSetPillPulse(idxToPulse);
  }
}

// --- Ações de treino ---

function completeSet() {
  unlockAudio();
  const prevExIdx = exIndex;
  const kg = roundKg(parseDecimal(document.getElementById('inputKg').value));
  const reps = Math.max(0, parseInt(String(document.getElementById('inputReps').value).replace(',', '.'), 10) || 0);

  if (!completedSetsMap[exIndex]) completedSetsMap[exIndex] = [];
  completedSetsMap[exIndex].push({ kg, reps });
  const completedSetIdx = completedSetsMap[exIndex].length - 1;
  undoStack.push({ exIdx: exIndex, prevExIdx });

  const step = getNextStep(currentDay.exercises, completedSetsMap, exIndex);
  if (step.nextIdx === -1) {
    finishWorkout();
    return;
  }

  exIndex = step.nextIdx;
  const switched = step.nextIdx !== prevExIdx;
  const nextEx = currentDay.exercises[exIndex];
  const nextSetNum = getCurrentSetNumber(exIndex);
  renderExercise({ animateSwitch: switched, pulseSetIdx: switched ? -1 : completedSetIdx });

  const label = `Próxima: ${nextEx.order} ${nextEx.name} (S${nextSetNum}/${nextEx.sets})`;
  if (step.restSeconds > 0) {
    const coachNext = prefs.coachEnabled
      ? getCoachSuggestion({
        exercise: nextEx,
        history: getHistory(),
        todaySets: completedSetsMap[exIndex] || [],
        kgStep: prefs.kgStep
      })
      : null;

    let targetText;
    if (coachNext && coachNext.actionable) {
      targetText = `Coach: ${coachNext.targetLabel} (${coachNext.badge})`;
    } else {
      const nextKg = roundKg(parseDecimal(document.getElementById('inputKg').value));
      const nextReps = Math.max(1, parseInt(String(document.getElementById('inputReps').value).replace(',', '.'), 10) || parseTargetReps(nextEx.reps));
      targetText = nextKg > 0
        ? `Sugerido: ${formatPtNumber(nextKg)} kg × ${nextReps} reps`
        : `Alvo: ${nextEx.reps} reps`;
    }
    if (!switched) {
      pendingRestPulseExIdx = exIndex;
      pendingRestPulseSetIdx = completedSetIdx;
    } else {
      pendingRestPulseExIdx = null;
      pendingRestPulseSetIdx = null;
    }
    openRest(step.restSeconds, label, targetText);
  } else {
    pendingRestPulseExIdx = null;
    pendingRestPulseSetIdx = null;
    restEndAt = null;
    saveActiveSession();
  }
}

function undoLastSet() {
  if (!undoStack.length) return;
  const last = undoStack.pop();
  const list = completedSetsMap[last.exIdx];
  if (Array.isArray(list) && list.length) {
    list.pop();
    if (!list.length) delete completedSetsMap[last.exIdx];
  }
  closeRest(true);
  exIndex = last.prevExIdx;
  saveActiveSession();
  renderExercise();
}

function computeSessionStats(entry) {
  let totalSets = 0;
  let totalVolume = 0;
  (entry.entries || []).forEach((item) => {
    (item.sets || []).forEach((s) => {
      totalSets++;
      totalVolume += (Number(s.kg) || 0) * (Number(s.reps) || 0);
    });
  });
  return { totalSets, totalVolume };
}

function renderSummary(entry, isHistorical = false, historyIndex = null) {
  lastSummaryState = { entry, isHistorical, historyIndex };
  const { totalSets, totalVolume } = computeSessionStats(entry);
  const shortTitle = String(entry.dayTitle || 'Treino').split('(')[0].trim();
  const hist = getHistory();
  const resolvedIdx = historyIndex !== null ? historyIndex : hist.length - 1;
  const sessionPRs = computeSessionPRs(hist, resolvedIdx);

  document.getElementById('sumKicker').textContent = isHistorical
    ? 'Histórico local'
    : 'Sessão salva no perfil local';
  document.getElementById('sumTitle').textContent = shortTitle;
  document.getElementById('sumSubtitle').textContent =
    `${entry.date} · ${(entry.entries || []).length} exercício(s) registrado(s)`;

  document.getElementById('sumDuration').textContent = `${entry.durationMin || 1} min`;
  document.getElementById('sumSets').textContent = String(totalSets);
  document.getElementById('sumVolume').textContent = `${Math.round(totalVolume).toLocaleString('pt-BR')} kg`;

  const listEl = document.getElementById('summaryExercisesList');
  listEl.replaceChildren();

  (entry.entries || []).forEach((item) => {
    const sets = item.sets || [];
    const exVol = sets.reduce((acc, s) => acc + (Number(s.kg) || 0) * (Number(s.reps) || 0), 0);
    const exKey = item.exerciseKey || normalizeKey(item.exercise);
    const pr = sessionPRs[exKey] || null;
    const prev = getPreviousExerciseSets(item.exercise, historyIndex);
    const evo = prev ? computeExerciseEvolution(sets, prev.sets) : null;

    const card = document.createElement('div');
    card.className = 'summary-ex-card clickable';
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `Ver progresso de ${item.exercise}`);

    const openDetail = () => {
      progressController.openExerciseDetail({
        exerciseKey: exKey,
        exerciseName: item.exercise,
        origin: 'summary',
        activeWorkoutContext: null,
        fromOverview: false
      });
    };
    card.addEventListener('click', openDetail);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDetail();
      }
    });

    const head = document.createElement('div');
    head.className = 'summary-ex-head';

    const nameEl = document.createElement('span');
    nameEl.className = 'summary-ex-name';
    nameEl.textContent = item.exercise;

    const rightEl = document.createElement('div');
    rightEl.className = 'summary-ex-right';

    if (pr) {
      const prEl = document.createElement('span');
      prEl.className = 'evo-tag pr-badge';
      prEl.textContent = pr.badgeLabel;
      rightEl.appendChild(prEl);
    } else if (evo) {
      const evoEl = document.createElement('span');
      evoEl.className = 'evo-tag';
      evoEl.textContent = evo.label;
      evoEl.setAttribute('aria-label', `Evolução em relação ao treino anterior: ${evo.label}`);
      rightEl.appendChild(evoEl);
    }

    const volEl = document.createElement('span');
    volEl.className = 'summary-ex-vol';
    volEl.textContent = `${Math.round(exVol).toLocaleString('pt-BR')} kg`;
    rightEl.appendChild(volEl);

    const chevEl = document.createElement('span');
    chevEl.className = 'summary-ex-chevron';
    chevEl.setAttribute('aria-hidden', 'true');
    chevEl.textContent = '›';
    rightEl.appendChild(chevEl);

    head.appendChild(nameEl);
    head.appendChild(rightEl);

    const chips = document.createElement('div');
    chips.className = 'summary-set-chips';
    sets.forEach((s, idx) => {
      const chip = document.createElement('span');
      chip.className = 'summary-set-chip';
      chip.textContent = `S${idx + 1} · ${s.kg}kg×${s.reps}`;
      chips.appendChild(chip);
    });

    card.appendChild(head);
    card.appendChild(chips);
    listEl.appendChild(card);
  });

  // Seção "Coach · próximo treino" para a sessão mais recente
  const coachSec = document.getElementById('summaryCoachSection');
  const coachList = document.getElementById('summaryCoachList');
  if (coachSec && coachList) {
    coachList.replaceChildren();
    const isLatest = !isHistorical || resolvedIdx === hist.length - 1;
    const planItems = (prefs.coachEnabled && isLatest)
      ? getNextWorkoutCoachPlan(entry, hist, {
        plans: loadSavedPlans(),
        kgStep: prefs.kgStep,
        includeWarmup: Boolean(prefs.includeWarmup)
      })
      : [];

    if (planItems.length) {
      planItems.forEach(({ exercise, suggestion }) => {
        const item = document.createElement('div');
        item.className = 'summary-coach-item';

        const info = document.createElement('div');
        info.className = 'summary-coach-info';
        const n = document.createElement('span');
        n.className = 'summary-coach-name';
        n.textContent = exercise;
        const b = document.createElement('span');
        b.className = 'summary-coach-badge';
        b.textContent = suggestion.badge;
        info.appendChild(n);
        info.appendChild(b);

        const t = document.createElement('span');
        t.className = 'summary-coach-target';
        t.textContent = suggestion.targetLabel;

        item.appendChild(info);
        item.appendChild(t);
        coachList.appendChild(item);
      });
      coachSec.classList.remove('hidden');
    } else {
      coachSec.classList.add('hidden');
    }
  }

  document.getElementById('btnBackToPlan').classList.toggle('hidden', !currentPlan);
  showView('view-summary');
}

function openHistorySheet() {
  const sheet = document.getElementById('historySheet');
  const listEl = document.getElementById('historyList');
  const hist = getHistory();
  listEl.replaceChildren();

  for (let i = hist.length - 1; i >= 0; i--) {
    const entry = hist[i];
    const { totalSets, totalVolume } = computeSessionStats(entry);
    const shortTitle = String(entry.dayTitle || 'Treino').split('(')[0].trim();

    const row = document.createElement('div');
    row.className = 'history-row';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-item';

    const info = document.createElement('div');
    info.className = 'history-item-info';

    const title = document.createElement('span');
    title.className = 'history-item-title';
    title.textContent = shortTitle;

    const meta = document.createElement('span');
    meta.className = 'history-item-meta';
    meta.textContent = `${entry.date} · ${entry.durationMin || 1} min · ${totalSets} sér`;

    info.appendChild(title);
    info.appendChild(meta);

    const vol = document.createElement('span');
    vol.className = 'history-item-vol';
    vol.textContent = `${Math.round(totalVolume).toLocaleString('pt-BR')} kg`;

    btn.appendChild(info);
    btn.appendChild(vol);
    btn.addEventListener('click', () => {
      closeHistorySheet();
      renderSummary(entry, true, i);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'history-delete';
    delBtn.setAttribute('aria-label', `Excluir sessão de ${entry.date}`);
    delBtn.title = 'Excluir sessão';
    delBtn.appendChild(createSvgIcon(['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6'], 'icon sm'));
    delBtn.addEventListener('click', () => {
      if (!confirm(`Excluir a sessão "${shortTitle}" de ${entry.date}?`)) return;
      const remaining = deleteHistoryEntry(i);
      refreshHomeHistorySection();
      if (remaining.length > 0) {
        openHistorySheet();
      } else {
        closeHistorySheet();
      }
    });

    row.appendChild(btn);
    row.appendChild(delBtn);
    listEl.appendChild(row);
  }

  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
}

function closeHistorySheet() {
  const sheet = document.getElementById('historySheet');
  sheet.classList.remove('open');
  sheet.setAttribute('aria-hidden', 'true');
}

function finishWorkout() {
  let totalSets = 0;
  let totalVolume = 0;
  const entries = [];

  currentDay.exercises.forEach((ex, idx) => {
    const sets = completedSetsMap[idx] || [];
    if (!sets.length) return;
    const item = { exercise: ex.name, exerciseKey: ex.key || normalizeKey(ex.name), sets };
    if (!ex.isWarmup) {
      item.targetReps = ex.reps;
      item.plannedSets = ex.originalSets || ex.sets;
    }
    entries.push(item);
    sets.forEach(s => {
      totalSets++;
      totalVolume += s.kg * s.reps;
    });
  });

  if (totalSets === 0) {
    if (confirm('Nenhuma série foi registrada ainda. Deseja sair sem salvar?')) {
      clearInterval(workoutTimerInterval);
      closeRest(false);
      releaseWakeLock();
      clearActiveSession();
      if (currentPlan) renderPlan();
      else renderHome();
    }
    return;
  }

  clearInterval(workoutTimerInterval);
  closeRest(false);
  releaseWakeLock();
  clearActiveSession();

  const durationMin = Math.max(1, Math.round((Date.now() - workoutStartTime) / 60000));
  const today = getLocalDateString();
  const sessionEntry = {
    date: today,
    dayId: currentDay.id,
    dayTitle: currentDay.title,
    durationMin,
    totalSets,
    totalVolume: Math.round(totalVolume),
    entries
  };

  saveHistoryEntry(sessionEntry);
  renderSummary(sessionEntry, false, getHistory().length - 1);
}

// --- Backup JSON ---

function exportHistoryJson() {
  const data = JSON.stringify(getHistory(), null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `treino-md-historico-${getLocalDateString()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  document.getElementById('backupStatus').textContent = 'Backup exportado.';
}

function importHistoryJson(file) {
  const status = document.getElementById('backupStatus');
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = validateHistoryImport(reader.result);
      replaceHistory(parsed);
      status.textContent = `${parsed.length} sessão(ões) importada(s).`;
      renderHome();
    } catch (err) {
      status.textContent = `Erro ao importar JSON: ${err.message}`;
    }
  };
  reader.onerror = () => {
    status.textContent = 'Não foi possível ler o arquivo JSON selecionado.';
  };
  reader.readAsText(file);
}

// --- Eventos ---

document.getElementById('btnCompleteSet').addEventListener('click', completeSet);
document.getElementById('btnUndoSet').addEventListener('click', undoLastSet);
document.getElementById('btnUndoDuringRest').addEventListener('click', undoLastSet);

function bindRepeatableButton(btn, onStep) {
  let delayTimer = null;
  let repeatTimer = null;
  let didPointerDown = false;

  const stop = () => {
    clearTimeout(delayTimer);
    clearInterval(repeatTimer);
    delayTimer = null;
    repeatTimer = null;
  };

  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    didPointerDown = true;
    onStep();
    stop();
    delayTimer = setTimeout(() => {
      repeatTimer = setInterval(onStep, 90);
    }, 360);
  });

  ['pointerup', 'pointercancel', 'pointerleave', 'blur'].forEach((evt) => {
    btn.addEventListener(evt, stop);
  });

  btn.addEventListener('click', () => {
    if (didPointerDown) {
      didPointerDown = false;
      return;
    }
    onStep();
  });
}

function bindFastNumericInput(inputEl, { onEnter, onBlurFormat, onInputChange } = {}) {
  inputEl.addEventListener('focus', () => {
    setTimeout(() => {
      try { inputEl.select(); } catch {}
    }, 0);
  });

  inputEl.addEventListener('mouseup', (e) => {
    if (document.activeElement === inputEl) e.preventDefault();
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && onEnter) {
      e.preventDefault();
      onEnter();
    }
  });

  inputEl.addEventListener('blur', () => {
    if (onBlurFormat) onBlurFormat();
    if (onInputChange) onInputChange();
  });

  if (onInputChange) {
    inputEl.addEventListener('input', onInputChange);
  }
}

const inputKgEl = document.getElementById('inputKg');
const inputRepsEl = document.getElementById('inputReps');

bindRepeatableButton(document.getElementById('btnKgMinus'), () => {
  inputKgEl.value = String(roundKg(parseDecimal(inputKgEl.value) - prefs.kgStep));
  syncLiveEvolution();
});
bindRepeatableButton(document.getElementById('btnKgPlus'), () => {
  inputKgEl.value = String(roundKg(parseDecimal(inputKgEl.value) + prefs.kgStep));
  syncLiveEvolution();
});
bindRepeatableButton(document.getElementById('btnRepsMinus'), () => {
  const val = parseInt(String(inputRepsEl.value).replace(',', '.'), 10) || 1;
  inputRepsEl.value = String(Math.max(1, val - 1));
  syncLiveEvolution();
});
bindRepeatableButton(document.getElementById('btnRepsPlus'), () => {
  const val = parseInt(String(inputRepsEl.value).replace(',', '.'), 10) || 0;
  inputRepsEl.value = String(val + 1);
  syncLiveEvolution();
});

bindFastNumericInput(inputKgEl, {
  onEnter: () => inputRepsEl.focus(),
  onBlurFormat: () => { inputKgEl.value = String(roundKg(parseDecimal(inputKgEl.value))); },
  onInputChange: syncLiveEvolution
});
bindFastNumericInput(inputRepsEl, {
  onEnter: () => inputRepsEl.blur(),
  onBlurFormat: () => {
    inputRepsEl.value = String(Math.max(1, parseInt(String(inputRepsEl.value).replace(',', '.'), 10) || 1));
  },
  onInputChange: syncLiveEvolution
});

document.getElementById('lastPerformance').addEventListener('click', () => {
  if (!currentLastPerf) return;
  inputKgEl.value = String(currentLastPerf.kg);
  inputRepsEl.value = String(currentLastPerf.reps);
  syncLiveEvolution();
  flashInputs([inputKgEl, inputRepsEl]);
});

document.getElementById('coachCard').addEventListener('click', () => {
  applyCoachSuggestion(currentCoachSuggestion);
});

document.getElementById('btnOpenProgress').addEventListener('click', () => {
  progressController.openOverview({ origin: 'home' });
});

document.getElementById('btnExerciseProgress').addEventListener('click', () => {
  if (!currentDay) return;
  const ex = currentDay.exercises[exIndex];
  progressController.openExerciseDetail({
    exerciseKey: ex.key || normalizeKey(ex.name),
    exerciseName: ex.name,
    origin: 'workout',
    activeWorkoutContext: {
      exercise: ex,
      todaySets: completedSetsMap[exIndex] || []
    },
    fromOverview: false
  });
});

const editKgEl = document.getElementById('editSetKg');
const editRepsEl = document.getElementById('editSetReps');

bindRepeatableButton(document.getElementById('btnEditKgMinus'), () => {
  editKgEl.value = String(roundKg(parseDecimal(editKgEl.value) - prefs.kgStep));
});
bindRepeatableButton(document.getElementById('btnEditKgPlus'), () => {
  editKgEl.value = String(roundKg(parseDecimal(editKgEl.value) + prefs.kgStep));
});
bindRepeatableButton(document.getElementById('btnEditRepsMinus'), () => {
  const val = parseInt(String(editRepsEl.value).replace(',', '.'), 10) || 1;
  editRepsEl.value = String(Math.max(1, val - 1));
});
bindRepeatableButton(document.getElementById('btnEditRepsPlus'), () => {
  const val = parseInt(String(editRepsEl.value).replace(',', '.'), 10) || 0;
  editRepsEl.value = String(val + 1);
});

bindFastNumericInput(editKgEl, {
  onEnter: () => editRepsEl.focus(),
  onBlurFormat: () => { editKgEl.value = String(roundKg(parseDecimal(editKgEl.value))); }
});
bindFastNumericInput(editRepsEl, {
  onEnter: () => saveEditedSet(),
  onBlurFormat: () => {
    editRepsEl.value = String(Math.max(1, parseInt(String(editRepsEl.value).replace(',', '.'), 10) || 1));
  }
});

document.getElementById('btnCloseEditSet').addEventListener('click', closeEditSetSheet);
document.getElementById('btnSaveEditSet').addEventListener('click', saveEditedSet);
document.getElementById('editSetSheet').addEventListener('click', (e) => {
  if (e.target.id === 'editSetSheet') closeEditSetSheet();
});

document.getElementById('btnExerciseDemo').addEventListener('click', () => {
  if (!currentDay) return;
  openExerciseDemoSheet(currentDay.exercises[exIndex]);
});
document.getElementById('btnCloseExerciseDemo').addEventListener('click', closeExerciseDemoSheet);
document.getElementById('exerciseDemoSheet').addEventListener('click', (e) => {
  if (e.target.id === 'exerciseDemoSheet') closeExerciseDemoSheet();
});
document.getElementById('btnDemoTogglePlay').addEventListener('click', () => {
  if (demoShowFull) return;
  demoPlaying = !demoPlaying;
  if (!demoPlaying) demoContractPhase = true;
  syncDemoUi();
});
document.getElementById('btnDemoToggleView').addEventListener('click', () => {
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

document.getElementById('btnStepCycle').addEventListener('click', () => {
  const curIdx = KG_STEPS.indexOf(Number(prefs.kgStep));
  const nextIdx = curIdx >= 0 ? (curIdx + 1) % KG_STEPS.length : 0;
  prefs.kgStep = KG_STEPS[nextIdx];
  savePrefs(prefs);
  updateStepChips();
  renderCoachCard();
  syncLiveEvolution();
});

document.getElementById('btnSkipRest').addEventListener('click', () => closeRest(true));
document.getElementById('btnSubRest').addEventListener('click', () => {
  if (!restEndAt) return;
  restEndAt -= 15000;
  if (restEndAt <= Date.now()) {
    closeRest(true);
    return;
  }
  saveActiveSession();
  syncRestOverlay();
});
document.getElementById('btnAddRest').addEventListener('click', () => {
  if (!restEndAt) return;
  restEndAt += 15000;
  restTotalSeconds = Math.max(restTotalSeconds + 15, Math.ceil((restEndAt - Date.now()) / 1000));
  saveActiveSession();
  syncRestOverlay();
});

document.getElementById('btnOpenExerciseList').addEventListener('click', openExerciseListSheet);
document.getElementById('btnCloseExerciseList').addEventListener('click', closeExerciseListSheet);
document.getElementById('exerciseListSheet').addEventListener('click', (e) => {
  if (e.target.id === 'exerciseListSheet') closeExerciseListSheet();
});

document.getElementById('btnPrevEx').addEventListener('click', () => {
  if (exIndex > 0) {
    exIndex--;
    saveActiveSession();
    renderExercise({ animateSwitch: true });
  }
});
document.getElementById('btnSkipEx').addEventListener('click', () => {
  if (exIndex < currentDay.exercises.length - 1) {
    exIndex++;
    saveActiveSession();
    renderExercise({ animateSwitch: true });
  }
});

document.getElementById('btnFinishEarly').addEventListener('click', () => {
  const prog = getWorkoutProgress(currentDay.exercises, completedSetsMap);
  if (prog.done === 0) {
    finishWorkout();
    return;
  }
  if (confirm(`Finalizar treino agora com ${prog.done}/${prog.total} séries?`)) {
    finishWorkout();
  }
});

document.getElementById('btnExitWorkout').addEventListener('click', () => {
  const prog = getWorkoutProgress(currentDay.exercises, completedSetsMap);
  const goBack = () => (currentPlan ? renderPlan() : renderHome());
  if (prog.done === 0) {
    if (confirm('Sair deste treino?')) {
      clearInterval(workoutTimerInterval);
      closeRest(false);
      releaseWakeLock();
      clearActiveSession();
      goBack();
    }
    return;
  }
  if (confirm('Sair agora? Seu treino ficará salvo para continuar depois.')) {
    clearInterval(workoutTimerInterval);
    closeRest(false);
    releaseWakeLock();
    saveActiveSession();
    goBack();
  }
});

function discardActiveSession() {
  if (confirm('Descartar o treino em andamento sem salvar?')) {
    clearActiveSession();
    if (!document.getElementById('view-plan').classList.contains('hidden')) {
      renderPlan();
    } else {
      renderHome();
    }
  }
}

document.getElementById('btnResumeWorkout').addEventListener('click', resumeWorkout);
document.getElementById('btnDiscardSession').addEventListener('click', discardActiveSession);
document.getElementById('btnPlanResumeWorkout').addEventListener('click', resumeWorkout);
document.getElementById('btnPlanDiscardSession').addEventListener('click', discardActiveSession);
document.getElementById('btnBackHome').addEventListener('click', renderHome);
document.getElementById('btnEditPlan').addEventListener('click', () => {
  const planToEdit = currentPlan;
  renderHome();
  openPasteArea(planToEdit ? planToEdit.name : '', planToEdit ? planToEdit.md : '');
});

document.getElementById('btnSoundQuick').addEventListener('click', () => {
  unlockAudio();
  prefs.soundEnabled = !prefs.soundEnabled;
  savePrefs(prefs);
  updateSoundButtons();
  if (prefs.soundEnabled) playRestDoneBeep(true);
});

document.getElementById('toggleSound').addEventListener('change', (e) => {
  unlockAudio();
  prefs.soundEnabled = e.target.checked;
  savePrefs(prefs);
  updateSoundButtons();
  if (prefs.soundEnabled) playRestDoneBeep(true);
});

document.getElementById('btnTestSound').addEventListener('click', () => {
  unlockAudio();
  playRestDoneBeep(true);
});

document.getElementById('toggleWarmup').addEventListener('change', (e) => {
  prefs.includeWarmup = e.target.checked;
  savePrefs(prefs);
  renderHome();
});

document.getElementById('toggleCoach').addEventListener('change', (e) => {
  prefs.coachEnabled = e.target.checked;
  savePrefs(prefs);
  if (currentDay && !document.getElementById('view-workout').classList.contains('hidden')) {
    renderCoachCard();
    syncLiveEvolution();
  }
});

document.getElementById('toggleLargeText').addEventListener('change', (e) => {
  prefs.largeText = e.target.checked;
  savePrefs(prefs);
  applyFontScale();
});

document.getElementById('btnExportHistory').addEventListener('click', exportHistoryJson);
document.getElementById('historyFileInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) importHistoryJson(file);
  e.target.value = '';
});

async function copyTextWithFallback(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.focus();
    helper.select();
    const ok = document.execCommand('copy');
    helper.remove();
    return ok;
  } catch {
    return false;
  }
}

document.getElementById('btnCopyTemplate').addEventListener('click', async () => {
  const btn = document.getElementById('btnCopyTemplate');
  const ok = await copyTextWithFallback(TEMPLATE_MD);
  btn.textContent = ok ? 'Modelo copiado!' : 'Falha ao copiar';
  setTimeout(() => { btn.textContent = 'Copiar modelo'; }, 1800);
});

document.getElementById('btnBackToPlan').addEventListener('click', () => {
  if (currentPlan) renderPlan();
  else renderHome();
});
document.getElementById('btnGoHome').addEventListener('click', renderHome);
document.getElementById('btnOpenHistory').addEventListener('click', openHistorySheet);
document.getElementById('btnCloseHistory').addEventListener('click', closeHistorySheet);
document.getElementById('historySheet').addEventListener('click', (e) => {
  if (e.target.id === 'historySheet') closeHistorySheet();
});

const tempoController = initTempoSheet({
  getPrefs: () => prefs,
  onPrefsChange: (patch) => {
    Object.assign(prefs, patch);
    savePrefs(prefs);
  },
  hasActiveSession: () => Boolean(loadActiveSession()),
  onStartWorkout: (adaptedDay) => startWorkout(adaptedDay)
});

const progressController = initProgressView({
  getHistory,
  getPlans: loadSavedPlans,
  getPrefs: () => prefs,
  onReturnToOrigin: (origin) => {
    if (origin === 'workout' && currentDay) {
      showView('view-workout');
      renderCoachCard();
      syncLiveEvolution();
      updateTempoBanner();
      return;
    }
    if (origin === 'summary' && lastSummaryState) {
      renderSummary(lastSummaryState.entry, lastSummaryState.isHistorical, lastSummaryState.historyIndex);
      return;
    }
    renderHome();
  },
  onApplyCoachToWorkout: (suggestion) => {
    showView('view-workout');
    applyCoachSuggestion(suggestion);
    renderCoachCard();
  }
});

function handleBackAction({ fromKey = false } = {}) {
  if (document.getElementById('exerciseDemoSheet').classList.contains('open')) {
    closeExerciseDemoSheet();
    return true;
  }
  if (document.getElementById('editSetSheet').classList.contains('open')) {
    closeEditSetSheet();
    return true;
  }
  if (tempoController.isOpen()) {
    tempoController.close();
    return true;
  }
  if (document.getElementById('exerciseListSheet').classList.contains('open')) {
    closeExerciseListSheet();
    return true;
  }
  if (document.getElementById('historySheet').classList.contains('open')) {
    closeHistorySheet();
    return true;
  }
  if (progressController.isVisible()) {
    return progressController.handleBack();
  }
  if (fromKey) return false;

  if (document.getElementById('restOverlay').classList.contains('active')) {
    closeRest(true);
    return true;
  }
  if (!document.getElementById('view-workout').classList.contains('hidden')) {
    document.getElementById('btnExitWorkout').click();
    return true;
  }
  if (!document.getElementById('view-summary').classList.contains('hidden')) {
    if (lastSummaryState?.isHistorical) {
      renderHome();
      openHistorySheet();
    } else if (currentPlan) {
      renderPlan();
    } else {
      renderHome();
    }
    return true;
  }
  const homeVisible = !document.getElementById('view-home').classList.contains('hidden');
  const pasteArea = document.getElementById('pasteArea');
  if (homeVisible && pasteArea && !pasteArea.classList.contains('hidden')) {
    pasteArea.classList.add('hidden');
    return true;
  }
  const openDetails = document.querySelector('.view:not(.hidden) details[open]');
  if (openDetails) {
    openDetails.open = false;
    return true;
  }
  if (!document.getElementById('view-plan').classList.contains('hidden')) {
    renderHome();
    return true;
  }
  return false;
}

window.treinoHandleBack = handleBackAction;

window.__treinoApp = {
  handleBack() {
    return Boolean(handleBackAction({ fromKey: false }));
  },
  skipRest() {
    if (restEndAt) {
      closeRest(true);
      return true;
    }
    return false;
  },
  syncAfterResume() {
    const inWorkout = !document.getElementById('view-workout').classList.contains('hidden');
    if (inWorkout) {
      requestWakeLock();
      updateWorkoutTimerDisplay();
      if (restEndAt) syncRestOverlay();
    }
  },
  importMarkdown(filename, content) {
    const text = String(content || '');
    const cleanName = String(filename || '').trim().replace(/\.(md|markdown|txt)$/i, '').trim();
    const inWorkout = !document.getElementById('view-workout').classList.contains('hidden');
    const testDays = parseMarkdown(text, { includeWarmup: prefs.includeWarmup });
    if (!testDays.length) {
      const errorMsg = 'O conteúdo importado não contém nenhuma tabela de treino válida.';
      if (!inWorkout) {
        renderHome();
        openPasteArea(cleanName || 'Treino importado', text);
        setInlineError('pasteError', errorMsg);
      }
      return { ok: false, error: errorMsg };
    }
    const planName = cleanName || testDays[0].title.split(':')[0].trim() || 'Treino importado';
    const saved = savePlan(planName, text);
    if (!inWorkout) {
      setInlineError('homeError', '');
      setInlineError('pasteError', '');
      document.getElementById('pasteArea').classList.add('hidden');
      openPlan(saved);
    }
    return { ok: true, planName: saved.name, inWorkout };
  },
  isRestActive() {
    return Boolean(restEndAt && restEndAt > Date.now());
  },
  getSoundEnabled() {
    return Boolean(prefs.soundEnabled);
  }
};

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  handleBackAction({ fromKey: true });
});

function openPasteArea(defaultName = '', defaultMd = '') {
  setInlineError('pasteError', '');
  document.getElementById('mdNameInput').value = defaultName;
  document.getElementById('mdTextarea').value = defaultMd;
  document.getElementById('pasteArea').classList.remove('hidden');
}

document.getElementById('btnPasteToggle').addEventListener('click', () => {
  const area = document.getElementById('pasteArea');
  if (area.classList.contains('hidden')) {
    openPasteArea();
  } else {
    area.classList.add('hidden');
  }
});
document.getElementById('btnEmptyPaste').addEventListener('click', () => openPasteArea());
document.getElementById('btnLoadExample').addEventListener('click', () => {
  const saved = savePlan('Treino Exemplo (PPL + Upper)', DEFAULT_MD);
  setInlineError('homeError', '');
  document.getElementById('pasteArea').classList.add('hidden');
  openPlan(saved);
});
document.getElementById('btnCancelPaste').addEventListener('click', () => {
  document.getElementById('pasteArea').classList.add('hidden');
});
document.getElementById('btnRestoreDefault').addEventListener('click', () => {
  document.getElementById('mdNameInput').value = 'Treino Exemplo (PPL + Upper)';
  document.getElementById('mdTextarea').value = DEFAULT_MD;
  setInlineError('pasteError', '');
});
document.getElementById('btnSaveMd').addEventListener('click', () => {
  const text = document.getElementById('mdTextarea').value;
  const testDays = parseMarkdown(text, { includeWarmup: prefs.includeWarmup });
  if (!testDays.length) {
    setInlineError('pasteError', 'Nenhuma tabela de treino válida encontrada. Use títulos (### ...) seguidos de tabela Markdown.');
    return;
  }
  const name = document.getElementById('mdNameInput').value.trim() || testDays[0].title.split(':')[0].trim() || 'Treino colado';
  const saved = savePlan(name, text);
  setInlineError('pasteError', '');
  document.getElementById('pasteArea').classList.add('hidden');
  openPlan(saved);
});

function handleMarkdownFileChange(e) {
  const file = e.target.files[0];
  if (file) {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const testDays = parseMarkdown(text, { includeWarmup: prefs.includeWarmup });
      if (!testDays.length) {
        setInlineError('homeError', `O arquivo "${file.name}" não contém nenhuma tabela de treino válida.`);
        return;
      }
      const saved = savePlan(file.name, text);
      setInlineError('homeError', '');
      document.getElementById('pasteArea').classList.add('hidden');
      openPlan(saved);
    };
    reader.onerror = () => {
      setInlineError('homeError', `Não foi possível ler o arquivo "${file.name}".`);
    };
    reader.readAsText(file);
  }
  e.target.value = '';
}

document.getElementById('fileInput').addEventListener('change', handleMarkdownFileChange);
document.getElementById('emptyFileInput').addEventListener('change', handleMarkdownFileChange);

function showUpdateBanner(worker) {
  pendingServiceWorker = worker;
  document.getElementById('updateBanner').classList.remove('hidden');
}

document.getElementById('btnApplyUpdate').addEventListener('click', () => {
  if (pendingServiceWorker) {
    pendingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
  }
  document.getElementById('updateBanner').classList.add('hidden');
});

document.getElementById('btnDismissUpdate').addEventListener('click', () => {
  document.getElementById('updateBanner').classList.add('hidden');
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    const inWorkout = !document.getElementById('view-workout').classList.contains('hidden');
    if (inWorkout) {
      requestWakeLock();
      updateWorkoutTimerDisplay();
      if (restEndAt) syncRestOverlay();
    } else if (swRegistration) {
      swRegistration.update().catch(() => {});
    }
  }
});

// Registro do Service Worker para uso offline / PWA
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReloading) return;
    swReloading = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      swRegistration = reg;
      if (reg.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(reg.waiting);
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(installing);
          }
        });
      });
    }).catch(() => {});
  });
}

renderHome();
