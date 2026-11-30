# IA no loop de revisão de PR

## O que muda

| | Tradicional | AI-native |
|---|---|---|
| **Capacidade de revisão** | Planejada para o ritmo humano, e varia com a carga de quem revisa | As mesmas passadas de revisão em **todo** PR, com os achados ordenados por gravidade |
| **A atenção humana** | Espalhada linha por linha | Concentrada em duas perguntas: **a mudança bate com o plano?** e **o risco é aceitável?** |
| **Os comentários** | O autor corrige à mão | Marcar `@claude` num comentário faz o Claude corrigir e subir o commit |

## Pré-requisitos

- **O [`CLAUDE.md`](../03-build/claude-md.md)** atualizado.
- **As [skills](../03-build/skills-e-hooks-de-build.md),** se as passadas devem aplicar políticas escritas.
- **Os [subagentes](../03-build/sessoes-paralelas-e-subagentes.md)** definidos.
- **As [evals](../04-test/evals-continuas-no-ci.md),** que pegam regressões da configuração do revisor.

## O que montar

| Peça | Como, nesta stack |
|---|---|
| **Code Review gerenciado** | Disponível nos planos **Team e Enterprise**, só para o GitHub. Um Owner da organização Claude liga em `claude.ai/admin-settings/claude-code`, instala o Claude GitHub App na organização do GitHub e escolhe os repositórios `-web` e `-cms` |
| **`claude-code-action`** | Para o `@claude` que corrige e para a passada de conformidade, que precisa ler o `-specs` (abaixo) |
| **CODEOWNERS e regras de branch** | Toda pasta com um dono que é **pessoa ou time de pessoas**, e aprovação de code owner obrigatória |
| **Limite de gasto** | O Code Review é cobrado por uso de tokens, à parte do plano. Defina o limite em `claude.ai/admin-settings/usage` |

**Por que duas peças.** O Code Review gerenciado lê o `REVIEW.md` e o `CLAUDE.md` **do próprio repositório**. Ele não alcança o `plan.md` e o `spec.md`, que ficam no `-specs`. O playbook manda a passada de conformidade comparar o diff com o plano, e é ela que pega o erro que um revisor que só vê o diff não pega. Por isso, essa passada roda num job próprio, com o `claude-code-action`, que clona o `-specs` na pasta da mudança.

## Passo a passo

1. **Comece pelo Code Review gerenciado.** O Owner liga o serviço e escolhe os repositórios. Em **Review runs**, escolha quando a revisão roda: "After every push", que é o padrão, ou "Once after PR creation", para gastar menos. Rascunhos e PRs de forks são pulados.
2. **O tech lead escreve a política de revisão como `REVIEW.md`** na raiz de cada repositório. Ela define:
   - as passadas: bugs, segurança e conformidade;
   - o que conta como **Importante** e o que é **Nit**;
   - o que não reportar.

   O serviço lê o `REVIEW.md` do branch base, **nunca do próprio PR**. Assim, um PR não consegue afrouxar a regra que o revisa.
3. **O tech lead define o limite humano.** Os achados **nunca aprovam nem bloqueiam** um PR sozinhos: a regra do branch continua exigindo a aprovação de um code owner. Um platform engineer que queira travar o merge por achados pode ler a contagem por gravidade que o check publica num formato legível por máquina (abaixo).
4. **Para corrigir, marque `@claude`.** Um revisor ou o autor marca `@claude` num comentário de revisão, e o Claude corrige e sobe o commit. O PR registra o pedido e a mudança. Isso roda pelo `claude-code-action`.
   - No serviço gerenciado, `@claude review` como comentário do PR pede uma revisão nova.
   - Nos PRs abertos pelo próprio Claude, o playbook sugere deixá-lo **cuidar do PR até o merge**: uma skill-comando percorre os comentários abertos e os checks vermelhos, corrige e sobe, até o PR ficar verde e esperando só a aprovação do code owner.
5. **Os achados voltam para o `CLAUDE.md`.** Quando a revisão aponta o mesmo erro pela segunda vez, a correção entra no `CLAUDE.md` naquele mesmo PR. Como a revisão lê o `CLAUDE.md`, os PRs seguintes passam a ser conferidos contra a regra nova.
6. **Todo mês, o tech lead ajusta:**
   - avalia os achados, para o revisor melhorar;
   - limita a quantidade de Nits no `REVIEW.md`;
   - exclui os caminhos gerados e o que o CI já garante.

## Arquivos de exemplo

### `portal-cms/REVIEW.md`

```markdown
# Política de revisão do portal-cms

## Passadas
Faça três passadas e marque cada achado com a passada.
1. **Bugs:** lógica errada, condição de corrida, erro não tratado, cache que nunca expira.
2. **Segurança:** rota liberada para Public sem estar no spec, filtro que não usa
   `ctx.state.user`, entrada sem validação, dado pessoal em log ou mensagem de erro
   (skills `seguranca-api-strapi` e `lgpd-dados-pessoais`).
3. **Testes:** rota nova sem teste de 401 e de acesso de outro usuário. Num PR de
   correção de bug, qualquer alteração num teste já comitado neste PR é Importante.

A conformidade com o spec e o plano roda num check separado (`conformidade`).

## O que é Importante aqui
Reserve Importante para o que quebra comportamento, vaza dado ou fere uma política.
Estilo e nomes são Nits.

## Limite de Nits
No máximo cinco Nits por revisão. Resuma o resto como uma contagem.

## Não reporte
- `types/generated/**`, `dist/**`, `build/**`
- Formatação e lint: o CI já garante.
```

### Quem aprova: `CODEOWNERS` e as regras de branch

`portal-cms/CODEOWNERS`:

```
*                        @empresa/portal-cms-devs
/src/api/                @empresa/portal-cms-devs @empresa/seguranca
/config/                 @empresa/tech-leads
/database/migrations/    @empresa/tech-leads
/CLAUDE.md               @empresa/tech-leads
/REVIEW.md               @empresa/tech-leads
/.claude/                @empresa/plataforma
/evals/                  @empresa/plataforma
```

Regras do branch `main`, num ruleset do GitHub:
- **Require a pull request before merging**, com **Require review from Code Owners**.
- **Dismiss stale pull request approvals when new commits are pushed** e **Require approval of the most recent reviewable push**.
- **Checks obrigatórios:** `verify`, `api-policy`, `plan-link` e `conformidade`, mais o `agent-evals` nos PRs de configuração.
- **Sem bypass**, nem para administradores.

**A separação de funções só existe se uma pessoa aprovar.** Uma contagem de aprovações não basta, porque o GitHub pode contar a aprovação de um bot. Por isso:
- todo caminho tem um dono;
- os donos são pessoas, ou times de pessoas;
- nenhuma credencial de code owner fica ao alcance de um agente.

### A passada de conformidade: `.github/workflows/conformidade.yml`

Lê o id da mudança no título do PR, clona o `-specs` e pede ao Claude para comparar o diff com o `spec.md` e o `plan.md`. O Claude grava a revisão num arquivo, e um passo determinístico a publica como comentário. O job falha só quando há achado Importante, e assim vira um check que o code owner enxerga.

````yaml
name: conformidade
on:
  pull_request:
    types: [opened, synchronize, edited]
permissions:
  contents: read
  pull-requests: write
  id-token: write
jobs:
  conformidade:
    if: ${{ !startsWith(github.event.pull_request.title, '[chore]') }}
    runs-on: ubuntu-latest
    steps:
      - name: Id da mudança
        id: change
        env:
          TITLE: ${{ github.event.pull_request.title }}
        run: |
          id=$(printf '%s' "$TITLE" | sed -nE 's/^\[([0-9]{4}-[0-9]{2}-[a-z0-9-]+)\].*/\1/p')
          [ -n "$id" ] || { echo "::error::título sem id da mudança"; exit 1; }
          echo "id=$id" >> "$GITHUB_OUTPUT"
      - name: Token do sdlc-bot (leitura do -specs)
        id: app
        uses: actions/create-github-app-token@v1
        with:
          app-id: ${{ vars.SDLC_BOT_APP_ID }}
          private-key: ${{ secrets.SDLC_BOT_PRIVATE_KEY }}
          owner: ${{ github.repository_owner }}
          repositories: portal-specs
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/checkout@v4
        with:
          repository: ${{ github.repository_owner }}/portal-specs
          token: ${{ steps.app.outputs.token }}
          path: .specs
          sparse-checkout: changes/${{ steps.change.outputs.id }}
      - uses: anthropics/claude-code-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          prompt: |
            Revise a conformidade deste PR com a mudança ${{ steps.change.outputs.id }}.
            Leia .specs/changes/${{ steps.change.outputs.id }}/spec.md e plan.md, e o diff
            `git diff origin/${{ github.base_ref }}...HEAD`.
            Para cada requisito (R1...) e cada passo do plano que toca este repositório,
            diga se o diff atende, contraria ou não cobre. Aponte o que o diff faz e
            o plano não prevê. Marque cada achado como Importante ou Nit.
            Grave a revisão em conformidade.md, com uma tabela: Gravidade, Arquivo:linha,
            Requisito/passo, Achado. Termine o arquivo com a linha
            CONFORMIDADE: <n> importantes
          claude_args: '--allowedTools "Read,Grep,Glob,Write,Bash(git diff *)" --max-turns 20'
      - name: Publicar e falhar se houver achado Importante
        env:
          GH_TOKEN: ${{ github.token }}
          PR: ${{ github.event.pull_request.number }}
        run: |
          test -s conformidade.md || { echo "::error::a revisão não foi gerada"; exit 1; }
          gh pr comment "$PR" --body-file conformidade.md
          n=$(sed -nE 's/^CONFORMIDADE: ([0-9]+) importantes.*/\1/p' conformidade.md | tail -1)
          echo "achados importantes: ${n:-?}"
          [ "${n:-1}" -eq 0 ]
````

Um achado típico, que só esta passada pega: o painel do web busca o status **a cada renderização**, mas o `plan.md` exige o cache de 60 segundos por causa do limite de 50 req/s do ERP. Quem vê só o diff não tem o plano aberto.

### O `@claude` que corrige: `.github/workflows/claude.yml`

O workflow mínimo da documentação:

```yaml
name: claude
on:
  issue_comment:
    types: [created]
  pull_request_review_comment:
    types: [created]
jobs:
  claude:
    if: contains(github.event.comment.body, '@claude')
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      issues: write
      id-token: write
      actions: read
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 1
      - uses: anthropics/claude-code-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Comentários de bots são recusados, e só quem tem permissão de escrita no repositório consegue acionar o `@claude`. A forma mais rápida de instalar é rodar `/install-github-app` no Claude Code, dentro do repositório: o comando abre um PR com o workflow.

`@claude` (este workflow, que corrige) e `@claude review` (o serviço gerenciado, que revisa de novo) são coisas diferentes.

### Travar o merge por achados (opcional)

O check **Claude Code Review** termina como `neutral`, que o GitHub conta como aprovado num check obrigatório. A última linha do `output.text` dele traz a contagem por gravidade, onde `normal` é a contagem de Importantes:

```
<!-- bughunter-severity: {"nit":1,"normal":2,"pre_existing":0} -->
```

Um job pode ler essa linha com `gh api repos/OWNER/REPO/commits/SHA/check-runs` e falhar quando `normal` for maior que zero. Faça isso só depois de um mês de ajuste do `REVIEW.md`: antes disso, os falsos positivos travam o time.

## Governança

| Pergunta | Resposta |
|---|---|
| **O que vale para todos os PRs?** | O `REVIEW.md` do branch base, aplicado pelo serviço, e a passada de conformidade |
| **O que fica registrado?** | No histórico do PR: os achados, as correções, as avaliações mensais e as aprovações. É o registro de auditoria |
| **Quem aprova?** | Um code owner que é pessoa, pela regra do branch. Os achados informam, mas não decidem |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | O tempo até a primeira revisão, que o playbook espera cair para minutos, e a parcela dos comentários de revisão resolvidos sem uma pessoa mexer no branch | O histórico do PR e o git. Os commits do `@claude` levam o autor do bot |
| **Tardio** | Os defeitos e as vulnerabilidades pegos antes do merge, comparados com os que escapam para produção | O histórico de PRs e o registro de incidentes |

O painel `claude.ai/analytics/code-review` mostra o uso e o custo do serviço.

## Armadilhas

- **Deixar a contagem de aprovações aceitar bots.** A separação de funções desaparece sem ninguém perceber.
- **Travar o merge pelos achados no primeiro dia.** O revisor precisa de um mês de ajuste antes.
- **Um `REVIEW.md` sem limite de Nits.** O PR enche de comentários de estilo, e o achado Importante se perde no meio.
- **Revisar sem o plano.** Nesta stack, o plano está em outro repositório. Sem a passada de conformidade, a revisão não sabe o que a mudança deveria fazer.
- **Não levar o achado repetido para o `CLAUDE.md`.** O mesmo erro volta no PR seguinte.
