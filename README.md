# Treino MD — Executor

PoC mobile-first de executor de treinos dirigido por tabelas Markdown (`.md`) vindas do Obsidian, construído em HTML, CSS e JavaScript puros (ES Modules nativos), instalável como PWA offline.

## Estrutura

- `index.html` — marcação semântica das telas (Início, Execução, Resumo) e overlay de descanso
- `styles.css` — tema dark mobile-first com safe areas
- `parser.js` — parser de tabelas Markdown, `parseRestSeconds` e treino padrão (`DEFAULT_MD`)
- `scheduler.js` — máquina de estados de séries/supersets, progresso e helpers numéricos/data
- `storage.js` — persistência em `localStorage` e validação de backup JSON
- `app.js` — UI, eventos, cronômetro por timestamp, `Wake Lock`, Web Audio e registro do Service Worker
- `manifest.json`, `icon.svg`, `sw.js` — suporte PWA offline com caminhos relativos (`./`)
- `tests.mjs` — testes unitários sem dependências (`node:test`)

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

Requer Node.js 22+ (ou 20+):

```bash
node --test tests.mjs
```

## Publicação no GitHub Pages

1. Suba todos os arquivos da raiz para um repositório no GitHub.
2. Em **Settings → Pages**, escolha **Deploy from a branch** (`main` / `/ (root)`).
3. Acesse a URL gerada (`https://<usuario>.github.io/<repositorio>/`). Todos os caminhos usam `./`, funcionando normalmente em subpasta.
4. No Chrome do Android, abra o menu e toque em **Adicionar à tela inicial** / **Instalar app**.
5. Sempre que atualizar os arquivos estáticos, incremente `CACHE_NAME` em `sw.js` (ex.: `treino-md-v2`) para renovar o cache offline.
