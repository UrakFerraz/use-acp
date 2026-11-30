# Plano deste guia

Guia para implementar o *The AI-native SDLC playbook* nos projetos Next.js + Strapi na AWS. O trabalho anda **um estágio por vez**, com revisão entre eles.

## Decisões

| Tema | Decisão |
|---|---|
| Hospedagem | Next.js e Strapi no **ECS Fargate**, atrás de um ALB, com as imagens no ECR. **RDS PostgreSQL** e **S3** para a mídia |
| Acesso ao Claude | Plano **Claude Team ou Enterprise**: Code Review gerenciado, managed settings pelo console e a chave da API Anthropic no CI |
| Repositórios | **Separados**: `<produto>-web` e `<produto>-cms` em cada projeto (cerca de 8), mais um `<produto>-specs` novo por projeto e um `claude-plugins` para a organização |
| Idioma e local | Português, em `docs/ai-native-sdlc/`, no branch `docs/ai-native-sdlc` |

## Estágios

| # | Estágio | Entrega | Estado |
|---|---|---|---|
| 0 | Índice e visão geral | `README.md`, `00-visao-geral/` (o que muda, a stack de referência, o mapa de adoção) | pronto |
| 1 | Plan | `01-plan/capturar-intent.md` | pronto |
| 2 | Design | `02-design/requisitos-e-design.md` | pronto |
| 3 | Build | `03-build/`: plan mode e auto mode, fonte da verdade, `CLAUDE.md`, skills e hooks de build, sessões paralelas e subagentes | pronto |
| 4 | Test | `04-test/`: loop de verificação, evals contínuas no CI | pronto |
| 5 | Deploy | `05-deploy/`: revisão de PR, hooks como portões, managed settings, CI/CD e deploy | pronto |
| 6 | Maintain | `06-maintain/fechando-o-loop.md` | pronto |
| 7 | Implantação e revisão | `07-implantacao/`: plano de adoção nos 4 projetos, papéis e métricas, recursos; revisão de links e diagramas | pronto |

## Revisão final (estágio 7)

- **Tamanho:** 26 páginas.
- **Links:** os links provisórios para o mapa do guia foram trocados pelas páginas reais. Os 235 links relativos e âncoras de `docs/` foram conferidos com um verificador que segue a regra de âncoras do GitHub, sem nenhum quebrado.
- **Diagramas:** os 18 diagramas Mermaid do guia foram validados de uma vez com o `mermaid-cli`, sem falhas.
- **Trechos de código:** os 45 trechos passaram, sem falhas.
  - JSON e YAML passam por um parser;
  - os `run:` dos workflows e os scripts de shell passam por `bash -n`;
  - o JavaScript passa por `node --check`;
  - o detector do estágio 6 foi executado com os testes.
- **O que não foi testado:**
  - os workflows, os hooks e os servidores MCP de deploy não rodaram num repositório real;
  - o TypeScript dos exemplos não foi compilado.

  O piloto (onda 0 a 5 do plano de adoção) é o teste de verdade.

## Como cada estágio termina

1. As páginas são escritas.
2. Os diagramas Mermaid são validados, e os trechos de JSON, YAML e shell passam por um parser.
3. As chaves de configuração do Claude Code são conferidas na documentação oficial.
4. Um commit no branch, sem push.
5. Um resumo para revisão. O próximo estágio só começa com o seu ok.
