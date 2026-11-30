# Mapa de adoção

Os 12 plays são modulares. Cada um declara de quais outros depende, e a regra é simples: **um play pode começar quando os plays que apontam para ele já estão de pé.** Os plays sem nada apontando para eles podem começar primeiro.

## As dependências

```mermaid
flowchart TD
  subgraph l1["Sem pré-requisitos"]
    intent["Capturar intent<br/>(Plan)"]
    claudemd["CLAUDE.md<br/>(Build)"]
    skills["Skills<br/>(Build)"]
    loop["Loop de verificação<br/>(Test)"]
    hooks["Hooks como portões<br/>(Deploy)"]
    planmode["Plan mode<br/>(Build)"]
  end
  subagents["Sessões paralelas<br/>e subagentes (Build)"]
  evals["Evals contínuas<br/>no CI (Test)"]
  design["Requisitos e design<br/>(Design)"]
  review["IA na revisão<br/>de PR (Deploy)"]
  cicd["CI/CD e deploy<br/>(Deploy)"]
  closing["Fechando o loop<br/>(Maintain)"]

  claudemd --> subagents
  loop -. "ajuda" .-> subagents
  claudemd --> evals
  loop --> evals
  intent --> design
  skills --> design
  evals --> review
  subagents --> review
  skills -. "ajuda" .-> review
  claudemd --> review
  review --> cicd
  hooks --> cicd
  cicd --> closing
  intent --> closing
  review --> closing
  hooks --> closing
```

As setas cheias são pré-requisitos e as tracejadas são plays que ajudam, mas não são obrigatórios. O plan mode usa o `intent.md` e o `spec.md` se existirem, e o `CLAUDE.md` ajuda, mas ele pode começar sem os dois.

**Se não souber por onde começar, comece pelo `CLAUDE.md`.** É o conselho do playbook: basta um repositório, o Claude Code e um engenheiro que conheça bem o código.

## Ordem sugerida para os 4 projetos

O desenho é **um projeto piloto primeiro**. Os outros três entram depois, reaproveitando o que o piloto produziu: o plugin da organização, os modelos de arquivo e os workflows. O plano completo, com os prazos e os critérios de saída de cada onda, está no [plano de adoção](../07-implantacao/plano-de-adocao.md).

| Onda | Plays | Por que nesta ordem |
|---|---|---|
| **1 · Base** (no piloto) | `CLAUDE.md` nos repositórios `-web` e `-cms`; plan mode; loop de verificação (`npm run verify`) | Não dependem de nada e mudam o dia a dia na primeira semana |
| **2 · Conhecimento e controle** | Skills de política no plugin da organização; hooks de build; capturar intent no repositório `-specs` | As skills e o intent destravam o Design, e os hooks destravam o Deploy |
| **3 · Escala** | Requisitos e design; sessões paralelas e subagentes; evals contínuas no CI | Precisam do `CLAUDE.md`, do loop e das skills já estáveis |
| **4 · Entrega** | IA na revisão de PR; hooks como portões de aprovação; managed settings; CI/CD com servidores MCP de deploy | A revisão precisa das evals e dos subagentes, e o CI/CD precisa da revisão e dos portões |
| **5 · Loop fechado** | Fechando o loop com métricas do CloudWatch | Precisa do CI/CD com rollback ensaiado, do intent e dos portões |
| **6 · Expansão** | Os outros três projetos | Instalam o plugin, copiam os modelos e ajustam o `CLAUDE.md` e o `bands.yaml` de cada um |

## A regra para cada play

Cada play só conta como adotado quando:
- os arquivos dele estão comitados;
- **o indicador antecipado dele está sendo medido;**
- o time sabe quem aprova o quê.

Os indicadores de cada play estão na seção "Como medir" da página dele, e o painel consolidado fica em [papéis e métricas](../07-implantacao/papeis-e-metricas.md).
