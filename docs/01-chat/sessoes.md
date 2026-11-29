# Sessões

Uma **sessão** é uma conversa dentro de um processo de agente. Ela tem uma pasta de trabalho (`cwd`) fixa, um histórico e, às vezes, opções próprias, como modelo e esforço. O chat mantém uma lista de sessões por agente e sabe quais delas o processo do agente conectado **conhece agora**, as "vivas", e quais precisam ser recarregadas.

Tudo isto está em `demo/acp-demo.tsx`, com a lógica pura em `demo/lib/` (`workspace-folder.ts`, `ui-state.ts`, `agent-liveness.ts`, `client-id.ts`).

## Ciclo de vida

```mermaid
flowchart TD
  pick["Escolher agente e pasta"] --> conn["Conectar ao hub<br/>initialize → capacidades"]
  conn --> list{"O agente lista sessões?<br/>(sessionCapabilities.list)"}
  list -- "sim" --> listed["session/list {cwd: pasta}<br/>sessões guardadas entram na lista"]
  list -- "não" --> only["A lista tem só as sessões<br/>criadas nesta página"]
  listed --> choose
  only --> choose
  choose{"Nova ou existente?"}
  choose -- "Nova" --> new["session/new {cwd: pasta atual}"]
  new --> live["Sessão viva e ativa"]
  choose -- "Existente" --> known{"O processo atual<br/>conhece a sessão?"}
  known -- "sim" --> live
  known -- "não" --> canload{"loadSession?"}
  canload -- "sim" --> load["limpa a timeline<br/>session/load {cwd: pasta da sessão}<br/>o agente repete a conversa"]
  load --> live
  canload -- "não" --> dead["Erro: a sessão acabou com a conexão.<br/>Comece uma nova."]
  live --> prompt["session/prompt …"]
```

### Criar

- **"New session"** chama `session/new` com a **pasta selecionada agora** para aquele agente.
- A sessão entra na lista com agente, pasta, data e, quando o agente informa, o título.

### Listar

- Logo depois do `initialize`, se o agente diz que sabe listar, o chat pede as sessões guardadas daquela pasta, página por página (`nextCursor`).
- **Trocar de pasta** dispara outra listagem: cada pasta mostra as suas sessões, e as das outras ficam na lista, escondidas.
- Sessões que você apagou num agente que não sabe apagar ficam em `acp-demo:dismissed-sessions` e não voltam.

### Retomar

`ensureSessionLive` roda antes de cada prompt e ao clicar numa sessão. Se o processo atual não conhece a sessão (o agente reiniciou, ou a conexão caiu), ele a recarrega:

1. Confere que o agente já respondeu ao `initialize`. Antes disso, "não sabe recarregar" e "ainda não sei" parecem iguais, então pede para tentar de novo.
2. Exige a capacidade `loadSession`. Sem ela, a sessão é dada como perdida.
3. **Limpa a timeline**, porque o agente vai repetir a conversa inteira ao carregar.
4. Chama `session/load` com a **pasta em que a sessão foi criada**, não a selecionada agora. O ACP exige que a pasta do load seja a mesma.

Quando a conexão de um agente cai, o chat esquece quais sessões estavam vivas naquele processo (`droppedAgentIds`), e o próximo prompt passa pelo `session/load`. Sem isso, o prompt iria para um processo novo que não conhece a sessão.

### Fechar e apagar

Apagar segue o que o agente oferece (`sessionCapabilities`):

1. Se a sessão está viva e o agente sabe **fechar**, `session/close` interrompe o que ela estiver fazendo.
2. Se o agente sabe **apagar**, chama `session/delete`. Se não sabe, a sessão é só **escondida** localmente.
3. A sessão sai da lista. Se era a ativa, nenhuma fica ativa. Se era a "última" de algum agente, isso é esquecido.

"Clear all" apaga uma por uma e para na primeira falha, para a lista continuar mostrando o que não foi apagado.

## Pasta de trabalho por agente

Cada agente tem a sua pasta (`acp-demo:cwd-by-agent`), escolhida no campo do card do agente com o componente `WorkspaceFolder`:

- **Validação no backend.** O campo só aplica a pasta depois que o backend confirma, por `/api/fs/resolve`, que ela existe e pode ser lida. Isso acontece ao apertar Enter ou sair do campo, não a cada tecla. O backend expande `~`, normaliza o caminho e segue links simbólicos.
- **Browse.** Abre um navegador de pastas (`/api/fs/list`), com as pastas recentes.
- **Espera enquanto confere.** Enquanto uma pasta digitada está sendo conferida, "New session" espera: uma sessão aberta nesse intervalo pegaria a pasta antiga.

Uma sessão nunca muda de pasta. Mudar a pasta do agente só afeta as **próximas** sessões. O histórico completo de como isso foi construído está em `demo/WORKSPACE-FOLDER-PLAN.md`.

## Trocar de agente e voltar

O chat lembra a sessão ativa de cada agente (`lastSessionByAgent`, em `acp-demo:ui-state`). Ao voltar para um agente, ou ao recarregar a página, ele reabre aquela sessão assim que o `initialize` confirma que o agente sabe recarregar sessões. Se a sessão não abre mais, porque foi apagada fora do demo, ela é esquecida, para não falhar de novo a cada recarga.

A biblioteca roda com `keepAlive: true` no demo, então as conexões com os outros agentes continuam abertas em segundo plano enquanto você troca.

## Recarregar a página no meio de um turno

É aqui que entra o modo persistente do hub. A aba tem um nome fixo (`acp-demo:client-id`, no `sessionStorage`), que vai na conexão como `acp.client.<id>`. O hub mantém o processo do agente vivo enquanto a página recarrega.

```mermaid
sequenceDiagram
  autonumber
  participant P1 as Página (antes)
  participant H as Hub (persistente)
  participant A as Agente
  participant P2 as Página (depois da recarga)

  P1->>H: session/prompt
  H->>A: session/prompt
  A-->>H: session/update…
  H-->>P1: session/update…
  Note over P1: a página recarrega
  P1--xH: conexão fecha (o processo continua)
  A-->>H: mais updates (o hub guarda)
  P2->>H: conecta com o mesmo acp.client.id → reanexa
  P2->>H: initialize (respondido pelo hub com a primeira resposta)
  P2->>H: session/load
  H-->>P2: replay dos updates guardados +<br/>_meta["use-acp/hub"].turn = {startedAt, inFlight}
  P2->>P2: adota o turno (startTurnTiming com o startedAt original)
  P2->>H: _use-acp/await_turn {sessionId}
  A-->>H: fim do turno (stopReason, uso)
  H-->>P2: resultado do turno
  P2->>P2: fecha o turno como uma resposta normal<br/>(tempo, uso, registro de observability)
```

Se o turno terminou enquanto não havia página conectada, o hub guarda o resultado, e o `await_turn` responde na hora. Um pedido de permissão feito nesse intervalo fica esperando até uma página responder.

Uma aba nova recebe outro nome, então **duas abas nunca dividem o mesmo processo de agente**. A janela do Peek, do Newio, descarta o nome que herdaria da aba que a abriu.

## Autenticação no agente

Se o agente responde a `session/new` com `auth_required`, o chat abre um diálogo com os métodos que o agente anunciou no `initialize` e chama `authenticate({ methodId })`. Um login no navegador mantém o `authenticate` pendente até o usuário terminar.
