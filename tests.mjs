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
