# Produção com os logins das assinaturas, como no tmux local (em estágios)

## Contexto

A produção em https://aos.newnext.tech (VPS `n8n-prod`, `/opt/aos`, container `aos-app`, sessão tmux `av`) já roda os mesmos processos e painéis do `av` local. A diferença está na autenticação dos motores: na VPS eles usam **chaves de API**, cobradas por token. No local usam os **logins das assinaturas**.

O usuário quer a produção igual ao local. Também decidiu:
- **Preservar as chaves no `.env`**, para fluxos futuros que vão usá-las, mas sem que os motores as usem agora.
- **Não criar fluxos com API** por enquanto.

| Motor | Local hoje | Em produção, depois deste plano |
|---|---|---|
| Claude Code (`claude-agent-acp`) | `~/.claude/.credentials.json` (OAuth da assinatura) | `CLAUDE_CODE_OAUTH_TOKEN`, um token de longa duração da mesma assinatura, gerado por `claude setup-token` |
| Codex (`codex-acp` 1.13.0) | `~/.codex/auth.json`, `auth_mode: chatgpt` | login ChatGPT no container (`codex login --device-auth`), em `/home/node/.codex/auth.json`, no volume `app-home`. O `codex-acp` com `DEFAULT_AUTH_REQUEST={"methodId":"chat-gpt"}` só confirma a conta já logada (`authenticateWithChatGpt`). |
| agy | `~/.gemini/antigravity-cli/antigravity-oauth-token` (conta Google) | `agy login --no-browser` no container, sem `modelProvider: "gemini"` no `settings.json` |

**Logins novos no container, não cópias dos arquivos locais.** Um refresh token usado em duas máquinas ao mesmo tempo pode derrubar uma delas; o caso conhecido é o `auth.json` do Codex.

**Chaves preservadas, mas fora do caminho.** Os adaptadores leem `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`/`CODEX_API_KEY` e `GEMINI_API_KEY`, e uma chave definida vence o login (no Claude Code, `ANTHROPIC_API_KEY` vence o token OAuth). Por isso os valores passam para nomes que nenhum adaptador lê: `AOS_ANTHROPIC_API_KEY`, `AOS_OPENAI_API_KEY` e `AOS_GEMINI_API_KEY`. Os nomes padrão ficam vazios. Um fluxo futuro mapeia de volta o que precisar.

**Consequência:** a produção passa a gastar das mesmas cotas que o uso local, como as janelas de 5 horas.

**Regras de sempre:**
- **branch nova `feat/producao-assinaturas`**, criada a partir de `feat/producao-hostinger` (`3738123`+`66e7da8`), um commit por estágio. A VPS passa a seguir essa branch no estágio 2 (`git fetch fork` + `git checkout feat/producao-assinaturas` em `/opt/aos`; o `up.sh` faz `git pull` da branch atual). Para voltar atrás: `git checkout feat/producao-hostinger` + `up.sh` e devolver as chaves aos nomes padrão (backup do `.env`);
- push para `fork`;
- paro em cada checkpoint;
- os segredos nunca passam pelo chat: tokens e chaves vão de arquivo para arquivo, mascarados.

Este plano vai para o repositório como `demo/HOSTINGER-SUBSCRIPTION-LOGIN-PLAN.md` no estágio 1.

## Estágios

| # | Estágio | Mexe em |
|---|---|---|
| 1 | Repositório pronto para os logins | `deploy/Dockerfile`, `deploy/compose.yml`, `deploy/agy-settings.json`, `deploy/.env.example`, o plano |
| 2 | Chaves guardadas e deploy | `/opt/aos/deploy/.env` na VPS, `deploy/up.sh` |
| 3 | Claude pela assinatura | `.env` da VPS (`CLAUDE_CODE_OAUTH_TOKEN`) |
| 4 | Codex pela assinatura | volume `app-home` (`~/.codex`) |
| 5 | agy pela assinatura | volume `app-home` (`~/.gemini`) |
| 6 | Verificação de ponta a ponta e docs | `docs/10-producao-hostinger/README.md`, memória |

### Estágio 1: repositório pronto para os logins

- Criar `feat/producao-assinaturas` a partir de `feat/producao-hostinger` (árvore limpa, só os dois itens do usuário de fora).

- **`deploy/Dockerfile`:** um link `/usr/local/bin/codex` para o `codex.js` que o `codex-acp` instala (`/usr/local/lib/node_modules/@agentclientprotocol/codex-acp/node_modules/@openai/codex/bin/codex.js`), para o login e o status.
- **`deploy/compose.yml`:** `DEFAULT_AUTH_REQUEST: '{"methodId":"chat-gpt"}'`, com o comentário atualizado. `INITIAL_AGENT_MODE` fica: o sandbox continua indisponível no Docker.
- **`deploy/agy-settings.json`:** sem `modelProvider`. A conta Google é o padrão do agy.
- **`deploy/.env.example`:**
  - `CLAUDE_CODE_OAUTH_TOKEN` na seção dos motores;
  - os três nomes padrão vazios, com a nota de que vencem o login;
  - uma seção "Chaves guardadas para fluxos futuros" com `AOS_*_API_KEY`.
- Salvar este plano como `demo/HOSTINGER-SUBSCRIPTION-LOGIN-PLAN.md`.

**Checkpoint:**
- `docker compose -f deploy/compose.yml config --quiet` (com um `.env` de teste), `bash -n` nos scripts e um `docker build --target app` local até o passo do link, conferindo que `codex --version` responde;
- commit e push.

### Estágio 2: chaves guardadas e deploy

1. Na VPS, um backup do `.env` (`.env.bak-AAAAMMDD`, `chmod 600`).
2. Renomear as chaves: o valor de `ANTHROPIC_API_KEY` vai para `AOS_ANTHROPIC_API_KEY`, e o mesmo para OpenAI e Gemini; os nomes padrão ficam vazios. Tudo num script `sed` que não imprime valores.
3. Em `/opt/aos`: `git fetch origin && git checkout feat/producao-assinaturas` (o clone da VPS chama o fork de `origin`), depois `deploy/up.sh`: reconstrói e recria o `app`.

**Checkpoint:**
- no container, `printenv` mostra os três nomes padrão vazios e os `AOS_*` preenchidos (só o tamanho);
- `codex --version` e `agy --version` respondem;
- os motores conectam mas ainda não respondem prompts. É esperado até os estágios 3 a 5.

### Estágio 3: Claude pela assinatura

1. **O usuário**, no terminal dele, roda `claude setup-token` e grava o token no `.env.local` do use-acp como `CLAUDE_CODE_OAUTH_TOKEN=...`, sem colar no chat.
2. Eu copio do `.env.local` para o `.env` da VPS sem exibir, como foi feito com as chaves, e recrio o `app`.

**Checkpoint:** um prompt no Claude pela internet (login, gateway, `wss://`) responde. No painel da Anthropic, o uso por API não sobe.

### Estágio 4: Codex pela assinatura

1. `codex login --device-auth` numa janela tmux do container (`av`, janela nova `login`).
2. Eu passo ao usuário a URL e o código que aparecem, e ele aprova no navegador com a conta ChatGPT.

**Checkpoint:**
- `codex login status` mostra a conta ChatGPT;
- um prompt no Codex responde, e o comando `pwd && whoami` devolve `/workspaces` e `node`;
- o modelo da sessão é um da assinatura.

### Estágio 5: agy pela assinatura

1. No `settings.json` que já está no volume, remover o `modelProvider`. O arquivo só é criado quando falta, então este passo é manual, uma vez, com backup.
2. `agy login --no-browser` na janela tmux `login`.
3. O usuário abre a URL e me passa o código de autorização, que é de uso único, e eu colo o código no painel.

**Checkpoint:**
- `agy login --status` dá 0;
- `agy models` lista os modelos da conta Google;
- um prompt no agy responde.

### Estágio 6: verificação de ponta a ponta e docs

- **Factory:** um run `plan_build_test` no `/workspaces/smoke-test`, pelo Kanban ou pelo seletor de ADW, com o roster padrão, que usa Claude, Codex e agy. Precisa chegar a um commit no repositório de teste.
- **Launchpad:** um ADW `ds_*` passa do preflight, com o Next e o Strapi respondendo.
- **Memória:** `docker stats` dentro dos 4 GB durante o run.
- **`docs/10-producao-hostinger/README.md`:**
  - a seção "Chaves de API" vira "Login dos motores": os três logins, como renovar (o token do Claude dura cerca de 1 ano; Codex e agy renovam sozinhos e, se caírem, repetem o estágio 4 ou 5) e a cota compartilhada com o local;
  - a seção das chaves guardadas `AOS_*`;
  - as pendências atualizadas.
- **Memória:** atualizar `aos-production-hostinger.md`.

**Checkpoint:** commit e push; o resumo do run e o que ficou pendente.
