# Stack de referência

Os cerca de 4 projetos usam a mesma stack. Esta página descreve essa stack como o guia a assume, e mostra onde cada peça do AI-native SDLC entra nela.

## O webapp de referência

Os quatro projetos não foram descritos em detalhe, então o guia usa um **webapp de referência** com os requisitos típicos dessa stack. Os arquivos de exemplo são escritos para ele. Para adaptar a um projeto real, normalmente basta trocar os comandos, os caminhos e os nomes.

O webapp é o **Portal do Cliente** de uma empresa que vende pela internet:

| Área | O que faz |
|---|---|
| **Site público** | Páginas institucionais, blog e páginas de produto, editadas pelo time de marketing no Strapi, com SEO e boa nota no Core Web Vitals |
| **Área do cliente** | Login, dados da conta, pedidos e o status de cada um. Os pedidos vêm do **sistema de pedidos** (o ERP), que tem limite de requisições |
| **Administração de conteúdo** | O painel do Strapi para os editores, com rascunho e publicação, mídia, papéis e permissões |
| **Integrações** | O ERP (pedidos e status), o envio de e-mails e um webhook do Strapi que invalida o cache do Next.js quando um conteúdo é publicado |

### Requisitos não funcionais

| Requisito | Meta de referência |
|---|---|
| Dados pessoais | **LGPD**: nenhum dado pessoal em log, mensagem de erro ou resposta além do necessário; consentimento para cookies não essenciais; exclusão de conta atendida |
| Segurança | Toda rota da API do Strapi fechada por padrão, liberada por papel; segredos só no Secrets Manager; dependências sem vulnerabilidade crítica conhecida |
| Desempenho | Páginas públicas com geração estática ou ISR; o status do pedido pode ter até 60 segundos de atraso; nenhuma página chama o ERP diretamente |
| Disponibilidade | 99,9% ao mês no site público e na área do cliente |
| Acessibilidade | WCAG 2.1 nível AA |
| Idiomas | Português do Brasil, com a estrutura pronta para outros idiomas (i18n do Strapi) |
| Observabilidade | Logs estruturados em JSON no CloudWatch, com alarmes para 5xx, latência e falhas de task |

## Premissas adotadas

| Tema | Premissa |
|---|---|
| Frontend | **Next.js com App Router** e TypeScript, em modo `standalone` dentro de um container. Renderização no servidor para a área do cliente; geração estática com revalidação para as páginas públicas |
| CMS | **Strapi 5** em TypeScript, com os tipos de conteúdo em `src/api/<nome>/content-types/`. O login dos clientes usa o plugin **Users & Permissions**; a sessão no Next.js fica num cookie `httpOnly` |
| Runtime | **Node.js** na versão LTS ativa, a mesma nos dois repositórios e nas imagens |
| Pacotes | **npm**, com o `package-lock.json` versionado |
| Qualidade | **ESLint** e **Prettier**; `tsc --noEmit` para os tipos |
| Testes | No web: **Vitest** com Testing Library para unidade e **Playwright** para ponta a ponta. No CMS: **Jest** com **Supertest** contra um Postgres em container |
| Comando único | `npm run verify` em cada repositório roda lint, tipos, testes e build e termina com código diferente de zero se algo falhar (estágio 4) |
| Banco | **PostgreSQL no RDS**, um banco por ambiente, com backups automáticos. As migrations do Strapi rodam ao subir o serviço |
| Mídia | **S3**, pelo provider `@strapi/provider-upload-aws-s3`, com um bucket por ambiente e CloudFront na frente |
| Hospedagem | **ECS Fargate** atrás de um **ALB**, com as imagens no **ECR**. Um serviço `web` e um serviço `cms` por ambiente, com o *deployment circuit breaker* do ECS ligado |
| Ambientes | `dev`, `staging` e `prod`, cada um numa conta AWS própria |
| Branches | **Trunk-based**: `main` protegido, todo trabalho por PR e merge com *squash* |
| CI/CD | **GitHub Actions**, autenticando na AWS por **OIDC**, sem chaves de acesso guardadas no GitHub. **Dev:** deploy de qualquer branch, sob demanda. **Staging:** deploy automático a cada merge em `main`. **Prod:** deploy de uma versão já testada em staging, liberado por aprovação no **GitHub Environment** `production` |
| Segredos | **AWS Secrets Manager**, injetado nas task definitions do ECS |
| Métricas e logs | **CloudWatch**: métricas do ALB, do ECS e do RDS, os logs dos containers e o Container Insights |
| Infraestrutura | Descrita como código (Terraform ou CDK) num repositório próprio, mantido pelo time de plataforma. O guia só acrescenta os servidores MCP de deploy e as permissões de que eles precisam |
| Claude | Plano **Claude Team ou Enterprise**: o Claude Code para o time, o Code Review gerenciado, as managed settings pelo console e uma chave da API Anthropic no CI |
| Gestão do trabalho | **GitHub Issues e Projects**. Um sistema externo, como o Jira, entra pela regra da "fonte da verdade" do estágio 3 |

### Os papéis

| Papel | Responsabilidade no AI-native SDLC |
|---|---|
| **Product owner** | Aceita o `intent.md` e o `spec.md`, e decide se a mudança segue para o build |
| **Tech lead** | Escreve o `REVIEW.md`, aprova os planos de maior risco e ajusta a revisão todo mês |
| **Engenheiros** | Conduzem as sessões do Claude, aprovam o `plan.md` e são code owners dos seus caminhos |
| **Platform engineer** | Mantém o plugin da organização, os hooks, as managed settings, as evals, os workflows e os servidores MCP de deploy |
| **Donos de política** | Segurança, encarregado de dados (LGPD), marca e UX. Cada um é dono de uma skill e resolve os pontos de atenção do spec |
| **Release manager** | Aprova a liberação para produção no GitHub Environment `production` |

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
