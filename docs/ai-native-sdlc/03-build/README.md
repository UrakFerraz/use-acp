# Stage 3 · Build

No Build, o spec aprovado vira código. É o estágio com mais plays, porque é onde o agente passa mais tempo, e onde o conhecimento do time e os controles mais fazem diferença.

| Página | Play | O que entrega |
|---|---|---|
| [Plan mode e auto mode](plan-mode-e-auto-mode.md) | *Claude Code plan mode as the default starting point* e *Claude Code in auto mode* | O `plan.md` que cobre os dois repositórios, e quando deixar o Claude aplicar o plano sem pedir licença a cada edição |
| [A fonte da verdade](fonte-da-verdade.md) | *Legacy systems and the source of truth* (barra lateral) | Como o repositório `-specs`, o GitHub Issues e, se houver, o Jira ou o Figma convivem |
| [O CLAUDE.md](claude-md.md) | *The CLAUDE.md* | O `CLAUDE.md` do `portal-web` e do `portal-cms`, e as regras por caminho |
| [Skills e hooks de build](skills-e-hooks-de-build.md) | *Skills as institutional knowledge* e *Hooks as build-time guardrails* | O marketplace `claude-plugins` com os plugins da organização, as skills da stack e os hooks em Node |
| [Sessões paralelas e subagentes](sessoes-paralelas-e-subagentes.md) | *Parallel sessions and subagents* | Uma sessão por repositório e por tarefa, as worktrees sem conflito de porta e de banco, e os subagentes verifier, researcher e simplifier |

## O estágio num diagrama

```mermaid
flowchart TD
  spec["spec.md aceito<br/>(produto-specs)"] --> plan["Sessão em plan mode<br/>lê specs, cms e web"]
  plan --> pmd["plan.md aprovado<br/>e comitado em -specs"]
  pmd --> cms["Sessão no portal-cms<br/>(CMS primeiro)"]
  pmd --> web["Sessão no portal-web<br/>(depois, ou em paralelo contra o contrato)"]
  subgraph ctrl["O que vale em toda sessão"]
    md["CLAUDE.md do repositório"]
    sk["Skills dos plugins<br/>(políticas e stack)"]
    hk["Hooks de build<br/>(caminhos protegidos, formatação, política da API)"]
    ag["Subagentes<br/>(verifier, researcher, simplifier)"]
  end
  ctrl -.-> cms
  ctrl -.-> web
  cms --> prcms["PR no portal-cms<br/>[id] no título"]
  web --> prweb["PR no portal-web<br/>[id] no título"]
  prcms --> test["Test (estágio 4)<br/>e Deploy (estágio 5)"]
  prweb --> test
```
