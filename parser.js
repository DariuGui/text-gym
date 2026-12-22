// Modelo mínimo para orientar quem vai criar ou adaptar um arquivo .md
export const TEMPLATE_MD = `### Dia 1: Peito e Tríceps
| Ordem | Exercício | Séries | Reps | Descanso | Nota Técnica |
| :--- | :--- | :---: | :---: | :---: | :--- |
| Aq. | Aquecimento leve | 2 | 15 | 45s | Opcional (ativar nas opções) |
| 1 | Supino inclinado com halteres | 4 | 8–10 | 90s | Controle na descida |
| 2A | Elevação lateral *(Superset)* | 3 | 12–15 | — | Direto para o 2B |
| 2B | Tríceps corda *(Superset)* | 3 | 12–15 | 60s | Última série até a falha |`;

// Treino padrão embutido (treino_ppl_upper_otimizado.md)
export const DEFAULT_MD = `### Dia 1: Push (Peito, Ombro Anterior/Lateral e Tríceps)
| Ordem | Exercício | Séries | Reps | Descanso | Nota Técnica |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Aq.** | Rotação externa + Supino inclinado leve | 2 | 15 / 12 | 45s | Manguito e articulação |
| **1** | **Supino inclinado com halteres** | 4 | 8–10 | 90s–2m | Foco na porção superior do peito |
| **2** | **Supino reto na máquina ou barra** | 3 | 8–12 | 90s | Carga principal |
| **3** | **Desenvolvimento com halteres (sentado)** | 3 | 8–12 | 90s | Controle total na descida |
| **4** | **Crucifixo na máquina (Peck Deck)** | 3 | 12–15 | 60s | Drop-set na última série até a falha |
| **5A** | **Elevação lateral com halteres** *(Superset)* | 3 | 12–15 | — | Última série até a falha + parciais |
| **5B** | **Tríceps corda na polia** *(Superset)* | 3 | 12–15 | 75s | Última série até a falha concêntrica |

### Dia 2: Pull (Costas, Posterior de Ombro e Bíceps)
| Ordem | Exercício | Séries | Reps | Descanso | Nota Técnica |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Aq.** | Pulldown braços estendidos + Puxada leve | 2 | 15 / 12 | 45s | Ativação escapular |
| **1** | **Puxada frontal aberta** | 4 | 8–12 | 90s | Puxar com os cotovelos |
| **2** | **Remada curvada com barra ou cavalinho** | 3 | 8–10 | 90s–2m | Foco em espessura de costas |
| **3** | **Remada baixa sentada (triângulo)** | 3 | 10–12 | 90s | Alongar bem a dorsal à frente |
| **4** | **Pulldown na polia (corda ou barra reta)** | 3 | 12–15 | 60s | Rest-pause na última série até a falha |
| **5A** | **Crucifixo inverso na máquina** *(Superset)* | 3 | 12–15 | — | Última série até a falha estrita |
| **5B** | **Rosca direta (barra W ou halteres)** *(Superset)* | 3 | 10–12 | 75s | Última série até a falha sem roubar |

### Dia 3: Legs (Quadríceps, Posterior, Glúteo e Panturrilha)
| Ordem | Exercício | Séries | Reps | Descanso | Nota Técnica |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Aq.** | Mobilidade quadril/tornozelo + Extensora leve | 2 | 10 / 15 | 45s | Preparar joelhos e tornozelos |
| **1** | **Agachamento livre, Hack ou Smith** | 4 | 6–10 | 2 min | Construtor principal |
| **2** | **Leg Press 45°** | 3 | 10–12 | 90s | Pés firmes na largura dos ombros |
| **3** | **Stiff com halteres ou barra** | 3 | 8–10 | 90s | Foco no alongamento posterior |
| **4** | **Mesa ou cadeira flexora** | 3 | 10–12 | 75s | Rest-pause na última série até a falha |
| **5** | **Cadeira extensora** | 3 | 12–15 | 60s | Drop-set na última série até a falha |
| **6A** | **Cadeira abdutora** *(Superset)* | 3 | 12–15 | — | Última série até a falha |
| **6B** | **Panturrilha em pé ou no Leg Press** *(Superset)* | 4 | 12–15 | 60s | Pausa de 1s no alongamento |

### Dia 4: Upper + Core (Tronco Completo + Abdômen)
| Ordem | Exercício | Séries | Reps | Descanso | Nota Técnica |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Aq.** | Face pull leve + Peck Deck leve | 2 | 15 / 12 | 45s | Saúde escapular |
| **1A** | **Supino inclinado na máquina** *(Superset)* | 3 | 10–12 | — | Foco em estabilidade |
| **1B** | **Puxada supinada ou neutra** *(Superset)* | 3 | 10–12 | 90s | Segundo estímulo de dorsal |
| **2** | **Remada unilateral com halter (Serrote)** | 3 | 10–12/lado | 60s | Correção de assimetrias |
| **3** | **Elevação lateral na polia** | 4 | 12–15 | 60s | Última série até a falha |
| **4A** | **Tríceps francês no cabo** *(Superset)* | 3 | 10–12 | — | Última série até a falha |
| **4B** | **Rosca martelo com halteres** *(Superset)* | 3 | 10–12 | 75s | Última série até a falha |
| **5A** | **Abdominal infra (paralela/banco)** *(Superset)* | 3 | 12–15 | — | Falha concêntrica em todas as séries |
| **5B** | **Abdominal supra na polia (Crunch)** *(Superset)* | 3 | 12–15 | 60s | Falha concêntrica em todas as séries |`;

export function cleanMd(s) {
  return (s || '').replace(/\*\*/g, '').replace(/\*/g, '').replace(/`/g, '').trim();
}

export function normalizeKey(str) {
  return cleanMd(str)
    .replace(/\(superset\)/gi, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseSingleDuration(part) {
  const p = String(part || '').toLowerCase().trim();
  if (!p || /^[\s—–-]+$/.test(p) || /direto|sem\s+descanso/.test(p)) return 0;

  // Formato "1:30"
  const colonMatch = p.match(/(\d+)\s*:\s*(\d{1,2})/);
  if (colonMatch) {
    return parseInt(colonMatch[1], 10) * 60 + parseInt(colonMatch[2], 10);
  }

  // Formato composto: "1m30", "1m 30s", "2 min", "90s"
  const minMatch = p.match(/(\d+(?:[.,]\d+)?)\s*(?:min(?:utos?)?|m)(?![a-z])/);
  const secAfterMin = p.match(/(?:min(?:utos?)?|m)\s*(\d+)\s*(?:seg(?:undos?)?|s)?/);
  const secMatch = p.match(/(\d+)\s*(?:seg(?:undos?)?|s)(?![a-z])/);

  if (minMatch) {
    const mins = parseFloat(minMatch[1].replace(',', '.'));
    const extraSec = secAfterMin ? parseInt(secAfterMin[1], 10) : 0;
    return Math.round(mins * 60) + extraSec;
  }
  if (secMatch) {
    return parseInt(secMatch[1], 10);
  }
  const numMatch = p.match(/\d+/);
  return numMatch ? parseInt(numMatch[0], 10) : 60;
}

export function parseRestSeconds(str) {
  if (str == null) return 60;
  const trimmed = String(str).trim();
  if (!trimmed || /^[\s—–-]+$/.test(trimmed) || /direto|sem\s+descanso/i.test(trimmed)) return 0;
  // Quebra intervalos como "90s–2m", "1 a 2 min", "60 a 90s" e usa o limite inferior
  const rangeParts = trimmed.split(/\s*(?:–|—|-|\ba\b|\/)\s*/i).filter(Boolean);
  let first = rangeParts[0];
  // Se o primeiro número vier sem unidade (ex: "1 a 2 min"), herda a unidade do próximo termo
  if (rangeParts.length > 1 && /^\d+(?:[.,]\d+)?$/.test(first.trim())) {
    const unitMatch = rangeParts[1].toLowerCase().match(/(min(?:utos?)?|m|seg(?:undos?)?|s)(?![a-z])/);
    if (unitMatch) first = `${first} ${unitMatch[1]}`;
  }
  return parseSingleDuration(first);
}

/**
 * Detecta prescrições por tempo na coluna Reps (ex.: "45s", "30–45s", "1 min", "1:30", "30s/lado").
 * Retorna a duração em segundos (limite inferior para intervalos) ou null se for prescrição por repetições.
 */
export function parseTimePrescriptionSeconds(repsStr) {
  const raw = String(repsStr || '').trim();
  if (!raw || /^[\s—–-]+$/.test(raw)) return null;
  const cleaned = raw.replace(/\/\s*(?:lado|cada|perna|bra[cç]o)s?\b/gi, '').trim();
  const hasClock = /\d+\s*:\s*\d{1,2}/.test(cleaned);
  const hasTimeUnit = /\d+(?:[.,]\d+)?\s*(?:seg(?:undos?)?|s|min(?:utos?)?|m)(?![a-z])/i.test(cleaned);
  if (!hasClock && !hasTimeUnit) return null;

  const sec = parseRestSeconds(cleaned);
  return sec > 0 ? sec : null;
}

export function splitTableRow(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  // Split ignorando \| escapado (sem lookbehind para compatibilidade ampla)
  const cols = [];
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\' && t[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (t[i] === '|') {
      cols.push(cleanMd(cur));
      cur = '';
    } else {
      cur += t[i];
    }
  }
  cols.push(cleanMd(cur));
  return cols;
}

export function isSeparatorRow(line) {
  const t = line.trim();
  if (!t.includes('|') || !t.includes('-')) return false;
  const cells = splitTableRow(t);
  return cells.length >= 2 && cells.every(c => /^:?-{2,}:?$/.test(c.trim()));
}

export function mapHeaderColumns(headerCells) {
  const map = { order: -1, name: -1, sets: -1, reps: -1, rest: -1, notes: -1 };
  headerCells.forEach((cell, idx) => {
    const raw = cell.trim();
    const h = normalizeKey(cell);
    if (map.order < 0 && (raw === '#' || /^(ordem|seq|num|pos)/.test(h))) map.order = idx;
    else if (map.name < 0 && /exercicio|movimento|nome/.test(h)) map.name = idx;
    else if (map.sets < 0 && /series?|sets?/.test(h)) map.sets = idx;
    else if (map.reps < 0 && /reps?|repeti/.test(h)) map.reps = idx;
    else if (map.rest < 0 && /descanso|pausa|rest|intervalo/.test(h)) map.rest = idx;
    else if (map.notes < 0 && /nota|obs|tecnic|dica/.test(h)) map.notes = idx;
  });
  // Fallback posicional se o cabeçalho não bateu com os nomes esperados
  if (map.name < 0) map.name = headerCells.length >= 2 ? 1 : 0;
  if (map.order < 0 && headerCells.length >= 4) map.order = 0;
  if (map.sets < 0 && headerCells.length >= 3) map.sets = 2;
  if (map.reps < 0 && headerCells.length >= 4) map.reps = 3;
  if (map.rest < 0 && headerCells.length >= 5) map.rest = 4;
  if (map.notes < 0 && headerCells.length >= 6) map.notes = 5;
  return map;
}

export function parseMarkdown(md, options = {}) {
  const includeWarmup = Boolean(options.includeWarmup);
  const days = [];
  const lines = String(md || '').split(/\r?\n/);
  let activeDay = null;
  let colMap = null;
  let inTable = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    const isTableHeader = line.includes('|') && i + 1 < lines.length && isSeparatorRow(lines[i + 1]);
    const headingMatch = !isTableHeader ? line.match(/^(#{1,4})\s+(.+)$/) : null;
    if (headingMatch) {
      const title = cleanMd(headingMatch[2]);
      activeDay = {
        id: normalizeKey(title).replace(/\s+/g, '-') || `treino-${days.length + 1}`,
        title,
        exercises: []
      };
      days.push(activeDay);
      colMap = null;
      inTable = false;
      continue;
    }

    if (!activeDay) continue;

    if (!line || !line.includes('|')) {
      inTable = false;
      colMap = null;
      continue;
    }

    // Detecta cabeçalho olhando se a próxima linha é separador | :--- |
    if (i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const headerCells = splitTableRow(line);
      colMap = mapHeaderColumns(headerCells);
      inTable = true;
      i++; // pula a linha separadora
      continue;
    }

    if (isSeparatorRow(line)) {
      inTable = true;
      continue;
    }

    if (!inTable) continue;

    const cols = splitTableRow(line);
    if (cols.length < 3 || !colMap) continue;

    const order = colMap.order >= 0 ? (cols[colMap.order] || '') : String(activeDay.exercises.length + 1);
    const rawName = colMap.name >= 0 ? (cols[colMap.name] || '') : '';
    const name = rawName.replace(/\(Superset\)/gi, '').trim();
    if (!name) continue;

    const isWarmup = /^aq\.?/i.test(order) || /\baquec/i.test(name);
    if (isWarmup && !includeWarmup) continue;

    const setsRaw = colMap.sets >= 0 ? cols[colMap.sets] : '3';
    const sets = Math.max(1, parseInt(setsRaw, 10) || 3);
    const reps = colMap.reps >= 0 ? (cols[colMap.reps] || '10') : '10';
    const restRaw = colMap.rest >= 0 ? (cols[colMap.rest] || '60s') : '60s';
    const notes = colMap.notes >= 0 ? (cols[colMap.notes] || '') : '';
    const ssMatch = order.match(/^(\d+)([A-Z])$/i);

    activeDay.exercises.push({
      order,
      supersetGroup: ssMatch ? ssMatch[1] : null,
      supersetLetter: ssMatch ? ssMatch[2].toUpperCase() : null,
      name,
      key: normalizeKey(name),
      sets,
      reps,
      restSeconds: parseRestSeconds(restRaw),
      restRaw,
      notes,
      isWarmup,
      isFailure: /falha|drop[- ]?set|rest[- ]?pause|parciais/i.test(notes)
    });
  }

  // Mantém apenas seções que contêm ao menos 1 exercício válido
  return days.filter(d => d.exercises.length > 0);
}
