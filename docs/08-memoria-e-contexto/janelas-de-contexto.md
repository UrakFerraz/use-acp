# Janelas de contexto

Uma **janela de contexto** é o limite de tokens que um modelo consegue considerar de uma vez numa sessão. Tudo entra nela: o prompt de sistema, a conversa, os arquivos lidos e os resultados de ferramentas. Quando ela enche, o agente precisa compactar (resumir o que já passou) ou a sessão precisa ser trocada.

No projeto, **cada sessão ACP é uma janela**. A observability a chama de "contexto" (`context_id`). Uma conversa de chat com o Teams envolve várias janelas: a do supervisor, que fica sem medida porque o gateway não informa o tamanho, e uma por membro. Um run do factory tem uma janela por papel.

## Como a ocupação chega

O ACP tem uma notificação para isso: **`usage_update`**, com `used` (tokens na janela), `size` (o tamanho da janela) e, às vezes, o custo acumulado. Cada agente manda quando e como quer:

| Agente | O que informa |
|---|---|
| Claude Code | `usage_update` com a janela e o custo. Também tem o comando local **`/context`**, com o relatório detalhado |
| Codex, OpenCode, Antigravity | Informam conforme o próprio adaptador ou ponte. Um agente que nunca manda `usage_update` aparece **sem medida**, e não vazio |
| Agents Teams (supervisor) | Nada: o gateway não publica o tamanho da janela, e o Teams não inventa um. Os membros informam as janelas deles |
| Software Factory | Uma leitura da janela de cada papel, a cada envio |

```mermaid
flowchart LR
  ag["Agente"] -- "usage_update {used, size, cost}" --> lib["use-acp<br/>sessionUsage (chat)"]
  ag --> conn["Connector Newio<br/>session.context"]
  ag --> fac["Factory<br/>(por papel)"]
  lib -- "ContextRecord (só quando muda)" --> obs[("observability_events<br/>kind = context")]
  conn --> obs
  fac --> obs
  lib --> chat["Chat: selo Context e Usage sheet"]
  conn --> live["Newio: menu de controle → Context<br/>(estado ao vivo)"]
  obs --> dash["Dashboard: medidores, linhas do tempo,<br/>Context Explorer, 'near the limit'"]
```

Leituras repetidas, com os mesmos números, são descartadas na origem: na biblioteca, no connector e no factory. Assim o banco não se enche de linhas iguais.

## Os níveis

`contextLevel` (`demo/lib/usage.ts`) divide a ocupação em três níveis, iguais em todas as telas:

| Ocupação | Nível | Aparência |
|---|---|---|
| até 60% | ok | normal |
| a partir de 60% | warn | amarelo |
| a partir de 80% | critical | vermelho. Conta como **"near the limit"** no dashboard |

## O relatório `/context` do Claude Code

O `/context` é um comando **local** do Claude Code: o `claude-agent-acp` o executa sem chamar o modelo e devolve o relatório como texto. O relatório mostra quanto da janela ocupa cada parte: prompt de sistema, ferramentas, MCP, mensagens, espaço livre e reserva.

- O chat pede o relatório com um **aside** (`acp.ask`), fora da timeline e da contagem de turnos.
- `demo/lib/claude-context.ts` lê o markdown. É o formato do agente e pode mudar, então o leitor fica com o que reconhece e ignora o resto.
- O relatório é **salvo** numa linha `context` da observability (`contextReportRow`). Assim, o modal de contexto do dashboard mostra o último relatório mesmo numa aba que não pode perguntar ao agente. Ele aparece desenhado como a grade de 20 × 10 quadrados que o próprio `/context` desenha.

## Quando a janela enche

| Onde | O que existe |
|---|---|
| **Chat** | O selo Context mostra a ocupação. Para começar do zero, abra uma sessão nova. O próprio agente pode compactar sozinho, conforme o produto |
| **Newio** | No menu de controle do agente, em **Context**: **Compact** manda `/compact` à sessão, se o agente tiver esse comando; **Start new session** troca a sessão com nota de passagem (ver [A memória dos agentes do Newio](memoria-newio.md#a-nota-de-passagem)). O modo `shared` é o que enche mais rápido, porque tudo vai para uma sessão só |
| **Software Factory** | Uma sessão por papel **só dentro de um run**: cada run começa com sessões novas. As correções de gate e de JSON voltam à mesma sessão, então uma fase com muitas correções ocupa mais |
| **Agents Teams** | A sessão de cada membro é mantida enquanto o time existe. Trocar de time fecha os membros: as sessões recomeçam, e as notas continuam |

## A API de compactação do Claude

A API do Claude tem compactação feita no servidor. Este projeto **não a usa diretamente**, porque fala com os agentes pelo ACP, e cada agente cuida da própria janela. Ver [Sessões e passagem de bastão](sessoes-e-passagem.md) para o que o projeto faz em volta disso.
