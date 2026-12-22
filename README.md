# Treino MD — Executor

Aplicativo offline-first de execução de treinos dirigido por tabelas Markdown (`.md`) — ideal para fichas mantidas no Obsidian ou em texto simples. Construído em HTML, CSS e JavaScript puros (ES Modules nativos, zero dependências externas), utilizável como **APK Android nativo** (via wrapper Kotlin) e como **PWA** no navegador.

## Principais recursos

- **Dirigido por Markdown (`.md` / `.txt`):** importe arquivos, cole ou edite planos direto no app e exporte `.md` quando quiser compartilhar.
- **Execução inteligente:** suporte a séries simples, supersets (iguais ou desiguais), aquecimento opcional, desfazer série, edição durante e após o treino e **notas pessoais por exercício** (ex.: regulagem do banco/máquina).
- **Cronômetro de descanso e isometria:** descanso baseado em timestamp (com Foreground Service e notificação nativa na tela bloqueada no APK Android) + cronômetro integrado para exercícios prescritos por tempo (ex.: `45s`, `1 min`, `1:30`).
- **Coach de progressão:** sugestões de dupla progressão (carga/reps), ajuste intra-sessão e detecção de platô/deload.
- **Treino no tempo:** adapta automaticamente o volume da sessão ao tempo disponível sem alterar seu arquivo `.md`.
- **Progresso & PRs:** gráficos offline (volume semanal, carga, 1RM Epley), sequência semanal, recordes e ferramenta para **renomear/unificar exercícios** no histórico sem perder PRs.
- **Demonstrações visuais offline:** 44 ilustrações de exercícios empacotadas localmente com animação de fases e modo lado a lado.
- **Backup completo JSON (v2):** exporta e importa planos `.md`, histórico, notas pessoais e preferências com opção segura de **Mesclar** ou **Substituir** (compatível com backups antigos v1).

## Estrutura

- `index.html`, `styles.css`, `tempo.css` — interface mobile-first dark, safe areas e modo texto maior
- `parser.js` — parser de tabelas Markdown, durações/isometria e treino exemplo (`DEFAULT_MD`)
- `scheduler.js` — máquina de estados de séries/supersets e cálculo de progresso
- `storage.js` — persistência resiliente em `localStorage`, backup v2 (merge/replace), edição pós-treino, notas e unificação de histórico
- `coach.js` — motor de sugestões de progressão
- `progress.js`, `progress-ui.js` — cálculo e visualização SVG de evolução, PRs e consistência
- `tempo.js` — estimativa e adaptação de treinos por orçamento de tempo
- `media.js`, `assets/exercises/` — catálogo e 44 ilustrações de demonstração offline
- `app.js`, `audio.js`, `demo-sheet.js`, `iso-timer.js`, `sheets.js`, `ui-dialogs.js` — orquestração da UI, áudio/Wake Lock, bottom sheets e diálogos customizados
- `manifest.json`, `icon.svg`, `icon-192.png`, `icon-512.png`, `sw.js` — suporte PWA offline com cache resiliente
- `android/` — wrapper Android em Kotlin (`com.treinomd.app`) com `RestTimerService`, SAF e importação via "Abrir com / Compartilhar" (veja [`android/README.md`](./android/README.md))
- `tests.mjs` — testes unitários e de integridade sem dependências (`node:test`)

## Como rodar localmente

Por usar ES Modules e Service Worker, abra via servidor HTTP local (não via `file://`):

```bash
python3 -m http.server 8000
```

No Windows, caso `python3` não esteja no PATH:

```powershell
py -m http.server 8000
```

Depois acesse `http://localhost:8000`.

## Como rodar os testes

Requer Node.js 20+:

```bash
node --test tests.mjs
```

## Publicação

- **APK Android (principal):** veja o passo a passo completo em [`android/README.md`](./android/README.md) para gerar a keystore de release, configurar os 4 secrets no GitHub e gerar APKs assinados via `.github/workflows/android-apk.yml`.
- **PWA (GitHub Pages):** em **Settings → Pages**, use **Deploy from a branch** (`main` / `/ (root)`). Ao atualizar arquivos estáticos, incremente `CACHE_NAME` em `sw.js`.
