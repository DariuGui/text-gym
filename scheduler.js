export function getLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDecimal(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? Math.max(0, val) : 0;
  const cleaned = String(val || '').replace(',', '.').trim();
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? Math.max(0, num) : 0;
}

export function roundKg(val) {
  return Math.round(Math.max(0, val) * 100) / 100;
}

export function parseTargetReps(repsStr) {
  const m = String(repsStr || '').match(/\d+/);
  return m ? Math.max(1, parseInt(m[0], 10)) : 10;
}

export function getGroupIndices(exercises, groupId) {
  if (!groupId) return [];
  return exercises
    .map((ex, idx) => (ex.supersetGroup === groupId ? idx : -1))
    .filter(idx => idx >= 0);
}

export function getGroupRestSeconds(exercises, groupId) {
  const idxs = getGroupIndices(exercises, groupId);
  if (!idxs.length) return 0;
  return Math.max(...idxs.map(i => exercises[i].restSeconds || 0));
}

export function getNextStep(exercises, completedMap, currentIdx) {
  const cur = exercises[currentIdx];
  const remaining = (idx) => (completedMap[idx]?.length || 0) < exercises[idx].sets;

  if (cur.supersetGroup) {
    const groupIdxs = getGroupIndices(exercises, cur.supersetGroup);
    const pos = groupIdxs.indexOf(currentIdx);
    for (let step = 1; step <= groupIdxs.length; step++) {
      const nextPos = (pos + step) % groupIdxs.length;
      const candidate = groupIdxs[nextPos];
      if (remaining(candidate)) {
        const finishedRound = nextPos <= pos;
        const roundRest = finishedRound ? getGroupRestSeconds(exercises, cur.supersetGroup) : 0;
        return { nextIdx: candidate, restSeconds: roundRest, finishedRound };
      }
    }
  } else if (remaining(currentIdx)) {
    return { nextIdx: currentIdx, restSeconds: cur.restSeconds || 0, finishedRound: true };
  }

  // Avança circularmente a partir do próximo exercício para não voltar ao início sem necessidade
  let nextIncomplete = -1;
  for (let step = 1; step < exercises.length; step++) {
    const candidate = (currentIdx + step) % exercises.length;
    if (remaining(candidate)) {
      nextIncomplete = candidate;
      break;
    }
  }
  if (nextIncomplete < 0) {
    return { nextIdx: -1, restSeconds: 0, finishedRound: true };
  }
  const exitRest = cur.supersetGroup
    ? getGroupRestSeconds(exercises, cur.supersetGroup)
    : (cur.restSeconds || 0);
  return { nextIdx: nextIncomplete, restSeconds: exitRest, finishedRound: true };
}

export function getWorkoutProgress(exercises, completedMap) {
  let total = 0;
  let done = 0;
  exercises.forEach((ex, idx) => {
    total += ex.sets;
    done += Math.min(ex.sets, completedMap[idx]?.length || 0);
  });
  return { done, total, pct: total > 0 ? Math.min(100, (done / total) * 100) : 0 };
}
