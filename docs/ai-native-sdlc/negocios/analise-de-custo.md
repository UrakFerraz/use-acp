# Análise de custo: implantação do Agents OS com o AI-native SDLC

| Campo | Valor |
|---|---|
| Iniciativa | Levar o Agents OS para produção e adotar o AI-native SDLC em todos os portais |
| Base | A documentação do projeto (`docs/`), o uso real medido na Observability e os preços públicos da Anthropic e da AWS |
| Data dos preços | 1º de dezembro de 2026 |
| Situação | **Estimativa por cenários.** Cada número parte de uma premissa da seção 2, e o piloto substitui as premissas pelos valores medidos |

## 1. Resumo

| | Conservador | Base | Otimista |
|---|---|---|---|
| **Custo de desenvolvimento** (levar o Agents OS para produção) | R$ 159 mil | **R$ 124 mil** | R$ 88 mil |
| **Custo de implementação** (piloto e expansão do AI-native SDLC) | R$ 201 mil | **R$ 180 mil** | R$ 159 mil |
| **Investimento total** | R$ 361 mil | **R$ 304 mil** | R$ 247 mil |
| ... dos quais desembolso em dinheiro | ~R$ 38 mil | **~R$ 37 mil** | ~R$ 35 mil |
| ... e tempo interno das equipes | ~R$ 322 mil | **~R$ 267 mil** | ~R$ 211 mil |
| **Custo mensal** (configuração enxuta, recomendada) | R$ 15,8 mil | **R$ 15,8 mil** | R$ 15,8 mil |
| **Ganho financeiro mensal** | R$ 17,3 mil | **R$ 30,0 mil** | R$ 47,3 mil |
| **Resultado líquido mensal** | R$ 1,5 mil | **R$ 14,2 mil** | R$ 31,5 mil |
| **Retorno do investimento (payback)**, contado a partir de todos os portais no ar | não se paga em 3 anos | **~21 meses** | ~10 meses* |
| **ROI em 24 meses** | −88% | **+13%** | +149%* |
| **ROI em 36 meses** | −82% | **+69%** | +273%* |

\* O payback e o ROI de cada coluna usam o investimento base de R$ 304 mil, para isolar o efeito do ganho. Com o investimento otimista de R$ 247 mil, o payback otimista cai para ~8 meses.

**A leitura em quatro frases:**
1. O investimento é, na maior parte, **tempo das próprias equipes**: são cerca de R$ 37 mil em dinheiro, entre AWS, licenças e modelos durante o projeto.
2. Com 4 engenheiros, a conta fecha na **configuração enxuta** (seção 5): ela se paga em cerca de 21 meses no cenário base. Na configuração completa, o cenário base empata, com R$ 0,7 mil de líquido por mês.
3. O ganho é **capacidade de engenharia**. Ele vira dinheiro quando a capacidade liberada é usada: mais lançamentos nos portais, ou uma contratação que deixa de ser necessária.
4. **Só o AI-native SDLC, sem o Agents OS** (seção 8), custa R$ 168 mil de implementação e R$ 8,7 mil por mês, e se paga em cerca de 8 meses no cenário base.

## 2. Premissas

Para refazer a conta, troque um valor desta tabela. As fórmulas estão nas seções seguintes.

| Premissa | Valor | De onde vem |
|---|---|---|
| Engenheiros que trabalham com o Agents OS | **4** (faixa de 3 a 5) | Definição da empresa |
| Custo mensal de um engenheiro (salário, encargos e benefícios) | **R$ 22,5 mil** (faixa de R$ 20 a 25 mil) | Definição da empresa |
| Usuários de negócio (PO, UX e marketing) | **5** | Definição da empresa |
| Custo mensal de uma pessoa de negócio | **R$ 15 mil** | Premissa desta análise: trocar pelo valor real |
| Portais e repositórios | 4 portais, com 2 repositórios cada (`-web` e `-cms`) | [Plano de adoção](../07-implantacao/plano-de-adocao.md) |
| Cotação do dólar | **R$ 5,00** | Cotação de outubro de 2026 (~R$ 4,98–5,01). A R$ 5,50, o custo mensal enxuto sobe ~R$ 1,1 mil |
| Semanas por mês | 4,33 | 52 ÷ 12 |
| Pull requests por engenheiro por mês | 20 | Premissa, com sessões em paralelo |
| Preço dos modelos (por milhão de tokens) | Opus 5.5: US$ 4 de entrada, US$ 20 de saída e US$ 0,20 de leitura de cache. Sonnet 5.5: US$ 2 de entrada, US$ 10 de saída e US$ 0,10 de leitura de cache | Tabela de preços da Anthropic |
| Licenças Claude Team (plano anual) | Premium a US$ 100 por assento por mês, para os engenheiros; Standard a US$ 20, para o negócio. As duas incluem o Claude Code | [claude.com/pricing](https://claude.com/pricing). O Enterprise exige no mínimo 20 assentos, por isso não serve para 9 pessoas |
| Custo médio do Claude Code (pela API) | ~US$ 13 por desenvolvedor por dia ativo; US$ 150–250 por mês | [Manage costs effectively](https://code.claude.com/docs/en/costs) |
| Code Review gerenciado | Cobrado por token, sem preço fixo por revisão. A média divulgada no lançamento é de **US$ 15–25 por revisão**, e esta análise usa US$ 20 | [Code Review costs](https://code.claude.com/docs/en/code-review-costs). O valor real de cada repositório aparece no painel do Code Review depois das primeiras revisões |
| Infraestrutura AWS | ~US$ 300–350 por mês por ambiente (us-east-1) | [Operação e custos](../../09-producao-aws/operacao-e-custos.md) |

### O que já foi medido no projeto

| Medida | Valor | Fonte |
|---|---|---|
| Esforço para construir o Agents OS | 1 engenheiro, cerca de 10 semanas (19/09 a 30/11/2026), com ~80 mil linhas em `backend/` e `demo/` | Histórico do git |
| Uso dos modelos no período | 1.109 turnos e ~202 milhões de tokens, em 25 dias de uso | Observability do projeto |
| Custo desse uso, pelo preço do Opus 5.5 | **≈ US$ 211**, ou seja, ~US$ 0,27 por pedido feito a um agente (a mediana é US$ 0,13) | Observability, com o preço da tabela acima |
| Runs da fábrica de software | 36 runs, 19 com sucesso | Observability |

Esse uso é o de **uma pessoa construindo a plataforma**, e serve como piso. O valor investido até aqui (~2,5 meses de 1 engenheiro, cerca de **R$ 56 mil**) já foi gasto e **não entra** na conta abaixo.

## 3. Custo de desenvolvimento

O Agents OS está construído, mas roda numa máquina local. Para o uso pela empresa, ele passa pelos 15 estágios do [plano de migração](../../09-producao-aws/plano-de-migracao.md), que incluem os três itens de segurança obrigatórios do [diagnóstico](../../09-producao-aws/diagnostico.md): autenticação nos hubs, autenticação no backend e acesso restrito às pastas.

| Estágio | O que entrega | Pessoa-semanas |
|---|---|---|
| 0 | Contas AWS, região, domínio e alertas de orçamento | 0,5 |
| 1 | Configuração em vez de endereços fixos | 1 |
| 2 | Imagens Docker com versões fixas | 1,5 |
| 3 | Autenticação (login e tokens de serviço) | 2 |
| 4 | Pastas de trabalho pelo GitHub (clone, branch e PR) | 2 |
| 5 | Anexos do Newio no S3 | 0,5 |
| 6 | Infraestrutura base (rede, banco, disco, cluster) | 1,5 |
| 7 | Backend, telas e login em staging | 1 |
| 8 | Primeiro agente na nuvem | 1 |
| 9 | Os demais agentes, os times e a fábrica | 1,5 |
| 10 | O worker do quadro de tarefas e o connector do Newio | 1 |
| 11 | Alarmes, backups e runbooks | 1 |
| 12 | CI/CD | 1 |
| 13 | Produção, com uma semana de observação | 1,5 |
| 14 | Endurecimento: um ambiente isolado por run, firewall, rotação de segredos e banco em duas zonas | 3 |
| | **Total** | **20** (faixa de 14 a 26) |

| Item | Base | Conta |
|---|---|---|
| Platform engineer | R$ 103,8 mil | 20 semanas × R$ 5,19 mil |
| Tech lead (revisão e decisões, 10%) | R$ 10,4 mil | 10% do tempo acima |
| AWS durante o projeto | R$ 4,9 mil | Staging por ~2,5 meses e produção por ~0,5 mês |
| Modelos e licença durante o projeto | R$ 4,6 mil | US$ 200 por mês por ~4,6 meses |
| **Total** | **R$ 124 mil** | Faixa: R$ 88 mil (14 semanas) a R$ 159 mil (26 semanas) |

## 4. Custo de implementação

É a adoção do AI-native SDLC, seguindo as ondas do [plano de adoção](../07-implantacao/plano-de-adocao.md): ondas 0 a 5 no portal piloto (**15 semanas**) e a expansão para os outros três portais (**3 × 2 semanas**), num total de **21 semanas**. Antes da onda 1, mede-se a linha de base por 4 a 6 semanas, a partir do histórico do git e dos PRs, com pouco esforço.

A implementação pode correr **em paralelo** com o desenvolvimento, porque as ondas 0 a 5 usam o Claude Code e o GitHub, e não dependem do Agents OS na nuvem. O projeto inteiro leva **de 5 a 6 meses**.

| Item | Base | Conta |
|---|---|---|
| Platform engineer (hooks, managed settings, CI/CD, evals, deploy) | R$ 54,5 mil | 50% × 21 semanas |
| Tech lead (CLAUDE.md, plan mode, revisão, critérios de saída) | R$ 27,3 mil | 25% × 21 semanas |
| Curva de aprendizado dos engenheiros, com o curso da Claude Academy (gratuito) incluído | R$ 43,6 mil | 4 engenheiros × 10% × 21 semanas |
| Tempo do negócio (intents, especificações, donos de política) | R$ 27,3 mil | 5 pessoas × 7,5% × 21 semanas |
| Licenças, modelos e AWS durante o piloto | R$ 27,3 mil | 50% do custo mensal enxuto (sem a operação) por 4,8 meses |
| **Total** | **R$ 180 mil** | Faixa: R$ 159 mil a R$ 201 mil, conforme a curva de aprendizado e o tempo do negócio (de −30% a +30%) |

**Atenção à capacidade:** durante esses meses, quase 2 dos 4 engenheiros ficam parcialmente dedicados ao projeto (1 no desenvolvimento, mais 50% e 25% na implementação). As entregas dos portais nesse período devem ser planejadas com isso em conta.

## 5. Custo mensal

Regime com todos os portais ativos, 4 engenheiros e 5 usuários de negócio. São duas configurações. A **completa** liga tudo o que o guia descreve no nível máximo. A **enxuta** usa as mesmas peças com as alavancas de custo que o próprio guia sugere.

| Item | Completa | Enxuta | O que muda |
|---|---|---|---|
| Licenças Claude Team (4 Premium + 5 Standard) | R$ 2,5 mil | R$ 2,5 mil | Nada |
| Modelos usados pelos agentes do Agents OS (fábrica, times, quadro de tarefas, Newio) | R$ 5,0 mil (US$ 250 por engenheiro) | R$ 3,0 mil (US$ 150 por engenheiro) | O Sonnet 5.5 nos papéis de rotina; o Opus 5.5 fica para o planejamento |
| Code Review gerenciado | R$ 8,0 mil (80 PRs × US$ 20) | R$ 2,3 mil | O Code Review roda só nos PRs de maior impacto (~25%), e os demais têm a revisão com `/code-review` ou no CI com o Sonnet (~US$ 1 por PR) |
| Evals contínuas (8 repositórios × 20 tarefas) | R$ 5,3 mil (toda noite, com o Opus) | R$ 1,0 mil (toda semana e a cada mudança de skill, com o Sonnet) | Frequência e modelo |
| Outros usos no CI (especificação a partir do intent, conformidade, triagem de falhas, loop de acompanhamento) | R$ 0,8 mil | R$ 0,5 mil | Modelo |
| AWS (produção + staging) | R$ 3,3 mil | R$ 2,0 mil | Staging desligado fora do horário e Savings Plans de 1 ano |
| Operação (platform engineer a 20%) | R$ 4,5 mil | R$ 4,5 mil | Nada |
| **Total** | **R$ 29,3 mil** | **R$ 15,8 mil** | |

O custo enxuto equivale a **cerca de 70% de um engenheiro por mês**. As três linhas que mais mudam a conta são o **Code Review**, as **evals** e o **modelo usado nos papéis de rotina**: juntas, elas explicam R$ 12,0 mil dos R$ 13,5 mil de diferença entre as duas configurações.

**Os limites de gasto já estão previstos no guia:** limite mensal no Code Review, chave própria com limite para o CI, limites no console de administração do Claude, alertas do AWS Budgets a 50%, 80% e 100%, e acompanhamento semanal pela Observability do próprio Agents OS.

**Opcional, fora dos totais:** o acesso dos agentes ao Figma depende do plano do Figma que libera o conector, a confirmar com o time de UX ([registro da ideia do Figma](registro-da-ideia-figma.md)).

## 6. Ganhos financeiros

### Capacidade de engenharia

A base é a capacidade da equipe: 4 engenheiros × R$ 22,5 mil = **R$ 90 mil por mês**. O ganho é a parte dessa capacidade que fica livre para mais entregas.

| Cenário | Ganho de capacidade | Valor mensal | Por que essa faixa |
|---|---|---|---|
| Conservador | 15% | R$ 13,5 mil | A equipe já usa IA na construção, então o ganho é sobre o que já existe |
| Base | 25% | R$ 22,5 mil | A metade do que os engenheiros da Anthropic relatam |
| Otimista | 40% | R$ 36,0 mil | Próximo ao relato da Anthropic, com sessões em paralelo e o ciclo inteiro com agentes |

**As referências não são diretamente comparáveis, e por isso a faixa é larga:**
- Os engenheiros da Anthropic **relatam** um ganho de 50% em produtividade, usando o Claude em 60% do trabalho ([How AI is transforming work at Anthropic](https://www.anthropic.com/research/how-ai-is-transforming-work-at-anthropic)). É um relato de percepção, de um grupo com acesso antecipado às ferramentas.
- Um estudo controlado do METR, com ferramentas do início de 2025, **mediu** desenvolvedores experientes 19% mais lentos com IA, embora eles próprios estimassem estar 20% mais rápidos ([METR, julho de 2025](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/)).

Por isso, o número que vale é o do piloto, medido contra a linha de base.

### Tempo do negócio

O registro do pedido e a especificação a partir do design do UX reduzem as reuniões de levantamento e a escrita de especificações. Para 5 pessoas × R$ 15 mil, o ganho é de 5%, 10% ou 15%, o que dá **R$ 3,8 mil, R$ 7,5 mil ou R$ 11,3 mil por mês**.

### Total

| | Conservador | Base | Otimista |
|---|---|---|---|
| Capacidade de engenharia | R$ 13,5 mil | R$ 22,5 mil | R$ 36,0 mil |
| Tempo do negócio | R$ 3,8 mil | R$ 7,5 mil | R$ 11,3 mil |
| **Ganho mensal** | **R$ 17,3 mil** | **R$ 30,0 mil** | **R$ 47,3 mil** |

### Ganhos que esta conta não inclui

Os ganhos abaixo podem ser maiores que os de cima, mas não há dado para estimá-los antes do piloto:

| Ganho | Como medir no piloto |
|---|---|
| **Mais pedidos de orçamento nos portais**, com lançamentos mais frequentes e o acompanhamento das páginas | Envios do formulário de orçamento antes e depois. Para valorar: cada 1% a mais nos pedidos vale R$ [a preencher: pedidos por mês × taxa de conversão × margem por pedido] |
| Menos retrabalho e menos entregas que voltam da revisão | Ciclos de retrabalho por PR |
| Menos falhas em produção e recuperação mais rápida | Métricas DORA ([papéis e métricas](../07-implantacao/papeis-e-metricas.md)) |
| Integração mais rápida de pessoas novas | Tempo até o primeiro PR |

## 7. Resultado

### Por configuração e cenário

| Configuração | Cenário | Ganho mensal | Custo mensal | Líquido mensal | Payback | ROI 24 meses | ROI 36 meses |
|---|---|---|---|---|---|---|---|
| Enxuta | Conservador | R$ 17,3 mil | R$ 15,8 mil | R$ 1,5 mil | não se paga | −88% | −82% |
| Enxuta | **Base** | **R$ 30,0 mil** | **R$ 15,8 mil** | **R$ 14,2 mil** | **~21 meses** | **+13%** | **+69%** |
| Enxuta | Otimista | R$ 47,3 mil | R$ 15,8 mil | R$ 31,5 mil | ~10 meses | +149% | +273% |
| Completa | Conservador | R$ 17,3 mil | R$ 29,3 mil | −R$ 12,0 mil | não se paga | — | — |
| Completa | Base | R$ 30,0 mil | R$ 29,3 mil | R$ 0,7 mil | não se paga | −94% | −91% |
| Completa | Otimista | R$ 47,3 mil | R$ 29,3 mil | R$ 18,0 mil | ~17 meses | +42% | +113% |

O investimento é de R$ 304 mil (base). O payback é contado a partir de todos os portais no ar, cerca de 6 meses depois do início. No cenário base enxuto, o projeto se paga por volta do **27º mês** depois do início.

### Sensibilidade: tamanho do time e custo por engenheiro

Configuração enxuta, cenário base, payback em meses:

| Engenheiros | R$ 20 mil | R$ 22,5 mil | R$ 25 mil |
|---|---|---|---|
| 3 | 36 | 29 | 25 |
| **4** | 26 | **21** | 18 |
| 5 | 20 | 17 | 14 |

O custo mensal tem uma parte fixa (AWS, operação, evals e CI). Por isso, **cada engenheiro a mais encurta o retorno**: em 5 engenheiros, a mesma plataforma se paga em cerca de 17 meses.

## 8. Só o AI-native SDLC, sem o Agents OS

O [playbook da Anthropic](https://claude.com/resources/articles/the-ai-native-sdlc-playbook) usa só produtos da Anthropic e o GitHub:
- o claude.ai com o conector do GitHub, para o intent;
- as skills, para as políticas e o spec;
- o Claude Code, com plan mode, CLAUDE.md, hooks, worktrees e subagentes;
- `claude -p` e o claude-code-action no CI, para as evals;
- o Code Review, para a revisão;
- os servidores MCP de deploy, as managed settings e o monitoramento por faixas.

Ele **não depende do Agents OS**, e o guia de implementação (`07-implantacao/`) também não. Este cenário retira tudo o que é do Agents OS e mantém as mesmas premissas e os mesmos ganhos.

O playbook não traz números de custo, de time ou de resultado. A única expectativa que ele dá é que a captura do intent caia "de semanas para horas". Os números abaixo saem das premissas da seção 2.

### O que sai e o que fica

| Item | Com o Agents OS | Só o AI-native SDLC |
|---|---|---|
| Desenvolvimento (a migração do Agents OS) | R$ 124 mil | **Sai** |
| Implementação: platform engineer, tech lead, curva de aprendizado e tempo do negócio | R$ 153 mil | **Fica igual** |
| Custos externos durante o piloto | R$ 27,3 mil | **R$ 15,5 mil**, sem a AWS e sem os modelos do Agents OS |
| Licenças Claude Team | R$ 2,5 mil por mês | **Fica igual.** O assento Premium cobre o uso do Claude Code pelos engenheiros |
| Modelos usados pelos agentes do Agents OS | R$ 3,0–5,0 mil por mês | **Sai** |
| Code Review, evals e outros usos no CI | iguais | **Ficam iguais** |
| AWS do Agents OS | R$ 2,0–3,3 mil por mês | **Sai.** Entram só os servidores MCP de deploy (uma Lambda ou uma task pequena no Fargate): ~R$ 0,2 mil por mês |
| Operação | 20% de um engenheiro | **10%:** plugins, skills, evals, o ajuste mensal do `REVIEW.md` e as managed settings |
| Ganhos | 15%, 25% ou 40% de capacidade, mais o tempo do negócio | **Iguais:** os benefícios do [registro da ideia](registro-da-ideia.md) não dependem do Agents OS |

### Custos

| | Completa | Enxuta |
|---|---|---|
| **Implementação** (21 semanas) | **R$ 168 mil** (faixa de R$ 147 a 189 mil) | igual |
| ... dos quais desembolso em dinheiro | ~R$ 15 mil | igual |
| Licenças Claude Team | R$ 2,5 mil | R$ 2,5 mil |
| Code Review | R$ 8,0 mil | R$ 2,3 mil |
| Evals contínuas | R$ 5,3 mil | R$ 1,0 mil |
| Outros usos no CI | R$ 0,8 mil | R$ 0,5 mil |
| Servidores MCP de deploy | R$ 0,3 mil | R$ 0,2 mil |
| Operação (10%) | R$ 2,3 mil | R$ 2,3 mil |
| **Custo mensal** | **R$ 19,0 mil** | **R$ 8,7 mil** |

Os totais vêm da conta sem arredondar, e por isso podem diferir em R$ 0,1 mil da soma das linhas.

### Resultado

| Configuração | Cenário | Ganho mensal | Custo mensal | Líquido mensal | Payback | ROI 12 meses | ROI 24 meses |
|---|---|---|---|---|---|---|---|
| Enxuta | Conservador | R$ 17,3 mil | R$ 8,7 mil | R$ 8,6 mil | ~20 meses | −39% | +23% |
| Enxuta | **Base** | **R$ 30,0 mil** | **R$ 8,7 mil** | **R$ 21,3 mil** | **~8 meses** | **+52%** | **+205%** |
| Enxuta | Otimista | R$ 47,3 mil | R$ 8,7 mil | R$ 38,6 mil | ~4 meses | +175% | +451% |
| Completa | Conservador | R$ 17,3 mil | R$ 19,0 mil | −R$ 1,8 mil | não se paga | — | — |
| Completa | Base | R$ 30,0 mil | R$ 19,0 mil | R$ 11,0 mil | ~15 meses | −22% | +57% |
| Completa | Otimista | R$ 47,3 mil | R$ 19,0 mil | R$ 28,2 mil | ~6 meses | +101% | +303% |

O payback é contado a partir do fim da implementação, cerca de 5 meses depois do início. Na configuração enxuta e no cenário base, com 3 engenheiros, o retorno vem em ~10 meses; com 5, em ~6,5 meses.

### O que o Agents OS precisa justificar

O Agents OS acrescenta ao AI-native SDLC:
- o quadro de tarefas que dispara a fábrica de software;
- os times de agentes;
- as conversas do Newio;
- a escolha entre vários agentes (Claude Code, Codex, OpenCode);
- a Observability de todos eles num só lugar.

Para isso, ele soma **R$ 136 mil** ao investimento e **~R$ 7,1 mil** ao custo mensal (configuração enxuta). Para empatar com o cenário só do SDLC em 24 meses, ele precisa gerar **cerca de R$ 12,7 mil por mês de ganho extra**: mais ~14 pontos de capacidade de engenharia, além do que o SDLC já entrega.

**Caminho sugerido:** implantar primeiro o AI-native SDLC, que se paga mais cedo. O Agents OS entra depois, se o piloto mostrar onde os modos dele somam a esse ganho.

## 9. O que pode mudar os números

| Ponto | Efeito | Como acompanhar |
|---|---|---|
| Uso dos modelos acima do previsto (Code Review, evals, times de agentes) | Os times de agentes usam cerca de 7× mais tokens que uma sessão comum | Limites de gasto em cada console e a Observability do Agents OS, com revisão semanal |
| A revisão das pessoas não acompanha o paralelismo | O ganho de capacidade fica abaixo do cenário | Aumentar as sessões só enquanto o tempo de revisão não piora |
| Curva de aprendizado mais longa | A implementação vai para a ponta alta da faixa | Os critérios de saída de cada onda |
| Cotação do dólar | R$ 5,50 em vez de R$ 5,00: +R$ 1,1 mil por mês na configuração enxuta | Revisar a cada trimestre |
| Capacidade liberada que não vira entrega | O ganho não aparece no resultado | Ler os indicadores em par: mais entregas e mais pedidos de orçamento |

## 10. Recomendação

1. **Aprovar o piloto na configuração enxuta.** No piloto, o custo externo é de cerca de R$ 6 mil por mês, e o resto é tempo das equipes.
2. **Ligar o Code Review com "Once after PR creation"** e um limite mensal desde o primeiro dia. Ao fim do primeiro mês, trocar os US$ 20 por revisão desta análise pelo valor real do painel.
3. **Medir a linha de base** antes da onda 1, e trocar as premissas da seção 2 pelos números do piloto na reunião de avaliação.
4. **Decidir a expansão com os números do piloto:** se o ganho medido ficar abaixo de ~15%, mantenha a configuração enxuta e revise o escopo antes de levar a todos os portais.

## 11. De onde vêm os números

- [Operação e custos](../../09-producao-aws/operacao-e-custos.md): AWS por ambiente e o preço do Opus.
- [Plano de migração](../../09-producao-aws/plano-de-migracao.md) e [diagnóstico](../../09-producao-aws/diagnostico.md): os estágios do desenvolvimento.
- [Plano de adoção](../07-implantacao/plano-de-adocao.md) e [papéis e métricas](../07-implantacao/papeis-e-metricas.md): as ondas, as durações, os papéis e os indicadores.
- [Revisão de PR](../05-deploy/revisao-de-pr.md) e [evals contínuas no CI](../04-test/evals-continuas-no-ci.md): os custos variáveis no CI.
- [Registro da ideia](registro-da-ideia.md) e [registro da ideia do Figma](registro-da-ideia-figma.md): o que se pede.
- [The AI-native SDLC playbook](https://claude.com/resources/articles/the-ai-native-sdlc-playbook), da Anthropic: as práticas de cada etapa. Ele não traz números de custo, de time ou de resultado.
- A Observability do projeto e o histórico do git: o uso e o esforço medidos.
- Preços: [claude.com/pricing](https://claude.com/pricing), [Manage costs effectively](https://code.claude.com/docs/en/costs) e [Code Review costs](https://code.claude.com/docs/en/code-review-costs).
