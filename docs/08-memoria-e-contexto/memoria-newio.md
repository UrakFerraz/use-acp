# A memória dos agentes do Newio

Um agente do Newio pode ter **memória de longo prazo**: fatos duráveis que ele mesmo guarda, com ferramentas, para usar em sessões futuras. Ela vale para qualquer sessão e qualquer conversa do agente, e sobrevive a reiniciar o processo e a trocar de sessão. É **opcional**: liga e desliga por agente, na aba Memory (`memory_enabled`).

## Escopos

Cada item de memória (`newio_memory`) pertence a um escopo:

| Escopo | Chave | Para quê |
|---|---|---|
| `global` | — | O que vale em qualquer lugar: instruções permanentes e preferências do dono |
| `user` | o username da pessoa | O que o agente sabe sobre uma pessoa ou outro agente |
| `conversation` | o id da conversa | O que vale numa conversa, como as decisões de um grupo ou o estado de uma Work Session |

Em cada escopo há dois tipos de item:
- **um resumo** curto (`summary`);
- **fatos** (`fact`), um por item, com id próprio para editar e apagar.

O escopo de uma chamada sai dos parâmetros: com `conversationId`, é a conversa, e o agente precisa ser membro dela; com `username`, é a pessoa; sem nenhum dos dois, é o global.

### Limites

`backend/src/newio/memory.ts`, iguais aos do newio.app:

| Limite | Valor |
|---|---|
| Fatos por escopo | 20 |
| Resumo | 1 KB |
| Fatos de um escopo, somados | 5 KB |
| Memória global inteira (fatos + resumo) | 5 KB |

Uma escrita que passaria do limite é recusada com o motivo, e o agente precisa resumir ou apagar algo antes.

## As ferramentas

As ferramentas do servidor MCP `newio` cuidam da memória. As regras ficam no backend (`backend/src/newio/tools.ts`), e com a memória desligada todas respondem `memory_off`.

| Ferramenta | Faz |
|---|---|
| `get_memory` | Lê um escopo: de uma pessoa (`username`), de uma conversa (`conversationId`) ou, sem os dois, o global |
| `add_memory` | Acrescenta um fato a um escopo |
| `update_memory`, `delete_memory` | Edita ou apaga um fato pelo id |
| `update_memory_summary` | Define o resumo de um escopo. Mandar vazio apaga |

O dono vê e edita a mesma memória na aba **Memory** do agente. Cada mudança dispara `memory.updated` no stream.

## Quando a memória entra numa sessão

```mermaid
sequenceDiagram
  autonumber
  participant R as AgentRuntime (connector)
  participant API as Backend
  participant A as Agente

  Note over R: primeiro turno de uma sessão
  R->>API: GET /daemon/agents/<id>/context
  API-->>R: dono + memória (só se memory_enabled)
  R->>A: preâmbulo: resumo global, fatos globais [com id],<br/>resumos das pessoas e conversas
  Note over A: durante a conversa, o agente usa<br/>get_memory / add_memory / update_memory…
  A->>API: ferramentas MCP (token do agente)
```

O preâmbulo traz **o resumo e os fatos globais**, cada fato com o id para o agente poder editá-lo, e **os resumos** dos escopos de pessoas e conversas. Os fatos de uma pessoa ou de uma conversa ficam de fora, para o preâmbulo não crescer sem limite; o agente os busca com `get_memory` quando precisa. O preâmbulo também lembra o agente de manter a memória atualizada, **só com fatos duráveis**.

## Os três momentos em que o agente é lembrado de guardar memória

| Momento | Quem dispara | Mensagem ao agente |
|---|---|---|
| **"Update memory now"** | O dono, no menu de controle (`update_memory`) | Guardar agora os fatos duráveis desta sessão (sobre pessoas, conversas e instruções permanentes), pular os detalhes passageiros, responder com nada |
| **Fim por ociosidade** | O connector, depois de 1 hora sem atividade, se o agente sabe fechar sessões | A sessão vai fechar: guardar os fatos duráveis primeiro |
| **Troca de sessão** | O dono ("Start new session") | Guardar os fatos duráveis e escrever uma **nota de passagem** para a sessão seguinte |

Os três só pedem para guardar se a memória estiver ligada. A troca de sessão pede a nota de passagem de qualquer jeito.

## A nota de passagem

Trocar de sessão (`new_session`) é o jeito de começar com a **janela de contexto vazia** sem perder o fio:

```mermaid
flowchart LR
  old["Sessão antiga<br/>(janela cheia)"] -- "pedido: guarde a memória e<br/>escreva uma nota de passagem" --> note["Nota: o que está em andamento,<br/>decisões tomadas, próximos passos"]
  note --> db[("newio_sessions.handoff_note")]
  db --> fresh["Sessão nova<br/>preâmbulo + 'Handoff note from<br/>your previous session'"]
  mem[("Memória de longo prazo")] --> fresh
```

A nota **não é mostrada a ninguém**: o connector a captura em vez de postá-la na conversa (`capture`). Ela vai só para o preâmbulo da sessão nova, uma vez.
