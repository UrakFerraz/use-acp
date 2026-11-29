# Arquitetura alvo

## Serviços

| Componente | Serviço AWS | Quantidade | Observações |
|---|---|---|---|
| Demo (React) | **S3 + CloudFront** | — | Build estático do Vite (`pnpm demo`). CloudFront serve `/` do S3 e encaminha `/api/*` e `/acp/*` para o ALB, **na mesma origem** |
| Entrada | **Application Load Balancer** (HTTPS, ACM) | 1 | Faz o login com o **Cognito** e roteia por caminho. Aceita WebSocket |
| Login | **Cognito user pool** | 1 | Poucos usuários, cadastro só por convite. Pode federar com Google Workspace ou GitHub |
| Backend | **ECS service** `backend` | **1 task** (ver R3) | A mesma imagem de hoje, com `HOST=0.0.0.0`. Aplica as migrations ao subir |
| Hubs | **ECS services** `hub-claude`, `hub-codex`, `hub-opencode`, `hub-teams`, `hub-factory` | **1 task cada** (ver R4) | Cada imagem tem o hub e o CLI do agente, com versões fixas |
| Connector do Newio | **ECS service** `newio-connector` | 1 task | A imagem traz os CLIs dos agentes, porque o connector os inicia direto |
| Worker do Kanban | **ECS service** `kanban-worker` | 1 task | Pode ganhar réplicas no futuro |
| Gateway de modelos (opcional) | **ECS service** `llm-gateway` (ex.: LiteLLM) | 1 task | Só se o OpenCode e o supervisor do Teams continuarem usando um endpoint compatível com OpenAI (ver E7) |
| Banco | **RDS PostgreSQL 17** | 1 instância (Multi-AZ opcional) | Backups automáticos, criptografado |
| Pastas de trabalho | **EFS** montado em `/workspaces` | 1 file system | Um clone por tarefa, mais o estado dos CLIs |
| Arquivos do Newio | **S3** `media` | 1 bucket | Anexos e avatares |
| Imagens | **ECR** | 1 repo por imagem | Construídas no CI |
| Segredos | **Secrets Manager** | — | Ver abaixo |
| Logs e métricas | **CloudWatch** | — | Ver [Operação e custos](operacao-e-custos.md) |
| Computação do ECS | **EC2 Auto Scaling group** + capacity provider | 2 instâncias para começar | Em sub-redes privadas, com Container Insights |

## Rede

```mermaid
flowchart TB
  internet(("Internet")) --> cf["CloudFront + WAF"]
  cf --> alb
  subgraph vpc["VPC 10.0.0.0/16 — 2 zonas de disponibilidade"]
    subgraph pub["Sub-redes públicas"]
      alb["ALB"]
      nat["NAT Gateway"]
    end
    subgraph priv["Sub-redes privadas"]
      ecs["Instâncias EC2 do ECS<br/>(todos os serviços)"]
      rds[("RDS")]
      efs[("EFS")]
    end
  end
  alb -- "só o ALB alcança as portas dos serviços" --> ecs
  ecs --> rds
  ecs --> efs
  ecs -- "saída para APIs e GitHub" --> nat --> internet
```

**Grupos de segurança:**
- **backend e hubs:** aceitam conexões só do ALB e uns dos outros;
- **RDS e EFS:** aceitam conexões só do cluster.

Nada do cluster tem IP público. A saída para as APIs dos modelos, o GitHub e o npm passa pelo NAT.

**Nomes internos:** o **ECS Service Connect** dá a cada serviço um nome DNS interno com a mesma porta de hoje, como `backend:3010`, `hub-claude:3003` e `hub-factory:3009`. O worker, o factory e o Teams falam com os hubs por esses nomes, sem passar pelo ALB.

## Roteamento e login

| Caminho público | Vai para |
|---|---|
| `/*` | S3 (o demo) |
| `/api/*` | `backend:3010` |
| `/acp/claude` | `hub-claude:3003` |
| `/acp/codex` | `hub-codex:3005` |
| `/acp/opencode` | `hub-opencode:3006` |
| `/acp/teams` | `hub-teams:3008` |
| `/acp/factory` | `hub-factory:3009` |

```mermaid
sequenceDiagram
  autonumber
  participant B as Navegador
  participant CF as CloudFront
  participant ALB as ALB
  participant C as Cognito
  participant S as backend / hub

  B->>CF: GET /
  CF-->>B: demo (S3)
  B->>CF: GET /api/... (sem cookie)
  CF->>ALB: repassa
  ALB-->>B: redireciona para o login do Cognito
  B->>C: login
  C-->>ALB: código
  ALB-->>B: cookie de sessão (AWSELBAuthSessionCookie)
  B->>CF: GET /api/... e WebSocket /acp/claude (com o cookie)
  CF->>ALB: repassa o cookie
  ALB->>S: requisição + x-amzn-oidc-data (JWT assinado pelo ALB)
  S->>S: confere a assinatura e lê o usuário (e-mail / sub)
```

- **O ALB faz o login.** A ação `authenticate-cognito` cuida do fluxo OIDC e põe um cookie de sessão. O cookie também vai no **upgrade do WebSocket**, então o chat continua funcionando sem o navegador lidar com tokens.
- **Os serviços não confiam só na rede.** O backend e os hubs **conferem a assinatura** do cabeçalho `x-amzn-oidc-data`, com a chave pública do ALB, e tiram dele o usuário.
- **Chamadas internas** (worker → hub, factory → hub, connector → backend) não passam pelo ALB. Elas apresentam um **token de serviço** do Secrets Manager, num subprotocolo ou cabeçalho.
- **Usuário e Newio:** o usuário autenticado vira a conta humana do Newio, ligada pelo e-mail, e substitui o cabeçalho `x-newio-account`.
- **A confirmar no estágio 7:** o login do ALB atrás do CloudFront exige três ajustes. O endereço de retorno do Cognito (`/oauth2/idpresponse`) precisa estar no domínio do CloudFront. O CloudFront precisa encaminhar esse caminho, os cookies e o cabeçalho `Host` ao ALB. E o upgrade do WebSocket precisa levar o cookie. Se essa combinação der trabalho demais, a alternativa é tirar o CloudFront da frente de `/api` e `/acp`, usando um subdomínio só do ALB, e manter o CloudFront só para o estático, com CORS liberado para esse subdomínio.

## As pastas de trabalho no EFS

O EFS fica montado em **`/workspaces`**, no mesmo caminho em todos os containers de agente (os hubs e o connector). Assim, um `cwd` que um processo manda a outro continua valendo: é a mesma premissa de "um disco só" do ambiente local, com o menor número de mudanças no código.

```mermaid
flowchart LR
  t["Tarefa: card do kanban,<br/>sessão de chat, conversa do Newio"] --> prep["Preparar pasta:<br/>git clone (token do GitHub App)<br/>em /workspaces/&lt;tarefa&gt;<br/>git switch -c kanban/&lt;card&gt;"]
  prep --> work["Agentes trabalham<br/>(cwd = /workspaces/&lt;tarefa&gt;)"]
  work --> fin{"Terminou bem?"}
  fin -- "sim" --> push["git push + abrir PR<br/>(link no card / na conversa)"]
  fin -- "não" --> keep["Mantém a pasta para inspeção"]
  push --> clean["Limpeza depois de N dias"]
  keep --> clean
```

- **Onde vai o repositório:** num card do Kanban, o campo "pasta" vira **repositório + branch base**. No chat e no Newio, o seletor de pastas vira um seletor de repositório (ou de um clone que já existe).
- **Commits e push:** o Factory continua fazendo commit só dos arquivos que as fases tocaram, e o worker faz o **push** e abre o **PR** no fim do run. O link aparece na ficha do card.
- **O estado dos CLIs** (`~/.claude`, `~/.codex`, `~/.local/share/opencode`) e as pastas `.teams/` e `.factory/acp-sessions/` ficam em subpastas do EFS por serviço. Assim, sobrevivem a um container novo.
- **Isolamento:** num time de confiança, todos os agentes enxergam `/workspaces`. O endurecimento (estágio 11 do plano) troca isso por uma task própria por run, com disco efêmero.

## Segredos

| Segredo | Quem usa |
|---|---|
| `ANTHROPIC_API_KEY` | `hub-claude`, `hub-factory` (papéis no Claude), `newio-connector`, chooser |
| `OPENAI_API_KEY` | `hub-codex`, `newio-connector`, gateway ou supervisor do Teams |
| Chaves do gateway ou dos provedores do OpenCode | `hub-opencode`, `llm-gateway` |
| GitHub App (id, chave privada) | Preparo das pastas, push e PR |
| Credenciais do banco | `backend` |
| Tokens de serviço (daemon do Newio, chamadas internas) | `backend`, `newio-connector`, `kanban-worker`, hubs |
| `LANGSMITH_API_KEY` (opcional) | `hub-teams` |

Os segredos entram como variáveis de ambiente nas task definitions (`secrets`), com uma **task role** mínima por serviço. Só o backend escreve no bucket de mídia.

## O que fica igual

- **Portas, protocolos e a lógica das áreas.** Os hubs continuam em `--port 3003…3009`, agora atrás de nomes internos.
- **O backend aplicando as migrations ao subir**, com advisory lock.
- **A biblioteca `use-acp`** no navegador, agora com `wss://`.
