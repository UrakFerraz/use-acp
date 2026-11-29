# Rosters e prompts

## O roster (config)

O **roster** diz quem faz cada papel: em qual agente ACP, com qual modelo e esforço, com que prompts e o que pode escrever. É um YAML no formato do projeto de origem (`sssf.config.yaml`), lido e validado por `demo/software-factory-acp/config.ts`.

```yaml
defaults:
  coding_agent: claude         # o agente ACP padrão: claude, codex, opencode ou agy
  thinking: medium             # off | minimal | low | medium | high | xhigh | max
  tools: [read, bash, edit, write, grep, find, ls]
  protected_files: [demo/software-factory-acp/, .factory/*.yaml, .env, .env.*]
  data_dir: .factory           # onde ficam as sessões, os handoffs e os logs

observability:
  api: http://127.0.0.1:3010/api/factory/ingest   # para onde o tracer manda o trace

quality:                       # opcional: os comandos, como listas de argumentos
  test: [pnpm, test]

agents:
  - name: planner
    thinking: high
    color: "#d95926"           # a cor do papel no waterfall
    purpose: Turn a request into a plan…
    writes: [specs/]           # o único lugar do repo em que o planner pode escrever
  - name: builder              # sem writes: pode escrever em tudo, menos nos protegidos
  - name: reviewer
    writes: []                 # só leitura
```

| Campo do papel | Para quê |
|---|---|
| `coding_agent` | O id do agente ACP, cuja URL vem de `demo/lib/agents.ts` |
| `model`, `thinking` | Preferências, comparadas com o que o agente oferece. Um modelo que ele não oferece deixa o padrão do agente. O `thinking` vira esforço (`thinkingToEffort`): off → nenhum; minimal ou low → low; medium → medium; o resto → high |
| `prompt_engineering.{system,user}` | Os arquivos de prompt, relativos ao YAML. Sem eles, valem os embutidos em `prompts/<papel>/` |
| `writes` | Onde o papel pode escrever (ver [Permissões](motor.md#permissões-de-escrita)) |
| `tools`, `harness_engineering` | Lista de capacidades, como no projeto de origem. Não é um sandbox |
| `color`, `purpose` | A cor no waterfall e a descrição do papel |

### Os rosters prontos

| Id | Arquivo | Quem faz o quê |
|---|---|---|
| `claude` (**padrão**) | `configs/sssf.claude.config.yaml` | Todos os papéis no Claude Code. Funciona só com o hub 3003 rodando |
| `sssf` | `configs/sssf.config.yaml` | O roster do projeto de origem mapeado nos agentes ACP: planner no OpenCode, builder no Antigravity, reviewer e documenter no Codex |
| `frontier` | `configs/sssf.frontier.config.yaml` | Modelos de ponta com raciocínio alto: Claude (Opus) planeja e revisa, Codex constrói, explora e documenta |
| `workspace` | `<pasta>/.factory/sssf.config.yaml` | O roster próprio de um repositório, quando ele existe |

O roster é a opção de sessão **`config`**. Pode também ser trocado num único run com `--config <id>` ou `--config <caminho.yaml>`.

### Validação antes do run

`validateConfig` roda **antes de qualquer agente iniciar** e confere:
- que todo papel que o ADW precisa existe;
- que o `coding_agent` é conhecido;
- que os prompts existem.

Se algo falha, o chat recebe até três motivos e o run nem começa ("Config claude can't run Plan: …").

## Os prompts

Cada papel tem um `system.md` e um `user.md` em `demo/software-factory-acp/prompts/<papel>/`: planner, builder, scout, reviewer e documenter. São os textos do projeto de origem, com uma só adaptação: um parágrafo sobre subagentes, específico do harness original, virou neutro.

O `system.md` descreve o papel: propósito, instruções, o que entregar e o formato do envelope. O `user.md` é o molde da tarefa, com três marcadores (`prompts.ts`):

| Marcador | Vira |
|---|---|
| `{{prompt}}` | O pedido original. Uma fase de correção recebe o **mesmo** pedido, não um resumo |
| `{{previous_envelope}}` | O envelope da fase anterior em JSON, como o plano para o builder ou a falha dos testes para o fix, ou `(none)` |
| `{{context_handoff_dir}}` | A pasta de handoff do run, `.factory/sessions/<run>/context_handoff/…`, em que os agentes trocam artefatos como `plan.md` e `changes.diff` |

**O ACP não tem um campo separado para a mensagem de sistema.** Por isso, o `system.md` vai **uma vez só**, junto com o primeiro `user.md` da sessão daquele papel (`firstMessage`). Os turnos seguintes da mesma sessão, como correções de JSON, de gates e fases `fix`, mandam só o `user.md`: o agente já tem as instruções no contexto.

Os prompts compilados de cada fase são gravados no trace, e a tela de detalhe da fase os mostra em "compiled prompts".

### Artefatos que os prompts pedem

| Papel | Escreve |
|---|---|
| Planner | O plano em `<handoff>/plan.md` e uma cópia em `specs/<run>_<slug>.md`. Lista `specs/` antes, para nunca sobrescrever um spec que já existe |
| Builder | O código. Informa no envelope cada arquivo mudado e a mensagem de commit |
| Reviewer | Nada no repositório. O veredito e os achados por requisito vão no envelope |
| Documenter | O texto, a partir do diff inteiro: primeiro no handoff, depois uma cópia em `app_docs/`, sem sobrescrever uma que já exista |
| Scout | Nada. Os achados (arquivo e nota) vão no envelope |
