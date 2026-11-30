# Sessões paralelas e subagentes

## O que são

| | O que é | Para quê |
|---|---|---|
| **Sessão paralela** | Outra instância completa do Claude Code, numa tarefa separada, com conversa e contexto próprios | Um engenheiro toca várias tarefas ao mesmo tempo |
| **Subagente** | Um ajudante dentro de uma sessão, com contexto próprio e ferramentas limitadas | Trabalhos que se repetem em todas as tarefas, como verificar se o app roda |

## O que muda

Um engenheiro roda **várias sessões do Claude ao mesmo tempo**, cada uma na sua tarefa. Os trabalhos repetidos viram subagentes. O papel do engenheiro passa a ser **orquestrar e revisar** e, com o tempo, montar e acompanhar loops.

## Pré-requisitos

- **O [`CLAUDE.md`](claude-md.md),** porque todas as sessões o leem.
- **O loop de verificação do [estágio 4](../04-test/loop-de-verificacao.md):** uma sessão que verifica o próprio trabalho precisa de menos supervisão.

## O que montar

- **Um repositório git,** porque o isolamento vem das worktrees.
- **Permissões ajustadas** para as sessões não ficarem paradas em pedidos de aprovação de comandos que a organização considera seguros: o `permissions.allow` do `.claude/settings.json` ([skills e hooks de build](skills-e-hooks-de-build.md)).

## Dois tipos de paralelismo nesta stack

Com o front e o CMS em repositórios separados, há duas formas de paralelismo:

| Tipo | Como | Exemplo |
|---|---|---|
| **Entre repositórios** | Uma sessão no `portal-cms` e outra no `portal-web`, na mesma mudança. Não precisa de worktree, porque já são checkouts diferentes | O CMS implementa a rota de status enquanto o web monta a página contra o contrato |
| **Dentro de um repositório** | Uma **worktree** por tarefa, cada uma no seu branch | No `portal-web`, a página de status numa worktree e uma correção do blog em outra |

**O contrato que destrava o paralelismo entre repositórios.** O `plan.md` traz a forma exata da resposta da rota nova. Com isso, a sessão do web trabalha contra um mock em `tests/mocks/` sem esperar o CMS, e o teste ponta a ponta troca o mock pela rota real quando o PR do CMS entra.

```markdown
## Contrato: GET /api/minha-conta/pedidos/status
200 → { "pedidos": [ { "numero": "string", "status": "recebido|pagamento-aprovado|em-separacao|enviado|entregue",
                     "proximoPasso": "string", "previsao": "AAAA-MM-DD" } ] }
401 → sem sessão
```

Segundo o playbook, as sessões também podem trocar mensagens entre si. A mensagem leva só o texto que o Claude escreve, e não o histórico nem os arquivos. Confira na documentação do Claude Code da versão instalada como fazer isso. O contrato no `plan.md` é a forma mais estável de combinar as duas sessões.

## Passo a passo

1. **Divida o trabalho em tarefas que tocam arquivos diferentes.** O plano do [plan mode](plan-mode-e-auto-mode.md) mostra onde o trabalho é independente. Tarefas que mexem nos mesmos arquivos rodam em sequência, numa sessão só.
2. **Dê a cada tarefa paralela dentro de um repositório a sua worktree:**

   ```bash
   # no portal-web, em dois terminais
   claude --worktree status-pedido
   claude --worktree fix-blog-paginacao
   ```

   A worktree fica em `.claude/worktrees/<nome>/`, num branch novo `worktree-<nome>`.
3. **Comece com duas ou três sessões.** O teto prático é quantas frentes uma pessoa consegue **revisar** direito. Acrescente sessões só enquanto a revisão acompanha.
4. **Transforme os trabalhos repetidos em subagentes.** Eles são arquivos markdown em `agents/` do plugin `portal-stack`, ou em `.claude/agents/` de um repositório. Comite as definições, para o time compartilhar.

### Worktrees sem conflito de porta e de banco

Duas worktrees do mesmo repositório rodando ao mesmo tempo **disputam a porta e o banco**, um problema que o playbook não cobre. O Strapi usa a porta 1337 e o Next.js usa a 3000. Três cuidados resolvem:

1. **Copie os arquivos de ambiente para a worktree.** Um `.worktreeinclude` na raiz, com a sintaxe do `.gitignore`, faz isso. Só os arquivos que casam com o padrão **e** estão no `.gitignore` são copiados:

   ```
   .env
   .env.local
   ```

2. **Ponha `.claude/worktrees/` no `.gitignore`.**
3. **Dê porta e banco próprios a cada worktree.** Um script `npm run dev:worktree` faz isso a partir do nome da pasta. No `portal-cms`:

   ```bash
   #!/usr/bin/env bash
   # scripts/dev-worktree.sh: porta e banco próprios por worktree
   set -euo pipefail
   name=$(basename "$PWD")
   offset=$(( $(printf '%s' "$name" | cksum | cut -d' ' -f1) % 100 + 1 ))
   export PORT=$(( 1337 + offset ))
   export DATABASE_NAME="portal_${name//-/_}"
   docker compose exec -T db createdb -U postgres "$DATABASE_NAME" 2>/dev/null || true
   echo "Strapi da worktree $name em http://localhost:$PORT (banco $DATABASE_NAME)"
   exec npm run develop
   ```

   **Um aviso da documentação:** ao sair de uma worktree, os arquivos no `.gitignore`, como o `.env`, não contam como mudança. Remover a worktree remove esses arquivos junto.

## Os subagentes

Os três exemplos do playbook, para esta stack. Ficam em `plugins/portal-stack/agents/`. Na definição, só `name` e `description` são obrigatórios. O `description` diz **quando** o Claude deve delegar, e o `tools` limita o que o subagente pode usar.

### `agents/verifier.md`

```markdown
---
name: verifier
description: Roda o app e confere se a mudança funciona antes de a sessão dizer que terminou. Use no fim de toda tarefa de implementação.
tools: Bash, Read, Grep, Glob
---

Você verifica, não corrige.

1. Rode `npm run verify` e guarde a saída.
2. Suba o app como o CLAUDE.md do repositório indica (`npm run dev` no portal-web,
   `npm run develop` no portal-cms) e exercite o comportamento alterado e os dois
   fluxos vizinhos mais próximos. No web, use `npm run test:e2e -- <spec>` quando
   houver um spec do Playwright para o fluxo.
3. Compare com o `plan.md` da mudança (seção "Provas").
4. Relate: o que você rodou, o que viu, e qualquer comportamento que não bate com
   o plano. Não altere nenhum arquivo.
```

### `agents/researcher.md`

```markdown
---
name: researcher
description: Explora o código e responde onde algo está ou como funciona, sem encher o contexto da sessão principal. Use antes de planejar uma mudança em área desconhecida.
tools: Read, Grep, Glob
model: haiku
---

Responda à pergunta com os caminhos dos arquivos e as linhas relevantes, em no
máximo 15 linhas. Não proponha mudanças.
```

### `agents/simplifier.md`

```markdown
---
name: simplifier
description: Remove complexidade desnecessária do código recém-escrito, sem mudar o comportamento. Use depois que a implementação passou no verify.
tools: Read, Edit, Bash
---

Revise só os arquivos alterados nesta tarefa (`git diff --name-only main`).
Remova abstrações que só têm um uso, código morto e duplicação óbvia.
Rode `npm run verify` ao final. Se algo quebrar, desfaça a sua mudança.
```

**Um detalhe da documentação:** subagentes que vêm de plugin ignoram os campos `hooks`, `mcpServers` e `permissionMode`. Se um subagente precisar deles, defina-o em `.claude/agents/` do repositório.

```mermaid
flowchart TB
  eng["Engenheiro<br/>(orquestra e revisa)"]
  subgraph cms["portal-cms"]
    s1["Sessão: rota de status"]
  end
  subgraph web["portal-web"]
    s2["Sessão: worktree status-pedido<br/>(contra o contrato do plan.md)"]
    s3["Sessão: worktree fix-blog-paginacao"]
  end
  eng --> s1
  eng --> s2
  eng --> s3
  s1 -- "fim da tarefa" --> v1["verifier"]
  s2 -- "fim da tarefa" --> v2["verifier"]
  s2 -- "área desconhecida" --> r["researcher"]
  v1 --> pr1["PR [id] no cms"]
  v2 --> pr2["PR [id] no web"]
  s3 --> pr3["PR [chore] no web"]
```

## Governança

| Pergunta | Resposta |
|---|---|
| **Mais sessões, mais saída. Quem controla?** | A configuração do repositório e da organização: os hooks e as permissões valem para todas as sessões |
| **Quem fez o quê?** | As ações de cada sessão ficam registradas e atribuídas ao engenheiro que a rodou |
| **Como registrar isso centralmente?** | Pela exportação de OpenTelemetry do Claude Code (`CLAUDE_CODE_ENABLE_TELEMETRY=1` e um exportador OTLP), definida nas managed settings ([estágio 5](../05-deploy/managed-settings.md)) |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | As sessões simultâneas por engenheiro **enquanto a qualidade da revisão se mantém**, e a parte do dia gasta dirigindo em vez de esperando | A exportação de OpenTelemetry |
| **Tardio** | As mudanças com merge por engenheiro por semana, lidas junto com a taxa de retrabalho | O histórico de PRs |

## Armadilhas

- **Mais sessões do que a revisão aguenta.** O gargalo volta, agora na revisão, com código pior.
- **Sessões paradas em pedidos de permissão.** Libere os comandos seguros no `permissions.allow`. Se não liberar, o paralelismo vira fila.
- **Duas sessões no mesmo arquivo.** Divida por arquivo, ou rode em sequência.
- **Worktrees disputando a porta 1337 e o mesmo banco.** Uma sessão apaga os dados de teste da outra. Dê porta e banco próprios a cada uma.
- **Um subagente que despeja tudo no contexto principal.** Limite o tamanho da resposta no próprio prompt do subagente, como no `researcher`.
