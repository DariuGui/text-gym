import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_MD,
  cleanMd,
  normalizeKey,
  parseSingleDuration,
  parseRestSeconds,
  isSeparatorRow,
  splitTableRow,
  mapHeaderColumns,
  parseMarkdown
} from './parser.js';

import {
  getGroupIndices,
  getGroupRestSeconds,
  getNextStep,
  getWorkoutProgress,
  getLocalDateString,
  parseDecimal,
  roundKg,
  parseTargetReps
} from './scheduler.js';

import {
  groupDay,
  estimate,
  fitDay,
  formatTimePlanBanner
} from './tempo.js';

import {
  parseRepRange,
  getCoachSuggestion,
  getNextWorkoutCoachPlan
} from './coach.js';

import {
  calculateEpley1RM,
  buildExerciseProgressCatalog,
  buildWeeklyVolumeSeries,
  computeStreakStats,
  computeSessionPRs,
  isNewExercisePR
} from './progress.js';

test('parseRestSeconds cobre formatos vazios, simples, intervalos e compostos', () => {
  const cases = [
    ['—', 0],
    ['', 0],
    ['direto', 0],
    ['0s', 0],
    ['90s', 90],
    ['2 min', 120],
    ['1,5 min', 90],
    ['90s–2m', 90],
    ['90s–3m', 90],
    ['60 a 90s', 60],
    ['1 a 2 min', 60],
    ['1m30', 90],
    ['1m 30s', 90],
    ['1:30', 90]
  ];

  for (const [input, expected] of cases) {
    assert.equal(parseRestSeconds(input), expected, `Falha para "${input}"`);
  }
});

test('parseSingleDuration e helpers de texto/tabela', () => {
  assert.equal(cleanMd('**Supino** `reto` *leve*'), 'Supino reto leve');
  assert.equal(normalizeKey('**Elevação Lateral** *(Superset)*'), 'elevacao lateral');
  assert.equal(parseSingleDuration('1:30'), 90);
  assert.equal(isSeparatorRow('| :--- | :---: | ---: |'), true);
  assert.equal(isSeparatorRow('--- | ---'), true);
  assert.equal(isSeparatorRow('| 1 | Supino | 3 |'), false);
  assert.deepEqual(
    splitTableRow('| 1 | Supino \\| Máquina | 3 | 10 |'),
    ['1', 'Supino | Máquina', '3', '10']
  );
});

test('parseMarkdown com DEFAULT_MD sem e com aquecimento', () => {
  const withoutWarmup = parseMarkdown(DEFAULT_MD, { includeWarmup: false });
  assert.equal(withoutWarmup.length, 4);
  assert.equal(withoutWarmup[0].exercises.length, 6);
  assert.equal(withoutWarmup[1].exercises.length, 6);
  assert.equal(withoutWarmup[2].exercises.length, 7);
  assert.equal(withoutWarmup[3].exercises.length, 8);
  assert.equal(withoutWarmup.every(d => d.exercises.every(e => !e.isWarmup)), true);

  // Verifica Dia 3 superset desigual 6A (3 séries) e 6B (4 séries, 60s)
  const day3 = withoutWarmup[2];
  const ex6A = day3.exercises.find(e => e.order === '6A');
  const ex6B = day3.exercises.find(e => e.order === '6B');
  assert.equal(ex6A.sets, 3);
  assert.equal(ex6A.restSeconds, 0);
  assert.equal(ex6B.sets, 4);
  assert.equal(ex6B.restSeconds, 60);

  const withWarmup = parseMarkdown(DEFAULT_MD, { includeWarmup: true });
  assert.equal(withWarmup.length, 4);
  assert.equal(withWarmup[0].exercises.length, 7);
  assert.equal(withWarmup[0].exercises[0].isWarmup, true);
  assert.equal(withWarmup[0].exercises[0].order, 'Aq.');
});

test('parseMarkdown aceita tabela sem pipes nas pontas, cabeçalhos alternativos e título sem "Dia X"', () => {
  const md = `## Observações gerais
Este bloco não possui tabela e deve ser ignorado.

## Treino A
# | Movimento | Sets | Reps | Intervalo | Dica
--- | --- | --- | --- | --- | ---
1 | Supino em ordem alternada | 4 | 8-10 | 1m30 | Manter ordem de execução controlada
2 | Remada baixa | 3 | 10-12 | 90s | Segurar 1s atrás`;

  const headerMap = mapHeaderColumns(['#', 'Movimento', 'Sets', 'Reps', 'Intervalo', 'Dica']);
  assert.deepEqual(headerMap, { order: 0, name: 1, sets: 2, reps: 3, rest: 4, notes: 5 });

  const days = parseMarkdown(md);
  assert.equal(days.length, 1);
  assert.equal(days[0].title, 'Treino A');
  assert.equal(days[0].id, 'treino-a');
  assert.equal(days[0].exercises.length, 2);
  assert.equal(days[0].exercises[0].name, 'Supino em ordem alternada');
  assert.equal(days[0].exercises[0].notes, 'Manter ordem de execução controlada');
  assert.equal(days[0].exercises[0].sets, 4);
  assert.equal(days[0].exercises[0].restSeconds, 90);
});

test('parseMarkdown retorna [] para Markdown inválido ou sem tabelas', () => {
  assert.deepEqual(parseMarkdown(''), []);
  assert.deepEqual(parseMarkdown('# Só um título\nTexto solto sem tabela.'), []);
  assert.deepEqual(parseMarkdown('texto aleatório | sem | título'), []);
});

test('getNextStep em exercício simples', () => {
  const exercises = [
    { order: '1', supersetGroup: null, sets: 2, restSeconds: 90 },
    { order: '2', supersetGroup: null, sets: 2, restSeconds: 60 }
  ];

  // Após 1ª série do ex 0 -> continua no ex 0 com 90s
  const s1 = getNextStep(exercises, { 0: [{ kg: 20, reps: 10 }] }, 0);
  assert.deepEqual(s1, { nextIdx: 0, restSeconds: 90, finishedRound: true });

  // Após 2ª série do ex 0 -> avança para ex 1 com descanso do ex 0 (90s)
  const s2 = getNextStep(exercises, { 0: [{ kg: 20, reps: 10 }, { kg: 20, reps: 10 }] }, 0);
  assert.deepEqual(s2, { nextIdx: 1, restSeconds: 90, finishedRound: true });

  // Tudo concluído -> nextIdx -1
  const done = getNextStep(
    exercises,
    {
      0: [{ kg: 20, reps: 10 }, { kg: 20, reps: 10 }],
      1: [{ kg: 15, reps: 12 }, { kg: 15, reps: 12 }]
    },
    1
  );
  assert.deepEqual(done, { nextIdx: -1, restSeconds: 0, finishedRound: true });
});

test('getNextStep em superset igual (5A/5B)', () => {
  const exercises = [
    { order: '5A', supersetGroup: '5', sets: 3, restSeconds: 0 },
    { order: '5B', supersetGroup: '5', sets: 3, restSeconds: 75 }
  ];

  assert.deepEqual(getGroupIndices(exercises, '5'), [0, 1]);
  assert.equal(getGroupRestSeconds(exercises, '5'), 75);

  // Após 5A (S1) -> direto para 5B sem descanso
  const afterA = getNextStep(exercises, { 0: [{ kg: 10, reps: 12 }] }, 0);
  assert.deepEqual(afterA, { nextIdx: 1, restSeconds: 0, finishedRound: false });

  // Após 5B (S1) -> volta para 5A com 75s
  const afterB = getNextStep(
    exercises,
    { 0: [{ kg: 10, reps: 12 }], 1: [{ kg: 25, reps: 12 }] },
    1
  );
  assert.deepEqual(afterB, { nextIdx: 0, restSeconds: 75, finishedRound: true });
});

test('getNextStep em superset desigual (6A 3 séries vs 6B 4 séries)', () => {
  const exercises = [
    { order: '6A', supersetGroup: '6', sets: 3, restSeconds: 0 },
    { order: '6B', supersetGroup: '6', sets: 4, restSeconds: 60 }
  ];

  // 6A completou 3/3 e 6B completou 3/4 -> próxima é a 4ª série de 6B com 60s de descanso
  const completed = {
    0: [{ kg: 40, reps: 12 }, { kg: 40, reps: 12 }, { kg: 40, reps: 12 }],
    1: [{ kg: 80, reps: 15 }, { kg: 80, reps: 15 }, { kg: 80, reps: 15 }]
  };

  const step = getNextStep(exercises, completed, 1);
  assert.deepEqual(step, { nextIdx: 1, restSeconds: 60, finishedRound: true });
});

test('getNextStep saindo de superset para exercício comum usa maior descanso do grupo mesmo saindo por A', () => {
  const exercises = [
    { order: '1A', supersetGroup: '1', sets: 2, restSeconds: 0 },
    { order: '1B', supersetGroup: '1', sets: 2, restSeconds: 90 },
    { order: '2', supersetGroup: null, sets: 3, restSeconds: 60 }
  ];

  // Suponha que o usuário finalizou 1B antes e fechou o bloco em 1A (que tem restSeconds: 0)
  const completed = {
    0: [{ kg: 30, reps: 10 }, { kg: 30, reps: 10 }],
    1: [{ kg: 40, reps: 10 }, { kg: 40, reps: 10 }]
  };

  const step = getNextStep(exercises, completed, 0);
  assert.deepEqual(step, { nextIdx: 2, restSeconds: 90, finishedRound: true });
});

test('getNextStep faz retorno circular quando exercício anterior foi pulado', () => {
  const exercises = [
    { order: '1', supersetGroup: null, sets: 2, restSeconds: 90 },
    { order: '2', supersetGroup: null, sets: 1, restSeconds: 60 },
    { order: '3', supersetGroup: null, sets: 1, restSeconds: 45 }
  ];

  // Usuário pulou o exercício 0 (0/2), completou 1 e acabou de completar 2
  const completed = {
    1: [{ kg: 20, reps: 10 }],
    2: [{ kg: 15, reps: 12 }]
  };

  const step = getNextStep(exercises, completed, 2);
  assert.deepEqual(step, { nextIdx: 0, restSeconds: 45, finishedRound: true });
});

test('getWorkoutProgress, getLocalDateString e utilitários numéricos', () => {
  const exercises = [
    { sets: 3 },
    { sets: 2 }
  ];

  // Série extra não ultrapassa o total planejado
  const prog = getWorkoutProgress(exercises, {
    0: [{ kg: 10, reps: 10 }, { kg: 10, reps: 10 }, { kg: 10, reps: 10 }, { kg: 10, reps: 8 }],
    1: [{ kg: 20, reps: 12 }]
  });
  assert.deepEqual(prog, { done: 4, total: 5, pct: 80 });

  assert.deepEqual(getWorkoutProgress([], {}), { done: 0, total: 0, pct: 0 });

  const localDate = getLocalDateString(new Date(2026, 0, 5, 23, 45, 0));
  assert.equal(localDate, '2026-01-05');

  assert.equal(parseDecimal('12,5'), 12.5);
  assert.equal(parseDecimal(-5), 0);
  assert.equal(roundKg(12.500000001), 12.5);
  assert.equal(parseTargetReps('8–12'), 8);
  assert.equal(parseTargetReps('falha'), 10);
});

// --- tempo.js ---

test('groupDay agrupa simples, superset igual, superset desigual e aquecimento', () => {
  const days = parseMarkdown(DEFAULT_MD, { includeWarmup: true });
  const day3 = days[2]; // Legs: Aq., 1, 2, 3, 4, 5, 6A (3 sér), 6B (4 sér)
  const blocks = groupDay(day3);

  assert.equal(blocks.length, 7);
  assert.equal(blocks[0].isWarmup, true);
  assert.equal(blocks[0].maxRounds, 2);
  assert.equal(blocks[1].isSuperset, false);
  assert.equal(blocks[1].maxRounds, 4);

  const ss6 = blocks[6];
  assert.equal(ss6.isSuperset, true);
  assert.equal(ss6.supersetGroup, '6');
  assert.equal(ss6.maxRounds, 4);
  assert.equal(ss6.originalSets, 7);
  assert.equal(ss6.orderLabel, '6A + 6B');
});

test('estimate calcula duração de simples, superset igual e desigual sem descanso final', () => {
  // Simples: 2 séries * 40s + 1 descanso * 90s + 0 trocas = 170s
  const simpleEst = estimate(
    [{ order: '1', supersetGroup: null, sets: 2, restSeconds: 90 }],
    { secPerSet: 40, transitionSec: 30 }
  );
  assert.equal(simpleEst.totalSets, 2);
  assert.equal(simpleEst.setSeconds, 80);
  assert.equal(simpleEst.restSeconds, 90);
  assert.equal(simpleEst.transitionSeconds, 0);
  assert.equal(simpleEst.totalSeconds, 170);

  // Dois blocos simples (2 sér + 1 sér):
  // S1(ex0): 40s + rest 60s -> S2(ex0): 40s + rest 60s + troca 30s -> S1(ex1): 40s (fim)
  const twoBlocks = estimate(
    [
      { order: '1', supersetGroup: null, sets: 2, restSeconds: 60 },
      { order: '2', supersetGroup: null, sets: 1, restSeconds: 45 }
    ],
    { secPerSet: 40, transitionSec: 30 }
  );
  assert.equal(twoBlocks.totalSets, 3);
  assert.equal(twoBlocks.transitions, 1);
  assert.equal(twoBlocks.transitionSeconds, 30);
  assert.equal(twoBlocks.restSeconds, 120);
  assert.equal(twoBlocks.totalSeconds, 270);

  // Superset desigual: 6A (2 sér, 0s), 6B (3 sér, 60s)
  // 6A1(40)+0 -> 6B1(40)+60 -> 6A2(40)+0 -> 6B2(40)+60 -> 6B3(40) fim
  const uneven = estimate(
    [
      { order: '6A', supersetGroup: '6', sets: 2, restSeconds: 0 },
      { order: '6B', supersetGroup: '6', sets: 3, restSeconds: 60 }
    ],
    { secPerSet: 40, transitionSec: 30 }
  );
  assert.equal(uneven.totalSets, 5);
  assert.equal(uneven.transitions, 0);
  assert.equal(uneven.restSeconds, 120);
  assert.equal(uneven.totalSeconds, 320);
});

test('fitDay respeita orçamento apertado, full, skip e preserva aquecimento', () => {
  const days = parseMarkdown(DEFAULT_MD, { includeWarmup: true });
  const push = days[0]; // Aq. + 1..4 + 5A/5B
  const fullEst = estimate(push, { secPerSet: 40, transitionSec: 30 });

  // Orçamento impossível mesmo com cobertura mínima -> fits: false
  const tooTight = fitDay(push, 3, { secPerSet: 40, transitionSec: 30 });
  assert.equal(tooTight.fits, false);
  assert.ok(tooTight.minNeededMinutes > 3);
  // Aquecimento deve ser mantido inteiro
  assert.equal(tooTight.blocks[0].isWarmup, true);
  assert.equal(tooTight.blocks[0].adaptedSets, tooTight.blocks[0].originalSets);

  // Orçamento intermediário com modo full em ex-1 e skip em ss-5
  const blocks = groupDay(push);
  const b1 = blocks.find(b => b.orderLabel === '1');
  const b5 = blocks.find(b => b.isSuperset);
  const adapted = fitDay(push, Math.max(15, fullEst.totalMinutes - 8), {
    modes: { [b1.id]: 'full', [b5.id]: 'skip' },
    secPerSet: 40,
    transitionSec: 30
  });
  assert.equal(adapted.fits, true);
  assert.ok(adapted.adapted.totalSeconds <= adapted.budgetSeconds);
  assert.equal(adapted.blocks.find(b => b.id === b1.id).adaptedSets, b1.originalSets);
  assert.equal(adapted.blocks.find(b => b.id === b5.id).adaptedSets, 0);
  assert.equal(adapted.blocks[0].adaptedSets, adapted.blocks[0].originalSets);
  assert.ok(adapted.adaptedDay.timePlan.budgetMinutes > 0);

  // Banner de tempo
  const start = new Date(2026, 0, 10, 10, 0, 0).getTime();
  const okBanner = formatTimePlanBanner({ budgetMinutes: 30 }, start, start + 10 * 60 * 1000);
  assert.equal(okBanner.overtime, false);
  assert.equal(okBanner.text, 'Até 10:30 · restam 20:00');
  const overBanner = formatTimePlanBanner({ budgetMinutes: 30 }, start, start + 32 * 60 * 1000);
  assert.equal(overBanner.overtime, true);
  assert.equal(overBanner.text, 'Meta 10:30 atingida · +02:00');
});

// --- coach.js ---

test('parseRepRange interpreta faixas, número fixo, /lado e ignora tempo/AMRAP', () => {
  assert.deepEqual(parseRepRange('8–12'), { min: 8, max: 12, isSingle: false });
  assert.deepEqual(parseRepRange('10-12/lado'), { min: 10, max: 12, isSingle: false });
  assert.deepEqual(parseRepRange('8 a 10'), { min: 8, max: 10, isSingle: false });
  assert.deepEqual(parseRepRange('10'), { min: 10, max: 10, isSingle: true });
  assert.equal(parseRepRange('30s'), null);
  assert.equal(parseRepRange('1 min'), null);
  assert.equal(parseRepRange('1:30'), null);
  assert.equal(parseRepRange('máx'), null);
  assert.equal(parseRepRange('AMRAP'), null);
  assert.equal(parseRepRange('—'), null);
});

test('getCoachSuggestion cobre 1ª vez, dupla progressão, séries incompletas e peso corporal', () => {
  const ex = { name: 'Supino reto', key: 'supino reto', reps: '8–12', sets: 3, isWarmup: false };

  // Sem histórico
  const first = getCoachSuggestion({ exercise: ex, history: [], kgStep: 2.5 });
  assert.equal(first.tone, 'first');
  assert.equal(first.actionable, false);

  // Topo em todas as séries planejadas -> subir carga
  const readyUp = getCoachSuggestion({
    exercise: ex,
    kgStep: 2.5,
    history: [{
      date: '2026-01-01',
      entries: [{ exercise: 'Supino reto', sets: [{ kg: 60, reps: 12 }, { kg: 60, reps: 12 }, { kg: 60, reps: 12 }] }]
    }]
  });
  assert.equal(readyUp.tone, 'up');
  assert.equal(readyUp.suggestedKg, 62.5);
  assert.equal(readyUp.suggestedReps, 8);

  // Topo atingido, porém menos séries que o planejado na carga máxima -> manter carga
  const incompleteSets = getCoachSuggestion({
    exercise: ex,
    kgStep: 2.5,
    history: [{
      date: '2026-01-01',
      entries: [{ exercise: 'Supino reto', sets: [{ kg: 50, reps: 12 }, { kg: 60, reps: 12 }, { kg: 60, reps: 12 }] }]
    }]
  });
  assert.equal(incompleteSets.tone, 'keep');
  assert.equal(incompleteSets.suggestedKg, 60);
  assert.equal(incompleteSets.suggestedReps, 12);

  // Abaixo do topo -> manter carga e buscar +1 rep
  const buildReps = getCoachSuggestion({
    exercise: ex,
    kgStep: 2.5,
    history: [{
      date: '2026-01-01',
      entries: [{ exercise: 'Supino reto', sets: [{ kg: 60, reps: 10 }, { kg: 60, reps: 9 }, { kg: 60, reps: 9 }] }]
    }]
  });
  assert.equal(buildReps.tone, 'keep');
  assert.equal(buildReps.suggestedKg, 60);
  assert.equal(buildReps.suggestedReps, 10);

  // Peso corporal -> progride em reps
  const bw = getCoachSuggestion({
    exercise: { name: 'Barra fixa', key: 'barra fixa', reps: '8–12', sets: 3, isWarmup: false },
    kgStep: 2.5,
    history: [{
      date: '2026-01-01',
      entries: [{ exercise: 'Barra fixa', sets: [{ kg: 0, reps: 10 }, { kg: 0, reps: 9 }] }]
    }]
  });
  assert.equal(bw.tone, 'reps');
  assert.equal(bw.suggestedKg, 0);
  assert.equal(bw.suggestedReps, 11);
});

test('getCoachSuggestion ajusta intra-sessão (max+2 e min-1) e detecta platô/deload em 3 sessões', () => {
  const ex = { name: 'Agachamento', key: 'agachamento', reps: '8–12', sets: 3, isWarmup: false };

  // Intra-sessão: > max + 2 -> sobe já
  const intraUp = getCoachSuggestion({
    exercise: ex,
    history: [],
    todaySets: [{ kg: 80, reps: 15 }],
    kgStep: 2.5
  });
  assert.equal(intraUp.tone, 'up');
  assert.equal(intraUp.suggestedKg, 82.5);
  assert.equal(intraUp.suggestedReps, 8);

  // Intra-sessão: < min - 1 -> recua já
  const intraDown = getCoachSuggestion({
    exercise: ex,
    history: [],
    todaySets: [{ kg: 80, reps: 6 }],
    kgStep: 2.5
  });
  assert.equal(intraDown.tone, 'down');
  assert.equal(intraDown.suggestedKg, 77.5);
  assert.equal(intraDown.suggestedReps, 8);

  // Platô 3 sessões abaixo do piso -> deload
  const deloadHistory = [
    { date: '2026-01-01', entries: [{ exercise: 'Agachamento', sets: [{ kg: 100, reps: 7 }, { kg: 100, reps: 7 }, { kg: 100, reps: 6 }] }] },
    { date: '2026-01-08', entries: [{ exercise: 'Agachamento', sets: [{ kg: 100, reps: 7 }, { kg: 100, reps: 6 }, { kg: 100, reps: 6 }] }] },
    { date: '2026-01-15', entries: [{ exercise: 'Agachamento', sets: [{ kg: 100, reps: 6 }, { kg: 100, reps: 6 }, { kg: 100, reps: 6 }] }] }
  ];
  const deload = getCoachSuggestion({ exercise: ex, history: deloadHistory, kgStep: 5 });
  assert.equal(deload.tone, 'down');
  assert.equal(deload.suggestedKg, 95);

  // Platô 3 sessões dentro da faixa -> consolidar (manter carga)
  const plateauHistory = [
    { date: '2026-01-01', entries: [{ exercise: 'Agachamento', sets: [{ kg: 90, reps: 10 }, { kg: 90, reps: 9 }, { kg: 90, reps: 9 }] }] },
    { date: '2026-01-08', entries: [{ exercise: 'Agachamento', sets: [{ kg: 90, reps: 9 }, { kg: 90, reps: 9 }, { kg: 90, reps: 9 }] }] },
    { date: '2026-01-15', entries: [{ exercise: 'Agachamento', sets: [{ kg: 90, reps: 9 }, { kg: 90, reps: 9 }, { kg: 90, reps: 9 }] }] }
  ];
  const consolidate = getCoachSuggestion({ exercise: ex, history: plateauHistory, kgStep: 2.5 });
  assert.equal(consolidate.tone, 'keep');
  assert.equal(consolidate.suggestedKg, 90);
  assert.equal(consolidate.suggestedReps, 10);

  // Fallback para plano salvo em sessão legada sem targetReps
  const nextPlan = getNextWorkoutCoachPlan(
    { entries: [{ exercise: 'Supino reto na máquina ou barra', sets: [{ kg: 60, reps: 12 }, { kg: 60, reps: 12 }, { kg: 60, reps: 12 }] }] },
    [{ date: '2026-01-15', entries: [{ exercise: 'Supino reto na máquina ou barra', sets: [{ kg: 60, reps: 12 }, { kg: 60, reps: 12 }, { kg: 60, reps: 12 }] }] }],
    { plans: [{ id: 'p1', name: 'PPL', md: DEFAULT_MD }], kgStep: 2.5 }
  );
  assert.equal(nextPlan.length, 1);
  assert.equal(nextPlan[0].suggestion.tone, 'up');
});

// --- progress.js ---

test('calculateEpley1RM, buildExerciseProgressCatalog e PRs apenas a partir da 2ª sessão', () => {
  assert.equal(calculateEpley1RM(0, 10), 0);
  assert.equal(calculateEpley1RM(100, 1), 100);
  assert.equal(calculateEpley1RM(100, 10), 133.33);

  const history = [
    {
      date: '2026-01-05',
      dayTitle: 'Dia 1: Push',
      entries: [
        { exercise: 'Supino reto', exerciseKey: 'supino reto', sets: [{ kg: 60, reps: 10 }, { kg: 60, reps: 10 }] },
        { exercise: 'Abdominal supra', exerciseKey: 'abdominal supra', sets: [{ kg: 0, reps: 15 }] }
      ]
    },
    {
      date: '2026-01-12',
      dayTitle: 'Dia 1: Push',
      entries: [
        { exercise: 'Supino reto', exerciseKey: 'supino reto', sets: [{ kg: 65, reps: 8 }, { kg: 65, reps: 8 }] },
        { exercise: 'Abdominal supra', exerciseKey: 'abdominal supra', sets: [{ kg: 0, reps: 18 }] }
      ]
    }
  ];

  const catalog = buildExerciseProgressCatalog(history);
  const supino = catalog.byKey['supino reto'];
  assert.equal(supino.sessionCount, 2);
  assert.equal(supino.points[0].hasPR, false);
  assert.equal(supino.points[1].isPRKg, true);
  assert.equal(supino.prKg, 65);
  assert.equal(supino.deltaKg, 5);
  assert.equal(supino.deltaPct, 8.33);

  const ab = catalog.byKey['abdominal supra'];
  assert.equal(ab.isBodyweight, true);
  assert.equal(ab.deltaReps, 3);
  assert.equal(ab.points[1].isPRReps, true);

  // Sessão 0 nunca gera PR
  assert.deepEqual(computeSessionPRs(history, 0), {});
  // Sessão 1 gera PR de carga para supino e de reps para abdominal
  const prs1 = computeSessionPRs(history, 1);
  assert.equal(prs1['supino reto'].badgeLabel, '★ PR');
  assert.equal(prs1['abdominal supra'].badgeLabel, '★ PR Reps');

  // PR ao vivo
  assert.deepEqual(isNewExercisePR(history, 'Supino reto', 70, 6), { type: 'kg', label: '★ PR' });
  assert.deepEqual(isNewExercisePR(history, 'Supino reto', 65, 10), { type: '1rm', label: '★ PR 1RM' });
  assert.deepEqual(isNewExercisePR(history, 'Abdominal supra', 0, 20), { type: 'reps', label: '★ PR Reps' });
  assert.equal(isNewExercisePR(history, 'Exercício inédito', 100, 10), null);
});

test('buildWeeklyVolumeSeries e computeStreakStats toleram semana atual sem treino', () => {
  // Referência: quarta-feira 2026-01-21
  const ref = new Date(2026, 0, 21, 12, 0, 0);
  const history = [
    {
      date: '2026-01-06', // semana de 05/01
      entries: [{ exercise: 'Supino', sets: [{ kg: 50, reps: 10 }] }]
    },
    {
      date: '2026-01-13', // semana de 12/01 (semana anterior à atual)
      entries: [{ exercise: 'Supino', sets: [{ kg: 60, reps: 10 }] }]
    }
  ];

  const series = buildWeeklyVolumeSeries(history, 8, ref);
  assert.equal(series.length, 8);
  assert.equal(series[7].isCurrent, true);
  assert.equal(series[7].volume, 0);
  assert.equal(series[6].volume, 600);
  assert.equal(series[5].volume, 500);

  const stats = computeStreakStats(history, ref);
  assert.equal(stats.totalSessions, 2);
  assert.equal(stats.totalVolume, 1100);
  assert.equal(stats.currentStreakWeeks, 2);
  assert.equal(stats.bestStreakWeeks, 2);

  // Referência duas semanas depois (2026-01-28) -> sequência zera
  const later = new Date(2026, 0, 28, 12, 0, 0);
  assert.equal(computeStreakStats(history, later).currentStreakWeeks, 0);
});
