# Software Factory

O **Software Factory** é um agente ACP (`demo/software-factory-acp`, porta 3009) que executa **ADWs**: workflows fixos que planejam, constroem, testam, revisam, documentam e fazem commit numa pasta. Cada fase é feita por um **agente** (um papel do roster, rodando num agente ACP) ou por **código** (testes, git). Tudo fica registrado num trace que a tela Software Factory desenha como um waterfall.

É um porte para TypeScript e ACP do [`disler/super-simple-software-factory`](https://github.com/disler/super-simple-software-factory) (branch `example`). Os 12 ADWs, os prompts e o formato do trace são fiéis ao original. Mudam três coisas:
- os agentes são os agentes ACP do demo, em vez do harness `pi`;
- o trace vai para o Postgres do backend, em vez de SQLite;
- o commit leva só os arquivos que as fases tocaram, em vez de `git add -A`.

```mermaid
flowchart TB
  chat["Chat / Kanban worker"] -- "session/prompt '/plan_build_test …'" --> fa["FactoryAgent (index.ts)"]
  fa --> cfg["Roster (configs/*.yaml)<br/>quem faz cada papel"]
  fa --> run["Run (runner.ts)<br/>run.phase, run.commit"]
  run --> adw["ADW (adws/*.ts)<br/>sequência de fases"]
  adw -- "fase agent: ph.call" --> agentcall["agents.ts<br/>prompts → envio → envelope → gates → permissões"]
  agentcall --> pool["MemberPool → AcpMember por papel"]
  pool -- "ACP efêmero" --> hubs["Hubs dos agentes<br/>(3003, 3005, 3006, 3007)"]
  adw -- "fase code" --> det["quality.ts · changes.ts · git.ts"]
  run --> tracer["tracer.ts"] -- "POST /api/factory/ingest" --> api["Backend"]
  api --> ui["Tela Software Factory<br/>runs · waterfall · detalhe"]
  fa -- "updates ACP (plano, cards, linha final)" --> chat
```

## Páginas

| Página | Conteúdo |
|---|---|
| [ADWs](adws.md) | O que é um ADW e o que é SDLC, os tipos de fase, os 12 ADWs, as fases opcionais e diagramas de `plan_build_test`, `build_review`, `document` e `simple_sdlc` |
| [O motor](motor.md) | Do prompt ao run, o lock da pasta, o `MemberPool`, o primitivo `run.phase` e seu ciclo de vida, uma chamada de agente passo a passo, envelopes, gates, permissões de escrita, testes, captura do diff, commit e cancelamento |
| [Rosters e prompts](rosters-e-prompts.md) | O formato do roster, os rosters prontos, a validação antes do run e os prompts de cada papel, com seus marcadores e artefatos |
| [Trace e telas](trace-e-telas.md) | O tracer e o backend, o que o chat recebe durante um run, a grade de runs, a página do run, o waterfall e o detalhe da fase |

## Arquivos principais

| Arquivo | Papel |
|---|---|
| `index.ts` | O agente ACP: sessões, opções `adw` e `config`, comandos `/`, o prompt que vira run, cancelar, retomar |
| `adw-catalog.ts` | Os 12 ADWs, suas fases planejadas e `remainingPlanned`. Seguro para o navegador |
| `adws/*.ts` | Um arquivo por ADW, mais `helpers.ts` (request, commit, registro de qualidade, diff) |
| `runner.ts` | `Run`, `run.phase`, `run.commit` e o fim do run |
| `agents.ts` | `executeAgentCall`, o caminho de uma fase de agente |
| `data-types.ts` | Os envelopes (zod) e os parâmetros de fase |
| `gates.ts`, `permissions.ts` | As verificações das afirmações e a verificação de escrita |
| `quality.ts`, `changes.ts`, `git.ts` | Testes e qualidade, captura do diff, git |
| `config.ts`, `configs/`, `prompts.ts`, `prompts/` | O roster e os prompts |
| `member-pool.ts`, `member-events.ts` | Os membros por papel e os eventos das ferramentas deles |
| `workspace-lock.ts` | Um run por pasta |
| `tracer.ts`, `observability.ts`, `progress.ts` | O trace, a observability e as mensagens para o chat |
| `demo/components/software-factory-view.tsx`, `factory-*.tsx`, `demo/lib/factory-*.ts` | A tela |

Os registros de construção estão em `docs/plans/software-factory-report.md` (o porte) e `docs/plans/factory-status-fidelity.md` (o status confiável das fases).
