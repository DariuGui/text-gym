import { normalizeKey } from './parser.js';

export const STORAGE_MD_KEY = 'treino_md_source';
export const STORAGE_PLANS_KEY = 'treino_md_plans';
export const STORAGE_HISTORY_KEY = 'treino_md_history';
export const STORAGE_SESSION_KEY = 'treino_md_active_session';
export const STORAGE_PREFS_KEY = 'treino_md_prefs';

const DEFAULT_PREFS = {
  includeWarmup: false,
  soundEnabled: true,
  kgStep: 2.5,
  coachEnabled: true,
  largeText: false,
  tempoSecPerSet: 40,
  tempoTransitionSec: 30
};

export function loadPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs) {
  localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
}

export function loadMarkdown(fallbackMd = '') {
  return localStorage.getItem(STORAGE_MD_KEY) || fallbackMd;
}

export function saveMarkdown(md) {
  localStorage.setItem(STORAGE_MD_KEY, md);
}

export function clearMarkdown() {
  localStorage.removeItem(STORAGE_MD_KEY);
}

export function loadSavedPlans() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_PLANS_KEY) || 'null');
    if (Array.isArray(raw)) return raw.filter(p => p && typeof p.id === 'string' && typeof p.md === 'string');
  } catch {}

  // Migra treino antigo salvo em STORAGE_MD_KEY na primeira vez
  const legacyMd = loadMarkdown('');
  if (legacyMd.trim()) {
    const migrated = [{ id: 'treino-salvo', name: 'Treino salvo', md: legacyMd, updatedAt: Date.now() }];
    localStorage.setItem(STORAGE_PLANS_KEY, JSON.stringify(migrated));
    return migrated;
  }
  return [];
}

export function savePlan(name, md) {
  const cleanName = String(name || 'Treino').trim() || 'Treino';
  const id = normalizeKey(cleanName).replace(/\s+/g, '-') || `plano-${Date.now()}`;
  const plans = loadSavedPlans();
  const entry = { id, name: cleanName, md, updatedAt: Date.now() };
  const existingIdx = plans.findIndex(p => p.id === id);
  if (existingIdx >= 0) {
    plans.splice(existingIdx, 1);
  }
  plans.unshift(entry);
  localStorage.setItem(STORAGE_PLANS_KEY, JSON.stringify(plans));
  saveMarkdown(md);
  return entry;
}

export function deletePlan(planId) {
  const plans = loadSavedPlans().filter(p => p.id !== planId);
  localStorage.setItem(STORAGE_PLANS_KEY, JSON.stringify(plans));
  if (!plans.length) {
    clearMarkdown();
  }
  return plans;
}

export function getHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_HISTORY_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveHistoryEntry(entry) {
  const hist = getHistory();
  hist.push(entry);
  localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(hist));
}

export function replaceHistory(entries) {
  localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(entries));
}

export function deleteHistoryEntry(index) {
  const hist = getHistory();
  if (index >= 0 && index < hist.length) {
    hist.splice(index, 1);
    localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(hist));
  }
  return hist;
}

export function validateHistoryImport(rawText) {
  const parsed = JSON.parse(String(rawText || ''));
  if (!Array.isArray(parsed)) {
    throw new Error('Formato inválido');
  }
  const valid = parsed.every(item => item && typeof item.date === 'string' && Array.isArray(item.entries));
  if (!valid) {
    throw new Error('Estrutura de sessões inválida');
  }
  return parsed;
}

export function getLastPerformance(exerciseName, targetSetNumber) {
  const key = normalizeKey(exerciseName);
  const hist = getHistory();
  for (let i = hist.length - 1; i >= 0; i--) {
    const entries = hist[i].entries || [];
    const found = entries.find(e => (e.exerciseKey || normalizeKey(e.exercise)) === key);
    if (found && Array.isArray(found.sets) && found.sets.length) {
      const sameSet = found.sets[targetSetNumber - 1];
      const chosen = sameSet || found.sets[found.sets.length - 1];
      return { kg: chosen.kg, reps: chosen.reps, date: hist[i].date, allSets: found.sets };
    }
  }
  return null;
}

export function formatPtNumber(val) {
  const rounded = Math.round(val * 100) / 100;
  return String(rounded).replace('.', ',');
}

export function getPreviousExerciseSets(exerciseName, beforeIndex = null) {
  const key = normalizeKey(exerciseName);
  const hist = getHistory();
  const startIdx = beforeIndex !== null ? Math.min(beforeIndex - 1, hist.length - 1) : hist.length - 1;
  for (let i = startIdx; i >= 0; i--) {
    const entries = hist[i].entries || [];
    const found = entries.find(e => (e.exerciseKey || normalizeKey(e.exercise)) === key);
    if (found && Array.isArray(found.sets) && found.sets.length > 0) {
      return { date: hist[i].date, sets: found.sets };
    }
  }
  return null;
}

export function computeExerciseEvolution(currentSets, prevSets) {
  if (!Array.isArray(currentSets) || !currentSets.length || !Array.isArray(prevSets) || !prevSets.length) {
    return null;
  }

  const curMaxKg = Math.max(...currentSets.map(s => Number(s.kg) || 0));
  const prevMaxKg = Math.max(...prevSets.map(s => Number(s.kg) || 0));
  const kgDiff = Math.round((curMaxKg - prevMaxKg) * 100) / 100;

  if (kgDiff > 0) {
    return { type: 'kg', diff: kgDiff, label: `+${formatPtNumber(kgDiff)} kg` };
  }

  if (kgDiff === 0) {
    const curTopReps = Math.max(
      ...currentSets.filter(s => (Number(s.kg) || 0) === curMaxKg).map(s => Number(s.reps) || 0)
    );
    const prevTopReps = Math.max(
      ...prevSets.filter(s => (Number(s.kg) || 0) === prevMaxKg).map(s => Number(s.reps) || 0)
    );
    if (curTopReps > prevTopReps) {
      const repsDiff = curTopReps - prevTopReps;
      return { type: 'reps', diff: repsDiff, label: `+${repsDiff} ${repsDiff === 1 ? 'rep' : 'reps'}` };
    }

    if (currentSets.length <= prevSets.length) {
      const curTotalReps = currentSets.reduce((acc, s) => acc + (Number(s.reps) || 0), 0);
      const prevTotalReps = prevSets.reduce((acc, s) => acc + (Number(s.reps) || 0), 0);
      if (curTotalReps > prevTotalReps) {
        const repsDiff = curTotalReps - prevTotalReps;
        return { type: 'reps', diff: repsDiff, label: `+${repsDiff} ${repsDiff === 1 ? 'rep' : 'reps'}` };
      }
    }
  }

  return null;
}

export function loadActiveSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_SESSION_KEY) || 'null');
    if (!raw || !raw.day || !Array.isArray(raw.day.exercises) || !raw.day.exercises.length) return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveActiveSession(payload) {
  localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(payload));
}

export function clearActiveSession() {
  localStorage.removeItem(STORAGE_SESSION_KEY);
}
