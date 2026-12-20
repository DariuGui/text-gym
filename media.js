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
    id: 'triceps-frances',
    title: 'Tríceps francês no cabo',
    muscles: 'Tríceps (cabeça longa)',
    src: './assets/exercises/triceps-frances.jpg',
    match: ['triceps frances', 'frances no cabo', 'frances']
  },
  {
    id: 'triceps-polia',
    title: 'Tríceps corda na polia',
    muscles: 'Tríceps',
    src: './assets/exercises/triceps-polia.jpg',
    match: ['triceps corda', 'triceps na polia', 'triceps polia', 'triceps barra']
  },
  {
    id: 'rosca-martelo',
    title: 'Rosca martelo com halteres',
    muscles: 'Bíceps · Braquial · Antebraço',
    src: './assets/exercises/rosca-martelo.jpg',
    match: ['rosca martelo', 'martelo']
  },
  {
    id: 'rosca-direta',
    title: 'Rosca direta',
    muscles: 'Bíceps',
    src: './assets/exercises/rosca-direta.jpg',
    match: ['rosca direta', 'rosca biceps']
  },
  {
    id: 'agachamento-goblet',
    title: 'Agachamento Goblet',
    muscles: 'Quadríceps · Glúteos',
    src: './assets/exercises/agachamento-goblet.jpg',
    match: ['goblet', ['agachamento', 'peso no peito'], ['agachamento', 'calice']]
  },
  {
    id: 'agachamento',
    title: 'Agachamento livre / Hack / Smith',
    muscles: 'Quadríceps · Glúteos',
    src: './assets/exercises/agachamento.jpg',
    match: ['agachamento', 'hack', 'smith']
  },
  {
    id: 'panturrilha',
    title: 'Panturrilha em pé / Leg Press',
    muscles: 'Panturrilha (gastrocnêmio · sóleo)',
    src: './assets/exercises/panturrilha.jpg',
    match: ['panturrilha', 'gemeos']
  },
  {
    id: 'leg-press',
    title: 'Leg Press 45°',
    muscles: 'Quadríceps · Glúteos',
    src: './assets/exercises/leg-press.jpg',
    match: ['leg press', 'legpress'],
    exclude: ['panturrilha', 'gemeos', 'calf']
  },
  {
    id: 'stiff',
    title: 'Stiff com halteres ou barra',
    muscles: 'Posterior de coxa · Glúteos',
    src: './assets/exercises/stiff.jpg',
    match: ['stiff', 'terra romeno', 'rdl']
  },
  {
    id: 'mesa-flexora',
    title: 'Mesa / Cadeira flexora',
    muscles: 'Posterior de coxa',
    src: './assets/exercises/mesa-flexora.jpg',
    match: ['mesa flexora', 'cadeira flexora', 'flexora']
  },
  {
    id: 'cadeira-extensora',
    title: 'Cadeira extensora',
    muscles: 'Quadríceps',
    src: './assets/exercises/cadeira-extensora.jpg',
    match: ['cadeira extensora', 'extensora']
  },
  {
    id: 'cadeira-abdutora',
    title: 'Cadeira abdutora',
    muscles: 'Glúteo médio · Quadril lateral',
    src: './assets/exercises/cadeira-abdutora.jpg',
    match: ['cadeira abdutora', 'abdutora', ['abducao', 'maquina']]
  },
  {
    id: 'cadeira-adutora',
    title: 'Cadeira adutora',
    muscles: 'Adutores (parte interna da coxa)',
    src: './assets/exercises/cadeira-adutora.jpg',
    match: ['cadeira adutora', 'adutora']
  },
  {
    id: 'gluteo-maquina',
    title: 'Glúteo na máquina / Polia',
    muscles: 'Glúteo máximo',
    src: './assets/exercises/gluteo-maquina.jpg',
    match: [['gluteo', 'maquina'], ['gluteo', 'polia'], 'coice', 'tornozeleira']
  },
  {
    id: 'elevacao-pelvica',
    title: 'Elevação pélvica (Hip Thrust)',
    muscles: 'Glúteos',
    src: './assets/exercises/elevacao-pelvica.jpg',
    match: ['elevacao pelvica', 'hip thrust']
  },
  {
    id: 'abdominal-infra',
    title: 'Abdominal infra (paralela/banco)',
    muscles: 'Abdômen inferior · Reto abdominal',
    src: './assets/exercises/abdominal-infra.jpg',
    match: ['abdominal infra', ['abdomen', 'infra']]
  },
  {
    id: 'abdominal-bicicleta',
    title: 'Abdômen bicicleta',
    muscles: 'Abdômen · Oblíquos',
    src: './assets/exercises/abdominal-bicicleta.jpg',
    match: [['abdomen', 'bicicleta'], ['abdominal', 'bicicleta']]
  },
  {
    id: 'abdominal-crunch',
    title: 'Abdominal crunch / supra',
    muscles: 'Reto abdominal',
    src: './assets/exercises/abdominal-crunch.jpg',
    match: ['crunch', 'abdominal supra', 'abdominal na maquina']
  }
];

export function matchExerciseMedia(exerciseName) {
  const key = normalizeKey(exerciseName);
  if (!key) return null;

  for (const item of EXERCISE_MEDIA_CATALOG) {
    if (item.exclude && item.exclude.some((tok) => key.includes(tok))) continue;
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
