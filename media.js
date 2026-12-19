import { normalizeKey } from './parser.js';

export const EXERCISE_MEDIA_CATALOG = [
  {
    id: 'crucifixo-inverso',
    title: 'Crucifixo inverso na máquina',
    muscles: 'Posterior de ombro · Trapézio',
    src: './assets/exercises/crucifixo-inverso.jpg',
    match: ['crucifixo inverso', 'peck deck inverso', 'voador inverso']
  },
  {
    id: 'crucifixo-inclinado',
    title: 'Crucifixo inclinado com halteres',
    muscles: 'Peitoral superior',
    src: './assets/exercises/crucifixo-inclinado.jpg',
    match: [['crucifixo', 'inclinado']]
  },
  {
    id: 'crucifixo-maquina',
    title: 'Crucifixo na máquina (Peck Deck)',
    muscles: 'Peitoral maior',
    src: './assets/exercises/crucifixo-maquina.jpg',
    match: ['crucifixo', 'peck deck', 'voador']
  },
  {
    id: 'supino-inclinado',
    title: 'Supino inclinado com halteres',
    muscles: 'Peitoral superior · Deltoide anterior',
    src: './assets/exercises/supino-inclinado.jpg',
    match: [['supino', 'inclinado'], 'incline press']
  },
  {
    id: 'supino-reto',
    title: 'Supino reto',
    muscles: 'Peitoral maior · Tríceps',
    src: './assets/exercises/supino-reto.jpg',
    match: ['supino', 'chest press']
  },
  {
    id: 'rotacao-externa-abducao',
    title: 'Rotação externa em abdução',
    muscles: 'Manguito rotador · Ombro posterior',
    src: './assets/exercises/rotacao-externa-abducao.jpg',
    match: [['rotacao externa', 'abducao']]
  },
  {
    id: 'rotacao-externa',
    title: 'Rotação externa de ombro',
    muscles: 'Manguito rotador',
    src: './assets/exercises/rotacao-externa.jpg',
    match: ['rotacao externa']
  },
  {
    id: 'desenvolvimento',
    title: 'Desenvolvimento de ombros',
    muscles: 'Deltoides · Tríceps',
    src: './assets/exercises/desenvolvimento.jpg',
    match: ['desenvolvimento']
  },
  {
    id: 'elevacao-lateral',
    title: 'Elevação lateral',
    muscles: 'Deltoide lateral',
    src: './assets/exercises/elevacao-lateral.jpg',
    match: ['elevacao lateral']
  },
  {
    id: 'pulldown',
    title: 'Pulldown na polia',
    muscles: 'Dorsal · Grande dorsal',
    src: './assets/exercises/pulldown.jpg',
    match: ['pulldown', 'pull down']
  },
  {
    id: 'puxada-frontal',
    title: 'Puxada frontal',
    muscles: 'Dorsal · Bíceps',
    src: './assets/exercises/puxada-frontal.jpg',
    match: ['puxada', 'puxador alto']
  },
  {
    id: 'remada-unilateral',
    title: 'Remada unilateral (Serrote)',
    muscles: 'Dorsal · Romboides',
    src: './assets/exercises/remada-unilateral.jpg',
    match: [['remada', 'unilateral'], 'serrote']
  },
  {
    id: 'remada-curvada',
    title: 'Remada curvada / Cavalinho',
    muscles: 'Costas · Espessura',
    src: './assets/exercises/remada-curvada.jpg',
    match: [['remada', 'curvada'], 'cavalinho']
  },
  {
    id: 'remada-baixa',
    title: 'Remada baixa sentada',
    muscles: 'Dorsal · Meio das costas',
    src: './assets/exercises/remada-baixa.jpg',
    match: ['remada baixa', 'remada na maquina', 'remada sentada', 'remada']
  },
  {
    id: 'triceps-polia',
    title: 'Tríceps corda na polia',
    muscles: 'Tríceps',
    src: './assets/exercises/triceps-polia.jpg',
    match: ['triceps corda', 'triceps na polia', 'triceps polia', 'triceps barra']
  },
  {
    id: 'rosca-direta',
    title: 'Rosca direta',
    muscles: 'Bíceps',
    src: './assets/exercises/rosca-direta.jpg',
    match: ['rosca direta', 'rosca biceps']
  }
];

export function matchExerciseMedia(exerciseName) {
  const key = normalizeKey(exerciseName);
  if (!key) return null;

  for (const item of EXERCISE_MEDIA_CATALOG) {
    const matched = item.match.some((rule) => {
      if (Array.isArray(rule)) {
        return rule.every((token) => key.includes(token));
      }
      return key.includes(rule);
    });
    if (matched) return item;
  }

  return null;
}
