# O dashboard

A tela **Observability** (`demo/components/observability/observability-page.tsx`) lê o banco e acrescenta por cima as linhas da aba que ainda não foram entregues. O chat também mostra uma versão compacta, a **Usage sheet**, no cabeçalho.

```mermaid
flowchart TB
  filters["Filtros<br/>intervalo · harness · fornecedor · agente · modelo · esforço"]
  filters --> kpi["5 números: Spend · Cost · Cache hit rate · Context windows · Median turn"]
  filters --> tok["Tokens and cost<br/>por tipo de token · custo pago, zero e não informado"]
  filters --> brk["Gasto por dimensão<br/>agrupar por agente, modelo, harness, fornecedor ou esforço"]
  filters --> ses["Sessões<br/>gasto, custo, pico da janela"]
  ses -- "clicar numa sessão" --> det["Detalhe da sessão<br/>Contexts · Turns · Spend"]
  det --> ctx["Context Explorer<br/>uma faixa por janela"]
  ctx -- "abrir" --> dlg["Modal de contexto<br/>linha do tempo + relatório /context salvo"]
```

## Filtros

Uma linha acima de tudo o que eles afetam (`filter-bar.tsx`): o **intervalo de tempo**, depois as dimensões, da mais larga para a mais estreita: harness, fornecedor, agente, modelo e esforço. Os valores possíveis vêm de `GET /observability/filters`. Com o backend fora do ar, só o filtro de agente funciona, porque os outros precisam do banco.

## Os cinco números do topo (`kpi-strip.tsx`)

| Número | O que mostra | Embaixo |
|---|---|---|
| **Spend** | Tokens totais, com "≥" quando há turnos parciais | Entrada, saída e pensamento, e quantos turnos foram contados só pela última chamada |
| **Cost** | O custo que os agentes informaram | Tokens a custo zero e tokens sem custo informado |
| **Cache hit rate** | Cache lido ÷ prompt | Quanto foi lido e gravado no cache |
| **Context windows** | Quantas janelas (contextos) | Se alguma está perto do limite |
| **Median turn** | A mediana da duração dos turnos | Quantas ferramentas foram usadas, e quantos turnos terminaram com erro ("failed") |

## Tokens and cost (`token-detail.tsx`)

- **Tokens por tipo:** entrada, cache lido, cache gravado, saída e pensamento, cada um com a fatia do total e a média por turno.
- **Custo:** total, por milhão de tokens e por turno, contados só sobre os turnos pagos. Mostra também quantos tokens foram pagos, a custo zero e sem custo informado. Os agentes informam **um custo por turno**, não um preço por tipo de token, por isso o custo não é dividido entre entrada, saída e cache.
- **Nota de piso:** quando há turnos `last_call`, a tela avisa que os números são pisos.

## Gasto por dimensão (`breakdown-table.tsx`)

Os mesmos totais agrupados por **agente**, **modelo** (o padrão), **harness**, **fornecedor** ou **esforço**, cada grupo com a sua fatia do total. Como os tokens são contados na folha, um membro do Teams ou um papel do Factory aparece no modelo **dele**, não no do supervisor.

## Sessões e detalhe

A **tabela de sessões** (`sessions-table.tsx`) lista as sessões raiz que passam nos filtros, com gasto, custo e o **pico da janela** como um pequeno medidor. Clicar numa sessão abre o detalhe (`session-detail.tsx`), com três abas:

| Aba | Conteúdo |
|---|---|
| **Contexts** | O **Context Explorer** (`context-explorer.tsx`): uma faixa por janela (a raiz, cada membro, cada papel), agrupadas e com subtotais. Cada faixa tem medidor de ocupação, minigráfico da ocupação no tempo e o que gastou. Uma faixa com atividade nos últimos 10 s pisca. Há também o gráfico da **pegada** (`context-footprint.tsx`): quantos tokens estão nas janelas do run ao longo do tempo |
| **Turns** | O **Turn inspector** (`turn-inspector.tsx`): cada turno salvo, com custo, modelo, onde o tempo foi, velocidade de saída e se foi parcial ("last call only") |
| **Spend** | O gasto da sessão agrupado por contexto, modelo ou esforço |

## O modal de contexto (`context-dialog.tsx`)

Abre a partir do dashboard ou de uma linha da tabela de sessões. Mostra:
- a **linha do tempo** de uma janela, com quanto cada turno acrescentou;
- o **último relatório `/context` salvo**, desenhado como a grade que o Claude Code desenha (`context-breakdown.tsx`).

O relatório vem da linha `context` que o chat grava ao pedir o relatório ao agente.

## Usage sheet no chat (`observability-sheet.tsx`, `sheet-body.tsx`)

O botão Usage do cabeçalho do chat abre um painel com:
- **quatro números** da sessão;
- as **janelas como faixas compactas**: uma faixa abre a própria linha do tempo ali mesmo;
- os **turnos**.

O painel lê o banco quando ele responde. Senão, usa o que a aba tem.

## Atualização e modo offline

| Situação | Comportamento |
|---|---|
| Normal | O histórico é buscado de novo a cada 15 s com a aba visível (`use-observability-history.ts`). `freshness.tsx` mostra quando foi a última busca |
| Linhas ainda na fila | Somadas por cima do que veio do banco (`observability-merge.ts`), para nada "sumir" enquanto o envio não termina |
| Backend fora do ar | Um aviso com a idade dos números. Os números da aba (o que aconteceu desde que ela abriu) continuam aparecendo, e só o filtro de agente funciona |
