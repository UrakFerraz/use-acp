# Fonte para a apresentação: o ciclo de desenvolvimento de software com agentes de IA

Este documento é a fonte de uma apresentação gerada no NotebookLM. Ele explica, para quem não é da área técnica, como o **AI-native SDLC** pode ser melhor que o ciclo tradicional de desenvolvimento de software, usando como exemplo o protótipo **Vastness of Agents**. A base é o guia *The AI-native SDLC playbook*, da Anthropic (https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction).

## Instruções para a apresentação

- **Público:** o time de negócios, sem conhecimento técnico. Use linguagem do dia a dia e explique qualquer termo técnico na primeira vez.
- **Idioma:** português do Brasil.
- **Tamanho:** cerca de 12 slides, seguindo a ordem abaixo.
- **Cada slide:** um título curto, de 3 a 4 tópicos, uma frase de apoio para quem apresenta e uma sugestão de imagem.
- **Números:** não invente números de produtividade, de economia ou de prazo. O único número real é o exemplo de custo do slide 11. Os benefícios são hipóteses a confirmar num piloto.
- **Fio condutor:** use em vários slides o mesmo exemplo de pedido, "adicionar a exportação para Excel no relatório de vendas".

## Glossário sem jargão

| Termo | O que quer dizer |
|---|---|
| **Software** | Os sistemas e aplicativos que a empresa usa ou vende |
| **SDLC** | *Software development lifecycle*, o ciclo de desenvolvimento de software: o caminho de uma ideia até o software em uso |
| **AI-native** | "Nascido com IA": o processo é redesenhado partindo de que agentes de IA fazem parte do trabalho |
| **Agente de IA** | Um assistente de IA que, além de responder, **executa tarefas**: lê o projeto, escreve código, roda testes, e mostra o que fez |
| **Receita de trabalho (ADW)** | Uma sequência fixa de etapas que um ou mais agentes seguem, como "planejar, construir e testar" |
| **Portão de qualidade** | Uma checagem automática entre as etapas: se não passar, o trabalho não segue |
| **Teste** | Um programa que confere se o software faz o que deveria |
| **Token** | A unidade em que os modelos de IA medem o texto que leem e escrevem. É a base da cobrança |
| **Revisão** | A conferência de uma mudança antes de ela entrar no software |

## O exemplo que atravessa a apresentação

Uma gerente de vendas pede: "quero exportar o relatório de vendas para Excel".

- **No jeito tradicional,** o pedido passa por reuniões de requisitos, uma especificação escrita por um analista, a fila de desenvolvimento, a fila de testes e a fila de revisão. Cada passagem de bastão tem espera.
- **No jeito AI-native,** com o Vastness of Agents:
  1. o pedido vira um cartão no quadro de tarefas;
  2. um agente escolhe a receita certa;
  3. a fábrica planeja, constrói e testa;
  4. o resultado chega à coluna "Revisão";
  5. uma pessoa decide se está pronto.

---

## Slide 1 — Do pedido ao software: desenvolvendo com agentes de IA

- Como a IA está mudando a forma de criar software
- O que é o **AI-native SDLC** e por que ele importa para o negócio
- O **Vastness of Agents**: um protótipo que já mostra isso funcionando

*Para quem apresenta:* "Hoje vamos falar menos de tecnologia e mais de **como o trabalho flui** do pedido até a entrega."

*Imagem:* um caminho que vai de um balão de ideia até um aplicativo pronto, com pequenos robôs ajudando no percurso.

## Slide 2 — O problema: a IA ficou rápida, o processo não

- A IA já escreve código numa velocidade **impensável há um ano**
- Mas o processo em volta continua o mesmo: reuniões, documentos, filas de teste e de revisão
- Acelerar só a construção **move o gargalo** para as outras etapas
- Resultado: o ganho de produtividade da IA fica travado

*Para quem apresenta:* "É como dar um motor de corrida a um carro que continua parando em todo pedágio."

*Imagem:* um carro de corrida parado numa fila de pedágios.

## Slide 3 — O ciclo de desenvolvimento em seis etapas

- **Planejar:** o que vamos fazer e por quê
- **Desenhar:** como vai funcionar
- **Construir** e **testar:** fazer e conferir
- **Implantar** e **manter:** entregar e cuidar depois

*Para quem apresenta:* "É como uma obra: o projeto, a planta, a construção, a vistoria, a entrega das chaves e a manutenção."

*Imagem:* seis etapas em círculo, cada uma com um ícone de obra.

## Slide 4 — Tradicional × AI-native

| Etapa | Tradicional | AI-native |
|---|---|---|
| Planejar | Comitês e oficinas | Um agente reúne as necessidades num registro curto |
| Desenhar | Analistas escrevem especificações | Uma sessão de trabalho com um agente |
| Construir | Tudo à mão | Agentes escrevem código e testes |
| Testar | No fim, num portão | O tempo todo |
| Implantar | Pessoas revisam cada linha | Agentes revisam primeiro; pessoas aprovam o que é crítico |
| Manter | Pessoas vigiam | Agentes vigiam e abrem novos pedidos |

*Para quem apresenta:* "O princípio que não muda: **as pessoas continuam responsáveis por toda decisão que exige julgamento.**"

*Imagem:* duas colunas lado a lado, uma com pilhas de papel e outra com um fluxo contínuo.

## Slide 5 — Conheça o Vastness of Agents

- Um **protótipo funcional** que reúne vários agentes de IA numa só tela
- **Cinco formas** de trabalhar com agentes, para tipos diferentes de trabalho
- Funciona com agentes de **fornecedores diferentes**
- **Mede o custo** de cada tarefa

*Para quem apresenta:* "Pense numa sala de controle em que você escolhe como quer trabalhar com os agentes."

*Imagem:* uma sala de controle com cinco telas, uma para cada modo.

## Slide 6 — Modo 1: conversar com um agente (Chat e Harness)

- Você conversa com um agente como conversaria com um especialista
- Ele trabalha **dentro do projeto**: lê, altera e mostra o que fez
- **Antes de ações sensíveis, pede sua permissão**
- Vários agentes de mercado à escolha (Claude Code, Codex, OpenCode)

*Etapas:* construir e tirar dúvidas.

*No exemplo:* um desenvolvedor pergunta "onde fica o relatório de vendas?" e pede um primeiro rascunho da exportação.

*Imagem:* uma conversa de chat com um balão "Posso alterar este arquivo? [Permitir] [Negar]".

## Slide 7 — Modo 2: um time de agentes (Agents Teams)

- Um **coordenador** recebe o pedido e divide em tarefas
- Cada tarefa vai para um **agente especialista**, várias ao mesmo tempo
- As respostas ficam registradas num caderno compartilhado
- O coordenador junta tudo e responde

*Etapas:* desenhar e construir em paralelo.

*No exemplo:* um agente estuda o relatório atual enquanto outro avalia como gerar o arquivo Excel.

*Imagem:* um gerente distribuindo tarefas para três especialistas.

## Slide 8 — Modo 3: a fábrica de software (Software Factory)

- Uma **linha de montagem** com 12 receitas de trabalho
- Uma receita completa: **planejar → construir → testar → revisar → documentar**
- **Portões de qualidade** entre as etapas
- Se o teste falha, o agente corrige e testa de novo, até 3 vezes. **Só grava o resultado se os testes passarem**
- Cada etapa fica registrada numa linha do tempo, com duração e custo

*Etapas:* do desenhar ao implantar.

*Para quem apresenta:* "É a parte que dá **previsibilidade**: a mesma receita, os mesmos controles, todas as vezes."

*Imagem:* uma esteira de fábrica com estações e uma luz verde ou vermelha em cada portão.

## Slide 9 — Modo 4: o quadro de tarefas (Kanban)

- Colunas: **A fazer → Em andamento → Revisão → Concluído** (na tela, em inglês: Backlog, In Progress, Review e Done)
- Você escreve o pedido num cartão e o arrasta para "Em andamento"
- **Um agente escolhe a receita certa** e a fábrica começa sozinha
- O cartão mostra o progresso e, no fim, vai para "Revisão": **uma pessoa decide** se está concluído

*Etapas:* planejar, acompanhar e aprovar. O cartão faz o papel do "registro do que se quer" que o guia recomenda.

*No exemplo:* a gerente de vendas acompanha o cartão "Exportar relatório para Excel" andando sozinho até a revisão.

*Imagem:* um quadro com quatro colunas e um cartão sendo arrastado.

## Slide 10 — Modo 5: conversas e grupos com agentes (Newio)

- Um **aplicativo de mensagens** em que pessoas e agentes são participantes
- Conversas diretas, **grupos** e sessões de trabalho focadas
- Os agentes **lembram** do que foi combinado e respondem no grupo como qualquer membro
- Antes de agir, o agente **pede permissão ao dono**

*Etapas:* planejar, coordenar e acompanhar.

*No exemplo:* no grupo "Relatórios", a gerente pede a exportação; o agente responde, pergunta o formato e lembra da resposta na semana seguinte.

*Imagem:* um grupo de mensagens com pessoas e agentes misturados.

## Slide 11 — Transparência e custo (Observability)

- Cada conversa e cada tarefa mostra **quanto consumiu** de IA, em tokens e em dinheiro
- Dá para comparar agentes, modelos e receitas
- **Exemplo real:** num período de uso do protótipo, foram medidos cerca de **171,6 milhões de tokens**. Pelos preços de um modelo de ponta, isso daria por volta de **US$ 165**
- O custo da IA fica visível **por tarefa**, e não só na fatura do mês

*Imagem:* um painel com gráficos de consumo e um valor em dólares em destaque.

## Slide 12 — As pessoas continuam no controle

- Os agentes **pedem permissão** antes de ações sensíveis
- A **revisão final** é de uma pessoa: a coluna "Revisão" do quadro
- O código **crítico ou regulado** continua revisado por pessoas
- Tudo fica **registrado**: quem fez, o quê, quando e quanto custou

*Para quem apresenta:* "A IA faz o trabalho repetitivo. **As decisões continuam sendo nossas.**"

*Imagem:* uma pessoa com um carimbo de "aprovado" ao lado de um robô.

## Slide 13 — Próximos passos

- **Piloto:** um time pequeno e um projeto sem dados sensíveis
- **O que medir:** tempo do pedido à entrega, retrabalho, custo por tarefa e qualidade
- **Antes do uso compartilhado:** login e segurança, já planejados num caminho para a nuvem em etapas
- **O que pedimos:** aprovação do piloto, orçamento para os modelos de IA e um patrocinador

*Para quem apresenta:* "O protótipo já existe. O próximo passo é medir, com um time de verdade, quanto ele muda o nosso dia a dia."

*Imagem:* uma linha do tempo com "protótipo ✓", "piloto", "avaliação" e "uso pelo time".

---

## O que ainda não existe (para responder com honestidade)

- O protótipo roda num computador local, **sem login**. Ainda não está pronto para várias pessoas nem para dados sensíveis.
- A etapa **"Manter"** ainda não tem um agente vigiando o software em produção.
- A abertura automática de pedidos de revisão no repositório de código faz parte do plano para a nuvem, ainda não do protótipo.
