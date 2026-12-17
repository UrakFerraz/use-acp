# Launchpad em produção na Hostinger, operado pelo AOS (em estágios)

## Contexto

Hoje o launchpad (Next 16 + Strapi 5.58, fork privado `UrakFerraz/next-strapi-launchpad`, branch `port/design-v2`) existe na VPS só como **workspace de desenvolvimento** dentro do `aos-app` (`/workspaces/launchpad`, `yarn dev`, SQLite, nada exposto, deploy key **só de leitura**). Os ADWs `ds_component`/`ds_landing` criam componentes e LPs ali, mas nada chega a um site público.

Objetivo: o launchpad público em produção, e o AOS com controle total do ciclo: troca de conteúdo/banner, bug fix, ajuste de layout, feature nova, atualização de plugin/dependência, LPs novas, e o deploy.

Decisões do usuário (2026-12-15):
- **Domínios:** site em `lp.newnext.tech`, admin do Strapi em `cms.newnext.tech` (atrás do Caddy do n8n, como o `aos`).
- **Aprovação:** conteúdo o AOS publica direto; código (fix, layout, feature, deps, LP nova) para no Kanban em Review e só vai para produção quando o usuário aprova; o deploy faz smoke test e rollback automático.
- **Fora dos buscadores** (pedido do usuário, 2026-12-15, "super importante"): o site e o CMS não podem ser indexados. Em camadas: `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet, noimageindex` em toda resposta do Next (`headers()`) e do Strapi (middleware `global::noindex`, o primeiro da lista), meta robots `noindex` nos layouts raiz, `robots.txt` com `Disallow: /` nos dois, e o mesmo cabeçalho nos blocos `lp`/`cms` do Caddy. Só uma imagem construída com `SITE_INDEXING=on` libera, e isso é decisão do usuário. Os ADWs nunca mexem nisso (regra no `AGENTS.md` do launchpad; o verify do factory confere o cabeçalho e o `robots.txt`).
- **Infra:** mesma VPS (KVM 2), com as imagens construídas no **GitHub Actions → GHCR**; a VPS só baixa e troca. Nenhum build pesado disputa memória com o factory.

## Arquitetura

```
GitHub (fork privado)                    VPS n8n-prod
 branch aos/<card>  ← push do AOS          caddy (n8n) ─┬─ lp.newnext.tech  → lp-next:3000
 branch production  ← release aprovado                  └─ cms.newnext.tech → lp-strapi:1337 (/mcp bloqueado de fora)
   └─ Actions: build next + strapi          projeto compose `launchpad`: lp-next, lp-strapi, lp-db (Postgres 17)
      → ghcr.io/urakferraz/launchpad-*:<sha>   volumes lp-uploads, lp-pg, lp-backups
                                           aos-deployer (rede interna, token): deploy/rollback/status/backup/sync
                                           aos-app (sem socket do Docker) → aos-deployer e lp-strapi/mcp pela rede interna
```

- **Dev continua igual:** `/workspaces/launchpad` com `yarn dev` e SQLite é onde os agentes constroem e o QA roda. Produção é outro Strapi (Postgres) com o conteúdo real.
- **Conteúdo inicial = o Strapi local** (pedido do usuário, 2026-12-15): todo o conteúdo que está hoje no Strapi da máquina local (`~/dev/launchpad/strapi`: entradas em todos os idiomas, rascunhos e publicados, uploads, usuários do admin) é importado no Strapi de produção, e produção tem de refletir o mesmo conteúdo do local. A fonte é o local, não a cópia da VPS de 2026-12-10, que pode estar atrás.
- **Fonte de verdade depois da estreia:** código e schemas do Strapi → git (`production`); conteúdo → Strapi de produção. Dois comandos de sincronização, ambos com backup antes: `push-content` (local → produção, explícito, para quando o conteúdo for editado no local) e `sync` (produção → dev da VPS, para o QA ver dados reais).
- **Deployer:** container pequeno com o socket do Docker e um conjunto **fechado** de comandos, só sobre o projeto `launchpad` (o compose fica embutido na imagem). Fala só na rede interna, com token. Mantém o `aos-app` sem acesso ao Docker.
- **Deploy:** espera a imagem do `<sha>` no GHCR → `pg_dump` + tar dos uploads → `docker compose pull/up` com `LP_TAG=<sha>` → smoke (HTTP 200 em rotas-chave de cada idioma, `/admin`, healthcheck do Strapi) → se falhar, volta para a tag anterior. Histórico de deploys em JSON no volume.
- **Cache do Next:** rota `/api/revalidate` (segredo) + webhook do Strapi em publish/update chamando `revalidateContent` (já existe em `next/lib/strapi/client.ts`); conteúdo publicado aparece sem deploy.
- **Push:** a deploy key passa a ter escrita. Só a fase de código `git` empurra (nunca um agente), e só para `aos/*` e `production`.
- **Memória:** limites `lp-next` 512 MB, `lp-strapi` 768 MB, `lp-db` 256 MB, deployer 64 MB (~1,6 GB no total; hoje há ~3,6 GB disponíveis).

## Os fluxos de trabalho do AOS (ADWs novos)

| Pedido | ADW | Termina em |
|---|---|---|
| Troca de texto, banner, imagem | `lp_content`: plano → `content_editor_prod` (MCP do Strapi de produção, pode publicar; upload de mídia pela API de upload) → revalidação → QA no navegador em `lp.newnext.tech` | Publicado, card em Done com screenshot |
| Bug fix, ajuste de layout, feature | `lp_change`: fases do `ds_component` (preflight, plan, build, verify, review, QA no dev, commit) + push em `aos/<card>` | Review, com diff e screenshots |
| Plugin / dependência | `lp_deps`: atualiza no escopo pedido (ou o relatório `yarn outdated`), build de next e strapi, verify, QA, commit, push | Review |
| LP nova / componente | `ds_landing` / `ds_component` atuais + push em `aos/<card>`; o conteúdo da LP fica registrado como spec para ser repetido em produção | Review |
| Aprovação (botão no card) | `lp_release`: rebase de `aos/<card>` em `production`, push, espera o Actions, deploy pelo deployer, conteúdo da LP no Strapi de produção (quando houver), smoke + QA em produção, rollback se falhar | Done, ou de volta a Review com o motivo |

O chooser do Kanban passa a reconhecer esses pedidos. O card em Review ganha **"Aprovar e publicar"** e, depois de um release, **"Reverter"**.

## Estágios (um commit por estágio, checkpoint ao fim de cada um)

O plano vai para `demo/LAUNCHPAD-PROD-PLAN.md` na branch nova `feat/launchpad-producao` (a partir de `feat/producao-assinaturas`). Trabalho do launchpad em branch do fork privado. Push só para `fork` / fork privado, sem PR.

| # | Estágio | Toca |
|---|---|---|
| 0 | **Preparação:** commitar as mudanças locais não commitadas do launchpad (Node 22 `.nvmrc`, `AGENTS.md`, `next.config.mjs`, `proxy.ts`, `dev.mts`; confirmo com você antes), criar `production`; DNS `lp`/`cms` A → 189.24.9.14 (conector Hostinger); deploy key com escrita | launchpad (git), DNS, GitHub |
| 1 | **Launchpad pronto para produção:** `next/Dockerfile` (standalone, `NEXT_OUTPUT`), `strapi/Dockerfile`, `strapi/config/database.ts` por env (Postgres em prod, SQLite em dev), `/api/revalidate` + webhook, `IMAGE_HOSTNAME`, `.github/workflows/images.yml` → GHCR. Risco a resolver aqui: o build do Next com `cacheComponents` buscando o Strapi na hora do build (aponta para `cms.newnext.tech` ou deixa as rotas dinâmicas) | repositório launchpad |
| 2 | **Stack de produção:** `deploy/launchpad/compose.yml` + `.env.example`, blocos no Caddyfile do n8n (editar no lugar, `/mcp` bloqueado, `X-Robots-Tag: noindex` nos dois), migração do conteúdo: `strapi export` do **Strapi local** (sem criptografia, com uploads) → `strapi import` no Postgres de produção; o mesmo export atualiza o dev da VPS | `deploy/launchpad/`, `/opt/n8n-stack/services/Caddyfile` |
| 3 | **Deployer:** `deploy/deployer/` (Dockerfile + servidor com comandos fixos: deploy, rollback, status, logs, backup, sync), rede interna `aos-lp` no `deploy/compose.yml`, backup noturno (7 cópias), `up.sh` sobe os dois projetos | `deploy/deployer/`, `deploy/compose.yml`, `deploy/up.sh` |
| 4 | **Factory empurra e publica:** `pushBranch` em `git.ts`, ADW `lp_release` (fases de código: rebase, push, wait_build, deploy, smoke, content_prod, qa_prod, rollback), `content_editor_prod` no roster de design system (`LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN`), trava do workspace (`workspace-lock.ts`) durante o release | `demo/software-factory-acp/{git,adw-catalog}.ts`, `adws/lp-release.ts`, `configs/sssf.design-system.config.yaml` |
| 5 | **ADWs de manutenção:** `lp_content`, `lp_change`, `lp_deps`; `ds_*` passam a empurrar `aos/<card>`; regras no chooser | `adws/lp-*.ts`, `adws/index.ts`, `demo/kanban-worker/chooser.ts` |
| 6 | **Aprovação no Kanban:** ação "Aprovar e publicar" (fila um `lp_release` ligado ao card) e "Reverter"; o card mostra o estado do deploy e o link de produção | `backend/src/kanban/{contract,rules}.ts`, `backend/src/routes/kanban.ts`, UI do Kanban em `demo/components` |
| 7 | **Docs e operação:** `docs/11-launchpad-producao/README.md`, atualização do `docs/10-producao-hostinger`, ponteiro na memória | docs |

Reaproveitar: `design-system-gates.ts` (verify), `dev-servers.ts` (dev servers do QA), `workspace-lock.ts`, `memory-guard.ts`, `commitPaths` em `git.ts`, a estrutura de fases de `adws/ds-component.ts`, `revalidateContent` do launchpad.

Isolamento: nada muda em `demo/hub/spawn.ts`, `demo/lib/workspace-path.ts` ou nas pastas dos agentes; o `aos-app` continua sem o socket do Docker.

## Verificação

- Por estágio: `pnpm test` (vitest `--maxWorkers=2`), `pnpm typecheck`, biome só nos arquivos tocados, `pnpm lint:ci`.
- Estágio 1: Actions verde e as duas imagens no GHCR; a stack sobe localmente com Postgres e as páginas respondem.
- Estágio 2: `lp.newnext.tech` mostra as mesmas páginas do dev (cada idioma, rotas Site), login no admin em `cms.newnext.tech`, `/mcp` devolve 404 de fora, contagens de entradas (por content type e idioma, rascunho e publicado) e de uploads iguais às do Strapi local, e a API de cada content type batendo com a do local.
- Estágio 3: de dentro do `aos-app`, deploy de um commit trivial pelo deployer; um smoke forçado a falhar volta sozinho para a tag anterior; o backup é restaurável.
- Estágios 4–6, ponta a ponta pela internet: um card de troca de texto publicado direto e visível sem deploy; um card de ajuste de layout vai a Review, "Aprovar e publicar" leva ao ar, "Reverter" volta; um `lp_deps` de patch; vigiar `docker stats` durante cada um.

## Regras de sempre

- Branch `feat/launchpad-producao` (a partir de `feat/producao-assinaturas`), um commit por estágio, push para `fork`, sem PR. No launchpad, push só para o fork privado `UrakFerraz/next-strapi-launchpad`, nunca para `strapi/launchpad`.
- Paro em cada checkpoint.
- Segredos nunca passam pelo chat: vão de arquivo para arquivo, mascarados, nos `.env` com `chmod 600`.
- Nunca usar `vps_docker_update`/`create`/`delete` nos projetos `aos` e `launchpad`.

## Andamento

- [x] **Estágio 0 (2026-12-15).** Launchpad: as 5 mudanças locais commitadas em `port/design-v2` (`132cdd9`) e a branch `production` criada no fork privado a partir dele; o clone da VPS seguiu o mesmo commit (as alterações não commitadas de lá eram idênticas) e está limpo. DNS: `lp` e `cms` A → 189.24.9.14, resolvendo. Deploy key: nova chave com escrita (`~/.ssh/launchpad_rw` no `aos-app`, "aos-app (aos.newnext.tech) read-write" no GitHub), já em uso no `~/.ssh/config`; o push foi testado com `--dry-run`. A chave antiga só de leitura continua cadastrada, sem uso.
- [x] **Estágio 1 (2026-12-15).** Launchpad `e1e00bd` em `port/design-v2` e `production`: Dockerfiles do Next (standalone, 286 MB) e do Strapi (1,07 GB), `.github/workflows/images.yml` (verde: next 231 s, strapi 284 s; `ghcr.io/urakferraz/launchpad-{next,strapi}:<sha>` e `:production`). Achados: o build de produção do Next pré-renderizava buscando o Strapi (agora `STRAPI_AT_BUILD=off`: o conteúdo é lido na requisição, com cache); o standalone perdia o `esm/` do `@swc/helpers` aninhado do Next (copiado inteiro); o `admin.ts` de produção quebrava com `CLIENT_URL` vazio e não tratava as landings Site; `WEBSITE_URL` vazio quebrava o `metadataBase`. Ensaio local com Postgres: o export do Strapi local (1684 itens, 248 assets) entrou inteiro, menos os 85 schemas, que vêm do código; todas as rotas em 200 (`/en`, `/fr`, blog, produtos, `/principal`, `/campanha-verao`, `/colecao-a`, `/colecao-b`, `/novidades`, `/design-system`); publicar um título no admin apareceu no site em ~4 s, sem deploy; `noindex` conferido em páginas, `_next/static`, arquivos públicos, `robots.txt`, admin, API e `/uploads` do Strapi. Os usuários do admin não entram no export do Strapi: no estágio 2 são criados de novo (ou copiados à parte).
- **Retomada (2026-12-16).** Depois da remoção da marca (`demo/REMOCAO-MARCA-PLAN.md`), o repositório privado foi recriado. Os estágios 0 e 1 valem para o histórico novo: `site/main` e `production` em `8e706e5` já trazem as imagens de produção, a revalidação e o noindex, e o Actions publicou `launchpad-{next,strapi}:production` limpas. O estágio 2 retoma daqui. O "conteúdo local" a importar passou a ser o demo do upstream mais o que for publicado no admin novo.
- [x] **Estágio 2 (2026-12-17), stack de produção no ar.**
  - **GHCR:** a VPS entra no GHCR com um token classic só com `read:packages`, em `deploy/launchpad/ghcr.token` (600, fora do git). O primeiro token apareceu no chat e foi revogado (a API do GitHub devolve 401); o atual foi gravado direto na VPS.
  - **Containers:** `deploy/launchpad/compose.yml` sobe `lp-next`, `lp-strapi` e `lp-db` (Postgres 17) com `LP_TAG=8e706e5…`, a imagem limpa. O `.env` já tinha sido gerado pelo `init-env.sh` em 15/12; só o `LP_TAG` mudou. Em uso: ~320 MB dos 1,5 GB de limites somados.
  - **Volume:** o Strapi monta o volume em `public/`, não em `public/uploads`. Na importação, o Strapi move `uploads/` para um backup ao lado, e um ponto de montagem não pode ser movido (o primeiro import falhou por isso, antes de mudar qualquer dado). Consequência: um `robots.txt` novo na imagem não chega ao volume existente; o `noindex` continua garantido pelo Caddy e pelo middleware do Strapi.
  - **Caddy:** os blocos de `lp` e `cms` estavam no Caddyfile desde 15/12, mas o Caddy nunca tinha sido recarregado. Com o reload, o Let's Encrypt emitiu os dois certificados; o `aos.newnext.tech` seguiu normal.
  - **Conteúdo:** `strapi export` do Strapi local (o demo do upstream depois da remoção da marca, zero termos), importado pelo `import.sh` (backup antes em `backups/`). Contagens iguais às do local em 12 tipos de conteúdo, nos dois idiomas, e 115 uploads.
  - **Verificação:**
    - `lp.newnext.tech`: `/en`, `/en/blog`, `/en/products`, `/fr` e `/design-system` em 200; imagens pelo otimizador do Next, buscando de `cms.newnext.tech`.
    - `cms.newnext.tech/admin` em 200; `/mcp` em 404 de fora.
    - `X-Robots-Tag: noindex…` em toda resposta dos dois domínios, `robots.txt` com `Disallow: /` nos dois e meta `robots` com `noindex` no HTML.
  - **Achado:** uma rota inexistente (como `/exemplo`, sem conteúdo publicado) mostra a página "não encontrada", mas com status 200: o `notFound()` dispara depois de o Next começar a transmitir a página. Não afeta a indexação (tudo é `noindex`), mas um 404 de verdade fica para um estágio de código.
  - **Falta com o usuário:** criar o usuário admin em `https://cms.newnext.tech/admin` (o banco é novo; usuários e tokens não fazem parte do export).
- [x] **Estágio 3 (2026-12-17), deployer.**
  - **O que é:** `aos-deployer` ([`deploy/deployer/`](../deploy/deployer/server.mjs)), um container `docker:28-cli` + Node que é o único com o socket do Docker. Servidor HTTP com comandos fixos (`status`, `history`, `deploy`, `rollback`, `backup`, `logs`, `export`), Bearer `DEPLOYER_TOKEN` (64 caracteres, em `deploy/.env`), um job por vez. Fala com o `aos-app` na rede interna `aos-lp` (sem saída) e com `lp-next`/`lp-strapi` na rede `launchpad_default`, para o smoke. O `aos-app` continua sem o socket; usa [`deploy/lp.sh`](../deploy/lp.sh), que também faz o `sync` (export da produção → import no Strapi de dev em `/workspaces/launchpad`).
  - **Deploy:** só aceita um sha de 40 caracteres; espera as duas imagens no GHCR (até 25 min), faz backup (`pg_dump` + uploads, os dois lidos de volta: `pg_restore -l` e `tar -t`), sobe com `LP_TAG=<sha>`, roda o smoke (`/_health` 204, `/admin`, `/en`, `/fr`, `/en/blog`, `/en/products`, `/design-system` em 200, com tentativas por até 3 min) e, se falhar, volta para a tag anterior e roda o smoke de novo. O `LP_TAG` do `.env` acompanha, para um `compose up` manual subir a mesma coisa. Histórico em JSON no volume `deployer-state`; a primeira subida registra a tag em uso como `baseline`, para o primeiro deploy também ter volta.
  - **Backups** em `deploy/launchpad/backups/`: `deploy-*` (10 mantidos), `manual-*` (10) e `nightly-*` às 03:30 de Brasília (7). Os do `import.sh`, sem prefixo, nunca são apagados por ele.
  - **`up.sh`** sobe o projeto `launchpad` antes (o deployer entra na rede dele) e exige `DEPLOYER_TOKEN`. O `compose.local.yml` deixa o deployer fora do ensaio local.
  - **Memória:** o plano previa 64 MB; o Node sozinho usa ~52 MB de RSS, e o `docker compose`/`pull` roda dentro do mesmo limite. Ficou `mem_limit: 192m` (o uso medido de 128 MB é quase todo cache de arquivo).
  - **Verificação (na VPS, de dentro do `aos-app`):**
    - Commit trivial no launchpad (`26620c9`, README): `lp.sh deploy` esperou o Actions, baixou as imagens, fez backup (150 tabelas, 116 arquivos), subiu e passou no smoke; `lp-next` e `lp-strapi` em `26620c9`.
    - `lp.sh deploy 8e706e5 --drill`: o smoke passa e é dado como falho de propósito; o deployer voltou sozinho para `26620c9`, com smoke verde, e o `lp.sh` saiu com 1.
    - `lp.sh rollback` (para `8e706e5`, o baseline) e um novo deploy de `26620c9`: os dois verdes.
    - Restauração: o dump do último backup, restaurado num banco temporário (`pg_restore` sem erros), tem as mesmas contagens do banco em uso (11 artigos, 43 arquivos); o banco temporário foi apagado.
    - `lp.sh sync`: export da produção (23,9 MB) importado no Strapi de dev (1189 itens); o token `FACTORY` do dev continuou lá.
    - `lp.sh backup`, `logs` e `history` respondendo; sem token, 401. `aos-app` e `aos-deployer` saudáveis; `lp.newnext.tech/en` 200; `aos.newnext.tech` 302.
  - **Na VPS** os arquivos deste estágio são cópias não rastreadas (`/opt/aos` segue em `feat/producao-assinaturas`), como os do estágio 2.
- [x] **Estágio 4 (2026-12-17), o factory empurra e publica.**
  - **`lp_release`** ([`adws/lp-release.ts`](software-factory-acp/adws/lp-release.ts)), no roster de design system. A request nomeia a branch `aos/<card>`. Fases: `preflight` (deployer livre, produção numa tag só, remoto = o repositório do launchpad, branch com commits novos; se a branch traz uma landing, o token de produção tem de existir) → `rebase` sobre `production` numa worktree em `.factory/runtime/sessions/<run>/release`, sem mexer no checkout dos dev servers → `push` (a branch com `--force-with-lease`; `production` só em fast-forward) → `wait_build` (as duas imagens no GHCR, até 30 min) → `deploy` (o deployer faz backup, smoke e desfaz o próprio deploy) → `smoke` pela internet (`/en`, `/fr`, `/en/blog`, `/en/products`, `/design-system`, `/admin` em 200, `robots.txt` com `Disallow: /` nos dois domínios, `X-Robots-Tag: noindex` em cada resposta, `/mcp` em 404) → `content_prod` (só se a branch traz `specs/ds_landing_<slug>.md`) → `qa_prod`. Qualquer falha depois do push roda `rollback`: a tag anterior volta e `production` volta ao sha de antes (`--force-with-lease` contra o sha empurrado).
  - **`pushBranch`** em `git.ts`: só empurra branches de uma lista (`aos/*`, `production`), e nunca força sem o sha esperado. Só o código empurra, nunca um agente.
  - **Agentes novos:** `content_editor_prod` (MCP do Strapi de produção em `http://lp-strapi:1337/mcp`, `LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN`, publica) e `prod_qa` (Playwright em `lp.newnext.tech`). O `content_editor_prod` fica em `optionalAgents`, então um release sem landing não depende do token.
  - **Rede:** a `aos-lp` passou a ser uma rede externa com nome fixo, criada pelo `up.sh` (`--internal`), com `aos-app`, `aos-deployer` e `lp-strapi`. `STRAPI_MCP_ENABLED=true` em produção: de dentro, o `/mcp` responde 401 sem token; de fora, o Caddy devolve 404. O `lp-db` continua inalcançável do `aos-app`.
  - **Deployer:** ganhou `GET /images/<sha>` (`docker manifest inspect`, sem baixar nada).
  - **Trava:** o release segura a trava do workspace como qualquer run (`index.ts`), então nenhum `ds_*` começa no launchpad durante um release.
  - **Kanban:** `lp_release` entrou no contrato; o chooser nunca o escolhe (só o "Aprovar e publicar" do estágio 6 vai iniciá-lo).
  - **Achados no caminho:**
    - O Playwright MCP 0.0.86 liga o sandbox do Chrome por padrão no canal `chrome`. Dentro do Docker o Chrome morria ao abrir, e o crash gravava um `core` de dezenas de MB no workspace (o primeiro release falhou no `qa_prod` por isso e fez rollback de verdade). Agora o `aos-app` tem `PLAYWRIGHT_MCP_SANDBOX=false` e `ulimits.core: 0`. Isso também conserta o `ds_qa` na VPS.
    - O `DEPLOYER_TOKEN` deixou de ser obrigatório na interpolação do compose (o `up.sh` continua exigindo), para o ensaio local subir sem ele.
  - **Verificação (na VPS, uma run de verdade pelo hub do factory, como o Kanban vai iniciar):**
    - Primeira run (`de4be87e`), branch de teste `aos/teste-release-1` (uma linha no README): preflight, rebase, push, build, deploy e smoke passaram; o `qa_prod` falhou (o crash do Chrome acima) e o `rollback` pôs `26620c9` de volta no ar e `production` de volta em `26620c9`, sozinho.
    - Segunda run (`975c4315`), com o Chrome corrigido: 8 fases verdes em 3m49s (775k tokens, US$ 0,64). `production` e a produção em `f8700ab`; o `prod_qa` abriu `/en` e `/design-system` nas três larguras sem problemas; a worktree foi removida e o checkout dos dev servers não mudou.
    - A branch de teste foi apagada no GitHub e no workspace. `production` ficou com o commit do README (`f8700ab`); `site/main` continua em `26620c9`.
    - Testes: 13 do `lp_release` (com um remoto git de verdade: caminho feliz com rebase, rollback do deployer, QA reprovado, noindex ausente, landing publicada, token ausente, remoto errado, conflito de rebase) e 3 do cliente do deployer.
  - **Não verificado ao vivo:** `content_prod`, que precisa do usuário admin de produção e de um token de admin com o nome `FACTORY` (`LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN` no `deploy/.env`). Coberto só pelos testes.
- [x] **Estágio 5 (2026-12-17), ADWs de manutenção, verificados ao vivo.**
  - **Branch por card** ([`adws/lp-branch.ts`](software-factory-acp/adws/lp-branch.ts)): num clone do launchpad, todo run de código começa numa `aos/<card>` (a flag nova `--branch`, que o Kanban vai passar no estágio 6; sem ela, `aos/<run>`), criada a partir da `production` ou retomada se já existe, e termina com push para revisão. Fora do launchpad nada muda. `ds_component` e `ds_landing` ganharam as fases opcionais `branch` e `push`; um run que não commita nada volta à branch de antes e apaga a `aos/*` vazia.
  - **`lp_change`** ([`adws/lp-change.ts`](software-factory-acp/adws/lp-change.ts)): correção, ajuste de layout ou feature. Branch → preflight → brief → plano (a causa, os arquivos, as páginas que mostram a mudança; `unclear` para e pergunta) → build → checagens com correções → revisão → QA nos dev servers em três larguras → commit → push.
  - **`lp_deps`** ([`adws/lp-deps.ts`](software-factory-acp/adws/lp-deps.ts)): atualização no escopo pedido (`yarn up`), ou só um relatório. Depois do push, espera o GitHub Actions gerar as duas imagens da branch: esse é o build do Next e do Strapi, que nunca roda ao lado dos dev servers. O QA no navegador fica para o `qa_prod` do release, porque os dev servers seguem com os módulos que já carregaram.
  - **`lp_content`** ([`adws/lp-content.ts`](software-factory-acp/adws/lp-content.ts)): texto, banner ou imagem publicados direto em produção. Preflight (token) → upload das imagens anexadas para o Media Library (API `/upload` com o token de admin) → o editor só lê o Strapi pelo MCP e informa os campos a mudar (`edits`: caminho e valor) → a fase `apply` grava, confere e publica ([`strapi-content.ts`](software-factory-acp/strapi-content.ts)) → as páginas respondendo pela internet, com `noindex` → QA no navegador. Sem deploy e sem aprovação.
  - **Launchpad** (`7ab15c0`, em `site/main` e `production`): o workflow de imagens também builda `aos/**`, com tag só do sha. O build de uma branch é a checagem de build dela, e um release sem rebase encontra as imagens prontas.
  - **Chooser:** sabe quando escolher `lp_content`, `lp_change` e `lp_deps` num card do launchpad. O token `FACTORY` de produção ganhou do usuário as permissões do Media Library.
  - **Escrita segura no Strapi** ([`strapi-content.ts`](software-factory-acp/strapi-content.ts)): o `update_<type>`/`write_<type>` do MCP substitui a entrada inteira, e uma escrita montada à mão (o primeiro `lp_content` ao vivo inventou `id`s e deixou o `seo` de fora) apaga relações e imagens. Agora o código lê o rascunho completo, muda só os campos pedidos, grava, compara o inventário de relações e arquivos por caminho (descarta o rascunho se algo sumiu), publica e lê de volta. Recusa uma entrada com alterações não publicadas de outra pessoa e caminhos que não existem. O gate `no_strapi_writes` (o `GateContext` ganhou as chamadas de ferramenta da fase) reprova o editor que escrever no Strapi por conta própria.
  - **`next dev` na VPS:** a fonte Inter passou a vir do repositório (`next/font/local`; o `next/font/google` falhava sem rota IPv6 para o Google e derrubava `/design-system` com 500), commit `5cd370c` em `site/main` e `aos/fonte-inter`. O 404 do chunk do globo era um bug do Turbopack do Next 16.3.1, só em dev (a produção carrega os 26 chunks com 200), resolvido pelo Next 16.5.3.
  - **Testes:** 11 de manutenção (`lp_change` de ponta a ponta com push, `unclear`, workspace que não é o launchpad; `lp_deps` com update e espera do build e só relatório; `lp_content` com upload e `apply`, escrita direta do editor, escrita que perde relação, QA reprovado, sem token e sem `noindex`), 8 de `strapi-content`, mais o `ds_component` no launchpad.
  - **Ao vivo na VPS, pelo hub do factory:**
    - `lp_deps` só relatório (`fb838074`): verde, 5m16s, US$ 1,48; 47 pacotes do `next/`, nada mudado.
    - `lp_deps` com atualização (`e540d46d`, Next e `eslint-config-next` para 16.5.3): as 10 fases verdes em 7m13s, US$ 0,74; push de `aos/next-16-5` e as imagens geradas pelo Actions. Com ele, `/en`, `/fr` e `/design-system` abrem em dev sem nenhum erro no navegador. Depois somei o `next/AGENTS.md` que o `next dev` 16.5.3 reescreve (`caf3f5a`).
    - `lp_content` em produção (`44e8b102`, "Know more" → "Learn more" no hero da home em inglês): verde em 2m04s, US$ 0,53; relações intactas (7 depoimentos, 8 logos, 4 planos) e o site mostrando o texto novo. A volta (`1d01f963`, 2m49s, US$ 0,56) deixou a produção como estava.
    - `lp_change` (`3e2add56`, nome acessível, `hrefLang` e `aria-current` no seletor de idioma): verde, 21 fases em 16m15s, US$ 2,89. O QA no navegador achou dois bugs antigos e o run corrigiu os dois: o `prism.css` com uma cor que o tema não tem mais (500 nas páginas) e o erro de `key` no menu mobile. Push de `aos/seletor-idioma` (`33072b5`).
    - Tentativas anteriores, antes das correções: o primeiro `lp_change` (`3821791d`) foi cancelado por causa do 404 do globo, e o primeiro `lp_content` (`ee5f02fd`) parou sem publicar ao ver o risco de apagar relações.
  - **Para o estágio 6:** três branches esperando "Aprovar e publicar", com as imagens do Actions: `aos/next-16-5`, `aos/fonte-inter` e `aos/seletor-idioma`.
- [x] **Estágio 6 (2026-12-17), aprovação e reversão pelo Kanban, verificadas ao vivo.**
  - **Card:** ganhou `branch`, `run_adw` e o estado do release (`release_sha`, `release_from`, `release_base`, `release_url`, `released_at`, `reverted_at`; migrações `021` e `022`). O run que faz push de uma `aos/card-<id>` informa a branch, e o card vai para Review mostrando "Para aprovar".
  - **"Aprovar e publicar"** (`POST /kanban/cards/:id/release`): só em Review, com branch e sem run ativo. Põe o card em In Progress com `run_adw = lp_release`. O worker roda `lp_release` sem o chooser, e o card vai para Done com o sha, o link de produção e o selo "No ar".
  - **"Reverter"** (`POST /kanban/cards/:id/revert`, ADW novo [`lp_revert`](software-factory-acp/adws/lp-revert.ts)): só com o release no ar. Confere se aquele release é o mais recente (senão recusa e pede um card novo), pede ao deployer o rollback para a tag que rodava antes, volta `production` para onde estava antes do release e faz o smoke test. Se uma tentativa parou no meio, a seguinte continua de onde ela parou. A branch do card fica, para aprovar de novo.
  - **Como o factory informa o resultado:** o `AdwResult.outputs` (branch, released, reverted) vai no `_meta` `use-acp/factory-outputs` da mensagem que fecha o run. O worker repassa isso ao backend junto com o estado `succeeded`.
  - **UI:** os botões "Approve and publish" e "Revert" (com confirmação) e o bloco "Production" no painel do card; os selos "Live" e "To approve" no card. Passou no typecheck e no lint, mas não foi vista no navegador, porque o AOS de produção exige login.
  - **Ao vivo na VPS, com um card de verdade ("Update Next.js to 16.5.3", `lp_deps`):**
    - Run `246d15ac`: verde. Push de `aos/card-1e72068a` e card em Review.
    - "Aprovar e publicar" (`20ef3ed3`): `production` = `0de0233`, as duas imagens no ar e o card em Done.
    - "Reverter", primeira tentativa (`c8553a09`):
      - o rollback do deployer funcionou e pôs `f8700ab` no ar;
      - o push de `production` foi recusado, porque a primeira versão voltava `production` para `f8700ab`, a tag que rodava;
      - isso descartaria `7ab15c0` (o workflow das imagens `aos/**`), que estava em `production` mas nunca foi deployado sozinho;
      - correção: o release registra o `base`, onde `production` estava antes do release, e o revert volta para ele (`022_kanban_release_base.sql`);
      - o erro do push agora traz o stdout do `git push --porcelain`, onde fica o motivo.
    - Retry (`65b53815`): continuou de onde parou (o rollback já estava feito) e voltou `production` para `7ab15c0`. `/en` respondeu 200.
    - "Aprovar e publicar" de novo (`7dfe28bc`): `0de0233` no ar de novo. `/en` e `/fr` respondem 200, com `noindex` no site e no CMS.
  - **Testes:**
    - 7 de regras e 1 de rota para o ciclo completo do card;
    - 7 do `lp_revert`, com um remoto git de verdade: caminho feliz preservando o commit não deployado, retomada, release mais novo por cima, histórico sem o deploy, `production` que mudou, base errada e rollback com falha;
    - o worker roda o release sem o chooser e repassa o resultado;
    - o `factoryOutputs`.
  - **Branches que esperavam aprovação:** resolvidas no estágio 7.
- [x] **Estágio 7 (2026-12-17), docs e pendências.**
  - **Docs:**
    - [`docs/11-launchpad-producao`](../docs/11-launchpad-producao/README.md), novo: que ADW usar para cada pedido, o card (aprovar, publicar, reverter), o que o revert não desfaz, a segurança de cada passo, operação e problemas conhecidos;
    - `docs/10-producao-hostinger`: aponta para o 11, e a VPS segue `feat/launchpad-producao`;
    - `docs/06-kanban`: os campos novos do card e as duas rotas;
    - o índice `docs/README.md`.
  - **`lp_release` busca no remoto uma branch que não está no workspace.** As branches empurradas de outra máquina (como `aos/fonte-inter`) paravam no preflight com "there is no branch". Teste novo, 15 no total.
  - **Branches pendentes, cada uma num card ligado a ela e posto em Review direto no banco (não há tela para isso):**
    - "Bundle the Inter font with the site" (`aos/fonte-inter`): publicado, `450785b` no ar (run `955367b7`).
    - "Accessible locale switcher" (`aos/seletor-idioma`), run `82a2d769`:
      - push, imagens, deploy e smoke passaram;
      - o `qa_prod` não rodou, porque o Claude bateu o limite de 5 horas da assinatura;
      - o rollback automático voltou para `450785b`, com a produção sempre no ar;
      - "Tentar de novo" depois que a cota voltou (`373f62cb`): as 8 fases verdes, `c43ba87` no ar. Conferido no navegador em `/fr`: nomes "Français" e "English", `hreflang`, `aria-current` no idioma atual, nenhum erro no console.
    - "next/AGENTS.md as Next 16.5.3 writes it" (`aos/card-99391db7`, `c2b70e7`): o arquivo que o `next dev` 16.5.3 reescreve, idêntico ao que ele gravou na VPS. Publicado, `2cf1cc1` no ar (run `3e651fb5`).
    - O workspace da VPS passou para a `production` (`2cf1cc1`). Antes, o `next/AGENTS.md` modificado faria o `git checkout` do próximo card falhar.
    - `aos/next-16-5` foi apagada (no GitHub, local e na VPS). A atualização do Next já estava em `production` e o `AGENTS.md` foi para o card acima.
- [x] **Depois do plano (2026-12-17), o primeiro card de bug: páginas inexistentes respondiam 200.**
  - **O bug, em produção:** toda página que não existia respondia 200.
    - Página: erro no servidor (`TypeError` em `seo` e `localizations`).
    - Blog: um "Blog not found" solto.
    - Produto: redirect no navegador para `/products`, sem o idioma.
    - As três rotas têm `loading.tsx`. Com `cacheComponents`, a resposta começa com 200 antes de a página rodar, e um `notFound()` ali não muda mais o status.
  - **Card "Missing pages answer 200 instead of 404"** (`lp_change`), run `a6d174d6`:
    - plano, build, checagens, revisão e QA passaram;
    - o gate de console reprovou cinco vezes o 404 que o Chrome registra para as páginas que deviam dar 404, e o run parou sem commit.
  - **Correção no factory** (`ba7382a`):
    - o plano do `lp_change` declara `expect_404`;
    - o QA aceita no console o 404 só dessas páginas;
    - o gate novo `pages_answer` confere o status de cada página aberta: 404 nas declaradas, 2xx ou 3xx nas outras;
    - o commit leva o trailer `Expect-404: /<caminho>`;
    - o `lp_release` lê esses trailers, aceita o mesmo 404 no QA de produção e confere o status com `pages_answer_404`. Sem isso, o QA de produção faria rollback.
    - Testes: 5 novos. Os 31 do `lp_change` e do `lp_release` passam.
  - **Caminho econômico, a pedido do usuário (créditos acabando):**
    - o run não foi refeito;
    - conferi com `curl` no dev server: as seis páginas inexistentes respondem 404 e as existentes 200;
    - commit à mão do trabalho do run, `6b644f3` em `aos/card-85b50d90`, com os seis trailers `Expect-404`;
    - card posto em Review direto no banco, com uma linha na atividade explicando.
  - **A mudança** (`next/proxy.ts`):
    - antes de a página começar a responder, pergunta ao Strapi se a página, o artigo ou o produto existe;
    - responde 404 com a página de não encontrada localizada;
    - se o Strapi estiver lento ou fora, deixa a página seguir, então uma página real nunca vira 404. O custo é uma consulta a mais ao Strapi por visita;
    - as três rotas passaram a chamar `notFound()`;
    - inclui um spec Playwright do 404.
    - A lista de rotas reservadas inclui `modal-preview`, uma rota sem commit de outra pessoa no workspace: inofensivo em produção.
  - **Publicado** pelo "Aprovar e publicar" do usuário (run `c1141d11`), `6b644f3` no ar. Conferido com `curl`:
    - `/en`, `/fr`, `/en/pricing`, `/en/blog` e `/en/products` respondem 200;
    - as seis inexistentes respondem 404, e também um endereço fora do card (`/en/outra-que-nao-existe`);
    - o `noindex` continua nas páginas 404.
