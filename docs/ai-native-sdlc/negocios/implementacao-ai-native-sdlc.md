# Como vamos implementar o AI-native SDLC nos nossos sites

Este documento explica, sem linguagem técnica, como a nossa empresa pode adotar o **AI-native SDLC**, um jeito novo de criar e manter os nossos sites com a ajuda de agentes de inteligência artificial. Ele parte do guia *The AI-native SDLC playbook*, da Anthropic (https://claude.com/resources/articles/the-ai-native-sdlc-playbook), e do guia de implementação do nosso time de tecnologia.

Os exemplos vêm do nosso dia a dia: o **blog** e as **páginas de produtos** de revestimentos cerâmicos.

## Os dois pedidos que vamos acompanhar

Ao longo do documento, seguimos dois pedidos, do momento em que alguém tem a ideia até a página estar no ar e sendo acompanhada.

**1. Um pedido para o blog.** O time de marketing quer:
- publicar uma série de posts com o tema *"Como escolher o porcelanato certo para cada ambiente"*: sala, cozinha, banheiro, área externa e piscina;
- incluir em cada post uma **calculadora de quantas caixas comprar**.

**2. Um pedido para as páginas de produto.** O time de produto quer que a página de cada porcelanato mostre de forma clara:
- as **especificações técnicas**: formato (60x60, 90x90 ou 60x120 cm), acabamento (polido, acetinado ou natural), se é retificado, a resistência ao desgaste e ao escorregamento;
- os **ambientes indicados**.

Também quer **filtros por acabamento, tamanho e ambiente** na lista de produtos.

## 1. O que é o ciclo de desenvolvimento

Todo site passa pelo mesmo caminho, do pedido até estar no ar e sendo cuidado. Esse caminho tem seis etapas, que juntas se chamam **ciclo de desenvolvimento de software**, ou **SDLC** (*software development lifecycle*):

| Etapa | Pergunta que ela responde | Na obra de uma loja |
|---|---|---|
| **Planejar** | O que queremos, e por quê? | O cliente explica o que precisa |
| **Desenhar** | Como vai funcionar? | O arquiteto faz a planta |
| **Construir** | Fazer | A obra |
| **Testar** | Funciona como deveria? | A vistoria |
| **Publicar** | Pôr no ar | A entrega das chaves |
| **Acompanhar** | Continua funcionando bem? | A manutenção |

**Por que o caminho trava hoje.** A inteligência artificial já escreve a parte técnica de um site muito rápido. Mas o caminho em volta continua o mesmo de antes:
- reuniões para entender o pedido;
- documentos escritos à mão;
- filas de teste e de revisão;
- aprovações que esperam a próxima reunião.

Acelerar só a construção é como dar um motor de corrida a um carro que continua parando em todos os pedágios. O lançamento de uma coleção nova de porcelanatos, com as páginas dos produtos e os posts de apoio, continua levando o tempo das filas, e não o tempo do trabalho.

## 2. O que muda no AI-native

**AI-native** quer dizer "nascido com inteligência artificial". O caminho inteiro é redesenhado partindo do princípio de que **agentes de IA fazem parte do time**.

Um **agente** é um assistente de IA que, além de responder, **executa tarefas**:
- lê o site;
- escreve a página;
- confere se ela funciona;
- mostra o que fez.

| Etapa | Como é hoje | Como passa a ser |
|---|---|---|
| **Planejar** | O pedido passa por reuniões e vira um item numa lista | Quem teve a ideia conversa com o agente, e o pedido vira um registro claro, nas palavras dessa pessoa |
| **Desenhar** | Um analista escreve a especificação, e outra pessoa a interpreta | O agente escreve a especificação numa sessão de trabalho, já seguindo as regras da empresa |
| **Construir** | Tudo feito à mão | Os agentes constroem, seguindo um plano aprovado |
| **Testar** | A conferência acontece no fim | O agente confere o tempo todo, enquanto constrói |
| **Publicar** | Uma pessoa revisa cada detalhe | Os agentes revisam primeiro, e as pessoas aprovam o que importa |
| **Acompanhar** | Alguém precisa perceber que algo deu errado | Os indicadores são vigiados, e um desvio vira um pedido novo sozinho |

**O princípio que não muda:** as pessoas continuam responsáveis por toda decisão que exige julgamento. O agente faz o trabalho repetitivo, e **as decisões continuam sendo nossas**.

## 3. A cadeia de registros

Cada etapa termina deixando um **registro**, e a etapa seguinte começa lendo esse registro. É como o caderno de obra: quem pediu o quê, o que foi feito e quem aprovou fica guardado, na ordem.

```mermaid
flowchart LR
  a["Pedido<br/>(registro de intenção)"] --> b["Especificação"]
  b --> c["Plano"]
  c --> d["Construção<br/>e testes"]
  d --> e["Revisão"]
  e --> f["Publicação"]
  f --> g["Acompanhamento"]
  g -- "um indicador sai do normal" --> a
```

**Cada registro aceito dispara o passo seguinte:**
- quando o pedido é aceito, começa a especificação;
- quando a especificação é aprovada, começa o plano;
- quando a revisão aprova, a publicação é preparada.

No começo, uma pessoa aciona cada passo. Com o tempo, o próprio registro aceito passa a acionar o passo seguinte.

## 4. As seis etapas com os nossos exemplos

### Planejar

| | |
|---|---|
| **O que a pessoa de negócios faz** | Descreve o pedido com as próprias palavras, numa conversa com o Claude: o que não consegue fazer hoje, quem é afetado, como seria o ideal e o que fica de fora |
| **O que o agente faz** | Faz as perguntas que um analista faria, e escreve o **registro de intenção** num modelo padrão: o problema, o resultado esperado, quem é afetado, as regras a respeitar e as perguntas em aberto |
| **Quem aprova** | O product owner. Ele aceita ou recusa o pedido, e isso fica registrado |

**No exemplo do blog.** A analista de marketing conta que muita gente chega ao site procurando porcelanato para área externa, mas sai sem saber qual escolher, nem quanto comprar. O agente pergunta:
- quais ambientes entram na série;
- se a calculadora deve considerar a perda no corte;
- o que conta como sucesso para a série.

O registro sai pronto, e a analista corrige o que o agente entendeu errado.

**Os dados de uso do site ajudam a planejar.** Os agentes também aprendem com os dados de uso do site, do **Google Analytics** ou do **Google BigQuery**: as páginas mais vistas, o que as pessoas buscam no site, onde elas saem, que filtros usam. Com isso, o agente pode **sugerir** pedidos. Exemplo:

> O post *Porcelanato para área externa* tem muitas visitas e pouca leitura até o fim. As buscas por "quantas caixas" cresceram. Sugerimos uma versão do post com a calculadora de caixas.

A sugestão vira um registro de intenção como qualquer outro, e o product owner decide.

### Desenhar

| | |
|---|---|
| **O que a pessoa de negócios faz** | O product owner **revisa** a especificação, sem escrevê-la. Confere se ela resolve o problema descrito |
| **O que o agente faz** | Transforma o pedido numa **especificação**: os requisitos numerados e o desenho de como a página vai funcionar. Já segue as regras da empresa, como a voz da marca, o padrão das páginas de produto e a forma de mostrar as especificações técnicas. **Aponta os conflitos** entre as regras e propõe uma saída |
| **Quem aprova** | O product owner, que resolve cada conflito com o dono da regra, como o time de marca ou de UX, antes de seguir |

**No exemplo da página de produto.** A especificação diz:
- **R1:** cada página mostra o formato, o acabamento, se é retificado, a resistência ao desgaste e ao escorregamento;
- **R2:** cada página mostra os ambientes indicados, com ícones;
- **R3:** a lista de produtos tem filtros por acabamento, tamanho e ambiente.

Ela também traz um conflito. O padrão das páginas pede que **todo produto mostre o prazo de entrega**, mas a regra da marca **proíbe prometer prazo**. O agente propõe o rótulo **"previsão de entrega"**, com uma linha explicando do que ela depende. O time de marca aprova.

**Uma variante para telas novas.** O product owner pode desenhar a tela no **Claude Design** e aprovar o layout, que serve de referência para a construção e para o teste.

### Construir

| | |
|---|---|
| **O que a pessoa de negócios faz** | Nada de técnico. Acompanha o andamento pelo pedido |
| **O que o agente faz** | Primeiro escreve um **plano**: o que muda, em que ordem e como vai provar que funciona. Só depois de o engenheiro aprovar o plano é que ele constrói |
| **Quem aprova** | O engenheiro, que aprova o plano. Nas mudanças maiores, aprova também o líder técnico |

**No exemplo da página de produto.** O plano diz que primeiro entram os campos novos no **painel onde o marketing cadastra os produtos**: o formato, o acabamento, a resistência e os ambientes. Depois vem a página que mostra esses campos, e por último os filtros.

O agente segue o **manual dos agentes** (a seção 5): o tom da marca, o padrão das páginas e o jeito de apresentar as especificações dos revestimentos. A página sai igual às outras do site.

**Vários agentes ao mesmo tempo.** Um engenheiro pode conduzir vários agentes em paralelo, cada um numa tarefa. Exemplo:
- um agente monta os campos no painel;
- outro faz a calculadora de caixas do blog.

O engenheiro deixa de digitar e passa a **orquestrar e revisar**.

### Testar

| | |
|---|---|
| **O que a pessoa de negócios faz** | Recebe uma entrega que **já foi conferida** |
| **O que o agente faz** | Confere o próprio trabalho, quantas vezes for preciso, antes de dizer que terminou: a página abre, os filtros funcionam, os números estão certos, a tela bate com o layout aprovado |
| **Quem aprova** | Ninguém precisa aprovar aqui. A prova da conferência vai anexada à entrega, e quem revisa no passo seguinte a vê |

**No exemplo do blog.** A calculadora é testada com casos conhecidos. Para 20 m², com 10% de perda no corte, e caixas de 2,16 m², o resultado tem de ser **11 caixas**: são 22 m² divididos por 2,16, arredondados para cima. O agente também abre a página, tira uma foto da tela e compara com o layout aprovado. Se algo não bate, ele ajusta e confere de novo.

**O manual dos agentes também é testado.** Uma lista de tarefas reais já feitas, como "criar a página de um porcelanato novo", é refeita pelos agentes toda vez que o manual muda. Assim, uma regra mal escrita aparece antes de chegar aos sites.

### Publicar

| | |
|---|---|
| **O que a pessoa de negócios faz** | A pessoa responsável pela publicação **libera** a página para o site de verdade |
| **O que o agente faz** | Faz a primeira revisão de toda mudança, sempre do mesmo jeito: procura erros, confere se a entrega segue a especificação e o plano, e aponta o que é importante e o que é detalhe. Também corrige o que os revisores pedem |
| **Quem aprova** | Um engenheiro aprova a mudança. Uma pessoa responsável libera a publicação |

**O caminho até o site.** Antes de chegar ao site de verdade, a página vai para um **site de teste** igual ao real, e o agente confere se tudo está saudável.

**No exemplo da página de produto.** A revisão do agente percebe que a lista de produtos busca as informações de novo a cada visita, quando o plano dizia para guardar e reaproveitar. O agente corrige, o engenheiro aprova, a página passa pelo site de teste, e a responsável libera a publicação.

### Acompanhar

| | |
|---|---|
| **O que a pessoa de negócios faz** | Recebe e decide os pedidos novos que o acompanhamento abre |
| **O que o agente faz** | Os indicadores de cada página são vigiados o tempo todo. Quando um deles sai do normal, o agente investiga, escreve um pedido novo explicando o que viu e, se uma atualização recente for a causa, **volta a versão anterior** |
| **Quem aprova** | O dono do site faz a triagem dos pedidos novos: corrigir agora, agendar ou descartar |

**Os indicadores vêm dos dados de uso do site,** no Google Analytics ou no Google BigQuery, e do próprio site:
- as visitas e o tempo de leitura dos posts;
- os cliques nos filtros e em "onde comprar";
- os pedidos de orçamento;
- os erros nas páginas.

O sistema sabe qual é o "normal" de cada indicador e só age quando ele sai bem dessa faixa.

**No exemplo da página de produto.** Depois de uma atualização, os cliques em "onde comprar" nas páginas de porcelanato caem muito abaixo do normal. O sistema percebe, volta a versão anterior da página e abre um pedido novo, explicando o que mudou e quando. O dono do site decide a correção, e o caso vira uma tarefa de teste, para não se repetir.

## 5. O conhecimento da empresa vira o "manual dos agentes"

Hoje, as regras de como fazemos as coisas ficam na cabeça das pessoas ou em documentos espalhados. No AI-native, elas viram um **manual que os agentes seguem sempre**:

| Regra | Exemplo |
|---|---|
| **A voz da marca** | Como falamos com o cliente: nada de prometer prazo; "previsão de entrega" em vez de "entrega garantida" |
| **O padrão das páginas de produto** | Toda página de porcelanato mostra o formato, o acabamento, a resistência, os ambientes indicados e as fotos de ambiente |
| **O padrão dos posts do blog** | O título com o ambiente, a dica prática no início e a chamada para os produtos indicados no fim |
| **A forma de apresentar as especificações técnicas** | Os nomes e a ordem das especificações, e como explicar cada uma em linguagem simples |

**Cada regra tem um dono,** como o time de marca, de produto ou de UX. Quando a regra muda, o dono aprova a versão nova, e **os agentes dos ~4 sites passam a seguir a regra nova ao mesmo tempo**. Escrevemos uma vez e usamos em todos os sites.

**Os dados de uso completam o manual.** O Google Analytics e o Google BigQuery mostram o que funciona no site: que posts são lidos até o fim, que filtros são usados, que páginas levam a pedidos de orçamento. Os agentes usam esses dados para **sugerir** melhorias e para **conferir** se uma mudança deu o resultado esperado.

## 6. Como vamos implantar

| Passo | O que acontece |
|---|---|
| **Medir o "antes"** | Antes de começar, medimos por algumas semanas como o trabalho flui hoje, para ter com o que comparar |
| **Um site piloto** | Começamos por um dos ~4 sites, com um time pequeno e com mudanças toda semana |
| **Em ondas** | 1. **A base:** os agentes conhecem o site, sempre trabalham com um plano aprovado e conferem o próprio trabalho. 2. **O manual dos agentes e os pedidos registrados.** 3. **As especificações geradas pelo agente,** e vários agentes ao mesmo tempo. 4. **A revisão pelos agentes e a publicação com aprovação.** 5. **O acompanhamento** com os indicadores do Google Analytics ou do BigQuery |
| **Os outros sites** | Cada um dos outros três sites aproveita o que o piloto construiu: o manual dos agentes, os modelos de registro e a forma de trabalhar |

Cada onda só termina quando entrega o que prometeu e quando o indicador dela já está sendo medido.

## 7. Como saberemos que deu certo

Vamos comparar os indicadores do piloto com a medição do "antes". **Não vamos prometer números agora:** eles saem do piloto.

| Indicador | O que mostra | De onde vem |
|---|---|---|
| **Tempo do pedido à página no ar** | Se as filas diminuíram | Os registros do processo |
| **Quantas vezes uma entrega volta para ajuste** | Se a especificação e o plano ficaram mais claros | Os registros do processo |
| **Tempo até a primeira revisão** | Se a revisão deixou de esperar | Os registros do processo |
| **Frequência de publicações** | Se o site evolui mais rápido | Os registros de publicação |
| **Tempo para corrigir um problema no site** | Se o acompanhamento percebe e reage mais cedo | Os registros do acompanhamento |
| **Resultado das páginas e posts** | Visitas, tempo de leitura, cliques nos filtros e em "onde comprar", pedidos de orçamento | Google Analytics ou Google BigQuery |

Os indicadores são lidos **em par**. Mais publicações com mais ajustes não é ganho. Publicar mais rápido **e** com as páginas trazendo mais pedidos de orçamento é.

## Glossário

| Termo | O que quer dizer |
|---|---|
| **Agente** | Um assistente de IA que executa tarefas, e não só responde |
| **Registro de intenção** | O pedido escrito de forma clara: o que se quer, por quê e com quais regras |
| **Especificação** | O que a entrega precisa fazer, com os requisitos numerados, e como vai funcionar |
| **Plano** | O passo a passo da construção, aprovado antes de começar |
| **Teste** | A conferência de que a página faz o que deveria |
| **Revisão** | A leitura de uma mudança antes de ela ir para o site |
| **Publicação** | Pôr a mudança no site de verdade |
| **Site de teste** | Uma cópia do site, onde a mudança é conferida antes da publicação |
| **Painel de conteúdo** | Onde o marketing cadastra produtos e posts |
| **Indicador** | Um número que mostra se algo vai bem, como as visitas de um post ou os cliques em "onde comprar" |
| **Manual dos agentes** | As regras da empresa, escritas para os agentes seguirem sempre |

## Onde o trabalho acontece

Para quem tiver curiosidade:
- **os agentes:** o Claude (no navegador, para quem faz pedidos) e o Claude Code (para os engenheiros);
- **os registros:** ficam no GitHub, onde o time de tecnologia guarda os sites;
- **os sites:** rodam na nuvem da AWS.

O guia técnico completo, para o time de tecnologia, está em `docs/ai-native-sdlc/`.
