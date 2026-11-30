# Visão geral: o que muda e por quê

## O código deixou de ser o gargalo

A IA já escreve código muito mais rápido do que há um ano. O processo em volta, porém, continua o mesmo: portões de aprovação, revisões, passagens de bastão e políticas. Esse peso foi desenhado para uma época em que escrever código era a etapa mais lenta.

O playbook aponta três consequências:

1. **O gargalo muda de lugar.** Ele sai da construção e vai para as etapas em velocidade humana em volta dela: planejar, revisar, testar e implantar.
2. **A revisão humana linha por linha não acompanha.** Quando os agentes escrevem a maior parte do diff, revisar cada linha deixa de ser possível.
3. **A governança fica mais cara.** As exceções esperam por comitês semanais ou mensais.

A revisão de segurança é o exemplo do playbook: um time dimensionado para o ritmo humano ou forma uma fila, ou deixa passar código mal revisado. Uma empresa com obrigações legais, como a LGPD, não pode aceitar nenhuma das duas coisas. Então as checagens de segurança e de política precisam andar no ritmo dos agentes.

## O que é um AI-native SDLC

É um **ciclo**, e não uma linha reta. A IA participa de cada etapa, e a passagem de uma etapa para a outra é automática. Outros nomes para a mesma ideia: *agentic SDLC*, *AI SDLC*, *agentic software development*.

| Estágio | Tradicional | AI-native |
|---|---|---|
| **Plan** | Requisitos em comitês e oficinas | O Claude reúne as fontes num `intent.md` |
| **Design** | Analistas escrevem a especificação e os designers a interpretam | Uma sessão de trabalho com um agente, limitada pelas skills da organização, versionadas no git |
| **Build** | Código, testes e documentação escritos à mão | Código e testes gerados, com o conhecimento do time em `CLAUDE.md` e skills versionados |
| **Test** | QA como portão entre os estágios | Evals contínuas durante toda a implementação |
| **Deploy** | Pessoas revisam cada linha, e a governança é aplicada sem consistência | Revisão em camadas por agentes, com pessoas no código regulado ou crítico, e hooks como portões de aprovação |
| **Maintain** | Pessoas vigiam a produção | Agentes vigiam o que está no ar, e uma control band rompida vira um novo `intent.md` |

**O princípio que não muda:** as pessoas continuam responsáveis por toda decisão que exige julgamento. A atenção delas sai de produzir e vai para **revisar artefatos**.

## A cadeia de artefatos

Cada estágio termina **comitando um artefato no git**, e o estágio seguinte lê esse artefato:
- **nos estágios iniciais,** os artefatos são markdown: `intent.md`, `spec.md` e `plan.md`;
- **a partir do Build,** são o código, os testes, o PR com os achados da revisão e o registro do incidente.

A sequência de commits é a **trilha de auditoria**: quem pediu o quê, o que o agente produziu e quem aprovou.

```mermaid
flowchart LR
  idea["Ideia, ticket<br/>ou alerta"] --> intent["intent.md<br/>(Plan)"]
  intent -- "aceito pelo<br/>product owner" --> spec["spec.md<br/>(Design)"]
  spec -- "aprovado" --> plan["plan.md<br/>(Build · plan mode)"]
  plan -- "aceito pelo<br/>engenheiro" --> code["Código + testes<br/>(Build · Test)"]
  code --> pr["PR com revisão<br/>(Deploy)"]
  pr -- "merge + aprovação<br/>de release" --> prod["Produção"]
  prod -- "métrica sai da<br/>control band" --> intent
```

Os gatilhos entre os estágios são eventos do git:

| Evento | Dispara |
|---|---|
| Um `intent.md` aceito (merge no repositório `-specs`) | A rodada de requisitos e design |
| Um `spec.md` aprovado | O plan mode |
| Um PR com merge | O pipeline de deploy |
| Uma control band rompida em produção | Um novo `intent.md` |

O playbook recomenda **começar com pessoas disparando cada passo à mão**. Depois, aos poucos, cada artefato aceito passa a disparar o portão seguinte sozinho.

## Os plays

O núcleo do playbook são os **plays**, agrupados nos seis estágios:

| Estágio | Plays |
|---|---|
| Plan | Capturar a intenção como `intent.md` |
| Design | Requisitos e design |
| Build | Plan mode como ponto de partida (e auto mode); o `CLAUDE.md`; skills como conhecimento institucional (e hooks de build); sessões paralelas e subagentes |
| Test | Dar ao Claude um loop de verificação; evals contínuas no CI |
| Deploy | IA no loop de revisão de PR; hooks como portões de aprovação; integração com CI/CD e deploy |
| Maintain | Fechando o loop com métricas |

**Os plays são modulares.** Cada um diz de quais outros depende, e eles podem ser adotados em qualquer ordem que respeite essas dependências. A ordem sugerida para os 4 projetos está no [mapa de adoção](mapa-de-adocao.md).

## Páginas deste tópico

| Página | Conteúdo |
|---|---|
| [Stack de referência](stack-de-referencia.md) | Como os projetos estão montados (GitHub, Actions, ECS Fargate, RDS, S3) e onde cada peça do AI-native SDLC entra |
| [Mapa de adoção](mapa-de-adocao.md) | As dependências entre os 12 plays e a ordem sugerida |
