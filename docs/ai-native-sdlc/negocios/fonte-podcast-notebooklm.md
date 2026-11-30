# Fonte para o podcast: como vamos implementar o AI-native SDLC nos nossos portais

Este documento é a fonte de um áudio no estilo podcast, gerado no NotebookLM (Audio Overview). Ele **não é um roteiro palavra por palavra**: é um guia da conversa, com o arco, as ideias, as analogias e as perguntas com as respostas.

A conversa explica, para quem não é da área técnica, como o **AI-native SDLC** amplia o processo convencional de desenvolvimento dos nossos portais, com agentes de IA trabalhando junto com as nossas equipes. Os fatos vêm de `implementacao-ai-native-sdlc.md`, a fonte principal deste notebook.

A base é o guia *The AI-native SDLC playbook*, da Anthropic: https://claude.com/resources/articles/the-ai-native-sdlc-playbook

## Como a conversa deve soar

- **Duração:** cerca de 15 minutos.
- **Idioma:** português do Brasil, num tom leve e cordial, de conversa entre colegas.
- **Público:** o time de negócios de uma empresa com portais de revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF.
- **Os dois apresentadores:**
  - **o anfitrião** é alguém de negócios, curioso, que faz as perguntas que o público faria;
  - **a especialista** explica com analogias do dia a dia, sem jargão.
- **Tom das comparações:**
  - conservador e respeitoso;
  - nenhuma palavra negativa sobre as equipes ou o processo convencional;
  - a equipe de desenvolvimento sempre valorizada, porque ela conduz, orienta, revisa e decide;
  - diga "processo convencional", nunca "processo antigo" ou "tradicional".
- **Conteúdo:**
  - **O que não citar:** riscos, limitações, pontos de atenção, dados pessoais, custos e nomes de ferramentas de dados (diga "dados disponíveis para os agentes tirarem insights"). Diga "todos os portais", sem quantidade.
  - **O design** é sempre criado pelo time de UX.
  - **Depois da publicação,** nada é revertido sem a decisão do responsável.
  - **Números:** não invente números de resultado, economia ou prazo. Os números saem do piloto.
- **Termos técnicos:** quando forem inevitáveis, explique na primeira vez.

## O ciclo de lançamentos que atravessa a conversa

A conversa acompanha seis tarefas da rotina dos portais, cada uma num segmento:
- **revestimentos cerâmicos:** a página de uma coleção nova de porcelanatos (criação de página);
- **pisos laminados:** a classe de uso e os ambientes indicados (sala, quarto, escritório) nas páginas que já existem (alteração de páginas);
- **chapas de MDF:** os filtros por padrão, cor e espessura no catálogo (criação de feature);
- **louças e metais:** a landing page de lançamento de uma linha de metais para cozinhas gourmet (criação de landing page);
- **todos os portais:** o formulário de pedido de orçamento, com o tipo de produto, o ambiente e a quantidade (criação de formulário);
- **louças e metais, e revestimentos:** a galeria de banheiros, cozinhas e áreas externas prontos (criação de galeria).

---

## Bloco 1 — Abertura (cerca de 1 minuto)

- **O gancho:** a IA já ajuda muito na construção dos portais. O que acontece quando essa ajuda chega a todas as etapas, do pedido até a página no ar e acompanhada?
- **A promessa do episódio:** entender o AI-native SDLC, acompanhar seis tarefas reais dos nossos portais e saber como vamos começar.

## Bloco 2 — O ciclo e a oportunidade (cerca de 2 minutos)

- **SDLC:** a sigla em inglês de "ciclo de desenvolvimento de software". São as seis etapas por que todo portal passa: **planejar, desenhar, construir, testar, publicar e acompanhar**.
- **A analogia:** é como a obra de uma loja.
  - Planejar: o cliente explica o que precisa.
  - Desenhar: o arquiteto faz o projeto.
  - Construir: a obra.
  - Testar: a vistoria.
  - Publicar: a entrega das chaves.
  - Acompanhar: a manutenção.
- **AI-native:** "nascido com IA". O caminho é pensado partindo do princípio de que os agentes fazem parte do time.
- **Agente de IA:** um assistente que, além de responder, executa tarefas. Ele prepara a página, confere se ela funciona e mostra o que fez.
- **A oportunidade:** levar a ajuda da IA para as outras etapas, para que o caminho inteiro acompanhe o ritmo que ela já trouxe à construção.

## Bloco 3 — Processo convencional e processo com agentes (cerca de 2 minutos)

- **Etapa por etapa, em termos neutros:**
  - **Planejar:** no processo convencional, o pedido é conversado em reuniões e registrado numa lista. Com agentes, quem teve a ideia conversa com o agente, e o pedido vira um registro claro, nas palavras dessa pessoa.
  - **Desenhar:** nos dois, o **time de UX cria o design**. Com agentes, o agente escreve a especificação seguindo esse design e as regras da empresa.
  - **Construir:** a equipe de desenvolvimento orienta os agentes, que constroem seguindo um plano aprovado.
  - **Testar:** o agente também confere durante a construção, e a entrega já chega conferida.
  - **Publicar:** os agentes fazem uma primeira revisão, e a equipe decide.
  - **Acompanhar:** os agentes também acompanham os indicadores e avisam o responsável, para ele decidir.
- **A cadeia de registros:** cada etapa termina deixando um registro, e a seguinte começa lendo esse registro. É como o **caderno de obra**: quem pediu o quê, o que foi feito e quem aprovou fica guardado, na ordem.
- **O princípio que não muda:** "as pessoas continuam responsáveis por toda decisão que exige julgamento". **As decisões continuam sendo nossas.**

## Bloco 4 — As seis etapas com os nossos exemplos (cerca de 5 minutos)

### Planejar: a landing page da linha de metais

- O marketing conta ao agente que vai lançar uma linha de metais para cozinhas gourmet: torneiras, misturadores e cubas.
- O agente faz as perguntas que um analista faria: quais produtos entram, qual é a chamada principal e como saber se a página cumpriu o objetivo.
- O **registro de intenção** sai pronto, e o marketing confirma. O product owner aprova.
- **Os dados ajudam a planejar:** com os dados disponíveis para tirarem insights, os agentes podem sugerir pedidos. Por exemplo, as buscas por "MDF branco 18 mm" cresceram, e eles sugerem filtros por cor e espessura no catálogo de chapas. O product owner decide.

### Desenhar: o formulário de orçamento

- O **time de UX desenha** o formulário, usado em todos os portais, com o tipo de produto, o ambiente e a quantidade.
- O agente escreve a **especificação** a partir desse design, com os requisitos numerados: os campos na ordem do design; a quantidade em metros quadrados para revestimentos e pisos, e em unidades para louças, metais e chapas; e a mensagem de confirmação no tom da marca.
- Quando duas regras não combinam, o agente mostra a situação e sugere um caminho. O padrão das páginas pede um prazo de retorno, e a marca prefere não prometer prazos. O agente sugere "nossa equipe retorna o quanto antes", e o time de marca aprova.

### Construir: o catálogo de chapas de MDF e a coleção de porcelanatos

- Antes de construir, o agente escreve um **plano**: os campos novos no painel de conteúdo (padrão, cor e espessura), a lista do catálogo seguindo o design do UX e, por fim, os filtros.
- O engenheiro aprova o plano, e o líder técnico também, nas mudanças maiores.
- A página da coleção nova de porcelanatos segue o mesmo caminho, com o formato, o acabamento e os ambientes indicados.

### Testar: os filtros e a galeria

- O agente confere o próprio trabalho antes de entregar. O filtro "madeirado" mostra só as chapas madeiradas, o filtro "18 mm" só as dessa espessura, e a combinação dos dois só as que atendem aos dois.
- Na galeria de banheiros, cozinhas e áreas externas, o agente abre a página, tira uma foto da tela e compara com o design do UX. Se algo estiver diferente, ajusta e confere de novo.
- A prova da conferência vai junto com a entrega.

### Publicar: as páginas de pisos laminados

- A revisão do agente confirma que a classe de uso e os ambientes indicados aparecem em todas as páginas, com os ícones do design.
- Um engenheiro da equipe aprova. A mudança passa pelo **portal de teste**, uma cópia do portal, e a pessoa responsável libera a publicação.

### Acompanhar: de volta à landing page de metais

- Os agentes acompanham as visitas, os cliques nos filtros e em "onde comprar", os envios do formulário de orçamento e o funcionamento das páginas.
- Depois de uma atualização, os cliques em "encontrar uma revenda" ficam abaixo do normal. O agente escreve para a responsável: a atualização mudou o botão de lugar, e as opções são **manter** e acompanhar mais alguns dias, **ajustar** o botão para a posição do design original, ou **reverter**.
- A responsável escolhe ajustar, e o pedido segue o mesmo caminho de qualquer outro. **A decisão é da pessoa.**

## Bloco 5 — O que muda para quem desenvolve (cerca de 2 minutos)

- **No processo convencional:** um engenheiro trabalha numa tarefa por vez, e uma parte importante do dia ou da semana vai para builds, testes e revisões. Dá para alternar entre tarefas enquanto espera, mas trocar de contexto exige esforço, e por isso poucas pessoas escolhem fazer isso.
- **Com agentes:** o engenheiro conduz várias sessões ao mesmo tempo, cada uma na sua tarefa, num espaço de trabalho separado. Os trabalhos que se repetem viram **subagentes**, ajudantes especializados. O trabalho do engenheiro passa a ser **orquestrar** e, com o tempo, construir e acompanhar ciclos de trabalho.
- **No exemplo:** o mesmo engenheiro conduz, em paralelo, a galeria de ambientes, o formulário de orçamento e a alteração das páginas de pisos laminados. Um subagente confere cada entrega antes de ela voltar ao engenheiro.

## Bloco 6 — O manual dos agentes (cerca de 1 minuto e meio)

- As regras de como fazemos as coisas viram um **manual que os agentes seguem sempre**:
  - a voz da marca;
  - o padrão das páginas;
  - o design system do UX;
  - a forma de apresentar as especificações de cada segmento, como o formato dos revestimentos, a classe de uso dos pisos laminados, a vazão dos metais e a espessura das chapas de MDF.
- **Cada regra tem um dono,** como o time de marca, de produto ou de UX. Quando a regra muda, o dono aprova, e os agentes de **todos os portais** passam a seguir a regra nova ao mesmo tempo.
- **Os dados completam o manual:** os dados disponíveis para os agentes tirarem insights mostram o que funciona, e os agentes os usam para sugerir melhorias e conferir resultados.

## Bloco 7 — Implantação e fechamento (cerca de 1 minuto e meio)

- **Como vamos implantar:**
  - medir o "antes", por algumas semanas, no processo convencional;
  - começar por um portal piloto, com uma equipe pequena e entregas toda semana;
  - avançar em ondas, da base até o acompanhamento;
  - levar para todos os portais o que o piloto construiu.
- **Como saberemos que deu certo:** comparar com o "antes" o tempo do pedido à página no ar, as entregas que voltam para ajuste, o tempo até a primeira revisão, a frequência de publicações, as tarefas conduzidas em paralelo e o resultado das páginas. Os indicadores são lidos em par: publicar com mais fluidez **e** com as páginas trazendo mais pedidos de orçamento. Os números saem do piloto.
- **A frase para lembrar:** "as decisões continuam sendo nossas".

---

## Perguntas que o anfitrião deve fazer (e as respostas que a fonte sustenta)

| Pergunta | Resposta |
|---|---|
| "Isso substitui os programadores?" | Não. O trabalho de quem desenvolve muda: em vez de uma tarefa por vez, o engenheiro conduz várias sessões com agentes e passa a orquestrar o trabalho. Ele continua orientando, revisando e decidindo |
| "Quem decide o que vai para o portal?" | As pessoas. O product owner aprova o pedido e a especificação, o engenheiro aprova o plano e a mudança, e a pessoa responsável libera a publicação |
| "Qual é o papel do time de UX?" | O UX cria o design. O agente escreve a especificação a partir dele, e a construção e a conferência usam o design como referência |
| "E eu, do time de negócios, o que faço?" | Descreve o pedido com as próprias palavras, revisa a especificação, acompanha o andamento pelo registro e decide o que fazer quando um indicador merece atenção |
| "O que acontece depois que a página vai ao ar?" | Os agentes acompanham os indicadores. Quando algo muda, explicam o que viram e perguntam ao responsável se prefere manter, ajustar ou reverter |
| "Isso vale para todos os portais?" | Sim. O manual dos agentes é escrito uma vez e vale em todos os portais: revestimentos, pisos laminados, louças e metais, e chapas de MDF |
| "Como vamos saber que deu certo?" | Medindo o "antes" e comparando com o piloto, com os indicadores lidos em par. Os números saem do piloto, e não são prometidos agora |

## Analogias para usar

- **O ciclo de desenvolvimento é a obra de uma loja:** o pedido, o projeto, a obra, a vistoria, a entrega das chaves e a manutenção.
- **A cadeia de registros é o caderno de obra:** quem pediu o quê, o que foi feito e quem aprovou, na ordem.
- **O portal de teste é a vistoria antes da entrega das chaves:** a mudança é conferida numa cópia do portal antes de ir ao ar.
- **O engenheiro com agentes é um maestro:** ele não toca todos os instrumentos, mas conduz a orquestra.
- **O manual dos agentes é o manual da empresa para um colega novo:** escrito uma vez, seguido sempre, em todos os portais.
