# Como funciona

## Um turno de ponta a ponta

```mermaid
sequenceDiagram
  autonumber
  participant C as Chat (cliente ACP)
  participant T as teams-acp (index.ts)
  participant S as Supervisor (deep agent)
  participant M1 as ask_opencode → OpenCode
  participant M2 as ask_claude → Claude Code
  participant N as Notas (.teams/<sessão>/notes)

  C->>T: session/prompt
  T->>T: grava a mensagem (events.jsonl) e abre a contagem de uso
  T->>S: agent.stream({messages}) com os callbacks
  S->>S: chama o modelo: planeja e divide em tarefas
  par tarefas independentes, na MESMA mensagem
    S->>M1: ask_opencode({task})
    T-->>C: tool_call "OpenCode: <tarefa>" (_meta teammate)
    M1->>M1: AcpMember.ask: conecta (efêmero), session/new {cwd}, prompt
    M1-->>T: texto ao vivo (em lotes de ~300 ms)
    T-->>C: tool_call_update (_meta teammate, delta)
    M1->>N: arquiva a resposta em /notes/opencode-01.md
    M1-->>S: resposta + "[filed in /notes/opencode-01.md]"
  and
    S->>M2: ask_claude({task})
    M2->>N: /notes/claude-01.md
    M2-->>S: resposta + caminho da nota
  end
  S->>N: lê as notas, escreve as próprias
  S-->>T: mensagem final do supervisor
  T-->>C: agent_message_chunk (texto do supervisor)
  T-->>C: stopReason end_turn + uso somado (supervisor + membros)
  T->>T: grava as mensagens do LangChain (messages.json)
```

## As ferramentas dos membros

Cada membro do time vira uma ferramenta do LangChain chamada **`ask_<id>`** (`toolNameFor`), com um único argumento, `task`. A descrição da ferramenta diz ao supervisor no que o membro é bom e lembra que **o membro não vê a conversa**, então a tarefa precisa vir completa.

Ao ser chamada, a ferramenta:

1. **Pega o `AcpMember` do membro** ou cria um. A conexão é aberta no primeiro uso e mantida durante o time, então o membro guarda o próprio contexto entre as tarefas que recebe.
2. **Monta o texto** com `memberTask`: as instruções fixas do membro (se houver) e a tarefa.
3. **Chama `ask()`**, que conecta ao hub do membro em **modo efêmero**, faz `session/new` com a pasta do projeto e manda o prompt. Os pedidos de permissão do membro são **aprovados automaticamente**: quem o usuário aprova é o time, não cada membro.
4. **Arquiva a resposta** em `/notes/<membro>-NN.md`, com a tarefa, a resposta e as ferramentas que o membro usou.
5. **Devolve ao supervisor** a resposta e o caminho da nota.

### Paralelismo

O prompt do supervisor manda chamar várias ferramentas de membro **na mesma mensagem** quando as tarefas não dependem uma da outra, e só encadear quando uma precisa da resposta da outra. O deep agent executa as chamadas da mesma mensagem ao mesmo tempo, então duas tarefas levam o tempo da mais lenta, não a soma.

### Notas compartilhadas: a memória do time

O supervisor tem as ferramentas de arquivo do deep agent: ler, escrever, listar. Elas usam um `FilesystemBackend` em **modo virtual**, com a raiz na pasta de notas da sessão. Assim:

- o supervisor **só enxerga as notas**, nunca o disco inteiro;
- quem edita o repositório são os **membros**, cada um pela sua sessão na pasta do projeto;
- uma tarefa posterior pode ler o que uma anterior arquivou, inclusive depois de **trocar de time**, porque a pasta de notas é a mesma.

### Quando um membro falha

Uma falha de um membro, como limite de taxa ou agente fora do ar, **não derruba o time**. A ferramenta:

1. registra o tempo gasto;
2. fecha a conexão do membro e a descarta, para que a próxima tarefa reconecte do zero;
3. arquiva uma nota `FAILED: <motivo>`;
4. devolve ao supervisor "*<membro> could not finish: … Continue without it, and say so in your answer.*"

## O que o cliente vê

O agente manda ao cliente:

| Origem | Update |
|---|---|
| Texto do supervisor | `agent_message_chunk`, uma mensagem por passo concluído. O texto não sai token a token: o middleware do deepagents rejeita um resultado do modelo em streaming |
| Ferramentas do próprio supervisor (arquivos, GEO) | `tool_call` / `tool_call_update`, com até 2.000 caracteres do resultado |
| Uma delegação a um membro | `tool_call` com título "<Membro>: <tarefa>", e `tool_call_update` ao terminar ou falhar |
| O trabalho do membro ao vivo | `tool_call_update` com `_meta["use-acp/teammate"] = { memberId, memberName, delta }` e **sem `content`**, para o card da timeline não crescer a cada pedaço. O texto é agrupado em lotes de ~300 ms (`stream-batch.ts`). As ferramentas que o membro usa vão do mesmo jeito |

O demo usa esse `_meta` para montar o **painel de teammates** (`demo/components/teammates-panel.tsx`, `demo/lib/teammates.ts`). O painel tem um card por membro, com estado, tarefa, ferramentas e o texto ao vivo, separado da conversa do supervisor.

## Cancelar

`session/cancel` aborta o stream do supervisor e manda `session/cancel` a todos os membros com trabalho em andamento. O turno termina com `stopReason: "cancelled"`. As mensagens do LangChain acumuladas até ali são salvas mesmo assim, para uma retomada manter o que o supervisor já fez.
