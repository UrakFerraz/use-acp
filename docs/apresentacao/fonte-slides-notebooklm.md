# Fonte para a apresentação: o ciclo de desenvolvimento de software com agentes de IA

Este documento é a fonte de uma apresentação gerada no NotebookLM. Ele explica, para quem não é da área técnica, como o **AI-native SDLC** amplia o processo convencional de desenvolvimento de software, usando como exemplo o **Agents OS**, uma plataforma que reúne agentes de IA trabalhando junto com as nossas equipes. A base é o guia *The AI-native SDLC playbook*, da Anthropic (https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction).

## Instruções para a apresentação

- **Público:** o time de negócios de uma empresa com portais de revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF. É um público sem conhecimento técnico, então use linguagem do dia a dia e explique qualquer termo técnico na primeira vez.
- **Idioma:** português do Brasil.
- **Tamanho:** cerca de 12 slides, seguindo a ordem abaixo.
- **Cada slide:** um título curto, de 3 a 4 tópicos, uma frase de apoio para quem apresenta e uma sugestão de imagem.
- **Tom:** cordial e conservador nas comparações.
  - Não use palavras negativas para descrever o trabalho das equipes nem o processo convencional.
  - Não diminua o trabalho da equipe de desenvolvimento: ela conduz, orienta, revisa e decide.
  - Diga "processo convencional", nunca "processo antigo" ou "tradicional".
- **Conteúdo:**
  - **O que não citar:** riscos, limitações, pontos de atenção, dados pessoais, custos e nomes de ferramentas de dados (diga "dados disponíveis para os agentes tirarem insights"). Diga "todos os portais", sem quantidade.
  - **O design** é sempre criado pelo time de UX.
  - **Depois da publicação,** nada é revertido sem a decisão do responsável.
  - **Números:** não invente números de resultado, economia ou prazo.
- **Exemplos:** distribua as tarefas entre os vários segmentos dos portais, sem se limitar a um só.

## Glossário sem jargão

| Termo | O que quer dizer |
|---|---|
| **Software** | Os sistemas e portais que a empresa usa |
| **SDLC** | *Software development lifecycle*, o ciclo de desenvolvimento de software: o caminho de uma ideia até a página no ar e acompanhada |
| **Processo convencional** | A forma como as equipes conduzem hoje cada etapa |
| **AI-native** | "Nascido com IA": o processo é pensado partindo de que agentes de IA fazem parte do time |
| **Agente de IA** | Um assistente de IA que, além de responder, **executa tarefas**: prepara a página, confere se ela funciona e mostra o que fez |
| **Subagente** | Um ajudante especializado, que o agente chama para uma tarefa que se repete, como conferir uma entrega |
| **Espaço de trabalho separado** | Onde cada tarefa acontece, sem misturar com as outras |
| **Design** | O layout e as telas, criados pelo time de UX |
| **Receita de trabalho (ADW)** | Uma sequência fixa de etapas que os agentes seguem, como "planejar, construir, testar, revisar e documentar" |
| **Portão de qualidade** | Uma conferência automática entre as etapas |
| **Revisão** | A leitura de uma mudança antes de ela ir para o portal |

## O ciclo de lançamentos que atravessa a apresentação

Ao longo da apresentação, acompanhamos um ciclo de lançamentos nos portais. Cada modo do Agents OS cuida de uma tarefa:

| Modo | Tarefa | Portal |
|---|---|---|
| **Conversa com um agente** | Alteração de páginas: incluir a classe de uso e os ambientes indicados nas páginas de pisos laminados | Pisos laminados |
| **Time de agentes** | Criação de galeria: banheiros, cozinhas e áreas externas prontos | Louças e metais, e revestimentos |
| **Fábrica de software** | Criação de features: os filtros por padrão, cor e espessura no catálogo de chapas | Chapas de MDF |
| **Quadro de tarefas** | Criação de landing page: o lançamento de uma linha de metais para cozinhas gourmet | Louças e metais |
| **Conversas e grupos** | Criação de formulário e de páginas: o formulário de orçamento e a página de uma coleção nova de porcelanatos | Todos os portais, e revestimentos cerâmicos |

---

## Slide 1 — Do pedido à página no ar, com agentes de IA

- Agentes de IA trabalhando junto com as nossas equipes
- O que é o **AI-native SDLC** e o que ele acrescenta ao processo convencional
- O **Agents OS**: uma plataforma que mostra isso funcionando

*Para quem apresenta:* "Hoje vamos falar de **como o trabalho flui** do pedido até a página no ar, em todos os portais."

*Imagem:* um caminho que vai de um balão de ideia até páginas de portais com revestimentos, pisos, metais e chapas.

## Slide 2 — A oportunidade

- A IA já ajuda muito na construção dos portais
- O AI-native SDLC leva essa ajuda para **todas as etapas**, do pedido ao acompanhamento
- As equipes seguem conduzindo e decidindo, com agentes ao lado delas

*Para quem apresenta:* "A ideia é ampliar o que as equipes já fazem bem, com agentes em cada etapa."

*Imagem:* uma equipe ao redor de uma mesa, com pequenos assistentes ajudando em cada etapa.

## Slide 3 — O ciclo de desenvolvimento em seis etapas

- **Planejar:** o que vamos fazer e por quê
- **Desenhar:** como vai ficar, com o design do time de UX
- **Construir** e **testar:** fazer e conferir
- **Publicar** e **acompanhar:** pôr no ar e cuidar depois

*Para quem apresenta:* "É como a obra de uma loja: o pedido, o projeto, a obra, a vistoria, a entrega das chaves e a manutenção."

*Imagem:* seis etapas em círculo, cada uma com um ícone de obra.

## Slide 4 — Processo convencional e processo com agentes

| Etapa | Processo convencional | Processo com agentes |
|---|---|---|
| Planejar | O pedido é conversado em reuniões | Quem pediu conversa com o agente, e o pedido vira um registro claro |
| Desenhar | O UX cria o design, e um analista escreve a especificação | O UX cria o design, e o agente escreve a especificação a partir dele |
| Construir | A equipe constrói cada parte | A equipe orienta os agentes, que constroem seguindo um plano aprovado |
| Testar | A conferência acontece ao fim | O agente também confere durante a construção |
| Publicar | A revisão é feita pela equipe | Os agentes fazem uma primeira revisão, e a equipe decide |
| Acompanhar | A equipe acompanha os indicadores | Os agentes também acompanham e consultam o responsável |

*Para quem apresenta:* "O princípio que não muda: **as decisões continuam sendo nossas.**"

*Imagem:* duas colunas lado a lado, com as mesmas etapas e assistentes na segunda.

## Slide 5 — Conheça o Agents OS

- Uma **plataforma** que reúne vários agentes de IA numa só tela
- **Cinco formas** de trabalhar com agentes, para tipos diferentes de tarefa
- Funciona com agentes de **fornecedores diferentes**
- **Registra** cada tarefa: quem pediu, o que foi feito e quem aprovou

*Para quem apresenta:* "Pense numa sala de controle em que cada tarefa encontra o jeito certo de trabalhar com os agentes."

*Imagem:* uma sala de controle com cinco telas, uma para cada modo.

## Slide 6 — Modo 1: conversar com um agente

- Você conversa com um agente como conversaria com um especialista
- Ele trabalha **dentro do portal**, mostra o que fez e **pede permissão** antes de alterar
- Vários agentes à escolha (Claude Code, Codex, OpenCode)

*No exemplo:* um engenheiro pede ao agente para incluir a classe de uso e os ambientes indicados (sala, quarto, escritório) em todas as páginas de **pisos laminados**.

*Imagem:* uma conversa de chat com o balão "Posso alterar estas páginas? [Permitir]".

## Slide 7 — Modo 2: um time de agentes

- Um **coordenador** recebe o pedido e divide em tarefas
- Cada tarefa vai para um **agente especialista**, várias ao mesmo tempo
- O coordenador junta tudo e entrega

*No exemplo:* a **galeria de banheiros, cozinhas e áreas externas**. Um agente organiza as fotos no layout criado pelo UX, enquanto outro escreve as legendas no tom da marca.

*Imagem:* um coordenador distribuindo tarefas para dois especialistas.

## Slide 8 — Modo 3: a fábrica de software

- Uma **linha de montagem** com receitas de trabalho
- A receita completa: **planejar a partir do design do UX → construir → testar → revisar → documentar**
- **Portões de qualidade** entre as etapas, e cada etapa registrada numa linha do tempo

*No exemplo:* os **filtros por padrão, cor e espessura** no catálogo de **chapas de MDF**. A fábrica confere que cada filtro mostra só as chapas certas antes de entregar.

*Para quem apresenta:* "É a parte que dá **previsibilidade**: a mesma receita, os mesmos cuidados, todas as vezes."

*Imagem:* uma esteira com estações e uma luz verde em cada portão.

## Slide 9 — Modo 4: o quadro de tarefas

- Colunas: **A fazer → Em andamento → Revisão → Concluído**
- Você escreve o pedido num cartão e o arrasta para "Em andamento"
- **Um agente escolhe a receita certa**, e a fábrica começa
- No fim, o cartão vai para "Revisão", e **uma pessoa decide**

*No exemplo:* o cartão "Landing page da linha de metais para cozinhas gourmet" anda sozinho até a revisão, seguindo o design do UX.

*Imagem:* um quadro com quatro colunas e um cartão sendo arrastado.

## Slide 10 — Modo 5: conversas e grupos com agentes

- Um **aplicativo de mensagens** em que pessoas e agentes são participantes
- Conversas diretas, **grupos** e sessões de trabalho focadas
- Os agentes **lembram** do que foi combinado e pedem permissão ao dono antes de agir

*No exemplo:* no grupo "Lançamentos", o marketing, o UX e os agentes combinam o **formulário de orçamento** (tipo de produto, ambiente e quantidade) e a **página da coleção nova de porcelanatos**. Na semana seguinte, o agente lembra do que foi decidido.

*Imagem:* um grupo de mensagens com pessoas e agentes.

## Slide 11 — O que muda para quem desenvolve

- **No processo convencional:** um engenheiro trabalha numa tarefa por vez, e uma parte importante do dia vai para builds, testes e revisões
- **Com agentes:** o mesmo engenheiro conduz várias sessões ao mesmo tempo, cada uma num espaço de trabalho separado
- Os trabalhos que se repetem viram **subagentes**, ajudantes especializados
- O engenheiro passa a **orquestrar** o trabalho

*No exemplo:* um engenheiro conduz, em paralelo, a galeria, os filtros de MDF e a alteração das páginas de pisos laminados.

*Imagem:* um engenheiro diante de várias telas, cada uma com uma sessão.

## Slide 12 — Acompanhamento e transparência

- Cada tarefa fica **registrada**: quem pediu, o que foi feito, o que cada agente usou e quem aprovou
- Depois da publicação, os agentes acompanham os indicadores com os **dados disponíveis para tirarem insights**
- Quando algo muda, o agente explica o que viu e **pergunta ao responsável**: manter, ajustar ou reverter
- O **manual dos agentes** (a voz da marca, o padrão das páginas e o design system do UX) vale em **todos os portais**

*Para quem apresenta:* "Os agentes trazem os fatos. **As decisões continuam sendo nossas.**"

*Imagem:* um painel com os indicadores e uma mensagem com três botões: manter, ajustar, reverter.

## Slide 13 — Próximos passos

- **Piloto:** uma equipe e um dos portais
- **O que medir:** o tempo do pedido à página no ar, as entregas que voltam para ajuste, as tarefas conduzidas em paralelo e o resultado das páginas
- **O que pedimos:** a aprovação do piloto e um patrocinador

*Para quem apresenta:* "O próximo passo é medir, com uma equipe de verdade, o que isso acrescenta ao nosso dia a dia."

*Imagem:* uma linha do tempo com "plataforma ✓", "piloto", "avaliação" e "todos os portais".
