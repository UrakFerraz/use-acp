# Registro de ideia de projeto: auditoria do Figma com o Agents OS

| Campo | Valor |
|---|---|
| Iniciativa | Auditoria e revisão dos protótipos, do style guide e das instruções do Figma com agentes de IA, para que as páginas e os componentes dos portais sigam fielmente o design do time de UX |
| Plataforma | **Agents OS**, já construída |
| Base | O artigo *Auditoria e Padronização de Design, do Código para o Figma*, de Huxley Dias (PUNKMETRICS) |
| Alcance | Todos os portais: revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF |
| Autor | [a preencher] |
| Área | [a preencher] |
| Patrocinador sugerido | [a preencher] |
| Data | [a preencher] |
| Situação | Ideia com a plataforma construída. Pede a aprovação de um piloto |

## 1. Resumo

O time de UX cria o design dos portais no Figma: os protótipos, o style guide e as instruções para quem constrói. Esta iniciativa usa os agentes do **Agents OS** para:
- **auditar e revisar** esse material antes da construção, para assimilar o protótipo por completo;
- **construir** as páginas e os componentes seguindo fielmente o Figma;
- **conferir** a página pronta contra o protótipo.

Nos portais que já estão no ar, o caminho também vale no sentido inverso: os agentes auditam as páginas, propõem uma versão enxuta do padrão visual e a levam ao Figma, para o time de UX ajustar.

Os papéis ficam assim:
- o time de UX cria o design e decide cada ponto da auditoria;
- a equipe de desenvolvimento conduz e orienta os agentes;
- as pessoas tomam todas as decisões que exigem julgamento.

## 2. A oportunidade

Um protótipo do Figma reúne telas, estados, variações para o celular, o style guide e as anotações do UX. Quanto mais claro e consistente esse material chega à construção, mais fiel fica a página no ar.

Com agentes, a construção ficou muito mais rápida. Para que essa velocidade também traga fidelidade ao design, os agentes precisam ler o protótipo inteiro, conhecer o style guide e os componentes que já existem, e seguir regras explícitas para usar sempre os componentes aprovados.

O artigo da PUNKMETRICS mostra o mesmo movimento a partir do código. Na auditoria de um app web próprio, o autor encontrou cerca de 8 mil classes e reduziu a paleta a 13 cores numa versão enxuta. Esses números são o relato do autor. Os nossos números saem do piloto.

## 3. A proposta

| Passo | Processo convencional | Processo com agentes |
|---|---|---|
| Receber o protótipo | A equipe lê o protótipo e tira as dúvidas com o UX durante a construção | O agente audita o protótipo, o style guide e as anotações antes da construção, e o UX decide cada ponto do relatório |
| Organizar o style guide | O style guide fica no Figma, e a equipe o traduz para o código | O style guide vira tokens e uma regra do manual dos agentes, com o UX como dono |
| Usar os componentes | A equipe procura o componente parecido e decide se reaproveita | Os componentes aprovados ficam numa vitrine no projeto, e as instruções dizem ao agente para usar só a vitrine |
| Construir | A equipe constrói cada página | A equipe orienta os agentes, que constroem seguindo o protótipo e um plano aprovado |
| Conferir | A equipe e o UX comparam a página com o Figma | O agente compara a página com a imagem do Figma, no computador e no celular, e anexa a comparação. O UX confere a fidelidade |
| Portais no ar | O padrão visual é revisto quando uma página muda | O agente audita as páginas, propõe a versão enxuta e a leva ao Figma, onde o UX ajusta |

## 4. Como o Agents OS entra

| Modo | Em linguagem simples | Exemplo nos portais |
|---|---|---|
| **Conversa com um agente** (Chat e Harness) | O agente audita um protótipo em conversa e pede permissão antes de alterar qualquer arquivo | A auditoria do protótipo da página da coleção de **porcelanatos**: as cores fora do style guide e os estados que faltam |
| **Time de agentes** (Agents Teams) | Um coordenador divide a auditoria entre especialistas, que trabalham ao mesmo tempo | A auditoria das páginas de **pisos laminados** que estão no ar: um agente cuida das cores e das fontes, outro dos componentes, outro dos estados e das instruções. O coordenador junta tudo na versão enxuta, que vai ao Figma |
| **Fábrica de software** (Software Factory) | Uma receita "do Figma à página": planejar a partir do protótipo, construir, verificar, comparar com a imagem do Figma e revisar, com portões de qualidade entre as etapas | O componente de filtro por padrão, cor e espessura do catálogo de **chapas de MDF**, construído uma vez na vitrine |
| **Quadro de tarefas** (Kanban) | O cartão "Auditar protótipo" dispara a auditoria. No fim, o cartão vai para "Revisão", e o UX decide | A landing page da linha de **metais para cozinhas gourmet**: primeiro a auditoria, depois o cartão da construção fiel |
| **Conversas e grupos com agentes** (Newio) | Um grupo em que o UX, o marketing e os agentes combinam os ajustes que a auditoria apontou | O formulário de orçamento de **todos os portais**, com os estados de erro e de envio, e a galeria de banheiros, cozinhas e áreas externas com **louças, metais e revestimentos** |

A receita "do Figma à página" é **nova**. Ela parte das receitas que a fábrica já tem, como `plan_build_test_quality` ([as receitas](../04-software-factory/adws.md)), e acrescenta a auditoria no início e a comparação visual no fim.

A plataforma **registra** cada tarefa: quem pediu, o que cada agente fez, o relatório da auditoria, a comparação visual e quem aprovou.

**O manual dos agentes** ganha a regra do design system com os tokens, a vitrine e as referências de troca, como "esta cor fixa vira o token da cor da marca". O dono é o time de UX, e a regra vale em todos os portais.

**A conferência visual** reaproveita o loop já descrito no guia: o agente abre a página, tira a imagem e compara com a imagem do Figma ([o loop de verificação](../ai-native-sdlc/04-test/loop-de-verificacao.md)).

## 5. Benefícios esperados

Os benefícios abaixo são **hipóteses a confirmar no piloto**. Este registro não promete números.

- **Páginas mais fiéis ao design do UX:** o agente constrói a partir do protótipo inteiro e confere o resultado contra ele.
- **Menos idas e vindas:** as dúvidas aparecem na auditoria, antes da construção.
- **Consistência em todos os portais:** os mesmos tokens, a mesma vitrine e o mesmo manual dos agentes.
- **O Figma e o código falando a mesma língua:** um token tem o mesmo nome no style guide e na página.
- **Componentes reaproveitados:** feitos uma vez na vitrine e usados em todos os portais.

### Como medir no piloto

| Indicador | Como medir |
|---|---|
| Pontos encontrados antes da construção | Os relatórios de auditoria |
| Entregas que voltam por diferença com o Figma | Quantos cartões voltam da coluna "Revisão" por fidelidade |
| Resultado da comparação visual | As comparações anexadas às entregas |
| Componentes reaproveitados e componentes novos | O código e a vitrine |
| Tempo do protótipo aprovado à página no ar | Do cartão "Auditar protótipo" ao cartão aprovado na coluna "Revisão" |
| Satisfação do time de UX | Uma pesquisa curta antes e depois do piloto |

Os números do piloto são comparados com páginas parecidas feitas no processo convencional.

## 6. Próximos passos e o que se pede

1. **Um piloto de 4 a 6 semanas** com um protótipo, um portal e o time de UX. [prazo a confirmar]
2. **O acesso dos agentes ao Figma** pelo conector do Figma, com o plano do Figma que libera esse acesso. [a confirmar com o time de UX]
3. **Preparar o Agents OS para o piloto:** o conector do Figma nos agentes, a receita "do Figma à página" na fábrica e a regra do design system no manual dos agentes.
4. **O tempo do time de UX** para decidir os pontos da auditoria e aprovar a versão enxuta.
5. **Um patrocinador** da iniciativa.
6. **Uma reunião de avaliação** no fim do piloto, com os indicadores da seção 5.

## 7. Referências

- *Auditoria e Padronização de Design, do Código para o Figma*, Huxley Dias (PUNKMETRICS): https://punkmetrics.com/design-do-codigo-para-o-figma/
- O registro do AI-native SDLC com o Agents OS: [registro-da-ideia.md](registro-da-ideia.md).
- A documentação do Agents OS, na pasta `docs/` do repositório. Destaques:
  - `04-software-factory/adws.md`: as receitas;
  - `06-kanban/`: o quadro de tarefas;
  - `07-newio/`: as conversas com agentes;
  - `ai-native-sdlc/04-test/loop-de-verificacao.md`: a conferência visual.
