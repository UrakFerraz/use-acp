# Como vamos implementar o AI-native SDLC nos nossos portais

Este documento explica, em linguagem simples, como a nossa empresa pode adotar o **AI-native SDLC**: uma forma de criar e evoluir os nossos portais em que agentes de inteligência artificial trabalham junto com as nossas equipes. Ele parte do guia *The AI-native SDLC playbook*, da Anthropic (https://claude.com/resources/articles/the-ai-native-sdlc-playbook), e do guia de implementação preparado pelo nosso time de tecnologia.

Os exemplos vêm do dia a dia dos nossos portais, de vários segmentos: **revestimentos cerâmicos**, **pisos laminados**, **louças e metais** para banheiros, cozinhas e áreas externas, e **chapas de MDF**.

## As tarefas que vamos acompanhar

Ao longo do documento, usamos seis tipos de tarefa que fazem parte da rotina dos nossos portais, cada um num segmento:

| Tipo de tarefa | Portal | Exemplo |
|---|---|---|
| **Criação de páginas** | Revestimentos cerâmicos | A página de uma coleção nova de porcelanatos |
| **Alteração de páginas** | Pisos laminados | Incluir a classe de uso e os ambientes indicados (sala, quarto, escritório) nas páginas de produto que já existem |
| **Criação de features** | Chapas de MDF | Os filtros por padrão (madeirado, unicolor), cor e espessura no catálogo de chapas |
| **Criação de landing pages** | Louças e metais | A landing page de lançamento de uma linha de metais para cozinhas gourmet |
| **Criação de formulários** | Todos os portais | O formulário de pedido de orçamento, com o tipo de produto, o ambiente e a quantidade |
| **Criação de galerias** | Louças e metais, e revestimentos | A galeria de ambientes: banheiros, cozinhas e áreas externas prontos, com louças, metais e revestimentos aplicados |

## 1. O ciclo de desenvolvimento e a oportunidade

Todo portal passa pelo mesmo caminho, do pedido até a página no ar e acompanhada. Esse caminho tem seis etapas, que juntas se chamam **ciclo de desenvolvimento de software**, ou **SDLC** (*software development lifecycle*):

| Etapa | Pergunta que ela responde | Na obra de uma loja |
|---|---|---|
| **Planejar** | O que queremos, e por quê? | O cliente explica o que precisa |
| **Desenhar** | Como vai ficar? | O arquiteto faz o projeto |
| **Construir** | Fazer | A obra |
| **Testar** | Funciona como deveria? | A vistoria |
| **Publicar** | Pôr no ar | A entrega das chaves |
| **Acompanhar** | Continua bem? | A manutenção |

**A oportunidade.** A inteligência artificial já ajuda muito na construção. O AI-native SDLC leva essa ajuda também para as outras etapas, para que o caminho inteiro acompanhe esse ritmo. Um lançamento pode ganhar fluidez de ponta a ponta, em qualquer segmento: a landing page da linha nova de metais, a página da coleção de porcelanatos, o catálogo de chapas de MDF com filtros, a galeria de ambientes e o formulário de orçamento.

## 2. Processo convencional e processo com agentes

**AI-native** quer dizer "nascido com inteligência artificial": o caminho é pensado partindo do princípio de que **agentes de IA fazem parte do time**.

Um **agente** é um assistente de IA que, além de responder, **executa tarefas**:
- prepara a página;
- confere se ela funciona;
- mostra o que fez.

| Etapa | Processo convencional | Processo com agentes |
|---|---|---|
| **Planejar** | O pedido é conversado em reuniões e registrado numa lista | Quem teve a ideia conversa com o agente, e o pedido vira um registro claro, nas palavras dessa pessoa |
| **Desenhar** | O time de UX cria o design, e um analista escreve a especificação | O time de UX cria o design, e o agente escreve a especificação seguindo esse design e as regras da empresa |
| **Construir** | A equipe de desenvolvimento constrói cada parte | A equipe de desenvolvimento orienta os agentes, que constroem seguindo um plano aprovado |
| **Testar** | A conferência acontece ao fim de cada entrega | O agente também confere durante a construção, e a entrega já chega conferida |
| **Publicar** | A revisão é feita pela equipe | Os agentes fazem uma primeira revisão, e a equipe decide |
| **Acompanhar** | A equipe acompanha os indicadores | Os agentes também acompanham, e avisam o responsável quando algo merece atenção, para ele decidir |

**O princípio que não muda:** as pessoas continuam responsáveis por toda decisão que exige julgamento. **As decisões continuam sendo nossas.**

## 3. A cadeia de registros

Cada etapa termina deixando um **registro**, e a etapa seguinte começa lendo esse registro. É como o caderno de obra: quem pediu o quê, o que foi feito e quem aprovou fica guardado, na ordem.

```mermaid
flowchart LR
  a["Pedido<br/>(registro de intenção)"] --> b["Design do UX<br/>e especificação"]
  b --> c["Plano"]
  c --> d["Construção<br/>e testes"]
  d --> e["Revisão"]
  e --> f["Publicação"]
  f --> g["Acompanhamento"]
  g -- "o responsável decide<br/>manter, ajustar ou reverter" --> a
```

Cada registro aceito leva ao passo seguinte. No começo, uma pessoa aciona cada passo. Com o tempo, o próprio registro aceito passa a acionar o seguinte.

## 4. As seis etapas com os nossos exemplos

### Planejar

| | |
|---|---|
| **O que a pessoa de negócios faz** | Descreve o pedido com as próprias palavras, numa conversa com o Claude: o objetivo, para quem é, como seria o ideal e o que fica de fora |
| **O que o agente faz** | Faz as perguntas que um analista faria e escreve o **registro de intenção** num modelo padrão: o objetivo, o resultado esperado, quem é envolvido, as regras a respeitar e as perguntas em aberto |
| **Quem aprova** | O product owner |

**Exemplo: a landing page de lançamento, no portal de louças e metais.** O time de marketing conta que vai lançar uma linha de metais para cozinhas gourmet (torneiras, misturadores e cubas) e quer uma landing page com as fotos da linha em cozinhas prontas e um convite para encontrar uma revenda. O agente pergunta:
- quais produtos entram;
- qual é a chamada principal;
- como saber se a página cumpriu o objetivo.

O registro sai pronto, e o marketing confirma.

**Os dados ajudam a planejar.** Os agentes contam com os **dados disponíveis para tirarem insights**: as páginas mais visitadas, as buscas feitas no portal, os filtros mais usados e as páginas que levam a pedidos de orçamento. Com isso, eles podem **sugerir** pedidos. Exemplo:

> No portal de chapas de MDF, as buscas por "MDF branco 18 mm" cresceram. Sugerimos filtros por cor e espessura no catálogo.

A sugestão vira um registro como qualquer outro, e o product owner decide.

### Desenhar

| | |
|---|---|
| **O que a pessoa de negócios faz** | O product owner revisa a especificação e o design |
| **O que o time de UX faz** | **Cria o design**: o layout e as telas da landing page, da galeria e do formulário |
| **O que o agente faz** | Escreve a **especificação** seguindo o design do UX e as regras da empresa: os requisitos numerados e como cada parte vai funcionar. Quando duas regras não combinam, mostra a situação e sugere um caminho |
| **Quem aprova** | O product owner, junto com o time de UX e os donos de cada regra |

**Exemplo: o formulário de orçamento, usado em todos os portais.** O time de UX desenha o formulário com os campos de tipo de produto (revestimento, piso laminado, louças e metais ou chapas de MDF), ambiente e quantidade. O agente escreve a especificação a partir desse design:
- **R1:** o formulário mostra os campos do design, na mesma ordem;
- **R2:** a quantidade aceita só números, em metros quadrados para revestimentos e pisos, e em unidades para louças, metais e chapas;
- **R3:** depois do envio, aparece a mensagem de confirmação no tom da marca.

O padrão das páginas pede um prazo de retorno, e a marca prefere não prometer prazos. O agente sugere o texto "nossa equipe retorna o quanto antes", e o time de marca aprova.

**O design do UX segue até o fim.** O design é a referência da construção e da conferência: a página precisa ficar igual ao que o UX aprovou.

### Construir

| | |
|---|---|
| **O que a pessoa de negócios faz** | Acompanha o andamento pelo registro do pedido |
| **O que o agente faz** | Primeiro escreve um **plano**: o que muda, em que ordem e como vai mostrar que funciona. Depois que o plano é aprovado, ele constrói |
| **Quem aprova** | O engenheiro aprova o plano, e o líder técnico também, nas mudanças maiores |

**Exemplo: o catálogo de chapas de MDF com filtros.** O plano prevê, nesta ordem:
1. os campos novos no **painel de conteúdo**, onde o marketing cadastra os produtos: padrão, cor e espessura;
2. a lista do catálogo, seguindo o design do UX;
3. os filtros por padrão, cor e espessura.

No portal de revestimentos cerâmicos, a página da coleção nova de porcelanatos segue o mesmo caminho, com os campos de formato, acabamento e ambientes indicados.

O agente segue o **manual dos agentes** (a seção 5), então a página sai no mesmo padrão das outras do portal.

#### O que muda para quem desenvolve

| Processo convencional | Processo com agentes |
|---|---|
| Um engenheiro trabalha numa tarefa por vez, e uma parte importante do dia ou da semana vai para builds, testes e revisões. Dá para alternar entre tarefas enquanto espera, mas trocar de contexto exige esforço, e por isso poucas pessoas escolhem fazer isso | Um engenheiro conduz várias sessões do Claude ao mesmo tempo, cada uma na sua tarefa, num espaço de trabalho separado. Os trabalhos que se repetem viram **subagentes**, ajudantes especializados, cada um com o seu contexto e as suas ferramentas. O trabalho do engenheiro passa a ser **orquestrar** e, com o tempo, construir e acompanhar ciclos de trabalho |

**No nosso exemplo,** o mesmo engenheiro pode conduzir, em paralelo:
- uma sessão para a galeria de ambientes;
- outra para o formulário de orçamento;
- outra para incluir a classe de uso e os ambientes nas páginas de pisos laminados.

Um subagente confere cada entrega antes de ela voltar ao engenheiro.

### Testar

| | |
|---|---|
| **O que a pessoa de negócios faz** | Recebe uma entrega **já conferida** |
| **O que o agente faz** | Confere o próprio trabalho, quantas vezes for preciso, antes de entregar: a página abre, os filtros funcionam, os números estão certos e a tela está igual ao design do UX |
| **Quem aprova** | A prova da conferência vai anexada à entrega, para quem revisa no passo seguinte |

**Exemplo: os filtros do catálogo de MDF,** uma criação de feature. Eles são testados com casos conhecidos: o filtro "madeirado" mostra só as chapas madeiradas, o filtro "18 mm" só as dessa espessura, e a combinação dos dois só as que atendem aos dois.

**Exemplo: a galeria de ambientes,** com banheiros e áreas externas prontos. O agente abre a página, tira uma foto da tela e compara com o design do UX. Se algo estiver diferente, ajusta e confere de novo.

**O manual dos agentes também é conferido.** Uma lista de tarefas já feitas, como "criar a página de uma coleção", é refeita pelos agentes sempre que o manual muda. Assim, cada atualização do manual é confirmada antes de chegar aos portais.

### Publicar

| | |
|---|---|
| **O que a pessoa de negócios faz** | A pessoa responsável pela publicação **libera** a entrega para o portal |
| **O que o agente faz** | Faz uma primeira revisão de cada mudança, sempre do mesmo jeito: confere se a entrega segue o design, a especificação e o plano, e separa o que é importante do que é detalhe. Também atende aos ajustes que a equipe pede |
| **Quem aprova** | Um engenheiro da equipe aprova a mudança, e a pessoa responsável libera a publicação |

**O caminho até o portal.** Antes de chegar ao portal, a entrega passa por um **portal de teste** igual ao real, onde é conferida mais uma vez.

**Exemplo: a alteração das páginas de pisos laminados.** A revisão do agente confirma que a classe de uso e os ambientes indicados aparecem em todas as páginas, com os ícones do design. O engenheiro aprova, a mudança passa pelo portal de teste, e a responsável libera a publicação.

### Acompanhar

| | |
|---|---|
| **O que a pessoa de negócios faz** | Decide o que fazer quando um indicador merece atenção: **manter, ajustar ou reverter** |
| **O que o agente faz** | Acompanha os indicadores de cada página com os **dados disponíveis para tirar insights**. Quando um indicador sai do normal, investiga e **pergunta ao responsável** o que fazer, com o que observou e as opções |
| **Quem aprova** | O responsável pela página decide, e o agente segue a decisão |

**Os indicadores acompanhados:**
- as visitas e o tempo nas páginas;
- os cliques nos filtros e em "onde comprar";
- os envios do formulário de orçamento;
- o funcionamento das páginas.

O agente sabe qual é o "normal" de cada indicador e só chama o responsável quando ele sai bem dessa faixa.

**Exemplo: a landing page da linha de metais.** Depois de uma atualização, os cliques em "encontrar uma revenda" ficam abaixo do normal. O agente escreve para a responsável:

> Os cliques em "encontrar uma revenda" caíram depois da atualização de ontem. A atualização mudou o botão de lugar. Podemos **manter** e acompanhar mais alguns dias, **ajustar** o botão para a posição do design original, ou **reverter** a atualização.

A responsável escolhe ajustar. O pedido de ajuste segue o mesmo caminho de qualquer outro, e o caso vira uma tarefa de conferência, para o próximo lançamento.

## 5. O conhecimento da empresa vira o "manual dos agentes"

As regras de como fazemos as coisas viram um **manual que os agentes seguem sempre**:

| Regra | Exemplo |
|---|---|
| **A voz da marca** | Como falamos com o cliente, nas páginas, nos formulários e nas mensagens de confirmação |
| **O padrão das páginas** | O que toda página de produto, de coleção e de landing page apresenta, e em que ordem |
| **O design system do UX** | Os componentes, as cores e os espaçamentos definidos pelo time de UX |
| **A forma de apresentar as especificações técnicas** | Os nomes e a ordem das especificações de cada segmento (o formato e o acabamento dos revestimentos, a classe de uso dos pisos laminados, o acabamento e a vazão dos metais, a espessura e o padrão das chapas de MDF), e como explicar cada uma em linguagem simples |

**Cada regra tem um dono,** como o time de marca, de produto ou de UX. Quando a regra muda, o dono aprova a versão nova, e **os agentes de todos os portais passam a seguir a regra nova ao mesmo tempo**. Escrevemos uma vez e usamos em todos os portais.

**Os dados completam o manual.** Os **dados disponíveis para os agentes tirarem insights** mostram o que funciona nos portais: as páginas que levam a pedidos de orçamento, as galerias mais vistas, os filtros mais usados. Os agentes usam esses dados para **sugerir** melhorias e para **conferir** se uma mudança teve o resultado esperado.

## 6. Como vamos implantar

| Passo | O que acontece |
|---|---|
| **Medir o "antes"** | Antes de começar, medimos por algumas semanas como o trabalho flui no processo convencional, para ter com o que comparar |
| **Um portal piloto** | Começamos por um portal, com uma equipe pequena e com entregas toda semana |
| **Em ondas** | 1. **A base:** os agentes conhecem o portal, trabalham com plano aprovado e conferem o próprio trabalho. 2. **O manual dos agentes e os pedidos registrados.** 3. **As especificações a partir do design do UX,** e as várias sessões em paralelo. 4. **A primeira revisão pelos agentes e a publicação com aprovação da equipe.** 5. **O acompanhamento** com os dados disponíveis para insights |
| **Todos os portais** | Os outros portais aproveitam o que o piloto construiu: o manual dos agentes, os modelos de registro e a forma de trabalhar |

Cada onda termina quando entrega o que prometeu e quando o indicador dela já está sendo medido.

## 7. Como saberemos que deu certo

Vamos comparar os indicadores do piloto com a medição do "antes". **Os números saem do piloto:** não vamos prometê-los agora.

| Indicador | O que mostra | De onde vem |
|---|---|---|
| **Tempo do pedido à página no ar** | A fluidez do caminho | Os registros do processo |
| **Quantas vezes uma entrega volta para ajuste** | A clareza da especificação e do plano | Os registros do processo |
| **Tempo até a primeira revisão** | A agilidade da revisão | Os registros do processo |
| **Frequência de publicações** | O ritmo de evolução dos portais | Os registros de publicação |
| **Tarefas conduzidas em paralelo por engenheiro** | O ganho de quem desenvolve | Os registros das sessões |
| **Resultado das páginas** | Visitas, uso dos filtros e da galeria, cliques em "onde comprar" e envios do formulário de orçamento | Os dados disponíveis para insights |

Os indicadores são lidos **em par**. O que buscamos é publicar com mais fluidez **e** com as páginas trazendo mais pedidos de orçamento.

## Glossário

| Termo | O que quer dizer |
|---|---|
| **Agente** | Um assistente de IA que executa tarefas, e não só responde |
| **Subagente** | Um ajudante especializado, que o agente chama para uma tarefa que se repete, como conferir uma entrega |
| **Registro de intenção** | O pedido escrito de forma clara: o que se quer, por quê e com quais regras |
| **Design** | O layout e as telas, criados pelo time de UX |
| **Especificação** | O que a entrega precisa fazer, com os requisitos numerados, a partir do design |
| **Plano** | O passo a passo da construção, aprovado antes de começar |
| **Teste** | A conferência de que a página faz o que deveria |
| **Revisão** | A leitura de uma mudança antes de ela ir para o portal |
| **Publicação** | Pôr a mudança no portal |
| **Portal de teste** | Uma cópia do portal, onde a mudança é conferida antes da publicação |
| **Painel de conteúdo** | Onde o marketing cadastra produtos, coleções e páginas |
| **Indicador** | Um número que mostra como algo está indo, como os envios do formulário de orçamento |
| **Manual dos agentes** | As regras da empresa, escritas para os agentes seguirem sempre |

## Onde o trabalho acontece

Para quem tiver curiosidade:
- **os agentes:** o Claude (no navegador, para quem faz pedidos) e o Claude Code (para os engenheiros);
- **os registros:** ficam no GitHub, onde o time de tecnologia guarda os portais;
- **os portais:** rodam na nuvem da AWS.

O guia técnico completo, para o time de tecnologia, está em `docs/ai-native-sdlc/`.
