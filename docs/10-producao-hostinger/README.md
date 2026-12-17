# Produção na Hostinger: aos.newnext.tech

Esta versão do use-acp roda em produção em **https://aos.newnext.tech**, numa VPS da Hostinger, em containers Docker, atrás de uma tela de login. O plano que levou até aqui, estágio por estágio, está em [demo/HOSTINGER-PROD-PLAN.md](../../demo/HOSTINGER-PROD-PLAN.md). Os arquivos de deploy estão em [`deploy/`](../../deploy).

| O que está em produção | O que ficou de fora |
|---|---|
| Chat com Claude Code, Codex e Antigravity (agy, Gemini) | OpenCode |
| Software Factory e Kanban | Agents Teams |
| Observability e Process Guardian | Newio |
| O launchpad: o dev (Next + Strapi) em que os ADWs trabalham, e a produção em `lp.newnext.tech` e `cms.newnext.tech` | |

O código do Agents Teams e do Newio continua no repositório: o dev local usa os dois. Em produção, eles saem pelo build (`VITE_ACP_AGENTS`, `VITE_NEWIO=off`) e pelo backend (`NEWIO_ENABLED=false`).

## Arquitetura

```mermaid
flowchart LR
  user([Navegador]) -->|HTTPS 443| caddy[caddy do n8n-stack<br/>TLS, Let's Encrypt]
  caddy -->|aos.newnext.tech<br/>rede shared_network| web[aos-web<br/>Caddy :8080]
  web -->|forward_auth<br/>/api/auth/check| backend
  subgraph app [aos-app: sessão tmux av]
    backend[backend :3010]
    hubs[hubs 3003 Claude<br/>3005 Codex<br/>3007 agy<br/>3009 Factory]
    kanban[kanban worker]
    launchpad[launchpad<br/>Next :3000, Strapi :1337]
  end
  web -->|/api/*| backend
  web -->|/acp/&lt;id&gt;/* WebSocket| hubs
  backend --> db[(aos-observability-db<br/>Postgres 17)]
```

- **Uma entrada só.** Nenhuma porta do projeto é publicada no host. O Caddy do `n8n-stack` termina o TLS e manda `aos.newnext.tech` para o `aos-web`, o gateway do projeto.
- **O gateway pede o login.** Ficam abertas só a tela `/login`, os arquivos que ela carrega, `/api/auth/*` e `/api/health`. Todo o resto passa antes por `/api/auth/check`: sem sessão, uma página vai para `/login`, e `/api` e `/acp` recebem 401.
- **Um usuário.** O `.env` guarda só o hash scrypt da senha (`AUTH_PASSWORD_HASH`). A sessão é um cookie `aos_session` assinado, `HttpOnly`, `Secure` e `SameSite=Lax`, válido por 7 dias. Cinco senhas erradas em 15 minutos bloqueiam o IP.
- **Defesa em profundidade.** O backend também exige sessão em toda a `/api`, menos nas chamadas por loopback, que vêm do factory, do kanban e dos hubs, no mesmo container.
- **Dentro do `aos-app`, o `localhost` vale como no dev.** Os hubs, o guardian e o factory se acham pelas mesmas portas.

### Os containers (projeto compose `aos`)

| Container | Imagem | O que roda | Limites |
|---|---|---|---|
| `aos-app` | `aos-app` (node 22, ~5,4 GB) | backend, 4 hubs, kanban worker, launchpad, na sessão tmux `av` | 4 GB de RAM + 6 GB de swap |
| `aos-web` | `aos-web` (caddy 2) | gateway e o build do demo | 256 MB |
| `aos-observability-db` | `postgres:17-alpine` | banco do backend | 512 MB |

Volumes: `workspaces` (`/workspaces`: os repositórios em que os agentes trabalham, incluindo o launchpad), `app-home` (`/home/node`: `~/.claude`, `~/.codex`, `~/.gemini`, a deploy key), `logs` (`/var/log/aos`) e `pg-data`.

## A VPS

| | |
|---|---|
| Plano | Hostinger KVM 2: 2 vCPUs, 8 GB de RAM, 96 GB de disco, Ubuntu 24.04 |
| ID na API da Hostinger | `2259179` |
| IP | 189.24.9.14 (DNS: `aos` A, como o `n8n`; sem AAAA) |
| SSH | alias `n8n-prod` (root) |
| Repositório | `/opt/aos`, clone do fork público `UrakFerraz/use-acp`, branch `feat/launchpad-producao` (desde 2026-12-17; antes `feat/producao-assinaturas`) |
| Segredos | `/opt/aos/deploy/.env`, `chmod 600`, fora do git e de qualquer imagem |
| Swap | `/swapfile` de 8 GB, `vm.swappiness=10`, no `/etc/fstab` |
| Vizinhos | o `n8n-stack` (`/opt/n8n-stack`), com o Caddy que atende as portas 80 e 443 |

O bloco do `aos` no Caddyfile do n8n (`/opt/n8n-stack/services/Caddyfile`) é só este:

```
aos.newnext.tech {
	reverse_proxy aos-web:8080
}
```

O arquivo é montado sozinho dentro do container do Caddy: edite-o no lugar (acrescentar com `>>` ou um editor que não troque o arquivo), nunca o substitua, senão o container continua vendo a versão antiga. Depois: `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`.

## Operação

### Pelo app do Claude, com o conector da Hostinger

O Docker Manager da Hostinger enxerga o projeto `aos` (VPS `2259179`):

| Para | Operação |
|---|---|
| Ver os containers, saúde e memória | `vps_docker_containers` |
| Ler os últimos logs | `vps_docker_logs` (300 linhas de todos os containers) |
| Reiniciar tudo | `vps_docker_restart` |
| Parar e subir | `vps_docker_stop`, `vps_docker_start` |

**Não use** no projeto `aos`:

- `vps_docker_update`: tenta baixar as imagens de um registry, e as do `aos` são construídas na própria VPS;
- `vps_docker_create`: substitui o projeto por um compose sem `build`;
- `vps_docker_delete`: apaga também os volumes, com o launchpad, o Strapi e o banco.

Mudanças de código precisam de um terminal na VPS (SSH ou o terminal do navegador no hPanel): veja *Atualizar*.

### Pelo terminal (SSH ou o terminal do hPanel)

```sh
# A sessão tmux de produção: sete painéis
ssh -t n8n-prod docker exec -it aos-app tmux attach -t av
#   Ctrl-b d                     sai sem parar nada
#   Ctrl-C num painel            reinicia o processo dele
#   Ctrl-C duas vezes em 3 s     para o laço e deixa um shell (o comando para religar aparece no painel)

# Logs de cada painel (rotacionados em 50 MB, 3 cópias)
ssh n8n-prod docker exec aos-app ls /var/log/aos
ssh n8n-prod docker exec aos-app tail -f /var/log/aos/factory.log
```

```
┌───────────┬────────┬────────┐
│ backend   │ 3003   │ 3005   │
├───────────┤ Claude │ Codex  │
│ kanban    ├────────┼────────┤
├───────────┤ 3007   │ 3009   │
│ launchpad │ agy    │Factory │
└───────────┴────────┴────────┘
```

Cada painel roda [`deploy/run-loop.sh`](../../deploy/run-loop.sh): se o processo cai, ele volta em 2 s, dobrando até 30 s enquanto continuar caindo rápido. Se a sessão `av` inteira acabar, o container sai e o Docker o sobe de novo.

### Atualizar

```sh
ssh n8n-prod /opt/aos/deploy/up.sh        # git pull, build das imagens, up -d
```

O [`up.sh`](../../deploy/up.sh) recusa rodar sem o `.env`, com o `.env` legível por outros ou sem o login configurado. Os volumes ficam: o launchpad, os `node_modules` dele e o banco sobrevivem a um rebuild.

### Login dos motores: as assinaturas, como no tmux local

Os três motores entram com as contas das assinaturas, como no `av` da máquina local, não com chaves de API. O uso na produção sai das **mesmas cotas** do uso local (a janela de 5 horas do Claude, os limites do ChatGPT e do Google AI Pro): um run grande na VPS consome a cota do dia de trabalho local, e vice-versa. O plano da troca está em [demo/HOSTINGER-SUBSCRIPTION-LOGIN-PLAN.md](../../demo/HOSTINGER-SUBSCRIPTION-LOGIN-PLAN.md).

| Motor | Login | Onde fica | Como renovar |
|---|---|---|---|
| Claude Code | `CLAUDE_CODE_OAUTH_TOKEN` no `.env` | `/opt/aos/deploy/.env` | Na máquina local, `claude setup-token` (o token dura cerca de 1 ano); grave no `.env` e recrie o `aos-app` |
| Codex | Conta ChatGPT | `~/.codex/auth.json` no volume `app-home` | `docker exec -it aos-app codex login --device-auth`, abrir https://auth.openai.com/codex/device e digitar o código (vale 15 min). A conta precisa de **Settings → Security → login com código de dispositivo** ativado |
| Antigravity (agy) | Conta Google (Google AI Pro) | `~/.gemini/antigravity-cli/` no volume `app-home` | `docker exec -it aos-app agy login --no-browser`, abrir a URL e colar o código no terminal em **até 5 minutos** |

- O Codex e o agy renovam o próprio acesso sozinhos; recriar o container não perde os logins, que ficam no volume `app-home`. Para conferir: `docker exec aos-app codex login status` ("Logged in using ChatGPT") e `docker exec aos-app agy login --status` (saída 0).
- O compose define `DEFAULT_AUTH_REQUEST={"methodId":"chat-gpt"}`: o `codex-acp` usa o login do ChatGPT já salvo.
- O `settings.json` do agy não tem `modelProvider`: sem ele, o agy usa a conta Google. Ele é criado de [`deploy/agy-settings.json`](../../deploy/agy-settings.json) só quando falta.

#### Chaves de API guardadas

As chaves de API continuam no `.env` da VPS, guardadas para fluxos futuros, em nomes que nenhum motor lê: `AOS_ANTHROPIC_API_KEY`, `AOS_OPENAI_API_KEY` e `AOS_GEMINI_API_KEY`. Os nomes padrão (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) ficam **vazios**: uma chave definida neles vence o login da assinatura e passa a cobrar por token. O Codex também grava uma chave no `~/.codex/auth.json` quando entra por ela; se isso acontecer, `codex logout` e o login do ChatGPT de novo.

Depois de editar o `.env`, recrie o `aos-app` para ele ler os valores novos:

```sh
ssh n8n-prod 'cd /opt/aos && docker compose -f deploy/compose.yml up -d app'
```

### Trocar a senha

```sh
node scripts/hash-password.ts            # local, num clone do repositório: pede a senha e imprime AUTH_PASSWORD_HASH=...
ssh n8n-prod nano /opt/aos/deploy/.env   # troca a linha AUTH_PASSWORD_HASH
ssh n8n-prod 'cd /opt/aos && docker compose -f deploy/compose.yml up -d app'
```

A chave das sessões inclui o hash da senha: trocar a senha encerra todas as sessões abertas.

### Backup

```sh
# Banco do backend (observability, factory, kanban)
ssh n8n-prod 'docker exec aos-observability-db pg_dump -U acp acp_observability | gzip' > aos-db-$(date +%F).sql.gz

# Banco do Strapi e uploads do launchpad
ssh n8n-prod 'docker exec aos-app tar -C /workspaces/launchpad/strapi -czf - .tmp/data.db public/uploads' > launchpad-strapi-$(date +%F).tgz
```

O `data.db` copiado com o Strapi rodando pode pegar uma escrita no meio; para uma cópia consistente, use `sqlite3 .tmp/data.db ".backup /tmp/data.db"` dentro do container e copie a cópia.

## O launchpad na VPS

- Clone em `/workspaces/launchpad` (branch `site/main` do repositório privado `UrakFerraz/next-strapi-launchpad`, recriado em 2026-12-16), com uma **deploy key com escrita** (`~/.ssh/launchpad_site` no container, apontada no `~/.ssh/config`; no GitHub, "aos-app (aos.newnext.tech) read-write"). As chaves antigas `launchpad_deploy` e `launchpad_rw` eram do repositório apagado e não servem mais.
- O Strapi de dev começa com o conteúdo demo do upstream (`yarn seed`); `lp.sh sync` o troca pelo conteúdo da produção. O usuário admin e os tokens (`STRAPI_API_TOKEN`, `LAUNCHPAD_STRAPI_TOKEN` e o `LAUNCHPAD_STRAPI_ADMIN_TOKEN` do MCP) precisam ser criados no admin; os valores que estão nos `.env` eram do banco anterior.
- Os `.env` do `next/` e do `strapi/` usam endereços `localhost`, que dentro do container valem igual.
- O painel do launchpad roda `yarn dev` ([`deploy/launchpad-dev.sh`](../../deploy/launchpad-dev.sh)): Strapi em :1337 (com o MCP em `/mcp`, que o roster de design system usa com `LAUNCHPAD_STRAPI_ADMIN_TOKEN`) e Next em :3000. Nada disso é exposto para fora do container.

## O launchpad em produção (lp.newnext.tech, cms.newnext.tech)

Como o AOS mantém o site (que ADW usar para cada pedido, a aprovação no Kanban, o revert e os problemas conhecidos) está em [11-launchpad-producao](../11-launchpad-producao/README.md). Aqui fica só a infraestrutura.

- Projeto compose `launchpad` ([`deploy/launchpad/compose.yml`](../../deploy/launchpad/compose.yml)): `lp-next`, `lp-strapi` e `lp-db`, com as imagens `ghcr.io/urakferraz/launchpad-{next,strapi}:<sha>` que o GitHub Actions gera a cada push na branch `production`. O `up.sh` sobe esse projeto antes do `aos`.
- Deploys, rollbacks e backups passam pelo `aos-deployer` ([`deploy/deployer/`](../../deploy/deployer/server.mjs)), o único container com o socket do Docker. De dentro do `aos-app`:

```bash
lp.sh status                      # a tag em cada container
lp.sh deploy <sha de 40>          # espera a imagem, backup, sobe, smoke; volta sozinho se falhar
lp.sh rollback [sha]              # volta para a última tag saudável (ou a dada)
lp.sh backup | logs next 100 | history
lp.sh sync                        # conteúdo da produção → Strapi de dev em /workspaces/launchpad
```

- O factory publica com o ADW `lp_release`, que o botão "Aprovar e publicar" do card inicia (`/lp_release --config design-system Release aos/<card>`): rebase em `production`, push, espera o Actions, deploy pelo deployer, smoke pela internet (com o `noindex`), conteúdo das landings novas no Strapi de produção, QA no navegador e rollback automático. O `aos-app` alcança o MCP do Strapi de produção pela rede interna `aos-lp`; de fora, o Caddy fecha o `/mcp`. O conteúdo das landings precisa de `LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN` (um token de admin criado em `cms.newnext.tech/admin`) no `deploy/.env`.
- Os backups ficam em `/opt/aos/deploy/launchpad/backups/` (noturno às 03:30, 7 cópias). Para restaurar um dump: `docker exec -i lp-db pg_restore -U strapi -d strapi --clean --if-exists --no-owner < backups/<nome>-db.dump`, com o `lp-strapi` parado.

## Decisões e limites que valem saber

- **Chrome sem sandbox.** O Playwright MCP liga o sandbox do Chrome por padrão, e o sandbox precisa de *user namespaces*, que o Docker não dá: o Chrome morria ao abrir. O `aos-app` tem `PLAYWRIGHT_MCP_SANDBOX=false` (o container é o sandbox) e `ulimits.core: 0`, para um crash não deixar um arquivo `core` no workspace.
- **Codex em "Full access".** O sandbox do Codex (`bwrap`) precisa de *user namespaces*, que o Docker não dá a um container; nos modos "Ask for approval" e "Approve for me", todo comando dele falharia. Com `INITIAL_AGENT_MODE=agent-full-access`, toda sessão começa em "Full access", e o container é o sandbox: sem root, sem o socket do Docker, só os próprios volumes. Trocar o modo do Codex no chat para um dos outros dois faz os comandos dele falharem.
- **agy sem versão fixa.** O instalador do Google só oferece a versão mais recente: cada build pega a do dia (o primeiro foi a 1.5.28). Ele fica em `/usr/local/bin`, onde não se atualiza sozinho.
- **`PORT` e `HOST` não são do container inteiro.** Só o comando do backend recebe `HOST=0.0.0.0`. Uma `PORT` global faria o Strapi, o Next e qualquer servidor que um agente suba tentar a porta do backend.
- **A pasta padrão das sessões é `/workspaces`** (`VITE_ACP_DEFAULT_FOLDER`), o volume e a raiz do seletor de pastas (`FS_ROOT`). Fora dele, arquivos somem quando o container é recriado.
- **O guard de memória do factory** lê o limite do container (cgroup v2: 4 GB + swap), não a memória da VPS.
- **Custo.** Pelas assinaturas, não há cobrança por token: o limite são as cotas de cada plano, compartilhadas com o uso local. O Observability mostra o custo do Claude como o equivalente em API; o Codex e o agy aparecem como "sem custo informado".
- **Next na primeira compilação.** Logo depois da primeira subida, o Turbopack registrou o erro `next/font/google queries have exactly one entry` e a página `/en` respondeu 500; depois do redeploy, a mesma página passou a responder 200 com o conteúdo e as imagens. Se voltar, o painel do launchpad mostra o erro, e uma compilação do zero na máquina local não o reproduz.

## Pendências

- [x] As três chaves de API no `.env` da VPS. Em 2026-12-14, um prompt pela internet (login, gateway, `wss://`) respondeu em cada motor: Claude Code, Codex (`gpt-6-astra`, que também rodou `pwd && whoami` no container: `/workspaces`, `node`) e agy (`gemini-4-neon-medium`).
- [x] Os três motores pelas assinaturas (2026-12-14, branch `feat/producao-assinaturas`): um prompt pela internet respondeu em cada um (Claude; Codex em `gpt-6-luna`, que também rodou `pwd && whoami`: `/workspaces`, `node`; agy em `gemini-4-neon-medium`).
- [x] Um card do Kanban com o ADW `plan_build_test` foi de In Progress a Review: plano e build no Claude, `npm test` com 3 de 3 passando, um commit no repositório de teste `/workspaces/smoke-test`. O `aos-app` ficou em cerca de 2 GB, abaixo do limite de 4 GB.
- [x] Um ADW `ds_component` no launchpad passou do preflight (guia de design, Next em :3000 e Strapi em :1337 respondendo) e do brief; o pedido era vago de propósito, e o planner parou pedindo esclarecimento, sem tocar no git do launchpad.
- [ ] Opcional: um ADW `ds_*` completo, com o QA no navegador, vigiando o `docker stats`; se faltar memória, o caminho é o KVM 4.
