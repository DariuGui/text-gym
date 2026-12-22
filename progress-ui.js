import { findExerciseSpecInPlans, getCoachSuggestion } from './coach.js';
import { normalizeKey } from './parser.js';
import {
  buildExerciseProgressCatalog,
  buildWeeklyVolumeSeries,
  computeStreakStats,
  formatShortDate
} from './progress.js';
import { formatPtNumber } from './storage.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function formatVol(val) {
  const n = Math.round(Number(val) || 0);
  if (n >= 10000) return `${(n / 1000).toFixed(1).replace('.', ',')} t`;
  return `${n.toLocaleString('pt-BR')} kg`;
}

function formatEvoText(rec) {
  if (!rec || rec.sessionCount < 2) return '1ª sessão';
  if (rec.isBodyweight) {
    if (rec.deltaReps > 0) return `+${rec.deltaReps} reps`;
    if (rec.deltaReps < 0) return `${rec.deltaReps} reps`;
    return 'Estável';
  }
  if (rec.deltaKg > 0) {
    const pct = rec.deltaPct > 0 ? ` (+${formatPtNumber(rec.deltaPct)}%)` : '';
    return `+${formatPtNumber(rec.deltaKg)} kg${pct}`;
  }
  if (rec.deltaKg < 0) {
    return `${formatPtNumber(rec.deltaKg)} kg`;
  }
  if (rec.delta1RM > 0) {
    return `+${formatPtNumber(rec.delta1RM)} 1RM`;
  }
  return 'Estável';
}

export function initProgressView({
  getHistory,
  getPlans,
  getPrefs,
  getExerciseNote,
  onReturnToOrigin,
  onApplyCoachToWorkout,
  onRequestRenameExercise
}) {
  const view = document.getElementById('view-progress');
  if (!view) {
    return {
      openOverview() {},
      openExerciseDetail() {},
      refreshDetail() {},
      handleBack() { return false; },
      isVisible: () => false
    };
  }

  const overviewEl = document.getElementById('progressOverview');
  const detailEl = document.getElementById('progressDetail');
  const headerKicker = document.getElementById('progressHeaderKicker');
  const headerTitle = document.getElementById('progressHeaderTitle');
  const btnBack = document.getElementById('btnProgressBack');
  const btnRenameEx = document.getElementById('btnRenameExercise');

  const kpiSessions = document.getElementById('progKpiSessions');
  const kpiStreak = document.getElementById('progKpiStreak');
  const kpiVolume = document.getElementById('progKpiVolume');
  const weeklyChartWrap = document.getElementById('weeklyVolumeChart');
  const weeklyDetailEl = document.getElementById('weeklyChartDetail');
  const searchInput = document.getElementById('progressSearchInput');
  const sortChips = document.querySelectorAll('.prog-sort-chip');
  const exerciseListEl = document.getElementById('progressExerciseList');

  const detailCoachSlot = document.getElementById('progressDetailCoach');
  const detailPersonalNote = document.getElementById('progressPersonalNote');
  const detailPrGrid = document.getElementById('progressPrGrid');
  const metricChips = document.querySelectorAll('.prog-metric-chip');
  const lineChartWrap = document.getElementById('exerciseLineChart');
  const lineDetailEl = document.getElementById('exerciseChartDetail');
  const timelineEl = document.getElementById('progressTimeline');

  let mode = 'overview'; // 'overview' | 'detail'
  let origin = 'home'; // 'home' | 'workout' | 'summary'
  let enteredViaOverview = false;
  let activeExerciseKey = null;
  let activeExerciseName = '';
  let activeWorkoutContext = null;
  let selectedWeekIdx = 7;
  let selectedPointIdx = null;
  let activeMetric = 'kg'; // 'kg' | '1rm' | 'volume'
  let sortBy = 'count'; // 'count' | 'kg' | 'evo'
  let searchQuery = '';

  function showOnlyProgressView() {
    ['view-home', 'view-plan', 'view-workout', 'view-summary', 'view-progress'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', id !== 'view-progress');
    });
  }

  function renderWeeklyChart(weeks) {
    weeklyChartWrap.replaceChildren();
    const maxVol = Math.max(1, ...weeks.map(w => w.volume));
    const width = 340;
    const height = 148;
    const padX = 12;
    const padTop = 18;
    const padBottom = 28;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBottom;
    const gap = 8;
    const barW = (plotW - gap * (weeks.length - 1)) / weeks.length;

    if (selectedWeekIdx < 0 || selectedWeekIdx >= weeks.length) {
      selectedWeekIdx = weeks.length - 1;
    }

    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'prog-svg',
      role: 'img',
      'aria-label': 'Volume semanal das últimas 8 semanas'
    });

    svg.appendChild(svgEl('line', {
      x1: padX,
      y1: padTop + plotH,
      x2: width - padX,
      y2: padTop + plotH,
      class: 'prog-grid-line'
    }));

    const updateWeekDetail = (idx) => {
      const w = weeks[idx];
      if (!w) return;
      weeklyDetailEl.textContent = w.sessions > 0
        ? `${w.rangeLabel} · ${w.sessions} sessão(ões) · ${w.sets} séries · ${w.volume.toLocaleString('pt-BR')} kg`
        : `${w.rangeLabel} · sem treinos registrados`;
    };

    weeks.forEach((w, idx) => {
      const x = padX + idx * (barW + gap);
      const ratio = w.volume > 0 ? Math.max(0.08, w.volume / maxVol) : 0.03;
      const barH = Math.round(plotH * ratio);
      const y = padTop + plotH - barH;
      const isSelected = idx === selectedWeekIdx;

      const g = svgEl('g', {
        class: `prog-bar-group${isSelected ? ' selected' : ''}${w.volume === 0 ? ' empty' : ''}`,
        role: 'button',
        tabindex: '0',
        'aria-label': `${w.rangeLabel}: ${w.sessions} sessões, ${w.volume} kg`
      });

      g.appendChild(svgEl('rect', {
        x: x - 2,
        y: padTop - 4,
        width: barW + 4,
        height: plotH + padBottom,
        fill: 'transparent'
      }));

      g.appendChild(svgEl('rect', {
        x,
        y,
        width: barW,
        height: barH,
        rx: 5,
        ry: 5,
        class: 'prog-bar-rect'
      }));

      const lbl = svgEl('text', {
        x: x + barW / 2,
        y: height - 9,
        'text-anchor': 'middle',
        class: `prog-axis-label${w.isCurrent ? ' current' : ''}`
      });
      lbl.textContent = w.label;
      g.appendChild(lbl);

      const onPick = () => {
        selectedWeekIdx = idx;
        renderWeeklyChart(weeks);
      };
      g.addEventListener('click', onPick);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPick();
        }
      });

      svg.appendChild(g);
    });

    weeklyChartWrap.appendChild(svg);
    updateWeekDetail(selectedWeekIdx);
  }

  function renderExerciseList(catalog) {
    exerciseListEl.replaceChildren();
    const q = normalizeKey(searchQuery);
    let items = catalog.list.filter(rec => !q || rec.key.includes(q));

    if (sortBy === 'kg') {
      items.sort((a, b) => b.prKg - a.prKg || b.sessionCount - a.sessionCount);
    } else if (sortBy === 'evo') {
      items.sort((a, b) => {
        const scoreA = a.isBodyweight ? a.deltaReps : a.deltaPct;
        const scoreB = b.isBodyweight ? b.deltaReps : b.deltaPct;
        return scoreB - scoreA || b.sessionCount - a.sessionCount;
      });
    } else {
      items.sort((a, b) => b.sessionCount - a.sessionCount || b.prKg - a.prKg);
    }

    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'card prog-empty';
      empty.textContent = catalog.list.length
        ? 'Nenhum exercício encontrado para esta busca.'
        : 'Conclua seu primeiro treino para acompanhar evolução e recordes.';
      exerciseListEl.appendChild(empty);
      return;
    }

    items.forEach((rec) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'prog-ex-row';

      const info = document.createElement('div');
      info.className = 'prog-ex-info';

      const nameEl = document.createElement('span');
      nameEl.className = 'prog-ex-name';
      nameEl.textContent = rec.name;

      const metaEl = document.createElement('span');
      metaEl.className = 'prog-ex-meta';
      metaEl.textContent = `${rec.sessionCount} sessão(ões) · último em ${formatShortDate(rec.lastDate)}`;

      info.appendChild(nameEl);
      info.appendChild(metaEl);

      const right = document.createElement('div');
      right.className = 'prog-ex-right';

      const prEl = document.createElement('span');
      prEl.className = 'prog-ex-pr';
      prEl.textContent = rec.isBodyweight
        ? `${rec.prReps} reps`
        : `${formatPtNumber(rec.prKg)} kg`;

      const evoText = formatEvoText(rec);
      const evoEl = document.createElement('span');
      const isPositive = rec.isBodyweight ? rec.deltaReps > 0 : (rec.deltaKg > 0 || rec.delta1RM > 0);
      evoEl.className = 'prog-ex-evo' + (isPositive ? ' positive' : '');
      evoEl.textContent = evoText;

      right.appendChild(prEl);
      right.appendChild(evoEl);

      btn.appendChild(info);
      btn.appendChild(right);
      btn.addEventListener('click', () => {
        openExerciseDetail({
          exerciseKey: rec.key,
          exerciseName: rec.name,
          origin,
          activeWorkoutContext: null,
          fromOverview: true
        });
      });
      exerciseListEl.appendChild(btn);
    });
  }

  function renderOverview() {
    mode = 'overview';
    overviewEl.classList.remove('hidden');
    detailEl.classList.add('hidden');
    if (btnRenameEx) btnRenameEx.classList.add('hidden');
    headerKicker.textContent = 'Analytics offline';
    headerTitle.textContent = 'Progresso & PRs';

    const history = getHistory();
    const stats = computeStreakStats(history);
    const weeks = buildWeeklyVolumeSeries(history, 8);
    const catalog = buildExerciseProgressCatalog(history);

    kpiSessions.textContent = String(stats.totalSessions);
    kpiStreak.textContent = `${stats.currentStreakWeeks} sem`;
    kpiVolume.textContent = formatVol(stats.totalVolume);

    renderWeeklyChart(weeks);
    sortChips.forEach((chip) => {
      const isAct = chip.dataset.sort === sortBy;
      chip.classList.toggle('active', isAct);
      chip.setAttribute('aria-pressed', String(isAct));
    });
    renderExerciseList(catalog);
    showOnlyProgressView();
  }

  function renderLineChart(rec) {
    lineChartWrap.replaceChildren();
    const points = rec ? rec.points : [];
    if (!points.length) {
      lineDetailEl.textContent = 'Sem sessões registradas para este exercício ainda.';
      return;
    }

    const metricCfg = {
      kg: {
        getValue: p => p.maxKg,
        isPR: p => p.isPRKg,
        format: v => `${formatPtNumber(v)} kg`,
        label: 'Maior carga'
      },
      '1rm': {
        getValue: p => p.best1RM,
        isPR: p => p.isPR1RM,
        format: v => `${formatPtNumber(v)} kg`,
        label: '1RM est.'
      },
      volume: {
        getValue: p => p.volume,
        isPR: p => p.isPRVolume,
        format: v => `${Math.round(v).toLocaleString('pt-BR')} kg`,
        label: 'Volume'
      }
    }[activeMetric] || {
      getValue: p => p.maxKg,
      isPR: p => p.isPRKg,
      format: v => `${formatPtNumber(v)} kg`,
      label: 'Maior carga'
    };

    const values = points.map(metricCfg.getValue);
    const maxV = Math.max(...values);
    const minV = Math.min(...values);
    const span = Math.max(1, maxV - minV);
    const low = minV === maxV ? Math.max(0, minV - 1) : minV - span * 0.15;
    const high = minV === maxV ? maxV + 1 : maxV + span * 0.15;

    const width = 340;
    const height = 166;
    const padLeft = 44;
    const padRight = 16;
    const padTop = 20;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    if (selectedPointIdx === null || selectedPointIdx < 0 || selectedPointIdx >= points.length) {
      selectedPointIdx = points.length - 1;
    }

    const coords = points.map((p, idx) => {
      const x = points.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (points.length - 1)) * plotW;
      const val = metricCfg.getValue(p);
      const y = padTop + plotH - ((val - low) / (high - low)) * plotH;
      return { x, y, val, point: p, idx };
    });

    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'prog-svg',
      role: 'img',
      'aria-label': `Evolução de ${metricCfg.label} ao longo das sessões`
    });

    const defs = svgEl('defs');
    const grad = svgEl('linearGradient', { id: 'progAreaGrad', x1: '0', y1: '0', x2: '0', y2: '1' });
    grad.appendChild(svgEl('stop', { offset: '0%', class: 'prog-grad-top' }));
    grad.appendChild(svgEl('stop', { offset: '100%', class: 'prog-grad-bottom' }));
    defs.appendChild(grad);
    svg.appendChild(defs);

    const fmtAxisVal = (v) => {
      const rounded = Math.round(v * 10) / 10;
      if (rounded >= 1000) return `${(rounded / 1000).toFixed(1).replace('.', ',')}k`;
      return formatPtNumber(rounded);
    };

    // Linhas de grade horizontais + rótulos mín/máx do eixo Y
    [
      { t: 0, val: high, showLabel: true },
      { t: 0.5, val: (high + low) / 2, showLabel: false },
      { t: 1, val: low, showLabel: true }
    ].forEach(({ t, val, showLabel }) => {
      const gy = padTop + plotH * t;
      svg.appendChild(svgEl('line', {
        x1: padLeft,
        y1: gy,
        x2: width - padRight,
        y2: gy,
        class: 'prog-grid-line'
      }));
      if (showLabel) {
        const yLbl = svgEl('text', {
          x: padLeft - 6,
          y: gy + 3.5,
          'text-anchor': 'end',
          class: 'prog-axis-label prog-y-label'
        });
        yLbl.textContent = fmtAxisVal(val);
        svg.appendChild(yLbl);
      }
    });

    if (coords.length >= 2) {
      const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
      const areaD = `${lineD} L${coords[coords.length - 1].x.toFixed(1)},${(padTop + plotH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`;
      svg.appendChild(svgEl('path', { d: areaD, fill: 'url(#progAreaGrad)' }));
      svg.appendChild(svgEl('path', { d: lineD, class: 'prog-line-path' }));
    }

    coords.forEach((c) => {
      const isPR = metricCfg.isPR(c.point);
      const isSel = c.idx === selectedPointIdx;
      const g = svgEl('g', {
        class: 'prog-point-group',
        role: 'button',
        tabindex: '0',
        'aria-label': `${formatShortDate(c.point.date)}: ${metricCfg.format(c.val)}${isPR ? ' (PR)' : ''}`
      });

      g.appendChild(svgEl('circle', {
        cx: c.x,
        cy: c.y,
        r: 14,
        fill: 'transparent'
      }));

      if (isSel) {
        g.appendChild(svgEl('circle', {
          cx: c.x,
          cy: c.y,
          r: isPR ? 9 : 8,
          class: 'prog-point-ring'
        }));
      }

      g.appendChild(svgEl('circle', {
        cx: c.x,
        cy: c.y,
        r: isPR ? 5.5 : 4,
        class: `prog-point-dot${isPR ? ' pr' : ''}${isSel ? ' selected' : ''}`
      }));

      const pick = () => {
        selectedPointIdx = c.idx;
        renderLineChart(rec);
      };
      g.addEventListener('click', pick);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pick();
        }
      });

      svg.appendChild(g);
    });

    // Rótulos do eixo X (primeiro e último)
    const firstLbl = svgEl('text', {
      x: coords[0].x,
      y: height - 8,
      'text-anchor': coords.length === 1 ? 'middle' : 'start',
      class: 'prog-axis-label'
    });
    firstLbl.textContent = formatShortDate(coords[0].point.date);
    svg.appendChild(firstLbl);

    if (coords.length >= 2) {
      const last = coords[coords.length - 1];
      const lastLbl = svgEl('text', {
        x: last.x,
        y: height - 8,
        'text-anchor': 'end',
        class: 'prog-axis-label current'
      });
      lastLbl.textContent = formatShortDate(last.point.date);
      svg.appendChild(lastLbl);
    }

    lineChartWrap.appendChild(svg);

    const sel = points[selectedPointIdx];
    const selVal = metricCfg.getValue(sel);
    const prText = metricCfg.isPR(sel) ? ' · ★ PR' : '';
    lineDetailEl.textContent = `${formatShortDate(sel.date)} · ${metricCfg.label}: ${metricCfg.format(selVal)}${prText}`;
  }

  function renderDetailCoach(history, rec) {
    detailCoachSlot.replaceChildren();
    const prefs = getPrefs();
    if (!prefs.coachEnabled) {
      detailCoachSlot.classList.add('hidden');
      return;
    }

    const plans = getPlans();
    const fallbackSpec = findExerciseSpecInPlans(activeExerciseKey, plans, Boolean(prefs.includeWarmup));
    const exerciseObj = activeWorkoutContext?.exercise || {
      name: activeExerciseName || rec?.name || 'Exercício',
      key: activeExerciseKey,
      reps: fallbackSpec?.reps || '8–12',
      sets: fallbackSpec?.sets || (rec?.points?.[rec.points.length - 1]?.sets?.length || 3),
      originalSets: fallbackSpec?.sets || 3,
      isWarmup: false
    };

    const suggestion = getCoachSuggestion({
      exercise: exerciseObj,
      history,
      todaySets: activeWorkoutContext?.todaySets || [],
      kgStep: prefs.kgStep
    });

    if (!suggestion) {
      detailCoachSlot.classList.add('hidden');
      return;
    }

    detailCoachSlot.classList.remove('hidden');
    const card = document.createElement('div');
    card.className = `coach-card detail-coach tone-${suggestion.tone}`;

    const top = document.createElement('div');
    top.className = 'coach-top';
    const badgeEl = document.createElement('span');
    badgeEl.className = 'coach-badge';
    badgeEl.textContent = suggestion.badge;
    const targetEl = document.createElement('span');
    targetEl.className = 'coach-target';
    targetEl.textContent = suggestion.targetLabel;
    top.appendChild(badgeEl);
    top.appendChild(targetEl);

    const reasonEl = document.createElement('div');
    reasonEl.className = 'coach-reason';
    reasonEl.textContent = suggestion.reason;

    card.appendChild(top);
    card.appendChild(reasonEl);

    if (origin === 'workout' && suggestion.actionable) {
      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'btn small coach-apply-btn';
      applyBtn.textContent = 'Aplicar meta no treino';
      applyBtn.addEventListener('click', () => {
        onApplyCoachToWorkout(suggestion);
      });
      card.appendChild(applyBtn);
    }

    detailCoachSlot.appendChild(card);
  }

  function renderDetail() {
    mode = 'detail';
    overviewEl.classList.add('hidden');
    detailEl.classList.remove('hidden');

    const history = getHistory();
    const catalog = buildExerciseProgressCatalog(history);
    const rec = catalog.byKey[activeExerciseKey] || null;
    const displayName = activeExerciseName || rec?.name || 'Exercício';

    headerKicker.textContent = 'Histórico do exercício';
    headerTitle.textContent = displayName;
    if (btnRenameEx) {
      btnRenameEx.classList.toggle('hidden', !rec || !rec.points.length);
    }

    if (detailPersonalNote) {
      const note = typeof getExerciseNote === 'function' ? getExerciseNote(activeExerciseKey) : '';
      if (note) {
        detailPersonalNote.textContent = `Nota pessoal: ${note}`;
        detailPersonalNote.classList.remove('hidden');
      } else {
        detailPersonalNote.textContent = '';
        detailPersonalNote.classList.add('hidden');
      }
    }

    renderDetailCoach(history, rec);

    // Grid 2x2 de PRs
    detailPrGrid.replaceChildren();
    const prCards = [
      {
        label: 'Maior carga',
        val: rec ? (rec.isBodyweight ? 'Peso corp.' : `${formatPtNumber(rec.prKg)} kg`) : '—'
      },
      {
        label: '1RM est. (Epley)',
        val: rec && rec.pr1RM > 0 ? `${formatPtNumber(rec.pr1RM)} kg` : '—'
      },
      {
        label: 'Maior volume',
        val: rec && rec.prVolume > 0 ? formatVol(rec.prVolume) : '—'
      },
      {
        label: 'Evolução total',
        val: rec ? formatEvoText(rec) : 'Sem dados'
      }
    ];
    prCards.forEach((c) => {
      const box = document.createElement('div');
      box.className = 'prog-pr-card';
      const lbl = document.createElement('span');
      lbl.className = 'prog-pr-label';
      lbl.textContent = c.label;
      const val = document.createElement('strong');
      val.className = 'prog-pr-val';
      val.textContent = c.val;
      box.appendChild(lbl);
      box.appendChild(val);
      detailPrGrid.appendChild(box);
    });

    metricChips.forEach((chip) => {
      const isAct = chip.dataset.metric === activeMetric;
      chip.classList.toggle('active', isAct);
      chip.setAttribute('aria-pressed', String(isAct));
    });
    renderLineChart(rec);

    // Timeline reversa
    timelineEl.replaceChildren();
    if (!rec || !rec.points.length) {
      const empty = document.createElement('div');
      empty.className = 'card prog-empty';
      empty.textContent = 'Ainda não há sessões concluídas deste exercício.';
      timelineEl.appendChild(empty);
    } else {
      for (let i = rec.points.length - 1; i >= 0; i--) {
        const pt = rec.points[i];
        const card = document.createElement('div');
        card.className = 'prog-timeline-item';

        const head = document.createElement('div');
        head.className = 'prog-timeline-head';
        const dateCol = document.createElement('div');
        dateCol.className = 'prog-timeline-date';
        const dateEl = document.createElement('strong');
        dateEl.textContent = formatShortDate(pt.date);
        const dayEl = document.createElement('span');
        dayEl.className = 'muted';
        dayEl.textContent = pt.dayTitle || 'Treino';
        dateCol.appendChild(dateEl);
        dateCol.appendChild(dayEl);

        const right = document.createElement('div');
        right.className = 'prog-timeline-right';
        if (pt.hasPR) {
          const badge = document.createElement('span');
          badge.className = 'evo-tag pr-badge';
          badge.textContent = pt.isPRKg ? '★ PR' : (pt.isPR1RM ? '★ PR 1RM' : (pt.isPRReps ? '★ PR Reps' : '★ PR Vol'));
          right.appendChild(badge);
        }
        const volEl = document.createElement('span');
        volEl.className = 'summary-ex-vol';
        volEl.textContent = `${pt.volume.toLocaleString('pt-BR')} kg`;
        right.appendChild(volEl);

        head.appendChild(dateCol);
        head.appendChild(right);

        const chips = document.createElement('div');
        chips.className = 'summary-set-chips';
        pt.sets.forEach((s, sIdx) => {
          const chip = document.createElement('span');
          chip.className = 'summary-set-chip';
          chip.textContent = `S${sIdx + 1} · ${formatPtNumber(s.kg)}kg×${s.reps}`;
          chips.appendChild(chip);
        });

        card.appendChild(head);
        card.appendChild(chips);
        timelineEl.appendChild(card);
      }
    }

    showOnlyProgressView();
  }

  function openOverview({ origin: newOrigin = 'home' } = {}) {
    origin = newOrigin;
    enteredViaOverview = false;
    activeWorkoutContext = null;
    renderOverview();
  }

  function openExerciseDetail({
    exerciseKey,
    exerciseName,
    origin: newOrigin = 'home',
    activeWorkoutContext: wCtx = null,
    fromOverview = false
  } = {}) {
    origin = newOrigin;
    enteredViaOverview = Boolean(fromOverview);
    activeExerciseKey = exerciseKey || normalizeKey(exerciseName);
    activeExerciseName = exerciseName || '';
    activeWorkoutContext = wCtx;
    selectedPointIdx = null;
    renderDetail();
  }

  function handleBack() {
    if (view.classList.contains('hidden')) return false;
    if (mode === 'detail' && enteredViaOverview) {
      enteredViaOverview = false;
      renderOverview();
      return true;
    }
    onReturnToOrigin(origin);
    return true;
  }

  function isVisible() {
    return !view.classList.contains('hidden');
  }

  btnBack.addEventListener('click', handleBack);

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    renderExerciseList(buildExerciseProgressCatalog(getHistory()));
  });

  sortChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      sortBy = chip.dataset.sort;
      sortChips.forEach((c) => {
        const isAct = c === chip;
        c.classList.toggle('active', isAct);
        c.setAttribute('aria-pressed', String(isAct));
      });
      renderExerciseList(buildExerciseProgressCatalog(getHistory()));
    });
  });

  metricChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      activeMetric = chip.dataset.metric;
      metricChips.forEach((c) => {
        const isAct = c === chip;
        c.classList.toggle('active', isAct);
        c.setAttribute('aria-pressed', String(isAct));
      });
      const rec = buildExerciseProgressCatalog(getHistory()).byKey[activeExerciseKey] || null;
      renderLineChart(rec);
    });
  });

  if (btnRenameEx && typeof onRequestRenameExercise === 'function') {
    btnRenameEx.addEventListener('click', () => {
      if (!activeExerciseKey) return;
      onRequestRenameExercise({
        exerciseKey: activeExerciseKey,
        exerciseName: activeExerciseName || headerTitle.textContent || ''
      });
    });
  }

  function refreshDetail({ exerciseKey = null, exerciseName = null } = {}) {
    if (exerciseKey) activeExerciseKey = exerciseKey;
    if (exerciseName) activeExerciseName = exerciseName;
    if (mode === 'detail') {
      selectedPointIdx = null;
      renderDetail();
    } else {
      renderOverview();
    }
  }

  return { openOverview, openExerciseDetail, refreshDetail, handleBack, isVisible };
}
