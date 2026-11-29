# Memória e contexto

Três ideias aparecem em todo o projeto, e é fácil confundi-las:

| Ideia | O que é | Quanto dura |
|---|---|---|
| **Contexto** (janela de contexto) | O que o modelo tem "na cabeça" numa sessão: a conversa, os arquivos lidos, os resultados de ferramentas. É limitado pelo tamanho da janela do modelo | Enquanto a sessão existir, até ela encher, ser compactada ou ser trocada |
| **Sessão persistida** | O registro de uma sessão guardado em disco ou no banco, para **retomá-la** depois que o processo reinicia ou a página recarrega | Até alguém apagar |
| **Memória** | Fatos duráveis que um agente guarda **de propósito**, para usar em sessões futuras | Até o agente ou o dono apagarem |

## Onde cada coisa é lembrada

```mermaid
flowchart TB
  subgraph ctx["Contexto (dentro da sessão do agente)"]
    c1["Chat: a sessão do agente"]
    c2["Teams: a conversa do supervisor<br/>+ a sessão de cada membro"]
    c3["Factory: a sessão de cada papel,<br/>reaproveitada entre as fases do run"]
    c4["Newio: as sessões do agente por route key"]
  end
  subgraph pers["Persistência (para retomar)"]
    p1["Hub: cópia dos updates por sessão (memória do processo)"]
    p2["Cada CLI: o próprio histórico (~/.claude…)"]
    p3[".teams/&lt;sessão&gt;/"]
    p4[".factory/acp-sessions/ e .factory/sessions/&lt;run&gt;/"]
    p5["newio_sessions (Postgres)"]
  end
  subgraph mem["Memória e passagem de bastão"]
    m1["Newio: memória de longo prazo (newio_memory)"]
    m2["Newio: nota de passagem ao trocar de sessão"]
    m3["Teams: notas compartilhadas (/notes)"]
    m4["Factory: envelopes + context_handoff + specs/"]
  end
  c1 --> p1
  c1 --> p2
  c2 --> p3
  c3 --> p4
  c4 --> p5
  c4 --> m1
  c4 --> m2
  c2 --> m3
  c3 --> m4
```

| Área | Contexto | Como retoma | O que sobrevive além da sessão |
|---|---|---|---|
| **Chat** | A sessão ACP do agente | O hub responde `session/load` com a cópia que guardou. Sem ela, o próprio agente repete a conversa a partir do histórico dele | O histórico do próprio CLI |
| **Agents Teams** | As mensagens do supervisor e a sessão de cada membro, mantida enquanto o time existe | `.teams/<sessão>/`: os eventos são repetidos e as mensagens do LangChain recarregadas | As **notas** em `/notes`, que continuam mesmo depois de trocar de time |
| **Software Factory** | Uma sessão por papel, **reaproveitada entre as fases** do run: o builder de `build` é o mesmo de `fix_1` | `.factory/acp-sessions/<id>/` repete os eventos da sessão do chat | Envelopes, o `context_handoff/` do run, o spec em `specs/` e os commits |
| **Newio** | Uma sessão por route key de cada agente | `newio_sessions` (route key → sessão ACP, pasta) e `session/load`, se a pasta for a mesma | A **memória** de longo prazo e a **nota de passagem** |
| **Kanban** | O worker não tem contexto próprio: cada card abre uma sessão nova no factory | Um card retoma rodando de novo (Retry) | A linha do tempo do card e o run do factory |

## Páginas

| Página | Conteúdo |
|---|---|
| [A memória dos agentes do Newio](memoria-newio.md) | Os escopos (global, pessoa, conversa), as ferramentas, os limites, o que entra no preâmbulo, "Update memory now", o fim de sessão por ociosidade e a nota de passagem |
| [Janelas de contexto](janelas-de-contexto.md) | Como cada agente informa a ocupação, os níveis de aviso, o relatório `/context` do Claude Code, onde a ocupação aparece e o que fazer quando a janela enche (compactar ou trocar de sessão) |
| [Sessões e passagem de bastão](sessoes-e-passagem.md) | Como cada área guarda e retoma sessões, e como o trabalho passa de um agente para outro: envelopes e handoffs no factory, notas no Teams e notas de passagem no Newio |
