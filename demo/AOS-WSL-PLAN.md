# O AOS de produção trabalhando nas pastas do WSL

## Contexto

Hoje o AOS de produção (aos.newnext.tech) só alcança as pastas da VPS:
- o seletor de pastas lê o `FS_ROOT=/workspaces` do backend;
- os hubs (Claude, Codex, agy, Software Factory) e o worker do Kanban rodam dentro do `aos-app`.

O usuário quer trabalhar nos mesmos projetos nos dois lugares, pela mesma interface. O launchpad, por exemplo, está em `/workspaces/launchpad` e em `~/dev/launchpad`, e o git (push e pull no GitHub) mantém os dois em dia.

**Decisões do usuário (2026-12-17):**
- **Escopo:** chat, Factory e Kanban sobre as pastas do WSL.
- **Conexão:** um túnel SSH reverso, aberto pelo WSL.
- **Projetos:** o mesmo projeto nos dois lugares, sincronizado pelo git.

**Ideia central:**
- **O WSL vira um "nó".** O túnel leva os hubs locais e o seletor de pastas local até o gateway da VPS, e leva o backend da VPS até o WSL.
- **No AOS aparecem os agentes "(WSL)"**, ao lado dos da VPS.
- **Cada card do Kanban diz em que máquina roda.**
- **Algumas ADWs só rodam na VPS** (`lp_release`, `lp_revert`, `lp_content`), mesmo num card do WSL, porque precisam do deployer e do Strapi de produção.

## Arquitetura

```
navegador → aos.newnext.tech → aos-web (login)
  /acp/claude/*            → app:3003                (VPS, como hoje)
  /acp/wsl-claude/*        → tunnel:13003 ──ssh -R──→ WSL localhost:3003 (o hub do tmux av)
  /acp/wsl-codex/*         → tunnel:13005 ─────────→ WSL :3005
  /acp/wsl-agy/*           → tunnel:13007 ─────────→ WSL :3007
  /acp/wsl-software-factory/* → tunnel:13109 ──────→ WSL :3109 (factory do nó)
  /wsl/api/fs/*            → tunnel:13010 ─────────→ WSL backend :3010 /api/fs (só o seletor de pastas)
WSL 127.0.0.1:23010 ──ssh -L──→ app:3010 (backend da VPS: o worker e os runs do nó)
```

- **`aos-tunnel`:** um container novo, com Alpine e openssh, na rede do projeto `aos`.
  - Publica só `127.0.0.1:2222` no host. O WSL entra com `ssh -J n8n-prod -p 2222 tunnel@127.0.0.1`.
  - Nada muda no sshd da VPS, e nenhuma porta nova fica aberta para a internet.
  - A chave do nó entra com `restrict,port-forwarding`, `permitlisten` só nas cinco portas e `permitopen="app:3010"`. Sem shell.
- **Os hubs de chat do WSL são os que já rodam no tmux `av`** (3003, 3005, 3007).
- **O factory do nó é um hub separado, na porta 3109**, que manda os runs para o backend da VPS (`FACTORY_API_URL=http://127.0.0.1:23010/api`). Com isso, os runs do WSL aparecem na página Factory e no progresso dos cards em produção. O factory local (3009) continua servindo o AOS local.
- **Autenticação do nó:** o backend da VPS aceita `Authorization: Bearer $AOS_NODE_TOKEN`, comparado em tempo constante, só em `/api/kanban/worker/*` e `/api/factory/ingest`. Todo o resto continua exigindo a sessão.

## Estágios

Um commit por estágio, na branch nova `feat/aos-wsl` (a partir de `feat/launchpad-producao`), com push para o `fork` e uma parada em cada checkpoint. O plano vai para o repositório como `demo/AOS-WSL-PLAN.md`.

| # | Estágio | Toca |
|---|---|---|
| 0 | Branch e plano no repositório | `demo/AOS-WSL-PLAN.md` |
| 1 | **Backend: a máquina do card e o token do nó.** Detalhes abaixo | `backend/migrations/023_kanban_machine.sql`, `backend/src/kanban/contract.ts`, `backend/src/queries/kanban.ts` (`claimCard`), `backend/src/routes/{kanban,auth}.ts`, `backend/src/config.ts` |
| 2 | **Worker e factory com o nó.** Detalhes abaixo | `demo/kanban-worker/{api,cli,worker,request,chooser}.ts`, `demo/software-factory-acp/tracer.ts` |
| 3 | **O túnel.** Detalhes abaixo | `deploy/tunnel/`, `deploy/compose.yml`, `deploy/Caddyfile`, `deploy/.env.example`, `scripts/aos-node.sh`, `scripts/av.sh` |
| 4 | **Interface.** Detalhes abaixo | `demo/lib/{agents,deployment,fs-api}.ts`, `deploy/Dockerfile`, `demo/components/kanban/*`, o seletor de pastas do chat |
| 5 | **Deploy e verificação ponta a ponta** (ver *Verificação*) | VPS, WSL |
| 6 | **Docs:** `docs/12-aos-no-wsl/README.md` (ligar o nó, o que roda onde, segurança, problemas comuns), `docs/10` e `docs/11` atualizados, e uma nota de memória | docs, memória |

**Estágio 1: backend.**
- **A máquina do card:** a migração `023` cria `kanban_cards.machine` (`vps` | `wsl`, padrão `vps`), com `machine` nos esquemas de criação e edição.
- **`claimCard(db, workerId, machine)`:**
  - o worker `vps` pega os cards `vps`, mais os runs de `lp_release`, `lp_revert` e `lp_content` de qualquer máquina;
  - o worker `wsl` pega só os cards `wsl` com outras ADWs;
  - a fila por pasta passa a ser por `(machine, folder)`.
- **Criar ou editar** um card `wsl` com `adw_override = lp_content` é recusado com uma mensagem clara.
- **O token do nó:** `requireSession` aceita o token nas duas rotas de máquina. Sem `AOS_NODE_TOKEN`, nada muda.

**Estágio 2: worker e factory.**
- **O worker:**
  - manda o token quando `KANBAN_TOKEN` existe;
  - informa a sua máquina no claim (`KANBAN_MACHINE`, padrão `vps`);
  - quando o worker da VPS pega um run de release, revert ou conteúdo de um card `wsl`, ele roda em `KANBAN_LAUNCHPAD_FOLDER` (`/workspaces/launchpad`). O `lp_release` já busca a branch no GitHub.
- **O chooser** nunca escolhe `lp_content` para um card `wsl`.
- **O tracer do factory** manda o token quando `AOS_NODE_TOKEN` existe.

**Estágio 3: o túnel.**
- **No servidor:**
  - o container `aos-tunnel` com `sshd_config` próprio: sem senha, sem TTY, `GatewayPorts clientspecified`;
  - as chaves de host num volume, e `authorized_keys` vindo de `deploy/tunnel/authorized_keys`, fora do git;
  - as rotas novas no Caddyfile.
- **No WSL, `scripts/aos-node.sh`:**
  - cria a chave `~/.ssh/aos_node` se faltar e imprime a parte pública para instalar;
  - lê `~/.config/aos/node.env` (`chmod 600`: o token, `LAUNCHPAD_REMOTE=fork`);
  - mantém o `ssh -N` com `ExitOnForwardFailure` e `ServerAliveInterval`, e reconecta sozinho.
- **No tmux:** uma janela nova `node` na sessão `av`, com o túnel, o factory do nó (:3109) e o worker do nó. A janela `main` não muda.

**Estágio 4: interface.**
- **Agentes:** com `VITE_ACP_WSL=on` no build de produção, a lista ganha "Claude Code (WSL)", "Codex (WSL)", "agy (WSL)" e "Software Factory (WSL)".
- **Seletor de pastas:** para um agente WSL, ele usa a base `/wsl/api/fs`. O `fs-api.ts` já aceita `baseUrl`.
- **Com o nó desligado,** os agentes WSL aparecem como "WSL offline" (o gateway responde 502), sem travar o resto.
- **Kanban:** a ficha do card ganha o campo "Machine: Server | WSL", e o seletor de pastas segue a máquina escolhida. O card mostra o selo "WSL".

## Reaproveitar

- `fs-api.ts` (`baseUrl`) e a rota `/api/fs` do backend local. Sem `FS_ROOT`, ela vê a máquina inteira a partir do home.
- O `requireSession` e o `isLoopback` de `backend/src/routes/auth.ts`.
- O `claimCard` com `SKIP LOCKED`.
- O `LAUNCHPAD_REMOTE` do factory e a busca da branch no remoto que o `lp_release` já faz.
- O `deploy/run-loop.sh`, para manter os processos do nó vivos.
- O `readDeployment` de `demo/lib/agents.ts`, que já monta os `wsUrl` a partir de `VITE_ACP_HUB_BASE`.

## Riscos e limites

- **O nó só funciona com o WSL ligado e o túnel de pé.** Um card `wsl` espera na fila até o worker do nó aparecer.
- **Um agente WSL tem o mesmo acesso de um agente local na sua máquina** (Codex em Full access), agora acessível de qualquer lugar pelo login do AOS. O login continua sendo a única porta, e o seletor de pastas é só leitura.
- **Memória do WSL:** o factory do nó e o worker somam processos à máquina, que já vive no limite. Confiro a folga antes de cada run grande.
- **Sincronização:** o AOS não sincroniza arquivos. O mesmo projeto nos dois lugares se mantém em dia pelo git, como hoje com as branches `aos/*`.

## Verificação

- **Por estágio:**
  - testes (vitest `--maxWorkers=2`, em partes em paralelo);
  - `pnpm typecheck`, biome só nos arquivos tocados e `pnpm lint:ci`;
  - a migração `023` testada no banco de teste;
  - testes novos de `claimCard` por máquina, do token (aceito só nas rotas de máquina, recusado com token errado), do worker com `KANBAN_MACHINE` e da troca de pasta para as ADWs do servidor.
- **Ponta a ponta, pela internet (estágio 5):**
  1. Com o nó ligado, "Claude Code (WSL)" abre uma sessão em `~/dev/launchpad` e lista os arquivos locais. Desligado, aparece "WSL offline".
  2. "Software Factory (WSL)" roda um `hello_world` numa pasta de teste do WSL, e o run aparece na página Factory de produção.
  3. Um card `wsl` de `lp_change` em `~/dev/launchpad` é pego pelo worker do nó, vai para Review com a branch `aos/card-*` no GitHub, e o "Aprovar e publicar" roda na VPS e põe o card no ar. Um card barato, para economizar créditos.
  4. De fora, as portas 2222 e 13003–13109 não respondem. Sem sessão, `/acp/wsl-claude/status` dá 401.
  5. `docker stats` na VPS e `free -h` no WSL durante os runs.
