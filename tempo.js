import { getNextStep } from './scheduler.js';
import { enableSheetSwipeToClose } from './ui-dialogs.js';

export const DEFAULT_SEC_PER_SET = 40;
export const DEFAULT_TRANSITION_SEC = 30;
export const QUICK_BUDGETS = [15, 20, 30, 45];

function toExercisesArray(dayOrExercises) {
  if (Array.isArray(dayOrExercises)) return dayOrExercises;
  if (dayOrExercises && Array.isArray(dayOrExercises.exercises)) return dayOrExercises.exercises;
  return [];
}

function getBlockKey(exercises, idx) {
  const ex = exercises[idx];
  return ex && ex.supersetGroup ? `ss:${ex.supersetGroup}` : `ex:${idx}`;
}

export function groupDay(dayOrExercises) {
  const exercises = toExercisesArray(dayOrExercises);
  const visited = new Set();
  const blocks = [];

  for (let i = 0; i < exercises.length; i++) {
    if (visited.has(i)) continue;
    const ex = exercises[i];
    if (!ex) continue;

    if (ex.isWarmup) {
      visited.add(i);
      const sets = Math.max(1, Number(ex.sets) || 1);
      blocks.push({
        id: `ex-${i}`,
        index: blocks.length,
        isWarmup: true,
        isSuperset: false,
        supersetGroup: null,
        exercises: [ex],
        maxRounds: sets,
        originalSets: sets,
        orderLabel: ex.order || String(i + 1),
        label: ex.name || 'Aquecimento'
      });
      continue;
    }

    if (ex.supersetGroup) {
      const members = [];
      for (let j = i; j < exercises.length; j++) {
        if (visited.has(j)) continue;
        const cand = exercises[j];
        if (cand && !cand.isWarmup && cand.supersetGroup === ex.supersetGroup) {
          visited.add(j);
          members.push(cand);
        }
      }
      const maxRounds = Math.max(...members.map(m => Math.max(1, Number(m.sets) || 1)));
      const originalSets = members.reduce((sum, m) => sum + Math.max(1, Number(m.sets) || 1), 0);
      blocks.push({
        id: `ss-${ex.supersetGroup}`,
        index: blocks.length,
        isWarmup: false,
        isSuperset: members.length > 1,
        supersetGroup: ex.supersetGroup,
        exercises: members,
        maxRounds,
        originalSets,
        orderLabel: members.map(m => m.order || '').filter(Boolean).join(' + '),
        label: members.map(m => m.name).join(' + ')
      });
      continue;
    }

    visited.add(i);
    const sets = Math.max(1, Number(ex.sets) || 1);
    blocks.push({
      id: `ex-${i}`,
      index: blocks.length,
      isWarmup: false,
      isSuperset: false,
      supersetGroup: null,
      exercises: [ex],
      maxRounds: sets,
      originalSets: sets,
      orderLabel: ex.order || String(i + 1),
      label: ex.name || `Exercício ${i + 1}`
    });
  }

  return blocks;
}

export function buildAdaptedExercises(blocks, roundsByBlockId = {}) {
  const result = [];
  for (const block of blocks) {
    const rawRounds = roundsByBlockId[block.id];
    const rounds = rawRounds == null ? block.maxRounds : Math.max(0, Math.min(block.maxRounds, rawRounds));
    if (rounds <= 0) continue;

    for (const ex of block.exercises) {
      const origSets = Math.max(1, Number(ex.originalSets ?? ex.sets) || 1);
      const sets = Math.min(origSets, rounds);
      if (sets <= 0) continue;
      result.push({
        ...ex,
        sets,
        originalSets: origSets
      });
    }
  }
  return result;
}

export function estimate(dayOrExercises, { secPerSet = DEFAULT_SEC_PER_SET, transitionSec = DEFAULT_TRANSITION_SEC } = {}) {
  const exercises = toExercisesArray(dayOrExercises).filter(ex => ex && (Number(ex.sets) || 0) > 0);
  if (!exercises.length) {
    return {
      totalSeconds: 0,
      totalMinutes: 0,
      ceilMinutes: 0,
      setSeconds: 0,
      restSeconds: 0,
      transitionSeconds: 0,
      totalSets: 0,
      transitions: 0
    };
  }

  const safeSecPerSet = Math.max(1, Number(secPerSet) || DEFAULT_SEC_PER_SET);
  const safeTransitionSec = Math.max(0, Number(transitionSec) || 0);
  const completedMap = {};
  let currentIdx = 0;
  let setSeconds = 0;
  let restSeconds = 0;
  let transitionSeconds = 0;
  let totalSets = 0;
  let transitions = 0;
  const maxIterations = exercises.reduce((acc, ex) => acc + Math.max(1, Number(ex.sets) || 0), 0) + 5;

  for (let iter = 0; iter < maxIterations; iter++) {
    if (!completedMap[currentIdx]) completedMap[currentIdx] = [];
    completedMap[currentIdx].push({ kg: 0, reps: 0 });
    setSeconds += safeSecPerSet;
    totalSets++;

    const step = getNextStep(exercises, completedMap, currentIdx);
    if (step.nextIdx === -1) {
      break;
    }

    restSeconds += Math.max(0, Number(step.restSeconds) || 0);
    if (getBlockKey(exercises, currentIdx) !== getBlockKey(exercises, step.nextIdx)) {
      transitions++;
      transitionSeconds += safeTransitionSec;
    }
    currentIdx = step.nextIdx;
  }

  const totalSeconds = setSeconds + restSeconds + transitionSeconds;
  return {
    totalSeconds,
    totalMinutes: Math.max(1, Math.round(totalSeconds / 60)),
    ceilMinutes: Math.ceil(totalSeconds / 60),
    setSeconds,
    restSeconds,
    transitionSeconds,
    totalSets,
    transitions
  };
}

export function fitDay(
  day,
  budgetMinutes,
  { modes = {}, secPerSet = DEFAULT_SEC_PER_SET, transitionSec = DEFAULT_TRANSITION_SEC } = {}
) {
  const safeBudgetMin = Math.max(1, Math.min(240, Math.round(Number(budgetMinutes) || 30)));
  const budgetSeconds = safeBudgetMin * 60;
  const safeSecPerSet = Math.max(5, Math.min(180, Number(secPerSet) || DEFAULT_SEC_PER_SET));
  const safeTransitionSec = Math.max(0, Math.min(180, Number(transitionSec) ?? DEFAULT_TRANSITION_SEC));

  const blocks = groupDay(day);
  const resolvedModes = {};
  const rounds = {};

  for (const b of blocks) {
    if (b.isWarmup) {
      resolvedModes[b.id] = 'full';
      rounds[b.id] = b.maxRounds;
      continue;
    }
    const req = modes[b.id];
    if (req === 'full') {
      resolvedModes[b.id] = 'full';
      rounds[b.id] = b.maxRounds;
    } else if (req === 'skip') {
      resolvedModes[b.id] = 'skip';
      rounds[b.id] = 0;
    } else {
      resolvedModes[b.id] = 'auto';
      rounds[b.id] = Math.min(1, b.maxRounds);
    }
  }

  const original = estimate(day.exercises || [], { secPerSet: safeSecPerSet, transitionSec: safeTransitionSec });
  const minEst = estimate(buildAdaptedExercises(blocks, rounds), {
    secPerSet: safeSecPerSet,
    transitionSec: safeTransitionSec
  });
  const minNeededMinutes = minEst.totalSeconds > 0 ? Math.ceil(minEst.totalSeconds / 60) : 0;

  let fits = minEst.totalSeconds <= budgetSeconds;
  if (fits) {
    while (true) {
      const candidates = blocks
        .filter(b => resolvedModes[b.id] === 'auto' && rounds[b.id] < b.maxRounds)
        .sort((a, b) => {
          const ratioDiff = (rounds[a.id] / a.maxRounds) - (rounds[b.id] / b.maxRounds);
          if (Math.abs(ratioDiff) > 1e-9) return ratioDiff;
          return a.index - b.index;
        });

      if (!candidates.length) break;

      let accepted = false;
      for (const cand of candidates) {
        const trialRounds = { ...rounds, [cand.id]: rounds[cand.id] + 1 };
        const trialEst = estimate(buildAdaptedExercises(blocks, trialRounds), {
          secPerSet: safeSecPerSet,
          transitionSec: safeTransitionSec
        });
        if (trialEst.totalSeconds <= budgetSeconds) {
          rounds[cand.id] = trialRounds[cand.id];
          accepted = true;
          break;
        }
      }
      if (!accepted) break;
    }
  }

  const adaptedExercises = buildAdaptedExercises(blocks, rounds);
  const adapted = estimate(adaptedExercises, {
    secPerSet: safeSecPerSet,
    transitionSec: safeTransitionSec
  });
  const slackSeconds = budgetSeconds - adapted.totalSeconds;

  const blockPlans = blocks.map(b => {
    const allocatedRounds = rounds[b.id];
    const adaptedSets = b.exercises.reduce((sum, ex) => {
      const origSets = Math.max(1, Number(ex.originalSets ?? ex.sets) || 1);
      return sum + (allocatedRounds > 0 ? Math.min(origSets, allocatedRounds) : 0);
    }, 0);
    return {
      ...b,
      mode: resolvedModes[b.id],
      allocatedRounds,
      adaptedSets
    };
  });

  const adaptedDay = {
    ...day,
    exercises: adaptedExercises,
    timePlan: {
      budgetMinutes: safeBudgetMin,
      targetSeconds: budgetSeconds,
      estimatedSeconds: adapted.totalSeconds,
      originalSeconds: original.totalSeconds,
      originalSets: original.totalSets,
      adaptedSets: adapted.totalSets,
      secPerSet: safeSecPerSet,
      transitionSec: safeTransitionSec
    }
  };

  return {
    fits,
    budgetMinutes: safeBudgetMin,
    budgetSeconds,
    minNeededMinutes,
    slackSeconds,
    original,
    adapted,
    blocks: blockPlans,
    adaptedDay
  };
}

function pad2(n) {
  return String(Math.max(0, n)).padStart(2, '0');
}

function formatClockHHMM(ts) {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatMMSS(totalSec) {
  const abs = Math.max(0, Math.floor(totalSec));
  return `${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

export function formatTimePlanBanner(timePlan, workoutStartTime, now = Date.now()) {
  if (!timePlan || !workoutStartTime) return null;
  const endAt = workoutStartTime + Math.max(1, Number(timePlan.budgetMinutes) || 0) * 60 * 1000;
  const clock = formatClockHHMM(endAt);
  const remainingSec = Math.ceil((endAt - now) / 1000);
  if (remainingSec > 0) {
    return {
      text: `Até ${clock} · restam ${formatMMSS(remainingSec)}`,
      overtime: false,
      endAt,
      remainingSec
    };
  }
  const overSec = Math.max(0, Math.floor((now - endAt) / 1000));
  return {
    text: `Meta ${clock} atingida · +${formatMMSS(overSec)}`,
    overtime: true,
    endAt,
    remainingSec: -overSec
  };
}

function formatMinCompact(seconds) {
  if (seconds <= 0) return '0 min';
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

export function initTempoSheet({ getPrefs, onPrefsChange, hasActiveSession, onStartWorkout, confirmDialog }) {
  const sheet = document.getElementById('tempoSheet');
  if (!sheet) {
    return { open() {}, close() {}, isOpen: () => false };
  }

  const titleEl = document.getElementById('tempoDayTitle');
  const budgetInput = document.getElementById('tempoBudgetInput');
  const btnMinus = document.getElementById('btnTempoMinus');
  const btnPlus = document.getElementById('btnTempoPlus');
  const quickRow = document.getElementById('tempoQuickChips');
  const summaryEl = document.getElementById('tempoSummaryCard');
  const secPerSetInput = document.getElementById('tempoSecPerSet');
  const transSecInput = document.getElementById('tempoTransitionSec');
  const blocksEl = document.getElementById('tempoBlocksList');
  const btnStart = document.getElementById('btnTempoStart');
  const btnClose = document.getElementById('btnCloseTempo');

  let activeDay = null;
  let budgetMinutes = 30;
  let modes = {};
  let lastPlan = null;

  function clampBudget(val) {
    const n = parseInt(String(val || '').trim(), 10);
    if (!Number.isFinite(n)) return budgetMinutes;
    return Math.max(1, Math.min(240, n));
  }

  function renderQuickChips() {
    if (!quickRow) return;
    quickRow.replaceChildren();
    QUICK_BUDGETS.forEach((m) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip tempo-chip' + (budgetMinutes === m ? ' active' : '');
      chip.textContent = `${m} min`;
      chip.setAttribute('aria-pressed', String(budgetMinutes === m));
      chip.addEventListener('click', () => {
        budgetMinutes = m;
        renderSheet();
      });
      quickRow.appendChild(chip);
    });
  }

  function renderSummaryCard(plan) {
    summaryEl.replaceChildren();

    const topRow = document.createElement('div');
    topRow.className = 'tempo-summary-top';

    const timesCol = document.createElement('div');
    timesCol.className = 'tempo-times';
    const estEl = document.createElement('strong');
    estEl.textContent = `≈ ${plan.adapted.totalMinutes} min`;
    const origEl = document.createElement('span');
    origEl.className = 'muted';
    origEl.textContent = `de ≈ ${plan.original.totalMinutes} min`;
    timesCol.appendChild(estEl);
    timesCol.appendChild(origEl);

    const setsBadge = document.createElement('span');
    setsBadge.className = 'badge tempo-sets-badge';
    setsBadge.textContent = `${plan.adapted.totalSets} de ${plan.original.totalSets} séries`;

    topRow.appendChild(timesCol);
    topRow.appendChild(setsBadge);
    summaryEl.appendChild(topRow);

    const totalSec = Math.max(1, plan.adapted.totalSeconds);
    const bar = document.createElement('div');
    bar.className = 'tempo-bar';
    bar.setAttribute('aria-hidden', 'true');

    const segs = [
      { cls: 'seg-sets', sec: plan.adapted.setSeconds },
      { cls: 'seg-rest', sec: plan.adapted.restSeconds },
      { cls: 'seg-trans', sec: plan.adapted.transitionSeconds }
    ];
    segs.forEach(({ cls, sec }) => {
      if (sec <= 0) return;
      const el = document.createElement('span');
      el.className = `tempo-seg ${cls}`;
      el.style.width = `${(sec / totalSec) * 100}%`;
      bar.appendChild(el);
    });
    summaryEl.appendChild(bar);

    const legend = document.createElement('div');
    legend.className = 'tempo-legend';
    [
      { cls: 'seg-sets', label: 'Séries', sec: plan.adapted.setSeconds },
      { cls: 'seg-rest', label: 'Descanso', sec: plan.adapted.restSeconds },
      { cls: 'seg-trans', label: 'Trocas', sec: plan.adapted.transitionSeconds }
    ].forEach(({ cls, label, sec }) => {
      const item = document.createElement('span');
      item.className = 'tempo-legend-item';
      const dot = document.createElement('span');
      dot.className = `tempo-dot ${cls}`;
      item.appendChild(dot);
      item.appendChild(document.createTextNode(`${label} ${formatMinCompact(sec)}`));
      legend.appendChild(item);
    });
    summaryEl.appendChild(legend);

    if (!plan.fits) {
      const warn = document.createElement('div');
      warn.className = 'tempo-warn';
      const msg = document.createElement('span');
      msg.textContent = `Mínimo necessário: ${plan.minNeededMinutes} min com os blocos selecionados.`;
      warn.appendChild(msg);

      if (plan.minNeededMinutes > 0 && plan.minNeededMinutes <= 240) {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'btn secondary small tempo-use-min';
        useBtn.textContent = `Usar ${plan.minNeededMinutes} min`;
        useBtn.addEventListener('click', () => {
          budgetMinutes = plan.minNeededMinutes;
          renderSheet();
        });
        warn.appendChild(useBtn);
      }
      summaryEl.appendChild(warn);
    } else if (plan.adapted.totalSets === 0) {
      const warn = document.createElement('div');
      warn.className = 'tempo-warn';
      warn.textContent = 'Todos os blocos foram deixados de fora.';
      summaryEl.appendChild(warn);
    } else {
      const slack = document.createElement('div');
      slack.className = 'tempo-slack';
      const slackMin = Math.floor(Math.max(0, plan.slackSeconds) / 60);
      slack.textContent = slackMin >= 1
        ? `Cabe no tempo · folga de ≈ ${slackMin} min`
        : 'Encaixe justo dentro do tempo alvo';
      summaryEl.appendChild(slack);
    }
  }

  function renderBlocks(plan) {
    blocksEl.replaceChildren();
    plan.blocks.forEach((b) => {
      const row = document.createElement('div');
      row.className = 'tempo-block'
        + (b.mode === 'skip' ? ' is-skip' : '')
        + (b.mode === 'full' ? ' is-full' : '')
        + (b.isWarmup ? ' is-warmup' : '');

      const head = document.createElement('div');
      head.className = 'tempo-block-head';

      const info = document.createElement('div');
      info.className = 'tempo-block-info';
      const orderEl = document.createElement('span');
      orderEl.className = 'tempo-block-order' + (b.isSuperset ? ' ss' : '') + (b.isWarmup ? ' wu' : '');
      orderEl.textContent = b.orderLabel;
      const nameEl = document.createElement('span');
      nameEl.className = 'tempo-block-name';
      nameEl.textContent = b.label;
      info.appendChild(orderEl);
      info.appendChild(nameEl);

      const countEl = document.createElement('span');
      countEl.className = 'tempo-block-count';
      countEl.textContent = `${b.adaptedSets}/${b.originalSets} sér`;

      head.appendChild(info);
      head.appendChild(countEl);
      row.appendChild(head);

      if (b.isWarmup) {
        const lockEl = document.createElement('span');
        lockEl.className = 'tempo-warmup-lock';
        lockEl.textContent = 'Aquecimento preservado (fixo)';
        row.appendChild(lockEl);
      } else {
        const group = document.createElement('div');
        group.className = 'tempo-mode-group';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', `Modo para ${b.label}`);

        const opts = [
          { id: 'auto', label: 'Ajustar' },
          { id: 'full', label: 'Manter tudo' },
          { id: 'skip', label: 'Deixar de fora' }
        ];
        opts.forEach((opt) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tempo-mode-btn' + (b.mode === opt.id ? ' active' : '');
          btn.textContent = opt.label;
          btn.setAttribute('aria-pressed', String(b.mode === opt.id));
          btn.addEventListener('click', () => {
            modes[b.id] = opt.id;
            renderSheet();
          });
          group.appendChild(btn);
        });
        row.appendChild(group);
      }

      blocksEl.appendChild(row);
    });
  }

  function renderSheet() {
    if (!activeDay) return;
    const prefs = getPrefs();
    const secPerSet = Number(prefs.tempoSecPerSet) || DEFAULT_SEC_PER_SET;
    const transitionSec = Number(prefs.tempoTransitionSec ?? DEFAULT_TRANSITION_SEC);

    budgetInput.value = String(budgetMinutes);
    secPerSetInput.value = String(secPerSet);
    transSecInput.value = String(transitionSec);

    const plan = fitDay(activeDay, budgetMinutes, { modes, secPerSet, transitionSec });
    lastPlan = plan;

    titleEl.textContent = activeDay.title.split('(')[0].trim();
    renderQuickChips();
    renderSummaryCard(plan);
    renderBlocks(plan);

    const n = plan.adapted.totalSets;
    btnStart.disabled = n <= 0;
    btnStart.textContent = n > 0 ? `Começar · ${n} séries` : 'Nenhuma série selecionada';
  }

  function open(day) {
    if (!day) return;
    activeDay = day;
    modes = {};
    const prefs = getPrefs();
    const fullEst = estimate(day, {
      secPerSet: Number(prefs.tempoSecPerSet) || DEFAULT_SEC_PER_SET,
      transitionSec: Number(prefs.tempoTransitionSec ?? DEFAULT_TRANSITION_SEC)
    });
    budgetMinutes = fullEst.totalMinutes > 20
      ? Math.min(30, Math.max(15, fullEst.totalMinutes - 10))
      : Math.max(10, fullEst.totalMinutes);

    renderSheet();
    sheet.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');
  }

  function close() {
    sheet.classList.remove('open');
    sheet.setAttribute('aria-hidden', 'true');
  }

  function isOpen() {
    return sheet.classList.contains('open');
  }

  btnClose.addEventListener('click', close);
  sheet.addEventListener('click', (e) => {
    if (e.target.id === 'tempoSheet') close();
  });

  btnMinus.addEventListener('click', () => {
    budgetMinutes = Math.max(1, budgetMinutes - 1);
    renderSheet();
  });
  btnPlus.addEventListener('click', () => {
    budgetMinutes = Math.min(240, budgetMinutes + 1);
    renderSheet();
  });
  budgetInput.addEventListener('change', () => {
    budgetMinutes = clampBudget(budgetInput.value);
    renderSheet();
  });

  secPerSetInput.addEventListener('change', () => {
    const val = Math.max(10, Math.min(180, parseInt(secPerSetInput.value, 10) || DEFAULT_SEC_PER_SET));
    onPrefsChange({ tempoSecPerSet: val });
    renderSheet();
  });
  transSecInput.addEventListener('change', () => {
    const parsed = parseInt(transSecInput.value, 10);
    const val = Number.isFinite(parsed) ? Math.max(0, Math.min(180, parsed)) : DEFAULT_TRANSITION_SEC;
    onPrefsChange({ tempoTransitionSec: val });
    renderSheet();
  });

  btnStart.addEventListener('click', async () => {
    if (!lastPlan || lastPlan.adapted.totalSets <= 0) return;
    if (hasActiveSession()) {
      const ok = confirmDialog
        ? (await confirmDialog({
          kicker: 'Treino em andamento',
          title: 'Substituir sessão atual?',
          message: 'Já existe um treino em andamento. Deseja substituí-lo pelo Treino no tempo?',
          confirmLabel: 'Substituir e começar',
          confirmTone: 'danger',
          cancelLabel: 'Voltar'
        })) === 'confirm'
        : confirm('Já existe um treino em andamento. Deseja substituí-lo pelo Treino no tempo?');
      if (!ok) return;
    }
    const dayToStart = lastPlan.adaptedDay;
    close();
    onStartWorkout(dayToStart);
  });

  enableSheetSwipeToClose(sheet, close);

  return { open, close, isOpen };
}
