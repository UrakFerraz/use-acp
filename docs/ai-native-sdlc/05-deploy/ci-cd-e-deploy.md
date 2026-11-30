# Integração com CI/CD e deploy

## O que muda

| | Tradicional | AI-native |
|---|---|---|
| **O que o pipeline faz** | Roda scripts determinísticos | Continua rodando, e o Claude entra sem pessoa nos passos que exigem **julgamento** |
| **Os passos de julgamento** | Esperam uma pessoa: triar um teste instável, escrever o changelog, descobrir por que o build quebrou | O Claude faz, num sandbox, com credenciais de escopo mínimo |
| **Deploy e rollback** | Runbooks seguidos sob pressão | Ferramentas MCP com escopo por ambiente. O mesmo fluxo que escreveu a mudança a entrega e a desfaz, dentro dos portões |

## Pré-requisitos

- **A [revisão de PR](revisao-de-pr.md)** e os **[hooks como portões](hooks-como-portoes.md)**. Os portões precisam existir **antes** de a automação acelerar as coisas.

## O que montar

| Peça | Como, nesta stack |
|---|---|
| CI com o Claude | GitHub Actions com `claude -p` ou o `claude-code-action` |
| Acesso ao modelo | A API da Anthropic, com a chave do Claude Console nos secrets |
| Servidores MCP de deploy | Um por ambiente, `deploy-dev`, `deploy-staging` e `deploy-prod`, cada um na conta AWS do seu ambiente. **É desenho deste guia** (abaixo) |
| Um perfil isolado para os jobs do agente | Runners efêmeros do GitHub, permissões mínimas no job e **nenhuma credencial da AWS** no job em que o Claude roda |

## Passo a passo

1. **Comece pelos passos de julgamento que só leem.** Um job roda `claude -p` para:
   - triar um build que falhou;
   - resumir um teste instável;
   - rascunhar o changelog.
2. **Acrescente os passos que escrevem, atrás dos portões existentes:**
   - corrigir o lint;
   - atualizar a documentação gerada;
   - responder aos comentários de revisão pelo `@claude`.

   A saída do agente chega **como PR** e passa pelas regras do branch. O agente não tem caminho para dar push direto na `main`.
3. **A execução fica isolada:**
   - os jobs do agente rodam em runners efêmeros, com as permissões do job reduzidas ao necessário;
   - os tokens são de vida curta e de escopo mínimo;
   - **por padrão, não há credencial de produção.**
4. **Exponha o deploy por MCP.** `release`, `status` e `rollback` viram ferramentas com escopo por ambiente. Assim, os poderes do agente são uma **lista de permissões**, e não um script de shell com credenciais.
5. **Defina a autonomia por ambiente:**
   - **em dev,** o agente faz o deploy livremente;
   - **em produção,** o agente prepara a release, e um release manager a autoriza, com um hook garantindo isso;
   - **staging** fica no meio.
6. **Ensaie o rollback.** Um único comando que o agente consegue rodar, exercitado com frequência em staging. O estágio 6 chama esse rollback quando uma control band é rompida, então ele precisa estar provado antes.

## A regra mais importante desta stack: o agente não fica no job com a AWS

O deploy atual autentica na AWS por **OIDC**, com o `aws-actions/configure-aws-credentials`. Esse passo exporta as credenciais como variáveis de ambiente **para todos os passos seguintes do mesmo job**.

Se o `claude -p` rodar no mesmo job, ele herda essas credenciais. Por isso:

| Job | Faz | Tem |
|---|---|---|
| `build` | Testes, build das imagens, push no ECR | OIDC com um papel que só escreve no ECR. **Nenhum Claude** |
| `triagem` | Lê o log do `build` que falhou | Nenhuma credencial da AWS. Só leitura no repositório |
| `staging` / `producao` | O Claude chama as ferramentas do servidor MCP do ambiente | Só o token daquele servidor MCP. **Nenhuma credencial da AWS** |

Quem tem as permissões da AWS é o **servidor MCP**, com um papel do IAM de escopo mínimo. O agente só tem o direito de chamar três ferramentas.

## Arquivos de exemplo

### A triagem do build: no `build-and-test.yml` existente

O job `build` guarda o log, e um job separado, sem credenciais, faz a triagem quando ele falha. O resultado vai para o resumo da execução.

```yaml
name: build-and-test
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
      - name: verify
        run: |
          set -o pipefail
          mkdir -p out
          npm ci 2>&1 | tee out/build.log
          npm run verify 2>&1 | tee -a out/build.log
      - if: failure()
        uses: actions/upload-artifact@v4
        with:
          name: build-log
          path: out/build.log

  triagem:
    needs: build
    if: failure()
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          name: build-log
          path: out
      - run: npm install -g @anthropic-ai/claude-code
      - name: Triagem pelo Claude
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
        run: |
          claude -p "Leia out/build.log. Diga a causa provável, se a falha parece instável (flaky) ou real, e escreva um resumo de três linhas para quem abriu o PR." \
            --allowedTools "Read,Grep,Glob" --permission-mode dontAsk > triagem.md
          cat triagem.md >> "$GITHUB_STEP_SUMMARY"
```

### Os servidores MCP de deploy

**É desenho deste guia.** O playbook descreve o padrão (um servidor por ambiente, três ferramentas), mas não a implementação na AWS.

| | Como |
|---|---|
| **Onde roda** | Um serviço pequeno em Node, na conta AWS do seu ambiente, no próprio ECS Fargate ou numa Lambda, atrás de HTTPS |
| **Autenticação** | Um token *bearer* por ambiente, guardado no Secrets Manager do lado do servidor e no secret do GitHub Environment do lado do CI. Troque-o com frequência |
| **Permissões (IAM)** | `ecs:DescribeServices`, `ecs:DescribeTaskDefinition`, `ecs:RegisterTaskDefinition`, `ecs:UpdateService`, `iam:PassRole` só para os papéis das tasks do portal, `ecr:DescribeImages`, `cloudwatch:GetMetricData` e, no de produção, `rds:CreateDBSnapshot` |
| **Estado** | A task definition anterior de cada serviço, gravada num parâmetro do SSM a cada release, para o rollback |

| Ferramenta | Entrada | O que faz | Devolve |
|---|---|---|---|
| `release` | `service` (`web` ou `cms`) e `version` (SHA); em produção também `approval_run_id` | Confere que a imagem do serviço com aquela tag existe no ECR. Em produção, confere de novo a aprovação no GitHub e, se for o `cms` com migration, tira um snapshot do RDS. Registra uma revisão nova da task definition só com a imagem trocada, chama o `UpdateService`, com o circuit breaker do ECS ligado, e espera o serviço estabilizar | O id da release, as task definitions nova e anterior, e o id do snapshot, se houver |
| `status` | — | Espera até 5 minutos depois da última release. Lê no CloudWatch a taxa de 5xx (`HTTPCode_Target_5XX_Count` sobre `RequestCount`) de cada target group do ALB nessa janela | A taxa de 5xx do `web` e do `cms` |
| `rollback` | `service` | Volta o serviço à task definition anterior e espera estabilizar | A versão que voltou a ficar no ar |

**Por que um servidor por ambiente.** Uma regra de permissão nomeia o servidor e a ferramenta, mas não os argumentos. É o servidor separado que deixa a lista de permissões distinguir staging de produção.

Um esboço do servidor, em TypeScript, com o SDK oficial de MCP. É um ponto de partida, e não um código testado:

```ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { release, status, rollback } from "./ecs-deploy"; // ECS, ECR, CloudWatch, SSM, RDS

const env = process.env.DEPLOY_ENV as "dev" | "staging" | "prod";
const server = new McpServer({ name: `deploy-${env}`, version: "1.0.0" });

server.registerTool(
  "release",
  {
    description: `Faz o deploy de uma versão (SHA) de um serviço do portal em ${env}.`,
    inputSchema: {
      service: z.enum(["web", "cms"]),
      version: z.string().regex(/^[0-9a-f]{7,40}$/),
      ...(env === "prod" ? { approval_run_id: z.string().regex(/^[0-9]+$/) } : {}),
    },
  },
  async (args) => ({ content: [{ type: "text", text: JSON.stringify(await release(env, args)) }] }),
);

server.registerTool(
  "status",
  { description: `Taxa de 5xx do web e do cms em ${env} nos 5 minutos após a última release.` },
  async () => ({ content: [{ type: "text", text: JSON.stringify(await status(env)) }] }),
);

server.registerTool(
  "rollback",
  {
    description: `Volta um serviço de ${env} à task definition anterior.`,
    inputSchema: { service: z.enum(["web", "cms"]) },
  },
  async ({ service }) => ({ content: [{ type: "text", text: JSON.stringify(await rollback(env, service)) }] }),
);

// Transporte HTTP (Streamable HTTP) atrás do ALB, com o token conferido antes de cada requisição.
```

### O `.mcp.json` do CI

Cada token só existe no job do seu ambiente, então os outros servidores recusam a conexão.

```json
{
  "mcpServers": {
    "deploy-dev": {
      "type": "http",
      "url": "https://deploy-dev.portais.empresa.com/mcp",
      "headers": { "Authorization": "Bearer ${DEPLOY_DEV_TOKEN}" }
    },
    "deploy-staging": {
      "type": "http",
      "url": "https://deploy-staging.portais.empresa.com/mcp",
      "headers": { "Authorization": "Bearer ${DEPLOY_STAGING_TOKEN}" }
    },
    "deploy-prod": {
      "type": "http",
      "url": "https://deploy-prod.portais.empresa.com/mcp",
      "headers": { "Authorization": "Bearer ${DEPLOY_PROD_TOKEN}" }
    }
  }
}
```

### Os níveis de autonomia

| Ambiente | Na lista de permissões | O hook | Quem aprova |
|---|---|---|---|
| **dev** | `release`, `status`, `rollback` | `allow` | Ninguém |
| **staging** | `release`, `status`, `rollback` | `ask`, ou `allow` no pipeline de `main` | O engenheiro, ou o merge aprovado |
| **produção** | `status` e `rollback`. **`release` não** | `allow` só com a aprovação do Environment `production` para aquele commit | O release manager, no GitHub |

**Produção falha fechada.** Como o `release` está fora da lista, o `allow` do hook é o único caminho, e uma falha do hook nega. O `rollback` fica na lista como um runbook aprovado de antemão.

### O pipeline de release: `.github/workflows/deploy.yml`

Cada repositório faz o release do **seu** serviço: este é o do `portal-cms`, e o do `portal-web` é igual, com `web` no lugar de `cms`. Quando uma mudança toca os dois, a ordem é a do plano: **o CMS primeiro**. Como a rota nova é só um acréscimo, compatível com o web antigo, os dois podem ir para produção em dias diferentes.

```yaml
name: deploy
on:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.ECR_PUSH_ROLE_ARN }}
          aws-region: ${{ vars.AWS_REGION }}
      - uses: aws-actions/amazon-ecr-login@v2
        id: ecr
      - name: Build e push da imagem
        run: |
          docker build -t "${{ steps.ecr.outputs.registry }}/portal-cms:${{ github.sha }}" .
          docker push "${{ steps.ecr.outputs.registry }}/portal-cms:${{ github.sha }}"

  staging:
    needs: build
    runs-on: ubuntu-latest
    environment: staging
    steps:
      - uses: actions/checkout@v4
      - name: Claude Code e o plugin da organização
        env:
          GH_TOKEN: ${{ secrets.PLUGINS_READ_TOKEN }}
        run: |
          npm install -g @anthropic-ai/claude-code
          gh auth setup-git
          claude plugin marketplace add empresa/claude-plugins
          claude plugin install portal-stack@empresa-plugins
      - name: Release em staging, com rollback se não estiver saudável
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          DEPLOY_STAGING_TOKEN: ${{ secrets.DEPLOY_STAGING_TOKEN }}
        run: |
          claude -p "Faça o release do serviço cms, versão ${{ github.sha }}, em staging. Depois chame status. Se a taxa de 5xx de qualquer serviço passar de 1%, chame rollback do cms. No fim, escreva três linhas de notas de release." \
            --allowedTools "mcp__deploy-staging__release,mcp__deploy-staging__status,mcp__deploy-staging__rollback" \
            --permission-mode dontAsk >> "$GITHUB_STEP_SUMMARY"

  producao:
    needs: staging
    runs-on: ubuntu-latest
    environment: production # com "Required reviewers" = release managers
    permissions:
      contents: read
      actions: read # para o hook ler a aprovação desta execução
    steps:
      - uses: actions/checkout@v4
      - name: Claude Code e o plugin da organização
        env:
          GH_TOKEN: ${{ secrets.PLUGINS_READ_TOKEN }}
        run: |
          npm install -g @anthropic-ai/claude-code
          gh auth setup-git
          claude plugin marketplace add empresa/claude-plugins
          claude plugin install portal-stack@empresa-plugins
      - name: Release em produção
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          DEPLOY_PROD_TOKEN: ${{ secrets.DEPLOY_PROD_TOKEN }}
          GH_TOKEN: ${{ github.token }}
        run: |
          claude -p "Faça o release do serviço cms, versão ${{ github.sha }}, em produção com approval_run_id ${{ github.run_id }}. Depois chame status. Se a taxa de 5xx do cms passar de 1%, chame rollback do cms e explique." \
            --allowedTools "mcp__deploy-prod__status,mcp__deploy-prod__rollback" \
            --permission-mode dontAsk >> "$GITHUB_STEP_SUMMARY"
```

Repare no que **não** está no job `producao`:
- o `release` na lista de permissões;
- qualquer credencial da AWS.

O `DEPLOY_PROD_TOKEN` é um secret do Environment `production`, entregue só depois da aprovação. O Claude não aparece no job `build`.

**Antes do piloto, confira:**
- os nomes dos comandos `claude plugin marketplace add` e `claude plugin install`, na [documentação de plugins](https://code.claude.com/docs/en/plugin-marketplaces) da versão instalada;
- o cuidado com as managed settings no CI ([managed settings](managed-settings.md#armadilhas)).

## O ensaio de rollback, e as migrations do Strapi

Voltar a imagem do container é rápido e seguro. **Voltar o banco não é.**

O Strapi sincroniza o schema do banco com os tipos de conteúdo quando sobe. Remover ou renomear um campo pode apagar dados, e a imagem anterior não traz esses dados de volta. As regras desta stack:

| Regra | Por quê |
|---|---|
| **Migrations sempre compatíveis com a versão anterior** (*expand/contract*): primeiro acrescenta, numa release seguinte remove | O rollback da imagem continua funcionando com o banco novo |
| **Remover ou renomear um campo com dados** exige uma migration em `database/migrations/` e um ponto de atenção no plano | O hook pede aprovação do tech lead nessas edições ([hooks como portões](hooks-como-portoes.md)) |
| **Snapshot do RDS antes** de toda release de produção que mexe no schema | O servidor `deploy-prod` faz isso sozinho e devolve o id |
| **Restaurar o snapshot é um runbook humano**, nunca uma ferramenta do agente | É uma decisão de negócio: perde-se o que entrou depois do snapshot |
| **A mídia no S3 não é afetada** pelo rollback | Mantenha o versionamento do bucket ligado para os erros de exclusão |

**O ensaio, todo mês, em staging.** Um workflow agendado faz o release da versão anterior, depois o da atual, e chama `rollback`. Ele mede:
- o tempo até a versão anterior estar no ar;
- se os testes de fumaça passam depois do rollback.

Um rollback que nunca foi ensaiado não existe.

```mermaid
flowchart TD
  merge["Merge em main"] --> build["build: imagens no ECR<br/>(OIDC, sem Claude)"]
  build --> stg["staging: Claude chama release"]
  stg --> st1["status: 5xx nos 5 min"]
  st1 -- "acima de 1%" --> rb1["rollback em staging<br/>+ notas do que falhou"]
  st1 -- "ok" --> wait["Environment production<br/>espera o release manager"]
  wait -- "aprovado" --> hook{"Hook: aprovação<br/>e commit conferem?"}
  hook -- "não" --> deny["deny, com o link<br/>(falha fechada)"]
  hook -- "sim" --> prod["deploy-prod: snapshot do RDS se houver migration,<br/>release, status"]
  prod -- "5xx acima de 1%" --> rb2["rollback em produção"]
  prod -- "ok" --> live["Em produção"]
```

## Governança

| Pergunta | Resposta |
|---|---|
| **Até onde o agente vai?** | Até o portão de produção, sem poder passar por ele |
| **E o que ele escreve?** | Vira PR, pelas regras do branch. Não há caminho direto para a `main` |
| **Quem libera a produção?** | Um release manager nomeado, no Environment `production`. O hook e o servidor conferem |
| **Quem fez o quê?** | As execuções sem pessoa agem com a identidade do próprio agente, e o log do pipeline separa o que o agente fez do que o engenheiro que disparou fez |
| **Até onde cada ambiente deixa ir?** | A lista de permissões por ambiente |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | A parcela das falhas de pipeline triadas sem chamar uma pessoa | Os logs do CI. Conte os resumos de triagem que bastaram, isto é, PRs corrigidos sem pedido de ajuda |
| **Tardio** | As métricas DORA: frequência de deploy, tempo de entrega das mudanças, taxa de falha das mudanças e tempo de recuperação | Os deployments do GitHub, as releases e os rollbacks do servidor MCP, e o registro de incidentes |

## Armadilhas

- **O Claude no mesmo job das credenciais da AWS.** Ele herda o papel do IAM.
- **Deixar o agente dar push na `main`,** ou dar a ele uma credencial permanente de produção.
- **Confiar só no `--allowedTools`.** Com o `allowManagedPermissionRulesOnly` ligado, ele é ignorado, e as ferramentas precisam estar liberadas nas managed settings.
- **Pôr o `release` de produção na lista de permissões.** Isso tira o hook do caminho.
- **Um rollback nunca ensaiado,** ou uma migration que só funciona para a frente.
- **Um token de deploy que não é trocado.** Trate-o como uma credencial de produção, porque é.
