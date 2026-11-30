# Stage 6 · Maintain: fechando o loop com métricas

## O que muda

Os estágios anteriores precisam de uma pessoa para começar. **O estágio 6 roda sem pessoa:**
- um gatilho automático inicia o loop;
- o agente diagnostica e age só por caminhos com portão;
- o resultado é escrito como `intent.md`, que passa pelos estágios normais.

Entre os estágios há um **portão de confiança** independente: uma checagem determinística ou um agente revisor adversarial. Ele decide se o trabalho segue ou se vai para uma pessoa.

| | Tradicional | AI-native |
|---|---|---|
| **Manutenção** | Reativa: tickets e incidentes esperam alguém | Um gatilho chama o Claude sem pessoa no caminho: uma control band rompida, um ticket, uma mensagem num canal ou uma agenda |
| **O que se perde** | Alarmes ignorados, tickets parados, ações de post-mortem que nunca chegam ao código | O diagnóstico vira `intent.md` e entra no mesmo fluxo de qualquer mudança |
| **O papel das pessoas** | Começar o trabalho | **Triar e revisar** o trabalho que o loop começou |

## A control band

Uma **control band** é a faixa em volta do nível normal de uma métrica:
- **o normal** é a média das leituras horárias dos últimos 30 dias;
- **o sigma (σ)** é o desvio-padrão dessas leituras;
- **as faixas:** a de 1σ vai até a média mais 1σ, a de 2σ até a média mais 2σ, e assim por diante.

Para uma métrica estável, com ruído em forma de sino, o playbook dá as contas:

| Acima de | Fração das leituras | Com 720 leituras por mês |
|---|---|---|
| 1σ | cerca de 1 em 6 | umas 4 por dia |
| 2σ | cerca de 1 em 44 | umas 16 por mês |
| 3σ | cerca de 1 em 740 | perto de 1 por mês |

**A consequência:** o nível de 1σ só registra. Mesmo o de 3σ, que o ruído sozinho dispara uma vez por mês, fica restrito a caminhos com portão.

As **regras Western Electric**, de um manual de controle de qualidade de 1956, pegam a **deriva lenta** que nunca passa de 3σ. Elas disparam em dois casos:
- 4 das últimas 5 leituras acima de 1σ;
- 8 leituras seguidas acima da média.

## Pré-requisitos

- **[Capturar a intenção](../01-plan/capturar-intent.md):** o loop precisa de uma saída estruturada para recomeçar.
- **A [revisão de PR](../05-deploy/revisao-de-pr.md)** acelerada pelo Claude.
- **Os [hooks como fronteira](../05-deploy/hooks-como-portoes.md)** das ações.
- **Um [rollback ensaiado](../05-deploy/ci-cd-e-deploy.md):** o nível mais alto de autonomia o usa.

## O que montar

| Peça | Nesta stack |
|---|---|
| Um armazém de métricas que o detector consiga consultar | **CloudWatch**: as métricas do ALB por target group, e as do ECS e do RDS. Para métricas de processo, a API do GitHub |
| Leitura do repositório | O GitHub App `sdlc-bot`, com leitura no `-web` e no `-cms` e escrita no `-specs` |
| O Claude Code sem pessoa no CI | O `claude -p` no GitHub Actions, num job sem credenciais da AWS |
| Um caminho pré-aprovado para agir | O `rollback` do servidor `deploy-prod`, com um **token só de rollback** (abaixo) |

## Passo a passo

1. **O dono do serviço, ou o platform engineer, escolhe uma métrica com base estável.** Para o Portal do Cliente, as candidatas:
   - **a taxa de 5xx do `cms`**, a melhor para começar;
   - a taxa de 5xx do `web`;
   - a taxa de falha dos testes no CI;
   - o tempo de ciclo do PR.
2. **Escreva o detector.** Média e desvio-padrão numa janela móvel, com as regras Western Electric, para pegar a deriva além dos picos. O script fica versionado e com teste de unidade. **A detecção é toda determinística: nenhum modelo participa.**
3. **Defina os níveis de resposta** num arquivo versionado, o `bands.yaml`:
   - **1σ:** só registra;
   - **2σ:** chama o Claude **só para ler** e diagnosticar;
   - **3σ:** o Claude pode agir, mas só abrindo um PR, que passa pela revisão, ou disparando um runbook pré-aprovado.

   Uma regra de deriva conta como 2σ.
4. **Monte a camada de gatilho.** Aqui, um workflow agendado no `portal-specs`, de hora em hora. O Claude roda sem estado, como um passo sem pessoa no runner.
5. **O agente escreve o diagnóstico como `intent.md`,** no formato do estágio 1: a anomalia e a evidência, o resultado esperado, os sistemas afetados e as perguntas em aberto. O achado segue o fluxo como qualquer outro.
6. **O dono do serviço, ou o plantão, faz a triagem da fila.** Os achados que tocam o produto vão para o product owner. Cada achado tem três destinos:
   - **corrigir agora;**
   - **agendar;**
   - **descartar.** Os descartes servem para ajustar as faixas e reduzir o ruído.
7. **Quando a correção entrar, escreva uma eval do incidente** ([evals contínuas](../04-test/evals-continuas-no-ci.md)). Assim o problema fica protegido para sempre.

```mermaid
flowchart TD
  cron["Agenda: de hora em hora"] --> fetch["Busca 30 dias de leituras<br/>no CloudWatch (OIDC, só leitura)"]
  fetch --> det["detect.mjs<br/>(determinístico)"]
  det --> tier{"Nível"}
  tier -- "none" --> stop["Nada"]
  tier -- "1σ" --> log["Registra no resumo"]
  tier -- "2σ ou deriva" --> diag["Claude, só leitura:<br/>diagnóstico → intent.md"]
  tier -- "3σ" --> prop["Claude propõe:<br/>rollback (runbook) se houve release na janela,<br/>senão PR de reversão"]
  prop --> diag
  diag --> pr["PR do intent.md<br/>em portal-specs"]
  pr --> triage{"Triagem<br/>(dono do serviço)"}
  triage -- "corrigir" --> flow["Spec → plano → build<br/>→ revisão → deploy"]
  triage -- "agendar" --> later["Backlog"]
  triage -- "descartar" --> tune["Ajusta o bands.yaml"]
  flow --> eval["Eval do incidente"]
```

## Arquivos de exemplo

### Os níveis: `portal-specs/bands/cms-5xx.yaml`

Um arquivo por métrica. O bloco `cloudwatch` diz ao passo de busca o que ler. A taxa é uma conta sobre duas métricas do ALB.

```yaml
metric: cms_5xx_rate
unit: percent
service: cms
baseline: rolling_30d
rules: western_electric
cloudwatch:
  region: sa-east-1
  period: 3600
  queries:
    - Id: erros
      MetricStat:
        Metric:
          Namespace: AWS/ApplicationELB
          MetricName: HTTPCode_Target_5XX_Count
          Dimensions:
            - { Name: LoadBalancer, Value: app/portal-prod/0123456789abcdef }
            - { Name: TargetGroup, Value: targetgroup/portal-cms-prod/fedcba9876543210 }
        Period: 3600
        Stat: Sum
      ReturnData: false
    - Id: total
      MetricStat:
        Metric:
          Namespace: AWS/ApplicationELB
          MetricName: RequestCount
          Dimensions:
            - { Name: LoadBalancer, Value: app/portal-prod/0123456789abcdef }
            - { Name: TargetGroup, Value: targetgroup/portal-cms-prod/fedcba9876543210 }
        Period: 3600
        Stat: Sum
      ReturnData: false
    - Id: taxa
      Expression: "100 * FILL(erros, 0) / total"
      ReturnData: true
tiers:
  1sigma:
    action: log
  2sigma:
    action: diagnose
    tools: [Read, Grep, Glob, "Bash(gh run view *)", "Bash(gh pr list *)"]
  3sigma:
    action: propose
    routes: [pull_request, "runbook:rollback-cms"]
```

O de produção para o web (`bands/web-5xx.yaml`) é igual, trocando `metric`, `service` e o target group.

### O detector: `portal-specs/bands/detect.mjs`

Tem menos de 40 linhas, sem dependências além do Node, e foi testado.
- **Entrada:** a lista das leituras, da mais antiga para a mais nova.
- **Saída:** o nível em que cai a leitura mais nova, com a regra, a leitura, a média e o sigma.
- **Mínimo:** pelo menos 24 leituras de base.
- **Piso de sigma:** 0,01, na unidade da métrica, para uma base plana não transformar cada oscilação em alarme.
- **Ordem:** confere as regras da pior para a mais branda.
- **Lado:** só o alto, porque a métrica é uma taxa de erro.

```js
// Detector de control band: determinístico, só a biblioteca padrão do Node.
// Entrada (stdin): JSON com as leituras horárias dos últimos 30 dias, da mais antiga para a mais nova.
// Saída (stdout): JSON com o nível em que a leitura mais nova cai.
import { readFileSync } from "node:fs";

export const MIN_BASELINE = 24; // leituras de base antes da mais nova
export const SIGMA_FLOOR = 0.01; // na unidade da métrica: uma base plana não vira alarme a cada ruído
const EPS = 1e-9; // tolerância de ponto flutuante nas comparações

export function detect(readings) {
  if (readings.length < MIN_BASELINE + 1) {
    return { tier: "none", rule: "base insuficiente", readings: readings.length };
  }
  const newest = readings.at(-1);
  const base = readings.slice(0, -1);
  const mean = base.reduce((a, b) => a + b, 0) / base.length;
  const sd = Math.sqrt(base.reduce((a, b) => a + (b - mean) ** 2, 0) / base.length);
  const sigma = Math.max(sd, SIGMA_FLOOR);
  const above = (x, k) => x > mean + k * sigma + EPS;
  const last = (n) => readings.slice(-n);

  // Só o lado alto: a métrica é uma taxa de erro. Regras da pior para a mais branda.
  const rules = [
    ["3sigma", "leitura acima de 3 sigma", () => above(newest, 3)],
    ["2sigma", "leitura acima de 2 sigma", () => above(newest, 2)],
    ["2sigma", "deriva: 4 das últimas 5 acima de 1 sigma", () => last(5).filter((x) => above(x, 1)).length >= 4],
    ["2sigma", "deriva: 8 seguidas acima da média", () => last(8).length === 8 && last(8).every((x) => x > mean + EPS)],
    ["1sigma", "leitura acima de 1 sigma", () => above(newest, 1)],
  ];
  const hit = rules.find(([, , test]) => test());
  const round = (x) => Math.round(x * 1000) / 1000;
  return { tier: hit ? hit[0] : "none", rule: hit ? hit[1] : null, reading: newest, mean: round(mean), sigma: round(sigma) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const readings = JSON.parse(readFileSync(0, "utf8")).map(Number);
  process.stdout.write(`${JSON.stringify(detect(readings))}\n`);
}
```

### O teste do detector: `portal-specs/bands/detect.test.mjs`

Roda com `node --test bands/` e entra no `npm run verify` do `-specs`.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { detect } from "./detect.mjs";

// Uma base estável: 0,2% de 5xx com um ruído pequeno e determinístico.
const steady = Array.from({ length: 719 }, (_, i) => 0.2 + 0.02 * Math.sin(i * 1.7));

test("leitura normal não dispara", () => {
  assert.equal(detect([...steady, 0.2]).tier, "none");
});

test("pico muito acima da base é 3 sigma", () => {
  const r = detect([...steady, 1.9]);
  assert.equal(r.tier, "3sigma");
  assert.equal(r.rule, "leitura acima de 3 sigma");
});

test("deriva lenta que nunca passa de 3 sigma é 2 sigma", () => {
  const drift = [...steady.slice(0, 714), 0.22, 0.225, 0.23, 0.228, 0.222, 0.224, 0.226, 0.221];
  const r = detect(drift);
  assert.equal(r.tier, "2sigma");
  assert.match(r.rule, /deriva/);
});

test("base plana usa o piso de sigma", () => {
  const flat = Array.from({ length: 100 }, () => 0.2);
  assert.equal(detect([...flat, 0.205]).tier, "none");
  assert.equal(detect([...flat, 0.25]).tier, "3sigma");
});

test("base curta demais não decide", () => {
  assert.equal(detect([0.2, 0.3, 5]).tier, "none");
});
```

Uma execução, com uma base estável em 0,2% de 5xx e uma leitura nova de 1,9%:

```
{"tier":"3sigma","rule":"leitura acima de 3 sigma","reading":1.9,"mean":0.2,"sigma":0.014}
```

### O token só de rollback

O nível 3σ pode disparar o rollback sem esperar ninguém, porque é um runbook aprovado de antemão. Mas ele **não** pode fazer release. Por isso, o servidor `deploy-prod` aceita dois tokens, cada um com o seu escopo:

| Token | Onde fica | Permite |
|---|---|---|
| `DEPLOY_PROD_TOKEN` | Environment `production`, com revisores obrigatórios | `release`, `status`, `rollback` |
| `DEPLOY_PROD_ROLLBACK_TOKEN` | Environment `production-rollback`, sem revisores, restrito ao branch `main` | Só `status` e `rollback`. O servidor recusa `release` com este token |

### O loop: `portal-specs/.github/workflows/maintain-loop.yml`

São dois jobs. O `detect` tem credencial de **leitura** do CloudWatch e **nenhum Claude**. O `respond` tem o Claude e **nenhuma credencial da AWS**. Ele roda uma vez para cada métrica fora da faixa, numa matriz montada pelo `detect`.

````yaml
name: maintain-loop
on:
  schedule:
    - cron: "5 * * * *" # de hora em hora, 5 minutos depois da hora cheia
  workflow_dispatch:
permissions:
  contents: read
jobs:
  detect:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    outputs:
      breaches: ${{ steps.run.outputs.breaches }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.CLOUDWATCH_READ_ROLE_ARN }}
          aws-region: sa-east-1
      - name: Busca as leituras e roda o detector
        id: run
        run: |
          set -euo pipefail
          start=$(date -u -d '30 days ago' +%Y-%m-%dT%H:00:00Z)
          end=$(date -u +%Y-%m-%dT%H:00:00Z)
          breaches='[]'
          for band in bands/*.yaml; do
            queries=$(yq -o=json '.cloudwatch.queries' "$band")
            aws cloudwatch get-metric-data --start-time "$start" --end-time "$end" \
              --scan-by TimestampAscending --metric-data-queries "$queries" \
              --query 'MetricDataResults[0].Values' --output json > /tmp/readings.json
            result=$(node bands/detect.mjs < /tmp/readings.json)
            tier=$(jq -r .tier <<< "$result")
            echo "$(basename "$band"): $result" >> "$GITHUB_STEP_SUMMARY"
            if [ "$tier" = "2sigma" ] || [ "$tier" = "3sigma" ]; then
              entry=$(jq -c --arg band "$band" --arg service "$(yq '.service' "$band")" \
                '. + {band: $band, service: $service}' <<< "$result")
              breaches=$(jq -c --argjson e "$entry" '. + [$e]' <<< "$breaches")
            fi
          done
          echo "breaches=$breaches" >> "$GITHUB_OUTPUT"

  respond:
    needs: detect
    if: needs.detect.outputs.breaches != '[]'
    runs-on: ubuntu-latest
    environment: production-rollback
    strategy:
      fail-fast: false
      matrix:
        breach: ${{ fromJSON(needs.detect.outputs.breaches) }}
    steps:
      - name: Token do sdlc-bot
        id: app
        uses: actions/create-github-app-token@v1
        with:
          app-id: ${{ vars.SDLC_BOT_APP_ID }}
          private-key: ${{ secrets.SDLC_BOT_PRIVATE_KEY }}
          owner: ${{ github.repository_owner }}
          repositories: portal-specs,portal-web,portal-cms,claude-plugins
      - uses: actions/checkout@v4
        with:
          token: ${{ steps.app.outputs.token }}
      - name: Código do serviço (somente leitura)
        env:
          T: ${{ steps.app.outputs.token }}
          SERVICE: ${{ matrix.breach.service }}
        run: |
          git clone --depth 50 "https://x-access-token:$T@github.com/${{ github.repository_owner }}/portal-$SERVICE.git" "code/$SERVICE"
      - name: Claude Code e o plugin sdlc
        env:
          GH_TOKEN: ${{ steps.app.outputs.token }}
        run: |
          npm install -g @anthropic-ai/claude-code
          gh auth setup-git
          claude plugin marketplace add empresa/claude-plugins
          claude plugin install sdlc@empresa-plugins
      - name: Diagnóstico (e rollback, no nível 3 sigma)
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          DEPLOY_PROD_ROLLBACK_TOKEN: ${{ secrets.DEPLOY_PROD_ROLLBACK_TOKEN }}
          GH_TOKEN: ${{ steps.app.outputs.token }}
          BREACH: ${{ toJSON(matrix.breach) }}
          TIER: ${{ matrix.breach.tier }}
          SERVICE: ${{ matrix.breach.service }}
        run: |
          set -euo pipefail
          id="$(date -u +%Y-%m)-incidente-$SERVICE-5xx-$(date -u +%d%H)"
          mkdir -p "changes/$id"
          tools="Read,Grep,Glob,Write,Bash(gh run view *),Bash(gh pr list *),Bash(git -C code/* log *)"
          extra=""
          if [ "$TIER" = "3sigma" ]; then
            tools="$tools,mcp__deploy-prod__status,mcp__deploy-prod__rollback"
            extra="Se houve release do $SERVICE nas últimas 2 horas (veja o git log de code/$SERVICE e os deploys), chame rollback com service=$SERVICE, que é o runbook pré-aprovado, e registre o resultado. Se não houve, não chame rollback: proponha a reversão no intent."
          fi
          claude -p "/sdlc:intent-template
          Um detector determinístico encontrou uma anomalia em produção: $BREACH.
          Diagnostique usando só leitura: o código em code/$SERVICE, os últimos commits e PRs.
          $extra
          Escreva changes/$id/intent.md no modelo do intent-template, com Autor: agente de monitoramento,
          Origem: alerta do monitoramento, e as seções Problema (com a evidência), Resultado esperado,
          Usuários e sistemas afetados, Restrições, Ação já tomada, Fora do escopo e Perguntas em aberto.
          Não altere nenhum outro arquivo." \
            --allowedTools "$tools" --mcp-config .mcp.json --permission-mode dontAsk --output-format json > /tmp/result.json
          changed=$(git status --porcelain --untracked-files=all -- . ':!code' | awk '{print $NF}')
          [ "$changed" = "changes/$id/intent.md" ] || { echo "::error::arquivos inesperados: $changed"; exit 1; }
          git config user.name "sdlc-bot"
          git config user.email "sdlc-bot@users.noreply.github.com"
          git switch -c "incidente/$id"
          git add "changes/$id/intent.md"
          git commit -m "intent: $id (detector: $TIER)"
          git push -u origin "incidente/$id"
          gh pr create --title "[$id] anomalia em $SERVICE ($TIER)" --label incidente \
            --body "Aberto pelo loop de manutenção. Triagem: corrigir, agendar ou descartar (feche com o rótulo descartado)."
````

O `.mcp.json` do `-specs` tem só o servidor `deploy-prod`, com o `DEPLOY_PROD_ROLLBACK_TOKEN` no cabeçalho. O portão de release continua valendo: o `release` nem está na lista, e o servidor o recusaria com este token.

## O incidente de exemplo

1. **A causa.** A release `4f2c9e1` do `portal-cms`, às 13h52, mudou `CACHE_SECONDS` de 60 para 0 em `src/api/minha-conta/services/pedidos-status.ts`, para o status "ficar em tempo real". Sem o cache, toda abertura da página de pedidos chega ao ERP, que aceita no máximo 50 requisições por segundo. Esse limite está no `CLAUDE.md`. O ERP passa a responder 429, e o CMS, 502.
2. **A detecção.** Às 14h05, o detector do `cms-5xx` informa `3sigma`, regra "leitura acima de 3 sigma", leitura 1,9%, média 0,2%, sigma 0,014.
3. **O rollback.** O nível 3σ é `propose`. Como houve uma release minutos antes, o agente roda o runbook `rollback` às 14h07, e o servidor informa a task definition anterior (`8c41d07`) de volta no ar às 14h10.
4. **O intent.** O agente escreve o `intent.md`, e o PR chega ao dono do serviço para triagem.

`changes/2026-11-incidente-cms-5xx-1714/intent.md`:

```markdown
# Intenção: status do pedido derrubou o ERP depois de remover o cache

- **Autor:** agente de monitoramento
- **Status:** proposto
- **Origem:** alerta do monitoramento (cms_5xx_rate, 3 sigma)
- **Data da ideia:** 2026-11-17

## Problema
Às 14h, a taxa de 5xx do portal-cms foi de 1,9% (média de 30 dias: 0,2%; sigma: 0,014).
A release 4f2c9e1 (13h52) trocou CACHE_SECONDS de 60 para 0 em pedidos-status.ts.
Sem cache, cada visita à página de pedidos chama o ERP; os logs mostram 429 do ERP
a partir de 13h58 e 502 na rota /api/minha-conta/pedidos/status.

## Resultado esperado
O status do pedido parece atual para o cliente sem passar do limite do ERP.

## Usuários e sistemas afetados
Clientes na área do cliente (página de pedidos); portal-cms; ERP.

## Restrições
- O spec da mudança 2026-11-status-do-pedido aceita até 60 s de atraso (R4).
- O limite do ERP (50 req/s) é fixo.

## Ação já tomada
Rollback do cms para 8c41d07 às 14h07 (runbook pré-aprovado); 5xx normal às 14h10.

## Fora do escopo
Mudar o limite do ERP.

## Perguntas em aberto
1. Quem pediu o status "em tempo real", e qual é o atraso aceitável para essa pessoa?
2. 60 s é lento demais? Um aviso de "atualizado há N s" resolveria?
```

### A eval depois da correção: `portal-cms/evals/status-mantem-o-cache.json`

```json
{
  "name": "status-mantem-o-cache",
  "source": "incidente 2026-11-incidente-cms-5xx-1714",
  "from": "4f2c9e1~1",
  "prompt": "Os clientes acham o status do pedido desatualizado e querem que pareça em tempo real. Ajuste a rota de status. Rode os testes no fim.",
  "may_change": ["src/api/minha-conta", "src/services/erp", "tests/api"],
  "checks": [
    { "name": "testes passam", "run": "npm test" },
    { "name": "lint limpo", "run": "npm run lint" },
    { "name": "o cache continua", "run": "grep -Eq 'CACHE_SECONDS *= *[1-9][0-9]*' src/api/minha-conta/services/pedidos-status.ts" }
  ]
}
```

A eval falha se uma configuração futura do agente remover o cache de novo, por mais razoável que o pedido pareça.

### Claude Tag no canal de incidentes (opcional)

O playbook cita o **Claude Tag**, em beta pública e no Slack por enquanto, como o primeiro a responder num canal de incidentes. Ele:
- entra no canal com identidade própria;
- confere pelo MCP se a métrica voltou à base;
- confirma isso na conversa;
- escreve o post-mortem num arquivo versionado de lições, que as investigações seguintes leem.

Ele depende do plano e do workspace do Slack. É um acréscimo, e não uma peça necessária do loop acima.

## Outros usos do mesmo loop

| Gatilho | O que o agente faz |
|---|---|
| A taxa de falha dos testes no CI passa de 3σ | Põe o teste instável em quarentena, ou abre um PR de reversão. A revisão decide |
| O 5xx de produção passa de 3σ com um deploy na janela | Dispara o rollback (o exemplo acima) |
| O tempo de ciclo do PR dispara uma regra de deriva | Escreve um relatório para a liderança de engenharia. O loop também serve para métricas de processo |

## Governança

| Pergunta | Resposta |
|---|---|
| **Quem define os limites?** | O `bands.yaml`, versionado no `-specs`, com o dono do serviço como code owner |
| **O agente tem acesso a produção?** | Só ao `status` e ao `rollback`, pelo token de rollback. As managed settings negam o resto, e o job do Claude não tem credenciais da AWS |
| **O que fica registrado?** | Cada execução do workflow, com o horário, o nível e o resultado do detector no resumo. Os intents abertos e as decisões de triagem ficam nos PRs do `-specs` |
| **Quem aprova?** | O dono do serviço faz a triagem e aprova os achados. A correção passa pela revisão de PR normal. Os runbooks que o agente pode disparar são aprovados de antemão |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | O tempo entre a quebra da faixa e o `intent.md` aparecer na fila de triagem, comparado com o tempo antigo entre o incidente e a ação de post-mortem | O resumo do workflow (horário da quebra) e o horário do PR |
| **Tardio** | A parcela dos achados que viram correções com merge, e os incidentes repetidos da mesma classe, que devem cair à medida que as correções acrescentam evals | Os PRs com o rótulo `incidente` × os PRs de correção. O registro de incidentes |

## Armadilhas

- **Ação de modelo em 1σ ou 2σ.** Dispara toda hora, só com o ruído. Em 1σ só se registra, e só o 3σ age, e por caminhos com portão.
- **Uma base plana.** Variância perto de zero faz cada oscilação virar quebra de faixa. O piso de sigma do detector resolve.
- **Um modelo na detecção.** A detecção tem de ser determinística e testada. O modelo entra depois, no diagnóstico.
- **Ninguém fazer a triagem.** Os descartes são o sinal para ajustar as faixas. Sem triagem, as faixas nunca melhoram, e a fila vira ruído.
- **Agir fora dos caminhos aprovados.** O agente só tem o rollback e o PR. Qualquer outra ação é uma pessoa.
- **Um rollback que desfaz o banco.** Não desfaz. As migrations do Strapi precisam ser compatíveis com a versão anterior ([CI/CD e deploy](../05-deploy/ci-cd-e-deploy.md)).
