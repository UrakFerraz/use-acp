# Kanban

O **Kanban** é um board de tarefas ligado ao Software Factory. Funciona assim:

1. Você cria cards em **Backlog**.
2. Ao arrastar um card para **In Progress**, um agente escolhe o melhor ADW para a tarefa, se o card não tiver um, e o factory começa a trabalhar na pasta do card.
3. Quando o run dá certo, o card vai sozinho para **Review**.
4. Depois de conferir, você o move para **Done**.

O layout segue o template de Kanban do shadcnuikit (colunas com contagem, cards com prioridade, progresso, data e avatares). Foi recriado com os componentes shadcn do próprio projeto, porque o template é pago e o código dele não foi usado.

```mermaid
flowchart LR
  ui["Tela Kanban<br/>#/kanban"] -- "/api/kanban/cards" --> api["Backend :3010<br/>kanban_cards"]
  worker["Kanban worker<br/>pnpm kanban:worker"] -- "/api/kanban/worker" --> api
  worker -- "card sem ADW:<br/>'qual ADW?'" --> chooser["Chooser<br/>Claude (hub :3003)"]
  worker -- "/&lt;adw&gt; --config &lt;roster&gt; &lt;card&gt;<br/>cwd = pasta do card" --> fac["Software Factory<br/>(hub :3009)"]
  fac -- "trace" --> api
  ui -- "progresso e commits do run" --> api
```

Num card do launchpad, o caminho continua: o run empurra uma branch e o card espera em Review com **"Aprovar e publicar"**, que põe a mudança em produção, e depois **"Reverter"**, que a desfaz. Veja [o launchpad em produção](../11-launchpad-producao/README.md).

## Colunas

| Coluna | Significado |
|---|---|
| **Backlog** | Tarefas criadas, ainda sem run. O ADW do card só pode ser definido aqui (ou ao tentar de novo um card que falhou) |
| **In Progress** | Entrar aqui pede um run. O card mostra o estado: esperando o worker, na fila da pasta, escolhendo o ADW, rodando, falhou |
| **Review** | O run deu certo. O card mostra o progresso completo e o último commit. Você confere e move para Done |
| **Done** | Conferido e terminado |

## Páginas

| Página | Conteúdo |
|---|---|
| [Como usar](como-usar.md) | Subir o worker, criar e editar cards, arrastar, a ficha do card, tentar de novo com outro ADW, rodar de novo, filtros e o que cada selo significa |
| [O ciclo do card](ciclo-do-card.md) | O modelo do card, a máquina de estados do run, as regras de cada movimento, a fila por pasta, a API e a escrita condicional que evita corridas |
| [Worker e chooser](worker-e-chooser.md) | O laço do worker, como ele roda o factory e lê o resultado, o cancelamento, a recuperação depois de reiniciar, o chooser e as regras dele, e o progresso e os commits na tela |

## Arquivos

| Arquivo | Papel |
|---|---|
| `backend/migrations/017_kanban.sql` | As tabelas `kanban_cards` e `kanban_card_activity` |
| `backend/src/kanban/contract.ts` | Tipos e esquemas compartilhados pelo backend, pela tela e pelo worker |
| `backend/src/kanban/rules.ts` | As transições, como funções puras |
| `backend/src/queries/kanban.ts`, `backend/src/routes/kanban.ts` | SQL e rotas |
| `demo/components/kanban/` | Board, coluna, card, diálogo, ficha e barra de filtros |
| `demo/lib/kanban/`, `demo/hooks/use-kanban-*.ts` | Rotas, cliente HTTP, regras da tela, progresso e polling |
| `demo/kanban-worker/` | O worker: laço, cliente do factory, chooser e CLI |

O registro de construção, estágio por estágio e com as verificações de ponta a ponta, está em `demo/KANBAN-PLAN.md`.
