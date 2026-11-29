# Plano de migração em estágios

Os estágios são pequenos e verificáveis. Cada um tem:
- **objetivo**;
- **entregas**;
- **pronto quando**: o critério objetivo para seguir;
- **rollback**: como voltar atrás se der errado.

A regra é a mesma da documentação: **um estágio por vez, cada um num PR, e o próximo só começa com o seu ok.**

Os estágios **1 a 5 mudam o código e rodam localmente com Docker**, sem gastar nada na AWS. A nuvem só entra no estágio 6.

## Mapa dos estágios

```mermaid
flowchart TD
  s0["0 · Contas, região, domínio, orçamento"]
  s1["1 · Configuração em vez de localhost"]
  s2["2 · Imagens Docker + compose 'de produção'"]
  s3["3 · Autenticação (ALB/Cognito, tokens de serviço)"]
  s4["4 · Pastas via GitHub (clone, branch, PR)"]
  s5["5 · Mídia do Newio no S3"]
  s6["6 · Infra base (CDK): VPC, RDS, EFS, ECR, ECS"]
  s7["7 · Backend + demo + login em staging"]
  s8["8 · Primeiro agente: hub-claude"]
  s9["9 · Demais hubs: codex, opencode, teams, factory"]
  s10["10 · Kanban worker + Newio connector"]
  s11["11 · Operação: alarmes, backups, runbooks"]
  s12["12 · CI/CD"]
  s13["13 · Produção"]
  s14["14 · Endurecimento"]
  s1 --> s2 --> s3 --> s4 --> s5
  s0 --> s6
  s5 --> s7
  s6 --> s7 --> s8 --> s9 --> s10 --> s11 --> s12 --> s13 --> s14
```

---

## Estágio 0 — Contas, região, domínio e orçamento

**Objetivo:** ter onde colocar as coisas, com limite de gasto desde o primeiro dia.

**Entregas:**
- duas contas AWS, `staging` e `prod`, numa AWS Organization, com acesso pelo IAM Identity Center (sem usuários IAM com chave);
- **região** escolhida. `us-east-1` é mais barata e tem tudo; `sa-east-1` deixa os dados no Brasil, a um custo maior. Fica registrada aqui;
- domínio no Route 53 (ex.: `agents.suaempresa.com`), com certificados ACM;
- **AWS Budgets** com alerta em 50%, 80% e 100% de um valor mensal;
- `cdk bootstrap` nas duas contas, e uma pasta `infra/` no repositório com o app CDK vazio.

**Pronto quando:** `cdk synth` roda e os alertas de orçamento estão ativos.

**Rollback:** nada a desfazer: só existe configuração de conta.

## Estágio 1 — Configuração em vez de `localhost`

**Objetivo:** que nenhum endereço ou caminho fique fixo no código (itens E1, E2 e R6 do [diagnóstico](diagnostico.md)).

**Entregas:**
- **URLs dos agentes por configuração:**
  - o navegador lê `config.json`, servido junto com o build, com as URLs públicas dos hubs;
  - os processos Node leem variáveis de ambiente, com padrão igual ao de hoje.

  Isso cobre `demo/lib/agents.ts`, os membros do Teams (`demo/teams-acp/teams.ts`) e o `wsUrlFor` do factory.
- **Caminhos por variável:** `NEWIO_HOME`, a mídia, os avatares e a raiz das pastas de trabalho.
- **Testes:** sem configuração, tudo é exatamente como hoje.

**Pronto quando:** `pnpm test`, os dois typechecks e `pnpm lint:ci` passam. O ambiente local no tmux `av` funciona sem nenhuma variável nova.

**Rollback:** reverter o PR. Os padrões são os valores atuais.

## Estágio 2 — Imagens Docker e um compose "de produção"

**Objetivo:** cada processo numa imagem, com versões fixas (E4, E5).

**Entregas:**
- **Dockerfiles:**
  - `backend`, `web` (o build estático), `hub-base` (Node + o hub);
  - um por agente: `hub-claude` com o `claude-agent-acp` fixado, `hub-codex` com o `codex-acp@1.13.0`, `hub-opencode`, `hub-teams`, `hub-factory`;
  - `newio-connector` com os CLIs, e `kanban-worker`.
- **`compose.prod.yml`:** sobe tudo com configuração por ambiente, Postgres local, `/workspaces` num volume compartilhado e as chaves de API num `.env` local.
- **Healthchecks:** o `/health` do backend e o `/status` de cada hub.

**Pronto quando:** `docker compose -f compose.prod.yml up` sobe tudo, e, num repositório de teste, funcionam:
- um prompt no chat;
- um run `plan_build_test` do factory;
- um card do Kanban indo até Review;
- uma mensagem num grupo do Newio respondida por um agente.

**Rollback:** nada no fluxo atual muda: as imagens são acréscimo.

## Estágio 3 — Autenticação

**Objetivo:** fechar S1, S2, S3 e S6.

**Entregas:**
- **Backend:** um middleware que confere o JWT do cabeçalho `x-amzn-oidc-data`, com a chave pública do ALB da região, em toda rota `/api`, e põe o usuário na requisição.
  - O **Newio** passa a usar esse usuário (ligado à conta humana pelo e-mail) em vez de `x-newio-account`.
  - Em desenvolvimento, `AUTH_MODE=dev` mantém o seletor de conta.
- **Hubs:** aceitam o upgrade só com o cabeçalho do ALB válido **ou** um token de serviço, para o worker, o factory, o Teams e o connector.
- **`/api/fs`:** restrito a `/workspaces`.
- **Ingestão de observability:** passa pelo mesmo controle.
- **Testes:** um assinador OIDC falso, para testar sem a AWS. O compose ganha esse emissor falso.

**Pronto quando:** testes de rota com e sem token passam, e um WebSocket sem credencial é recusado pelo hub.

**Rollback:** `AUTH_MODE=dev` volta ao comportamento atual. Use só fora da nuvem.

## Estágio 4 — Pastas de trabalho via GitHub

**Objetivo:** trocar as pastas locais por um clone por tarefa (R1).

**Entregas:**
- **Um GitHub App** com permissão de conteúdo e PRs nos repositórios do time.
- **O módulo `workspace`:**
  - clona com o token da instalação em `/workspaces/<tarefa>`;
  - cria o branch (`kanban/<card>`, `chat/<sessão>`…);
  - no fim, faz `push` e abre o PR.
- **Kanban:**
  - o card ganha `repo` e `base_branch` (migration `018`), e o seletor de pasta vira seletor de repositório;
  - o worker prepara a pasta antes do run e, se der certo, faz push e abre o PR;
  - o link do PR aparece na ficha do card.
- **Chat e Newio:** o seletor de pasta vira "repositório + branch", que cria ou reaproveita um clone.
- **Limpeza:** apagar clones com mais de N dias, a menos que estejam ligados a um card ainda ativo.

**Pronto quando:** no compose, um card num repositório de teste termina com um PR aberto, com o commit do factory e o link na ficha.

**Rollback:** o campo `folder` continua aceito, e o fluxo local por pasta segue funcionando.

## Estágio 5 — Mídia do Newio no S3

**Objetivo:** anexos e avatares fora do disco local (R2).

**Entregas:**
- uma camada de armazenamento com duas implementações: pasta local (hoje) ou S3;
- download por URL assinada de curta duração, ou servido pelo backend;
- o compose usa MinIO para testar.

**Pronto quando:** enviar e baixar um anexo, e trocar um avatar, funcionam com o MinIO.

**Rollback:** `NEWIO_STORAGE=local`.

---

## Estágio 6 — Infraestrutura base (CDK)

**Objetivo:** a fundação em `staging`.

**Entregas:** as stacks CDK em `infra/`:
- `Network`: VPC em 2 zonas, NAT e grupos de segurança;
- `Data`: RDS PostgreSQL 17 privado e criptografado, com backups de 7 dias; EFS com `/workspaces` e o estado dos agentes; buckets S3 `web` e `media`;
- `Registry`: um repositório ECR por imagem;
- `Secrets`: os segredos, criados vazios e preenchidos à mão;
- `Cluster`: o cluster ECS, um Auto Scaling group de EC2 (2 × `m7i.large` para começar) com capacity provider, Container Insights e os grupos de log.

**Pronto quando:**
- `cdk deploy` em staging termina;
- uma task de teste, por ECS Exec, alcança o RDS e monta o EFS;
- o custo diário aparece no Cost Explorer dentro do esperado.

**Rollback:** `cdk destroy` em staging. Não há dados ainda.

## Estágio 7 — Backend, demo e login em staging

**Objetivo:** a parte sem agentes funcionando na nuvem.

**Entregas:**
- serviço `backend` (1 task), que aplica as migrations ao subir;
- ALB com HTTPS e a ação `authenticate-cognito`, mais o user pool com os usuários convidados;
- build do demo no S3, CloudFront com os comportamentos `/api/*` e `/acp/*` para o ALB, e o domínio no Route 53.

**Pronto quando:** em `https://staging…`:
- o login pelo Cognito funciona;
- o Kanban cria, edita e arrasta cards;
- dois humanos trocam mensagens no Newio;
- o dashboard de observability abre;
- uma requisição sem login é redirecionada ao Cognito.

**Rollback:** a task definition anterior. O CloudFront pode apontar para uma página de manutenção.

## Estágio 8 — Primeiro agente: `hub-claude`

**Objetivo:** provar o caminho completo de um agente.

**Entregas:**
- serviço `hub-claude` (1 task, porta 3003), com o EFS em `/workspaces` e o estado do Claude Code no EFS;
- `ANTHROPIC_API_KEY` vinda do Secrets Manager;
- a rota `/acp/claude` no ALB, com WebSocket e tempo ocioso alto: até 4.000 s no ALB, e o ping de 30 s do hub mantém a conexão viva.

**Pronto quando**, num clone de um repositório de teste:
- um prompt no chat responde;
- recarregar a página no meio do turno reanexa ao mesmo processo (`await_turn`);
- um pedido de permissão aparece e é respondido;
- a observability registra o turno.

**Rollback:** `desiredCount: 0` no serviço. O chat avisa que o agente está fora.

## Estágio 9 — Demais hubs

**Objetivo:** Codex, OpenCode, Teams e Factory.

**Entregas:**
- `hub-codex` com `OPENAI_API_KEY`;
- **decisão sobre o OpenCode e o supervisor do Teams** (item E7): provedores diretos, ou o serviço `llm-gateway`, com `allowedModels` e `TEAMS_BASE_URL` apontando para ele;
- `hub-teams` e `hub-factory`, falando com os outros hubs pelos nomes internos e com token de serviço;
- o Antigravity fica de fora nesta versão (item E8).

**Pronto quando:**
- um time `pair` responde com os dois membros;
- um run `plan_build_test` do factory, pedido pelo chat num clone de teste, termina com commit;
- o waterfall aparece na tela.

**Rollback:** `desiredCount: 0` no hub que falhar. Os outros continuam.

## Estágio 10 — Kanban worker e connector do Newio

**Objetivo:** os dois daemons.

**Entregas:**
- serviço `kanban-worker` (1 task), com o chooser no `hub-claude` e o factory no `hub-factory`, e o mesmo `--id` sempre;
- serviço `newio-connector` (1 task), com os CLIs, o EFS, as chaves e o token do daemon do Secrets Manager.

**Pronto quando:**
- um card sem ADW vai do chooser ao factory e ao **PR aberto**, e chega a Review;
- um agente responde num grupo do Newio e pede permissão ao dono;
- **reiniciar cada task** produz o comportamento documentado: o worker resolve os cards que segurava, e os agentes do Newio voltam.

**Rollback:** `desiredCount: 0`. Os cards ficam em "Waiting for worker", e os agentes do Newio, offline.

## Estágio 11 — Operação

**Objetivo:** saber quando algo quebra e conseguir voltar.

**Entregas** (detalhes em [Operação e custos](operacao-e-custos.md)):
- **logs:** os hubs em modo `--quiet`, ou com o tráfego em nível debug, para não encher o CloudWatch;
- **alarmes:**
  - ALB com erros 5xx ou alvos sem saúde;
  - task reiniciando em laço;
  - RDS com CPU, conexões e espaço;
  - EFS com créditos de burst;
  - NAT com tráfego anormal;
- um dashboard;
- **backups:** os do RDS e um **teste de restauração** em staging, o versionamento do bucket de mídia e o backup do EFS (AWS Backup);
- **runbooks:** agente que não conecta, chave de API inválida, fila do Kanban parada, disco do EFS crescendo.

**Pronto quando:** um alarme de teste dispara e chega por e-mail ou Slack, e uma restauração do RDS em staging funciona.

**Rollback:** não se aplica: só acrescenta observação.

## Estágio 12 — CI/CD

**Objetivo:** deploy repetível.

**Entregas:**
- **GitHub Actions com OIDC na AWS** (sem chaves guardadas no GitHub);
- **em cada PR:** testes, lint e typecheck, e o build das imagens;
- **no merge em `main`:** imagens no ECR, `cdk deploy` em staging e testes de fumaça;
- **produção:** deploy por aprovação manual (environment com revisores);
- **migrations:** continuam aplicadas pelo backend ao subir. Uma migration destrutiva exige um PR separado.

**Pronto quando:** um merge em `main` chega sozinho a staging, e um deploy de produção pede aprovação.

**Rollback:** reimplantar a versão anterior: imagem e task definition.

## Estágio 13 — Produção

**Objetivo:** entrar em uso.

**Entregas:**
- as stacks em `prod`, com segredos próprios e chaves de API separadas das de staging;
- os usuários convidados no Cognito;
- **dados, se você quiser levar o histórico local:** `pg_dump` do Postgres local e `pg_restore` no RDS, com as contas do Newio religadas aos usuários do Cognito pelo e-mail. Senão, começar do zero;
- os testes de fumaça do estágio 10, em produção;
- **uma semana de observação**, com o ambiente local ainda disponível.

**Pronto quando:** o time usa produção por uma semana sem incidentes abertos.

**Rollback:** o ambiente local continua funcionando. O DNS pode apontar para uma página de manutenção.

## Estágio 14 — Endurecimento (depois da entrada)

Itens independentes, cada um no seu PR:

| Item | Por quê |
|---|---|
| **Uma task por run do factory** (ECS RunTask com disco efêmero) | Isola cada run dos outros e dos segredos que ele não precisa (S4) |
| **EFS access points** por tarefa | Um agente só enxerga a própria pasta |
| **Barramento do Newio por `LISTEN/NOTIFY`** e 2 tasks de backend | Alta disponibilidade do backend (R3) |
| **WAF** com regras gerenciadas e limite de taxa | Proteção da borda |
| **Saída restrita** (endpoints de VPC para S3, ECR, Secrets e Logs; lista de destinos permitidos no proxy de saída) | Menos tráfego pelo NAT e menos para onde um agente comprometido pode mandar dados |
| **Rotação de segredos**, **GuardDuty** e **Security Hub** | Postura de segurança |
| **Multi-AZ no RDS** | Disponibilidade do banco |
