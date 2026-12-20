import { normalizeKey, parseMarkdown } from './parser.js';
import { roundKg } from './scheduler.js';
import { formatPtNumber } from './storage.js';

export function parseRepRange(repsStr) {
  const raw = String(repsStr || '').trim();
  if (!raw || /^[\s—–-]+$/.test(raw)) return null;

  // Ignora termos livres / até a falha / AMRAP
  if (/\b(m[aá]x(?:imo)?|amrap|falha|livre)\b/i.test(raw)) return null;

  // Ignora prescrições por tempo (ex.: 30s, 45 seg, 1 min, 1m, 1:30)
  if (/\d+\s*:\s*\d{1,2}/.test(raw)) return null;
  if (/\d+\s*(?:seg(?:undos?)?|s|min(?:utos?)?|m)(?![a-z])/i.test(raw)) return null;

  const cleaned = raw.replace(/\/\s*(?:lado|cada|perna|bra[cç]o)s?\b/gi, '').trim();

  // Intervalo: "8–12", "8-12", "8 a 12"
  const rangeMatch = cleaned.match(/(\d+)\s*(?:–|—|-|\ba\b)\s*(\d+)/i);
  if (rangeMatch) {
    const a = parseInt(rangeMatch[1], 10);
    const b = parseInt(rangeMatch[2], 10);
    if (a <= 0 || b <= 0) return null;
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    return { min, max, isSingle: min === max };
  }

  // Número único: "10"
  const singleMatch = cleaned.match(/^\s*(\d+)\s*$/);
  if (singleMatch) {
    const n = parseInt(singleMatch[1], 10);
    if (n <= 0) return null;
    return { min: n, max: n, isSingle: true };
  }

  return null;
}

export function getExerciseSessions(history, exerciseKeyOrName) {
  const key = normalizeKey(exerciseKeyOrName);
  if (!key || !Array.isArray(history)) return [];

  const sessions = [];
  for (let i = 0; i < history.length; i++) {
    const sess = history[i];
    if (!sess || !Array.isArray(sess.entries)) continue;
    const found = sess.entries.find(e => (e.exerciseKey || normalizeKey(e.exercise)) === key);
    if (!found || !Array.isArray(found.sets) || !found.sets.length) continue;

    const sets = found.sets.map(s => ({
      kg: roundKg(Number(s.kg) || 0),
      reps: Math.max(0, Math.round(Number(s.reps) || 0))
    }));
    const topKg = Math.max(...sets.map(s => s.kg));
    const totalVolume = sets.reduce((sum, s) => sum + s.kg * s.reps, 0);
    const maxReps = Math.max(...sets.map(s => s.reps));

    sessions.push({
      date: sess.date || '',
      sets,
      topKg,
      totalVolume,
      maxReps,
      targetReps: found.targetReps || null,
      plannedSets: found.plannedSets || null
    });
  }

  return sessions;
}

function formatTarget(kg, reps, { plus = false, bodyweight = false } = {}) {
  const repStr = plus ? `${reps}+` : `${reps}`;
  if (bodyweight || kg <= 0) {
    return `${repStr} reps`;
  }
  return `${formatPtNumber(kg)} kg × ${repStr}`;
}

export function getCoachSuggestion({ exercise, history = [], todaySets = [], kgStep = 2.5 } = {}) {
  if (!exercise || exercise.isWarmup) return null;

  const range = parseRepRange(exercise.reps);
  if (!range) return null;

  const step = Math.max(0.5, Number(kgStep) || 2.5);
  const key = exercise.key || normalizeKey(exercise.name);
  const sessions = getExerciseSessions(history, key);
  const lastSession = sessions.length ? sessions[sessions.length - 1] : null;
  const plannedSets = Math.max(1, Number(exercise.originalSets || exercise.sets || lastSession?.plannedSets || 1));

  // Séries 2+ (ajuste intra-sessão)
  if (Array.isArray(todaySets) && todaySets.length > 0) {
    const lastToday = {
      kg: roundKg(Number(todaySets[todaySets.length - 1].kg) || 0),
      reps: Math.max(0, Math.round(Number(todaySets[todaySets.length - 1].reps) || 0))
    };
    const nextSetIdx = todaySets.length;
    const prevSameSet = lastSession?.sets?.[nextSetIdx] || null;

    if (lastToday.kg > 0 && lastToday.reps > range.max + 2) {
      const nextKg = roundKg(lastToday.kg + step);
      return {
        tone: 'up',
        badge: 'Suba a carga',
        targetLabel: formatTarget(nextKg, range.min, { plus: true }),
        reason: `Você fez ${lastToday.reps} reps (acima da faixa). Suba +${formatPtNumber(step)} kg já.`,
        suggestedKg: nextKg,
        suggestedReps: range.min,
        actionable: true,
        isBodyweight: false,
        range
      };
    }

    if (lastToday.kg > 0 && lastToday.reps < range.min - 1 && roundKg(lastToday.kg - step) > 0) {
      const nextKg = roundKg(lastToday.kg - step);
      return {
        tone: 'down',
        badge: 'Recue a carga',
        targetLabel: formatTarget(nextKg, range.min, { plus: true }),
        reason: `Ficou em ${lastToday.reps} reps (abaixo de ${range.min}). Alivie −${formatPtNumber(step)} kg.`,
        suggestedKg: nextKg,
        suggestedReps: range.min,
        actionable: true,
        isBodyweight: false,
        range
      };
    }

    if (lastToday.kg === 0) {
      const baseReps = prevSameSet && prevSameSet.kg === 0
        ? Math.max(range.min, prevSameSet.reps + 1)
        : Math.max(range.min, lastToday.reps);
      return {
        tone: 'reps',
        badge: 'Mais repetições',
        targetLabel: formatTarget(0, baseReps, { bodyweight: true, plus: true }),
        reason: prevSameSet && prevSameSet.kg === 0
          ? `Na última vez foram ${prevSameSet.reps} reps. Tente +1 rep nesta série.`
          : `Peso corporal: mantenha boa forma buscando ${baseReps}+ reps.`,
        suggestedKg: 0,
        suggestedReps: baseReps,
        actionable: true,
        isBodyweight: true,
        range
      };
    }

    if (prevSameSet && roundKg(prevSameSet.kg) === lastToday.kg && prevSameSet.reps < range.max) {
      const nextReps = Math.min(range.max, prevSameSet.reps + 1);
      return {
        tone: 'keep',
        badge: 'Mantenha a carga',
        targetLabel: formatTarget(lastToday.kg, nextReps),
        reason: `Série anterior foi ${prevSameSet.reps} reps com essa carga. Busque +1 rep.`,
        suggestedKg: lastToday.kg,
        suggestedReps: nextReps,
        actionable: true,
        isBodyweight: false,
        range
      };
    }

    const keepReps = Math.min(range.max, Math.max(range.min, lastToday.reps));
    return {
      tone: 'keep',
      badge: 'Mantenha a carga',
      targetLabel: formatTarget(lastToday.kg, keepReps),
      reason: `Mantenha ${formatPtNumber(lastToday.kg)} kg e busque ${keepReps} reps controladas.`,
      suggestedKg: lastToday.kg,
      suggestedReps: keepReps,
      actionable: true,
      isBodyweight: false,
      range
    };
  }

  // Sem histórico (primeira vez)
  if (!lastSession) {
    return {
      tone: 'first',
      badge: 'Primeira vez',
      targetLabel: range.isSingle ? `${range.min} reps` : `${range.min}–${range.max} reps`,
      reason: `Escolha uma carga para ${range.max} reps deixando 1–2 na reserva.`,
      suggestedKg: null,
      suggestedReps: range.min,
      actionable: false,
      isBodyweight: false,
      range
    };
  }

  const { topKg } = lastSession;

  // Peso corporal (0 kg)
  if (topKg <= 0) {
    const prevTopReps = lastSession.maxReps || range.min;
    const nextReps = prevTopReps + 1;
    return {
      tone: 'reps',
      badge: 'Mais repetições',
      targetLabel: formatTarget(0, nextReps, { bodyweight: true, plus: true }),
      reason: `Última vez: ${prevTopReps} reps. Evolua buscando +1 rep por série.`,
      suggestedKg: 0,
      suggestedReps: nextReps,
      actionable: true,
      isBodyweight: true,
      range
    };
  }

  // Série 1 com histórico e carga > 0 (Dupla Progressão)
  const topKgSets = lastSession.sets.filter(s => s.kg === topKg);
  const allTopHitMax = topKgSets.length > 0 && topKgSets.every(s => s.reps >= range.max);
  const minRepsAtTop = topKgSets.length > 0 ? Math.min(...topKgSets.map(s => s.reps)) : range.min;

  if (allTopHitMax && topKgSets.length >= plannedSets) {
    const nextKg = roundKg(topKg + step);
    return {
      tone: 'up',
      badge: 'Suba a carga',
      targetLabel: formatTarget(nextKg, range.min, { plus: true }),
      reason: `Topo da faixa (${range.max}) em todas as ${plannedSets} séries com ${formatPtNumber(topKg)} kg.`,
      suggestedKg: nextKg,
      suggestedReps: range.min,
      actionable: true,
      isBodyweight: false,
      range
    };
  }

  if (allTopHitMax && topKgSets.length < plannedSets) {
    return {
      tone: 'keep',
      badge: 'Mantenha a carga',
      targetLabel: formatTarget(topKg, range.max),
      reason: `Bateu ${range.max} reps em ${topKgSets.length}/${plannedSets} séries. Complete todas antes de subir.`,
      suggestedKg: topKg,
      suggestedReps: range.max,
      actionable: true,
      isBodyweight: false,
      range
    };
  }

  // Detecção de platô / deload (3 sessões consecutivas)
  if (sessions.length >= 3) {
    const s1 = sessions[sessions.length - 3];
    const s2 = sessions[sessions.length - 2];
    const s3 = sessions[sessions.length - 1];
    const sameTopKg = s1.topKg === topKg && s2.topKg === topKg && s3.topKg === topKg;
    const flatOrDown = s2.totalVolume <= s1.totalVolume && s3.totalVolume <= s2.totalVolume;

    if (sameTopKg && flatOrDown) {
      if (minRepsAtTop < range.min && roundKg(topKg - step) > 0) {
        const nextKg = roundKg(topKg - step);
        return {
          tone: 'down',
          badge: 'Recue a carga',
          targetLabel: formatTarget(nextKg, range.min, { plus: true }),
          reason: `3 sessões estagnadas abaixo de ${range.min} reps. Faça deload para reconstruir.`,
          suggestedKg: nextKg,
          suggestedReps: range.min,
          actionable: true,
          isBodyweight: false,
          range
        };
      }

      const nextReps = Math.min(range.max, Math.max(range.min, minRepsAtTop + 1));
      return {
        tone: 'keep',
        badge: 'Mantenha a carga',
        targetLabel: formatTarget(topKg, nextReps),
        reason: `3 sessões no mesmo patamar. Consolide ${formatPtNumber(topKg)} kg buscando +1 rep.`,
        suggestedKg: topKg,
        suggestedReps: nextReps,
        actionable: true,
        isBodyweight: false,
        range
      };
    }
  }

  // Caso padrão: manter carga e buscar +1 rep até o topo da faixa
  const nextReps = Math.min(range.max, Math.max(range.min, minRepsAtTop + 1));
  return {
    tone: 'keep',
    badge: 'Mantenha a carga',
    targetLabel: formatTarget(topKg, nextReps),
    reason: `Última vez: ${formatPtNumber(topKg)} kg × ${minRepsAtTop}. Busque +1 rep até ${range.max}.`,
    suggestedKg: topKg,
    suggestedReps: nextReps,
    actionable: true,
    isBodyweight: false,
    range
  };
}

export function findExerciseSpecInPlans(exerciseKeyOrName, plans = [], includeWarmup = false) {
  const key = normalizeKey(exerciseKeyOrName);
  if (!key || !Array.isArray(plans)) return null;

  for (const plan of plans) {
    if (!plan || typeof plan.md !== 'string') continue;
    const days = parseMarkdown(plan.md, { includeWarmup });
    for (const day of days) {
      const ex = day.exercises.find(e => (e.key || normalizeKey(e.name)) === key);
      if (ex) {
        return { reps: ex.reps, sets: ex.sets, isWarmup: ex.isWarmup };
      }
    }
  }
  return null;
}

export function getNextWorkoutCoachPlan(
  sessionEntry,
  history = [],
  { plans = [], kgStep = 2.5, includeWarmup = false } = {}
) {
  if (!sessionEntry || !Array.isArray(sessionEntry.entries)) return [];
  const items = [];

  for (const entry of sessionEntry.entries) {
    const exKey = entry.exerciseKey || normalizeKey(entry.exercise);
    const fallbackSpec = (!entry.targetReps || !entry.plannedSets)
      ? findExerciseSpecInPlans(exKey, plans, includeWarmup)
      : null;

    if (fallbackSpec?.isWarmup) continue;

    const reps = entry.targetReps || fallbackSpec?.reps;
    if (!reps) continue;
    const plannedSets = entry.plannedSets || fallbackSpec?.sets || (entry.sets?.length || 1);

    const suggestion = getCoachSuggestion({
      exercise: {
        name: entry.exercise,
        key: exKey,
        reps,
        sets: plannedSets,
        originalSets: plannedSets,
        isWarmup: false
      },
      history,
      todaySets: [],
      kgStep
    });

    if (suggestion && suggestion.actionable) {
      items.push({
        exercise: entry.exercise,
        exerciseKey: exKey,
        suggestion
      });
    }
  }

  return items;
}
