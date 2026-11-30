# Registro de ideia de projeto: AI-native SDLC nos sites da empresa

| Campo | Valor |
|---|---|
| Iniciativa | AI-native SDLC: criar e manter os nossos sites com agentes de inteligência artificial |
| Base | O guia *The AI-native SDLC playbook*, da Anthropic, e o guia de implementação do time de tecnologia (`docs/ai-native-sdlc/`) |
| Alcance | Os ~4 sites da empresa: blog e páginas de produtos de revestimentos cerâmicos |
| Autor | [a preencher] |
| Área | [a preencher] |
| Patrocinador sugerido | [a preencher] |
| Data | [a preencher] |
| Situação | Ideia com o guia de implementação pronto. Pede a aprovação de um piloto |

## 1. Resumo

A inteligência artificial já faz a parte técnica de um site muito rápido. Mas o caminho em volta continua o mesmo: reuniões para entender o pedido, documentos escritos à mão, filas de teste e de revisão, e aprovações que esperam a próxima reunião.

Esta iniciativa propõe adotar o **AI-native SDLC** nos nossos sites. Nele, agentes de IA trabalham em **todas as etapas**, do pedido até o acompanhamento da página no ar, e as pessoas continuam tomando todas as decisões que exigem julgamento.

O guia de implementação já está pronto, com o plano em ondas, os papéis e os indicadores. O próximo passo é um **piloto num dos sites**.

## 2. O problema

Todo site passa pelas mesmas seis etapas:

**planejar → desenhar → construir → testar → publicar → acompanhar**

Hoje, cada etapa depende de pessoas passando o trabalho para outras pessoas. Quando a IA acelera só a construção, as outras etapas viram o gargalo.

Um exemplo do nosso dia a dia: o lançamento de uma **coleção nova de porcelanatos** pede as páginas de cada produto, os filtros da lista e os posts de apoio no blog. Esse lançamento leva o tempo das filas, e não o tempo do trabalho. O guia da Anthropic descreve exatamente isso: as empresas mantêm os mesmos portões de aprovação, revisões e passagens de bastão, e é isso que trava o ganho da IA.

## 3. A proposta

Redesenhar as seis etapas para que os agentes façam o trabalho repetitivo e as pessoas fiquem com as decisões. O princípio do guia: **"as pessoas continuam responsáveis por toda decisão que exige julgamento"**.

Cada etapa deixa um **registro**: o pedido, a especificação, o plano, a entrega conferida, a revisão e a publicação. O registro aceito de uma etapa dispara a seguinte. A sequência desses registros mostra, a qualquer momento, **quem pediu o quê, o que foi feito e quem aprovou**.

## 4. Como funciona

Dois pedidos de exemplo:
- **Blog:** a série de posts *"Como escolher o porcelanato certo para cada ambiente"*, com uma calculadora de quantas caixas comprar.
- **Páginas de produto:** a página de cada porcelanato com formato, acabamento, retificado, resistência e ambientes indicados, e filtros por acabamento, tamanho e ambiente na lista.

| Etapa | O que o negócio faz | O que o agente faz | Quem aprova |
|---|---|---|---|
| **Planejar** | Descreve o pedido com as próprias palavras, numa conversa com o agente | Faz as perguntas de um analista e escreve o registro do pedido. Também sugere pedidos a partir dos dados de uso do site. Exemplo: o post sobre área externa tem muitas visitas e pouca leitura até o fim | O product owner |
| **Desenhar** | Revisa a especificação, sem escrevê-la | Escreve a especificação seguindo o manual da empresa e aponta os conflitos entre regras. Exemplo: o padrão pede o prazo de entrega e a marca proíbe prometer prazo, então o agente propõe "previsão de entrega" | O product owner, com o dono de cada regra |
| **Construir** | Acompanha o andamento | Escreve um plano e só constrói depois de aprovado: os campos no painel de produtos, a página, os filtros e a calculadora | O engenheiro, e o líder técnico nas mudanças maiores |
| **Testar** | Recebe a entrega já conferida | Confere o próprio trabalho. Exemplo: a calculadora dá 11 caixas para 20 m² com 10% de perda e caixas de 2,16 m², e a página bate com o layout aprovado | A prova vai anexada à entrega |
| **Publicar** | A pessoa responsável libera a publicação | Faz a primeira revisão de toda mudança, corrige o que os revisores pedem e confere a página num site de teste | Um engenheiro aprova a mudança, e a pessoa responsável libera |
| **Acompanhar** | Decide os pedidos novos que o acompanhamento abre | Vigia os indicadores de cada página. Se os cliques em "onde comprar" caem depois de uma atualização, volta a versão anterior e abre um pedido novo | O dono do site, na triagem |

**O manual dos agentes.** As regras da empresa viram um manual que os agentes seguem sempre:
- a voz da marca;
- o padrão das páginas de produto e dos posts;
- a forma de apresentar as especificações técnicas dos revestimentos.

Cada regra tem um dono. Ela é escrita uma vez e vale nos ~4 sites ao mesmo tempo.

**Os dados de uso do site.** O **Google Analytics** e o **Google BigQuery** alimentam os agentes com os dados de uso dos sites: as páginas mais vistas, as buscas, os filtros usados, a leitura dos posts e os pedidos de orçamento. Os agentes usam esses dados para sugerir melhorias e para conferir se uma mudança deu o resultado esperado.

## 5. O que já existe

- **O guia de implementação para o time de tecnologia** (`docs/ai-native-sdlc/`). Ele cobre:
  - cada uma das seis etapas, com os modelos de registro e as configurações prontas para adaptar aos nossos sites;
  - o plano de adoção em ondas;
  - os papéis de cada pessoa;
  - o painel de indicadores.
- **O material para o time de negócios** (`docs/ai-native-sdlc/negocios/`): a explicação em linguagem simples, com os exemplos de revestimentos, e os textos para gerar a apresentação e o vídeo no NotebookLM.

## 6. Benefícios esperados

Os benefícios abaixo são **hipóteses a confirmar no piloto**. O guia da Anthropic não traz números de resultado, e este registro também não promete números.

- **Menos espera entre as etapas:** o pedido vira especificação, plano, entrega conferida e revisão, sem filas entre as áreas.
- **Mais consistência entre os sites:** o mesmo manual dos agentes nos ~4 sites.
- **Rastreabilidade:** cada mudança mostra quem pediu, o que foi feito e quem aprovou.
- **Decisões com base nos dados de uso:** as sugestões e os acompanhamentos partem do Google Analytics ou do BigQuery.
- **Publicações mais frequentes:** coleções novas, páginas e posts chegam ao site mais cedo.
- **As pessoas no que importa:** menos trabalho repetitivo, mais tempo para decidir e revisar.

## 7. Como medir no piloto

Antes do piloto, medimos o processo atual por algumas semanas, para ter com o que comparar. Os indicadores são lidos **em par**: publicar mais rápido **e** com as páginas trazendo mais pedidos de orçamento é ganho. Publicar mais com mais ajustes não é.

| Indicador | O que mostra | De onde vem |
|---|---|---|
| Tempo do pedido à página no ar | Se as filas diminuíram | Os registros do processo |
| Quantas vezes uma entrega volta para ajuste | Se a especificação e o plano ficaram mais claros | Os registros do processo |
| Tempo até a primeira revisão | Se a revisão deixou de esperar | Os registros do processo |
| Frequência de publicações | Se os sites evoluem mais rápido | Os registros de publicação |
| Tempo para corrigir uma página com problema | Se o acompanhamento reage mais cedo | Os registros do acompanhamento |
| Resultado das páginas e posts | Visitas, leitura dos posts, cliques nos filtros e em "onde comprar", pedidos de orçamento | Google Analytics ou Google BigQuery |

## 8. Como vamos implantar

1. **Medir o "antes"** no site escolhido para o piloto.
2. **Rodar o piloto em ondas,** com um time pequeno:
   1. a base: os agentes conhecem o site, trabalham com um plano aprovado e conferem o próprio trabalho;
   2. o manual dos agentes e os pedidos registrados;
   3. as especificações geradas pelo agente, e vários agentes trabalhando ao mesmo tempo;
   4. a revisão pelos agentes e a publicação com aprovação;
   5. o acompanhamento com os indicadores do Google Analytics ou do BigQuery.
3. **Levar aos outros três sites,** aproveitando o manual dos agentes, os modelos de registro e a forma de trabalhar do piloto.

Cada onda só termina quando entrega o que prometeu e quando o indicador dela já está sendo medido.

## 9. O que se pede

1. **A aprovação de um piloto** num dos sites, com um time pequeno. [prazo a confirmar]
2. **O plano Claude Team ou Enterprise** para os participantes do piloto, incluindo o product owner e as pessoas do marketing que vão fazer pedidos.
3. **Um orçamento de uso dos modelos de IA** durante o piloto. [valor a definir]
4. **Um patrocinador** da iniciativa.
5. **Acesso de leitura ao Google Analytics ou ao BigQuery** do site do piloto.
6. **Uma reunião de avaliação** no fim do piloto, com os indicadores da seção 7.

## 10. Referências

- *The AI-native SDLC playbook*, da Anthropic:
  - artigo: https://claude.com/resources/articles/the-ai-native-sdlc-playbook
  - curso na Claude Academy: https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction
- O guia de implementação para o time de tecnologia: [`docs/ai-native-sdlc/`](../README.md).
- A explicação para o time de negócios: [implementacao-ai-native-sdlc.md](implementacao-ai-native-sdlc.md).
