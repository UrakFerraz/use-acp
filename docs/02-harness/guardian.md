# O guardião de processos

Toda chamada de ferramenta de um agente vira um **processo de verdade** no sistema: uma busca, um build, um type check, uma suíte de testes, um script. Quase todos terminam em segundos. Alguns não terminam nunca: uma busca que incha na memória, um teste que espera algo que não vem. Chamadas de ferramenta não têm prazo, e quando o agente fecha o processo pode continuar vivo, órfão. Num dia de runs do Software Factory e do Agents Teams, isso se acumula e a máquina fica lenta sem motivo aparente.

O guardião vigia esses processos, aponta os que parecem travados, diz qual agente os iniciou e deixa você encerrá-los. **Por padrão ele só avisa**: nada é encerrado sem que alguém peça, a não ser que o encerramento automático seja ligado.

A ideia vem do [Process Guard do AgentsRoom](https://agentsroom.dev/pt/features/process-guard). O plano que registra a construção é `demo/PROCESS-GUARDIAN-PLAN.md`.

```mermaid
flowchart LR
  page["Página Process Guardian<br/>(e o selo na barra lateral)"] -- "/api/guardian, a cada 10 s" --> backend["Backend :3010"]
  backend -- "GET /guardian em cada hub" --> hubs["Hubs 3003–3009"]
  backend -- "ajustes" --> db[("guardian_settings")]
  hubs -- "uma varredura por minuto" --> proc["/proc<br/>árvore sob cada conexão guardada"]
```

## O que é vigiado

**Só o que o Software Factory e o Agents Teams iniciam.** As sessões do chat ficam de fora.

Os papéis do factory e os membros de um time não rodam ferramentas nos hubs 3008 e 3009: cada um abre uma conexão efêmera com o hub do seu agente (3003 Claude Code, 3005 Codex, 3006 OpenCode, 3007 Antigravity), e é sob esse agente que os processos nascem. Por isso cada conexão diz de onde vem:

| Quem | Como se identifica |
|---|---|
| Membro do Agents Teams | `?guard=agents-teams&label=<membro>` na URL do hub (`AcpMember`, opção `guard`) |
| Papel do Software Factory | `?guard=software-factory&label=<papel>` (`member-pool.ts`) |
| Os próprios hubs 3008 e 3009 | Sobem com `--guard agents-teams` e `--guard software-factory`: toda conexão deles é guardada, porque o supervisor e o factory também iniciam processos (os comandos de qualidade, o git, os runs do kanban worker) |

Uma origem que não seja uma dessas duas deixa a conexão sem guarda: um erro de digitação não vira vigilância por engano. O `/status` do hub lista as conexões guardadas em `guarded[]`, com o pid do agente, a sessão do último prompt e se o turno ainda corre.

**Nunca são vigiados**, sob qualquer hub: o próprio agente (identificado pelo comando que o hub roda, sem lista fixa de nomes), o CLI do Claude Agent SDK, os binários do codex, opencode e agy, e os servidores MCP. Os processos que eles iniciam continuam vigiados.

- **Pelo nome do programa, nunca pelas pastas em volta**: o nome do arquivo e os pacotes em que ele está (`…/node_modules/@scope/pkg/…`). Um `vitest` rodando numa pasta `rea-mcp`, ou um script em `/tmp/claude-1000/`, continua vigiado.
- **Um servidor MCP** é reconhecido pelo nome (`mcp-server-…`, `@playwright/mcp`, `@modelcontextprotocol/…`) ou por um argumento que o inicia (`rea mcp`, `serena start-mcp-server`, `--mcp`). Um caminho ou um arquivo de teste não conta: `vitest run src/mcp/x.test.ts` é uma chamada de ferramenta.
- **`GUARDIAN_PROTECT`** acrescenta uma expressão regular, comparada com a linha de comando inteira: para um servidor MCP que não se identifica assim, como um contêiner (`docker run … mcp/github`).

## Como mede

- **Uma varredura por minuto**, lendo o `/proc` uma vez e percorrendo a árvore sob o agente de cada conexão guardada. Sem conexão guardada nem processo para acompanhar, o `/proc` nem é lido.
- **Memória real**: residente mais o que foi para o swap (`VmRSS + VmSwap`). Só o residente esconde justamente o processo que empurrou gigabytes para o swap. É lida só dos processos mais velhos que a idade mínima.
- **CPU como taxa** entre duas varreduras, não como média da vida inteira: um processo que trabalhou muito e depois parou aparece parado.
- **Órfãos por adoção**: todo processo visto sob um agente guardado fica registrado por pid **e** instante de início. Se o agente some e o processo continua, ele aparece como órfão nas varreduras seguintes. O registro não depende do pai do processo, que muda de sistema para sistema (init, o gerenciador de usuário do systemd, ou nenhum). O instante de início impede que um pid reaproveitado pelo kernel seja confundido com o processo antigo.

**Só Linux, WSL2 incluído.** Em outro sistema o hub responde `supported: false` e não vigia nada.

## Os motivos

| Motivo | Quando |
|---|---|
| `stuck` (travado) | Mais velho que a idade mínima, segurando pelo menos o limite de memória, e sem usar CPU desde a varredura anterior (menos de 5%) |
| `hog` | Segurando o dobro do limite, ocupado ou não |
| `orphan` | O agente dele sumiu e ele continua rodando |
| `group` | Todos os processos vigiados, juntos, passam da metade da memória da máquina. Todos os medidos são apontados, mesmo que nenhum passe do limite sozinho |

Na primeira vez que vê um processo, o guardião ainda não sabe a CPU dele: um processo só fica `stuck` a partir da segunda varredura.

## O que dá para fazer

| Ação | O que acontece |
|---|---|
| **Encerrar** um processo | `SIGTERM` para ele e para tudo o que ele iniciou, do mais fundo para cima, e `SIGKILL` 5 s depois ao que ainda estiver lá. Só para um processo que o guardião adotou, e só enquanto o pid ainda for aquele processo (mesmo instante de início). A chamada de ferramenta falha; o agente segue |
| **Interromper o agente** | `session/cancel` para o agente da conexão, como o botão de parar da página. O turno termina com `cancelled`; o agente continua de pé, com o contexto, e nada é reiniciado |
| **Encerrar automaticamente** | Desligado por padrão. Ligado, encerra a cada varredura os processos `stuck` ou `orphan` **e ociosos**. Nunca um que ainda usa CPU, nem um apontado só pelo `group` |

## Ajustes

| Ajuste | Padrão | Variável do hub |
|---|---|---|
| Vigiar | ligado | `GUARDIAN_ENABLED=0` desliga |
| Limite de memória | 2 GB | `GUARDIAN_MEMORY_LIMIT_MB` |
| Idade mínima para medir | 5 min | `GUARDIAN_MIN_AGE` (`5m`, `90s`…) |
| Encerrar automaticamente | desligado | — |
| Intervalo entre varreduras | 1 min | `GUARDIAN_INTERVAL` |

As variáveis valem para um hub que acabou de subir. Quando alguém salva os ajustes na página, eles vão para uma linha da tabela `guardian_settings` (migration `020`) e o backend os manda a todo hub. A cada leitura, o hub que voltou com outros ajustes (porque reiniciou) recebe de novo. Antes de existir um ajuste salvo, a página mostra o que os hubs rodam, e uma mudança parte desses valores.

## A tela

- **Barra lateral**: o item **Process Guardian** fica com um escudo vermelho e o número de processos apontados.
- **Aviso**: um processo apontado pela primeira vez gera um toast, uma vez só, em qualquer tela, com um atalho para a página.
- **Página**: contadores, os hubs (online ou não, e por quê), os processos agrupados pela conexão que os iniciou (origem, papel ou membro, hub), com memória, CPU, idade e motivos. Em cada grupo, **Interromper agente** quando há um turno correndo; em cada processo, **Encerrar**, com confirmação. Embaixo, a atividade recente (apontado, encerrado, interrompido) e os ajustes.

## HTTP

No **hub** (`demo/hub/server.ts`):

| Rota | O quê |
|---|---|
| `GET /guardian` | A última varredura: `supported`, `settings`, `scannedAt`, `guarded`, `processes`, `flagged`, `events`. Aceita CORS, como o `/status` |
| `POST /guardian/scan` | Varre agora |
| `POST /guardian/kill` | `{pid, startTicks}`. `404` se o guardião não vigia esse processo, `410` se ele já acabou |
| `POST /guardian/interrupt` | `{connection}`. `404` se a conexão não existe ou não é guardada, `409` sem turno correndo |
| `PUT /guardian/settings` | Qualquer um de `{enabled, memoryLimitBytes, minAgeMs, autoKill}`; depois varre |

As rotas que mudam algo **só aceitam `application/json` e não respondem com CORS**: uma página aberta no navegador não consegue mandar isso sem um preflight que o hub nunca aprova, e por isso não consegue encerrar processos.

No **backend** (`backend/src/routes/guardian.ts`), para a página:

| Rota | O quê |
|---|---|
| `GET /api/guardian` | Os relatórios de todos os hubs de `GUARDIAN_HUB_PORTS` (padrão `3003,3005,3006,3007,3008,3009`). Um hub fora do ar aparece offline com `not running`; um hub de antes do guardião, com `has no guardian: restart it` |
| `POST /api/guardian/scan` | Todos os hubs varrem agora |
| `POST /api/guardian/kill`, `/interrupt` | Com `port`: vão só para um hub da lista, e devolvem o que ele respondeu. `502` se o hub não responde |
| `PUT /api/guardian/settings` | Salva e manda para todos os hubs |

Os tipos dessas respostas ficam em `backend/src/guardian/contract.ts`. O backend não pode importar o hub, então `demo/hub/guardian/contract.test.ts` confere, no `pnpm typecheck`, que os dois lados continuam iguais.

## Arquivos

| Arquivo | Papel |
|---|---|
| `demo/hub/guardian/proc.ts` | A leitura do `/proc` |
| `demo/hub/guardian/classify.ts` | As regras, como funções puras: árvore, CPU, protegidos, órfãos, motivos, o que o encerramento automático pode encerrar |
| `demo/hub/guardian/guardian.ts` | O `ProcessGuardian` de cada hub: varredura, adoção, encerrar, interromper, ajustes, eventos |
| `demo/hub/hub-core.ts` | As conexões guardadas (`guarded()`) e o `interrupt()` |
| `demo/hub/args.ts` | `--guard` e o `?guard=` da URL |
| `demo/teams-acp/acp-member.ts` | A opção `guard` de um membro, que vira a URL guardada |
| `backend/src/routes/guardian.ts`, `queries/guardian.ts`, `guardian/contract.ts` | A visão de todos os hubs, os ajustes salvos e os tipos |
| `demo/hooks/use-guardian.ts`, `demo/lib/guardian/` | O estado da página, o cliente da API e o que a tela mostra |
| `demo/components/guardian/` | A página e o card de ajustes |
