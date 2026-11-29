# Operação e custos

## Observar

| O quê | Como |
|---|---|
| **Logs** | Cada serviço manda o stdout e o stderr para um grupo do CloudWatch (`/ecs/<serviço>`), com 30 dias de retenção. Os hubs imprimem **todo o tráfego** por padrão: na nuvem, rodar com `--quiet`, ou deixar o tráfego atrás de um nível debug, para não pagar pela ingestão de cada mensagem |
| **Métricas da infraestrutura** | Container Insights (CPU e memória por serviço, reinícios), métricas do ALB, do RDS, do EFS e do NAT |
| **Métricas do produto** | A própria Observability do projeto: tokens, custo informado, janelas, tempo de turno por agente e modelo. O dashboard funciona igual na nuvem |
| **Saúde** | Healthcheck do target group: `/api/health` no backend (já mede a latência do banco) e `/status` em cada hub |

### Alarmes iniciais

| Alarme | Limite sugerido | Provável causa |
|---|---|---|
| ALB: alvos sem saúde | ≥ 1 por 5 min | Hub ou backend caído |
| ALB: 5xx | > 1% por 5 min | Erro no backend |
| ECS: task reiniciando | > 3 em 15 min | Configuração, segredo inválido ou CLI que mudou |
| RDS: CPU, conexões, espaço livre | 80%, 80% do máximo, < 20% | Consulta pesada ou crescimento da tabela de observability |
| EFS: créditos de burst / espaço | baixando / crescimento rápido | Clones não limpos |
| NAT: bytes de saída | acima do normal | Agente baixando muito, ou vazamento |
| AWS Budgets | 50% / 80% / 100% | Gasto de infraestrutura |
| Gasto com modelos | Pelo painel de cada fornecedor e pela Observability | Uso alto de tokens: a maior parte do custo |

## Backups e recuperação

| Dado | Proteção | Recuperação |
|---|---|---|
| Postgres (todas as áreas) | Backups automáticos do RDS (7 dias, com restauração a um ponto no tempo) e um snapshot manual antes de cada migration destrutiva | Restaurar num banco novo e trocar o endpoint. **Testado em staging no estágio 11** |
| Anexos e avatares | Versionamento do bucket S3 | Restaurar a versão anterior |
| Pastas de trabalho (EFS) | AWS Backup diário. O que importa já está no GitHub (branch + PR) | Clonar de novo. O backup é para o estado dos CLIs |
| Segredos | Secrets Manager, com versões | Voltar à versão anterior |
| Infraestrutura | O próprio CDK no git | `cdk deploy` da versão anterior |

## Atualizar

| O quê | Como |
|---|---|
| Código do projeto | Merge em `main` → staging automático → produção com aprovação (estágio 12) |
| CLIs dos agentes | Subir a versão fixada no Dockerfile do hub, testar em staging e promover. Uma versão nova de CLI é a causa mais provável de quebra, então **nunca** use versões soltas (`npx` sem versão) |
| Node, Postgres, AMI do ECS | Atualizações planejadas, primeiro em staging |
| Migrations | O backend aplica ao subir. Uma migration que remove dados exige um PR próprio e um snapshot antes |

## O que pode dar errado (e o que fazer)

| Sintoma | Verificar primeiro |
|---|---|
| "O agente não conecta" | O `/status` do hub (por ECS Exec ou pelo healthcheck), os logs do serviço, o segredo da chave de API, a rota `/acp/<agente>` no ALB |
| Chat cai a cada poucos minutos | O tempo ocioso do ALB e do CloudFront. O ping do hub é a cada 30 s |
| Cards presos em "Waiting for worker" | O serviço `kanban-worker` rodando? O `/status` do `hub-factory` responde? |
| Agentes do Newio offline | O serviço `newio-connector` e o token do daemon |
| Run do factory falha com "workspace busy" | Outro run na mesma pasta. Com clones por tarefa isso não deveria acontecer: verificar o preparo da pasta |
| Disco do EFS crescendo | A limpeza de clones antigos |

## Custo estimado

Estimativa **por ambiente**, em `us-east-1`, sob demanda, para um time pequeno. Os preços mudam: confirme na [AWS Pricing Calculator](https://calculator.aws/) antes de decidir.

| Item | Configuração inicial | Ordem de grandeza / mês |
|---|---|---|
| EC2 do cluster ECS | 2 × `m7i.large` (2 vCPU, 8 GiB) | ~US$ 150 |
| RDS PostgreSQL | `db.t4g.medium`, 50 GB gp3, single-AZ | ~US$ 55 |
| ALB | 1, tráfego baixo | ~US$ 20–30 |
| NAT Gateway | 1, mais a transferência | ~US$ 35–50 |
| EFS | 20–50 GB | ~US$ 5–15 |
| CloudFront, S3, Route 53, Secrets Manager, CloudWatch | baixo volume | ~US$ 20–40 |
| Cognito | poucos usuários | ~US$ 0–5 |
| **Total de infraestrutura** | | **~US$ 300–350 por ambiente** |

Para economizar:
- **Staging** pode usar instâncias menores e ser desligado fora do horário: `desiredCount: 0` e o Auto Scaling group em zero.
- **Savings Plans** de 1 ano reduzem o custo de EC2 e RDS de forma significativa.
- **Endpoints de VPC** reduzem o tráfego pelo NAT.

**O custo maior não é a AWS: são as APIs dos modelos.** Como referência, a Observability do projeto mediu, num período de uso real, cerca de 171,6 milhões de tokens. Pelos preços do Claude Opus 5.5 (US$ 4 de entrada, US$ 0,20 de leitura de cache, US$ 5 de gravação de cache e US$ 20 de saída, por milhão de tokens), isso daria por volta de **US$ 165**. Acompanhe esse gasto pela própria Observability e pelos painéis dos fornecedores, com limites de gasto configurados em cada um.
