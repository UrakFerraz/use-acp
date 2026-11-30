# Hooks como portões de aprovação

## O que muda

Um hook roda **antes** de o Claude agir, e pode **permitir, perguntar ou bloquear**:
- **perguntar** pausa a sessão para a pessoa que a conduz confirmar;
- **quando quem aprova é outra pessoa,** como o release manager, o hook procura a aprovação registrada dela e bloqueia até ela existir.

O playbook põe este play no Deploy porque o portão de release é o caso mais claro. Mas os hooks valem onde quer que o Claude aja. Nos estágios anteriores já apareceram dois casos:
- no Build, os [caminhos protegidos](../03-build/skills-e-hooks-de-build.md);
- no Test, a [trava dos testes](../04-test/loop-de-verificacao.md).

## Pré-requisitos e o que montar

- **Pré-requisitos:** nenhum.
- **O que montar:** a lista escrita das aprovações que o processo de mudança exige.

## Passo a passo

1. **A liderança de engenharia, com quem cuida de mudanças e de conformidade, lista os portões humanos que precisam continuar existindo.**
2. **O platform engineer escreve cada portão como hook:** um script que roda antes de o Claude agir e devolve `allow`, `ask` ou `deny`.
3. **Escolha onde cada hook fica:**
   - os do time vão no `.claude/settings.json` ou no plugin `portal-stack`;
   - os inegociáveis vão nas **managed settings** ([página seguinte](managed-settings.md)), onde o engenheiro não consegue desligá-los.
4. **Um bloqueio se explica.** O motivo e o caminho para conseguir a aprovação aparecem na resposta ao Claude.

### Os portões deste processo

| Portão | Quem aprova | Como o hook decide |
|---|---|---|
| **Release em dev** | Ninguém | `allow` |
| **Release em staging** | O merge aprovado em `main`, ou o próprio engenheiro | `allow` no pipeline de `main`; `ask` numa sessão local |
| **Release em produção** | O **release manager**, no GitHub Environment `production` | `allow` só se a execução do workflow tiver a aprovação registrada para aquele commit; senão `deny`, com o link |
| **Migration do Strapi** (`database/migrations/**`) | O tech lead | `ask` numa sessão local; `deny` numa execução sem pessoa |
| **Teste travado durante uma correção** | — | `deny` ([estágio 4](../04-test/loop-de-verificacao.md)) |

## O exemplo: o portão de release

O deploy entra por **servidores MCP**, um por ambiente: `deploy-dev`, `deploy-staging` e `deploy-prod`. Cada um tem a ferramenta `release`. O desenho dos servidores está em [CI/CD e deploy](ci-cd-e-deploy.md).

No playbook, a aprovação de produção é um ticket num sistema de mudanças. Aqui ela é a **aprovação do GitHub Environment `production`**: o job de release de produção só começa quando um release manager aprova no GitHub, e essa aprovação fica registrada na execução do workflow. O hook confere esse registro.

### O registro: no `hooks.json` do plugin `portal-stack`

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "^mcp__deploy-.*__release$",
        "hooks": [
          {
            "type": "command",
            "command": "node \"${CLAUDE_PLUGIN_ROOT}\"/hooks/release-gate.mjs",
            "timeout": 30,
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

- **O `matcher` é uma expressão regular** e pega o `release` de qualquer servidor `deploy-*`.
- **Com `onFailure: "block"`,** um hook que não consegue rodar, estoura o tempo ou devolve uma saída inválida **bloqueia** o release, em vez de deixar passar. Segundo a documentação, o campo exige o Claude Code v2.1.295 ou mais novo.

### O script: `hooks/release-gate.mjs`

```js
// Portão de release: dev livre, staging pelo pipeline de main, produção só com a
// aprovação do release manager registrada no GitHub Environment "production".
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8"));
const tool = input.tool_name;
const { version, approval_run_id: runId } = input.tool_input ?? {};

function decide(decision, reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision,
      permissionDecisionReason: reason,
    },
  }));
  process.exit(0);
}

const fromMainPipeline =
  process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_REF === "refs/heads/main";

if (/^mcp__deploy-dev__release$/.test(tool)) decide("allow", "dev: release livre");

if (/^mcp__deploy-staging__release$/.test(tool)) {
  if (fromMainPipeline) decide("allow", "staging: release do pipeline de main (o merge aprovado é a aprovação)");
  decide("ask", "Release em staging fora do pipeline. Aprove só se você é dono desta release.");
}

if (/^mcp__deploy-prod__release$/.test(tool)) {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if (!/^[0-9a-f]{7,40}$/.test(version ?? "") || !/^[0-9]+$/.test(String(runId ?? ""))) {
    decide("deny", "Produção exige version (SHA do commit) e approval_run_id (a execução do workflow aprovada).");
  }
  if (!repo || !token) decide("deny", "Release de produção só roda no workflow de release, com GH_TOKEN.");

  const api = (path) =>
    fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
    }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`GitHub API ${r.status}`))));

  try {
    const [run, approvals] = await Promise.all([api(""), api("/approvals")]);
    const approved = approvals.find(
      (a) => a.state === "approved" && a.environments.some((e) => e.name === "production"),
    );
    if (!run.head_sha.startsWith(version)) {
      decide("deny", `A execução ${runId} é do commit ${run.head_sha.slice(0, 12)}, não de ${version}.`);
    }
    if (!approved) {
      decide("deny", `Sem aprovação no Environment production. Peça ao release manager: ${run.html_url}`);
    }
    decide("allow", `Produção aprovada por ${approved.user.login} na execução ${runId}.`);
  } catch (err) {
    decide("deny", `Não consegui conferir a aprovação (${err.message}). Release bloqueado.`);
  }
}

decide("deny", `Ferramenta de release desconhecida: ${tool}. Acrescente-a ao release-gate.mjs primeiro.`);
```

A saída usa o formato do `PreToolUse`:
- `permissionDecision` vale `allow`, `ask` ou `deny`;
- o `permissionDecisionReason` de um `deny` vai para o Claude, que consegue repassar o caminho da aprovação;
- o de um `ask` aparece para a pessoa.

**Sem pessoa, o `ask` vira recusa.** Numa execução sem pessoa (`claude -p` em `dontAsk`), ninguém responde um `ask`, e a chamada é recusada. Por isso o staging libera o release do pipeline de `main`: ali, o merge aprovado já é a aprovação.

### O que acontece em produção

```mermaid
sequenceDiagram
  autonumber
  participant GH as GitHub Actions
  participant RM as Release manager
  participant C as Claude (claude -p)
  participant H as release-gate.mjs
  participant M as deploy-prod (MCP)

  GH->>RM: job "produção" espera o Environment production
  RM->>GH: aprova (fica registrado na execução)
  GH->>C: inicia o job com DEPLOY_PROD_TOKEN e GH_TOKEN
  C->>H: release(service, version, approval_run_id)
  H->>GH: GET /actions/runs/{id} e /approvals
  GH-->>H: head_sha e aprovação de production
  H-->>C: allow ("aprovada por …")
  C->>M: release(service, version, approval_run_id)
  M->>GH: confere a aprovação de novo
  M-->>C: id do release
```

**Três camadas, e não só o hook:**
1. **O token de produção é um secret do Environment `production`.** O GitHub só o entrega ao job **depois** da aprovação. Nenhuma máquina de engenheiro tem esse token.
2. **O hook** confere a aprovação e o commit antes da chamada.
3. **O servidor `deploy-prod`** confere de novo, do lado dele. Os ambientes são diferenciados pelo **nome** do servidor, que é só um rótulo: um servidor chamado `deploy-dev` poderia apontar para produção. Por isso o servidor de produção não confia no hook.

## Governança

| Pergunta | Resposta |
|---|---|
| **Um engenheiro pode desligar o portão?** | O hook de um plugin ou do `.claude/settings.json` pode ser desligado, por exemplo com `disableAllHooks` nas configurações locais. Um hook nas managed settings, ou num plugin forçado pelas managed settings, não. As duas outras camadas (o secret do Environment e a conferência no servidor) não dependem do hook |
| **O que fica registrado?** | A aprovação, no GitHub: quem, quando e para qual execução. Com a exportação de OpenTelemetry ligada, o Claude Code também registra cada decisão de permissão com horário, o veredito e se foi um hook que decidiu |
| **O que conta como aprovação?** | O portão define. Aqui: a aprovação de um release manager no Environment `production`, para aquele commit |

## Limites conhecidos do portão

- **Variáveis de ambiente.** Definir `GITHUB_ACTIONS` e `GITHUB_REF` à mão numa sessão local só pula a pergunta que o próprio engenheiro responderia. O release de staging ainda precisa do token de staging.
- **O ambiente da sessão.** O script roda com o ambiente da sessão. Quem muda esse ambiente muda a resposta, e é por isso que o servidor confere de novo.
- **Falhas fecham.** Sem rede para a API do GitHub, ou com o script quebrado, o release é **bloqueado** (`onFailure: "block"` e o `catch`).

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | O tempo de espera em cada portão de aprovação | A exportação de OpenTelemetry (`CLAUDE_CODE_ENABLE_TELEMETRY` e `OTEL_LOGS_EXPORTER`) registra cada decisão de permissão. O GitHub registra a espera de cada Environment |
| **Tardio** | As violações de portão que chegaram à produção antes e depois dos hooks | O registro de incidentes |

## Armadilhas

- **Um portão que só existe no hook.** Hooks podem ser desligados ou falhar. O token certo, no lugar certo, é o que fecha a porta.
- **Um `ask` em execução sem pessoa.** Ele vira recusa, e o pipeline para sem motivo claro. Use `allow` com uma condição verificável, ou `deny` com o caminho da aprovação.
- **Um bloqueio que não diz o que fazer.** O Claude tenta de novo do mesmo jeito. A mensagem precisa dizer como conseguir a aprovação.
- **Pôr o portão de aprovação no build.** Uma pergunta a cada edição põe uma pessoa no caminho de toda sessão paralela. Portões de aprovação ficam no Deploy, ou em caminhos raros como as migrations.
