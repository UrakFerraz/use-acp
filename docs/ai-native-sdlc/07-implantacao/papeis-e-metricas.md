# Papéis e métricas

## Quem faz o quê

R = responsável por fazer; A = aprova; C = consultado; I = informado.

| Play | Product owner | Tech lead | Engenheiro | Platform engineer | Donos de política | Release manager |
|---|---|---|---|---|---|---|
| Capturar intent | **A** | I | I | C (montagem) | C | — |
| Requisitos e design | **A** | C (mudanças de risco) | I | C (workflow) | **R** (pontos de atenção) | — |
| Plan mode | I | **A** (risco alto) | **R/A** (rotina) | — | — | — |
| CLAUDE.md | — | **A** | **R** | C | — | — |
| Skills e hooks de build | — | C | C | **R** | **A** (cada um a sua) | — |
| Sessões paralelas e subagentes | — | C | **R** | C | — | — |
| Loop de verificação | — | **A** | **R** | C | — | — |
| Evals contínuas | — | C | C (escreve casos) | **R** | **A** (mudança de skill) | — |
| Revisão de PR | — | **R** (`REVIEW.md`, ajuste mensal) | **A** (code owner) | C | C | — |
| Hooks como portões | — | C | I | **R** | C | **A** (portão de produção) |
| Managed settings | — | C | I | **R** | **A** (segurança) | — |
| CI/CD e deploy | — | C | I | **R** | C | **A** (produção) |
| Fechando o loop | C (achados de produto) | C | C | **R** (detector) | — | I |

O **dono do serviço** é quem faz a triagem dos achados do loop: normalmente o tech lead do projeto, ou o plantão.

## O painel de métricas

Uma tabela, com os indicadores de cada play. Os antecipados mostram se o play está sendo usado. Os tardios mostram se o processo melhorou.

| Play | Antecipado | Tardio | Fonte |
|---|---|---|---|
| Capturar intent | Tempo da ideia ao intent com merge | Taxa de sobrevivência; rotatividade do intent depois do spec | git e PRs do `-specs` |
| Requisitos e design | Tempo do intent ao spec | Commits no spec depois do primeiro plano | git do `-specs` |
| Plan mode | Merges na primeira passada; tempo do plano ao merge | Ciclos de retrabalho; diff que ainda bate com o plano | PRs; check `conformidade` |
| CLAUDE.md | Erros repetidos (linhas novas em "O que o Claude costuma errar") | Tempo até o primeiro PR de uma pessoa nova | git; PRs |
| Skills | Tempo da aprovação da política ao merge da skill | Achados de revisão que citam a política | PRs do `claude-plugins`; comentários de revisão |
| Sessões paralelas | Sessões simultâneas por engenheiro, com a revisão estável | Mudanças com merge por engenheiro por semana, junto com o retrabalho | OpenTelemetry; PRs |
| Loop de verificação | CI verde na primeira execução nos PRs do agente | Tempo de revisão por PR; taxa de falha das mudanças | Actions; PRs; incidentes |
| Evals | Taxa de acerto ao longo do tempo; tempo do incidente à eval | Regressões pegas no CI × em produção | Actions; incidentes |
| Revisão de PR | Tempo até a primeira revisão; comentários resolvidos sem pessoa no branch | Defeitos pegos antes × depois do merge | PRs; painel do Code Review; incidentes |
| Hooks como portões | Tempo de espera em cada portão | Violações de portão em produção, antes × depois | OpenTelemetry; Environments; incidentes |
| CI/CD | Falhas triadas sem chamar uma pessoa | **DORA** | Actions; servidores de deploy; incidentes |
| Fechando o loop | Tempo da quebra da faixa ao intent na fila | Achados que viram correções; incidentes repetidos | Resumo do `maintain-loop`; PRs `incidente` |

### As métricas DORA nesta stack

| Métrica | Como calcular |
|---|---|
| **Frequência de deploy** | Releases de produção bem-sucedidas por semana, nos logs do servidor `deploy-prod` ou nos deployments do GitHub do Environment `production` |
| **Tempo de entrega das mudanças** | Do primeiro commit de um PR até o release de produção que o contém |
| **Taxa de falha das mudanças** | Releases de produção seguidas de rollback ou de incidente, sobre o total de releases |
| **Tempo de recuperação** | Da quebra da faixa (o resumo do detector) até o 5xx voltar ao normal (o `status` depois do rollback) |

### Como montar o painel

| Fonte | Coleta |
|---|---|
| **GitHub** (PRs, Actions, deployments) | Um workflow semanal com `gh api`, que grava um CSV ou JSON num repositório de métricas, ou envia para a ferramenta de BI da empresa |
| **Claude Code** (sessões, decisões de permissão, uso) | A exportação de OpenTelemetry, configurada nas managed settings, para um coletor (por exemplo o AWS Distro for OpenTelemetry) com destino no CloudWatch ou na ferramenta de observabilidade da empresa |
| **Uso do Claude** | O painel de uso do Claude Code e o de Code Review, no console de administração |
| **Produção** | O CloudWatch: métricas do ALB e do ECS, e o resumo do `maintain-loop` |

**Compare sempre com a linha de base** medida antes da onda 1 ([plano de adoção](plano-de-adocao.md)), e leia os indicadores **em par**. Exemplos:
- mais mudanças por semana com mais retrabalho não é ganho;
- menos tempo de revisão com mais defeitos escapando também não.
