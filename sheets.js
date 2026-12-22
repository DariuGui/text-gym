import { normalizeKey, parseMarkdown } from './parser.js';
import { parseDecimal, roundKg } from './scheduler.js';
import { enableSheetSwipeToClose } from './ui-dialogs.js';

export function bindRepeatableButton(btn, onStep) {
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

export function bindFastNumericInput(inputEl, { onEnter, onBlurFormat, onInputChange } = {}) {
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

export function initEditSetSheet({ getPrefs, onSaveWorkoutSet, onSaveHistorySet }) {
  const sheet = document.getElementById('editSetSheet');
  if (!sheet) {
    return { openWorkout() {}, openHistory() {}, close() {}, isOpen: () => false };
  }

  const kickerEl = document.getElementById('editSetKicker');
  const titleEl = document.getElementById('editSetTitle');
  const editKgEl = document.getElementById('editSetKg');
  const editRepsEl = document.getElementById('editSetReps');
  let target = null;

  function close() {
    sheet.classList.remove('open');
    sheet.setAttribute('aria-hidden', 'true');
    target = null;
  }

  function save() {
    if (!target) return;
    const kg = roundKg(parseDecimal(editKgEl.value));
    const reps = Math.max(1, parseInt(String(editRepsEl.value).replace(',', '.'), 10) || 1);
    const currentTarget = target;
    close();
    if (currentTarget.mode === 'history') {
      onSaveHistorySet({ ...currentTarget, kg, reps });
    } else {
      onSaveWorkoutSet({ ...currentTarget, kg, reps });
    }
  }

  function openWorkout({ exIdx, setIdx, exName, kg, reps }) {
    target = { mode: 'workout', exIdx, setIdx };
    kickerEl.textContent = exName;
    titleEl.textContent = `Corrigir série ${setIdx + 1}`;
    editKgEl.value = String(kg);
    editRepsEl.value = String(reps);
    sheet.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');
  }

  function openHistory({ historyIndex, entryIdx, setIdx, exName, kg, reps }) {
    target = { mode: 'history', historyIndex, entryIdx, setIdx };
    kickerEl.textContent = `${exName} · histórico`;
    titleEl.textContent = `Editar série ${setIdx + 1}`;
    editKgEl.value = String(kg);
    editRepsEl.value = String(reps);
    sheet.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');
  }

  bindRepeatableButton(document.getElementById('btnEditKgMinus'), () => {
    const step = Number(getPrefs().kgStep) || 2.5;
    editKgEl.value = String(roundKg(parseDecimal(editKgEl.value) - step));
  });
  bindRepeatableButton(document.getElementById('btnEditKgPlus'), () => {
    const step = Number(getPrefs().kgStep) || 2.5;
    editKgEl.value = String(roundKg(parseDecimal(editKgEl.value) + step));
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
    onEnter: save,
    onBlurFormat: () => {
      editRepsEl.value = String(Math.max(1, parseInt(String(editRepsEl.value).replace(',', '.'), 10) || 1));
    }
  });

  document.getElementById('btnCloseEditSet').addEventListener('click', close);
  document.getElementById('btnSaveEditSet').addEventListener('click', save);
  sheet.addEventListener('click', (e) => {
    if (e.target.id === 'editSetSheet') close();
  });
  enableSheetSwipeToClose(sheet, close);

  return {
    openWorkout,
    openHistory,
    close,
    isOpen: () => sheet.classList.contains('open')
  };
}

export function initExerciseNoteSheet({ getNote, saveNote, onUpdated }) {
  const sheet = document.getElementById('exerciseNoteSheet');
  if (!sheet) {
    return { open() {}, close() {}, isOpen: () => false };
  }

  const titleEl = document.getElementById('noteSheetTitle');
  const inputEl = document.getElementById('exerciseNoteInput');
  const btnSave = document.getElementById('btnSaveExerciseNote');
  const btnClear = document.getElementById('btnClearExerciseNote');
  const btnClose = document.getElementById('btnCloseExerciseNote');
  let activeKey = null;

  function close() {
    sheet.classList.remove('open');
    sheet.setAttribute('aria-hidden', 'true');
    activeKey = null;
  }

  function open({ key, name }) {
    activeKey = key || normalizeKey(name);
    if (!activeKey) return;
    titleEl.textContent = name || 'Exercício';
    inputEl.value = getNote(activeKey);
    sheet.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');
    setTimeout(() => {
      try { inputEl.focus(); } catch {}
    }, 60);
  }

  btnSave.addEventListener('click', () => {
    if (!activeKey) return;
    saveNote(activeKey, inputEl.value);
    close();
    if (typeof onUpdated === 'function') onUpdated();
  });

  btnClear.addEventListener('click', () => {
    if (!activeKey) return;
    inputEl.value = '';
    saveNote(activeKey, '');
    close();
    if (typeof onUpdated === 'function') onUpdated();
  });

  btnClose.addEventListener('click', close);
  sheet.addEventListener('click', (e) => {
    if (e.target.id === 'exerciseNoteSheet') close();
  });
  enableSheetSwipeToClose(sheet, close);

  return {
    open,
    close,
    isOpen: () => sheet.classList.contains('open')
  };
}

export function initRenameExerciseSheet({ getPlans, getIncludeWarmup, mergeExercise, onMerged }) {
  const sheet = document.getElementById('renameExerciseSheet');
  if (!sheet) {
    return { open() {}, close() {}, isOpen: () => false };
  }

  const inputEl = document.getElementById('renameExerciseInput');
  const suggEl = document.getElementById('renameExerciseSuggestions');
  const errEl = document.getElementById('renameExerciseError');
  const btnSave = document.getElementById('btnSaveRenameExercise');
  const btnClose = document.getElementById('btnCloseRenameExercise');

  let fromKey = null;
  let fromName = '';

  function setErr(msg) {
    errEl.textContent = msg || '';
    errEl.classList.toggle('hidden', !msg);
  }

  function close() {
    sheet.classList.remove('open');
    sheet.setAttribute('aria-hidden', 'true');
    fromKey = null;
    fromName = '';
    setErr('');
  }

  function collectPlanExerciseNames(excludeKey) {
    const seen = new Map();
    const plans = getPlans() || [];
    const includeWarmup = Boolean(getIncludeWarmup?.());
    for (const plan of plans) {
      if (!plan?.md) continue;
      const days = parseMarkdown(plan.md, { includeWarmup });
      for (const day of days) {
        for (const ex of day.exercises) {
          const k = ex.key || normalizeKey(ex.name);
          if (k && k !== excludeKey && !seen.has(k)) {
            seen.set(k, ex.name);
          }
        }
      }
    }
    return Array.from(seen.values()).slice(0, 8);
  }

  function open({ exerciseKey, exerciseName }) {
    fromKey = exerciseKey || normalizeKey(exerciseName);
    fromName = exerciseName || '';
    if (!fromKey) return;

    inputEl.value = fromName;
    setErr('');

    const suggestions = collectPlanExerciseNames(fromKey);
    suggEl.replaceChildren();
    if (suggestions.length) {
      suggestions.forEach((name) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip rename-sugg-chip';
        chip.textContent = name;
        chip.addEventListener('click', () => {
          inputEl.value = name;
          setErr('');
        });
        suggEl.appendChild(chip);
      });
      suggEl.classList.remove('hidden');
    } else {
      suggEl.classList.add('hidden');
    }

    sheet.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');
    setTimeout(() => {
      try {
        inputEl.focus();
        inputEl.select();
      } catch {}
    }, 60);
  }

  btnSave.addEventListener('click', () => {
    if (!fromKey) return;
    const targetName = inputEl.value.trim();
    const targetKey = normalizeKey(targetName);
    if (!targetName || !targetKey) {
      setErr('Informe um nome válido para o exercício.');
      return;
    }
    if (targetKey === fromKey && targetName === fromName) {
      close();
      return;
    }
    const result = mergeExercise(fromKey, targetName);
    close();
    if (typeof onMerged === 'function') {
      onMerged({ targetKey: result.targetKey, targetName, result });
    }
  });

  btnClose.addEventListener('click', close);
  sheet.addEventListener('click', (e) => {
    if (e.target.id === 'renameExerciseSheet') close();
  });
  enableSheetSwipeToClose(sheet, close);

  return {
    open,
    close,
    isOpen: () => sheet.classList.contains('open')
  };
}
