# Plano de adoção nos 4 projetos

O plano segue a ordem do [mapa de adoção](../00-visao-geral/mapa-de-adocao.md): **um projeto piloto primeiro**, em ondas que respeitam as dependências entre os plays. Os outros três projetos entram depois, reaproveitando o que o piloto produziu.

As durações são **sugestões para um time pequeno**, a ajustar depois da primeira onda. O que decide a passagem de uma onda para a outra são os **critérios de saída**, e não a data.

## Como escolher o piloto

| Critério | Por quê |
|---|---|
| Tem mudanças frequentes, de preferência toda semana | Sem fluxo de trabalho, não há o que medir |
| Tem uma suíte de testes razoável, ou um time disposto a criar uma | O loop de verificação e as evals dependem dela |
| Não é o projeto mais crítico em dados pessoais ou receita | Os erros do começo custam menos |
| Tem um tech lead e um product owner que querem participar | O processo muda o trabalho dos dois |

## Antes de começar: a linha de base

**Meça o processo atual por 4 a 6 semanas antes da onda 1.** Sem isso, não há como dizer depois se algo melhorou. O histórico do git e dos PRs já dá a maior parte das medidas, sem esforço extra:

| Medida | Como, no processo atual |
|---|---|
| Tempo da ideia à entrega | Da criação da issue ao deploy em produção |
| Tempo até a primeira revisão e tempo de revisão por PR | Os metadados dos PRs |
| Ciclos de retrabalho por PR | Os commits depois da primeira revisão |
| Taxa de sucesso do CI na primeira execução | As execuções do Actions |
| DORA: frequência de deploy, tempo de entrega das mudanças, taxa de falha das mudanças, tempo de recuperação | Os deployments do GitHub e o registro de incidentes |

## As ondas

```mermaid
gantt
  title Adoção no piloto e expansão (sugestão, em semanas)
  dateFormat  YYYY-MM-DD
  axisFormat  sem %W
  section Piloto
  Onda 0 · Preparação            :o0, 2027-01-04, 1w
  Onda 1 · Base                  :o1, after o0, 2w
  Onda 2 · Conhecimento e controle :o2, after o1, 3w
  Onda 3 · Escala                :o3, after o2, 3w
  Onda 4 · Entrega               :o4, after o3, 4w
  Onda 5 · Loop fechado          :o5, after o4, 2w
  section Expansão
  Projeto 2                      :p2, after o5, 2w
  Projeto 3                      :p3, after p2, 2w
  Projeto 4                      :p4, after p3, 2w
```

As datas do gráfico são só ilustrativas.

### Onda 0 · Preparação (cerca de 1 semana)

| Entrega | Responsável |
|---|---|
| Plano Claude Team ou Enterprise com os usuários do piloto, inclusive o product owner e quem vai propor ideias | Owner da organização Claude |
| Uma chave do Claude Console num workspace de CI, com limite de gasto | Platform engineer |
| O GitHub App `sdlc-bot`, com as permissões dos estágios 2, 4 e 6 | Platform engineer |
| Os repositórios `portal-specs` e `claude-plugins` criados, com CODEOWNERS | Platform engineer |
| A linha de base medida | Tech lead |

**Critério de saída:**
- todos do piloto conseguem abrir o Claude Code no repositório;
- o `sdlc-bot` consegue abrir um PR de teste no `-specs`.

### Onda 1 · Base (cerca de 2 semanas)

| Entrega | Página |
|---|---|
| `CLAUDE.md` no `-web` e no `-cms`, gerado com `/init` e cortado | [O CLAUDE.md](../03-build/claude-md.md) |
| Plan mode como padrão (`permissions.defaultMode: "plan"`) e o hábito de comitar o `plan.md` | [Plan mode](../03-build/plan-mode-e-auto-mode.md) |
| `npm run verify` nos dois repositórios, e a seção "Verificando o seu trabalho" | [Loop de verificação](../04-test/loop-de-verificacao.md) |

**Critério de saída:**
- 80% das mudanças do piloto começam com um `plan.md`;
- o `npm run verify` roda verde em todas as máquinas;
- o indicador do `CLAUDE.md` (erros repetidos) está sendo acompanhado.

### Onda 2 · Conhecimento e controle (cerca de 3 semanas)

| Entrega | Página |
|---|---|
| O marketplace `claude-plugins` com os três plugins e as quatro skills de política, cada uma aprovada pelo seu dono | [Skills e hooks de build](../03-build/skills-e-hooks-de-build.md) |
| Os hooks de build (caminhos protegidos, formatação e lint, política da API) e o check `api-policy` obrigatório | idem |
| A captura da intenção no `-specs`, com a skill `intent-template` no claude.ai e o `intent-check` | [Capturar a intenção](../01-plan/capturar-intent.md) |

**Critério de saída:**
- as skills são acionadas nos testes de acionamento;
- pelo menos 5 intents foram escritos por quem teve a ideia, sem ajuda de engenharia;
- os achados de revisão que citam as políticas começaram a ser contados.

### Onda 3 · Escala (cerca de 3 semanas)

| Entrega | Página |
|---|---|
| O workflow `spec-on-intent-merge` e os specs com pontos de atenção resolvidos pelos donos | [Requisitos e design](../02-design/requisitos-e-design.md) |
| As worktrees com porta e banco próprios, e os subagentes `verifier`, `researcher` e `simplifier` | [Sessões paralelas e subagentes](../03-build/sessoes-paralelas-e-subagentes.md) |
| As primeiras 20 evals por repositório, o `agent-evals.yml` e as evals dos consumidores no `claude-plugins` | [Evals contínuas no CI](../04-test/evals-continuas-no-ci.md) |

**Critério de saída:**
- a suíte de evals roda toda noite e passa;
- uma mudança de skill já foi barrada ou aprovada pelas evals;
- o tempo do intent ao spec caiu em relação à linha de base.

### Onda 4 · Entrega (cerca de 4 semanas)

| Entrega | Página |
|---|---|
| O Code Review gerenciado com o `REVIEW.md`, a passada de conformidade, o `@claude` e o ruleset com aprovação de pessoa | [Revisão de PR](../05-deploy/revisao-de-pr.md) |
| As managed settings no console, primeiro só com `permissions` e `env`, depois com o sandbox, os plugins, o MCP e os hooks | [Managed settings](../05-deploy/managed-settings.md) |
| Os servidores MCP de deploy, o `deploy.yml` com staging automático e produção com aprovação, o portão de release e a triagem de falhas no CI | [Hooks como portões](../05-deploy/hooks-como-portoes.md) e [CI/CD e deploy](../05-deploy/ci-cd-e-deploy.md) |
| O primeiro ensaio de rollback em staging | [CI/CD e deploy](../05-deploy/ci-cd-e-deploy.md) |

**Critério de saída:**
- um release de produção foi feito pelo pipeline, com a aprovação conferida pelo hook;
- um release de produção **sem** aprovação foi testado em staging, simulando produção, e foi negado;
- o rollback ensaiado voltou a versão anterior;
- os dois pontos de atenção das managed settings no CI (o sandbox e o `--plugin-dir`) estão resolvidos.

### Onda 5 · Loop fechado (cerca de 2 semanas)

| Entrega | Página |
|---|---|
| O `bands.yaml` da taxa de 5xx do `cms`, o detector com os testes, o `maintain-loop.yml` e o token só de rollback | [Fechando o loop](../06-maintain/fechando-o-loop.md) |
| A rotina de triagem com o dono do serviço | idem |

**Critério de saída:**
- um incidente simulado em staging, como remover um cache, foi detectado, gerou o rollback e o `intent.md`, e virou uma eval.

### Onda 6 · Expansão (cerca de 2 semanas por projeto)

Para cada um dos outros três projetos:

- [ ] Criar o `<produto>-specs`, a partir do `-specs` do piloto usado como modelo.
- [ ] Instalar os plugins da organização nos repositórios `-web` e `-cms` (`.claude/settings.json`).
- [ ] Escrever o `CLAUDE.md` de cada repositório. Os comandos e a arquitetura mudam, e as políticas já vêm das skills.
- [ ] Criar o `npm run verify` e as primeiras 20 evals.
- [ ] Copiar os workflows (`plan-link`, `conformidade`, `api-policy`, `agent-evals`, `deploy`, `maintain-loop`), ajustando os nomes.
- [ ] Ligar o Code Review e o ruleset.
- [ ] Subir os servidores MCP de deploy do projeto, ou estender os existentes com os serviços novos.
- [ ] Escrever o `bands.yaml` com os target groups do projeto.
- [ ] Acrescentar o projeto à matriz das evals dos consumidores, no `claude-plugins`.
- [ ] Medir a linha de base do projeto antes de começar.

## Riscos do plano

| Risco | Como reduzir |
|---|---|
| **A revisão vira o gargalo** com o paralelismo | Acrescente sessões só enquanto o tempo de revisão não piora. É o indicador das sessões paralelas |
| **Custo de modelos acima do esperado** (Code Review, evals, CI) | Limites de gasto no Claude Console e no console de administração do Claude, e o acompanhamento semanal no painel do Code Review e no uso da chave de CI |
| **Resistência das pessoas** | Comece pelo que tira trabalho repetitivo, como a revisão e a triagem. Mostre os números da linha de base contra os números do piloto |
| **Uma política errada numa skill afeta os 4 projetos** | As evals dos consumidores no `claude-plugins` e o dono da política como revisor obrigatório |
| **Dependência de recursos em beta** (Claude Design, Claude Tag) | Nenhum deles está no caminho crítico do plano |
