# Stack de referência

Os cerca de 4 projetos usam a mesma stack. Esta página descreve essa stack como o guia a assume, e mostra onde cada peça do AI-native SDLC entra nela.

## Premissas (confirme ou corrija)

Os arquivos de exemplo partem destas premissas. Se algum projeto for diferente, o ajuste costuma estar só nos comandos e nos caminhos.

| Tema | Premissa |
|---|---|
| Frontend | Next.js com **App Router** e TypeScript, em modo `standalone` dentro de um container |
| CMS | **Strapi 5**, em TypeScript, com os tipos de conteúdo em `src/api/<nome>/content-types/` |
| Pacotes | **npm**, com o `package-lock.json` versionado |
| Testes | **Vitest** ou Jest para unidade, **Playwright** para ponta a ponta no Next.js, Jest com Supertest para a API do Strapi |
| Banco | **PostgreSQL no RDS**, um banco por ambiente |
| Mídia | **S3**, pelo provider de upload do Strapi (`@strapi/provider-upload-aws-s3`), um bucket por ambiente |
| Hospedagem | **ECS Fargate** atrás de um **ALB**, com as imagens no **ECR**. Um serviço `web` e um serviço `cms` por ambiente |
| Ambientes | `dev`, `staging` e `prod` |
| CI/CD | **GitHub Actions**, autenticando na AWS por **OIDC**, sem chaves de acesso guardadas no GitHub |
| Métricas e logs | **CloudWatch**: métricas do ALB, do ECS e do RDS; logs dos containers |
| Claude | Plano **Claude Team ou Enterprise**: o Claude Code para o time, o Code Review gerenciado, as managed settings pelo console e uma chave da API Anthropic no CI |
| Dados pessoais | Regidos pela **LGPD**. É a política de dados usada nos exemplos |

## Como um projeto está montado hoje

```mermaid
flowchart TB
  dev["Engenheiros"] -- "PR" --> gh
  subgraph gh["GitHub (por projeto)"]
    web["produto-web<br/>(Next.js)"]
    cms["produto-cms<br/>(Strapi)"]
    gha["GitHub Actions<br/>build · teste · deploy"]
  end
  web --> gha
  cms --> gha
  gha -- "OIDC → push da imagem" --> ecr["ECR"]
  gha -- "ecs update-service" --> ecs
  subgraph aws["AWS (por ambiente: dev, staging, prod)"]
    alb["ALB"] --> ecs["ECS Fargate<br/>serviço web · serviço cms"]
    ecs --> rds[("RDS PostgreSQL")]
    ecs --> s3[("S3<br/>mídia do Strapi")]
    ecs --> cw["CloudWatch<br/>logs e métricas"]
  end
  users(("Usuários")) --> alb
```

O Next.js lê o conteúdo da API do Strapi, por REST ou GraphQL. O Strapi guarda os dados no RDS e os arquivos no S3.

## O que o AI-native SDLC acrescenta

```mermaid
flowchart TB
  subgraph org["Organização no GitHub"]
    plugins["claude-plugins<br/>marketplace privado: skills,<br/>subagentes, hooks"]
    subgraph proj["Por projeto"]
      specs["produto-specs<br/>changes/&lt;id&gt;/intent.md · spec.md · plan.md"]
      web["produto-web<br/>CLAUDE.md · REVIEW.md · evals/"]
      cms["produto-cms<br/>CLAUDE.md · REVIEW.md · evals/"]
    end
    wf["Workflows novos<br/>spec ao aceitar intent · evals · revisão ·<br/>triagem · release · detector"]
  end
  claude["Claude (Team / Enterprise)<br/>Claude Code · Code Review · managed settings"]
  subgraph aws["AWS"]
    mcp["Servidores MCP de deploy<br/>deploy-dev · deploy-staging · deploy-prod"]
    ecs["ECS Fargate"]
    cw["CloudWatch"]
  end
  plugins -. "instalado em todos os repositórios" .-> web
  plugins -.-> cms
  specs -- "o plan.md guia o trabalho" --> web
  specs --> cms
  claude --> web
  claude --> cms
  claude --> specs
  wf -- "release / status / rollback" --> mcp --> ecs
  wf -- "lê as métricas (OIDC)" --> cw
  wf -- "anomalia vira intent.md" --> specs
```

| Peça nova | Onde fica | Para quê | Estágio |
|---|---|---|---|
| Repositório **`<produto>-specs`** | Um por projeto | Guarda a cadeia `intent.md → spec.md → plan.md` de cada mudança, em `changes/<id>/`. Uma mudança quase sempre toca o CMS e o web juntos, e o playbook recomenda um repositório próprio quando a intenção atravessa vários repositórios | Plan, Design, Build |
| **`CLAUDE.md`** | Na raiz de cada repositório (`-web`, `-cms`) | Os comandos, as convenções, a arquitetura e os erros recorrentes de **cada** repositório | Build |
| Repositório **`claude-plugins`** | Um para a organização | Um marketplace privado de plugins: as skills de política, os subagentes e os hooks que valem para os 8 repositórios, atualizados num lugar só | Build, Deploy |
| **`.claude/settings.json`** | Em cada repositório | As permissões e os hooks do time | Build, Test, Deploy |
| **Managed settings** | No console de administração do Claude | O que nenhum engenheiro pode desligar: segredos fora do contexto, o portão de release, as fontes de plugins e MCP aprovadas | Deploy |
| **`evals/`** e o workflow `agent-evals.yml` | Em cada repositório | Testes de regressão da **configuração do agente** | Test |
| **`REVIEW.md`** e `CODEOWNERS` | Em cada repositório | A política de revisão de PR e quem aprova cada caminho | Deploy |
| **Servidores MCP de deploy** | Um por ambiente, na AWS | `release`, `status` e `rollback` do ECS como ferramentas com escopo, no lugar de um script com credenciais | Deploy, Maintain |
| **Detector e `bands.yaml`** | Um workflow agendado por projeto | Compara as métricas do CloudWatch com o normal e dispara o loop | Maintain |

Os servidores MCP de deploy, o uso do CloudWatch e a separação em `-specs` são **desenho deste guia** para a stack. O playbook descreve o padrão, mas não esses detalhes de AWS.

## O que fica igual

- **O GitHub e o GitHub Actions** continuam sendo o centro: o agente entrega tudo como PR e passa pelas mesmas regras de branch.
- **O deploy atual** (build → ECR → `ecs update-service`) continua existindo. O agente passa a chamá-lo por ferramentas com escopo e portões.
- **As pessoas continuam aprovando:** o product owner aceita o intent e o spec, o engenheiro aceita o plano, o code owner aprova o PR e o responsável pela release libera a produção.
