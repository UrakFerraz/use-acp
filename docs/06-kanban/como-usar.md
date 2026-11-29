# Como usar

## Subir

O Kanban precisa de:

| Peça | Comando |
|---|---|
| Backend (cria as tabelas na primeira subida) | `pnpm backend:dev` |
| Demo | `pnpm dev`, e abrir **Kanban** na barra lateral (`#/kanban`) |
| Software Factory | O hub 3009 |
| Os agentes do roster dos cards | Para o roster padrão (`claude`), o hub 3003 |
| O chooser | O hub 3003 (Claude), se algum card vier sem ADW |
| **O worker** | `pnpm kanban:worker`, num terminal próprio |

Sem o worker, os cards movidos para In Progress ficam em "Waiting for worker". Com o hub do factory fora do ar, o worker não pega card nenhum, e eles também ficam esperando.

### Opções do worker

```bash
pnpm kanban:worker [--max 3] [--id kanban-worker@host] [--quiet]
```

| Opção ou variável | Padrão | Para quê |
|---|---|---|
| `--max` | 3 | Quantos cards rodam ao mesmo tempo, em pastas diferentes |
| `--id` | `kanban-worker@<máquina>` | O nome do worker. **Mantenha o mesmo entre reinícios**: ao subir, o worker resolve os cards que uma execução anterior com esse nome deixou pela metade |
| `--quiet` | — | Sem log |
| `KANBAN_API` | `http://127.0.0.1:3010/api` | O backend |
| `KANBAN_FACTORY_URL` | `ws://localhost:3009/message` | O factory |
| `KANBAN_CHOOSER_URL` | `ws://localhost:3003/message` | O agente que escolhe o ADW |
| `KANBAN_CHOOSER_MODEL` | o padrão do agente | Ex.: `haiku`, para escolhas mais rápidas |

## Criar e editar uma tarefa

"Add task" (na barra) ou o "+" da coluna Backlog abrem o diálogo:

| Campo | Observação |
|---|---|
| Título e descrição | O factory recebe os dois como pedido. Descreva o que fazer e como saber que está pronto |
| Prioridade, data, etiquetas | Low, Medium ou High, uma data opcional e etiquetas separadas por vírgula |
| **Pasta** | Onde o factory vai trabalhar. Validada pelo backend, com navegador de pastas e pastas recentes. A pasta não muda enquanto o card tem um run |
| **ADW** | "Let the agent choose" (padrão) ou um dos 12 ADWs. Só se define em Backlog |
| **Roster** | Qual roster do factory usar: Claude only (padrão), Default, Frontier ou o roster da própria pasta |

## Arrastar

Arraste dentro de uma coluna para reordenar, ou entre colunas para mover. A tela mostra o movimento na hora e o desfaz, com um aviso, se o backend recusar. Um card que ainda está sendo cancelado, por exemplo, não pode voltar para In Progress.

| Movimento | O que acontece |
|---|---|
| Qualquer coluna → **In Progress** | Pede um run novo (o card vai para a fila do worker) |
| **In Progress** → outra coluna, antes de o worker pegar | O pedido é retirado |
| **In Progress** → outra coluna, com o run em andamento | O worker é avisado e **cancela** o run |
| Review → Done, Done → Backlog… | Só move |

## A ficha do card

Clicar num card abre a ficha (`#/kanban/<card>`), que pode ser compartilhada como link:

- **Campos:** descrição, pasta, ADW (com o motivo da escolha e a confiança do chooser), roster, data e etiquetas.
- **Run:** a barra de progresso e a lista de commits. Para um ADW que não faz commit, a ficha avisa que as mudanças ficaram na pasta sem commit.
- **Activity:** a linha do tempo de tudo o que aconteceu com o card.
- **Ações:**

| Ação | Quando |
|---|---|
| **Edit** | Sempre. O ADW só muda em Backlog |
| **Retry** | O run falhou ou foi cancelado |
| **Retry with ADW** (a seta ao lado de Retry) | Tenta de novo **com o ADW escolhido**, que passa a ser o ADW do card. É o jeito de corrigir um card que o chooser não conseguiu rotear |
| **Open run** | Existe um run: abre `#/factory/<run>` |
| **Run again** | O card está em Review ou Done: volta para In Progress e roda de novo |
| Excluir (lixeira) | Sempre, exceto com um run em andamento |

## Filtros

A barra acima do board tem:
- busca no título, na descrição e nas etiquetas;
- filtros de prioridade e de estado do run: *Waiting or running* ou *Failed or cancelled*;
- filtro de pasta, que só aparece com duas pastas ou mais.

Com algum filtro ativo, a contagem de cada coluna aparece como `visíveis/total`.

## O que o selo do card diz

| Selo | Significado |
|---|---|
| *Waiting for worker* | Pedido feito, nenhum worker pegou ainda |
| *Queued: folder busy* | Outro card está rodando na mesma pasta, e este espera a vez |
| *Choosing ADW* | O chooser está decidindo |
| *Running* | O factory está trabalhando. A barra mostra a fase atual, como "Stage 3/5 · build (builder)" |
| *Cancelling* | Saiu de In Progress e o worker está cancelando |
| *Succeeded* | O run deu certo (o card está em Review) |
| *Failed* | O motivo aparece no card e na ficha |
| *Cancelled* | Cancelado |

O rodapé do card também mostra a pasta, o ADW, a data (vermelha se passou) e os **papéis do ADW** como iniciais coloridas: P de planner, B de builder, R de reviewer, D de documenter e S de scout.
