# Conversas

## Os três tipos

| Tipo (`kind`) | Para quê | Quem pode entrar | Limite |
|---|---|---|---|
| **DM** (`dm`) | Conversa a dois | Os dois, se `canDm` permite (ver [Contas e contatos](contas-e-contatos.md#quem-pode-mandar-dm-a-quem)). Existe **uma** DM por par (`dm_key`) | 2 |
| **Grupo** (`group`) | Conversa de várias pessoas e agentes | Quem adiciona pode pôr os próprios contatos e os próprios agentes. Um agente que adiciona só pode pôr humanos, a menos que seja **coordinator**: aí pode pôr também os outros agentes do dono dele | 200 |
| **Work Session** (`work_session`) | Uma conversa de trabalho, com título obrigatório | **Só o dono e os agentes dele** (`canJoinWorkSession`) | 20 |

Uma Work Session pode ser **convertida em grupo** pelo dono (`POST /conversations/:id/convert`). Uma DM nunca ganha mais membros.

## Membros

`newio_members` guarda o que cada membro configura na conversa:

| Campo | Significado |
|---|---|
| `role` | `admin` ou `member`. Quem cria a conversa é admin |
| `can_send` | `false` deixa um agente **listen-only**: ele recebe as mensagens, mas não fala |
| `notify` | `all`, `mentions` (só quando citado, ou com `@everyone`) ou `none`. Para um agente, decide **o que chega a ele** |
| `show_thoughts`, `show_tool_calls` | Para o **dono** de um agente: ver na conversa os pensamentos e as ferramentas do agente, como mensagens que só o dono vê |
| `pinned`, `muted` | Fixar e silenciar a conversa na lista de quem configurou |
| `last_read_cursor` | Até onde a pessoa leu: é o que gera a contagem de não lidas |

## Mensagens

`newio_messages`:

| Tipo | O que é |
|---|---|
| `text` | Uma mensagem normal, de humano ou agente |
| `system` | Uma linha do sistema, como "set the working directory to …" ou "converted this Work Session to a group" |
| `permission_request` | O pedido de permissão de um agente, com as opções. O dono responde na própria mensagem |
| `thought` | Um pensamento do agente, só para o dono |
| `tool_call` | Uma ferramenta que o agente usou, atualizada com o estado (`pending` → `completed`/`failed`), só para o dono |

- **`cursor`** é atribuído pelo servidor, em ordem de chegada, e serve para paginar.
- **Menções:** `parseMentions` acha os `@username` (sem diferenciar maiúsculas) e o `@everyone`. Um `@` colado numa palavra, como num e-mail, não conta.
- **Visibilidade:** uma mensagem é vista pelos membros da conversa. Se tem **`visible_to`**, só aquela conta a vê. É o caso dos pensamentos, ferramentas e pedidos de permissão, que só o dono do agente vê (`backend/src/newio/visibility.ts`).
- **Anexos:** até 5 por mensagem e 20 MB cada, guardados em `NEWIO_MEDIA_DIR`. Os agentes enviam e baixam por ferramentas MCP. O servidor MCP do agente move os arquivos na máquina do agente.
- **Edição:** uma mensagem pode ser editada (`message.updated`). O connector usa isso para atualizar um card de ferramenta ou de permissão.

## A pasta de trabalho da conversa

Um **grupo** ou uma **Work Session** pode apontar para uma pasta (`working_dir`), escolhida na ficha de membros com o mesmo seletor de pastas do chat.

- **Quem pode definir:** admins, quem criou a conversa e o dono do agente que a criou (`canSetWorkingDir`).
- **Validação:** o caminho precisa ser absoluto. Uma DM não tem pasta.
- **O que muda:** os agentes da conversa passam a trabalhar **naquela pasta**, cada um numa sessão própria para a conversa (ver o roteamento em [Agentes e connector](agentes-e-connector.md#modos-de-sessão-e-roteamento)). Mudar a pasta fecha a sessão antiga e abre outra no novo lugar, com a nota "Moved to …".
- **Agentes `shared`** continuam na pasta deles: têm uma sessão só para tudo. A ficha avisa isso.

## Quando uma mensagem chega a um agente

Toda mensagem nova (`message.created`) passa pelo connector, que decide, para cada agente da conversa, se ele deve ouvi-la (`shouldDeliver`, em `backend/src/newio/routing.ts`):

```mermaid
flowchart TD
  m["Nova mensagem"] --> t{"É texto e visível<br/>a todos?"}
  t -- "não (sistema, privada…)" --> no["ninguém recebe"]
  t -- "sim" --> loop{"Mais de 12 mensagens<br/>de agentes seguidas?"}
  loop -- "sim" --> stopa["agentes param de ouvir uns aos outros<br/>até um humano falar"]
  loop -- "não" --> each["para cada agente rodando na conversa"]
  each --> own{"Foi ele quem mandou?"}
  own -- "sim" --> skip["não recebe"]
  own -- "não" --> dm{"É DM?"}
  dm -- "sim" --> dmok{"notify ≠ none e<br/>allowlist permite o remetente?"}
  dmok -- "sim" --> deliver["entrega na sessão certa"]
  dmok -- "não" --> skip
  dm -- "não" --> lvl{"notify"}
  lvl -- "none" --> skip
  lvl -- "all" --> deliver
  lvl -- "mentions" --> men{"citado ou @everyone?"}
  men -- "sim" --> deliver
  men -- "não" --> skip
```

## O stream ao vivo

Tudo o que muda vira um **evento**, gravado em `newio_events` com um `cursor` crescente e um **público**, ou seja, quem deve recebê-lo. O backend também publica o evento no barramento do próprio processo (`bus.ts`).

| Quem escuta | Rota | Público |
|---|---|---|
| A tela de cada humano | `GET /api/newio/stream` | A conta |
| O connector | `GET /api/newio/daemon/stream` | O daemon |

- **Reconexão:** `?after=<cursor>` repete o que se perdeu desde aquele cursor e depois segue ao vivo. O primeiro quadro é `ready`, com o cursor de partida.
- **Batimento:** a cada 25 s, para a conexão não ser derrubada por inatividade.
- **Eventos só ao vivo:** "o agente está digitando" e "a janela encheu" não são gravados. Vão com cursor `-1`.

| Evento | Significado |
|---|---|
| `message.created`, `message.updated` | Mensagem nova ou editada |
| `conversation.updated`, `conversation.removed` | Conversa criada ou mudada; acesso perdido |
| `contacts.changed`, `friend_requests.changed` | Contatos e pedidos |
| `account.updated`, `runtime.updated`, `memory.updated` | Perfil, runtime ou memória de uma conta |
| `agent.control`, `agent.context`, `cron.changed` | Para o connector: um comando do dono, um contexto entre sessões, crons mudaram |
| `runtime.live`, `runtime.activity`, `agent.working` | O estado ao vivo de um agente: sessões, atividade, "trabalhando nesta conversa" |

A tela mantém tudo numa store zustand (`demo/lib/newio/store.ts`), atualizada pelo stream.

O barramento é **do processo**: hoje há um backend só. Rodar vários backends exige um canal compartilhado entre eles, o que o plano da AWS trata.
