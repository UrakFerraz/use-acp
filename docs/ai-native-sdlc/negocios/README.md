# AI-native SDLC para o time de negócios

Este é o material para apresentar o AI-native SDLC ao time de negócios no **NotebookLM**, com uma **apresentação de slides**, um **podcast** e um **vídeo**. A linguagem é de negócios, e os exemplos vêm dos vários segmentos dos portais: revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF.

| Arquivo | Para quê |
|---|---|
| [implementacao-ai-native-sdlc.md](implementacao-ai-native-sdlc.md) | A fonte principal. Explica, em linguagem simples, como vamos implementar o AI-native SDLC nos nossos portais. Usa seis tipos de tarefa como exemplo, cada um num segmento: criação de páginas, alteração de páginas, criação de features, landing pages, formulários e galerias |
| [fonte-podcast-notebooklm.md](fonte-podcast-notebooklm.md) | O guia do áudio no estilo podcast: o arco da conversa em 7 blocos (cerca de 15 min), as seis tarefas como fio condutor, as perguntas do anfitrião com as respostas e as analogias |
| [registro-da-ideia.md](registro-da-ideia.md) | O registro formal da ideia na empresa: a oportunidade, a proposta, como funciona, o que já existe, os benefícios a medir, a implantação e o que se pede. Os campos `[a preencher]` são seus |
| [registro-da-ideia-figma.md](registro-da-ideia-figma.md) | O registro de uma segunda ideia: a auditoria dos protótipos, do style guide e das instruções do Figma pelos agentes, e a construção de páginas e componentes fiéis ao design do UX. Os campos `[a preencher]` são seus |
| [analise-de-custo.md](analise-de-custo.md) | A análise de custo para a decisão: custo de desenvolvimento, de implementação e mensal, e os ganhos financeiros, por cenário. **Não suba no NotebookLM:** ela traz custos e riscos, que as regras do material de apresentação deixam de fora |
| [PLANO-DE-AJUSTES.md](PLANO-DE-AJUSTES.md) | As regras de tom e de conteúdo aplicadas a este material, para usar também em material novo |
| Este README | Como gerar no NotebookLM, e os textos de personalização dos slides, do podcast e do vídeo |

## As fontes do notebook

Suba no NotebookLM:
1. **`implementacao-ai-native-sdlc.md`**, a fonte principal;
2. **a URL do artigo**: https://claude.com/resources/articles/the-ai-native-sdlc-playbook;
3. **`fonte-podcast-notebooklm.md`**, o guia da conversa do podcast.

**Não suba as outras páginas do guia** (`00-visao-geral` a `07-implantacao`). Elas são técnicas e trazem detalhes de configuração que não fazem parte desta apresentação. A fonte principal já traz o que importa delas, em linguagem de negócios.

**Não suba o `PLANO-DE-AJUSTES.md`:** ele traz a lista do que não citar, e o NotebookLM poderia usá-la como conteúdo.

## Como gerar

Os nomes dos botões podem mudar entre versões do NotebookLM.

1. **Slides:** em **Studio**, escolha a apresentação de slides, abra a personalização e cole o texto abaixo.
2. **Podcast:** em **Studio**, escolha o **Audio Overview** (resumo em áudio), abra **Personalizar**, escolha o idioma português e a duração mais longa disponível, e cole o texto abaixo.
3. **Vídeo:** em **Studio**, escolha o **Video Overview** (resumo em vídeo) e abra a personalização. Escolha:
   - o idioma português;
   - o formato de explicação, o mais completo;
   - se houver opção de estilo visual, um estilo limpo, como quadro branco ou ilustração.

   Depois cole o texto abaixo. Se o campo recusar o texto por ser longo, use a versão curta.
4. **Revise o resultado.** Confira se o texto seguiu as regras de tom e de conteúdo. Se não seguiu, peça para gerar de novo, reforçando as regras.

### Texto para personalizar os slides

```text
Crie uma apresentação de cerca de 12 slides, em português do Brasil, para o time de negócios de uma empresa com portais de revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF, que não conhece a linguagem técnica de desenvolvimento de software. Use "implementacao-ai-native-sdlc.md" como fonte principal e o artigo "The AI-native SDLC playbook" como apoio. Explique cada termo técnico na primeira vez, com linguagem do dia a dia e um tom cordial. Cada slide tem um título curto, de 3 a 4 tópicos e uma sugestão de imagem.

Siga esta ordem:
1. Título: do pedido à página no ar, com agentes de IA trabalhando junto com as nossas equipes.
2. A oportunidade: a IA já ajuda muito na construção, e o AI-native SDLC leva essa ajuda para todas as etapas.
3. As seis etapas como a obra de uma loja: planejar, desenhar, construir, testar, publicar, acompanhar.
4. Processo convencional e processo com agentes, etapa por etapa, em termos neutros, com o princípio: as decisões continuam sendo nossas.
5. A cadeia de registros: cada etapa deixa um registro de quem pediu, o que foi feito e quem aprovou.
6. Planejar e desenhar: o marketing pede a landing page de lançamento de uma linha de metais para cozinhas gourmet; o time de UX cria o design; o agente escreve a especificação seguindo esse design; os dados disponíveis para os agentes tirarem insights ajudam a sugerir melhorias.
7. Construir e testar: a página da nova coleção de porcelanatos e o catálogo de chapas de MDF com filtros por padrão, cor e espessura, conferidos pelo agente (cada filtro mostra só os produtos certos) e comparados com o design do UX.
8. O que muda para quem desenvolve: no processo convencional, um engenheiro trabalha numa tarefa por vez, e parte importante do dia vai para builds, testes e revisões. Com agentes, um engenheiro conduz várias sessões ao mesmo tempo (a galeria de banheiros e áreas externas, o formulário de orçamento e a alteração das páginas de pisos laminados), com ajudantes especializados, e passa a orquestrar o trabalho.
9. Publicar: os agentes fazem uma primeira revisão, um engenheiro da equipe aprova e a pessoa responsável libera.
10. Acompanhar: os agentes acompanham os indicadores e, quando algo muda, perguntam ao responsável se ele prefere manter, ajustar ou reverter. A decisão é da pessoa.
11. O manual dos agentes: a voz da marca, o padrão das páginas e o design system do UX, escritos uma vez e usados em todos os portais.
12. Como vamos implantar e como saberemos que deu certo: medir o "antes", um portal piloto em ondas, todos os portais depois, e os indicadores lidos em par.

Regras de tom: seja cordial e conservador nas comparações. Não use palavras negativas para descrever o trabalho das equipes nem o processo convencional, e não diminua o trabalho da equipe de desenvolvimento: ela conduz, orienta, revisa e decide. Diga "processo convencional", nunca "processo antigo". O design é sempre criado pelo time de UX.

Regras de conteúdo: não cite riscos, limitações ou pontos de atenção. Não fale de dados pessoais. Não cite nomes de ferramentas de dados: diga "dados disponíveis para os agentes tirarem insights". Diga "todos os portais", sem citar uma quantidade. Depois da publicação, nada é revertido sem a decisão do responsável. Não invente números de resultado, economia ou prazo. Use exemplos de criação de páginas, alteração de páginas, criação de features, landing pages, formulários e galerias, distribuídos entre os segmentos (revestimentos cerâmicos, pisos laminados, louças e metais, chapas de MDF), sem se limitar a um só.
```

### Texto para personalizar o podcast

```text
Siga o guia "fonte-podcast-notebooklm.md" e use "implementacao-ai-native-sdlc.md" para os fatos: cerca de 15 minutos, em português do Brasil, num tom leve e cordial de conversa, para o time de negócios de uma empresa com portais de revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF. Um anfitrião de negócios, curioso, faz as perguntas da tabela de perguntas. Uma especialista explica com as analogias do guia, sem jargão, e explica cada termo técnico na primeira vez. Siga os 7 blocos na ordem e acompanhe as seis tarefas pelas seis etapas: a landing page da linha de metais, o formulário de orçamento, o catálogo de chapas de MDF com filtros, a página da coleção de porcelanatos, a galeria de banheiros, cozinhas e áreas externas, e a alteração das páginas de pisos laminados. Em cada etapa, diga quem aprova.

Regras: seja conservador nas comparações, sem palavras negativas sobre as equipes ou o processo convencional, e valorize a equipe de desenvolvimento, que conduz, orienta, revisa e decide. Diga "processo convencional", nunca "processo antigo" ou "tradicional". O design é sempre do time de UX. Não cite riscos, limitações, dados pessoais nem custos. Diga "dados disponíveis para os agentes tirarem insights", sem nomes de ferramentas, e "todos os portais", sem quantidade. Depois da publicação, o agente pergunta ao responsável se prefere manter, ajustar ou reverter. Não invente números: eles saem do piloto. Termine com a implantação por um portal piloto e a frase "as decisões continuam sendo nossas".
```

### Texto para personalizar o vídeo

```text
Crie um vídeo explicativo de 6 a 8 minutos, em português do Brasil, para o time de negócios de uma empresa com portais de revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF, sem linguagem técnica. Um narrador cordial explica com analogias do dia a dia e explica cada termo técnico na primeira vez. Use "implementacao-ai-native-sdlc.md" como fonte principal. Acompanhe um ciclo de lançamentos em vários portais: a landing page de uma linha de metais para cozinhas gourmet, a página de uma coleção de porcelanatos, o catálogo de chapas de MDF com filtros, a alteração das páginas de pisos laminados, o formulário de orçamento e a galeria de banheiros e áreas externas.

Siga 6 cenas, nesta ordem:
1. A oportunidade: a IA já ajuda muito na construção dos portais, e o AI-native SDLC leva essa ajuda para todas as etapas, do pedido ao acompanhamento. As seis etapas aparecem como a obra de uma loja.
2. Planejar e desenhar: o marketing conversa com o agente sobre a landing page da linha de metais, e o pedido vira um registro claro. O time de UX cria o design. O agente escreve a especificação seguindo o design do UX e o manual da marca, e os dados disponíveis para os agentes tirarem insights ajudam a sugerir melhorias.
3. Construir e testar: o agente faz um plano, que um engenheiro aprova, e constrói o catálogo de chapas de MDF com filtros por padrão, cor e espessura, e a página da coleção de porcelanatos. O agente confere que cada filtro mostra só os produtos certos e que a página fica igual ao design do UX.
4. O que muda para quem desenvolve: no processo convencional, um engenheiro trabalha numa tarefa por vez, e parte importante do dia vai para builds, testes e revisões. Com agentes, o mesmo engenheiro conduz várias sessões ao mesmo tempo (a galeria de banheiros e áreas externas, o formulário de orçamento e a alteração das páginas de pisos laminados), cada uma no seu espaço de trabalho e com ajudantes especializados. O engenheiro passa a orquestrar o trabalho.
5. Publicar e acompanhar: os agentes fazem uma primeira revisão, um engenheiro aprova e a pessoa responsável libera. Depois, os agentes acompanham os indicadores. Quando os cliques em "encontrar uma revenda" na landing page mudam após uma atualização, o agente explica o que viu e pergunta à responsável se ela prefere manter, ajustar ou reverter, e segue a decisão dela.
6. O fechamento: o manual dos agentes vale para todos os portais, a implantação começa por um portal piloto com a medição do "antes", e a frase final "as decisões continuam sendo nossas", com a imagem de um engenheiro orquestrando várias sessões.

Visual: ícones e diagramas simples; o registro do pedido andando pelas seis etapas; o design do UX ao lado da página pronta; o catálogo de chapas de MDF com filtros; a galeria de banheiros, cozinhas e áreas externas com louças, metais, pisos e revestimentos; um engenheiro com várias telas de sessão; fotos de ambientes com produtos dos vários segmentos. Nada de código na tela.

Regras: tom cordial e conservador nas comparações, sem palavras negativas sobre as equipes ou o processo convencional, e valorizando a equipe de desenvolvimento. Diga "processo convencional". O design é do time de UX. Não cite riscos, limitações ou dados pessoais. Diga "dados disponíveis para os agentes tirarem insights", sem nomes de ferramentas, e "todos os portais", sem quantidade. Nada é revertido sem a decisão do responsável. Não invente números.
```

**Versão curta,** se o campo de personalização tiver limite de tamanho:

```text
Vídeo explicativo de 6 a 8 minutos, em português do Brasil, para o time de negócios de uma empresa com portais de revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF, com tom cordial e sem jargão. Mostre as seis etapas do AI-native SDLC seguindo "implementacao-ai-native-sdlc.md", com exemplos de vários portais (revestimentos cerâmicos, pisos laminados, louças e metais, chapas de MDF): landing page, página de coleção, catálogo com filtros, alteração de páginas, formulário de orçamento e galeria de ambientes. O design é do time de UX; um engenheiro conduz várias sessões com agentes ao mesmo tempo; depois da publicação, o agente pergunta ao responsável se deve manter, ajustar ou reverter. Diga "processo convencional", "dados disponíveis para os agentes tirarem insights" e "todos os portais". Não cite riscos nem dados pessoais, não invente números, e termine com "as decisões continuam sendo nossas".
```
