# Recursos

## O playbook

- **Artigo:** [The AI-native SDLC playbook](https://claude.com/resources/articles/the-ai-native-sdlc-playbook), da Anthropic. Também há uma versão em PDF.
- **Curso:** [The AI-native SDLC playbook](https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction), na Claude Academy, com 14 lições.

| Lição | Página deste guia |
|---|---|
| [Introduction](https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction) | [Visão geral](../00-visao-geral/README.md) |
| [Capture as intent.md](https://academy.claude.com/courses/ai-native-sdlc-playbook/capture-intent) | [Capturar a intenção](../01-plan/capturar-intent.md) |
| [Requirements and design](https://academy.claude.com/courses/ai-native-sdlc-playbook/requirements-and-design) | [Requisitos e design](../02-design/requisitos-e-design.md) |
| [Plan mode](https://academy.claude.com/courses/ai-native-sdlc-playbook/plan-mode) | [Plan mode e auto mode](../03-build/plan-mode-e-auto-mode.md) e [a fonte da verdade](../03-build/fonte-da-verdade.md) |
| [The CLAUDE.md](https://academy.claude.com/courses/ai-native-sdlc-playbook/claude-md) | [O CLAUDE.md](../03-build/claude-md.md) |
| [Skills as institutional knowledge](https://academy.claude.com/courses/ai-native-sdlc-playbook/skills-as-institutional-knowledge) | [Skills e hooks de build](../03-build/skills-e-hooks-de-build.md) |
| [Parallel sessions and subagents](https://academy.claude.com/courses/ai-native-sdlc-playbook/parallel-sessions-and-subagents) | [Sessões paralelas e subagentes](../03-build/sessoes-paralelas-e-subagentes.md) |
| [Give Claude a feedback loop](https://academy.claude.com/courses/ai-native-sdlc-playbook/give-claude-a-feedback-loop) | [Loop de verificação](../04-test/loop-de-verificacao.md) |
| [Continuous evals in CI](https://academy.claude.com/courses/ai-native-sdlc-playbook/continuous-evals-in-ci) | [Evals contínuas no CI](../04-test/evals-continuas-no-ci.md) |
| [AI in the PR review loop](https://academy.claude.com/courses/ai-native-sdlc-playbook/ai-in-the-pr-review-loop) | [Revisão de PR](../05-deploy/revisao-de-pr.md) |
| [Hooks as approval gates](https://academy.claude.com/courses/ai-native-sdlc-playbook/hooks-as-approval-gates) | [Hooks como portões](../05-deploy/hooks-como-portoes.md) e [managed settings](../05-deploy/managed-settings.md) |
| [CI/CD integration and deployment](https://academy.claude.com/courses/ai-native-sdlc-playbook/ci-cd-integration-and-deployment) | [CI/CD e deploy](../05-deploy/ci-cd-e-deploy.md) |
| [Closing the loop on metrics](https://academy.claude.com/courses/ai-native-sdlc-playbook/closing-the-loop-on-metrics) | [Fechando o loop](../06-maintain/fechando-o-loop.md) |
| [Closing thoughts and resources](https://academy.claude.com/courses/ai-native-sdlc-playbook/closing-thoughts-and-resources) | Esta página |

## A documentação oficial, na ordem de implantação

A lista do fim do curso: é o que um time de plataforma precisa para montar os controles deste guia.

1. [Set up Claude Code for your organization](https://code.claude.com/docs/en/admin-setup): o mapa de decisões do administrador. Comece aqui.
2. [Settings](https://code.claude.com/docs/en/settings): as configurações e a precedência, com todas as chaves exclusivas das managed settings.
3. [Server-managed settings](https://code.claude.com/docs/en/server-managed-settings): as managed settings pelo console de administração.
4. [Permissions](https://code.claude.com/docs/en/permissions).
5. [Sandboxing](https://code.claude.com/docs/en/sandboxing): o isolamento de arquivos e rede no sistema operacional.
6. [Hooks guide](https://code.claude.com/docs/en/hooks-guide) e [Hooks reference](https://code.claude.com/docs/en/hooks).
7. [Skills](https://code.claude.com/docs/en/skills).
8. [Plugin marketplaces](https://code.claude.com/docs/en/plugin-marketplaces): como as skills e os hooks são distribuídos para a organização.
9. [Managed MCP](https://code.claude.com/docs/en/managed-mcp): o controle central das ferramentas do agente.
10. [Third-party integrations](https://code.claude.com/docs/en/third-party-integrations): Amazon Bedrock, Vertex AI e Microsoft Foundry.
11. [Network configuration](https://code.claude.com/docs/en/network-config).
12. [Monitoring](https://code.claude.com/docs/en/monitoring-usage): OpenTelemetry.
13. [Analytics](https://code.claude.com/docs/en/analytics).
14. [Compliance API](https://platform.claude.com/docs/en/manage-claude/compliance-api): o registro de atividades do Enterprise.
15. [Security](https://code.claude.com/docs/en/security): o modelo de segurança.

Também usadas neste guia:

| Página | Para quê |
|---|---|
| [Code Review](https://code.claude.com/docs/en/code-review) | O serviço gerenciado: planos, `REVIEW.md`, gravidades, gatilhos e custo |
| [GitHub Actions](https://code.claude.com/docs/en/github-actions) | O `claude-code-action` |
| [CLI reference](https://code.claude.com/docs/en/cli-reference) e [headless](https://code.claude.com/docs/en/headless) | `claude -p`, `--allowedTools`, `--permission-mode`, `--worktree`, `--plugin-dir` |
| [Sub-agents](https://code.claude.com/docs/en/sub-agents) | Os campos dos subagentes |
| [Memory](https://code.claude.com/docs/en/memory) | `CLAUDE.md`, `.claude/rules/` e os imports |
| [Permission modes](https://code.claude.com/docs/en/permission-modes) | Plan mode, auto mode e `dontAsk` |
| [Worktrees](https://code.claude.com/docs/en/worktrees) | `--worktree` e o `.worktreeinclude` |

## Sobre as versões

Este guia foi escrito com a documentação de novembro de 2026. Algumas funções têm versão mínima, como o `onFailure` dos hooks e o `requiredMinimumVersion`. Antes de ligar uma chave nas managed settings, confira na página dela a versão do Claude Code que a aceita, e fixe essa versão como piso.
