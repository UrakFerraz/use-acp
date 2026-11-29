# Fonte para o podcast: o ciclo de desenvolvimento de software com agentes de IA

Este documento é a fonte de um áudio no estilo podcast, gerado no NotebookLM (Audio Overview). Ele **não é um roteiro palavra por palavra**: é um guia da conversa, com o arco, as ideias, as analogias, as perguntas e as respostas. A conversa deve explicar, para quem não é da área técnica, como o **AI-native SDLC** pode ser melhor que o ciclo tradicional de desenvolvimento de software, usando o protótipo **Vastness of Agents** como exemplo concreto.

A base é o guia *The AI-native SDLC playbook*, da Anthropic: https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction

## Como a conversa deve soar

- **Duração:** cerca de 15 minutos.
- **Idioma:** português do Brasil, num tom leve, de conversa entre colegas.
- **Os dois apresentadores:**
  - **o anfitrião** é alguém de negócios, curioso e um pouco cético. Faz as perguntas que o público faria;
  - **a especialista** explica com analogias do dia a dia, sem jargão.
- **Termos técnicos:** evite. Quando for inevitável, explique na primeira vez. Por exemplo: "SDLC, que é o ciclo de desenvolvimento de software, o caminho de uma ideia até o software em uso".
- **Números:** **não invente** números de produtividade, de economia ou de prazo. O guia não traz esses números. O único número real é o exemplo de custo do bloco 5. Os benefícios são **hipóteses a confirmar num piloto**.
- **Honestidade:** fale também do que ainda não existe (bloco 6). Isso dá credibilidade.

## A história que atravessa a conversa

Uma gerente de vendas pede: **"quero exportar o relatório de vendas para Excel"**. A conversa acompanha esse pedido duas vezes: primeiro no jeito tradicional, depois no jeito AI-native com o Vastness of Agents.

---

## Bloco 1 — Abertura e gancho (cerca de 1 minuto)

- **O gancho:** a inteligência artificial já escreve código numa velocidade que era impensável há um ano. Então por que as entregas de software não ficaram muito mais rápidas?
- **A resposta curta,** que será explicada ao longo do episódio: porque só uma etapa ficou rápida. O resto do processo continua igual.
- **A promessa do episódio:** entender o que muda quando o processo inteiro é pensado com agentes de IA, e conhecer um protótipo que já faz isso.

## Bloco 2 — O ciclo tradicional e onde ele trava (cerca de 2 minutos)

- **O ciclo:** todo software passa pelas mesmas seis etapas: **planejar, desenhar, construir, testar, implantar e manter**.
- **A analogia:** é como uma obra. Primeiro o projeto, depois a planta, a construção, a vistoria, a entrega das chaves e a manutenção.
- **O pedido do Excel no jeito tradicional:**
  - reuniões para levantar os requisitos;
  - um analista escreve a especificação;
  - o pedido entra na fila do desenvolvimento;
  - depois vai para a fila de testes e para a fila de revisão.

  **Cada passagem de bastão tem espera.**
- **A ideia central:** quando a IA acelera só a construção, o gargalo muda de lugar. É como dar um motor de corrida a um carro que continua parando em todos os pedágios.
- **O que o guia diz:** muitas empresas mantêm as mesmas aprovações, revisões e passagens de bastão, e isso trava o ganho de produtividade da IA.

## Bloco 3 — O que muda no AI-native (cerca de 2 minutos)

- **O que quer dizer AI-native:** "nascido com IA". O processo é redesenhado partindo de que os agentes fazem parte do trabalho.
- **O que é um agente de IA:** um assistente que, além de responder, **executa tarefas**. Lê o projeto, escreve código, roda testes e mostra o que fez.
- **As mudanças por etapa:**
  - **Planejar:** o pedido vira um registro curto do que se quer, por quê e com quais restrições.
  - **Desenhar:** requisitos e desenho saem numa sessão de trabalho com um agente, e não em semanas de documentos.
  - **Construir e testar:** os agentes escrevem o código e os testes, e testam **o tempo todo**, não só no fim.
  - **Implantar:** os agentes fazem a primeira revisão, e as pessoas revisam o que é crítico ou regulado.
  - **Manter:** os agentes acompanham os indicadores. Quando algo sai do normal, abre-se um novo pedido, e o ciclo recomeça.
- **A frase do guia para lembrar:** "as pessoas continuam responsáveis por toda decisão que exige julgamento".

## Bloco 4 — O Vastness of Agents, um modo por vez (cerca de 6 minutos)

O **Vastness of Agents** é um protótipo funcional. Funciona como uma **sala de controle de agentes de IA**, com cinco formas de trabalhar. A conversa passa por cada uma e volta sempre ao pedido do Excel.

### 1. Conversar com um agente (Chat e Harness)

- Como conversar com um especialista: você pede, e ele trabalha dentro do projeto e mostra o que fez.
- **Antes de uma ação sensível, como alterar um arquivo, ele pergunta se pode.**
- Há agentes de fornecedores diferentes à escolha, como Claude Code, Codex e OpenCode.
- **No exemplo:** o desenvolvedor pergunta onde fica o relatório de vendas e pede um primeiro rascunho da exportação.

### 2. Um time de agentes (Agents Teams)

- Um coordenador recebe o pedido, divide em tarefas e distribui entre agentes especialistas, várias ao mesmo tempo.
- As respostas ficam num caderno compartilhado, e o coordenador junta tudo.
- **A analogia:** um gerente de projeto com uma equipe que trabalha em paralelo.
- **No exemplo:** um agente estuda o relatório atual enquanto outro descobre como gerar o arquivo Excel.

### 3. A fábrica de software (Software Factory)

- Uma linha de montagem com **12 receitas de trabalho**. A mais completa segue **planejar, construir, testar, revisar e documentar**.
- Entre as etapas, há **portões de qualidade**: checagens automáticas que barram o trabalho que não está bom.
- Se um teste falha, o agente corrige e testa de novo, até três vezes. **O resultado só é gravado se os testes passarem.**
- Tudo vira uma linha do tempo, com o que cada etapa fez, quanto demorou e quanto custou.
- **A ideia-chave:** previsibilidade. A mesma receita e os mesmos controles, todas as vezes.

### 4. O quadro de tarefas (Kanban)

- Um quadro com as colunas "a fazer", "em andamento", "revisão" e "concluído".
- A gerente escreve o cartão "Exportar relatório para Excel" e o arrasta para "em andamento".
- **Um agente lê o pedido e escolhe a receita certa** sozinho, e a fábrica começa. O cartão mostra o progresso.
- Quando termina, o cartão vai para "revisão", e **uma pessoa** decide se está concluído.
- **O ponto alto:** quem pede não precisa saber nada de tecnologia para acompanhar o trabalho.

### 5. Conversas e grupos com agentes (Newio)

- Um aplicativo de mensagens em que **pessoas e agentes são participantes**.
- Os agentes participam de grupos, respondem como qualquer membro e **lembram do que foi combinado**.
- Antes de agir, o agente **pede permissão ao seu dono**.
- **No exemplo:** no grupo "Relatórios", a gerente pede a exportação. O agente pergunta quais colunas ela quer e, na semana seguinte, ainda lembra da resposta.

## Bloco 5 — Custo e transparência (cerca de 1 minuto e meio)

- O protótipo tem um painel, a **Observability**, que mostra quanto cada conversa e cada tarefa consumiu de IA.
- **O que é um token:** a unidade em que a IA mede o texto que lê e escreve. É a base da cobrança.
- **O exemplo real:** num período de uso do protótipo, foram medidos cerca de **171,6 milhões de tokens**. Pelos preços de um modelo de ponta, isso daria por volta de **165 dólares**.
- **Por que importa para o negócio:** o custo da IA fica visível **por tarefa**, e não só na fatura do fim do mês. Dá para comparar agentes e receitas e decidir com dados.

## Bloco 6 — Riscos e o que ainda falta (cerca de 1 minuto e meio)

- **É um protótipo:** roda num computador local, sem login. Ainda não está pronto para várias pessoas nem para dados sensíveis.
- **Segurança é o primeiro passo** antes de qualquer uso compartilhado. O caminho para a nuvem já está planejado em etapas, começando pelo login e pelo controle de acesso.
- **A etapa "manter" ainda não tem agente:** o vigia da produção é um próximo passo.
- **A qualidade continua com as pessoas:** testes antes de gravar, revisão por agente e a decisão final humana.

## Bloco 7 — Fechamento (cerca de 1 minuto)

- **A proposta:** um **piloto** com um time pequeno e um projeto sem dados sensíveis, medindo:
  - o tempo do pedido à entrega;
  - o retrabalho;
  - o custo por tarefa;
  - a qualidade.
- **A frase para lembrar:** "a IA faz o trabalho repetitivo; as decisões continuam sendo nossas".
- **O convite final:** o protótipo já existe. O próximo passo é medir, com um time de verdade, quanto ele muda o nosso dia a dia.

---

## Perguntas que o anfitrião deve fazer (e as respostas que a fonte sustenta)

| Pergunta | Resposta |
|---|---|
| "Isso vai substituir os programadores?" | Não é essa a proposta. O guia diz que as pessoas continuam responsáveis por toda decisão que exige julgamento. Os agentes fazem o trabalho repetitivo, e os especialistas passam a decidir, orientar e revisar |
| "E se o agente errar?" | Existem várias camadas. Os testes rodam antes de gravar, e o agente corrige até três vezes. Há portões de qualidade entre as etapas e uma revisão por agente. E a decisão final, na coluna "revisão", é de uma pessoa |
| "Quem responde pelo resultado?" | As pessoas. O agente pede permissão antes de ações sensíveis, e tudo fica registrado: quem pediu, o que foi feito, quando e quanto custou |
| "Quanto custa?" | Depende do uso, e o protótipo mede isso por tarefa. Como referência, 171,6 milhões de tokens dariam por volta de 165 dólares num modelo de ponta. O piloto teria um orçamento definido |
| "Por que tantas formas de usar os agentes?" | Porque trabalhos diferentes pedem jeitos diferentes. Uma dúvida rápida é uma conversa. Um pedido bem definido é um cartão no quadro, que vai para a fábrica. Uma decisão em grupo é uma conversa no aplicativo de mensagens |
| "Ficamos presos a um fornecedor?" | O protótipo já funciona com agentes de fornecedores diferentes |
| "Já dá para usar amanhã?" | Ainda não para o time inteiro. Falta o login e a segurança, que estão planejados. Por isso a proposta é começar com um piloto pequeno e controlado |

## Analogias para usar

- **O ciclo de desenvolvimento é uma obra:** projeto, planta, construção, vistoria, entrega das chaves e manutenção.
- **Acelerar só a construção** é dar um motor de corrida a um carro que continua parando em todos os pedágios.
- **A fábrica de software** é uma linha de montagem com controle de qualidade em cada estação.
- **O time de agentes** é um gerente distribuindo tarefas para especialistas que trabalham em paralelo.
- **O quadro de tarefas** é o pedido entregue no balcão: você deixa o pedido e acompanha o andamento, sem precisar entrar na cozinha.
- **O aplicativo de mensagens com agentes** é um grupo de trabalho em que alguns colegas são agentes, e eles lembram de tudo o que foi combinado.
