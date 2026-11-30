# Aplicar as novas regras ao material do Agents OS

## Contexto

O material de negócios do AI-native SDLC (`docs/ai-native-sdlc/negocios/`) foi ajustado com regras novas:
- tom cordial e conservador;
- design do UX;
- consulta ao responsável depois da publicação;
- dados para insights;
- todos os portais;
- novas tarefas como exemplo;
- o ganho para quem desenvolve;
- sem calculadoras;
- segmentos variados.

Agora você quer:
1. **guardar esse plano como `.md`**;
2. **aplicar as mesmas regras ao material do Agents OS**, que é o Agents OS em `docs/apresentacao/`. Esse material tem:
   - o registro da ideia;
   - a fonte dos slides;
   - a fonte do podcast;
   - o README com os prompts de slides, podcast e vídeo.

O projeto passa a se chamar **Agents OS** em todo este material (antes, Vastness of Agents). O nome na tela do demo (`demo/components/app-sidebar.tsx`) não muda aqui.

## Passo 1: salvar o plano anterior

O arquivo é `docs/ai-native-sdlc/negocios/PLANO-DE-AJUSTES.md`. Ele registra as regras aplicadas ao material do AI-native SDLC, já com os ajustes que vieram depois do plano:
- a tabela de regras;
- o ganho para quem desenvolve;
- a retirada das calculadoras;
- a segmentação por portais;
- a verificação.

Ele também ganha um link no `negocios/README.md`.

## Passo 2: o material do Agents OS

### As regras (as mesmas, com as suas respostas de agora)

| Regra | Aplicação no Agents OS |
|---|---|
| **Tom cordial e conservador** | Sem palavras negativas sobre as equipes ou o processo convencional, e sem rebaixar os desenvolvedores. Saem "o problema", "travar", "gargalo", "filas", "espera", "motor de corrida parado no pedágio" e "tudo à mão". O slide 2 vira "A oportunidade". A tabela vira "Processo convencional × Processo com agentes", em termos neutros |
| **"Processo convencional"** | No lugar de "tradicional", "antigo" e "jeito tradicional", em todo o texto |
| **Design do UX** | O time de UX cria o design, e o fluxo segue esse design. Na Fábrica e no Kanban, a especificação parte do design do UX. Sai qualquer menção a um agente desenhando a tela, inclusive o "Claude Design" |
| **Depois da publicação** | Nada é revertido sem consulta: o agente explica o que viu e pergunta ao responsável se prefere manter, ajustar ou reverter. Como o protótipo não tem essa etapa pronta, o Acompanhar aparece **como parte da proposta**, sem dizer que já existe |
| **Dados para insights** | "Dados disponíveis para os agentes tirarem insights", sem nomes de ferramentas |
| **Todos os portais** | Sem quantidade de sites |
| **O ganho para quem desenvolve** | A comparação do playbook, entre uma tarefa por vez e várias sessões com ajudantes especializados, conduzidas por quem orquestra. Ela substitui as frases sobre o foco do time de negócios ("as pessoas no que importa", "a IA faz o trabalho repetitivo"). A frase final passa a ser **"as decisões continuam sendo nossas"** |
| **Sem riscos e sem LGPD** (sua resposta) | Saem a seção "Riscos e controles" do registro, as menções a segurança, a dados pessoais, à LGPD e a dados sensíveis, e as perguntas do podcast sobre erro e risco |
| **Sem "o que ainda não existe"** (sua resposta) | Saem as menções a protótipo local, sem login, sem vigia da produção e "ainda não pronto", nos slides, no podcast, no registro e nos prompts |
| **Sem custo** (sua resposta) | Saem os 171,6 milhões de tokens, os US$ 165 e "quanto custa". A Observability fica como **transparência**: o registro do que cada tarefa usou e de quem pediu, o que foi feito e quem aprovou, sem valores |
| **Novos exemplos, em vários segmentos** (sua resposta) | O "exportar o relatório de vendas para Excel" sai. Cada modo do Agents OS ganha uma tarefa de um segmento (abaixo) |
| **Sem calculadoras** | Nenhuma |
| Mantidas | Sem números inventados, sem marca, português do Brasil |

### Os exemplos por modo

| Modo | Tarefa | Segmento |
|---|---|---|
| **Conversa com um agente** (Chat e Harness) | Alteração de páginas: incluir a classe de uso e os ambientes indicados nas páginas de pisos laminados. O agente pede permissão antes de alterar | Pisos laminados |
| **Time de agentes** (Agents Teams) | Criação de galeria: a galeria de banheiros, cozinhas e áreas externas. O coordenador divide o trabalho: um agente organiza as fotos no layout do UX, outro escreve as legendas no tom da marca | Louças e metais, e revestimentos |
| **Fábrica de software** (Software Factory) | Criação de features: os filtros por padrão, cor e espessura no catálogo de chapas de MDF, numa receita completa (planejar a partir do design do UX, construir, testar, revisar, documentar) | Chapas de MDF |
| **Quadro de tarefas** (Kanban) | Criação de landing page: o cartão "Landing page da linha de metais para cozinhas gourmet" vai para "Em andamento", o agente escolhe a receita, e o cartão chega a "Revisão" para uma pessoa decidir | Louças e metais |
| **Conversas e grupos com agentes** (Newio) | Criação de formulário e de páginas: no grupo "Lançamentos", o marketing, o UX e os agentes combinam o formulário de orçamento (tipo de produto, ambiente, quantidade) e a página da coleção nova de porcelanatos, e o agente lembra do que foi combinado | Todos os portais e revestimentos cerâmicos |

### Arquivos

1. **`docs/apresentacao/fonte-slides-notebooklm.md`:**
   - **Instruções:** acrescentam as regras de tom e de conteúdo.
   - **Glossário:** ganha "design (do UX)", "subagente" e "espaço de trabalho separado". Saem "token" e o custo.
   - **Exemplo contínuo:** vira "um ciclo de lançamentos nos portais", com as tarefas acima.
   - **Os slides, cerca de 12:**
     1. título;
     2. a oportunidade;
     3. as seis etapas como uma obra;
     4. processo convencional × processo com agentes;
     5. o Agents OS;
     6. a conversa com um agente;
     7. o time de agentes;
     8. a fábrica de software, com o design do UX;
     9. o quadro de tarefas;
     10. as conversas e os grupos;
     11. o que muda para quem desenvolve;
     12. transparência e acompanhamento, com a consulta ao responsável (manter, ajustar ou reverter), os dados para insights e todos os portais;
     13. próximos passos e o pedido do piloto.
   - **O que sai:** a seção "O que ainda não existe" e o slide de custo. O slide 12 (pessoas no controle) se junta ao slide 12 novo.
2. **`docs/apresentacao/fonte-podcast-notebooklm.md`:**
   - **Instruções:** as mesmas regras.
   - **Blocos:**
     - a abertura em tom de oportunidade;
     - o processo convencional em termos neutros;
     - os cinco modos com as novas tarefas;
     - um bloco "o que muda para quem desenvolve" no lugar de "custo e transparência";
     - um bloco de acompanhamento e transparência no lugar de "riscos e o que falta";
     - o fechamento.
   - **Perguntas do anfitrião:** saem "quanto custa?", "e se o agente errar?" e "já dá para usar amanhã?". Ficam "isso substitui programadores?", com a resposta pelo ganho para quem desenvolve, e "quem decide?". Entram "qual é o papel do UX?" e "o que acontece depois que a página vai ao ar?".
   - **Analogias:** sem o motor de corrida.
3. **`docs/apresentacao/registro-da-ideia.md`:**
   - **O que muda:** o problema vira oportunidade; a tabela de etapas segue as novas regras; os modos ganham os novos exemplos; os benefícios incluem o resultado para quem desenvolve; o "como medir" sai sem custo em dinheiro.
   - **O que sai:** a seção 7 "Estado atual e limites", a seção 8 "Riscos e controles" e as menções a LGPD, dados sensíveis e custo.
   - **O que se pede:** a frase "aprovação para preparar o protótipo para uso compartilhado" vira "preparar o Agents OS para o piloto", sem falar em limites.
4. **`docs/apresentacao/README.md`:** os prompts de slides, podcast e vídeo, e a versão curta do vídeo, reescritos com as regras. A descrição dos arquivos é atualizada. O vídeo já não falava de custo, e continua assim.

## Verificação

- Um `grep` nos quatro arquivos de `docs/apresentacao/` não pode achar:
  - `risco`, `LGPD`, `dado pessoal`, `sensív`, `segurança`;
  - `ainda não existe`, `protótipo local`, `sem login`, `vigia`;
  - `171`, `US\$`, `token`, `custo`;
  - `Excel`, `calculadora`;
  - `tradicional`, `antig`, `gargalo`, `trava`, `fila`, `pedágio`, `motor de corrida`, `o problema`;
  - `Google Analytics`, `BigQuery`, `4 sites`.

  A exceção é o texto das regras dentro dos prompts, que cita o que **não** fazer.
- **Uma leitura conferindo:**
  - cada modo tem uma tarefa de um segmento;
  - o UX aparece como autor do design;
  - o Acompanhar pergunta ao responsável;
  - o slide "o que muda para quem desenvolve" existe.
- **Links:** o verificador de links passa.
- **Commit** no `docs/ai-native-sdlc`, que contém `docs/apresentacao/` porque saiu do `docs/projeto`, sem o `demo/components/app-sidebar.tsx`. Sem push até você pedir.
