# Remoção da marca anterior do launchpad e do use-acp (em estágios)

## Contexto

O launchpad ia para produção (`lp.newnext.tech`, [LAUNCHPAD-PROD-PLAN.md](LAUNCHPAD-PROD-PLAN.md), estágios 0 e 1 feitos). Antes de abrir o acesso, o usuário decidiu remover **tudo** o que se refere à marca para a qual o design system foi construído: código, marca, imagens, conteúdo, documentação, planos e snapshots. O deploy do launchpad fica parado até este plano terminar.

Este documento não nomeia a marca. A lista de termos buscados fica num arquivo **fora dos repositórios**, assim como o inventário com as contagens. Ninguém os publica.

Decisões do usuário (2026-12-15/16):
- **Histórico reescrito.** O launchpad ganha um histórico novo a partir do upstream `strapi/launchpad`, com um repositório remoto novo. O use-acp passa por `git filter-repo`, com force-push no fork. Nada da marca fica recuperável pelo GitHub (tirando cópias em cache por SHA, que só o GitHub Support remove).
- **Backup offline criptografado** antes de apagar qualquer coisa, numa pasta fora dos repositórios. Nada vai para GitHub, VPS ou AOS.
- **A engenharia fica, com nomes neutros.** O motor de landings por seções, o catálogo, o carrossel, o runtime de motion, os gates e os ADWs `ds_*` continuam, com `components/site`, `site-sections` e o route group `(site)`. Saem cores, fontes, logos, fotos, textos e landings da marca. Entra um guia de design mínimo e neutro.
- **Apagados também:**
  - o conteúdo e os uploads do Strapi, que volta ao conteúdo demo do upstream (`yarn seed`);
  - as linhas dos bancos e os logs do AOS que citam a marca;
  - as imagens do GHCR e os caches do Actions;
  - as imagens Docker locais e os snapshots do Playwright;
  - as sessões do agy e do Codex que citam a marca.
- **Fica:** as sessões e a memória do Claude. Só os fatos desatualizados da memória são corrigidos.
- **Docs de negócio** (`docs/apresentacao`, `docs/ai-native-sdlc/negocios`): o exemplo do setor do cliente vira um setor genérico.

## Regras

- **Branches:** `chore/remover-marca` no use-acp, a partir de `feat/launchpad-producao`; `site/main` no launchpad, com histórico novo.
- Um commit por estágio. Push só para os forks. Paro em cada checkpoint.
- **Antes de apagar:** listo, conto e confiro o backup. Nada destrutivo antes do estágio 1 verificado.
- **Buscas com o `grep` real:** `/usr/bin/grep -rIliE -f <termos>`. O `grep` do shell do Claude Code respeita `.gitignore` e pula as pastas de runtime.

## Estágios

| # | Estágio | Toca |
|---|---|---|
| 0 | **Inventário e pausa.** Lista de termos, inventário com contagens (árvore, histórico, branches, stashes, bancos, logs, VPS, GHCR, pastas dos motores), workers do Kanban pausados (local e VPS), este plano | este arquivo |
| 1 | **Backup offline criptografado.** `git bundle --all` dos dois repositórios, os stashes, o Strapi local (export, `data.db`, uploads), o Strapi de dev da VPS, o export já enviado à VPS, as linhas dos bancos do AOS, as pastas de runtime e as sessões dos motores que citam a marca. Tudo num `.tar` com `gpg -c` (o usuário digita a senha), verificado | fora dos repositórios |
| 2 | **Launchpad, histórico novo sem a marca.** `site/main` a partir do upstream, reaplicando só a infra: route group, a saída dos frontends Astro/Nuxt/TanStack, Playwright, `robots.txt`, Node 22 + proxy, as imagens de produção, a revalidação e o noindex | repositório launchpad |
| 3 | **Launchpad, design system neutro.** A engenharia volta como código novo, com nomes neutros (`next/components/site`, `next/app/(site)/design-system`, `next/lib/site`, `strapi/src/components/site*`, `strapi/src/landings.ts`, `pluginOptions.site.landing`). Tema neutro, placeholders SVG locais, textos genéricos. Também: `DESIGN/DESIGN.md` mínimo, `.factory/playbooks` e `AGENTS.md` neutros, e uma página de exemplo neutra como rota de referência | repositório launchpad |
| 4 | **Factory neutro.** Os ADWs `ds_*`, os gates, o guia de design, os prompts, a config e os testes passam ao layout novo, com os caminhos em constantes únicas | `demo/software-factory-acp/**` |
| 5 | **Dados locais.** Strapi local do zero (seed do upstream e admin novo). Apago o runtime do factory, os stashes, os builds, o `.playwright-mcp`, os exports temporários, as imagens Docker e as sessões dos motores que citam a marca. O container de ensaio `aos-local` (daemon Docker nativo do WSL) sai com `docker compose -p aos-local … down -v`, rodado pelo usuário com `sudo` | local |
| 6 | **use-acp, reescrita do histórico.** `git filter-repo` com `--replace-text`, `--replace-message` e `--invert-paths` (snapshots commitados e arquivos temporários). Os commits do upstream e as tags não mudam. Conferência com zero ocorrências em `git log --all -p` e testes na ponta das branches ativas. Force-push no fork, refs locais trocadas, a VPS (`/opt/aos`) segue o histórico novo | use-acp, VPS |
| 7 | **Launchpad, repositório remoto novo.** O usuário apaga o repositório privado antigo e cria um vazio. Eu empurro `site/main` e `production`, cadastro a deploy key de novo, apago os pacotes do GHCR e deixo o Actions gerar imagens limpas. No local, `reflog expire` + `gc --prune=now`. Na VPS, reclone e Strapi de dev com o seed do upstream | GitHub, local, VPS |
| 8 | **VPS e conferência final.** Apago o export enviado, as linhas dos bancos de produção e os logs. Busca final com zero ocorrências em todos os lugares do inventário. Docs e memória atualizadas; o `LAUNCHPAD-PROD-PLAN` retoma o estágio 2 | VPS, docs, memória |

## Verificação

- **Em cada estágio:** a busca com a lista de termos não acha nada no que o estágio tocou.
- **Estágios 2 e 3:**
  - `next build` em modo produção e `strapi build`;
  - as duas imagens Docker;
  - `/design-system` e a página de exemplo renderizando em três larguras;
  - o noindex e a revalidação conferidos de novo.
- **Estágio 4:** `pnpm test` (`--maxWorkers=2`), `pnpm typecheck`, `pnpm lint:ci` e um `ds_component` de ensaio.
- **Estágio 6:** zero ocorrências em todo o histórico; os SHAs do upstream iguais; o `aos-app` saudável depois do `up.sh`.
- **Estágio 8:** um relatório item a item, todos com zero.

## Andamento

- [x] **Estágio 0 (2026-12-16).** Lista de termos e inventário fora dos repositórios, em duas listas: a completa e a dos termos fortes, usada para decidir o que apagar fora dos repositórios (as palavras curtas dão falsos positivos em código de terceiros). Workers do Kanban pausados às 03:10 (local `av:0.2`, VPS `av.1`); nenhum card ou run estava ativo. Achados:
  - os bancos do AOS têm 7 linhas da marca em produção e 0 no local; os runs locais ficaram em arquivos (`.factory`, `~/.cache/use-acp`);
  - o Codex não tem nada da marca (só plugins de terceiros com palavras comuns);
  - o agy tem 34 sessões;
  - o `data.db` do Strapi local é binário (o `grep -I` não o lê);
  - há um container de ensaio `aos-local` ainda rodando no daemon Docker nativo do WSL, fora do alcance do `docker` do Docker Desktop.
- [x] **Estágio 1 (2026-12-16).** Backup em `~/arquivo-marca/backup-marca-20261216.tar.gpg` (435 MB, AES256, senha do usuário). Conteúdo:
  - bundles verificados dos dois repositórios, incluindo os stashes;
  - runtime do factory, Strapi local (banco, uploads e export) e snapshots do Playwright;
  - sessões do agy e caches;
  - Strapi de dev da VPS (cópia `sqlite3 .backup`), uploads, runtime e logs;
  - as linhas do banco de produção do AOS, conferidas contra o banco (5, 1 e 1).

  O tamanho do cifrado bate com o do tar. A cópia em claro (`staging/`) só é apagada depois que o usuário confirmar que a decifragem listou o conteúdo.
- [x] **Estágio 2 (2026-12-16).** Launchpad `site/main` (worktree `~/dev/launchpad-site`, ainda só local): upstream `c54b5c2` + 11 commits de infra.
  - 8 entraram por cherry-pick, sem o `-x`, para não guardar SHAs antigos. 3 foram adaptados: o do `robots.txt`, a regra `.playwright-mcp/` do `.gitignore` e o das imagens de produção, este sem o layout e as landings da marca.
  - Zero termos nos diffs e mensagens. Na árvore, o único acerto é um falso positivo: bytes do gzip do seed do próprio upstream; o conteúdo descomprimido não tem nenhum.
  - As duas imagens construíram do zero. A stack com Postgres e o seed do upstream respondeu 200 em todas as rotas (`/en`, `/fr`, blog, produtos, pricing). O noindex está no cabeçalho, no meta e no `robots.txt`, no Next e no Strapi. Um artigo publicado apareceu no blog em ~4 s.
- [x] **Estágio 3 (2026-12-16).** Launchpad `site/main`: o design system voltou com nomes neutros, em um commit.
  - **Nomes:** `components/site`, `site-sections`, `(site)`, `lib/site`, `styles/site`, `tailwind.site.config.ts` e `strapi/src/landings.ts` (`pluginOptions.site.landing`).
  - **Tema:** Inter no lugar das fontes antigas. Os acentos agora são `rust`, `olive`, `teal` e `sand`, com cores novas. O logo é um placeholder, e as demos usam 24 imagens geradas, só formas e gradientes.
  - **Textos:** todas as demos e `.md` foram reescritos com conteúdo genérico. O domínio de dados da campanha antiga saiu; o cabeçalho e o rodapé leem `lib/site/site-config.ts`.
  - **Referência:** `/exemplo` (single type `exemplo`) é a página de referência do guia. `DESIGN/DESIGN.md` é novo e mínimo: mesmo contrato de front-matter, checklist com a mesma numeração. Os playbooks de `.factory/` foram ajustados.
  - **Verificação:** zero termos na árvore, nos diffs e nas mensagens; `tsc` passa no Next e no Strapi; prettier ok; as duas imagens construíram.
  - **Ensaio:** Postgres com o seed do upstream e a `/exemplo` publicada pelo admin, com as imagens enviadas à biblioteca. Responderam 200 e sem termos: `/exemplo`, `/design-system` e as páginas do catálogo, `/en` e o blog. O noindex continua ativo, e a 375 px não há rolagem lateral.
  - **Limite conhecido do ensaio:** as fotos do Strapi não carregam dentro do container, porque o Next busca `localhost:11337`. Isso não acontece em produção, onde o endereço é o domínio do CMS.
- [x] **Estágio 4 (2026-12-16).** O factory (`demo/software-factory-acp`) segue o layout novo do launchpad.
  - **Constantes:** `SITE_DIR`, `SITE_ROUTES` (`next/lib/site/routes.ts`, lista `SITE_PATHS`), `site-sections.*`, `site.image`/`site.link`, `app/(site)/…`, `@/components/site/sections/landing-page`.
  - **Também mudaram:** os prompts `ds_*`, a config do roster e os comentários.
  - **Testes:** os slugs de exemplo passaram a `exemplo`, `novidades`, `principal` e `campanha-verao`. A página de referência dos testes é `/exemplo`, como no guia novo.
  - **Verificação:** zero termos no factory; 514 de 514 testes; zero erros de tipo no factory (os 2 erros de `demo/tsconfig.json` estão em arquivos de observabilidade intocados e já existiam); biome limpo nos arquivos alterados.
  - **Ficam para a preparação do estágio 6:** as docs (`docs/apresentacao`, `docs/ai-native-sdlc/negocios`) e os planos antigos em `demo/*-PLAN.md`, que ainda citam os termos.
- [x] **Estágio 5 (2026-12-16), dados locais.** Antes de apagar, `sha256sum -c` da cópia em claro deu tudo OK. Foram apagados:
  - **Launchpad:** os 3 stashes, o `.TXT` solto, `.factory/runtime` e `sessions`, `strapi/.tmp`, os uploads, `next/.next`, `.playwright-mcp`, `strapi/dist`, `.strapi`, o `tsbuildinfo` e os logs de export e import. Um documento de posicionamento da marca, que o git ignorava, foi antes copiado para `staging/extras/` e entrou no manifesto; ele não está no arquivo cifrado.
  - **Checkout:** `~/dev/launchpad` agora está na `site/main` (a worktree auxiliar saiu).
  - **Strapi local:** `yarn seed` com o export do upstream. Zero termos no `data.db`, 115 uploads do demo. O admin e o token FACTORY ainda precisam ser recriados pelo usuário.
  - **use-acp:** `.playwright-mcp` (172 arquivos), `demo/.ds-run.tmp.ts` e as 26 pastas de `.factory/acp-sessions` que citavam os termos; as outras 33 ficaram.
  - **Fora dos repositórios:** as 34 sessões do agy, os 12 caches (`~/.cache/claude-cli-nodejs`, `~/.cache/use-acp`), os 2 arquivos de `/tmp/node-jiti` e os rascunhos desta sessão com exports e logs.
  - **Docker:** `launchpad-next:local`, `launchpad-strapi:local`, `lp-next-deps`, as imagens de ensaio e todo o cache de build (12,5 GB).
  - **Busca final dos termos fortes:** zero no launchpad (fora o `.git`), `~/.gemini`, `~/.cache`, `~/.config` e `/tmp`. No use-acp sobram só as docs e os planos rastreados, que ficam para o estágio 6.
  - **Pendente com o usuário:** derrubar o `aos-local` com sudo; a cópia em claro (`staging/`) segue até a confirmação do gpg.
- [x] **Estágio 6 (2026-12-16), histórico do use-acp reescrito.**
  - **Preparação:** as docs de negócio e os planos antigos foram neutralizados à mão. O exemplo de negócio passou a portais de móveis, iluminação, eletrodomésticos e tapetes.
  - **Reescrita:** `git filter-repo` num clone espelho, com o mesmo mapeamento de substituições (guardado fora dos repositórios) aplicado a blobs e mensagens, e `--invert-paths` para `.playwright-mcp/` e `demo/.ds-run*.tmp.ts`.
  - **Upstream preservado:** o upstream e as tags ficaram fora (`--refs` com as refs do upstream negadas). Isso foi necessário porque o git 2.43 tira as assinaturas GPG dos merges do GitHub, o que mudaria os SHAs do upstream. `main`, as 13 tags, `upstream/*` e o PR aberto no upstream não mudaram. Nenhum commit das branches perdeu assinatura; 111 de 368 mudaram.
  - **Verificação:** zero termos em todos os 7.526 objetos e nas mensagens. Testes do factory nas 11 pontas que mexem nele: todas passam (uma falha intermitente em `feat/factory-self-healing` passou ao repetir, antes e depois da reescrita).
  - **Push:** force-push com lease para o fork público (14 branches) e, por decisão do usuário, para o privado `use-acp-extended` (11 branches).
  - **Local:** 2.291 refs trocadas, e os 18 checkpoints `time-machine` criados durante a reescrita foram recriados sobre os pais novos. O checkout e o `status` ficaram iguais. Depois, reflog expirado e `gc --prune=now`: nenhum commit antigo sobrou.
  - **VPS `/opt/aos`:** as duas branches foram para os equivalentes reescritos dos mesmos commits, sem código novo; reflog e `gc` feitos. O rebuild (`up.sh`) fica para depois do estágio 7: reiniciar o `aos-app` relançaria o worker do Kanban, e a imagem atual ainda tem os nomes antigos.
  - **Fora do alcance:** o GitHub pode servir por um tempo, por SHA, commits antigos do fork público; a remoção do cache é pedida ao GitHub Support.
- [x] **Estágio 7 (2026-12-16), repositório novo do launchpad.**
  - **GitHub:** o usuário apagou o repositório privado e criou um vazio com o mesmo nome. Foram enviadas `site/main` e `production` (a mesma ponta, `8e706e5`).
  - **Deploy key:** uma chave nova no `aos-app` (`~/.ssh/launchpad_site`, com escrita), com o `~/.ssh/config` apontando para ela. A antiga continuava presa ao repositório apagado.
  - **GHCR:** os pacotes `launchpad-next` e `launchpad-strapi` antigos (3 versões cada, todas da branch da marca) foram apagados. O token do `gh` ganhou `read:packages` e `delete:packages`. O Actions (run 49872062233) gerou imagens limpas nas tags `production` e `8e706e5…`, nos pacotes novos, privados e ligados ao repositório novo.
  - **Local:** as 4 branches da marca foram apagadas (`main` ficou, igual ao upstream), o remoto atualizado com prune e reflog e `gc` feitos. Zero termos em todas as refs, as do upstream incluídas.
  - **VPS:** `/workspaces/launchpad` reclonado na `site/main`, com os `.env` preservados, `yarn install`, `yarn setup` e `yarn seed` do upstream (zero termos no banco, 115 uploads). Os três arquivos de um preview de modal, trabalho de um run e sem termos, foram levados para o clone novo, não rastreados. O dev server novo responde: `/en`, `/design-system` e o catálogo em 200, o Strapi saudável; `/exemplo` dá 404 até ter conteúdo publicado. O clone antigo ficou em `/workspaces/launchpad.old` e sai no estágio 8.
  - **Atenção:** os tokens do Strapi nos `.env` da VPS (`STRAPI_API_TOKEN`, `LAUNCHPAD_STRAPI_TOKEN`) eram do banco antigo e precisam ser recriados no admin novo, assim como o usuário admin e o token FACTORY.
- [x] **Estágio 8 (2026-12-16), VPS e conferência final.**
  - **VPS:**
    - Apagadas as 7 linhas do banco de produção do AOS: 5 em `factory_events`, 1 em `factory_envelopes` e 1 em `factory_prompts`. São as mesmas do backup.
    - Removidas as linhas que citavam a marca em `claude.log` (195) e `launchpad.log` (6), mantendo o arquivo aberto pelo `tee-log`.
    - Apagados o export em `deploy/launchpad/imports/`, o clone antigo `/workspaces/launchpad.old` e o cache do jiti em `/tmp`.
    - `deploy/up.sh` reconstruiu o `aos-app` em `8a7b27a`, que subiu saudável. O cache de build (10,7 GB) foi apagado.
    - O `aos-web` não precisou ser recriado: a configuração dele não mudou, e o container não tem termos.
    - O worker do Kanban voltou a rodar; a fila tinha um único card, concluído.
  - **Local, além do que o estágio 5 cobriu:**
    - 34 bancos de conversa do agy (`~/.gemini/antigravity-cli/conversations`), uma pasta paralela à `brain/` que tinha passado.
    - O índice de busca e os resumos dessas conversas em `conversation_summaries.db`, compactado depois com `vacuum`.
    - Os restos de um `git fsck --lost-found` no `.git` do launchpad.
    - Tudo foi guardado antes no backup, em `extras/`.
    - O scratchpad desta sessão (as ferramentas da reescrita) foi apagado.
  - **Docs:**
    - `docs/10-producao-hostinger` agora descreve o clone novo e a deploy key nova.
    - `LAUNCHPAD-PROD-PLAN` registra a retomada no histórico novo.
    - A memória foi corrigida.
  - **Busca final, zero ocorrências em:**
    - todos os objetos git, soltos incluídos, do use-acp (7.644), do launchpad local (4.333), do `/opt/aos` (4.243) e do launchpad da VPS (3.296);
    - as refs remotas do fork, do `use-acp-extended` e do repositório novo do launchpad;
    - os bancos de produção e local do AOS, em todas as tabelas;
    - na VPS: `/opt/aos`, `/workspaces`, `/var/log/aos`, o home do `aos-app` (fora as sessões do Claude) e `/tmp`;
    - localmente: `~/.gemini`, `~/.config`, os dois repositórios, as imagens Docker e o cache de build.
  - **Pendente com o usuário:**
    - derrubar o container órfão `aos-local`, que exige sudo;
    - conferir a senha do backup e cifrar `extras/`;
    - decidir sobre os achados fora do escopo do plano: outros projetos em `~/dev`, auditorias em `~/.geo-prospects`, caches de navegadores de automação e um anexo do demo do Newio.
  - **Mantido por decisão do usuário:** as sessões do Claude, locais e as 3 do `aos-app`.

