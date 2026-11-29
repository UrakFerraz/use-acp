# Times e membros

Tudo está em `demo/teams-acp/teams.ts`.

## Membros

Um membro (`MemberSpec`) é um agente ACP já rodando, atrás de um hub:

| Campo | Para quê |
|---|---|
| `id`, `name` | O id vira o nome da ferramenta (`ask_<id>`), e o nome aparece nos cards |
| `wsUrl` | O hub do agente |
| `description` | O que o supervisor fica sabendo sobre o membro: no que ele é bom |
| `instructions` | Um briefing fixo, posto antes de toda tarefa. Serve para membros com papel definido |
| `model`, `effort` | Modelo e esforço preferidos, comparados com o que o agente oferece |

| Membro | Hub | Descrição dada ao supervisor |
|---|---|---|
| `opencode` | 3006 | Bom em escrever e refatorar código num repositório |
| `claude` | 3003 | Bom em ler código desconhecido, revisar e explicar |
| `agy` | 3007 | Gemini, via Antigravity. Bom em busca, análise e contexto longo |
| `geo-visibility`, `geo-platform`, `geo-technical`, `geo-content`, `geo-schema` | 3003 | Especialistas da auditoria GEO, cada um uma sessão própria do Claude Code. Rodam em **Sonnet com esforço médio**, porque a auditoria abre cinco sessões ao mesmo tempo |

### Como o modelo e o esforço de um membro são escolhidos

Ao conectar, o `AcpMember` lê as opções que o agente ofereceu no `session/new` e aplica primeiro o modelo, depois o esforço (`demo/teams-acp/session-config.ts`). A ordem importa: no Claude Code, as opções de esforço dependem do modelo atual. Agentes chamam o mesmo modelo de jeitos diferentes, como "sonnet", "claude-sonnet-4-5" ou "Sonnet 4.5", então a comparação segue esta ordem:

1. um id ou nome igual;
2. se não houver, um nome que **contém** o pedido;
3. se nada bater, o padrão do agente fica como está.

O que o agente realmente usou fica em `running` e vai para a observability.

## Times

| Time | Membros | Para quê |
|---|---|---|
| `opencode-solo` (padrão) | OpenCode | Um membro só |
| `pair` | OpenCode + Claude Code | OpenCode escreve, Claude revisa |
| `full-team` | OpenCode + Claude Code + Antigravity | Os três agentes gerais |
| `geo-audit` | Os cinco especialistas GEO | Auditoria de um site para buscas com IA |

O time é a opção de sessão **`team`** (`teamConfigOptions`), uma lista que o demo desenha no grupo Agents Teams da barra lateral. A escolha não foi feita pelo roteamento de agentes do `deepagents-acp`, que lê `configOptions` no `session/new`, porque o SDK do ACP descarta esse campo antes de ele chegar.

## O prompt do supervisor

`systemPrompt(team, members)` monta:

- **Quem é.** O líder de um time de agentes de código, que **não edita o repositório sozinho**.
- **A data de hoje.** Um modelo não tem relógio e, sem ela, dataria um relatório pelos dados de treino.
- **A lista de membros,** com a ferramenta e a descrição de cada um.
- **Como trabalhar:**
  - dividir e delegar com todo o contexto, porque os membros não veem a conversa;
  - chamar várias ferramentas **na mesma mensagem** quando as tarefas forem independentes;
  - usar as notas em `/notes` como memória compartilhada.
- **As instruções do time**, quando ele tem um trabalho fixo, como o `geo-audit`.

## O time de auditoria GEO

GEO é *Generative Engine Optimization*: otimizar um site para ser citado por buscas com IA. O time usa o kit [geo-seo-claude](https://github.com/zubair-trabzada/geo-seo-claude), instalado no Claude Code, com skills e subagentes.

```mermaid
flowchart TD
  url["Usuário dá a URL"] --> fan["Supervisor manda as 5 tarefas<br/>numa só mensagem"]
  fan --> v["geo-visibility<br/>Citability + Brand Authority"]
  fan --> p["geo-platform<br/>Platform Optimization"]
  fan --> t["geo-technical<br/>Technical GEO"]
  fan --> c["geo-content<br/>Content E-E-A-T"]
  fan --> s["geo-schema<br/>Schema"]
  v --> score["geo_score(6 notas)<br/>pesos fixos, sem conta do modelo"]
  p --> score
  t --> score
  c --> score
  s --> score
  score --> report["Relatório: resumo, tabela de notas,<br/>problemas por gravidade, plano de ação"]
  report --> save["save_report → arquivo .md na pasta do projeto"]
```

| Ferramenta extra | O que faz |
|---|---|
| `geo_score` | Calcula a nota composta a partir das seis categorias, com pesos fixos: Citability 25%, Brand 20%, E-E-A-T 20%, Technical 15%, Schema 10%, Platform 10%. Dá a classificação: Excellent ≥ 90, Good ≥ 75, Fair ≥ 60, Poor ≥ 40, senão Critical. O prompt proíbe o supervisor de fazer a conta sozinho |
| `save_report` | Grava o relatório na pasta do projeto, que as ferramentas de arquivo do supervisor não alcançam. O nome é saneado (`reportFileName`), para não escrever fora da pasta |

Se um especialista falha, o supervisor estima aquela categoria pelo que os outros acharam e diz no relatório que a nota é uma estimativa.

## Acrescentar um membro ou um time

1. **Membro:** acrescente uma entrada em `MEMBERS`, com `id`, `name`, o `wsUrl` de um hub que esteja rodando e uma `description` útil para o supervisor. Use `instructions`, `model` e `effort` se precisar.
2. **Time:** acrescente uma entrada em `TEAMS`, com `id`, `name`, `description` e os `memberIds`. Use `instructions` se o time tem um trabalho fixo.
3. O time aparece sozinho na opção `team` e no demo. Nada mais precisa mudar.
