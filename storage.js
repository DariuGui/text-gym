import { normalizeKey } from './parser.js';

export const STORAGE_SCHEMA_VERSION = 2;
export const STORAGE_MD_KEY = 'treino_md_source';
export const STORAGE_PLANS_KEY = 'treino_md_plans';
export const STORAGE_HISTORY_KEY = 'treino_md_history';
export const STORAGE_SESSION_KEY = 'treino_md_active_session';
export const STORAGE_PREFS_KEY = 'treino_md_prefs';
export const STORAGE_NOTES_KEY = 'treino_md_exercise_notes';

const DEFAULT_PREFS = {
  includeWarmup: false,
  soundEnabled: true,
  kgStep: 2.5,
  coachEnabled: true,
  largeText: false,
  theme: 'dark',
  tempoSecPerSet: 40,
  tempoTransitionSec: 30
};

let storageErrorHandler = null;

export function setStorageErrorHandler(fn) {
  storageErrorHandler = typeof fn === 'function' ? fn : null;
}

function safeGetItem(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key, value) {
  try {
    localStorage.setItem(key, value);
    return { ok: true, error: null };
  } catch (err) {
    if (storageErrorHandler) {
      try {
        storageErrorHandler(err, key);
      } catch {}
    }
    return { ok: false, error: err };
  }
}

function safeRemoveItem(key) {
  try {
    localStorage.removeItem(key);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err };
  }
}

export async function requestPersistentStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      const already = typeof navigator.storage.persisted === 'function'
        ? await navigator.storage.persisted()
        : false;
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch {}
  return false;
}

export function stripMarkdownExtension(name) {
  return String(name || '').trim().replace(/\.(md|markdown|txt)$/i, '').trim();
}

export function makePlanId(name) {
  const clean = stripMarkdownExtension(name) || String(name || '').trim();
  return normalizeKey(clean).replace(/\s+/g, '-') || `plano-${Date.now()}`;
}

export function generateSessionId() {
  const rand = Math.random().toString(36).slice(2, 8);
  return `sess-${Date.now()}-${rand}`;
}

function sanitizeSet(s) {
  if (!s || typeof s !== 'object') return null;
  const kgRaw = Number(s.kg);
  const repsRaw = Number(s.reps);
  const kg = Number.isFinite(kgRaw) ? Math.round(Math.max(0, kgRaw) * 100) / 100 : 0;
  const reps = Number.isFinite(repsRaw) ? Math.max(0, Math.round(repsRaw)) : 0;
  return { kg, reps };
}

function sanitizeSessionEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.date !== 'string' || !raw.date.trim() || !Array.isArray(raw.entries)) return null;

  const entries = [];
  let totalSets = 0;
  let totalVolume = 0;

  for (const item of raw.entries) {
    if (!item || typeof item !== 'object') continue;
    const exercise = String(item.exercise || '').trim();
    if (!exercise || !Array.isArray(item.sets)) continue;
    const sets = item.sets.map(sanitizeSet).filter(Boolean);
    if (!sets.length) continue;

    const cleanItem = {
      exercise,
      exerciseKey: String(item.exerciseKey || '').trim() || normalizeKey(exercise),
      sets
    };
    if (item.targetReps) cleanItem.targetReps = String(item.targetReps);
    if (Number.isFinite(Number(item.plannedSets)) && Number(item.plannedSets) > 0) {
      cleanItem.plannedSets = Math.round(Number(item.plannedSets));
    }

    entries.push(cleanItem);
    for (const s of sets) {
      totalSets++;
      totalVolume += s.kg * s.reps;
    }
  }

  const durationRaw = Number(raw.durationMin);
  const completedAtRaw = Number(raw.completedAt);

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null,
    date: raw.date.trim(),
    completedAt: Number.isFinite(completedAtRaw) && completedAtRaw > 0 ? completedAtRaw : null,
    dayId: typeof raw.dayId === 'string' ? raw.dayId : '',
    dayTitle: typeof raw.dayTitle === 'string' && raw.dayTitle.trim() ? raw.dayTitle.trim() : 'Treino',
    durationMin: Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : 1,
    totalSets,
    totalVolume: Math.round(totalVolume),
    entries
  };
}

function computeSessionFingerprint(sess) {
  const firstEx = sess.entries?.[0]?.exerciseKey || normalizeKey(sess.entries?.[0]?.exercise || '');
  const setsSig = (sess.entries || [])
    .map(e => `${e.exerciseKey || normalizeKey(e.exercise)}:${(e.sets || []).map(s => `${s.kg}x${s.reps}`).join(',')}`)
    .join(';');
  return `${sess.date}|${sess.dayId || sess.dayTitle}|${sess.durationMin || 0}|${firstEx}|${setsSig}`;
}

export function loadPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(safeGetItem(STORAGE_PREFS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs) {
  const merged = { ...DEFAULT_PREFS, ...(prefs || {}) };
  return safeSetItem(STORAGE_PREFS_KEY, JSON.stringify(merged));
}

export function loadMarkdown(fallbackMd = '') {
  return safeGetItem(STORAGE_MD_KEY) || fallbackMd;
}

export function saveMarkdown(md) {
  return safeSetItem(STORAGE_MD_KEY, md);
}

export function clearMarkdown() {
  return safeRemoveItem(STORAGE_MD_KEY);
}

export function loadSavedPlans() {
  try {
    const raw = JSON.parse(safeGetItem(STORAGE_PLANS_KEY) || 'null');
    if (Array.isArray(raw)) {
      return raw.filter(p => p && typeof p.id === 'string' && typeof p.md === 'string');
    }
  } catch {}

  // Migra treino antigo salvo em STORAGE_MD_KEY na primeira vez
  const legacyMd = loadMarkdown('');
  if (legacyMd.trim()) {
    const migrated = [{ id: 'treino-salvo', name: 'Treino salvo', md: legacyMd, updatedAt: Date.now() }];
    safeSetItem(STORAGE_PLANS_KEY, JSON.stringify(migrated));
    return migrated;
  }
  return [];
}

export function findPlanByName(name, excludePlanId = null) {
  const cleanName = stripMarkdownExtension(name) || String(name || '').trim();
  if (!cleanName) return null;
  const targetId = makePlanId(cleanName);
  const plans = loadSavedPlans();
  return plans.find(p => p.id !== excludePlanId && (p.id === targetId || makePlanId(p.name) === targetId)) || null;
}

export function savePlan(name, md, { editingPlanId = null } = {}) {
  const cleanName = stripMarkdownExtension(name) || String(name || 'Treino').trim() || 'Treino';
  const id = makePlanId(cleanName);
  const plans = loadSavedPlans();
  const entry = { id, name: cleanName, md: String(md || ''), updatedAt: Date.now() };

  // Remove o plano original se estiver renomeando e remove qualquer colisão no novo ID
  const filtered = plans.filter(p => p.id !== id && (!editingPlanId || p.id !== editingPlanId));
  filtered.unshift(entry);
  safeSetItem(STORAGE_PLANS_KEY, JSON.stringify(filtered));
  saveMarkdown(entry.md);
  return entry;
}

export function deletePlan(planId) {
  const plans = loadSavedPlans().filter(p => p.id !== planId);
  safeSetItem(STORAGE_PLANS_KEY, JSON.stringify(plans));
  if (!plans.length) {
    clearMarkdown();
  }
  return plans;
}

export function getHistory() {
  try {
    const raw = JSON.parse(safeGetItem(STORAGE_HISTORY_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveHistoryEntry(entry) {
  const hist = getHistory();
  const withMeta = {
    ...entry,
    id: entry.id || generateSessionId(),
    completedAt: entry.completedAt || Date.now()
  };
  hist.push(withMeta);
  const res = safeSetItem(STORAGE_HISTORY_KEY, JSON.stringify(hist));
  return { ...res, entry: withMeta, index: hist.length - 1 };
}

export function replaceHistory(entries) {
  return safeSetItem(STORAGE_HISTORY_KEY, JSON.stringify(entries));
}

export function deleteHistoryEntry(index) {
  const hist = getHistory();
  if (index >= 0 && index < hist.length) {
    hist.splice(index, 1);
    safeSetItem(STORAGE_HISTORY_KEY, JSON.stringify(hist));
  }
  return hist;
}

export function deleteHistoryEntryById(sessionId, fallbackIndex = null) {
  const hist = getHistory();
  let idx = sessionId ? hist.findIndex(s => s && s.id === sessionId) : -1;
  if (idx < 0 && fallbackIndex !== null && fallbackIndex >= 0 && fallbackIndex < hist.length) {
    idx = fallbackIndex;
  }
  if (idx >= 0) {
    hist.splice(idx, 1);
    safeSetItem(STORAGE_HISTORY_KEY, JSON.stringify(hist));
  }
  return hist;
}

export function updateHistorySet(sessionIndex, entryIndex, setIndex, { kg, reps }) {
  const hist = getHistory();
  const sess = hist[sessionIndex];
  if (!sess || !Array.isArray(sess.entries)) return null;
  const exEntry = sess.entries[entryIndex];
  if (!exEntry || !Array.isArray(exEntry.sets) || !exEntry.sets[setIndex]) return null;

  const cleanKg = Math.round(Math.max(0, Number(kg) || 0) * 100) / 100;
  const cleanReps = Math.max(1, Math.round(Number(reps) || 1));
  exEntry.sets[setIndex] = { kg: cleanKg, reps: cleanReps };

  let totalSets = 0;
  let totalVolume = 0;
  for (const item of sess.entries) {
    for (const s of (item.sets || [])) {
      totalSets++;
      totalVolume += (Number(s.kg) || 0) * (Number(s.reps) || 0);
    }
  }
  sess.totalSets = totalSets;
  sess.totalVolume = Math.round(totalVolume);

  safeSetItem(STORAGE_HISTORY_KEY, JSON.stringify(hist));
  return { session: sess, historyIndex: sessionIndex };
}

// --- Notas pessoais por exercício ---

export function loadExerciseNotes() {
  try {
    const raw = JSON.parse(safeGetItem(STORAGE_NOTES_KEY) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        out[k] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getExerciseNote(exerciseKeyOrName) {
  const key = normalizeKey(exerciseKeyOrName);
  if (!key) return '';
  const notes = loadExerciseNotes();
  return notes[key] || '';
}

export function saveExerciseNote(exerciseKeyOrName, noteText) {
  const key = normalizeKey(exerciseKeyOrName);
  if (!key) return { ok: false, error: null };
  const notes = loadExerciseNotes();
  const clean = String(noteText || '').trim();
  if (clean) {
    notes[key] = clean;
  } else {
    delete notes[key];
  }
  return safeSetItem(STORAGE_NOTES_KEY, JSON.stringify(notes));
}

// --- Renomear / unificar exercício no histórico ---

export function mergeExerciseKeyInHistory(fromKeyOrName, targetName) {
  const fromKey = normalizeKey(fromKeyOrName);
  const cleanTargetName = String(targetName || '').trim();
  const toKey = normalizeKey(cleanTargetName);
  if (!fromKey || !toKey || !cleanTargetName) {
    return { updatedSessions: 0, updatedEntries: 0, targetKey: toKey };
  }

  const hist = getHistory();
  let updatedSessions = 0;
  let updatedEntries = 0;

  for (const sess of hist) {
    if (!sess || !Array.isArray(sess.entries)) continue;
    let touched = false;
    for (const entry of sess.entries) {
      const k = entry.exerciseKey || normalizeKey(entry.exercise);
      if (k === fromKey) {
        entry.exercise = cleanTargetName;
        entry.exerciseKey = toKey;
        updatedEntries++;
        touched = true;
      }
    }
    if (touched) updatedSessions++;
  }

  if (updatedEntries > 0) {
    safeSetItem(STORAGE_HISTORY_KEY, JSON.stringify(hist));
  }

  // Migra nota pessoal associada se existir
  if (fromKey !== toKey) {
    const notes = loadExerciseNotes();
    if (notes[fromKey]) {
      if (!notes[toKey]) {
        notes[toKey] = notes[fromKey];
      } else if (!notes[toKey].includes(notes[fromKey])) {
        notes[toKey] = `${notes[toKey]} · ${notes[fromKey]}`;
      }
      delete notes[fromKey];
      safeSetItem(STORAGE_NOTES_KEY, JSON.stringify(notes));
    }
  }

  return { updatedSessions, updatedEntries, targetKey: toKey };
}

// --- Backup Completo v2 (com compatibilidade total com JSON v1) ---

export function createFullBackupPayload() {
  return {
    app: 'treino-md',
    schemaVersion: STORAGE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    history: getHistory(),
    plans: loadSavedPlans(),
    prefs: loadPrefs(),
    exerciseNotes: loadExerciseNotes()
  };
}

export function parseAndValidateBackup(rawText) {
  const parsed = JSON.parse(String(rawText || ''));

  // Formato legado v1: array simples de sessões
  if (Array.isArray(parsed)) {
    const history = [];
    for (const item of parsed) {
      const clean = sanitizeSessionEntry(item);
      if (!clean) {
        throw new Error('Estrutura de sessões inválida');
      }
      history.push(clean);
    }
    return {
      schemaVersion: 1,
      history,
      plans: null,
      prefs: null,
      exerciseNotes: null
    };
  }

  // Formato v2: objeto estruturado
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Formato inválido');
  }

  if (!Array.isArray(parsed.history)) {
    throw new Error('Backup sem lista de histórico válida');
  }

  const history = [];
  for (const item of parsed.history) {
    const clean = sanitizeSessionEntry(item);
    if (!clean) {
      throw new Error('Estrutura de sessões inválida no backup');
    }
    history.push(clean);
  }

  let plans = null;
  if (Array.isArray(parsed.plans)) {
    plans = parsed.plans
      .filter(p => p && typeof p.md === 'string' && p.md.trim())
      .map((p) => {
        const cleanName = stripMarkdownExtension(p.name) || String(p.name || 'Treino').trim() || 'Treino';
        return {
          id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : makePlanId(cleanName),
          name: cleanName,
          md: p.md,
          updatedAt: Number.isFinite(Number(p.updatedAt)) ? Number(p.updatedAt) : Date.now()
        };
      });
  }

  let prefs = null;
  if (parsed.prefs && typeof parsed.prefs === 'object' && !Array.isArray(parsed.prefs)) {
    prefs = { ...DEFAULT_PREFS, ...parsed.prefs };
  }

  let exerciseNotes = null;
  if (parsed.exerciseNotes && typeof parsed.exerciseNotes === 'object' && !Array.isArray(parsed.exerciseNotes)) {
    exerciseNotes = {};
    for (const [k, v] of Object.entries(parsed.exerciseNotes)) {
      const cleanKey = normalizeKey(k);
      if (cleanKey && typeof v === 'string' && v.trim()) {
        exerciseNotes[cleanKey] = v.trim();
      }
    }
  }

  return {
    schemaVersion: Number(parsed.schemaVersion) || STORAGE_SCHEMA_VERSION,
    history,
    plans,
    prefs,
    exerciseNotes
  };
}

export function validateHistoryImport(rawText) {
  const parsed = parseAndValidateBackup(rawText);
  return parsed.history;
}

export function applyBackupImport(parsedBackup, { mode = 'merge' } = {}) {
  if (!parsedBackup || !Array.isArray(parsedBackup.history)) {
    throw new Error('Backup inválido');
  }

  let addedSessions = 0;
  let totalSessions = 0;
  let addedPlans = 0;
  let totalPlans = 0;

  if (mode === 'replace') {
    const nextHist = parsedBackup.history.map(s => ({
      ...s,
      id: s.id || generateSessionId()
    }));
    replaceHistory(nextHist);
    addedSessions = nextHist.length;
    totalSessions = nextHist.length;

    if (Array.isArray(parsedBackup.plans)) {
      safeSetItem(STORAGE_PLANS_KEY, JSON.stringify(parsedBackup.plans));
      if (parsedBackup.plans[0]?.md) {
        saveMarkdown(parsedBackup.plans[0].md);
      } else {
        clearMarkdown();
      }
      addedPlans = parsedBackup.plans.length;
      totalPlans = parsedBackup.plans.length;
    } else {
      totalPlans = loadSavedPlans().length;
    }

    if (parsedBackup.prefs) {
      savePrefs(parsedBackup.prefs);
    }

    if (parsedBackup.exerciseNotes) {
      safeSetItem(STORAGE_NOTES_KEY, JSON.stringify(parsedBackup.exerciseNotes));
    }
  } else {
    // Modo mesclar (seguro): não apaga sessões nem planos existentes
    const existingHist = getHistory();
    const seenIds = new Set(existingHist.map(s => s?.id).filter(Boolean));
    const seenFps = new Set(existingHist.map(computeSessionFingerprint));
    const mergedHist = [...existingHist];

    for (const sess of parsedBackup.history) {
      const fp = computeSessionFingerprint(sess);
      if ((sess.id && seenIds.has(sess.id)) || seenFps.has(fp)) continue;
      const toAdd = { ...sess, id: sess.id || generateSessionId() };
      mergedHist.push(toAdd);
      seenIds.add(toAdd.id);
      seenFps.add(fp);
      addedSessions++;
    }

    mergedHist.sort((a, b) => {
      const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (dCmp !== 0) return dCmp;
      return (Number(a.completedAt) || 0) - (Number(b.completedAt) || 0);
    });
    replaceHistory(mergedHist);
    totalSessions = mergedHist.length;

    const existingPlans = loadSavedPlans();
    if (Array.isArray(parsedBackup.plans)) {
      const byId = new Map(existingPlans.map(p => [p.id, p]));
      for (const p of parsedBackup.plans) {
        const cur = byId.get(p.id);
        if (!cur) {
          byId.set(p.id, p);
          addedPlans++;
        } else if ((Number(p.updatedAt) || 0) > (Number(cur.updatedAt) || 0)) {
          byId.set(p.id, p);
        }
      }
      const nextPlans = Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      safeSetItem(STORAGE_PLANS_KEY, JSON.stringify(nextPlans));
      if (nextPlans[0]?.md) saveMarkdown(nextPlans[0].md);
      totalPlans = nextPlans.length;
    } else {
      totalPlans = existingPlans.length;
    }

    if (parsedBackup.exerciseNotes) {
      const existingNotes = loadExerciseNotes();
      const nextNotes = { ...parsedBackup.exerciseNotes, ...existingNotes };
      safeSetItem(STORAGE_NOTES_KEY, JSON.stringify(nextNotes));
    }
  }

  return {
    mode,
    addedSessions,
    totalSessions,
    addedPlans,
    totalPlans,
    importedPrefs: mode === 'replace' && Boolean(parsedBackup.prefs)
  };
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
    const raw = JSON.parse(safeGetItem(STORAGE_SESSION_KEY) || 'null');
    if (!raw || !raw.day || !Array.isArray(raw.day.exercises) || !raw.day.exercises.length) return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveActiveSession(payload) {
  return safeSetItem(STORAGE_SESSION_KEY, JSON.stringify(payload));
}

export function clearActiveSession() {
  return safeRemoveItem(STORAGE_SESSION_KEY);
}
