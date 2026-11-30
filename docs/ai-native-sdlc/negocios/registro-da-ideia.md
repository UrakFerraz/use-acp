# Registro de ideia de projeto: AI-native SDLC nos portais da empresa

| Campo | Valor |
|---|---|
| Iniciativa | AI-native SDLC: criar e evoluir os nossos portais com agentes de inteligência artificial trabalhando junto com as nossas equipes |
| Base | O guia *The AI-native SDLC playbook*, da Anthropic, e o guia de implementação do time de tecnologia (`docs/ai-native-sdlc/`) |
| Alcance | Todos os portais da empresa: revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF |
| Autor | [a preencher] |
| Área | [a preencher] |
| Patrocinador sugerido | [a preencher] |
| Data | [a preencher] |
| Situação | Ideia com o guia de implementação pronto. Pede a aprovação de um piloto |

## 1. Resumo

A inteligência artificial já ajuda muito na construção dos portais. Esta iniciativa propõe levar essa ajuda para **todas as etapas** do ciclo de desenvolvimento, do pedido ao acompanhamento da página no ar, com o **AI-native SDLC**.

Os agentes de IA trabalham junto com as nossas equipes:
- o time de UX cria o design;
- a equipe de desenvolvimento conduz e orienta os agentes;
- as pessoas continuam tomando todas as decisões que exigem julgamento.

O guia de implementação já está pronto, com o plano em ondas, os papéis e os indicadores. O próximo passo é um **piloto num dos portais**.

## 2. A oportunidade

Todo portal passa pelas mesmas seis etapas:

**planejar → desenhar → construir → testar → publicar → acompanhar**

No processo convencional, cada etapa é conduzida por uma equipe, com reuniões, documentos, conferências e aprovações. O AI-native SDLC acrescenta agentes a cada etapa, para que o caminho inteiro acompanhe o ritmo que a IA já trouxe à construção.

Um exemplo do nosso dia a dia: um ciclo de lançamentos nos portais envolve várias entregas:
- a landing page de uma linha nova de metais para cozinhas gourmet;
- a página de uma coleção de porcelanatos;
- o catálogo de chapas de MDF com filtros;
- a galeria de banheiros e áreas externas prontos;
- o formulário de orçamento;
- a atualização das páginas de produto.

Com agentes, essas entregas podem andar em paralelo e de forma mais fluida. O guia da Anthropic descreve essa oportunidade: atualizar a forma de trabalhar em volta da construção, para aproveitar todo o potencial da IA.

## 3. A proposta

As seis etapas passam a contar com agentes, e as decisões continuam com as pessoas. O princípio do guia: **"as pessoas continuam responsáveis por toda decisão que exige julgamento"**.

Cada etapa deixa um **registro**: o pedido, o design e a especificação, o plano, a entrega conferida, a revisão e a publicação. O registro aceito de uma etapa leva à seguinte. A sequência desses registros mostra, a qualquer momento, **quem pediu o quê, o que foi feito e quem aprovou**.

## 4. Como funciona

Os exemplos são tarefas da rotina dos portais:
- **criação de páginas:** a página de uma coleção de porcelanatos (revestimentos cerâmicos);
- **alteração de páginas:** a classe de uso e os ambientes nas páginas de pisos laminados;
- **criação de features:** os filtros por padrão, cor e espessura no catálogo de chapas de MDF;
- **criação de landing pages:** o lançamento de uma linha de metais para cozinhas gourmet (louças e metais);
- **criação de formulários:** o pedido de orçamento, em todos os portais;
- **criação de galerias:** a galeria de banheiros, cozinhas e áreas externas prontos.

| Etapa | O que o negócio faz | O que o agente faz | Quem aprova |
|---|---|---|---|
| **Planejar** | Descreve o pedido com as próprias palavras, por exemplo a landing page da linha de metais | Faz as perguntas de um analista e escreve o registro do pedido. Também sugere pedidos a partir dos dados disponíveis para tirar insights, como as buscas por "MDF branco 18 mm", que sugerem filtros por cor e espessura | O product owner |
| **Desenhar** | O **time de UX cria o design**, e o product owner revisa | Escreve a especificação seguindo o design do UX e as regras da empresa, por exemplo o formulário de orçamento com os campos do design. Quando duas regras não combinam, mostra a situação e sugere um caminho | O product owner, com o time de UX e os donos de cada regra |
| **Construir** | Acompanha o andamento | Escreve um plano e constrói depois de aprovado: os campos no painel de conteúdo, o catálogo de chapas de MDF e os filtros | O engenheiro, e o líder técnico nas mudanças maiores |
| **Testar** | Recebe a entrega já conferida | Confere o próprio trabalho. Por exemplo, cada filtro mostra só os produtos certos, e a galeria fica igual ao design do UX | A prova vai anexada à entrega |
| **Publicar** | A pessoa responsável libera a publicação | Faz uma primeira revisão de cada mudança, atende aos ajustes pedidos pela equipe e confere a entrega num portal de teste | Um engenheiro da equipe aprova a mudança, e a pessoa responsável libera |
| **Acompanhar** | Decide o que fazer quando um indicador merece atenção | Acompanha os indicadores com os dados disponíveis para tirar insights. Quando algo muda, explica o que viu e pergunta ao responsável se prefere **manter, ajustar ou reverter**, e segue a decisão | O responsável pela página |

**O manual dos agentes.** As regras da empresa viram um manual que os agentes seguem sempre:
- a voz da marca;
- o padrão das páginas;
- o design system do UX;
- a forma de apresentar as especificações técnicas de cada segmento: revestimentos, pisos laminados, louças e metais, e chapas de MDF.

Cada regra tem um dono, é escrita uma vez e vale em todos os portais ao mesmo tempo.

**Os dados disponíveis para os agentes tirarem insights.** Os agentes usam os dados de uso dos portais para sugerir melhorias e para conferir se uma mudança teve o resultado esperado. São dados como:
- as páginas mais visitadas;
- as buscas;
- os filtros usados;
- as galerias mais vistas;
- os envios do formulário de orçamento.

## 5. O que já existe

- **O guia de implementação para o time de tecnologia** (`docs/ai-native-sdlc/`). Ele cobre:
  - as seis etapas, com os modelos de registro e as configurações prontas para adaptar aos nossos portais;
  - o plano de adoção em ondas;
  - os papéis de cada pessoa;
  - o painel de indicadores.
- **O material para o time de negócios** (`docs/ai-native-sdlc/negocios/`): a explicação em linguagem simples, com os exemplos dos vários segmentos, e os textos para gerar a apresentação e o vídeo no NotebookLM.

## 6. Benefícios esperados

Os benefícios abaixo são **hipóteses a confirmar no piloto**. O guia da Anthropic não traz números de resultado, e este registro também não promete números.

- **Mais fluidez entre as etapas:** o pedido vira design, especificação, plano, entrega conferida e revisão num caminho contínuo.
- **Consistência em todos os portais:** o mesmo manual dos agentes e o mesmo design system.
- **Rastreabilidade:** cada mudança mostra quem pediu, o que foi feito e quem aprovou.
- **Decisões com base em dados:** as sugestões e o acompanhamento partem dos dados disponíveis para tirar insights.
- **Lançamentos mais frequentes:** linhas e coleções novas, páginas, galerias e formulários chegam aos portais mais cedo.
- **O resultado para quem desenvolve:**

  | Processo convencional | Processo com agentes |
  |---|---|
  | Um engenheiro trabalha numa tarefa por vez, e uma parte importante do dia ou da semana vai para builds, testes e revisões. Dá para alternar entre tarefas enquanto espera, mas trocar de contexto exige esforço, e por isso poucas pessoas escolhem fazer isso | Um engenheiro conduz várias sessões do Claude ao mesmo tempo, cada uma na sua tarefa, num espaço de trabalho separado. Os trabalhos que se repetem viram ajudantes especializados, cada um com o seu contexto e as suas ferramentas. O trabalho do engenheiro passa a ser orquestrar e, com o tempo, construir e acompanhar ciclos de trabalho |

## 7. Como medir no piloto

Antes do piloto, medimos por algumas semanas como o trabalho flui no processo convencional, para ter com o que comparar. Os indicadores são lidos **em par**: o que buscamos é publicar com mais fluidez **e** com as páginas trazendo mais pedidos de orçamento.

| Indicador | O que mostra | De onde vem |
|---|---|---|
| Tempo do pedido à página no ar | A fluidez do caminho | Os registros do processo |
| Quantas vezes uma entrega volta para ajuste | A clareza do design, da especificação e do plano | Os registros do processo |
| Tempo até a primeira revisão | A agilidade da revisão | Os registros do processo |
| Frequência de publicações | O ritmo de evolução dos portais | Os registros de publicação |
| Tarefas conduzidas em paralelo por engenheiro | O ganho de quem desenvolve | Os registros das sessões |
| Resultado das páginas | Visitas, uso dos filtros e da galeria, cliques em "onde comprar", envios do formulário de orçamento | Os dados disponíveis para insights |

## 8. Como vamos implantar

1. **Medir o "antes"** no portal escolhido para o piloto.
2. **Rodar o piloto em ondas,** com uma equipe pequena:
   1. a base: os agentes conhecem o portal, trabalham com plano aprovado e conferem o próprio trabalho;
   2. o manual dos agentes e os pedidos registrados;
   3. as especificações a partir do design do UX, e as várias sessões em paralelo;
   4. a primeira revisão pelos agentes e a publicação com aprovação da equipe;
   5. o acompanhamento com os dados disponíveis para insights, e com a decisão do responsável.
3. **Levar a todos os portais,** aproveitando o manual dos agentes, os modelos de registro e a forma de trabalhar do piloto.

Cada onda termina quando entrega o que prometeu e quando o indicador dela já está sendo medido.

## 9. O que se pede

1. **A aprovação de um piloto** num dos portais, com uma equipe pequena. [prazo a confirmar]
2. **O plano Claude Team ou Enterprise** para os participantes do piloto: o product owner, o time de UX, a equipe de desenvolvimento e as pessoas do marketing que vão fazer pedidos.
3. **Um orçamento de uso dos modelos de IA** durante o piloto. [valor a definir]
4. **Um patrocinador** da iniciativa.
5. **Acesso aos dados de uso disponíveis** do portal piloto, para os agentes tirarem insights.
6. **Uma reunião de avaliação** no fim do piloto, com os indicadores da seção 7.

## 10. Referências

- *The AI-native SDLC playbook*, da Anthropic:
  - artigo: https://claude.com/resources/articles/the-ai-native-sdlc-playbook
  - curso na Claude Academy: https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction
- O guia de implementação para o time de tecnologia: [`docs/ai-native-sdlc/`](../README.md).
- A explicação para o time de negócios: [implementacao-ai-native-sdlc.md](implementacao-ai-native-sdlc.md).
