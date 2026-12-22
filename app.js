import { playRestDoneBeep, releaseWakeLock, requestWakeLock, triggerHaptic, unlockAudio } from './audio.js';
import { getCoachSuggestion, getNextWorkoutCoachPlan } from './coach.js';
import { initDemoSheet } from './demo-sheet.js';
import { initIsoTimer } from './iso-timer.js';
import { matchExerciseMedia } from './media.js';
import {
  DEFAULT_MD,
  TEMPLATE_MD,
  normalizeKey,
  parseMarkdown,
  parseTimePrescriptionSeconds
} from './parser.js';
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
  bindFastNumericInput,
  bindRepeatableButton,
  initEditSetSheet,
  initExerciseNoteSheet,
  initRenameExerciseSheet
} from './sheets.js';
import {
  applyBackupImport,
  clearActiveSession,
  computeExerciseEvolution,
  createFullBackupPayload,
  deleteHistoryEntryById,
  deletePlan,
  findPlanByName,
  formatPtNumber,
  getExerciseNote,
  getHistory,
  getLastPerformance,
  getPreviousExerciseSets,
  loadActiveSession,
  loadPrefs,
  loadSavedPlans,
  mergeExerciseKeyInHistory,
  parseAndValidateBackup,
  requestPersistentStorage,
  saveActiveSession as persistActiveSession,
  saveExerciseNote,
  saveHistoryEntry,
  savePlan,
  savePrefs,
  setStorageErrorHandler,
  stripMarkdownExtension,
  updateHistorySet
} from './storage.js';
import { estimate, formatTimePlanBanner, initTempoSheet } from './tempo.js';
import { enableSheetSwipeToClose, initConfirmSheet, showToast } from './ui-dialogs.js';

// --- Estado da aplicação ---
const prefs = loadPrefs();
const confirmDialog = initConfirmSheet();
const demoSheet = initDemoSheet();

setStorageErrorHandler((err) => {
  const isQuota = err && (err.name === 'QuotaExceededError' || err.code === 22);
  showToast(
    isQuota
      ? 'Armazenamento local cheio. Exporte um backup JSON e remova dados antigos.'
      : 'Não foi possível salvar no armazenamento local deste aparelho.',
    { tone: 'error', durationMs: 4200 }
  );
});

requestPersistentStorage();

function applyFontScale() {
  const large = Boolean(prefs.largeText);
  document.documentElement.classList.toggle('font-lg', large);
  const el = document.getElementById('toggleLargeText');
  if (el) el.checked = large;
}
applyFontScale();

function applyTheme() {
  const isLight = prefs.theme === 'light';
  document.documentElement.classList.toggle('theme-light', isLight);
  const toggleEl = document.getElementById('toggleLightTheme');
  if (toggleEl) toggleEl.checked = isLight;
  const sunEl = document.getElementById('iconThemeSun');
  const moonEl = document.getElementById('iconThemeMoon');
  if (sunEl) sunEl.classList.toggle('hidden', isLight);
  if (moonEl) moonEl.classList.toggle('hidden', !isLight);
  const quickBtn = document.getElementById('btnThemeQuick');
  if (quickBtn) {
    quickBtn.setAttribute('aria-label', isLight ? 'Mudar para tema escuro' : 'Mudar para tema claro');
    quickBtn.title = isLight ? 'Tema escuro' : 'Tema claro';
  }
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', isLight ? '#f4f6f8' : '#090a0c');
  }
}
applyTheme();

let currentPlan = null;
let editingPlanId = null;
let nextWorkoutTarget = null; // { plan, day }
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
let restRafId = null;
let restEndAt = null;
let restTotalSeconds = 0;
let restNextLabel = 'Próxima série';
let restNextTarget = '';
let currentLastPerf = null;
let currentCoachSuggestion = null;
let lastSummaryState = null;
let pendingRestPulseExIdx = null;
let pendingRestPulseSetIdx = null;
let pendingServiceWorker = null;
let swRegistration = null;
let swReloading = false;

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

// --- UI Helpers ---

function showView(id) {
  ['view-home', 'view-plan', 'view-workout', 'view-summary', 'view-progress'].forEach(v => {
    document.getElementById(v).classList.toggle('hidden', v !== id);
  });
}

function setInlineError(elId, msg) {
  const el = document.getElementById(elId);
  if (!el) return;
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

function syncAndroidNotifRow() {
  const row = document.getElementById('androidNotifRow');
  if (!row) return;
  const api = window.__treinoAndroidNotifications;
  if (!api || typeof api.getStatus !== 'function') {
    row.classList.add('hidden');
    return;
  }
  const status = api.getStatus();
  row.classList.toggle('hidden', !status || !status.supported || Boolean(status.granted));
}

function triggerFileDownload(filename, mimeType, textContent) {
  const blob = new Blob([textContent], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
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

  const latestByDate = new Map();
  hist.forEach((entry, idx) => {
    if (entry?.date) latestByDate.set(entry.date, { entry, idx });
  });

  let doneCount = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday + i);
    const dateStr = getLocalDateString(d);
    const match = latestByDate.get(dateStr) || null;
    const isDone = Boolean(match);
    const isToday = dateStr === todayStr;
    const isFuture = dateStr > todayStr;
    if (isDone) doneCount++;

    const cell = document.createElement(isDone ? 'button' : 'div');
    if (isDone) {
      cell.type = 'button';
      cell.addEventListener('click', () => {
        renderSummary(match.entry, true, match.idx);
      });
    }
    cell.className = 'week-day'
      + (isDone ? ' done clickable' : '')
      + (isToday ? ' today' : '')
      + (isFuture ? ' future' : '');

    const statusLabel = isDone
      ? 'concluído — toque para abrir resumo'
      : (isToday ? 'hoje, sem treino registrado' : 'sem treino');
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

function renderHomeNextWorkoutCard(plans, hist) {
  const card = document.getElementById('nextWorkoutCard');
  if (!card) return;
  nextWorkoutTarget = null;

  if (!plans.length || loadActiveSession()) {
    card.classList.add('hidden');
    return;
  }

  const primaryPlan = plans[0];
  const days = parseMarkdown(primaryPlan.md, { includeWarmup: prefs.includeWarmup });
  if (!days.length) {
    card.classList.add('hidden');
    return;
  }

  const last = hist[hist.length - 1];
  let nextIdx = 0;
  if (last) {
    const lastIdx = days.findIndex(d => d.id === last.dayId);
    if (lastIdx >= 0) nextIdx = (lastIdx + 1) % days.length;
  }

  const day = days[nextIdx];
  const dayEst = estimate(day, {
    secPerSet: Number(prefs.tempoSecPerSet) || 40,
    transitionSec: Number(prefs.tempoTransitionSec ?? 30)
  });
  const totalSets = day.exercises.reduce((acc, e) => acc + e.sets, 0);
  const parenMatch = day.title.match(/^(.+?)\s*\((.+)\)\s*$/);
  const mainTitle = parenMatch ? parenMatch[1].trim() : day.title;
  const muscles = parenMatch ? parenMatch[2].trim() : '';

  nextWorkoutTarget = { plan: primaryPlan, day };
  document.getElementById('nextWorkoutPlan').textContent = primaryPlan.name;
  document.getElementById('nextWorkoutTitle').textContent = mainTitle;
  document.getElementById('nextWorkoutMeta').textContent = [
    muscles,
    `${day.exercises.length} ex · ${totalSets} sér · ≈ ${dayEst.totalMinutes} min`
  ].filter(Boolean).join(' · ');
  card.classList.remove('hidden');
}

function renderHome() {
  const plans = loadSavedPlans();
  const hist = getHistory();
  setInlineError('homeError', '');

  document.getElementById('toggleWarmup').checked = Boolean(prefs.includeWarmup);
  document.getElementById('toggleCoach').checked = Boolean(prefs.coachEnabled);
  applyFontScale();
  applyTheme();
  updateSoundButtons();
  syncAndroidNotifRow();
  syncResumeCard('resumeCard', 'resumeTitle', 'resumeMeta');
  renderHomeNextWorkoutCard(plans, hist);
  document.getElementById('templatePreview').textContent = TEMPLATE_MD;

  const plansSection = document.getElementById('savedPlansSection');
  const plansList = document.getElementById('savedPlansList');
  const emptyCard = document.getElementById('emptyStateCard');
  const emptyDesc = document.getElementById('emptyCardDesc');
  const primaryImportBtn = document.getElementById('btnPrimaryImport');
  plansList.replaceChildren();

  if (plans.length) {
    plansSection.classList.remove('hidden');
    emptyCard?.classList.add('is-compact');
    emptyDesc?.classList.add('hidden');
    primaryImportBtn?.classList.add('secondary', 'small');
    document.getElementById('addCardKicker').textContent = 'Adicionar outro treino';
    document.getElementById('emptyCardTitle').textContent = 'Importar ou colar .md';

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
      delBtn.addEventListener('click', async () => {
        const res = await confirmDialog.confirm({
          kicker: 'Atalho salvo',
          title: `Remover "${plan.name}"?`,
          message: 'Seu histórico de cargas e recordes será mantido normalmente.',
          confirmLabel: 'Remover atalho',
          confirmTone: 'danger',
          cancelLabel: 'Cancelar'
        });
        if (res === 'confirm') {
          deletePlan(plan.id);
          if (currentPlan && currentPlan.id === plan.id) currentPlan = null;
          renderHome();
          showToast('Atalho removido.');
        }
      });

      card.appendChild(btn);
      card.appendChild(delBtn);
      plansList.appendChild(card);
    });
  } else {
    plansSection.classList.add('hidden');
    emptyCard?.classList.remove('is-compact');
    emptyDesc?.classList.remove('hidden');
    primaryImportBtn?.classList.remove('secondary', 'small');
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
          demoSheet.open(ex);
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

const inputKgEl = document.getElementById('inputKg');
const inputRepsEl = document.getElementById('inputReps');

const isoTimer = initIsoTimer({
  getSoundEnabled: () => Boolean(prefs.soundEnabled),
  onElapsedUpdate: (sec) => {
    inputRepsEl.value = String(Math.max(1, sec));
    syncLiveEvolution();
  }
});

function startWorkout(day) {
  unlockAudio();
  currentDay = day;
  exIndex = 0;
  completedSetsMap = {};
  undoStack = [];
  workoutStartTime = Date.now();
  restEndAt = null;
  restTotalSeconds = 0;
  isoTimer.stop();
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
  isoTimer.stop();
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
  const timedSec = parseTimePrescriptionSeconds(ex.reps);

  if (doneSets.length > 0) {
    const prev = doneSets[doneSets.length - 1];
    inputKgEl.value = String(prev.kg);
    inputRepsEl.value = String(Math.max(1, prev.reps || timedSec || 1));
    return;
  }

  const last = getLastPerformance(ex.name, setNum);
  if (last) {
    inputKgEl.value = String(last.kg);
    inputRepsEl.value = String(Math.max(1, last.reps || timedSec || 1));
  } else {
    inputKgEl.value = '0';
    inputRepsEl.value = String(timedSec || parseTargetReps(ex.reps));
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
  if (suggestion.suggestedKg !== null && suggestion.suggestedKg !== undefined) {
    inputKgEl.value = String(roundKg(suggestion.suggestedKg));
  }
  if (suggestion.suggestedReps !== null && suggestion.suggestedReps !== undefined) {
    inputRepsEl.value = String(Math.max(1, Math.round(suggestion.suggestedReps)));
  }
  syncLiveEvolution();
  flashInputs([inputKgEl, inputRepsEl]);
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
  if (suggestion.tone === 'up') return `subir +${stepText} kg`;
  if (suggestion.tone === 'down') return `aliviar −${stepText} kg`;
  if (suggestion.tone === 'reps') return '+1 rep';
  if (last && suggestion.suggestedReps > last.reps) return '+1 rep';
  if (/estagnad|plat[oô]|3 sess/i.test(suggestion.reason || '')) return 'consolidar';
  if (/Complete todas/i.test(suggestion.reason || '')) return 'fechar séries';
  return 'manter';
}

function renderCoachCard() {
  const card = document.getElementById('coachCard');
  const lastPerfRow = document.getElementById('lastPerfRow');
  const lastPerfEl = document.getElementById('lastPerformance');
  const evoTag = document.getElementById('liveEvolutionTag');
  if (!card || !lastPerfRow || !lastPerfEl || !currentDay) return;

  if (evoTag && evoTag.parentNode !== lastPerfRow) {
    lastPerfRow.appendChild(evoTag);
  }

  const ex = currentDay.exercises[exIndex];
  const doneSets = completedSetsMap[exIndex] || [];
  const last = currentLastPerf;
  const timedSec = parseTimePrescriptionSeconds(ex.reps);
  const unitSuffix = timedSec ? 's' : ' reps';

  const suggestion = prefs.coachEnabled
    ? getCoachSuggestion({
      exercise: ex,
      history: getHistory(),
      todaySets: doneSets,
      kgStep: prefs.kgStep
    })
    : null;
  currentCoachSuggestion = suggestion;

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
        : `Última (${shortDate}): ${last.reps}${unitSuffix}`;
    } else if (doneSets.length > 0) {
      const prev = doneSets[doneSets.length - 1];
      refText = prev.kg > 0
        ? `Anterior hoje: ${formatPtNumber(prev.kg)} kg × ${prev.reps}`
        : `Anterior hoje: ${prev.reps}${unitSuffix}`;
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

  card.replaceChildren();
  card.classList.add('hidden');
  lastPerfRow.classList.remove('hidden');

  if (last) {
    const shortDate = formatShortDate(last.date);
    const kgText = formatPtNumber(last.kg);
    lastPerfEl.className = 'last-perf';
    lastPerfEl.textContent = last.kg > 0
      ? `Última (${shortDate}): ${kgText} kg × ${last.reps}`
      : `Última (${shortDate}): ${last.reps}${unitSuffix}`;
    lastPerfEl.disabled = false;
    lastPerfEl.title = 'Toque para copiar carga e valor';
    lastPerfEl.setAttribute(
      'aria-label',
      last.kg > 0
        ? `Última vez em ${last.date}: ${kgText} kg por ${last.reps}. Toque para copiar.`
        : `Última vez em ${last.date}: ${last.reps}${unitSuffix}. Toque para copiar.`
    );
  } else {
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
  const kg = roundKg(parseDecimal(inputKgEl.value));
  const reps = Math.max(0, parseInt(String(inputRepsEl.value).replace(',', '.'), 10) || 0);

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

function renderPersonalNoteInWorkout(ex) {
  const pill = document.getElementById('exercisePersonalNote');
  const btn = document.getElementById('btnExerciseNote');
  if (!pill || !btn || !ex) return;
  const note = getExerciseNote(ex.key || ex.name);
  btn.classList.toggle('has-note', Boolean(note));
  if (note) {
    pill.textContent = `Nota: ${note}`;
    pill.classList.remove('hidden');
  } else {
    pill.textContent = '';
    pill.classList.add('hidden');
  }
}

function renderExercise({ animateSwitch = false, pulseSetIdx = -1 } = {}) {
  const ex = currentDay.exercises[exIndex];
  const doneSets = completedSetsMap[exIndex] || [];
  const setNum = doneSets.length + 1;
  const isComplete = doneSets.length >= ex.sets;
  const timedSec = parseTimePrescriptionSeconds(ex.reps);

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
    exCard.classList.remove('ex-switching', 'ex-switch-next', 'ex-switch-prev');
    void exCard.offsetWidth;
    if (animateSwitch === 'prev') exCard.classList.add('ex-switch-prev');
    else if (animateSwitch === 'next') exCard.classList.add('ex-switch-next');
    else exCard.classList.add('ex-switching');
  }

  const isFinalFailureSet = Boolean(ex.isFailure && !isComplete && setNum === ex.sets);

  if (ex.isWarmup) badges.appendChild(makeBadge('Aquecimento', 'warmup'));
  if (ex.supersetGroup) badges.appendChild(makeBadge(`Superset ${ex.supersetGroup}`, 'superset'));
  if (isFinalFailureSet) badges.appendChild(makeBadge('Última · Falha', 'failure'));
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
  noteEl.classList.toggle('is-active-final', isFinalFailureSet);
  noteEl.classList.toggle('hidden', !noteText);

  renderPersonalNoteInWorkout(ex);
  isoTimer.configure(timedSec);

  const repsLabelEl = document.getElementById('inputRepsLabel');
  if (repsLabelEl) {
    repsLabelEl.textContent = timedSec ? 'Segundos' : 'Reps feitas';
  }
  inputRepsEl.setAttribute('aria-label', timedSec ? 'Segundos executados' : 'Repetições feitas');
  inputRepsEl.placeholder = String(timedSec || 10);

  const pillsEl = document.getElementById('setPills');
  pillsEl.replaceChildren();
  const pillCount = Math.max(ex.sets, doneSets.length);
  for (let i = 0; i < pillCount; i++) {
    const pill = document.createElement('span');
    pill.className = 'set-pill';
    if (i < doneSets.length) pill.classList.add('done');
    else if (i === doneSets.length) {
      pill.classList.add('current');
      if (isFinalFailureSet && i === ex.sets - 1) {
        pill.classList.add('is-final-failure');
      }
    }
    if (i === pulseSetIdx) pill.classList.add('just-done');
    pillsEl.appendChild(pill);
  }

  const shownRest = ex.supersetGroup ? getGroupRestSeconds(currentDay.exercises, ex.supersetGroup) : ex.restSeconds;
  const restLabel = ex.supersetGroup
    ? (shownRest ? `Descanso ${shownRest}s/volta` : 'Direto')
    : (shownRest ? `Descanso ${shownRest}s` : 'Direto');
  document.getElementById('exerciseMetaLine').textContent = `Alvo ${formatTargetRepsLabel(ex.reps)} · ${restLabel}`;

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
      chip.textContent = timedSec && s.kg === 0
        ? `S${i + 1} · ${s.reps}s`
        : `S${i + 1} · ${kgText}kg×${s.reps}`;
      chip.setAttribute('aria-label', `Editar série ${i + 1}: ${kgText} kg por ${s.reps}`);
      chip.addEventListener('click', () => {
        editSetSheet.openWorkout({
          exIdx: exIndex,
          setIdx: i,
          exName: ex.name,
          kg: s.kg,
          reps: s.reps
        });
      });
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
      const dir = idx === exIndex ? false : (idx > exIndex ? 'next' : 'prev');
      exIndex = idx;
      saveActiveSession();
      renderExercise({ animateSwitch: dir });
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
      playRestDoneBeep({ enabled: Boolean(prefs.soundEnabled) });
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
  if (restRafId) {
    cancelAnimationFrame(restRafId);
    restRafId = null;
  }
  syncRestOverlay();

  const frame = () => {
    if (!restEndAt) {
      restRafId = null;
      return;
    }
    syncRestOverlay();
    if (restEndAt) {
      restRafId = requestAnimationFrame(frame);
    }
  };
  if (typeof requestAnimationFrame === 'function') {
    restRafId = requestAnimationFrame(frame);
  }
  // Fallback leve para quando a aba estiver em segundo plano (rAF pausa)
  restInterval = setInterval(syncRestOverlay, 500);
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
  if (restRafId) {
    cancelAnimationFrame(restRafId);
    restRafId = null;
  }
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

function computeActiveSessionTotals() {
  let setsCount = 0;
  let volume = 0;
  currentDay.exercises.forEach((_, idx) => {
    (completedSetsMap[idx] || []).forEach((s) => {
      setsCount++;
      volume += (Number(s.kg) || 0) * (Number(s.reps) || 0);
    });
  });
  return { setsCount, volume: Math.round(volume) };
}

async function completeSet() {
  unlockAudio();
  triggerHaptic(14);
  isoTimer.stop();
  const prevExIdx = exIndex;
  const progBefore = getWorkoutProgress(currentDay.exercises, completedSetsMap);
  const wasAllDoneBefore = progBefore.total > 0 && progBefore.done >= progBefore.total;

  const kg = roundKg(parseDecimal(inputKgEl.value));
  const reps = Math.max(1, parseInt(String(inputRepsEl.value).replace(',', '.'), 10) || 1);

  if (!completedSetsMap[exIndex]) completedSetsMap[exIndex] = [];
  completedSetsMap[exIndex].push({ kg, reps });
  const completedSetIdx = completedSetsMap[exIndex].length - 1;
  undoStack.push({ exIdx: exIndex, prevExIdx });

  const step = getNextStep(currentDay.exercises, completedSetsMap, exIndex);
  if (step.nextIdx === -1) {
    restEndAt = null;
    saveActiveSession();
    renderExercise({ animateSwitch: false, pulseSetIdx: completedSetIdx });

    if (wasAllDoneBefore) {
      showToast('Série extra registrada! Toque em "Finalizar" quando terminar.', { tone: 'success' });
      return;
    }

    const totals = computeActiveSessionTotals();
    const choice = await confirmDialog.confirm({
      kicker: 'Treino completo',
      title: 'Todas as séries concluídas!',
      message: `${totals.setsCount} séries registradas · ${totals.volume.toLocaleString('pt-BR')} kg de volume. Deseja salvar e encerrar agora?`,
      confirmLabel: 'Salvar e encerrar treino',
      confirmTone: 'success',
      secondaryLabel: 'Continuar (fazer extra / corrigir)',
      cancelLabel: 'Desfazer última série'
    });

    if (choice === 'confirm') {
      await finishWorkout();
    } else if (choice === 'cancel') {
      undoLastSet();
    }
    return;
  }

  exIndex = step.nextIdx;
  const switched = step.nextIdx !== prevExIdx;
  const switchDir = !switched ? false : (step.nextIdx > prevExIdx ? 'next' : 'prev');
  const nextEx = currentDay.exercises[exIndex];
  const nextSetNum = getCurrentSetNumber(exIndex);
  renderExercise({ animateSwitch: switchDir, pulseSetIdx: switched ? -1 : completedSetIdx });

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
      const nextKg = roundKg(parseDecimal(inputKgEl.value));
      const nextReps = Math.max(1, parseInt(String(inputRepsEl.value).replace(',', '.'), 10) || parseTargetReps(nextEx.reps));
      targetText = nextKg > 0
        ? `Sugerido: ${formatPtNumber(nextKg)} kg × ${nextReps} reps`
        : `Alvo: ${nextEx.reps}`;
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
  const hist = getHistory();
  const resolvedIdx = historyIndex !== null && historyIndex >= 0 && historyIndex < hist.length
    ? historyIndex
    : hist.length - 1;
  const currentEntry = (resolvedIdx >= 0 && hist[resolvedIdx]) ? hist[resolvedIdx] : entry;

  lastSummaryState = { entry: currentEntry, isHistorical, historyIndex: resolvedIdx };
  const { totalSets, totalVolume } = computeSessionStats(currentEntry);
  const shortTitle = String(currentEntry.dayTitle || 'Treino').split('(')[0].trim();
  const sessionPRs = computeSessionPRs(hist, resolvedIdx);

  document.getElementById('sumKicker').textContent = isHistorical
    ? 'Histórico local · toque numa série para corrigir'
    : 'Sessão salva · toque numa série para corrigir';
  document.getElementById('sumTitle').textContent = shortTitle;
  document.getElementById('sumSubtitle').textContent =
    `${currentEntry.date} · ${(currentEntry.entries || []).length} exercício(s) registrado(s)`;

  document.getElementById('sumDuration').textContent = `${currentEntry.durationMin || 1} min`;
  document.getElementById('sumSets').textContent = String(totalSets);
  document.getElementById('sumVolume').textContent = `${Math.round(totalVolume).toLocaleString('pt-BR')} kg`;

  const listEl = document.getElementById('summaryExercisesList');
  listEl.replaceChildren();

  (currentEntry.entries || []).forEach((item, entryIdx) => {
    const sets = item.sets || [];
    const exVol = sets.reduce((acc, s) => acc + (Number(s.kg) || 0) * (Number(s.reps) || 0), 0);
    const exKey = item.exerciseKey || normalizeKey(item.exercise);
    const pr = sessionPRs[exKey] || null;
    const prev = getPreviousExerciseSets(item.exercise, resolvedIdx);
    const evo = prev ? computeExerciseEvolution(sets, prev.sets) : null;

    const card = document.createElement('div');
    card.className = 'summary-ex-card clickable'
      + (pr ? ' has-pr' : (evo ? ' has-evo' : ''));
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
    sets.forEach((s, setIdx) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'summary-set-chip editable';
      chip.textContent = `S${setIdx + 1} · ${formatPtNumber(s.kg)}kg×${s.reps}`;
      chip.setAttribute('aria-label', `Corrigir série ${setIdx + 1} de ${item.exercise}`);
      chip.title = 'Toque para corrigir esta série';
      chip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        editSetSheet.openHistory({
          historyIndex: resolvedIdx,
          entryIdx,
          setIdx,
          exName: item.exercise,
          kg: s.kg,
          reps: s.reps
        });
      });
      chips.appendChild(chip);
    });

    card.appendChild(head);
    card.appendChild(chips);
    listEl.appendChild(card);
  });

  const coachSec = document.getElementById('summaryCoachSection');
  const coachList = document.getElementById('summaryCoachList');
  if (coachSec && coachList) {
    coachList.replaceChildren();
    const isLatest = !isHistorical || resolvedIdx === hist.length - 1;
    const planItems = (prefs.coachEnabled && isLatest)
      ? getNextWorkoutCoachPlan(currentEntry, hist, {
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
    delBtn.addEventListener('click', async () => {
      const res = await confirmDialog.confirm({
        kicker: 'Histórico',
        title: 'Excluir esta sessão?',
        message: `"${shortTitle}" em ${entry.date} será removida permanentemente.`,
        confirmLabel: 'Excluir sessão',
        confirmTone: 'danger',
        cancelLabel: 'Cancelar'
      });
      if (res !== 'confirm') return;
      const remaining = deleteHistoryEntryById(entry.id, i);
      refreshHomeHistorySection();
      showToast('Sessão excluída.');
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

async function finishWorkout() {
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
    const res = await confirmDialog.confirm({
      kicker: 'Treino vazio',
      title: 'Sair sem salvar?',
      message: 'Nenhuma série foi registrada ainda.',
      confirmLabel: 'Sair sem salvar',
      confirmTone: 'danger',
      cancelLabel: 'Continuar treinando'
    });
    if (res === 'confirm') {
      clearInterval(workoutTimerInterval);
      isoTimer.stop();
      closeRest(false);
      releaseWakeLock();
      clearActiveSession();
      if (currentPlan) renderPlan();
      else renderHome();
    }
    return;
  }

  clearInterval(workoutTimerInterval);
  isoTimer.stop();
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

  const saved = saveHistoryEntry(sessionEntry);
  renderSummary(saved.entry, false, saved.index);
}

// --- Backup Completo JSON v2 & Exportação de Plano .md ---

function exportBackupJson() {
  const payload = createFullBackupPayload();
  const data = JSON.stringify(payload, null, 2);
  triggerFileDownload(`treino-md-backup-${getLocalDateString()}.json`, 'application/json', data);
  const statusEl = document.getElementById('backupStatus');
  if (statusEl) {
    statusEl.textContent = `Backup exportado (${payload.history.length} sessões, ${payload.plans.length} treinos).`;
  }
  showToast('Backup completo exportado!', { tone: 'success' });
}

function importBackupJson(file) {
  const status = document.getElementById('backupStatus');
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const parsed = parseAndValidateBackup(reader.result);
      const existingHistCount = getHistory().length;
      const existingPlansCount = loadSavedPlans().length;
      const plansText = parsed.plans ? ` e ${parsed.plans.length} treino(s)` : '';

      let mode = 'replace';
      if (existingHistCount > 0 || existingPlansCount > 0) {
        const choice = await confirmDialog.confirm({
          kicker: `Backup v${parsed.schemaVersion}`,
          title: 'Como deseja importar?',
          message: `O arquivo contém ${parsed.history.length} sessão(ões)${plansText}. Mesclar preserva seus treinos atuais sem duplicar; substituir apaga os dados atuais.`,
          confirmLabel: 'Mesclar (recomendado)',
          confirmTone: 'success',
          secondaryLabel: 'Substituir tudo',
          secondaryTone: 'danger',
          cancelLabel: 'Cancelar'
        });
        if (choice === 'cancel') {
          status.textContent = 'Importação cancelada.';
          return;
        }
        mode = choice === 'secondary' ? 'replace' : 'merge';
      }

      const result = applyBackupImport(parsed, { mode });
      Object.assign(prefs, loadPrefs());
      const msg = mode === 'merge'
        ? `Mesclado: +${result.addedSessions} sessão(ões) (${result.totalSessions} total) e +${result.addedPlans} treino(s).`
        : `Backup restaurado: ${result.totalSessions} sessão(ões) e ${result.totalPlans} treino(s).`;
      status.textContent = msg;
      renderHome();
      showToast(msg, { tone: 'success', durationMs: 3600 });
    } catch (err) {
      const msg = `Erro ao importar backup: ${err.message}`;
      status.textContent = msg;
      showToast(msg, { tone: 'error' });
    }
  };
  reader.onerror = () => {
    status.textContent = 'Não foi possível ler o arquivo JSON selecionado.';
  };
  reader.readAsText(file);
}

function exportCurrentPlanMarkdown() {
  if (!currentPlan || !currentPlan.md) return;
  const slug = normalizeKey(currentPlan.name).replace(/\s+/g, '-') || 'treino';
  triggerFileDownload(`${slug}.md`, 'text/markdown;charset=utf-8', currentPlan.md);
  showToast(`Exportando "${slug}.md"...`, { tone: 'success' });
}

// --- Controladores de Sheets e Views ---

const editSetSheet = initEditSetSheet({
  getPrefs: () => prefs,
  onSaveWorkoutSet: ({ exIdx, setIdx, kg, reps }) => {
    const list = completedSetsMap[exIdx];
    if (!Array.isArray(list) || !list[setIdx]) return;
    list[setIdx] = { kg, reps };
    saveActiveSession();
    renderExercise();
    showToast('Série corrigida.', { tone: 'success' });
  },
  onSaveHistorySet: ({ historyIndex, entryIdx, setIdx, kg, reps }) => {
    const updated = updateHistorySet(historyIndex, entryIdx, setIdx, { kg, reps });
    if (!updated) return;
    refreshHomeHistorySection();
    if (lastSummaryState) {
      renderSummary(updated.session, lastSummaryState.isHistorical, updated.historyIndex);
    }
    showToast('Série atualizada no histórico.', { tone: 'success' });
  }
});

const exerciseNoteSheet = initExerciseNoteSheet({
  getNote: getExerciseNote,
  saveNote: saveExerciseNote,
  onUpdated: () => {
    if (currentDay && !document.getElementById('view-workout').classList.contains('hidden')) {
      renderPersonalNoteInWorkout(currentDay.exercises[exIndex]);
    }
    showToast('Nota salva.', { tone: 'success' });
  }
});

const renameExerciseSheet = initRenameExerciseSheet({
  getPlans: loadSavedPlans,
  getIncludeWarmup: () => Boolean(prefs.includeWarmup),
  mergeExercise: mergeExerciseKeyInHistory,
  onMerged: ({ targetKey, targetName, result }) => {
    refreshHomeHistorySection();
    progressController.refreshDetail({ exerciseKey: targetKey, exerciseName: targetName });
    showToast(
      `Atualizado em ${result.updatedSessions} sessão(ões) (${result.updatedEntries} registro(s)).`,
      { tone: 'success', durationMs: 3400 }
    );
  }
});

const tempoController = initTempoSheet({
  getPrefs: () => prefs,
  onPrefsChange: (patch) => {
    Object.assign(prefs, patch);
    savePrefs(prefs);
  },
  hasActiveSession: () => Boolean(loadActiveSession()),
  onStartWorkout: (adaptedDay) => startWorkout(adaptedDay),
  confirmDialog: (opts) => confirmDialog.confirm(opts)
});

const progressController = initProgressView({
  getHistory,
  getPlans: loadSavedPlans,
  getPrefs: () => prefs,
  getExerciseNote,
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
  },
  onRequestRenameExercise: ({ exerciseKey, exerciseName }) => {
    renameExerciseSheet.open({ exerciseKey, exerciseName });
  }
});

// --- Eventos ---

document.getElementById('btnCompleteSet').addEventListener('click', completeSet);
document.getElementById('btnUndoSet').addEventListener('click', undoLastSet);
document.getElementById('btnUndoDuringRest').addEventListener('click', undoLastSet);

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
  triggerHaptic(10);
  inputKgEl.value = String(currentLastPerf.kg);
  inputRepsEl.value = String(Math.max(1, currentLastPerf.reps || 1));
  syncLiveEvolution();
  flashInputs([inputKgEl, inputRepsEl]);
});

document.getElementById('coachCard').addEventListener('click', () => {
  if (currentCoachSuggestion?.actionable) triggerHaptic(10);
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

function openCurrentExerciseNote() {
  if (!currentDay) return;
  const ex = currentDay.exercises[exIndex];
  exerciseNoteSheet.open({ key: ex.key || normalizeKey(ex.name), name: ex.name });
}

document.getElementById('btnExerciseNote').addEventListener('click', openCurrentExerciseNote);
document.getElementById('exercisePersonalNote').addEventListener('click', openCurrentExerciseNote);

document.getElementById('btnExerciseDemo').addEventListener('click', () => {
  if (!currentDay) return;
  demoSheet.open(currentDay.exercises[exIndex]);
});

document.getElementById('btnStepCycle').addEventListener('click', () => {
  triggerHaptic(10);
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

const exerciseListSheetEl = document.getElementById('exerciseListSheet');
document.getElementById('btnOpenExerciseList').addEventListener('click', openExerciseListSheet);
document.getElementById('btnCloseExerciseList').addEventListener('click', closeExerciseListSheet);
exerciseListSheetEl.addEventListener('click', (e) => {
  if (e.target.id === 'exerciseListSheet') closeExerciseListSheet();
});
enableSheetSwipeToClose(exerciseListSheetEl, closeExerciseListSheet);

document.getElementById('btnPrevEx').addEventListener('click', () => {
  if (exIndex > 0) {
    exIndex--;
    saveActiveSession();
    renderExercise({ animateSwitch: 'prev' });
  }
});
document.getElementById('btnSkipEx').addEventListener('click', () => {
  if (exIndex < currentDay.exercises.length - 1) {
    exIndex++;
    saveActiveSession();
    renderExercise({ animateSwitch: 'next' });
  }
});

document.getElementById('btnFinishEarly').addEventListener('click', async () => {
  const prog = getWorkoutProgress(currentDay.exercises, completedSetsMap);
  if (prog.done === 0) {
    await finishWorkout();
    return;
  }
  const res = await confirmDialog.confirm({
    kicker: 'Encerrar sessão',
    title: 'Finalizar treino agora?',
    message: `Você registrou ${prog.done}/${prog.total} séries planejadas. Tudo o que foi feito será salvo no histórico.`,
    confirmLabel: 'Finalizar e salvar',
    confirmTone: 'success',
    cancelLabel: 'Continuar treinando'
  });
  if (res === 'confirm') {
    await finishWorkout();
  }
});

document.getElementById('btnExitWorkout').addEventListener('click', async () => {
  const prog = getWorkoutProgress(currentDay.exercises, completedSetsMap);
  const goBack = () => (currentPlan ? renderPlan() : renderHome());
  if (prog.done === 0) {
    const res = await confirmDialog.confirm({
      kicker: 'Treino atual',
      title: 'Sair deste treino?',
      message: 'Nenhuma série foi registrada ainda.',
      confirmLabel: 'Sair',
      confirmTone: 'danger',
      cancelLabel: 'Ficar'
    });
    if (res === 'confirm') {
      clearInterval(workoutTimerInterval);
      isoTimer.stop();
      closeRest(false);
      releaseWakeLock();
      clearActiveSession();
      goBack();
    }
    return;
  }
  const res = await confirmDialog.confirm({
    kicker: 'Pausar treino',
    title: 'Sair e continuar depois?',
    message: 'Seu progresso fica salvo automaticamente para retomar de onde parou.',
    confirmLabel: 'Sair e salvar progresso',
    cancelLabel: 'Voltar ao treino'
  });
  if (res === 'confirm') {
    clearInterval(workoutTimerInterval);
    isoTimer.stop();
    closeRest(false);
    releaseWakeLock();
    saveActiveSession();
    goBack();
  }
});

async function discardActiveSession() {
  const res = await confirmDialog.confirm({
    kicker: 'Treino em andamento',
    title: 'Descartar sessão sem salvar?',
    message: 'As séries feitas neste treino em aberto serão perdidas.',
    confirmLabel: 'Descartar',
    confirmTone: 'danger',
    cancelLabel: 'Cancelar'
  });
  if (res === 'confirm') {
    clearActiveSession();
    showToast('Sessão em andamento descartada.');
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

document.getElementById('btnStartNextWorkout').addEventListener('click', () => {
  if (!nextWorkoutTarget) return;
  currentPlan = nextWorkoutTarget.plan;
  startWorkout(nextWorkoutTarget.day);
});
document.getElementById('btnTempoNextWorkout').addEventListener('click', () => {
  if (!nextWorkoutTarget) return;
  currentPlan = nextWorkoutTarget.plan;
  tempoController.open(nextWorkoutTarget.day);
});

document.getElementById('btnBackHome').addEventListener('click', renderHome);
document.getElementById('btnExportPlan').addEventListener('click', exportCurrentPlanMarkdown);
document.getElementById('btnEditPlan').addEventListener('click', () => {
  const planToEdit = currentPlan;
  renderHome();
  openPasteArea(planToEdit ? planToEdit.name : '', planToEdit ? planToEdit.md : '', planToEdit ? planToEdit.id : null);
});

document.getElementById('btnSoundQuick').addEventListener('click', () => {
  unlockAudio();
  prefs.soundEnabled = !prefs.soundEnabled;
  savePrefs(prefs);
  updateSoundButtons();
  if (prefs.soundEnabled) playRestDoneBeep({ enabled: true, force: true });
});

document.getElementById('toggleSound').addEventListener('change', (e) => {
  unlockAudio();
  prefs.soundEnabled = e.target.checked;
  savePrefs(prefs);
  updateSoundButtons();
  if (prefs.soundEnabled) playRestDoneBeep({ enabled: true, force: true });
});

document.getElementById('btnTestSound').addEventListener('click', () => {
  unlockAudio();
  playRestDoneBeep({ enabled: true, force: true });
});

document.getElementById('btnEnableAndroidNotif')?.addEventListener('click', () => {
  window.__treinoAndroidNotifications?.requestPermission?.();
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

document.getElementById('toggleLightTheme').addEventListener('change', (e) => {
  prefs.theme = e.target.checked ? 'light' : 'dark';
  savePrefs(prefs);
  applyTheme();
});

document.getElementById('btnThemeQuick').addEventListener('click', () => {
  triggerHaptic(10);
  prefs.theme = prefs.theme === 'light' ? 'dark' : 'light';
  savePrefs(prefs);
  applyTheme();
});

document.getElementById('btnExportHistory').addEventListener('click', exportBackupJson);
document.getElementById('historyFileInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) importBackupJson(file);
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
const historySheetEl = document.getElementById('historySheet');
document.getElementById('btnOpenHistory').addEventListener('click', openHistorySheet);
document.getElementById('btnCloseHistory').addEventListener('click', closeHistorySheet);
historySheetEl.addEventListener('click', (e) => {
  if (e.target.id === 'historySheet') closeHistorySheet();
});
enableSheetSwipeToClose(historySheetEl, closeHistorySheet);

// --- Navegação Voltar / Bridge Android ---

function handleBackAction({ fromKey = false } = {}) {
  if (confirmDialog.isOpen()) {
    confirmDialog.close();
    return true;
  }
  if (renameExerciseSheet.isOpen()) {
    renameExerciseSheet.close();
    return true;
  }
  if (exerciseNoteSheet.isOpen()) {
    exerciseNoteSheet.close();
    return true;
  }
  if (demoSheet.isOpen()) {
    demoSheet.close();
    return true;
  }
  if (editSetSheet.isOpen()) {
    editSetSheet.close();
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
    editingPlanId = null;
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
    syncAndroidNotifRow();
    const inWorkout = !document.getElementById('view-workout').classList.contains('hidden');
    if (inWorkout) {
      requestWakeLock();
      updateWorkoutTimerDisplay();
      if (restEndAt) syncRestOverlay();
    }
  },
  importMarkdown(filename, content) {
    const text = String(content || '');
    const cleanName = stripMarkdownExtension(filename);
    const inWorkout = !document.getElementById('view-workout').classList.contains('hidden');
    const testDays = parseMarkdown(text, { includeWarmup: prefs.includeWarmup });
    if (!testDays.length) {
      const errorMsg = 'O conteúdo importado não contém nenhuma tabela de treino válida.';
      if (!inWorkout) {
        renderHome();
        openPasteArea(cleanName || 'Treino importado', text, null);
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
      editingPlanId = null;
      openPlan(saved);
      showToast(`Treino "${saved.name}" importado!`, { tone: 'success' });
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

// --- Importar / Colar / Editar Markdown ---

function openPasteArea(defaultName = '', defaultMd = '', editId = null) {
  editingPlanId = editId;
  setInlineError('pasteError', '');
  document.getElementById('mdNameInput').value = defaultName;
  document.getElementById('mdTextarea').value = defaultMd;
  const area = document.getElementById('pasteArea');
  area.classList.remove('hidden');
  try {
    area.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch {}
}

document.getElementById('btnEmptyPaste').addEventListener('click', () => openPasteArea('', '', null));
document.getElementById('btnLoadExample').addEventListener('click', () => {
  const saved = savePlan('Treino Exemplo (PPL + Upper)', DEFAULT_MD);
  setInlineError('homeError', '');
  document.getElementById('pasteArea').classList.add('hidden');
  editingPlanId = null;
  openPlan(saved);
});
document.getElementById('btnCancelPaste').addEventListener('click', () => {
  document.getElementById('pasteArea').classList.add('hidden');
  editingPlanId = null;
});
document.getElementById('btnRestoreDefault').addEventListener('click', () => {
  document.getElementById('mdNameInput').value = 'Treino Exemplo (PPL + Upper)';
  document.getElementById('mdTextarea').value = DEFAULT_MD;
  setInlineError('pasteError', '');
});
document.getElementById('btnSaveMd').addEventListener('click', async () => {
  const text = document.getElementById('mdTextarea').value;
  const testDays = parseMarkdown(text, { includeWarmup: prefs.includeWarmup });
  if (!testDays.length) {
    setInlineError('pasteError', 'Nenhuma tabela de treino válida encontrada. Use títulos (### ...) seguidos de tabela Markdown.');
    return;
  }
  const name = stripMarkdownExtension(document.getElementById('mdNameInput').value)
    || testDays[0].title.split(':')[0].trim()
    || 'Treino colado';

  const collision = findPlanByName(name, editingPlanId);
  if (collision) {
    const res = await confirmDialog.confirm({
      kicker: 'Atalho existente',
      title: `Substituir "${collision.name}"?`,
      message: 'Já existe um treino salvo com esse nome. Deseja atualizar o conteúdo dele?',
      confirmLabel: 'Substituir treino',
      cancelLabel: 'Voltar e renomear'
    });
    if (res !== 'confirm') return;
  }

  const saved = savePlan(name, text, { editingPlanId });
  editingPlanId = null;
  setInlineError('pasteError', '');
  document.getElementById('pasteArea').classList.add('hidden');
  openPlan(saved);
  showToast(`Treino "${saved.name}" salvo!`, { tone: 'success' });
});

function handleMarkdownFileChange(e) {
  const file = e.target.files[0];
  if (file) {
    const reader = new FileReader();
    reader.onload = async () => {
      const text = String(reader.result || '');
      const testDays = parseMarkdown(text, { includeWarmup: prefs.includeWarmup });
      if (!testDays.length) {
        setInlineError('homeError', `O arquivo "${file.name}" não contém nenhuma tabela de treino válida.`);
        return;
      }
      const cleanName = stripMarkdownExtension(file.name) || testDays[0].title.split(':')[0].trim() || 'Treino';
      const existing = findPlanByName(cleanName);
      if (existing) {
        const res = await confirmDialog.confirm({
          kicker: 'Atalho existente',
          title: `Atualizar "${existing.name}"?`,
          message: 'Já existe um treino salvo com esse nome. Deseja substituir pelo novo arquivo?',
          confirmLabel: 'Atualizar treino',
          cancelLabel: 'Cancelar'
        });
        if (res !== 'confirm') return;
      }
      const saved = savePlan(cleanName, text);
      editingPlanId = null;
      setInlineError('homeError', '');
      document.getElementById('pasteArea').classList.add('hidden');
      openPlan(saved);
      showToast(`Treino "${saved.name}" importado!`, { tone: 'success' });
    };
    reader.onerror = () => {
      setInlineError('homeError', `Não foi possível ler o arquivo "${file.name}".`);
    };
    reader.readAsText(file);
  }
  e.target.value = '';
}

document.getElementById('emptyFileInput').addEventListener('change', handleMarkdownFileChange);

// --- Service Worker & Visibilidade ---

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
    syncAndroidNotifRow();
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
