# Registro de ideia de projeto: AI-native SDLC com o Agents OS

| Campo | Valor |
|---|---|
| Iniciativa | AI-native SDLC: o ciclo de desenvolvimento dos portais com agentes de IA trabalhando junto com as nossas equipes |
| Plataforma | **Agents OS**, já construída |
| Alcance | Todos os portais: revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF |
| Autor | [a preencher] |
| Área | [a preencher] |
| Patrocinador sugerido | [a preencher] |
| Data | [a preencher] |
| Situação | Ideia com a plataforma construída. Pede a aprovação de um piloto |

## 1. Resumo

A inteligência artificial já ajuda muito na construção dos portais. Esta iniciativa propõe levar essa ajuda para **todas as etapas** do ciclo de desenvolvimento, com o **AI-native SDLC**: agentes de IA trabalhando junto com as nossas equipes. Os papéis ficam assim:
- o time de UX cria o design;
- a equipe de desenvolvimento conduz e orienta os agentes;
- as pessoas tomam todas as decisões que exigem julgamento.

A base é o guia *The AI-native SDLC playbook*, da Anthropic.

O **Agents OS** é a plataforma que reúne esses agentes, com cinco formas de trabalhar:
- a conversa direta com um agente;
- os times de agentes;
- uma "fábrica" de software com etapas e portões de qualidade;
- um quadro de tarefas que dispara o trabalho;
- conversas e grupos em que pessoas e agentes trabalham juntos.

## 2. A oportunidade

O ciclo de desenvolvimento de software (SDLC, *software development lifecycle*) é o caminho que leva uma ideia até a página no ar e acompanhada. Ele tem seis etapas:

**planejar → desenhar → construir → testar → publicar → acompanhar**

No processo convencional, cada etapa é conduzida por uma equipe, com conversas, documentos, conferências e aprovações. O AI-native SDLC acrescenta agentes a cada etapa, para o caminho inteiro acompanhar o ritmo que a IA já trouxe à construção. O guia da Anthropic descreve essa oportunidade: atualizar a forma de trabalhar em volta da construção, para aproveitar todo o potencial da IA.

## 3. A proposta

As seis etapas passam a contar com agentes, e as decisões continuam com as pessoas. O princípio do guia: **"as pessoas continuam responsáveis por toda decisão que exige julgamento"**.

| Etapa | Processo convencional | Processo com agentes |
|---|---|---|
| Planejar | O pedido é conversado em reuniões | Quem pediu conversa com o agente, e o pedido vira um registro claro |
| Desenhar | O UX cria o design, e um analista escreve a especificação | O UX cria o design, e o agente escreve a especificação a partir dele |
| Construir | A equipe constrói cada parte | A equipe orienta os agentes, que constroem seguindo um plano aprovado |
| Testar | A conferência acontece ao fim | O agente também confere durante a construção |
| Publicar | A revisão é feita pela equipe | Os agentes fazem uma primeira revisão, e a equipe decide |
| Acompanhar | A equipe acompanha os indicadores | Os agentes também acompanham e, quando algo muda, perguntam ao responsável se prefere manter, ajustar ou reverter |

## 4. O que já existe: o Agents OS

| Modo | Em linguagem simples | Exemplo nos portais |
|---|---|---|
| **Conversa com um agente** (Chat e Harness) | Como conversar com um especialista que trabalha dentro do portal e pede permissão antes de alterar. Há vários agentes à escolha (Claude Code, Codex, OpenCode) | Alteração de páginas: a classe de uso e os ambientes indicados nas páginas de **pisos laminados** |
| **Time de agentes** (Agents Teams) | Um coordenador divide o pedido em tarefas e as distribui entre agentes especialistas, várias ao mesmo tempo | Criação de galeria: banheiros, cozinhas e áreas externas prontos, com **louças, metais e revestimentos**. Um agente organiza as fotos no layout do UX e outro escreve as legendas |
| **Fábrica de software** (Software Factory) | Uma linha de montagem com receitas de trabalho (planejar a partir do design do UX, construir, testar, revisar, documentar) e portões de qualidade entre as etapas | Criação de features: os filtros por padrão, cor e espessura no catálogo de **chapas de MDF** |
| **Quadro de tarefas** (Kanban) | O pedido vira um cartão. Ao ir para "Em andamento", um agente escolhe a receita e a fábrica começa. No fim, o cartão vai para "Revisão", e uma pessoa decide | Criação de landing page: o lançamento de uma linha de **metais para cozinhas gourmet** |
| **Conversas e grupos com agentes** (Newio) | Um aplicativo de mensagens em que pessoas e agentes são participantes. Os agentes lembram do que foi combinado e pedem permissão ao dono antes de agir | Criação de formulário e de páginas: o formulário de orçamento de **todos os portais** e a página de uma coleção nova de **porcelanatos** |

A plataforma também **registra** cada tarefa: quem pediu, o que foi feito, o que cada agente usou e quem aprovou.

**O manual dos agentes.** As regras da empresa viram um manual que os agentes seguem sempre:
- a voz da marca;
- o padrão das páginas;
- o design system do UX;
- a forma de apresentar as especificações de cada segmento.

Cada regra tem um dono e vale em todos os portais.

**Os dados disponíveis para os agentes tirarem insights** ajudam a sugerir melhorias e a acompanhar os resultados de cada página.

## 5. Benefícios esperados

Os benefícios abaixo são **hipóteses a confirmar no piloto**. O guia da Anthropic não traz números de resultado, e este registro também não promete números.

- **Mais fluidez entre as etapas:** o pedido vira design, especificação, plano, entrega conferida e revisão num caminho contínuo.
- **Consistência em todos os portais:** as mesmas receitas, o mesmo manual dos agentes e o mesmo design system.
- **Rastreabilidade:** cada tarefa mostra quem pediu, o que foi feito e quem aprovou.
- **Decisões com base em dados:** o acompanhamento parte dos dados disponíveis para tirar insights, e a decisão é sempre do responsável.
- **O resultado para quem desenvolve:**

  | Processo convencional | Processo com agentes |
  |---|---|
  | Um engenheiro trabalha numa tarefa por vez, e uma parte importante do dia ou da semana vai para builds, testes e revisões. Dá para alternar entre tarefas enquanto espera, mas trocar de contexto exige esforço, e por isso poucas pessoas escolhem fazer isso | Um engenheiro conduz várias sessões do Claude ao mesmo tempo, cada uma na sua tarefa, num espaço de trabalho separado. Os trabalhos que se repetem viram ajudantes especializados, cada um com o seu contexto e as suas ferramentas. O trabalho do engenheiro passa a ser orquestrar e, com o tempo, construir e acompanhar ciclos de trabalho |

### Como medir no piloto

| Indicador | Como medir |
|---|---|
| Tempo do pedido à página no ar | Do cartão criado ao cartão aprovado na coluna "Revisão" |
| Entregas que voltam para ajuste | Quantas entregas voltam da revisão |
| Tarefas conduzidas em paralelo por engenheiro | Os registros das sessões |
| Qualidade | Entregas aprovadas sem mudança |
| Resultado das páginas | Visitas, uso dos filtros e da galeria, envios do formulário de orçamento, com os dados disponíveis para insights |
| Satisfação das equipes | Uma pesquisa curta antes e depois do piloto |

Os números do piloto são comparados com tarefas parecidas feitas no processo convencional.

## 6. Próximos passos e o que se pede

1. **Um piloto de 4 a 6 semanas** com uma equipe e um dos portais. [prazo a confirmar]
2. **O plano Claude Team ou Enterprise** e um orçamento de uso dos modelos durante o piloto. [valor a definir]
3. **Preparar o Agents OS para o piloto,** seguindo o plano de produção na nuvem (`docs/09-producao-aws/`).
4. **Um patrocinador** da iniciativa.
5. **Uma reunião de avaliação** no fim do piloto, com os indicadores da seção 5.

## 7. Referências

- *The AI-native SDLC playbook*, Claude Academy (Anthropic): https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction
- A documentação do Agents OS, na pasta `docs/` do repositório. Destaques:
  - `04-software-factory/adws.md`: as receitas;
  - `06-kanban/`: o quadro de tarefas;
  - `07-newio/`: as conversas com agentes;
  - `09-producao-aws/`: o caminho para a nuvem.
