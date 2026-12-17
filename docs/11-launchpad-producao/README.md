# O launchpad em produção, mantido pelo AOS

O site **https://lp.newnext.tech** (Next.js) e o CMS **https://cms.newnext.tech** (Strapi) rodam na mesma VPS do AOS. O AOS cuida deles de ponta a ponta: troca de texto, banner e imagem, correção de bug, ajuste de layout, feature nova, atualização de dependência e landing pages. O caminho é sempre um card do Kanban.

- **Conteúdo** vai direto para produção, sem deploy e sem aprovação. O Strapi tem rascunho e histórico próprios, e a mudança é pequena e conferida campo por campo.
- **Código** vai para uma branch `aos/card-<id>`. O card espera em Review até você clicar **"Aprovar e publicar"**. Depois disso, **"Reverter"** desfaz.
- **O site nunca é indexado.** O site e o CMS respondem com `X-Robots-Tag: noindex` e com um `robots.txt` que bloqueia tudo. Só você liga a indexação (`SITE_INDEXING`).

O plano que construiu isso, estágio por estágio e com as verificações ao vivo, está em [demo/LAUNCHPAD-PROD-PLAN.md](../../demo/LAUNCHPAD-PROD-PLAN.md). A infraestrutura (containers, deployer, backups, `lp.sh`) está em [10-producao-hostinger](../10-producao-hostinger/README.md#o-launchpad-em-produção-lpnewnexttech-cmsnewnexttech).

## Que ADW faz o quê

Crie o card em **Backlog** com a pasta `/workspaces/launchpad` e o roster `design-system`, e arraste para **In Progress**. O chooser escolhe o ADW pela descrição. Se quiser escolher você mesmo, preencha o campo ADW do card.

| Pedido | ADW | O que acontece | Vai para |
|---|---|---|---|
| Trocar um texto, um banner, uma imagem | `lp_content` | Sobe as imagens anexadas ao Media Library. O editor lê o Strapi de produção e informa os campos a mudar. O código grava, confere que nenhuma relação ou imagem sumiu, publica e revalida o site. Por fim, um QA no navegador | **Produção, na hora** |
| Correção de bug, ajuste de layout, feature nova | `lp_change` | Plano, build, checagens, revisão e QA nos dev servers em três larguras. Termina com commit e push da branch | Review, "Para aprovar" |
| Atualizar uma dependência ou plugin | `lp_deps` | `yarn up` no escopo pedido (ou só um relatório). Depois do push, espera o GitHub Actions construir as imagens da branch: esse é o teste de build | Review, "Para aprovar" |
| Componente novo do design system | `ds_component` | O fluxo do design system, que no launchpad termina numa branch | Review, "Para aprovar" |
| Landing page nova | `ds_landing` | Código e conteúdo da landing numa branch. O conteúdo vai para o Strapi de produção junto com o release | Review, "Para aprovar" |

Dois ADWs nunca são escolhidos para uma tarefa: `lp_release` e `lp_revert`. Só os botões do card os iniciam.

## O card do Kanban

```mermaid
flowchart LR
  backlog[Backlog] -->|arrastar| prog1[In Progress<br/>lp_change, lp_deps, ds_*]
  prog1 -->|push de aos/card-id| review[Review<br/>Para aprovar]
  review -->|Aprovar e publicar| prog2[In Progress<br/>lp_release]
  prog2 -->|no ar| done[Done<br/>No ar · sha · link]
  done -->|Reverter| prog3[In Progress<br/>lp_revert]
  prog3 -->|desfeito| review
  prog2 -. falhou: rollback automático .-> failed[In Progress<br/>falhou · Tentar de novo]
```

- **Review, "Para aprovar".** Na ficha do card, o bloco *Production* mostra a branch. Os commits ficam no GitHub, em `UrakFerraz/next-strapi-launchpad`, branch `aos/card-<8 primeiros caracteres do id>`.
- **"Aprovar e publicar"** pede confirmação e roda o `lp_release`:
  - rebase da branch sobre `production`;
  - push;
  - espera as duas imagens do Actions;
  - deploy pelo deployer, que faz um backup antes;
  - smoke test pela internet (páginas, `noindex`, `robots.txt`, `/mcp` fechado);
  - conteúdo das landings novas;
  - QA no navegador.

  Se o smoke ou o QA falham, o próprio run faz o rollback para a tag de antes e devolve `production` para onde estava.
- **Done, "No ar".** O card mostra o sha que está no ar e o link do site.
- **"Reverter"** roda o `lp_revert`:
  - confere que aquele release ainda é o mais recente;
  - pede ao deployer a tag que rodava antes, e o deployer faz o smoke;
  - volta `production` para onde estava antes do release;
  - faz o smoke test pela internet.

  O card volta para Review com a branch intacta, para ser aprovado de novo.
- **Tentar de novo** num card que falhou repete o mesmo ADW. O `lp_revert` continua de onde parou: se o rollback já foi feito, só falta voltar a branch.

### O que "Reverter" não desfaz

- **Só o release mais recente.** Com outro release no ar por cima, voltar desfaria os dois, então o `lp_revert` recusa. Nesse caso, desfaça a mudança com um card novo de `lp_change`.
- **O banco do Strapi não volta.** O rollback troca as imagens, não os dados. Um content type novo ou um campo renomeado continua no banco, e uma mudança de conteúdo feita por `lp_content` não é tocada. Cada deploy faz um backup antes (`/opt/aos/deploy/launchpad/backups/`, ver [o restore](../10-producao-hostinger/README.md#o-launchpad-em-produção-lpnewnexttech-cmsnewnexttech)). Para conteúdo, o mais simples é um card de `lp_content` com o texto antigo.

### Uma branch feita fora do AOS

O `lp_release` publica o que está no GitHub. Se a branch só existe no remoto, ele a busca. Para aprovar uma branch empurrada da sua máquina, o card precisa apontar para ela. Hoje não há tela para isso: o campo `branch` é preenchido por um run ou direto no banco, e o card fica em Review. Um exemplo está no registro do estágio 6 no plano.

## A segurança de cada passo

| Risco | O que impede |
|---|---|
| Um agente publicar código sem aprovação | Só o `lp_release` faz push para `production`, e só o botão do card o inicia. `pushBranch` recusa qualquer branch fora das permitidas e todo push forçado sem o sha esperado (`--force-with-lease`) |
| Uma escrita no Strapi apagar relações ou imagens | O editor de conteúdo só lê. Quem grava é o código ([`strapi-content.ts`](../../demo/software-factory-acp/strapi-content.ts)): ele muda só os campos pedidos, compara as relações e os arquivos antes e depois, descarta o rascunho se algo sumiu e só então publica. Um rascunho com alterações de outra pessoa é recusado. O gate `no_strapi_writes` reprova o editor que tentar escrever por conta própria |
| Um release quebrado ficar no ar | O deployer faz o smoke de dentro da rede, e o `lp_release` faz o smoke pela internet e o QA no navegador. Qualquer falha leva ao rollback automático |
| O site ser indexado | O smoke test falha sem o `noindex`. O header vem do Caddy e do próprio Next |
| O MCP do Strapi exposto | O Caddy devolve 404 para `/mcp` de fora. O `aos-app` o alcança pela rede interna `aos-lp` |
| O `aos-app` mexer no Docker | Ele não tem o socket. Só o `aos-deployer` tem, com comandos fixos e um token (`DEPLOYER_TOKEN`) |

## Operação

De dentro do `aos-app` (`ssh -t n8n-prod docker exec -it aos-app bash`):

```bash
lp.sh status        # a tag que roda em lp-next e lp-strapi
lp.sh history       # deploys, rollbacks e backups (com a tag de antes de cada deploy)
lp.sh logs next 100
lp.sh rollback      # à mão: a última tag saudável (não move a branch production)
lp.sh sync          # o conteúdo da produção no Strapi de dev
```

- **Imagens:** `ghcr.io/urakferraz/launchpad-{next,strapi}:<sha>`. O Actions as constrói a cada push em `production` e em `aos/**`, por isso uma branch aprovada sem rebase já encontra as imagens prontas.
- **Dev na VPS:** `/workspaces/launchpad` com os dev servers no painel *launchpad* do tmux `av` (Next :3000, Strapi :1337). Os ADWs de código fazem o QA ali. O checkout fica na branch do último run; o `lp_release` trabalha numa worktree à parte e não a troca.
- **Variáveis** (`/opt/aos/deploy/.env`):

  | Variável | Para quê |
  |---|---|
  | `DEPLOYER_TOKEN` | O `aos-app` falar com o deployer |
  | `LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN` | O MCP e o upload do Strapi de produção (token de admin `FACTORY`, com as permissões do Media Library) |
  | `LAUNCHPAD_STRAPI_ADMIN_TOKEN` | O mesmo para o Strapi de dev |
- **Quanto custa:** um `lp_content` leva de 2 a 3 minutos (cerca de US$ 0,50 em equivalente de API). Um `lp_deps` leva cerca de 7 minutos, um `lp_change` de 15 a 20 minutos (cerca de US$ 3) e um release de 4 a 8 minutos. Tudo pelas assinaturas, nas mesmas cotas do uso local.

## Problemas conhecidos

| Sintoma | Causa | O que fazer |
|---|---|---|
| Um run para no preflight com "the site isn't running at http://localhost:3000" | Logo depois de um rebuild do `aos-app`, o `next dev` ainda está compilando ou caiu. Se o painel mostra `command not found: next`, o `next/node_modules` não corresponde à branch do checkout | No painel *launchpad*: `cd /workspaces/launchpad/next && yarn install`. O laço do painel sobe de novo. Depois, "Tentar de novo" no card |
| Um release falha no `qa_prod` com "can't reach claude … You've hit your 5-hour limit" | A cota de 5 horas do Claude, compartilhada com o uso local, acabou | O rollback já deixou a produção como estava. Depois do horário que a mensagem dá, "Tentar de novo" no card |
| "Reverter" recusa com "a later release is on top" | Outro card foi publicado depois | Desfaça com um card novo de `lp_change` |
| `lp_content` recusa com "has unpublished changes" | Alguém deixou um rascunho na mesma entrada pelo admin | Publique ou descarte o rascunho em `cms.newnext.tech/admin` e tente de novo |
| O `next dev` deixa `next/AGENTS.md` modificado | Cada versão do Next reescreve esse arquivo ao subir | Commitar o que ele grava junto com a atualização do Next (foi o que o card "next/AGENTS.md as Next 16.5.3 writes it" fez) |

## Arquivos

| Arquivo | Papel |
|---|---|
| [`demo/software-factory-acp/adws/lp-release.ts`](../../demo/software-factory-acp/adws/lp-release.ts) | Aprovar e publicar |
| [`demo/software-factory-acp/adws/lp-revert.ts`](../../demo/software-factory-acp/adws/lp-revert.ts) | Reverter |
| [`demo/software-factory-acp/adws/lp-content.ts`](../../demo/software-factory-acp/adws/lp-content.ts), [`strapi-content.ts`](../../demo/software-factory-acp/strapi-content.ts) | Conteúdo direto em produção |
| [`demo/software-factory-acp/adws/lp-change.ts`](../../demo/software-factory-acp/adws/lp-change.ts), [`lp-deps.ts`](../../demo/software-factory-acp/adws/lp-deps.ts), [`lp-branch.ts`](../../demo/software-factory-acp/adws/lp-branch.ts) | Código numa branch por card |
| [`demo/software-factory-acp/deployer-client.ts`](../../demo/software-factory-acp/deployer-client.ts), [`deploy/deployer/server.mjs`](../../deploy/deployer/server.mjs) | O deployer e seu cliente |
| [`backend/src/kanban/rules.ts`](../../backend/src/kanban/rules.ts) (`releaseTransition`, `revertTransition`) | As regras dos dois botões |
| [`demo/lib/factory-meta.ts`](../../demo/lib/factory-meta.ts) | O resultado do run (branch, release, revert) no `_meta` da mensagem que o fecha |
| [`demo/components/kanban/card-sheet.tsx`](../../demo/components/kanban/card-sheet.tsx) | Os botões e o bloco *Production* da ficha |
