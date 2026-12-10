# Registro de ideia de projeto: auditoria do Figma e páginas fiéis aos protótipos

| Campo | Valor |
|---|---|
| Iniciativa | Auditoria e revisão dos protótipos, do style guide e das instruções do Figma com agentes de IA, para que as páginas e os componentes dos portais sigam fielmente o design do time de UX |
| Base | O artigo *Auditoria e Padronização de Design, do Código para o Figma*, de Huxley Dias (PUNKMETRICS), e o guia de implementação do AI-native SDLC (`docs/ai-native-sdlc/`) |
| Alcance | Todos os portais da empresa: revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF |
| Autor | [a preencher] |
| Área | [a preencher] |
| Patrocinador sugerido | [a preencher] |
| Data | [a preencher] |
| Situação | Ideia. Pede a aprovação de um piloto |

## 1. Resumo

O time de UX cria o design dos portais no Figma. Lá estão:
- os protótipos das páginas;
- o style guide, com as cores, as fontes, os espaçamentos e os componentes;
- as instruções e as anotações para quem constrói.

Esta iniciativa coloca agentes de IA para **auditar e revisar esse material antes da construção**. Eles assimilam o protótipo por completo, apontam o que precisa de uma decisão do UX e depois **constroem as páginas e os componentes seguindo fielmente o Figma**. No fim, conferem a página pronta contra o protótipo.

O caminho também vale no sentido inverso. Nos portais que já estão no ar, os agentes auditam as páginas, propõem uma versão enxuta do padrão visual e a levam ao Figma, para o time de UX ajustar. Assim, o Figma e o código passam a falar a mesma língua.

Os papéis continuam os mesmos:
- o time de UX cria o design e decide cada ponto da auditoria;
- a equipe de desenvolvimento conduz e orienta os agentes;
- as pessoas tomam todas as decisões que exigem julgamento.

## 2. A oportunidade

Um protótipo do Figma reúne muita informação: telas, estados, variações para o celular, o style guide e as anotações do UX. Quanto mais **claro e consistente** esse material chega à construção, mais fiel fica a página no ar, e menos idas e vindas acontecem entre o UX e a equipe de desenvolvimento.

Com agentes de IA, a construção ficou muito mais rápida. Para que essa velocidade também traga fidelidade ao design, os agentes precisam:
- **ler o protótipo inteiro,** e não só a tela principal;
- **conhecer o style guide** e os componentes que já existem;
- **seguir regras explícitas,** para usar sempre os componentes aprovados.

O artigo da PUNKMETRICS mostra o mesmo movimento a partir do código. O autor fez a auditoria de um app web próprio, encontrou cerca de 8 mil classes e vários padrões de card e de borda, e reduziu a paleta a 13 cores numa versão enxuta. Esses números são o relato do autor sobre o produto dele. Os nossos números saem do piloto.

## 3. A proposta

O fluxo tem cinco passos. Os agentes auditam, propõem e constroem, e o time de UX decide tudo o que é design.

1. **Auditoria do Figma.** O agente lê o protótipo, o style guide e as anotações pelo conector do Figma e entrega um relatório com:
   - as cores e as fontes que não estão no style guide;
   - os componentes muito parecidos entre si, que podem virar um só;
   - os estados que ainda não foram desenhados, como erro, lista vazia, carregando e celular;
   - as instruções que permitem mais de uma leitura;
   - o que já existe na biblioteca de componentes e o que é novo.

   O time de UX decide cada ponto: ajustar o protótipo, aceitar a variação ou esclarecer a instrução.
2. **O style guide em tokens e no manual dos agentes.** As cores, a tipografia, os espaçamentos, as bordas e os componentes viram **tokens**, nomes únicos para cada valor do design, e uma regra do manual dos agentes. O dono dessa regra é o time de UX. Ela detalha o "design system do UX", que já faz parte do manual.
3. **A vitrine de componentes.** Os componentes e os comportamentos aprovados ficam numa vitrine dentro do próprio projeto do portal, ao lado do código. O agente consulta a vitrine antes de criar qualquer coisa.
4. **Regras explícitas para os agentes.** As instruções de cada portal dizem, por exemplo: *"para criar um componente de tela, use sempre o design system do UX e os componentes da vitrine"*. Com isso, o agente usa o que foi aprovado em vez de criar uma variação.
5. **A construção fiel e a conferência.** O agente constrói a página seguindo o protótipo e confere o resultado contra a imagem do Figma, tela por tela, no computador e no celular. A entrega chega à revisão com a comparação anexada.

**Nos portais que já estão no ar, o sentido é do código para o Figma:**
1. O agente audita as páginas e monta a vitrine com as cores, as fontes e os componentes encontrados, e com as variações.
2. Propõe uma **versão enxuta**: o que é igual, o que é muito parecido e o que pode sair.
3. Escreve as **referências de troca**, por exemplo "esta cor fixa vira o token da cor da marca", para que os agentes saibam o que foi trocado.
4. Leva o resultado ao Figma, onde o time de UX ajusta e aprova. A partir daí, o Figma é a referência de novo.

## 4. Como funciona

Os exemplos são tarefas da rotina dos portais:

| Segmento | Exemplo |
|---|---|
| Revestimentos cerâmicos | A auditoria do protótipo da página de uma coleção nova de porcelanatos, antes da construção |
| Pisos laminados | A auditoria das páginas que já estão no ar, que vira a versão enxuta e volta ao Figma |
| Chapas de MDF | O componente de filtro por padrão, cor e espessura, definido uma vez na vitrine e usado no catálogo |
| Louças e metais | A landing page da linha de metais para cozinhas gourmet, construída fiel ao protótipo e conferida pela imagem do Figma |
| Todos os portais | O formulário de orçamento, com os estados de erro e de envio que a auditoria pediu ao UX |
| Louças, metais e revestimentos | A galeria de banheiros, cozinhas e áreas externas prontos, conferida contra o layout do UX |

| Passo | O que o UX ou o negócio faz | O que o agente faz | Quem aprova |
|---|---|---|---|
| **Auditar o protótipo** | O time de UX entrega o protótipo, por exemplo o da página da coleção de porcelanatos | Lê as telas, o style guide e as anotações, e entrega o relatório: cores fora do style guide, componentes parecidos, estados que faltam e instruções que pedem esclarecimento | O time de UX decide cada ponto |
| **Organizar o style guide** | O time de UX revisa a proposta | Transforma o style guide em tokens e na regra do design system no manual dos agentes | O time de UX, dono da regra |
| **Montar a vitrine** | Acompanha | Coloca os componentes aprovados na vitrine do portal, como o filtro do catálogo de chapas de MDF | O time de UX e o líder técnico |
| **Construir** | Acompanha o andamento | Escreve um plano e constrói depois de aprovado, usando só os tokens e os componentes da vitrine, por exemplo a landing page da linha de metais | O engenheiro, e o líder técnico nas mudanças maiores |
| **Conferir** | Recebe a entrega já conferida | Compara a página com a imagem do Figma, no computador e no celular, e anexa a comparação. No formulário de orçamento, confere também os estados de erro e de envio | O time de UX confere a fidelidade, e um engenheiro aprova a mudança |
| **Levar de volta ao Figma** (portais no ar) | O time de UX ajusta no Figma | Audita as páginas de pisos laminados, propõe a versão enxuta, escreve as referências de troca e leva o resultado ao Figma | O time de UX |

## 5. O que já existe

- **O guia de implementação do AI-native SDLC** ([`docs/ai-native-sdlc/`](../README.md)). Ele já traz várias peças que esta ideia reaproveita:
  - o **manual dos agentes**, com a regra do design system do UX ([requisitos e design](../02-design/requisitos-e-design.md));
  - a **fonte da verdade**: o Figma guarda as telas, e o link vai na especificação ([a fonte da verdade](../03-build/fonte-da-verdade.md));
  - a **conferência visual**: o agente abre a página, tira a imagem e compara com a imagem do Figma ([o loop de verificação](../04-test/loop-de-verificacao.md)).
- **O registro do AI-native SDLC** ([registro-da-ideia.md](registro-da-ideia.md)), que propõe as seis etapas com agentes. Esta ideia aprofunda as etapas Desenhar, Construir e Testar.
- **O artigo de referência,** com o passo a passo da auditoria, da versão enxuta e da ida ao Figma.

## 6. Benefícios esperados

Os benefícios abaixo são **hipóteses a confirmar no piloto**. Este registro não promete números.

- **Páginas mais fiéis ao design do UX:** o agente constrói a partir do protótipo inteiro e confere o resultado contra ele.
- **Menos idas e vindas:** as dúvidas aparecem na auditoria, antes da construção, e o UX decide uma vez.
- **Consistência em todos os portais:** os mesmos tokens, a mesma vitrine e o mesmo manual dos agentes.
- **O Figma e o código falando a mesma língua:** um token tem o mesmo nome no style guide e na página.
- **Componentes reaproveitados:** o filtro, o card de produto e o formulário são feitos uma vez e usados em todos os portais.
- **Um style guide vivo:** a versão enxuta dos portais no ar volta ao Figma e passa a orientar as páginas novas.

## 7. Como medir no piloto

Antes do piloto, medimos por algumas semanas como as páginas saem no processo convencional, para ter com o que comparar.

| Indicador | O que mostra | De onde vem |
|---|---|---|
| Pontos encontrados na auditoria antes da construção | A clareza com que o protótipo chega à construção | Os relatórios de auditoria |
| Entregas que voltam por diferença com o Figma | A fidelidade da construção | Os registros de revisão |
| Resultado da comparação visual | O quanto a página fica igual à imagem do Figma | As comparações anexadas às entregas |
| Componentes reaproveitados da vitrine e componentes novos | A consistência entre as páginas e os portais | O código e a vitrine |
| Tempo do protótipo aprovado à página no ar | A fluidez do caminho | Os registros do processo |
| Satisfação do time de UX | Se a página no ar representa o design | Uma pesquisa curta antes e depois do piloto |

## 8. Como vamos implantar

1. **Medir o "antes"** num portal e num protótipo escolhidos para o piloto.
2. **Rodar o piloto em ondas:**
   1. a auditoria do protótipo e o relatório para o time de UX;
   2. o style guide em tokens, a regra do design system no manual dos agentes e a vitrine de componentes;
   3. a construção fiel com a conferência visual, e a auditoria de um portal no ar com a volta ao Figma.
3. **Levar a todos os portais,** aproveitando os tokens, a vitrine e as regras do piloto.

Cada onda termina quando entrega o que prometeu e quando o indicador dela já está sendo medido.

## 9. O que se pede

1. **A aprovação de um piloto** com um protótipo e um portal. [prazo a confirmar]
2. **O acesso dos agentes ao Figma** pelo conector do Figma, com o plano do Figma que libera esse acesso. [a confirmar com o time de UX]
3. **O tempo do time de UX** para decidir os pontos da auditoria e aprovar a versão enxuta.
4. **Um patrocinador** da iniciativa.
5. **Uma reunião de avaliação** no fim do piloto, com os indicadores da seção 7.

## 10. Referências

- *Auditoria e Padronização de Design, do Código para o Figma*, Huxley Dias (PUNKMETRICS): https://punkmetrics.com/design-do-codigo-para-o-figma/
- *The AI-native SDLC playbook*, da Anthropic: https://claude.com/resources/articles/the-ai-native-sdlc-playbook
- O guia de implementação para o time de tecnologia: [`docs/ai-native-sdlc/`](../README.md).
- O registro do AI-native SDLC: [registro-da-ideia.md](registro-da-ideia.md).
