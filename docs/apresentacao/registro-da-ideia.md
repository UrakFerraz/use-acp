# Registro de ideia de projeto: AI-native SDLC com o Vastness of Agents

| Campo | Valor |
|---|---|
| Iniciativa | AI-native SDLC: o ciclo de desenvolvimento de software com agentes de IA |
| Prova de conceito | **Vastness of Agents**, um protótipo funcional já construído |
| Autor | [a preencher] |
| Área | [a preencher] |
| Patrocinador sugerido | [a preencher] |
| Data | [a preencher] |
| Situação | Ideia com protótipo. Pede aprovação para um piloto |

## 1. Resumo

A inteligência artificial já escreve código numa velocidade que era impensável há um ano. Ainda assim, as entregas de software não ficaram tão mais rápidas, porque **o processo em volta do código continua o mesmo**:
- os requisitos ainda são levantados em reuniões;
- as especificações ainda são escritas à mão;
- os testes ainda acontecem só no fim;
- a revisão ainda é feita linha por linha.

Esta iniciativa propõe adotar o **AI-native SDLC**, que leva agentes de IA para **todas as etapas** do ciclo de desenvolvimento. As pessoas continuam decidindo onde há julgamento. A base é o guia *The AI-native SDLC playbook*, da Anthropic.

O **Vastness of Agents** é um protótipo já em funcionamento que mostra cinco formas de trabalhar com agentes: conversa direta, times de agentes, uma "fábrica" de software com etapas e controles de qualidade, um quadro de tarefas que dispara o trabalho sozinho, e conversas e grupos em que pessoas e agentes trabalham juntos. Ele também **mede o custo** de cada tarefa.

## 2. O problema

O ciclo de desenvolvimento de software (SDLC, *software development lifecycle*) é o caminho que leva uma ideia até o software em uso. Quase toda empresa segue as mesmas seis etapas:

**planejar → desenhar → construir → testar → implantar → manter**

No modelo tradicional, cada etapa depende de pessoas passando o trabalho para outras pessoas: comitês, aprovações, especificações, filas de teste e de revisão. Quando a IA acelera só a etapa de "construir", o resto do processo vira o gargalo. Segundo o guia, muitas empresas mantêm os mesmos portões de aprovação, as mesmas revisões e as mesmas passagens de bastão, e é isso que **trava o ganho de produtividade** das ferramentas de IA.

## 3. A proposta

Redesenhar cada etapa para que os agentes façam o trabalho repetitivo e as pessoas fiquem com as decisões. O princípio central do guia é: **"as pessoas continuam responsáveis por toda decisão que exige julgamento"**.

Na prática:
- **Planejar:** o pedido vira um registro curto e versionado do que se quer, por quê e com quais restrições. O guia chama esse registro de `intent.md`.
- **Desenhar:** requisitos e desenho saem numa única sessão de trabalho com um agente, e não em semanas de documentos.
- **Construir:** os agentes escrevem o código e os testes seguindo as regras do time, que ficam registradas para eles.
- **Testar:** o teste acontece **durante** a construção, e não só no fim.
- **Implantar:** agentes fazem a primeira revisão. As pessoas revisam o que é crítico ou regulado e aprovam a entrega.
- **Manter:** as métricas de produção são acompanhadas. Quando saem do normal, abre-se um novo pedido, e o ciclo recomeça.

## 4. O que já existe: o Vastness of Agents

Um protótipo funcional, rodando hoje num computador local, com cinco modos de uso:

| Modo | Em linguagem simples | Etapas que cobre |
|---|---|---|
| **Conversa com um agente** (Chat e Harness) | Como conversar com um especialista: você pede, ele faz dentro do projeto e mostra o que fez. Há vários agentes de mercado à escolha (Claude Code, Codex, OpenCode). Antes de ações sensíveis, ele pede permissão | Construir, tirar dúvidas |
| **Time de agentes** (Agents Teams) | Um coordenador recebe o pedido, divide em tarefas e as distribui entre agentes especialistas, várias ao mesmo tempo | Desenhar, construir em paralelo |
| **Fábrica de software** (Software Factory) | Uma linha de montagem com 12 "receitas" de trabalho. Cada receita é uma sequência de etapas: planejar, construir, testar, revisar, documentar. Entre as etapas há **portões de qualidade**, e o resultado só é gravado se os testes passarem | Do desenhar ao implantar |
| **Quadro de tarefas** (Kanban) | Você escreve um cartão com o pedido e o arrasta para "Em andamento". Um agente escolhe a receita certa e a fábrica começa. Quando termina, o cartão vai para "Revisão", e **uma pessoa** decide se está pronto | Planejar, acompanhar, aprovar |
| **Conversas e grupos com agentes** (Newio) | Um aplicativo de mensagens em que pessoas e agentes são participantes. Os agentes respondem nos grupos, lembram do que foi combinado e pedem permissão ao dono antes de agir | Planejar, coordenar, acompanhar |

Além dos modos, a **Observability** mostra quanto cada conversa e cada tarefa consumiu, em volume de texto processado pelos modelos (tokens) e em dinheiro. Assim, o custo da IA fica visível desde o primeiro dia.

## 5. Como cada etapa fica

| Etapa | Hoje (tradicional) | AI-native (o guia) | Onde o Vastness of Agents já ajuda |
|---|---|---|---|
| Planejar | Requisitos em comitês e oficinas | Um agente reúne as necessidades num registro curto do que se quer | Cartão no quadro de tarefas; grupos de conversa com agentes que lembram das decisões |
| Desenhar | Analistas escrevem especificações | Requisitos e desenho numa sessão com o agente | Etapa de planejamento da fábrica, que gera uma especificação; time de agentes discutindo |
| Construir | Código e testes à mão | Código e testes gerados, com as regras do time registradas | Conversa com o agente; time de agentes; etapa de construção da fábrica |
| Testar | Testes num portão, no fim | Testes contínuos | Etapa de testes da fábrica, que corrige e testa de novo, até 3 vezes |
| Implantar | Pessoas revisam cada linha | Agentes revisam primeiro e as pessoas aprovam o que é crítico | Etapa de revisão por agente; a coluna "Revisão" do quadro, decidida por uma pessoa; pedidos de permissão aprovados por pessoas |
| Manter | Pessoas vigiam a produção | Agentes vigiam métricas e abrem novos pedidos | Medição de custo e uso. **O vigia da produção ainda não existe**: é um próximo passo |

## 6. Benefícios esperados

Os benefícios abaixo são **hipóteses a confirmar no piloto**. O guia não traz números de resultado, e este documento também não promete números.

- **Menos espera entre as etapas:** o pedido vira especificação, código e testes numa mesma corrida, sem filas entre áreas.
- **Consistência:** as receitas da fábrica seguem sempre os mesmos passos e os mesmos controles de qualidade.
- **Rastreabilidade:** cada tarefa deixa um histórico de quem fez o quê, quando e quanto custou.
- **Custo visível:** o gasto com IA é medido por tarefa, e não só na fatura do mês.
- **Pessoas no que importa:** os especialistas deixam de fazer o trabalho repetitivo e passam a decidir e revisar.

### Como medir no piloto

| Indicador | Como medir |
|---|---|
| Tempo do pedido à entrega | Do cartão criado ao cartão aprovado na coluna "Revisão" |
| Retrabalho | Quantas entregas voltam da revisão para correção |
| Custo por tarefa | Já medido pela Observability do protótipo |
| Qualidade | Entregas aprovadas sem mudança; defeitos encontrados depois |
| Satisfação do time | Uma pesquisa curta antes e depois do piloto |

Os números do piloto devem ser comparados com tarefas parecidas feitas do jeito tradicional.

## 7. Estado atual e limites

- **É um protótipo local:** roda num computador, sem login. Não está pronto para uso por várias pessoas nem para dados sensíveis.
- **A etapa "Manter"** ainda não tem um agente vigiando a produção.
- **O caminho para a nuvem** já está desenhado em estágios, com arquitetura, custo estimado e plano (`docs/09-producao-aws/`). O primeiro trabalho desse plano é a segurança.

## 8. Riscos e controles

| Risco | Controle |
|---|---|
| **Segurança:** hoje o protótipo não tem autenticação, e um agente pode agir dentro do projeto | Antes de qualquer uso compartilhado: login, acesso restrito às pastas de trabalho e aprovação humana para ações sensíveis, como mostra o plano de produção |
| **Custo dos modelos de IA** | Medição por tarefa, limites de gasto nos fornecedores e orçamento definido para o piloto |
| **Qualidade do que a IA entrega** | Portões de qualidade, testes antes de gravar, revisão por agente e a decisão final por uma pessoa |
| **Dados sensíveis e código regulado** | Revisão humana obrigatória nesses casos, como recomenda o guia. O piloto usa só um repositório sem dados sensíveis |
| **Dependência de fornecedores** | O protótipo já funciona com agentes de fornecedores diferentes |

## 9. Próximos passos e o que se pede

1. **Um piloto de 4 a 6 semanas** com um time pequeno e um repositório sem dados sensíveis. [prazo a confirmar]
2. **Chaves de API e um orçamento** para os modelos de IA durante o piloto. [valor a definir]
3. **Aprovação para preparar o protótipo** para uso compartilhado. Os primeiros estágios do plano de produção mudam só o código e não têm custo de nuvem.
4. **Uma reunião de avaliação** no fim do piloto, com os indicadores da seção 6.

## 10. Referências

- *The AI-native SDLC playbook*, Claude Academy (Anthropic): https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction
- A documentação técnica do Vastness of Agents, na pasta `docs/` do repositório. Destaques:
  - `04-software-factory/adws.md`: as 12 receitas;
  - `06-kanban/`: o quadro de tarefas;
  - `07-newio/`: as conversas com agentes;
  - `09-producao-aws/`: o caminho para a produção.
