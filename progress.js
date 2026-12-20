import { normalizeKey } from './parser.js';
import { getLocalDateString, roundKg } from './scheduler.js';

function round2(val) {
  return Math.round(val * 100) / 100;
}

function parseLocalDate(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
}

function getMondayStart(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  const dow = d.getDay(); // 0=Dom..6=Sab
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + diff);
  return d;
}

export function formatShortDate(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(dateStr || '');
  return `${m[3]}/${m[2]}`;
}

export function calculateEpley1RM(kg, reps) {
  const w = Number(kg) || 0;
  const r = Number(reps) || 0;
  if (w <= 0 || r <= 0) return 0;
  if (r === 1) return round2(w);
  return round2(w * (1 + r / 30));
}

function summarizeSets(sets) {
  const list = Array.isArray(sets) ? sets : [];
  let maxKg = 0;
  let best1RM = 0;
  let volume = 0;
  let maxReps = 0;

  for (const s of list) {
    const kg = roundKg(Number(s.kg) || 0);
    const reps = Math.max(0, Math.round(Number(s.reps) || 0));
    if (kg > maxKg) maxKg = kg;
    if (reps > maxReps) maxReps = reps;
    volume += kg * reps;
    const est = calculateEpley1RM(kg, reps);
    if (est > best1RM) best1RM = est;
  }

  return {
    maxKg,
    best1RM,
    volume: Math.round(volume),
    maxReps
  };
}

export function buildExerciseProgressCatalog(history = []) {
  const byKey = new Map();
  const safeHist = Array.isArray(history) ? history : [];

  for (let i = 0; i < safeHist.length; i++) {
    const sess = safeHist[i];
    if (!sess || !Array.isArray(sess.entries)) continue;

    for (const entry of sess.entries) {
      if (!entry || !Array.isArray(entry.sets) || !entry.sets.length) continue;
      const key = entry.exerciseKey || normalizeKey(entry.exercise);
      if (!key) continue;

      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          name: entry.exercise,
          points: [],
          prKg: 0,
          pr1RM: 0,
          prVolume: 0,
          prReps: 0,
          sessionCount: 0,
          lastDate: '',
          isBodyweight: true,
          deltaKg: 0,
          deltaPct: 0,
          deltaReps: 0,
          delta1RM: 0
        });
      }

      const rec = byKey.get(key);
      rec.name = entry.exercise || rec.name;
      const stats = summarizeSets(entry.sets);
      const hasPrev = rec.points.length > 0;

      const isPRKg = hasPrev && stats.maxKg > rec.prKg;
      const isPR1RM = hasPrev && stats.best1RM > rec.pr1RM;
      const isPRVolume = hasPrev && stats.volume > rec.prVolume;
      const isPRReps = hasPrev && stats.maxKg === 0 && rec.prKg === 0 && stats.maxReps > rec.prReps;

      if (stats.maxKg > rec.prKg) rec.prKg = stats.maxKg;
      if (stats.best1RM > rec.pr1RM) rec.pr1RM = stats.best1RM;
      if (stats.volume > rec.prVolume) rec.prVolume = stats.volume;
      if (stats.maxReps > rec.prReps) rec.prReps = stats.maxReps;
      if (stats.maxKg > 0) rec.isBodyweight = false;

      rec.points.push({
        sessionIndex: i,
        date: sess.date || '',
        dayTitle: String(sess.dayTitle || '').split('(')[0].trim(),
        sets: entry.sets.map(s => ({
          kg: roundKg(Number(s.kg) || 0),
          reps: Math.max(0, Math.round(Number(s.reps) || 0))
        })),
        maxKg: stats.maxKg,
        best1RM: stats.best1RM,
        volume: stats.volume,
        maxReps: stats.maxReps,
        isPRKg,
        isPR1RM,
        isPRVolume,
        isPRReps,
        hasPR: isPRKg || isPR1RM || isPRVolume || isPRReps
      });

      rec.sessionCount = rec.points.length;
      rec.lastDate = sess.date || rec.lastDate;
    }
  }

  for (const rec of byKey.values()) {
    if (rec.points.length >= 2) {
      const first = rec.points[0];
      const last = rec.points[rec.points.length - 1];
      rec.deltaKg = round2(last.maxKg - first.maxKg);
      rec.deltaPct = first.maxKg > 0 ? round2(((last.maxKg - first.maxKg) / first.maxKg) * 100) : 0;
      rec.deltaReps = last.maxReps - first.maxReps;
      rec.delta1RM = round2(last.best1RM - first.best1RM);
    }
  }

  const list = Array.from(byKey.values());
  return {
    list,
    byKey: Object.fromEntries(byKey)
  };
}

export function buildWeeklyVolumeSeries(history = [], numWeeks = 8, refDate = new Date()) {
  const safeWeeks = Math.max(1, Math.round(Number(numWeeks) || 8));
  const currentMonday = getMondayStart(refDate);
  const buckets = [];
  const bucketByStart = new Map();

  for (let i = safeWeeks - 1; i >= 0; i--) {
    const start = new Date(currentMonday);
    start.setDate(currentMonday.getDate() - i * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);

    const startDate = getLocalDateString(start);
    const endDate = getLocalDateString(end);
    const bucket = {
      startDate,
      endDate,
      label: formatShortDate(startDate),
      rangeLabel: `${formatShortDate(startDate)} – ${formatShortDate(endDate)}`,
      sessions: 0,
      sets: 0,
      volume: 0,
      isCurrent: i === 0
    };
    buckets.push(bucket);
    bucketByStart.set(startDate, bucket);
  }

  for (const sess of (Array.isArray(history) ? history : [])) {
    const d = parseLocalDate(sess?.date);
    if (!d) continue;
    const monKey = getLocalDateString(getMondayStart(d));
    const bucket = bucketByStart.get(monKey);
    if (!bucket) continue;

    bucket.sessions++;
    if (Array.isArray(sess.entries)) {
      for (const entry of sess.entries) {
        if (!Array.isArray(entry?.sets)) continue;
        for (const s of entry.sets) {
          bucket.sets++;
          bucket.volume += (Number(s.kg) || 0) * (Number(s.reps) || 0);
        }
      }
    }
  }

  return buckets.map(b => ({ ...b, volume: Math.round(b.volume) }));
}

export function computeStreakStats(history = [], refDate = new Date()) {
  const safeHist = Array.isArray(history) ? history : [];
  let totalSets = 0;
  let totalVolume = 0;
  const trainedWeeks = new Set();

  for (const sess of safeHist) {
    const d = parseLocalDate(sess?.date);
    if (d) {
      trainedWeeks.add(getLocalDateString(getMondayStart(d)));
    }
    if (Array.isArray(sess?.entries)) {
      for (const entry of sess.entries) {
        if (!Array.isArray(entry?.sets)) continue;
        for (const s of entry.sets) {
          totalSets++;
          totalVolume += (Number(s.kg) || 0) * (Number(s.reps) || 0);
        }
      }
    }
  }

  // Sequência atual (tolera semana atual ainda sem treino se a anterior teve)
  const currentMonday = getMondayStart(refDate);
  const currentWeekKey = getLocalDateString(currentMonday);
  const prevMonday = new Date(currentMonday);
  prevMonday.setDate(currentMonday.getDate() - 7);
  const prevWeekKey = getLocalDateString(prevMonday);

  let currentStreakWeeks = 0;
  let cursor = null;
  if (trainedWeeks.has(currentWeekKey)) {
    cursor = new Date(currentMonday);
  } else if (trainedWeeks.has(prevWeekKey)) {
    cursor = new Date(prevMonday);
  }
  while (cursor && trainedWeeks.has(getLocalDateString(cursor))) {
    currentStreakWeeks++;
    cursor.setDate(cursor.getDate() - 7);
  }

  // Melhor sequência histórica
  const sortedWeeks = Array.from(trainedWeeks).sort();
  let bestStreakWeeks = 0;
  let running = 0;
  let prevDate = null;
  for (const wk of sortedWeeks) {
    const d = parseLocalDate(wk);
    if (!d) continue;
    if (prevDate) {
      const diffDays = Math.round((d.getTime() - prevDate.getTime()) / (24 * 60 * 60 * 1000));
      running = diffDays === 7 ? running + 1 : 1;
    } else {
      running = 1;
    }
    if (running > bestStreakWeeks) bestStreakWeeks = running;
    prevDate = d;
  }

  return {
    totalSessions: safeHist.length,
    totalSets,
    totalVolume: Math.round(totalVolume),
    currentStreakWeeks,
    bestStreakWeeks
  };
}

export function computeSessionPRs(history = [], sessionIndex = null) {
  const safeHist = Array.isArray(history) ? history : [];
  if (!safeHist.length) return {};
  const idx = sessionIndex === null ? safeHist.length - 1 : sessionIndex;
  if (idx < 0 || idx >= safeHist.length) return {};

  const target = safeHist[idx];
  if (!target || !Array.isArray(target.entries)) return {};

  const priorBest = new Map();
  for (let i = 0; i < idx; i++) {
    const sess = safeHist[i];
    if (!sess || !Array.isArray(sess.entries)) continue;
    for (const entry of sess.entries) {
      if (!entry || !Array.isArray(entry.sets) || !entry.sets.length) continue;
      const key = entry.exerciseKey || normalizeKey(entry.exercise);
      const stats = summarizeSets(entry.sets);
      const prev = priorBest.get(key) || { maxKg: 0, best1RM: 0, volume: 0, maxReps: 0, count: 0 };
      priorBest.set(key, {
        maxKg: Math.max(prev.maxKg, stats.maxKg),
        best1RM: Math.max(prev.best1RM, stats.best1RM),
        volume: Math.max(prev.volume, stats.volume),
        maxReps: Math.max(prev.maxReps, stats.maxReps),
        count: prev.count + 1
      });
    }
  }

  const prs = {};
  for (const entry of target.entries) {
    if (!entry || !Array.isArray(entry.sets) || !entry.sets.length) continue;
    const key = entry.exerciseKey || normalizeKey(entry.exercise);
    const best = priorBest.get(key);
    // Só marca PR a partir da 2ª sessão registrada
    if (!best || best.count < 1) continue;

    const stats = summarizeSets(entry.sets);
    const prKg = stats.maxKg > best.maxKg;
    const pr1RM = stats.best1RM > best.best1RM;
    const prVolume = stats.volume > best.volume;
    const prReps = stats.maxKg === 0 && best.maxKg === 0 && stats.maxReps > best.maxReps;

    if (!prKg && !pr1RM && !prVolume && !prReps) continue;

    let badgeLabel = '★ PR Vol';
    if (prKg) badgeLabel = '★ PR';
    else if (pr1RM) badgeLabel = '★ PR 1RM';
    else if (prReps) badgeLabel = '★ PR Reps';

    prs[key] = { prKg, pr1RM, prVolume, prReps, badgeLabel };
  }

  return prs;
}

export function isNewExercisePR(history = [], exerciseKeyOrName, kg, reps) {
  const key = normalizeKey(exerciseKeyOrName);
  const w = roundKg(Number(kg) || 0);
  const r = Math.max(0, Math.round(Number(reps) || 0));
  if (!key || r <= 0 || !Array.isArray(history) || !history.length) return null;

  let bestKg = 0;
  let best1RM = 0;
  let bestReps = 0;
  let foundSessions = 0;

  for (const sess of history) {
    if (!sess || !Array.isArray(sess.entries)) continue;
    const entry = sess.entries.find(e => (e.exerciseKey || normalizeKey(e.exercise)) === key);
    if (!entry || !Array.isArray(entry.sets) || !entry.sets.length) continue;
    foundSessions++;
    const stats = summarizeSets(entry.sets);
    if (stats.maxKg > bestKg) bestKg = stats.maxKg;
    if (stats.best1RM > best1RM) best1RM = stats.best1RM;
    if (stats.maxReps > bestReps) bestReps = stats.maxReps;
  }

  if (foundSessions < 1) return null;

  if (w > bestKg) {
    return { type: 'kg', label: '★ PR' };
  }
  const est = calculateEpley1RM(w, r);
  if (w > 0 && est > best1RM) {
    return { type: '1rm', label: '★ PR 1RM' };
  }
  if (w === 0 && bestKg === 0 && r > bestReps) {
    return { type: 'reps', label: '★ PR Reps' };
  }
  return null;
}
