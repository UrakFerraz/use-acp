# Stage 2 · Design: requisitos e design

## O que muda

| | Tradicional | AI-native |
|---|---|---|
| **Fases** | Requisitos e design são fases separadas, de times separados. O analista formaliza a ideia em requisitos e o designer transforma os requisitos num desenho | As duas acontecem **numa única sessão**. O Claude lê o `intent.md` e produz uma especificação de requisitos e design |
| **Políticas** | Segurança, LGPD, marca e UX aparecem na revisão, semanas depois | As políticas são **skills** que limitam o spec **enquanto ele é escrito**, e os conflitos aparecem como pontos de atenção com dono |
| **O product owner** | Escreve, ou espera alguém escrever | **Revisa**. Não escreve o spec |

A separação tradicional existe por causa da responsabilização. O preço é ser lenta e perder informação a cada passagem.

## Pré-requisitos

- Um `intent.md` aceito ([estágio 1](../01-plan/capturar-intent.md)).
- As políticas de marca, segurança, conformidade (LGPD) e UX escritas como skills. Esta página traz as quatro.

## O que montar

| Peça | Como, nesta stack |
|---|---|
| Um product owner com acesso ao Claude | Uma conta no claude.ai (Team ou Enterprise). Não precisa saber programar |
| As skills de política | No plugin `politicas` do marketplace da organização (`claude-plugins`, montado no estágio 3) e enviadas ao claude.ai da organização. **Cada skill tem um dono de política** |
| A skill que roda a rodada de design | `spec-from-intent`, que o product owner chama como comando e que o CI chama sozinho |
| O workflow que gera o spec | `spec-on-intent-merge.yml` no repositório `-specs`. Ele roda quando um intent é aceito e abre um PR com o `spec.md` |
| Um GitHub App da organização | `sdlc-bot`, com leitura em `-web`, `-cms` e `claude-plugins` e escrita em `-specs`. Ele dá ao CI acesso ao código e faz os PRs dispararem os checks |

## As skills de política

Cada política vira uma skill com um dono. Elas valem nas duas pontas:
- **no design,** limitam o spec;
- **no build** ([estágio 3](../03-build/README.md)), o Claude as aplica ao escrever o código.

| Skill | Dono | Sobre o quê |
|---|---|---|
| `seguranca-api-strapi` | Segurança | Rotas, permissões, validação e saída da API do Strapi |
| `lgpd-dados-pessoais` | Encarregado de dados (DPO) | Minimização, classificação de dados pessoais, logs e retenção |
| `brand-voice` | Marca | O tom do texto que o cliente lê |
| `portal-ux` | UX | Padrões de tela da área do cliente: estados, acessibilidade, datas |

### `politicas/skills/seguranca-api-strapi/SKILL.md`

```markdown
---
name: seguranca-api-strapi
description: Padrão de segurança da API do Strapi dos portais. Aplique ao especificar, criar ou alterar uma rota, um controller, uma policy ou um tipo de conteúdo exposto pela API, e ao revisar código da API.
---

# Segurança da API do Strapi

1. **Fechada por padrão.** Nenhuma rota fica liberada para o papel Public, exceto
   o conteúdo publicado do site. Rotas da área do cliente exigem o papel
   Authenticated do Users & Permissions.
2. **Só os próprios dados.** Uma rota da área do cliente filtra sempre pelo
   usuário autenticado (`ctx.state.user`), nunca por um id vindo da requisição.
3. **Entrada validada.** Parâmetros e corpo validados contra um schema. Campos
   desconhecidos são recusados.
4. **Saída mínima.** Responda só os campos que o spec lista. Nada de devolver a
   entidade inteira.
5. **Sistemas internos atrás da API.** O Next.js nunca chama o ERP direto: só a
   API do Strapi fala com ele, com timeout e cache.
6. **Sem dados pessoais em logs e erros** (ver a skill `lgpd-dados-pessoais`).

No fim, rode `npm run check:api-policy` e inclua a saída no resumo.
```

### `politicas/skills/lgpd-dados-pessoais/SKILL.md`

```markdown
---
name: lgpd-dados-pessoais
description: Regras de dados pessoais (LGPD) dos portais. Aplique sempre que uma mudança mostrar, guardar, registrar em log ou enviar dados de clientes, como nome, e-mail, CPF, telefone, endereço ou dados de pedido.
---

# Dados pessoais (LGPD)

1. **Minimização.** Use e mostre só o dado necessário para a finalidade descrita
   no intent. Um campo novo com dado pessoal precisa de justificativa no spec.
2. **Classificação.** São dados pessoais: nome, e-mail, CPF, telefone, endereço,
   data de nascimento, IP e qualquer texto livre digitado pelo cliente. Nos
   tipos de conteúdo do Strapi, marque esses campos com `pluginOptions` ou com a
   lista em `config/pii-fields.json`.
3. **Logs e erros.** Nunca registre corpo de requisição ou de resposta, nem
   valores de campos classificados. Registre ids.
4. **Retenção.** Todo dado pessoal novo declara por quanto tempo fica e como é
   apagado quando o cliente exclui a conta.
5. **Ponto de atenção obrigatório.** Se a mudança cria um tratamento novo de dado
   pessoal, o spec abre um ponto de atenção com o dono "DPO".
```

### `politicas/skills/brand-voice/SKILL.md` e `politicas/skills/portal-ux/SKILL.md` (trechos)

```markdown
---
name: brand-voice
description: Tom de voz da marca nos textos que o cliente lê no portal, nos e-mails e nas mensagens de erro.
---
...
3. Nunca apresente uma data de entrega ou de pagamento como compromisso.
   Use "previsão" e explique do que ela depende.
```

```markdown
---
name: portal-ux
description: Padrões de interface da área do cliente: estados de carregamento, vazio e erro, acessibilidade (WCAG 2.1 AA) e como mostrar status e datas.
---
...
2. Todo status mostra o próximo passo e uma data.
4. Toda tela tem os estados carregando, vazio e erro, com texto acessível.
```

Essas duas regras **se contradizem** de propósito, e é isso que o exemplo de spec mostra: o Claude não escolhe um lado em silêncio, e abre um ponto de atenção.

## Passo a passo

1. **O product owner abre uma sessão** com as skills da organização disponíveis e anexa o `intent.md`.
2. **O prompt aponta o intent, cita as restrições e exige os pontos de atenção.**
   - **No começo,** rode à mão no claude.ai.
   - **Depois,** vire um comando: a skill `spec-from-intent`, chamada no Claude Code como `/politicas:spec-from-intent <pasta>`.
   - **Por fim,** o aceite do intent vira o gatilho. O merge no `-specs` dispara o workflow, que roda a rodada com as skills carregadas e abre um PR com o `spec.md`.

   A partir daí, o primeiro contato do product owner já é a revisão.
3. **O product owner revisa o spec contra a ideia.** O spec resolve o problema descrito? As perguntas em aberto do intent foram respondidas ou levadas adiante?
4. **Resolva primeiro os pontos de atenção.** São o que um analista teria escalado. O product owner resolve cada um com o dono da política, **antes** de a engenharia ver o spec.
5. **Comite o `spec.md` ao lado do `intent.md`.** O par registra o que foi pedido e o que foi decidido.
6. **O product owner decide se a mudança segue para o build.** Nas mudanças de maior risco, ele consulta o tech lead antes:
   - autenticação;
   - pagamento;
   - dado pessoal novo;
   - integração com o ERP.

   **Uma pessoa sempre toma essa decisão.** O merge do PR do spec é o aceite, e ele inicia o plan mode ([estágio 3](../03-build/plan-mode-e-auto-mode.md)).

```mermaid
flowchart TD
  merge["Merge do intent.md<br/>em produto-specs"] --> wf["spec-on-intent-merge.yml"]
  wf --> ctx["Checkout de -web e -cms (leitura)<br/>+ skills do plugin politicas"]
  ctx --> run["claude -p<br/>/politicas:spec-from-intent"]
  run --> guard{"Só changes/&lt;id&gt;/spec.md<br/>foi alterado?"}
  guard -- "não" --> fail["Falha o job<br/>(nada é publicado)"]
  guard -- "sim" --> pr["PR com o spec.md<br/>(aberto pelo sdlc-bot)"]
  pr --> concerns["Pontos de atenção<br/>resolvidos com os donos"]
  concerns --> po{"Product owner<br/>(+ tech lead se for de risco)"}
  po -- "ajustes" --> pr
  po -- "merge" --> next["Spec aceito<br/>→ plan mode (estágio 3)"]
```

### Variante de front-end

Quando a mudança é sobretudo de tela, o product owner pode, depois do aceite do intent:
1. desenhar a tela no **Claude Design** (em beta, segundo o playbook);
2. iterar no mock;
3. exportar o mock para o Claude Code.

O mock exportado vai junto do `spec.md` e serve de alvo no loop de verificação visual do [estágio 4](../04-test/loop-de-verificacao.md).

## Arquivos de exemplo

### O comando: `politicas/skills/spec-from-intent/SKILL.md`

O `disable-model-invocation: true` faz a skill rodar só quando alguém a chama, e nunca por conta própria.

```markdown
---
name: spec-from-intent
description: Rodada de requisitos e design. Lê changes/<id>/intent.md e escreve changes/<id>/spec.md.
argument-hint: <pasta da mudança, por exemplo changes/2026-11-status-do-pedido>
disable-model-invocation: true
---

# Requisitos e design a partir do intent

Leia `$ARGUMENTS/intent.md` e produza a especificação de requisitos e design
para integrar a mudança aos repositórios existentes, que estão em `code/web`
(Next.js) e `code/cms` (Strapi) quando rodando no CI.

1. Aplique as skills de política disponíveis (segurança da API, LGPD, marca,
   UX), para que o desenho respeite os padrões. Liste no cabeçalho as skills
   aplicadas.
2. Escreva os requisitos numerados (R1, R2, ...), testáveis, sem detalhes de
   implementação.
3. Escreva o design separado por repositório (CMS e web), citando os arquivos
   e os padrões que já existem no código.
4. Monte a tabela que liga cada restrição do intent ao requisito ou à decisão
   que a atende.
5. Para cada pergunta em aberto do intent, responda ou leve adiante como ponto
   de atenção.
6. Descreva com clareza os pontos de atenção, cada um com um dono, em especial
   onde duas políticas se contradizem e não dá para cumprir as duas.
7. Grave o resultado em `$ARGUMENTS/spec.md`, no modelo de `template.md`.
   Não altere nenhum outro arquivo.
```

### O spec: `changes/2026-11-status-do-pedido/spec.md`

````markdown
# Spec: status do pedido na área do cliente

- **De:** [intent.md](intent.md), de Marina Duarte (atendimento)
- **Status:** pronto para a revisão do product owner
- **Skills aplicadas:** seguranca-api-strapi, lgpd-dados-pessoais, brand-voice, portal-ux

## Requisitos
- **R1.** O cliente logado vê, para cada pedido em aberto, o status, o próximo passo e uma data prevista.
- **R2.** O status é um de cinco estados: recebido, pagamento aprovado, em separação, enviado, entregue.
- **R3.** A resposta da API traz só número do pedido, status, próximo passo e data prevista. Nada além disso.
- **R4.** O que o cliente vê tem no máximo 60 segundos de atraso.
- **R5.** A tela tem os estados carregando, sem pedidos e erro, e atende a WCAG 2.1 AA.

## Design

### CMS (produto-cms)
- Nova rota `GET /api/minha-conta/pedidos/status`, num controller próprio em
  `src/api/minha-conta/`, só para o papel Authenticated.
- O controller busca os pedidos do usuário autenticado (`ctx.state.user`) no ERP,
  pelo cliente HTTP que já existe em `src/services/erp/`, e devolve só os campos de R3.
- Cache em memória por usuário de 60 segundos (R4), para respeitar o limite do ERP.

### Web (produto-web)
- Novo painel em `app/(conta)/pedidos/` (Server Component), que chama a rota acima
  com o token da sessão do cliente e `revalidate: 60`.
- O painel nunca chama o ERP direto.

## Rastreio das restrições do intent
| Restrição | Como o spec atende |
|---|---|
| Nenhum dado pessoal novo exposto | R3: nenhum dos quatro campos é dado pessoal pela classificação da skill de LGPD |
| Só o login existente | A rota usa o papel Authenticated e o token da sessão atual. Nenhum cadastro, token ou papel novo |
| ERP com no máximo 50 req/s | O cache de 60 s no CMS (R4) e nenhuma chamada do web ao ERP |

## Perguntas em aberto do intent
1. Pedidos de convidados: **levada adiante** como ponto de atenção 1.
2. Data como compromisso: **levada adiante** como ponto de atenção 2.

## Pontos de atenção
1. **Pedidos de convidados.** Clientes que compraram sem conta não têm login. Mostrar o
   pedido deles exigiria um acesso novo (link mágico ou código), o que quebra a restrição
   "só o login existente". Proposta: ficam de fora nesta mudança. **Dono: segurança.**
2. **Duas políticas em conflito.** `portal-ux` exige uma data em todo status, e
   `brand-voice` proíbe apresentar data como compromisso. Proposta: o rótulo
   "Previsão de entrega", com uma linha sobre do que ela depende. **Dono: marca (com UX).**
3. **Carga no ERP.** O cache de 60 s por usuário deve manter o ERP abaixo de 50 req/s,
   mas não há teste de carga. Com 3.000 clientes ativos no pico, uma requisição por
   cliente por minuto daria 50 req/s, que é exatamente o limite. **Dono: time do ERP.**
````

O que o exemplo mostra:
- os requisitos têm **número**, para o plano e a revisão citarem;
- o **rastreio** liga cada restrição a um requisito;
- os pontos de atenção têm **dono** e trazem uma proposta, não só o problema;
- o ponto 3 mostra uma conta que o Claude fez, e que alguém precisa confirmar.

### O workflow: `.github/workflows/spec-on-intent-merge.yml` (no `-specs`)

No exemplo, o produto se chama `portal`: os repositórios são `portal-specs`, `portal-web` e `portal-cms`.

````yaml
name: spec-on-intent-merge
on:
  push:
    branches: [main]
    paths:
      - "changes/**/intent.md"
permissions:
  contents: read
concurrency:
  group: spec-on-intent-merge
  cancel-in-progress: false
jobs:
  spec:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - name: Token do sdlc-bot
        id: app
        uses: actions/create-github-app-token@v1
        with:
          app-id: ${{ vars.SDLC_BOT_APP_ID }}
          private-key: ${{ secrets.SDLC_BOT_PRIVATE_KEY }}
          owner: ${{ github.repository_owner }}
          repositories: portal-specs,portal-web,portal-cms,claude-plugins

      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          token: ${{ steps.app.outputs.token }}

      - name: Código e skills (somente leitura)
        run: |
          set -euo pipefail
          T='${{ steps.app.outputs.token }}'
          O='${{ github.repository_owner }}'
          git clone --depth 1 "https://x-access-token:$T@github.com/$O/portal-web.git" code/web
          git clone --depth 1 "https://x-access-token:$T@github.com/$O/portal-cms.git" code/cms
          git clone --depth 1 "https://x-access-token:$T@github.com/$O/claude-plugins.git" /tmp/plugins
          mkdir -p .claude/skills
          cp -r /tmp/plugins/plugins/politicas/skills/* .claude/skills/
          echo "PLUGINS_SHA=$(git -C /tmp/plugins rev-parse HEAD)" >> "$GITHUB_ENV"

      - name: Mudanças aceitas sem spec
        id: pending
        env:
          BEFORE: ${{ github.event.before }}
        run: |
          set -euo pipefail
          dirs=""
          for f in $(git diff --name-only --diff-filter=A "$BEFORE" HEAD -- 'changes/**/intent.md'); do
            d=$(dirname "$f")
            [ -f "$d/spec.md" ] || dirs="$dirs $d"
          done
          echo "dirs=$dirs" >> "$GITHUB_OUTPUT"

      - name: Instalar o Claude Code
        if: steps.pending.outputs.dirs != ''
        run: npm install -g @anthropic-ai/claude-code

      - name: Gerar specs e abrir PRs
        if: steps.pending.outputs.dirs != ''
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          GH_TOKEN: ${{ steps.app.outputs.token }}
          DIRS: ${{ steps.pending.outputs.dirs }}
        run: |
          set -euo pipefail
          git config user.name "sdlc-bot"
          git config user.email "sdlc-bot@users.noreply.github.com"
          for d in $DIRS; do
            id=$(basename "$d")
            git switch -c "spec/$id" main
            claude -p "/spec-from-intent $d" \
              --allowedTools "Read,Grep,Glob,Write" \
              --permission-mode dontAsk \
              --output-format json > "/tmp/$id.json"
            # Guarda determinística: só o spec.md desta mudança pode ter mudado.
            changed=$(git status --porcelain --untracked-files=all -- . ':!code' ':!.claude' | awk '{print $2}')
            if [ "$changed" != "$d/spec.md" ]; then
              echo "::error::arquivos inesperados: $changed"
              exit 1
            fi
            git add "$d/spec.md"
            git commit -m "spec: $id"
            git push -u origin "spec/$id"
            gh pr create --base main --head "spec/$id" \
              --title "[$id] spec para revisão" \
              --body "Gerado por spec-from-intent a partir de \`$d/intent.md\`. Skills: claude-plugins@$PLUGINS_SHA. Resolva os pontos de atenção com os donos antes do merge."
            git switch main
          done
````

Por que o workflow é assim:

| Detalhe | Motivo |
|---|---|
| **O token do GitHub App** em vez do `GITHUB_TOKEN` | Ele lê os repositórios de código e de skills. E um PR aberto com o `GITHUB_TOKEN` não dispara os workflows de checagem |
| **As skills copiadas para `.claude/skills/`** | O plugin da organização é privado. Copiar as skills do commit atual é simples, e o SHA vai para a descrição do PR: é o registro de **quais versões das políticas** estavam em vigor |
| **O código clonado em `code/`, só para leitura** | O spec precisa conhecer os arquivos e os padrões existentes. A guarda depois do `claude -p` garante que nada além do `spec.md` mudou |
| **`/spec-from-intent` sem o prefixo do plugin** | No CI, a skill entra como skill do projeto (`.claude/skills/`), e não pelo plugin. Por isso o nome não leva o `politicas:`. O modo `-p` expande o `/nome-da-skill` antes de rodar, segundo a [documentação do modo headless](https://code.claude.com/docs/en/headless) |
| **`--permission-mode dontAsk`** | Num job sem pessoa, toda ação fora do `--allowedTools` é negada em vez de ficar esperando |

Antes de usar, confira os nomes das opções do `claude` e o formato de `--allowedTools` na [referência do CLI](https://code.claude.com/docs/en/cli-reference) da versão instalada.

## Governança

| Pergunta | Resposta |
|---|---|
| **Quando a política é aplicada?** | Enquanto o spec é escrito, e não semanas depois, na revisão. As skills da organização são as restrições do spec |
| **O que fica registrado?** | No git do `-specs`: o spec, o prompt que o gerou (a versão da skill `spec-from-intent`) e as versões das skills em vigor (o SHA do `claude-plugins` na descrição do PR) |
| **Quem aprova?** | O product owner, pelo CODEOWNERS de `/changes/`. Cada ponto de atenção é resolvido com o dono da política, e a resolução fica num comentário do PR com a menção ao dono. Mudanças de maior risco têm também a aprovação do tech lead |
| **Quem muda uma política?** | O dono dela, por PR no `claude-plugins`, com o CODEOWNERS daquela pasta de skill |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado:** tempo do intent ao spec | Entre o commit do `intent.md` e o commit do `spec.md` da mesma mudança, comparado com o ciclo antigo de requisitos mais design | Dois horários no git |
| **Tardio:** retrabalho de requisitos | Commits no `spec.md` depois do primeiro commit do `plan.md` da mesma mudança | `git log` |

```bash
dir=changes/2026-11-status-do-pedido
t_intent=$(git log --reverse --format=%ct -- "$dir/intent.md" | head -1)
t_spec=$(git log --reverse --format=%ct -- "$dir/spec.md" | head -1)
echo "horas do intent ao spec: $(( (t_spec - t_intent) / 3600 ))"

first_plan=$(git log --reverse --format=%H -- "$dir/plan.md" | head -1)
echo "commits no spec depois do plano: $(git rev-list --count "$first_plan"..HEAD -- "$dir/spec.md")"
```

## Armadilhas

- **O product owner escrever o spec.** O papel dele é revisar e decidir. Escrever puxa de volta o gargalo antigo.
- **Um spec que esconde contradições.** Se nenhum ponto de atenção aparece numa mudança que toca dados, login e o ERP, desconfie. A lista existe exatamente para isso.
- **Skills desatualizadas em relação à política oficial.** A skill é a política em forma executável. Se o documento oficial muda e a skill não, o spec obedece à versão errada. O indicador do estágio 3 (tempo do aceite da política ao merge da skill) cuida disso.
- **Um spec sem o código.** Gerado sem ler `-web` e `-cms`, o desenho inventa padrões. Por isso o workflow clona os repositórios.
- **Fazer merge do spec automático sem ler.** O PR aberto pelo bot é um rascunho para revisão, nunca uma decisão.
