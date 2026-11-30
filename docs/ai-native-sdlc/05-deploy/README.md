# Stage 5 · Deploy

No Deploy, o trabalho do agente encontra os portões que não podem sumir: a revisão, a aprovação de release e as regras da organização. A ordem do playbook é **pôr os portões de pé antes de a automação acelerar as coisas**.

| Página | Play | O que entrega |
|---|---|---|
| [Revisão de PR](revisao-de-pr.md) | *AI in the PR review loop* | O Code Review gerenciado com o `REVIEW.md`, a passada de conformidade contra o `plan.md` do `-specs`, o `@claude` para corrigir, o CODEOWNERS e as regras de branch |
| [Hooks como portões de aprovação](hooks-como-portoes.md) | *Hooks as approval gates* | Os portões humanos escritos como hooks `PreToolUse`, com o portão de release que confere a aprovação do GitHub Environment `production` |
| [Managed settings](managed-settings.md) | *Worked example: managed settings* | As configurações da organização pelo console do Claude: segredos fora do contexto, sandbox, plugins, MCP e hooks aprovados, telemetria e versão mínima |
| [CI/CD e deploy](ci-cd-e-deploy.md) | *CI/CD integration and deployment* | A triagem de falhas no CI, os servidores MCP de deploy no ECS, os níveis de autonomia por ambiente e o ensaio de rollback com as migrations do Strapi |

```mermaid
flowchart LR
  pr["PR do agente<br/>(-web ou -cms)"] --> rev["Code Review gerenciado<br/>+ conformidade com o plan.md"]
  rev --> owner{"Code owner<br/>(pessoa) aprova"}
  owner --> merge["Merge em main"]
  merge --> stg["Release em staging<br/>pelo agente, no pipeline"]
  stg --> health{"5xx acima de 1%?"}
  health -- "sim" --> rb["rollback"]
  health -- "não" --> appr{"Release manager aprova<br/>no Environment production"}
  appr --> prod["Release em produção<br/>(hook confere a aprovação)"]
```
