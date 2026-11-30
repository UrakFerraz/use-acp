# AI-native SDLC para o time de negócios

Este é o material para apresentar o AI-native SDLC ao time de negócios no **NotebookLM**, com uma **apresentação de slides** e um **vídeo**. A linguagem é de negócios, e os exemplos vêm do blog e das páginas de produtos de revestimentos cerâmicos.

| Arquivo | Para quê |
|---|---|
| [implementacao-ai-native-sdlc.md](implementacao-ai-native-sdlc.md) | A fonte principal. Explica, sem jargão, como vamos implementar o AI-native SDLC nos nossos sites. Acompanha dois pedidos do começo ao fim: a série de posts *Como escolher o porcelanato certo para cada ambiente*, com a calculadora de caixas, e as páginas de porcelanato com as especificações técnicas e os filtros |
| [registro-da-ideia.md](registro-da-ideia.md) | O registro formal da ideia na empresa: problema, proposta, como funciona, o que já existe, benefícios a medir, implantação e o que se pede. Os campos `[a preencher]` são seus |
| Este README | Como gerar no NotebookLM, e os textos de personalização dos slides e do vídeo |

## As fontes do notebook

Suba no NotebookLM:
1. **`implementacao-ai-native-sdlc.md`**, a fonte principal;
2. **a URL do artigo**: https://claude.com/resources/articles/the-ai-native-sdlc-playbook.

**Não suba as outras páginas do guia** (`00-visao-geral` a `07-implantacao`). Elas são técnicas, têm arquivos de configuração, código, seções de riscos e menções a dados pessoais, e o NotebookLM puxaria esse conteúdo para a apresentação. A fonte principal já traz o que importa delas, em linguagem de negócios.

## Como gerar

Os nomes dos botões podem mudar entre versões do NotebookLM.

1. **Slides:** em **Studio**, escolha a apresentação de slides, abra a personalização e cole o texto abaixo.
2. **Vídeo:** em **Studio**, escolha o **Video Overview** (resumo em vídeo) e abra a personalização. Escolha:
   - o idioma português;
   - o formato de explicação, o mais completo;
   - se houver opção de estilo visual, um estilo limpo, como quadro branco ou ilustração.

   Depois cole o texto abaixo. Se o campo recusar o texto por ser longo, use a versão curta.
3. **Revise o resultado.** Se aparecer algum número de resultado, ou algum risco ou limitação, peça para gerar de novo, reforçando essas regras.

### Texto para personalizar os slides

```text
Crie uma apresentação de cerca de 12 slides, em português do Brasil, para o time de negócios de uma fabricante de revestimentos cerâmicos, que não conhece a linguagem técnica de desenvolvimento de software. Use "implementacao-ai-native-sdlc.md" como fonte principal e o artigo "The AI-native SDLC playbook" como apoio. Explique cada termo técnico na primeira vez, com linguagem do dia a dia. Cada slide tem um título curto, de 3 a 4 tópicos e uma sugestão de imagem.

Siga esta ordem:
1. Título: do pedido à página no ar, com agentes de IA.
2. O problema: a IA ficou rápida, mas o caminho em volta continua o mesmo (o motor de corrida parado nos pedágios).
3. As seis etapas do ciclo como a obra de uma loja: planejar, desenhar, construir, testar, publicar, acompanhar.
4. Como é hoje e como passa a ser, etapa por etapa, com o princípio: as decisões continuam sendo nossas.
5. A cadeia de registros: cada etapa deixa um registro, e o registro mostra quem pediu o quê e quem aprovou.
6. Planejar e desenhar, com o pedido do blog ("Como escolher o porcelanato certo para cada ambiente") e a sugestão vinda dos dados do Google Analytics ou do BigQuery.
7. Construir e testar, com a página do porcelanato (formato, acabamento, resistência, ambientes, filtros) e a calculadora de caixas (20 m² com 10% de perda e caixas de 2,16 m² dão 11 caixas).
8. Publicar: os agentes revisam primeiro, um engenheiro aprova e uma pessoa responsável libera.
9. Acompanhar: os indicadores do Google Analytics ou do BigQuery são vigiados, e um desvio volta a versão anterior e abre um pedido novo.
10. O manual dos agentes: as regras de marca e o padrão das páginas e dos posts, escritos uma vez e usados nos 4 sites.
11. Como vamos implantar: medir o "antes", um site piloto em ondas, depois os outros sites.
12. Como saberemos que deu certo: os indicadores em par, e o pedido de aprovação do piloto.

Regras: não cite riscos, limitações ou pontos de atenção. Não fale de dados pessoais. Não invente números de resultado, economia ou prazo. Use sempre exemplos de revestimentos cerâmicos: porcelanato, acabamento, formato, ambiente, quantidade de caixas, coleção nova, posts do blog e páginas de produto.
```

### Texto para personalizar o vídeo

```text
Crie um vídeo explicativo de 6 a 8 minutos, em português do Brasil, para o time de negócios de uma fabricante de revestimentos cerâmicos, sem linguagem técnica. Um narrador explica com analogias do dia a dia e explica cada termo técnico na primeira vez. Use "implementacao-ai-native-sdlc.md" como fonte principal. Acompanhe do começo ao fim dois pedidos: a série de posts do blog "Como escolher o porcelanato certo para cada ambiente", com a calculadora de quantas caixas comprar, e as páginas de porcelanato com as especificações técnicas, os ambientes indicados e os filtros por acabamento e tamanho.

Siga 6 cenas, nesta ordem:
1. O gancho: a IA já faz a parte técnica de um site muito rápido, mas o lançamento de uma coleção nova ainda espera reuniões, documentos e filas. É um carro de corrida parado em todos os pedágios.
2. As seis etapas como a obra de uma loja, e o que muda no AI-native: os agentes fazem o trabalho repetitivo, e as decisões continuam sendo nossas.
3. Planejar e desenhar: a analista de marketing conversa com o agente e o pedido vira um registro claro. Os dados do Google Analytics ou do BigQuery ajudam a sugerir o que melhorar. O agente escreve a especificação seguindo o manual da marca e propõe "previsão de entrega" quando duas regras não combinam.
4. Construir e testar: o agente faz um plano aprovado antes de construir, monta os campos no painel de produtos e a página, e confere tudo sozinho. A calculadora dá 11 caixas para 20 m² com 10% de perda, e a página bate com o layout aprovado.
5. Publicar e acompanhar: os agentes revisam, um engenheiro aprova, uma pessoa libera. Depois, os indicadores do Google Analytics ou do BigQuery são vigiados. Se os cliques em "onde comprar" caem depois de uma atualização, o sistema volta a versão anterior e abre um pedido novo.
6. O fechamento: o manual dos agentes vale para os 4 sites, a implantação começa por um site piloto com a medição do "antes", e a frase "o agente faz o trabalho repetitivo; as decisões continuam sendo nossas".

Visual: ícones e diagramas simples; o cartão do pedido andando pelas seis etapas; uma página de produto de porcelanato com filtros de acabamento e tamanho; uma esteira de etapas com uma luz verde em cada conferência; fotos de ambientes com revestimentos. Nada de código na tela.

Regras: não cite riscos, limitações ou pontos de atenção. Não fale de dados pessoais. Não invente números de resultado, economia ou prazo.
```

**Versão curta,** se o campo de personalização tiver limite de tamanho:

```text
Vídeo explicativo de 6 a 8 minutos, em português do Brasil, para o time de negócios de uma fabricante de revestimentos cerâmicos, sem jargão. Mostre as seis etapas do AI-native SDLC seguindo "implementacao-ai-native-sdlc.md", com os exemplos do post do blog sobre porcelanato (com a calculadora de caixas) e das páginas de produto com filtros. Mostre os dados do Google Analytics ou do BigQuery sugerindo melhorias e vigiando os indicadores. Não cite riscos nem dados pessoais, não invente números, e termine com o site piloto e a frase "as decisões continuam sendo nossas".
```
