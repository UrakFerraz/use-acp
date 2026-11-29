# Produção na AWS

Hoje o projeto foi feito para **uma máquina, em loopback**: tudo sobe à mão no tmux, os agentes usam o login pessoal de cada CLI, as pastas são as da sua máquina e não há autenticação nenhuma. Esta parte descreve como levá-lo para a AWS e traz um **plano de migração em estágios pequenos**, cada um com entrega, critério de pronto e como voltar atrás.

## Decisões tomadas

| Tema | Decisão | Consequência |
|---|---|---|
| Quem usa | **Você e um time pequeno**, de confiança | Uma instalação só, com login via Cognito para poucas pessoas. Todos veem os mesmos agentes. Sem cobrança nem isolamento entre clientes |
| Onde os agentes rodam | **Containers no ECS sobre EC2** | Um serviço por hub, mais o connector e o worker, em instâncias EC2 que o ECS gerencia. Processos longos e muitos arquivos ficam baratos |
| Credenciais dos modelos | **Chaves de API** no Secrets Manager | Fim do login interativo dos CLIs. Custo por token, direto com os fornecedores |
| Código em que os agentes trabalham | **Um clone do GitHub por tarefa** | Cada run, card ou sessão clona o repositório numa pasta temporária, trabalha num branch e faz push / abre PR. Nada importante fica só no servidor |
| Infraestrutura como código | **AWS CDK em TypeScript** | A mesma linguagem do repositório |

## Páginas

| Página | Conteúdo |
|---|---|
| [Diagnóstico](diagnostico.md) | Tudo o que hoje só funciona localmente e precisa mudar, com a gravidade e onde está no código |
| [Arquitetura alvo](arquitetura-alvo.md) | Os serviços da AWS, a rede, como o navegador chega aos hubs, as pastas de trabalho no EFS, os segredos, e o que fica igual |
| [Plano de migração](plano-de-migracao.md) | **Os estágios**, do preparo do código à entrada em produção, cada um com entrega, critério de pronto e rollback |
| [Operação e custos](operacao-e-custos.md) | Logs, métricas e alarmes, backups, atualizações, o que pode dar errado e uma estimativa de custo mensal |

## A arquitetura em um diagrama

```mermaid
flowchart TB
  user["Time (navegador)"] --> cf["CloudFront<br/>+ WAF"]
  cf -- "/ (estático)" --> s3web[("S3<br/>build do demo")]
  cf -- "/api, /acp/*" --> alb["ALB (HTTPS)<br/>login Cognito"]
  cognito["Cognito<br/>user pool"] -.-> alb
  subgraph vpc["VPC — sub-redes privadas"]
    subgraph ecs["Cluster ECS (EC2)"]
      be["backend"]
      hubs["hubs: claude, codex, opencode,<br/>teams, factory"]
      conn["newio-connector"]
      wk["kanban-worker"]
    end
    rds[("RDS Postgres")]
    efs[("EFS /workspaces<br/>clones por tarefa")]
  end
  alb --> be
  alb --> hubs
  be --> rds
  conn --> be
  wk --> be
  wk --> hubs
  hubs --> efs
  conn --> efs
  be --> s3media[("S3<br/>anexos e avatares")]
  sm["Secrets Manager<br/>chaves de API, GitHub, banco"] -.-> ecs
  hubs -- "HTTPS (NAT)" --> apis["APIs dos modelos<br/>Anthropic, OpenAI…"]
  hubs -- "clone / push / PR" --> gh["GitHub"]
```
