# Produção na Hostinger: aos.newnext.tech em Docker, com login

## Contexto

Esta versão do use-acp (chat, Software Factory + Kanban e Observability) vai para produção em **https://aos.newnext.tech**, na VPS da Hostinger. A VPS é uma KVM 2: 2 vCPUs, 8 GB de RAM, Ubuntu 24.04 com Docker, IP 189.24.9.14 e alias SSH `n8n-prod`. Decisões do usuário:

- Só três motores: **Claude, Codex e Antigravity (agy/Gemini)**, cada um com **chave de API**. **Sem OpenCode.**
- **Só um usuário.** Uma **tela de login** com senha forte fica na frente de tudo.
- **O Newio e o Agents Teams saem por completo da produção:** nenhum processo, nenhuma rota, nada no menu. O código dos dois continua no repositório, porque o dev local usa.
- **O launchpad roda na VPS também**, com Next e Strapi, para os ADWs ds_*.
- Memória: **swap + limites**.
- Empacotamento: **uma imagem "app"** com o backend, os 5 hubs, o kanban worker e o launchpad, mais o Postgres e um gate Caddy. O build roda na própria VPS, por SSH.
- **Dentro do container `app`, os processos rodam numa sessão tmux `av`, no formato do `scripts/av.sh`.** Cada painel reinicia o seu processo se ele cair e grava log em arquivo. Os hubs falam com o navegador por **WebSocket**, pelo caminho `/acp/<agente>`.

O que já existe na VPS e muda o desenho:

- A stack `n8n-stack` (`/opt/n8n-stack`) já ocupa as portas 80/443 com o Caddy. O Caddyfile fica em `/opt/n8n-stack/services/Caddyfile`, na rede `shared_network`.
- Livre: cerca de **4,3 GB de RAM e nenhum swap**. O docling sozinho usa 1,8 GB.
- O DNS de `newnext.tech` é da Hostinger: `n8n` → 189.24.9.14. **Não existe registro `aos`.**

Base: `docs/09-producao-aws/` já faz o diagnóstico para a AWS (localhost fixo, nenhuma autenticação, logins interativos). Este plano é a versão enxuta dele, para um usuário numa VPS.

## Arquitetura

```
Internet ──443──> caddy (n8n-stack, TLS) ── aos.newnext.tech ──> aos-web:8080 (rede shared_network)
aos-web (Caddy, nosso):
  /login, /use-acp/login*, /api/auth/*  → livres (tela de login)
  todo o resto → forward_auth → app:3010/api/auth/check (401 → redireciona para /login)
  /use-acp/*                → arquivos estáticos do build (demo/dist)
  /api/*                    → app:3010
  /acp/<agente>/*           → app:<porta> com WebSocket (claude 3003, codex 3005, agy 3007, software-factory 3009)
app (imagem única, tini → deploy/av-prod.sh → sessão tmux `av`, usuário não-root):
  painéis: backend :3010 | kanban worker (--max 1) | launchpad `yarn dev` (Next :3000, Strapi :1337)
           hub 3003 Claude | 3005 Codex | 3007 agy | 3009 Factory  (tráfego completo, sem --quiet)
  entrar: ssh -t n8n-prod docker exec -it aos-app tmux attach -t av
  volumes: /workspaces (repos e launchpad), /home/app (~/.claude, ~/.codex, ~/.gemini)
observability-db (Postgres 17, volume, sem porta publicada)
```

- Nenhuma porta do nosso projeto é publicada no host. A única entrada é o Caddy do n8n → `aos-web`.
- Dentro do container `app`, o `localhost` continua valendo. Os bridges, o guardian, o chooser e o `npx` absoluto funcionam sem mudança.
- **Node 22 (≥ 22.18) na imagem.** Ele roda o `.ts` direto e o `node:sqlite`, e serve ao Strapi do launchpad, que pede Node ≤ 22.x. Se algum teste só passar no Node 24, o fallback é um Node 22 separado só para o launchpad.

## Estágios

Um commit por estágio. Paro em cada checkpoint. As regras de sempre:

- Os commits levam só os arquivos do estágio.
- Biome roda só nos meus arquivos, e `pnpm lint:ci` no repositório.
- Vitest com `--maxWorkers=2`.
- Nada aponta para os hubs do `av`.

| # | Estágio | Mexe em |
|---|---|---|
| 0 | Pendências e branch | árvore atual, `demo/HOSTINGER-PROD-PLAN.md` |
| 1 | Sem OpenCode | `demo/lib/agents.ts`, `configs/sssf.config.yaml`, `adw-catalog.ts`, `backend/src/config.ts`, testes |
| 2 | Configuração de produção | `demo/lib/agents.ts`, `lib/guardian/view-model.ts`, `components/app-sidebar.tsx`, `acp-demo.tsx`, `backend/src/{app,config}.ts`, `routes/fs.ts`, `software-factory-acp/memory-guard.ts`, `agy-acp/index.ts` |
| 3 | Login | `backend/src/auth/*`, `backend/src/app.ts`, `demo/login.html`, `demo/login.tsx`, `vite.config.ts`, sidebar (botão Sair), `scripts/hash-password.ts` |
| 4 | Imagens, tmux e compose | `deploy/{Dockerfile,compose.yml,Caddyfile,av-prod.sh,run-loop.sh,agy-settings.json,.env.example,up.sh}`, `.dockerignore` |
| 5 | Deploy na VPS | VPS (swap, DNS, `/opt/aos`, Caddyfile do n8n), nada no repo |
| 6 | Docs e push | `docs/10-producao-hostinger/*`, `docs/README.md` |

### Estágio 0: pendências e branch nova

1. Commitar na `feat/ds-component-parity`, em commits separados por assunto:
   - `scripts/av.sh` e os docs de `00-visao-geral` (incluindo `sessao-av.md`);
   - os docs novos de `negocios/` e `apresentacao/`;
   - `.env.example.local` (`CLOUDFLARE_TOKEN`), o svg do logo e a linha tmux no `README.md`;
   - os mods `.claude/skills/prompt-cache-control` e `session-time-machine`.

   Antes de cada commit, conferir que não há segredo nos arquivos.

   **Ficam de fora, como o usuário escolheu:** `.playwright-mcp/` e `demo/.ds-run.tmp.ts`.
2. Criar `feat/producao-hostinger` a partir dela e salvar este plano como `demo/HOSTINGER-PROD-PLAN.md`.

**Checkpoint:** `git status` mostra só os dois itens que ficaram de fora.

### Estágio 1: sem OpenCode

- `agents.ts`: remover a entrada `opencode`.
- O Agents Teams não muda. Ele sai da produção no estágio 2 e continua igual no dev, com os times de OpenCode.
- `sssf.config.yaml`: o planner passa de opencode para claude, e o texto do preset em `adw-catalog.ts` acompanha.
- `DEFAULT_GUARDIAN_HUB_PORTS` sem a porta 3006.
- **Continuam como estão:** o enum do Newio, a observability, as migrations e os fixtures dos testes, que são inofensivos.
- `av.sh` não muda. O painel 3006 só fica sem uso.
- **Atualizar:** `config.test.ts`, que confere se os presets batem com os arquivos.

**Checkpoint:** `pnpm test`, os dois typechecks e `lint:ci` passam.

### Estágio 2: configuração de produção (o dev fica igual)

Sem nenhuma variável nova, o comportamento é exatamente o de hoje, inclusive no build do GitHub Pages.

- **URL dos hubs no navegador:**
  - `VITE_ACP_HUB_BASE=/acp` faz o navegador usar `wss://<host>/acp/<id>/message`, e `/status` pelo mesmo prefixo;
  - o `wsUrl` interno (localhost) continua servindo ao factory e ao kanban;
  - `guardian/view-model.ts:37` e `app-sidebar.tsx:593` passam a achar o agente pelo id, não pela porta da URL.
- **Agentes visíveis:** `VITE_ACP_AGENTS=claude,codex,agy,software-factory` filtra o `AGENT_CONFIGS` no build. Em produção, o Agents Teams e o Custom Harness não aparecem no seletor nem no guardian. Sem a variável, a lista é a de hoje.
- **Newio desligado:**
  - `NEWIO_ENABLED=false` no backend: não monta `/api/newio` nem cria o daemon token;
  - `VITE_NEWIO=off` no build: some a aba e a rota `#/newio`.
- **Guardian:** em produção, `GUARDIAN_HUB_PORTS=3003,3005,3007,3009`, sem a 3008.
- **`/api/fs`:** a raiz vem de `FS_ROOT` (em produção, `/workspaces`). O padrão continua `homedir()`.
- **`memory-guard.ts`:** quando existir, ler o limite do cgroup (`/sys/fs/cgroup/memory.max` e `memory.current`), não o `/proc/meminfo` do host.
- **agy:** a mensagem de erro de login passa a citar `GEMINI_API_KEY`.

**Checkpoint:**
- testes novos: URL com e sem base, filtro de agentes, fs root, cgroup;
- `pnpm test`, typecheck e lint;
- `pnpm demo` com e sem as variáveis.

### Estágio 3: tela de login

- **Backend (`backend/src/auth/`):**
  - `POST /api/auth/login` recebe `{user, password}`;
  - confere a senha contra `AUTH_PASSWORD_HASH` (scrypt do `node:crypto`, `timingSafeEqual`) e o usuário contra `AUTH_USER`;
  - se bater, grava o cookie `aos_session`, assinado com HMAC (`SESSION_SECRET`), `HttpOnly`, `Secure`, `SameSite=Strict`, válido por 7 dias.
  - `GET /api/auth/check` responde 204 ou 401; é a rota do `forward_auth`.
  - `POST /api/auth/logout` apaga o cookie.
  - **Limite de tentativas:** 5 falhas a cada 15 min por IP dão 429. `trust proxy` está ligado.
  - **Defesa em profundidade:** com auth ligado, todo `/api` vindo de fora do loopback exige sessão. O factory, o kanban e o tracer falam com o backend por 127.0.0.1 e não passam por isso.
  - **Sem `AUTH_PASSWORD_HASH`, o auth fica desligado:** o dev segue igual.
- **Tela de login:**
  - uma segunda entrada no Vite (`demo/login.html` + `login.tsx`), com os mesmos componentes shadcn e o mesmo tema do app, e o logo;
  - campos usuário e senha, mensagens de erro e de bloqueio.
- **App:**
  - botão "Sair" no sidebar;
  - um 401 nas chamadas `/api` leva para `/login`.
- **Script:** `scripts/hash-password.ts` gera o hash; serve também para trocar a senha depois.

**Checkpoint:**
- testes de rota: login certo, senha errada, 429, check com e sem cookie, cookie adulterado;
- testes e typecheck;
- a tela de login aberta numa preview isolada (fixture, sem hubs), seguindo a regra de preview segura.

### Estágio 4: imagens e compose (`deploy/`)

- **`Dockerfile` em vários estágios:**
  - `build` roda `pnpm install --frozen-lockfile` e o `pnpm demo` com `VITE_ACP_HUB_BASE=/acp`, `VITE_ACP_AGENTS=claude,codex,agy,software-factory` e `VITE_NEWIO=off`;
  - `app` usa `node:22-bookworm` e leva:
    - git, tmux, tini, yarn e o Chromium do Playwright com as dependências;
    - o `agy` 1.5.27 pelo instalador oficial;
    - `@agentclientprotocol/claude-agent-acp` (versão fixa) e `codex-acp@1.13.0` instalados na imagem, sem baixar nada pelo npx em runtime;
    - o usuário não-root `app` (uid 1000).
  - `web` é `caddy:2-alpine` com o `demo/dist` e o `deploy/Caddyfile`.
- **`av-prod.sh`** (a sessão tmux de produção):
  - É uma variante do `scripts/av.sh`, que não muda: o dev continua como está.
  - Roda como entrypoint, sob `tini`, e monta a sessão `av` com uma janela e sete painéis com título, no mesmo estilo de layout.
  - Reaproveita a espera em cadeia (`wait --port`): o backend sobe antes do worker, e os hubs antes do worker.
  - Depois fica vivo enquanto a sessão existir. Se a sessão morrer, o container sai e o `restart: unless-stopped` o recria.
- **`run-loop.sh <nome> <comando>`:** é o que roda em cada painel.
  - Executa o comando em laço: quando ele cai, espera 2 s, 4 s e até 30 s, e reinicia.
  - Imprime no painel, com a hora, por que o processo saiu e quando volta.
  - Grava a saída com `tee` em `/var/log/aos/<nome>.log`, no volume `logs`, e gira o arquivo ao passar de 50 MB (mantém 3).
- **Os comandos de cada painel:**
  - os hubs 3003, 3005, 3007 e 3009 sobem com `--host 0.0.0.0` e **sem `--quiet`**: mostram todo o tráfego, como no local. O factory sobe com `--guard software-factory`;
  - o backend roda `node backend/src/server.ts`;
  - o kanban worker roda com `--max 1`;
  - o launchpad roda `yarn dev` em `/workspaces/launchpad`. Se a pasta ainda não existir, o painel avisa e espera.
- **Para entrar:** `ssh -t n8n-prod docker exec -it aos-app tmux attach -t av`. Para sair sem parar nada, `Ctrl-b d`. Para reiniciar um processo, `Ctrl-C` no painel dele: o laço sobe o processo de novo.
- **`compose.yml`** (projeto `aos`):
  - serviços `app`, `web` e `observability-db`;
  - `web` também entra na rede externa `shared_network`;
  - `app` com `mem_limit: 4g` e `memswap_limit: 10g`;
  - rotação de log `json-file` com 10 MB × 3;
  - healthchecks: `/api/health` e o `/status` de cada hub;
  - o container se chama `aos-app`, com `restart: unless-stopped`;
  - volumes `workspaces`, `app-home`, `logs` e `pg-data`.
- **Variáveis por motor:**
  - Claude: `ANTHROPIC_API_KEY`.
  - Codex: `OPENAI_API_KEY` e `DEFAULT_AUTH_REQUEST={"methodId":"api-key"}`. O sandbox `workspace-write` precisa ser testado no Docker; se falhar, `danger-full-access` via `CODEX_CONFIG`, porque o container já é o sandbox.
  - agy: `GEMINI_API_KEY`, mais `agy-settings.json` com `modelProvider: "gemini"`, um modelo Gemini, permissões e workspaces confiáveis.
  - Factory: `FACTORY_API_URL` e `ENGINEER_NAME`, mais o git user name e e-mail.
  - Launchpad: `LAUNCHPAD_STRAPI_ADMIN_TOKEN`.
  - Paths: `FS_ROOT=/workspaces`.
  - Auth: `AUTH_USER`, `AUTH_PASSWORD_HASH` e `SESSION_SECRET`.
- **`.env.example`:** só os nomes. O `.env` real existe só na VPS, com `chmod 600`.
- **`up.sh`:** `git pull`, depois `docker compose build`, depois `up -d`, e o status no fim.

**Checkpoint:** um build local (projeto `aos`, `web` só em `127.0.0.1:8088`, nada do `av` tocado):
- o login funciona;
- `/acp/*` sem cookie dá 401;
- `docker exec -it aos-app tmux attach -t av` mostra os sete painéis;
- um `kill` no processo de um hub faz o painel reiniciá-lo, e o log aparece em `/var/log/aos`.

O teste com chaves reais fica para a VPS, a menos que você prefira testar aqui.

### Estágio 5: deploy na VPS (cada passo com o seu ok, porque mexe em produção)

1. Swapfile de 8 GB, com `vm.swappiness=10`, persistente no `fstab`.
2. DNS na Hostinger, pela API: `A aos` → 189.24.9.14 (e `AAAA` → 2a02:4780:c6:5d18::1).
3. Em `/opt/aos`, clonar o fork público (`UrakFerraz/use-acp`, branch `feat/producao-hostinger`) e criar o `.env` com:
   - `AUTH_*` e `SESSION_SECRET` já preenchidos por mim;
   - **as três chaves de API preenchidas por você**, direto na VPS, para não passarem pelo chat.
4. Fazer backup do Caddyfile do n8n e depois acrescentar só o bloco abaixo, com `caddy reload` (sem reiniciar o n8n):
   ```
   aos.newnext.tech {
     reverse_proxy aos-web:8080
   }
   ```
5. Rodar `deploy/up.sh`.
6. **Launchpad:**
   - uma deploy key de leitura em `UrakFerraz/next-strapi-launchpad`;
   - clonar em `/workspaces/launchpad`;
   - copiar por scp os `.env` do launchpad;
   - `yarn install`.

   **Antes, confirmo com você as mudanças locais não commitadas no launchpad.**

   **O Strapi tem de chegar com todo o conteúdo local:**
   - entradas, rascunhos e publicados;
   - mídia;
   - usuários do admin e API tokens, incluindo o token que o factory usa.

   Os passos:
   - **Cópia do banco:** gerar uma cópia consistente do SQLite local com `sqlite3 strapi/.tmp/data.db ".backup …"`, que funciona mesmo com o Strapi rodando.
   - **Envio:** mandar o banco e o `strapi/public/uploads` inteiro (30 MB), com o Strapi da VPS parado.
   - **Conferência:**
     - um script compara a contagem de linhas de **todas** as tabelas de conteúdo (`sqlite3 … "select count(*)"` em cada tabela, local × VPS), e os arquivos de `uploads` (quantidade e soma de bytes);
     - por fim, um `GET` em cada content type da API do Strapi na VPS, com o mesmo token, compara com o local.

   **Só sigo se tudo bater.**

**Checkpoint, em https://aos.newnext.tech:**
- sem login, redireciona para `/login`;
- com login, um prompt em cada motor (Claude, Codex, agy);
- um run curto do factory (`plan_build_test` num repo de teste);
- um card do Kanban até Review;
- o seletor de agentes mostra só Claude, Codex, Antigravity e Software Factory, e o menu não tem Newio;
- os dashboards de observability;
- um ADW ds_* passa do preflight, com Next e Strapi respondendo;
- o Strapi da VPS tem as mesmas contagens que o local, e a landing abre com conteúdo e imagens;
- `docker stats` dentro do limite, e o n8n intacto.

### Estágio 6: docs e push

`docs/10-producao-hostinger/` cobre:
- a arquitetura;
- o deploy e as atualizações (`up.sh`);
- trocar a senha (`hash-password.ts`, editar o `.env`, reiniciar o `app`);
- a sessão tmux de produção: como entrar, o que cada painel é, como reiniciar um processo, onde ficam os logs (`/var/log/aos`);
- backup (`pg_dump` e o volume `workspaces`);
- a memória.

Link no índice de `docs/`. Depois, `git push -u fork feat/producao-hostinger`, sem PR.

## Riscos

- **RAM:** o launchpad em dev, mais vários agentes, mais o Chromium, pode passar de 4 GB. O swap evita OOM, mas os runs ficam lentos. Se o factory travar, a saída é o upgrade para KVM 4.
- **Sandbox do Codex e login do agy por chave dentro do Docker:** os dois são verificados no estágio 4. Os fallbacks estão descritos lá.
- **Custo:** com chave de API, o cache do Claude dura 5 min. O Codex e o agy aparecem como "sem custo informado" no dashboard.
