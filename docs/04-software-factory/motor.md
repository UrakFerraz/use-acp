# O motor: run, fases e chamadas de agente

## Do prompt ao run

O `FactoryAgent` (`demo/software-factory-acp/index.ts`) é um agente ACP. Um `session/prompt` vira um run assim:

```mermaid
flowchart TD
  p["session/prompt"] --> busy{"A sessão já tem<br/>um run ativo?"}
  busy -- "sim" --> e1["erro: já há um run"]
  busy -- "não" --> parse["parseAdwCommand: /adw --agent --base --config<br/>sem comando → ADW da sessão"]
  parse --> resolve["resolvePrompt: uma linha que é um arquivo<br/>da pasta vira o conteúdo do arquivo"]
  resolve --> cfg["loadConfig + validateConfig<br/>(roster e agentes que o ADW exige)"]
  cfg -- "inválido" --> e2["responde o motivo e falha<br/>(nada foi iniciado)"]
  cfg --> lock["WorkspaceLock em .factory/lock"]
  lock -- "ocupado" --> e3["'workspace busy: run X is active'"]
  lock --> setup["tracer + observability + MemberPool + Run<br/>.factory no .gitignore da pasta"]
  setup --> adw["ADW_FUNCTIONS[adw](env, {prompt, agent, base})"]
  adw --> finish["run.finish(aceito, motivo)"]
  finish --> cleanup["fecha os cards abertos, fecha os membros,<br/>solta o lock, esvazia o tracer"]
  cleanup --> line["linha final ✅ / ❌ / ⏹ / ⚠<br/>stopReason end_turn ou cancelled"]
```

| Peça | Arquivo | Papel |
|---|---|---|
| `WorkspaceLock` | `workspace-lock.ts` | **Um run por pasta.** Cria `.factory/lock` de forma exclusiva. Um lock deixado por um processo morto (crash, `kill -9`) é detectado (`process.kill(pid, 0)`) e tomado de volta, em vez de travar para sempre |
| `MemberPool` | `member-pool.ts` | Um `AcpMember` por papel do roster, criado no primeiro uso e **reaproveitado entre fases**. O builder de `build` é o mesmo de `fix_1`, com o contexto preservado. Conecta pela URL do agente do papel, em modo efêmero |
| `Run` | `runner.ts` | Roster + id do run + membros + tracer. Tem o primitivo `run.phase` e o `run.commit` |
| `adwEnv` | `adws/types.ts` | O que um ADW recebe: o run, os blocos de qualidade, a captura de mudanças e o git. Os testes injetam versões falsas |

O id do run tem 8 caracteres hexadecimais, como `c30d04b9`. O run fica registrado com a sessão ACP que o pediu (`acp_session_id`), e é por ela que o chat e o Kanban o acham.

## O primitivo `run.phase`

Toda fase, de qualquer tipo, passa por `run.phase(params, fn)`:

```mermaid
stateDiagram-v2
  [*] --> running: phase_start (linha completa no trace)
  running --> success: fn terminou sem erro
  running --> fail: erro (GateFailure, parse, exceção…)
  fail --> fail_cancelled: outcome = cancelled (abort)
  fail --> fail_blocked: outcome = blocked (agente inacessível)
  success --> [*]: phase_end {success}
  fail --> [*]: error + phase_end {fail}
```

- **O sucesso precisa ser conquistado.** A fase começa como falha, e só um retorno limpo de `fn` a marca como sucesso. Numa fase de agente, isso também exige um envelope válido e todos os gates verdes.
- **O id da fase** é `<run>_<seq com 2 dígitos>_<nome>`, como `c30d04b9_03_build`. O `seq` começa em 1.
- **O erro de uma fase** é guardado com no máximo 1.000 caracteres.
- **`outcome`** diz por que uma fase falhou quando a culpa não foi do trabalho:
  - `cancelled`: o run foi abortado;
  - `blocked`: o agente do papel não respondeu, com a mensagem "*can't reach <agente> at <url> -- start its bridge, then retry*". É o usuário que precisa agir.
- **`ph.call(...)`** só vale dentro de uma fase `agent`. **`ph.log(...)`** grava um evento `log` em qualquer fase. Na fase `request`, o `log` registra o pedido no run.

## Uma chamada de agente (`ph.call`)

`executeAgentCall` (`agents.ts`) é o núcleo: **o agente propõe, o código decide.**

```mermaid
flowchart TD
  start["ph.call({output, prompt, previous, gates})"] --> render["Renderiza system + user do papel<br/>(prompts/&lt;papel&gt;/*.md) e grava no trace"]
  render --> snap["snapshot das permissões<br/>(estado do git antes do agente)"]
  snap --> send["envia ao membro<br/>1º turno: system + user juntos; depois só user"]
  send --> parse{"JSON do envelope<br/>válido no schema?"}
  parse -- "não (até 2 vezes)" --> fix["pede para corrigir o JSON<br/>na MESMA sessão"] --> parse
  parse -- "não, esgotou" --> failp["fase falha"]
  parse -- "sim" --> gates["roda os gates da fase"]
  gates -- "violações e ainda há retries" --> corr["manda as violações como correção<br/>na MESMA sessão"] --> parse
  gates -- "violações, sem retries" --> failg["GateFailure: fase falha"]
  gates -- "tudo verde" --> enforce["enforce das permissões:<br/>compara o git antes e depois"]
  enforce -- "escreveu fora do permitido" --> breach["desfaz os arquivos e falha a fase<br/>(permission_breach)"]
  enforce -- "ok" --> done["grava o envelope, a sessão do agente,<br/>handoff e agent_end (uso, custo, contexto)"]
```

### Envelopes

Toda chamada declara um tipo de saída (`data-types.ts`). A **última mensagem** do agente tem de ser um JSON nesse formato. Ele é extraído do texto por `json-extract.ts`, que tolera texto antes e depois e procura primeiro o último bloco cercado por crases que comece com `{`.

| Tipo | Campos além da base |
|---|---|
| Base (`EnvelopeBase`) | `status` (success/fail), `summary`, `artifacts`, `notes_for_next_agent` |
| `PlanOutput` | `commit_message` (do plano) |
| `BuildOutput` | `changed_files`, `commit_message` |
| `ScoutOutput` | `findings[{file, note}]` |
| `ReviewOutput` | `approved` e os achados por requisito |
| `DocumentOutput`, `ChangesOutput`, `VerifyOutput` | Saídas do documenter, da captura de diff e da qualidade |

Campos que faltam recebem um valor padrão. Assim, um agente que informa pouco degrada (resumo vazio, sem artefatos) em vez de falhar no parse. O `notes_for_next_agent` e o envelope anterior (`previous`) são o **handoff** entre fases.

### Gates

Um gate verifica as **afirmações** do envelope, nunca palpites. Cada checagem fica registrada com a evidência, como "exists, 2.1KB" ou "exit 0", então um gate verde diz **o que** verificou.

| Gate | Confere |
|---|---|
| `artifacts_exist` | Todo artefato declarado existe |
| `files_non_empty` | Os artefatos declarados não estão vazios |
| `json_parses` | Todo artefato `.json` declarado é JSON válido |
| `diff_matches_claims` | Todo arquivo declarado em `changed_files` existe no disco |
| `verdict_consistent` | O veredito do reviewer bate com os achados dele (ver [ADWs](adws.md#build_review)) |
| `testsPass(argv)` | Um comando, passado como lista de argumentos (nunca string de shell), termina com código 0 |

As violações voltam **para a mesma sessão do agente** como correção. Quantas correções uma fase aceita é o `retries` dela: o padrão é 0, e algumas fases do `build`, `build_review`, `build_test`, `document` e `simple_sdlc` usam 1. A qualidade do plano em si não é conferida por gate: isso é trabalho do reviewer.

### Permissões de escrita

O `tools:` de um papel é uma lista de capacidades, não um sandbox: com `bash`, o agente roda qualquer coisa. Por isso a permissão é **verificada depois, contra o próprio repositório** (`permissions.ts`):

1. **Antes** de o agente rodar, `snapshot()` registra o conjunto de mudanças do git.
2. **Depois**, `enforce()` compara. Um arquivo que estava sujo e voltou a ficar limpo também conta como modificação, porque foi revertido (um `git checkout`).
3. **Cada caminho mudado** passa por `permitted`, nesta ordem:
   - `.factory/` é sempre gravável, para um papel nunca se trancar fora do próprio espaço de rascunho;
   - o que está em `writes` do papel é liberado, **mesmo se for protegido**;
   - `protected_files` bloqueia o resto. O padrão inclui `demo/software-factory-acp/`, `.factory/*.yaml`, `.env` e `.env.*`;
   - `writes: null` libera tudo; `writes: []` ou nenhuma correspondência deixa o papel **só leitura**.
4. **Numa violação**, os caminhos violados são **desfeitos**, e a fase falha com `permission_breach`:
   - arquivo novo não rastreado é apagado;
   - arquivo rastreado que mudou volta com `git checkout`;
   - o que já estava sujo antes do agente não é tocado.

Uma violação **não é um gate**: não adianta pedir de novo, porque a escrita já aconteceu.

## Blocos determinísticos

| Bloco | Arquivo | O que faz |
|---|---|---|
| **Testes e qualidade** | `quality.ts` | `runTests` e `runQuality` (test, lint, typecheck, build, coletando todas as falhas). Os comandos vêm do `quality:` do roster, como listas de argumentos. Se não houver, vêm dos scripts do `package.json` da pasta, com o gerenciador de pacotes detectado pelo lockfile e `lint:ci` preferido a `lint`. Um bloco sem comando é **pulado e diz isso**, em vez de passar em silêncio. A saída de um comando que falha volta no envelope, limitada a 4.000 caracteres, e o log completo vai para `.factory/sessions/<run>/quality/` |
| **Captura de mudanças** | `changes.ts` | Resolve a base, grava `context_handoff/changes.diff` e conta arquivos e linhas. Um diff vazio interrompe o ADW, porque não há nada a documentar |
| **Commit** | `runner.ts`, `git.ts` | `run.commit(mensagem)` commita **só os caminhos que as fases tocaram**, fora `.factory/`. É mais seguro que o `git add -A` do projeto original numa pasta de usuário. "Nothing to commit" é erro. A mensagem é o `commit_message` que o próprio agente escreveu, ou `sssf(<run>): <resumo>` |

## Cancelar

`session/cancel` aborta o run (`AbortController`) e cancela todos os membros. A fase em andamento falha com `outcome: cancelled`, o run termina `cancelled` e o prompt responde `stopReason: "cancelled"`. Se o processo do factory fechar no meio de um run, `shutdown()` marca o run como falho ("factory process closed") e solta o lock.

## Sessões do factory em disco

Cada sessão ACP do factory guarda seu registro (ADW e roster escolhidos) e seus eventos em `.factory/acp-sessions/<id>/`, na pasta de lançamento do factory. O `session/load` repete esses eventos e fecha como "interrompido" um card de fase que um run morto deixou aberto, a menos que aquele run ainda esteja vivo noutro processo.

## Testes

Quase todo módulo tem o seu `*.test.ts` em `demo/software-factory-acp/`:

- `runner.test.ts`, `agents.test.ts`;
- `gates.test.ts`, `permissions.test.ts`, `quality.test.ts`;
- `changes.test.ts`, `git.test.ts`, `workspace-lock.test.ts`;
- `json-extract.test.ts`, `tracer.test.ts`, `progress.test.ts`;
- `adw-catalog.test.ts`, `config.test.ts`, `prompts.test.ts`, `data-types.test.ts`.

Os ADWs são testados em `adws/adws.test.ts`, com um run falso que simula vários cenários: tudo verde, testes sempre vermelhos, review que rejeita, rejeita e depois aprova. Os testes conferem três coisas:

- o caminho "tudo verde" é exatamente o conjunto das fases certas do catálogo;
- cada cenário roda uma subsequência ordenada das fases planejadas, e juntos eles alcançam todas;
- as regras dos laços. Por exemplo: três suítes vermelhas rodam `fix_3` mas nunca um quarto teste, e um `fix` mantém o pedido original.
