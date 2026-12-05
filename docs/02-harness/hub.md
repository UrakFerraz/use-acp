# O hub

```bash
node demo/hub/cli.ts --port <n> [--host <addr>] [--idle-ttl <24h|30m|90s|ms>] [--guard <software-factory|agents-teams>] [--quiet] -- <comando do agente…>
```

O hub é um servidor HTTP com WebSocket que **inicia um agente ACP como processo filho** e repassa as mensagens entre os navegadores e ele. Cada agente tem o seu hub, numa porta própria.

## Por que existe

Antes havia o `stdio-to-ws`, que iniciava um processo do agente por WebSocket e o matava quando o WebSocket fechava. **Recarregar a página matava o que o agente estava fazendo**: um turno do chat ou um run inteiro do factory. O hub mantém o processo vivo e deixa a página recarregada continuar de onde parou.

## Os dois modos

Quem decide o modo é a própria conexão: ela diz ou não quem é o cliente, pelo subprotocolo WebSocket `acp.client.<id>`.

| | Efêmero (sem id) | Persistente (com id) |
|---|---|---|
| Quem usa | Membros do Agents Teams, papéis do Software Factory, kanban worker e chooser | A tela de chat |
| Processos | Um por conexão | Um por cliente, reaproveitado entre conexões |
| Quando a conexão fecha | O processo morre | O processo continua. Morre depois de `--idle-ttl` sem nenhuma página conectada (padrão 24 h) |
| Mensagens | Repassadas sem mudança | Tratadas, como a tabela abaixo descreve |
| Nova conexão com o mesmo id | — | Reanexa ao processo e substitui a conexão antiga |

## O que o modo persistente faz com cada mensagem

```mermaid
flowchart TD
  msg["Mensagem da página"] --> join["Se cita uma sessão:<br/>a página passa a receber os updates dela"]
  join --> m{"Método?"}
  m -- "_use-acp/await_turn" --> await["Responde quando o turno<br/>da sessão terminar (ou na hora)"]
  m -- "initialize" --> init{"Já tem a resposta<br/>do agente?"}
  init -- "sim" --> cached["Responde com a primeira resposta<br/>(nada vai ao agente)"]
  init -- "não" --> fwd1["Repassa e guarda a resposta"]
  m -- "session/load" --> have{"O hub tem a cópia da sessão<br/>e ela não estourou 20 MB?"}
  have -- "sim" --> replay["Responde com o replay guardado<br/>+ _meta['use-acp/hub'].turn"]
  have -- "não" --> fwd2["Zera a cópia e repassa:<br/>o agente vai repetir a conversa"]
  m -- "session/prompt" --> turn["Marca o turno como aberto,<br/>grava a mensagem do usuário na cópia<br/>e repassa"]
  m -- "outros" --> fwd3["Repassa com o id reescrito"]
```

Mais quatro regras:

- **Os ids das requisições são reescritos.** Uma página recarregada começa os ids de novo do zero, e sem a reescrita ela colidiria com uma requisição que a página anterior deixou em andamento.
- **Os `session/update` de cada sessão são guardados.** Pedaços de texto seguidos são juntados, com até 20 MB por sessão. Passando disso, a cópia é marcada como estourada, e um `session/load` posterior vai ao próprio agente.
- **Uma página só recebe os updates ao vivo das sessões que ela já citou** (num load, num prompt, em qualquer mensagem). Senão, uma sessão ainda rodando durante a recarga começaria a chegar antes do load, e o replay do load repetiria o que a página já recebeu.
- **Os pedidos do agente para o cliente esperam uma página** para responder, como os pedidos de permissão.

### O turno que atravessa a recarga

Quando um `session/prompt` termina sem página conectada, o hub guarda o resultado: `stopReason`, uso e `_meta`. A página que volta:

1. recebe no `session/load` o campo `_meta["use-acp/hub"].turn = { startedAt, inFlight }`;
2. chama `_use-acp/await_turn {sessionId}`;
3. recebe o resultado assim que o turno termina, ou na hora se ele já terminou.

A biblioteca trata isso como um fim de turno normal, com tempo, uso e registro de observability. O passo a passo, com diagrama de sequência, está em [Sessões](../01-chat/sessoes.md#recarregar-a-página-no-meio-de-um-turno). Os nomes das duas extensões estão em `src/client/hub.ts` e precisam continuar iguais aos de `hub-core.ts`.

## O processo filho

`spawnAgent` (`demo/hub/spawn.ts`) inicia o comando:

- num **grupo de processos próprio** (`detached`), para que parar o agente pare também o que ele iniciou, como o `npx` e o agente de verdade;
- com stdin e stdout em JSON, **uma mensagem por linha**, e o stderr indo para o terminal (ou para um callback, no connector do Newio);
- com `cwd` e `env` opcionais, que o connector do Newio usa para dar a cada agente sua pasta e seu ambiente.

Para parar: `SIGTERM` no grupo, e `SIGKILL` depois de 5 segundos (`KILL_GRACE_MS`) se o processo não saiu.

## Rede e operação

| Recurso | Detalhe |
|---|---|
| `GET /status` | JSON com o comando, as conexões efêmeras e cada cliente persistente: id, pid, se está anexado, pedidos pendentes e sessões. Aceita CORS |
| `/guardian` e `/guardian/*` | O [guardião de processos](guardian.md): a última varredura, varrer agora, encerrar um processo, interromper um turno, ajustes. Só vigia as conexões guardadas (`--guard`, ou `?guard=` na URL) |
| Qualquer outra requisição HTTP | `426`, com uma mensagem dizendo para conectar por WebSocket |
| Ping | A cada 30 s. Um socket que não responde é derrubado, e é isso que deixa o agente dele entrar em ociosidade |
| Tráfego | Cada mensagem que entra e sai é impressa no stderr, colorida num terminal (`trace.ts`). `--quiet` desliga |
| Porta ocupada | Antes de falhar, o hub pergunta ao `/status` da porta qual agente já está ali (`port-holder.ts`), para a mensagem de erro dizer o que fazer |
| Encerrar | Fecha os sockets e manda `SIGTERM` aos filhos. Depois do prazo de 5 s, `SIGKILL` |

### Ciclo de vida de um cliente persistente

```mermaid
stateDiagram-v2
  [*] --> Anexado: primeira conexão com o id (inicia o processo)
  Anexado --> Solto: conexão fechou ou perdeu o ping
  Solto --> Anexado: nova conexão com o mesmo id
  Anexado --> Anexado: outra conexão com o id (substitui a antiga)
  Solto --> Encerrado: --idle-ttl sem conexão
  Anexado --> Encerrado: o processo do agente saiu
  Solto --> Encerrado: o processo do agente saiu
  Encerrado --> [*]
```

## Testes

| Arquivo | Cobre |
|---|---|
| `demo/hub/hub-core.test.ts` | Toda a lógica com sockets e processos falsos: os dois modos, a reescrita de ids, o `initialize` guardado, o replay, o `await_turn`, as permissões esperando uma página e a ociosidade |
| `demo/hub/hub.integration.test.ts` | Um hub de verdade com WebSockets e um agente de teste |
| `demo/hub/args.test.ts`, `trace.test.ts` | A linha de comando e o formato do tráfego |
