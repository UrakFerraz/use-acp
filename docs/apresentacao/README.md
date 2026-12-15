# Apresentação: AI-native SDLC com o Agents OS

Este é o material para apresentar o projeto ao **time de negócios** e registrar a ideia na empresa. Ele mostra:
- como o **AI-native SDLC** amplia o processo convencional de desenvolvimento de software;
- como cada modo do Agents OS entra nesse ciclo.

A base é o guia [*The AI-native SDLC playbook*](https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction), da Anthropic. Os exemplos vêm dos vários segmentos dos portais: móveis, iluminação, eletrodomésticos para banheiros, cozinhas e áreas externas, e tapetes.

| Arquivo | Para quê |
|---|---|
| [registro-da-ideia.md](registro-da-ideia.md) | O registro formal da ideia na empresa: a oportunidade, a proposta, o que já existe, os benefícios a medir e o que se pede. Os campos `[a preencher]` são seus |
| [registro-da-ideia-figma.md](registro-da-ideia-figma.md) | O registro de uma segunda ideia: a auditoria do Figma com os modos do Agents OS, e as páginas e os componentes fiéis ao design do UX. Os campos `[a preencher]` são seus |
| [fonte-slides-notebooklm.md](fonte-slides-notebooklm.md) | A fonte da apresentação no NotebookLM: 13 slides roteirizados, um glossário sem jargão e um ciclo de novidades que atravessa a apresentação |
| [fonte-podcast-notebooklm.md](fonte-podcast-notebooklm.md) | A fonte do áudio no estilo podcast: o arco da conversa em 7 blocos (cerca de 15 min), as perguntas do anfitrião com as respostas e as analogias |
| [aos-fluxos-de-trabalho.html](aos-fluxos-de-trabalho.html) | A apresentação interativa dos fluxos de trabalho do AOS entre negócios, UX e desenvolvimento, em 21 slides animados. Mostra o design system como base de páginas e componentes, o protótipo bem especificado do UX e o design system contra o resultado genérico (anti-slop), o Kanban com a fábrica de software, os seis tipos de demanda, a observabilidade com estimativa de gastos e a gestão do contexto. Abra o arquivo no navegador, ou use a [versão publicada](https://claude.ai/artifact/P1MswSrMJ2UYn9zgWMzC8Z), que é privada até ser compartilhada. Ao contrário do resto deste material, ela fala de custos |
| [PLANO-DE-AJUSTES.md](PLANO-DE-AJUSTES.md) | As regras de tom e de conteúdo aplicadas a este material |
| Este README | Como gerar no NotebookLM, com os textos de personalização dos slides, do podcast e do **vídeo** |

As fontes usam o mesmo ciclo de novidades, com uma tarefa para cada modo do Agents OS:

| Modo | Tarefa |
|---|---|
| Conversa com um agente | A alteração das páginas de **iluminação** |
| Time de agentes | A galeria de ambientes com **louças, metais e revestimentos** |
| Fábrica de software | Os filtros do catálogo de **tapetes** |
| Quadro de tarefas | A landing page da linha de **metais** |
| Conversas e grupos | O formulário de orçamento e a página da coleção de **sofás** |

Cada fonte funciona sozinha, porque o NotebookLM lê cada arquivo como uma fonte separada. O **vídeo** não tem uma fonte própria: ele usa as mesmas fontes, com o texto de personalização da seção [Texto para personalizar o vídeo](#texto-para-personalizar-o-vídeo).

## Como gerar no NotebookLM

Os nomes dos botões podem mudar entre versões do NotebookLM.

1. **Crie um notebook** e suba como fontes `registro-da-ideia.md`, `fonte-slides-notebooklm.md` e `fonte-podcast-notebooklm.md`. Se quiser, acrescente a URL do guia. **Não suba** o `PLANO-DE-AJUSTES.md`: ele traz a lista do que não citar, e o NotebookLM poderia usá-la como conteúdo.
2. **Slides:** em **Studio**, escolha a apresentação de slides, abra a personalização e cole o texto abaixo.
3. **Podcast:** em **Studio**, escolha o **Audio Overview** (resumo em áudio), abra **Personalizar**, escolha o idioma português e a duração mais longa disponível, e cole o texto abaixo.
4. **Vídeo:** em **Studio**, escolha o **Video Overview** (resumo em vídeo) e abra a personalização. Escolha:
   - o idioma português;
   - o formato de explicação, o mais completo;
   - se houver opção de estilo visual, um estilo limpo, como quadro branco ou ilustração.

   Depois cole o texto abaixo. Se a personalização recusar o texto por ser longo, use a versão curta.
5. **Revise o resultado.** Confira se o texto seguiu as regras de tom e de conteúdo. Se não seguiu, peça para gerar de novo, reforçando as regras.

### Texto para personalizar os slides

```text
Crie uma apresentação de cerca de 12 slides, em português do Brasil, para o time de negócios de uma empresa com portais de móveis, iluminação, eletrodomésticos para banheiros, cozinhas e áreas externas, e tapetes. O público não conhece a linguagem técnica de desenvolvimento de software. Siga a ordem e o conteúdo de "fonte-slides-notebooklm.md". Use linguagem do dia a dia e um tom cordial, e explique cada termo técnico na primeira vez. Cada slide tem um título curto e de 3 a 4 tópicos. Use como fio condutor o ciclo de novidades: as páginas de iluminação, a galeria de ambientes, os filtros do catálogo de tapetes, a landing page da linha de metais, o formulário de orçamento e a página da coleção de sofás.

Regras de tom: seja conservador nas comparações. Não use palavras negativas para descrever o trabalho das equipes nem o processo convencional, e não diminua o trabalho da equipe de desenvolvimento: ela conduz, orienta, revisa e decide. Diga "processo convencional", nunca "processo antigo" ou "tradicional". O design é sempre criado pelo time de UX.

Regras de conteúdo: não cite riscos, limitações ou pontos de atenção. Não fale de dados pessoais nem de custos. Não cite nomes de ferramentas de dados: diga "dados disponíveis para os agentes tirarem insights". Diga "todos os portais", sem quantidade. Depois da publicação, nada é revertido sem a decisão do responsável, que escolhe manter, ajustar ou reverter. Não invente números de resultado, economia ou prazo. Inclua o slide "O que muda para quem desenvolve". Termine com os próximos passos, o pedido de um piloto e a frase "as decisões continuam sendo nossas".
```

### Texto para personalizar o podcast

```text
Siga o guia "fonte-podcast-notebooklm.md": cerca de 15 minutos, em português do Brasil, num tom leve e cordial de conversa, para o time de negócios de uma empresa com portais de móveis, iluminação, eletrodomésticos, e tapetes. Um anfitrião de negócios, curioso, faz as perguntas da tabela de perguntas. Uma especialista explica com as analogias do guia, sem jargão. Siga os 7 blocos na ordem e acompanhe o ciclo de novidades nos cinco modos do Agents OS. Seja conservador nas comparações: nenhuma palavra negativa sobre as equipes ou o processo convencional, e valorize a equipe de desenvolvimento. Diga "processo convencional". O design é do time de UX. Não cite riscos, limitações, dados pessoais nem custos. Diga "dados disponíveis para os agentes tirarem insights" e "todos os portais". Depois da publicação, o agente pergunta ao responsável se prefere manter, ajustar ou reverter. Não invente números. Termine com o pedido de um piloto e a frase "as decisões continuam sendo nossas".
```

### Texto para personalizar o vídeo

```text
Crie um vídeo explicativo de cerca de 6 a 8 minutos, em português do Brasil, para o time de negócios de uma empresa com portais de móveis, iluminação, eletrodomésticos para banheiros, cozinhas e áreas externas, e tapetes, sem conhecimento técnico. Um narrador cordial explica com analogias do dia a dia e explica cada termo técnico na primeira vez. Use "fonte-slides-notebooklm.md" como a ordem principal e "fonte-podcast-notebooklm.md" para as analogias e as respostas às dúvidas.

Siga 6 cenas, nesta ordem:
1. A oportunidade: a IA já ajuda muito na construção dos portais, e o AI-native SDLC leva essa ajuda para todas as etapas. As seis etapas aparecem como a obra de uma loja: o pedido, o projeto, a obra, a vistoria, a entrega das chaves e a manutenção.
2. Processo convencional e processo com agentes, etapa por etapa, em termos neutros: o time de UX cria o design, a equipe orienta os agentes, e as decisões continuam com as pessoas.
3. O Agents OS como uma sala de controle de agentes de IA, com uma cena curta para cada modo: a conversa com um agente, que pede permissão para alterar as páginas de iluminação; o time de agentes montando a galeria de banheiros, cozinhas e áreas externas no layout do UX; a fábrica de software criando os filtros do catálogo de tapetes; o quadro de tarefas, em que o cartão da landing page da linha de metais anda até a revisão, decidida por uma pessoa; e o grupo de conversa em que o marketing, o UX e os agentes combinam o formulário de orçamento e a página da coleção de sofás.
4. O que muda para quem desenvolve: no processo convencional, um engenheiro trabalha numa tarefa por vez, e parte importante do dia vai para builds, testes e revisões. Com agentes, o mesmo engenheiro conduz várias sessões ao mesmo tempo, cada uma num espaço de trabalho separado, com ajudantes especializados, e passa a orquestrar o trabalho.
5. Acompanhamento e transparência: cada tarefa fica registrada. Depois da publicação, os agentes acompanham os indicadores com os dados disponíveis para tirarem insights e, quando algo muda, perguntam ao responsável se prefere manter, ajustar ou reverter. O manual dos agentes vale em todos os portais.
6. O fechamento: o pedido de um piloto com uma equipe e um portal, e a frase "as decisões continuam sendo nossas", com a imagem de um engenheiro orquestrando várias sessões.

Visual: ícones e diagramas simples; o cartão andando pelas colunas do quadro; a fábrica como uma esteira com luzes verdes nos portões; o design do UX ao lado da página pronta; o catálogo de tapetes com filtros; a galeria de ambientes com louças, metais, pisos e revestimentos; um engenheiro com várias telas de sessão. Nada de código na tela.

Regras: tom cordial e conservador nas comparações, sem palavras negativas sobre as equipes ou o processo convencional, e valorizando a equipe de desenvolvimento. Diga "processo convencional". Não cite riscos, limitações, dados pessoais nem custos. Diga "dados disponíveis para os agentes tirarem insights", sem nomes de ferramentas, e "todos os portais", sem quantidade. Nada é revertido sem a decisão do responsável. Não invente números.
```

**Versão curta**, se o campo de personalização tiver limite de tamanho:

```text
Vídeo explicativo de 6 a 8 minutos, em português do Brasil, para o time de negócios de uma empresa com portais de revestimentos, iluminação, eletrodomésticos, e tapetes, com tom cordial e sem jargão. Mostre como o AI-native SDLC amplia o processo convencional, seguindo "fonte-slides-notebooklm.md" e o ciclo de novidades pelos cinco modos do Agents OS. O design é do time de UX; um engenheiro conduz várias sessões com agentes ao mesmo tempo; depois da publicação, o agente pergunta ao responsável se deve manter, ajustar ou reverter. Não cite riscos, limitações, dados pessoais nem custos, não invente números, e termine com o pedido de um piloto e "as decisões continuam sendo nossas".
```

## De onde vêm os fatos

Tudo o que os documentos dizem sobre o projeto está na documentação técnica da pasta `docs/`:
- [Chat](../01-chat/README.md) e [Harness](../02-harness/README.md): a conversa com um agente e os pedidos de permissão;
- [Agents Teams](../03-agents-teams/README.md): o coordenador e os membros;
- [Software Factory](../04-software-factory/README.md) e as [receitas (ADWs)](../04-software-factory/adws.md): as etapas e os portões de qualidade;
- [Kanban](../06-kanban/README.md): o cartão, o agente que escolhe a receita e a coluna de revisão;
- [Newio](../07-newio/README.md) e [Memória e contexto](../08-memoria-e-contexto/README.md): os grupos com agentes, a memória e a permissão do dono;
- [Observability](../05-observability/README.md): o registro do que cada tarefa usou;
- [Produção na AWS](../09-producao-aws/README.md): o caminho para a nuvem.
