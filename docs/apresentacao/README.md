# Apresentação: AI-native SDLC com o Vastness of Agents

Material para apresentar o projeto ao **time de negócios** e registrar a ideia na empresa. Ele mostra como o **AI-native SDLC** pode ser melhor que o ciclo tradicional de desenvolvimento de software, e como cada modo do Vastness of Agents entra nesse ciclo. A base é o guia [*The AI-native SDLC playbook*](https://academy.claude.com/courses/ai-native-sdlc-playbook/introduction), da Anthropic.

| Arquivo | Para quê |
|---|---|
| [registro-da-ideia.md](registro-da-ideia.md) | O registro formal da ideia na empresa: problema, proposta, o que já existe, benefícios a medir, limites, riscos e o que se pede. Os campos `[a preencher]` são seus |
| [fonte-slides-notebooklm.md](fonte-slides-notebooklm.md) | A fonte da apresentação no NotebookLM: 13 slides roteirizados, um glossário sem jargão e um exemplo que atravessa a apresentação |
| [fonte-podcast-notebooklm.md](fonte-podcast-notebooklm.md) | A fonte do áudio no estilo podcast: o arco da conversa em 7 blocos (cerca de 15 min), as perguntas do anfitrião com as respostas e as analogias |

Os três documentos usam a mesma correspondência entre as etapas do ciclo e os recursos do projeto, e o mesmo exemplo ("exportar o relatório de vendas para Excel"). Cada um funciona sozinho, porque o NotebookLM lê cada arquivo como uma fonte separada.

## Como gerar no NotebookLM

Os nomes dos botões podem mudar entre versões do NotebookLM.

1. **Crie um notebook** e suba como fontes os três arquivos `.md` desta pasta. Se quiser, acrescente a URL do guia.
2. **Slides:** em **Studio**, escolha a apresentação de slides, abra a personalização e cole o texto abaixo.
3. **Podcast:** em **Studio**, escolha o **Audio Overview** (resumo em áudio), abra **Personalizar**, escolha o idioma português e a duração mais longa disponível, e cole o texto abaixo.
4. **Revise o resultado.** Se aparecer algum número que não está nas fontes, peça para gerar de novo, reforçando a regra dos números.

### Texto para personalizar os slides

```text
Crie uma apresentação de cerca de 12 slides, em português do Brasil, para o time de negócios, sem conhecimento técnico. Siga a ordem e o conteúdo de "fonte-slides-notebooklm.md". Use linguagem do dia a dia e explique cada termo técnico na primeira vez. Cada slide tem um título curto e de 3 a 4 tópicos. Use o exemplo do pedido "exportar o relatório de vendas para Excel" como fio condutor. Não invente números de produtividade, economia ou prazo: o único número real é o exemplo de custo (171,6 milhões de tokens, por volta de US$ 165). Termine com os próximos passos e o pedido de um piloto.
```

### Texto para personalizar o podcast

```text
Siga o guia "fonte-podcast-notebooklm.md": cerca de 15 minutos, em português do Brasil, num tom leve de conversa. Um anfitrião de negócios, curioso e um pouco cético, faz as perguntas da tabela de perguntas. Uma especialista explica com as analogias do guia, sem jargão. Siga os 7 blocos na ordem e acompanhe o pedido "exportar o relatório de vendas para Excel" no jeito tradicional e com o Vastness of Agents. Não invente números: o único número real é o exemplo de custo. Fale também do que ainda não existe (protótipo local, sem login, sem vigia da produção). Termine com o pedido de um piloto e a frase "a IA faz o trabalho repetitivo; as decisões continuam sendo nossas".
```

## De onde vêm os fatos

Tudo o que os documentos dizem sobre o projeto está na documentação técnica desta pasta `docs/`:
- [Chat](../01-chat/README.md) e [Harness](../02-harness/README.md): a conversa com um agente e os pedidos de permissão;
- [Agents Teams](../03-agents-teams/README.md): o coordenador e os membros;
- [Software Factory](../04-software-factory/README.md) e as [12 receitas (ADWs)](../04-software-factory/adws.md): as etapas, os portões de qualidade e a regra de só gravar com os testes passando;
- [Kanban](../06-kanban/README.md): o cartão, o agente que escolhe a receita e a coluna de revisão;
- [Newio](../07-newio/README.md) e [Memória e contexto](../08-memoria-e-contexto/README.md): os grupos com agentes, a memória e a permissão do dono;
- [Observability](../05-observability/README.md): tokens e custo;
- [Produção na AWS](../09-producao-aws/README.md): os limites atuais e o caminho para a nuvem.
