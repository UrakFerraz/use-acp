# AI-native SDLC nos projetos Next.js + Strapi na AWS

Este guia mostra como levar o modelo do **The AI-native SDLC playbook**, da Anthropic, para os cerca de 4 projetos da empresa que usam a mesma stack:
- **Next.js** com TypeScript no frontend;
- **Strapi** como CMS;
- **PostgreSQL no RDS** e **S3** para a mídia;
- tudo em containers no **ECS Fargate**, com o código no **GitHub** e o deploy pelo **GitHub Actions**.

O playbook descreve **o que** muda em cada estágio do ciclo de desenvolvimento. Este guia acrescenta **como fazer isso nesta stack**, com os arquivos de exemplo prontos para adaptar:
- `intent.md`, `spec.md` e `plan.md`;
- `CLAUDE.md`, skills, subagentes e hooks;
- evals, `REVIEW.md` e managed settings;
- workflows do GitHub Actions, servidores MCP de deploy e detector de anomalias.

## Por onde começar

1. **[Visão geral](00-visao-geral/README.md):** o que muda e por quê, e a cadeia de artefatos que liga os estágios.
2. **[Stack de referência](00-visao-geral/stack-de-referencia.md):** como os projetos estão montados hoje e onde cada peça do AI-native SDLC entra.
3. **[Mapa de adoção](00-visao-geral/mapa-de-adocao.md):** a ordem em que os 12 plays podem ser adotados, respeitando as dependências.
4. Depois, um estágio por vez, na ordem do mapa.

## Mapa do guia

| Pasta | Estágio do playbook | Plays | Estado |
|---|---|---|---|
| [00-visao-geral](00-visao-geral/README.md) | Introdução | O que é, a stack de referência, o mapa de adoção | pronto |
| [01-plan](01-plan/capturar-intent.md) | Stage 1 · Plan | Capturar a intenção como `intent.md` | pronto |
| [02-design](02-design/requisitos-e-design.md) | Stage 2 · Design | Requisitos e design | pronto |
| [03-build](03-build/README.md) | Stage 3 · Build | Plan mode e auto mode; a fonte da verdade; o `CLAUDE.md`; skills e hooks de build; sessões paralelas e subagentes | pronto |
| [04-test](04-test/README.md) | Stage 4 · Test | O loop de verificação; evals contínuas no CI | pronto |
| [05-deploy](05-deploy/README.md) | Stage 5 · Deploy | IA na revisão de PR; hooks como portões de aprovação; managed settings; CI/CD e deploy | pronto |
| [06-maintain](06-maintain/fechando-o-loop.md) | Stage 6 · Maintain | Fechando o loop com métricas | pronto |
| [07-implantacao](07-implantacao/README.md) | — | Plano de adoção nos 4 projetos, papéis e métricas, recursos oficiais | pronto |
| [negocios](negocios/README.md) | — | Para o time de negócios: a implementação em linguagem simples, com exemplos de revestimentos cerâmicos, e os prompts de slides, podcast e vídeo do NotebookLM | pronto |

## Como cada página de play está organizada

As seções são as mesmas do playbook, aplicadas à stack:

1. **O que muda:** o jeito tradicional ao lado do AI-native.
2. **Pré-requisitos:** os plays de que este depende.
3. **O que montar:** a infraestrutura necessária.
4. **Passo a passo.**
5. **Arquivos de exemplo:** para os repositórios `-web` (Next.js), `-cms` (Strapi) e `-specs`.
6. **Fluxo:** um diagrama Mermaid.
7. **Governança:** o que é obrigatório, onde fica o registro e quem aprova.
8. **Como medir:** um indicador antecipado e um tardio.
9. **Armadilhas.**

## O exemplo que atravessa o guia

Para os arquivos de exemplo não ficarem abstratos, todos seguem a mesma mudança: **"o cliente quer acompanhar o status do pedido no portal"**. Ela toca os dois repositórios de um projeto:
- no Strapi, um tipo de conteúdo novo e uma rota de leitura protegida;
- no Next.js, uma página do portal que lê essa rota com cache.

Também tem uma restrição de dados (sem dados pessoais na resposta) e uma de desempenho (o sistema de pedidos por trás tem limite de requisições). É o mesmo formato do exemplo do curso, uma seguradora com o status de sinistros, trazido para esta stack.

## Glossário

| Termo | Significado |
|---|---|
| **SDLC** | *Software development lifecycle*: o caminho de uma ideia até o software em produção. Planejar, desenhar, construir, testar, implantar e manter |
| **Play** | Uma prática do playbook, que pode ser adotada sozinha, respeitando as dependências |
| **Artefato versionado** | O arquivo que cada estágio entrega e comita, e que o estágio seguinte lê: `intent.md`, `spec.md`, `plan.md`, código, PR |
| **`intent.md`** | O registro curto e versionado do que se quer, por quê e com quais restrições |
| **`spec.md`** | Os requisitos (R1, R2…) e o desenho, com as restrições rastreadas e os pontos de atenção com dono |
| **`plan.md`** | O plano de implementação aprovado: arquivos, ordem de trabalho, riscos e provas |
| **`CLAUDE.md`** | O arquivo que o Claude Code lê em toda sessão: comandos, convenções, arquitetura e os erros recorrentes |
| **Skill** | Um conhecimento institucional em `SKILL.md`, que o Claude aplica quando a tarefa pede. É um **controle consultivo** |
| **Hook** | Um script que o Claude Code roda antes ou depois de uma ação, e que pode permitir, perguntar ou bloquear. É um **controle determinístico** |
| **Subagente** | Um ajudante com contexto e ferramentas próprios, definido em `.claude/agents/` |
| **Eval** | Uma tarefa real com checagens automáticas, rodada de novo sempre que a configuração do agente muda |
| **Managed settings** | As configurações da organização, que o engenheiro não consegue desligar |
| **MCP** | *Model Context Protocol*: o jeito padrão de dar ferramentas ao Claude, como um servidor de deploy |
| **Control band** | A faixa em volta do nível normal de uma métrica. Sair dela dispara o loop do estágio Maintain |

## Sobre as fontes

- **O playbook:** [artigo](https://claude.com/resources/articles/the-ai-native-sdlc-playbook) e [curso](https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction), da Anthropic.
- **Chaves de configuração e versões:** as do Claude Code (hooks, settings, permissões, sandbox, plugins) são conferidas na [documentação oficial](https://code.claude.com/docs/en/overview) no estágio em que aparecem. Quando o playbook cita uma versão mínima, o texto diz "segundo o playbook" e traz o link para conferir.
- **O que é desenho deste guia:** a parte específica da AWS (servidores MCP de deploy no ECS, rollback com migrations do Strapi, CloudWatch, OIDC) e da stack (repositório `-specs`, plugin da organização) **é desenho deste guia, não do playbook**. Cada página marca essas partes.
- **Recursos que dependem do plano Claude Team ou Enterprise:** Code Review gerenciado, managed settings pelo console de administração e Claude Tag. Estão marcados onde aparecem.
