# Plano de ajustes do material de negócios (AI-native SDLC)

Este arquivo registra as regras de tom e de conteúdo aplicadas aos arquivos desta pasta:
- os prompts do NotebookLM, no `README.md`;
- a fonte principal, `implementacao-ai-native-sdlc.md`;
- o guia do podcast, `fonte-podcast-notebooklm.md`;
- o `registro-da-ideia.md`.

As regras valem também para qualquer material novo para o time de negócios.

**Por que as fontes também mudam.** Os prompts mandam o NotebookLM usar a fonte principal. Se só os prompts mudassem, ele continuaria puxando o texto antigo da fonte.

## As regras

| Regra | Como aplicar |
|---|---|
| **Comparação conservadora, sem palavras negativas e sem rebaixar os desenvolvedores** | Sem "gargalo", "trava", "filas", "esperas", "motor de corrida parado nos pedágios", "o problema" ou "tudo feito à mão". O slide 2 é **"A oportunidade"**. A equipe de desenvolvimento aparece como quem **conduz, orienta, revisa e decide**. A tabela é **"Processo convencional × Processo com agentes"**, em termos neutros |
| **"Processo convencional"** | No lugar de "processo antigo", "como é hoje" e "tradicional" |
| **O design é do time de UX** | Na etapa Desenhar, o time de UX cria o design. O agente escreve a especificação seguindo esse design, e a construção e a conferência o usam como referência |
| **Depois da publicação, nada é revertido sem consulta** | Quando um indicador sai do normal, o agente investiga e **pergunta ao responsável** se prefere **manter, ajustar ou reverter**, e segue a decisão |
| **"Dados disponíveis para os agentes tirarem insights"** | No lugar de qualquer nome de ferramenta de dados |
| **"Todos os portais"** | No lugar de uma quantidade de sites |
| **O ganho para quem desenvolve** | A comparação do playbook (*Parallel sessions and subagents*) no lugar das frases sobre o foco do time de negócios. A frase final é **"as decisões continuam sendo nossas"** |
| **Sem calculadoras** | Nenhum exemplo de calculadora |
| **Segmentos variados** | Os exemplos se distribuem entre os portais de revestimentos cerâmicos, pisos laminados, louças e metais para banheiros, cozinhas e áreas externas, e chapas de MDF, sem se limitar a um |
| **Sem riscos e sem LGPD** | Nenhuma seção de riscos, limitações ou pontos de atenção, e nenhuma menção a dados pessoais |
| **Sem números inventados, sem marca, português do Brasil** | Sempre |

### A comparação do ganho para quem desenvolve

| Processo convencional | Processo com agentes |
|---|---|
| Um engenheiro trabalha numa tarefa por vez, e uma parte importante do dia ou da semana vai para builds, testes e revisões. Dá para alternar entre tarefas enquanto espera, mas trocar de contexto exige esforço, e por isso poucas pessoas escolhem fazer isso | Um engenheiro conduz várias sessões do Claude ao mesmo tempo, cada uma na sua tarefa, num espaço de trabalho separado. Os trabalhos que se repetem viram subagentes, ajudantes especializados com o seu contexto e as suas ferramentas. O trabalho do engenheiro passa a ser orquestrar e, com o tempo, construir e acompanhar ciclos de trabalho |

### Os exemplos de tarefa

| Tipo de tarefa | Portal | Exemplo |
|---|---|---|
| Criação de páginas | Revestimentos cerâmicos | A página de uma coleção nova de porcelanatos |
| Alteração de páginas | Pisos laminados | A classe de uso e os ambientes indicados nas páginas que já existem |
| Criação de features | Chapas de MDF | Os filtros por padrão, cor e espessura no catálogo |
| Criação de landing pages | Louças e metais | O lançamento de uma linha de metais para cozinhas gourmet |
| Criação de formulários | Todos os portais | O pedido de orçamento, com o tipo de produto, o ambiente e a quantidade |
| Criação de galerias | Louças e metais, e revestimentos | Banheiros, cozinhas e áreas externas prontos |

## Verificação

- **Busca de termos.** Os arquivos não podem ter:
  - nomes de ferramentas de dados ou uma quantidade de sites;
  - "antig", "gargalo", "trava", "fila", "pedágio" ou "motor de corrida";
  - "volta a versão anterior sozinho" ou "Claude Design";
  - "risco", "LGPD" ou "dado pessoal";
  - "calculadora".

  A exceção é o texto das regras dentro dos prompts, que diz o que não fazer.
- **Leitura.** Cada etapa diz quem aprova, o Desenhar cita o UX, o Acompanhar pergunta ao responsável e os seis tipos de tarefa aparecem em segmentos diferentes.
- **Links e diagramas.** O verificador de links passa, e o diagrama da cadeia é validado.

## Commits

| Commit | Ajuste |
|---|---|
| `33081da` | Tom cordial, design do UX, consulta depois da publicação, dados para insights, todos os portais, novas tarefas, ganho para quem desenvolve |
| `acff66d` | Retirada dos exemplos de calculadora |
| `5142df4` | Exemplos distribuídos entre todos os segmentos dos portais |
