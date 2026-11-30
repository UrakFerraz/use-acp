# Stage 1 · Plan: capturar a intenção como `intent.md`

## O que muda

| | Tradicional | AI-native |
|---|---|---|
| **Como a ideia entra** | Vira item de backlog, história de usuário e estimativa, e passa por reuniões de refinamento antes de alguém poder agir | **Quem teve a ideia** conversa com o Claude e o resultado vira um `intent.md`: uma proto-especificação, nas palavras dessa pessoa, do que se quer, por quê e com quais restrições |
| **Quem é dono** | A posse muda a cada passagem de bastão, e a engenharia recebe algo várias etapas longe do que a pessoa quis dizer | A pessoa continua dona do texto. O product owner corrige e aceita |
| **Processos repetidos** | Viram planilhas e formulários | Viram **skills**: o próprio modelo do `intent.md` é uma skill |

No Portal do Cliente, a ideia pode vir de qualquer lugar:
- **uma pessoa:** alguém do atendimento cansado de responder "onde está meu pedido?";
- **um ticket:** uma issue no GitHub;
- **um alerta:** no estágio 6, o agente de monitoramento escreve o `intent.md` sozinho.

Nos três casos, o `intent.md` escrito pelo agente **passa pela revisão do product owner** antes do commit.

## Pré-requisitos

Nenhum. É um dos plays que podem começar primeiro.

## O que montar

| Peça | Como, nesta stack |
|---|---|
| **Claude para quem não é engenheiro** | Contas no claude.ai do plano Team ou Enterprise, para o atendimento, o marketing, os produtos e a operação. O playbook também cita o Cowork como alternativa |
| **Um modelo de `intent.md` acordado** | Escrito como **skill** (`intent-template`), montada por alguém técnico e aprovada por um líder |
| **Uma casa versionada para as intenções** | O repositório **`<produto>-specs`**, que o product owner acompanha. Ver abaixo |
| **Um caminho sem git para quem não usa git** | Ou um conector do GitHub com escrita no claude.ai, ou a interface web do GitHub. Ver o passo 5 |

### Por que um repositório `-specs` e não uma pasta no repositório do código

O playbook diz que, para um produto só, a casa mais simples é uma pasta `intent/` no repositório do produto, ao lado do código. Um repositório próprio de intenção só vale a pena quando a intenção atravessa vários repositórios.

É o caso aqui. Cada projeto tem o front (`-web`) e o CMS (`-cms`) em repositórios separados, e uma mudança típica do Portal do Cliente toca os dois: um tipo de conteúdo no Strapi e uma página no Next.js. Por isso, cada projeto ganha **um** repositório de intenção, que guarda a cadeia inteira de cada mudança:

```
produto-specs/
├── README.md                        como propor uma mudança
├── CODEOWNERS                       quem aprova cada pasta
├── templates/
│   └── intent.md                    o modelo (o mesmo da skill)
├── changes/
│   └── 2026-11-status-do-pedido/    uma pasta por mudança: <ano>-<mês>-<slug>
│       ├── intent.md                estágio 1 (esta página)
│       ├── spec.md                  estágio 2
│       └── plan.md                  estágio 3
└── .github/
    ├── pull_request_template.md     o checklist do product owner
    └── workflows/
        └── intent-check.yml         a checagem da estrutura do intent.md
```

O nome da pasta é o **id da mudança**. Os PRs nos repositórios `-web` e `-cms` citam esse id no título, por exemplo `[2026-11-status-do-pedido] Rota de status no Strapi`. É assim que a cadeia fica rastreável entre os três repositórios.

O time de plataforma monta isso **uma vez** e decide quem pode escrever no repositório.

## Passo a passo

1. **Quem teve a ideia descreve o problema com as próprias palavras:**
   - o que não consegue fazer hoje;
   - quem é afetado;
   - como seria o melhor;
   - o que fica de fora.

   Não precisa de linguagem formal.
2. **Converse até a ideia ficar concreta.** Com a skill `intent-template` ativa, o Claude faz as perguntas que um analista faria: escopo, usuários, restrições e como saber que deu certo.
3. **Peça ao Claude para escrever o resultado como `intent.md`,** no modelo da organização. A skill cuida do formato: problema, resultado esperado, usuários e sistemas afetados, restrições e perguntas em aberto.
4. **Quem teve a ideia corrige** o que o Claude entendeu errado.
5. **Comite o `intent.md` no repositório `-specs`,** num PR. Há dois caminhos para quem não usa git:
   - **Conector com escrita no claude.ai:**
     - o Owner da organização adiciona um conector do GitHub que consiga criar arquivos e abrir PRs. Pode ser um conector personalizado apontando para um servidor MCP remoto do GitHub. Confira no diretório de conectores o que o conector nativo do GitHub permite;
     - em **Organization settings > Connectors**, ajuste as ferramentas de escrita para **Needs approval**, para que a pessoa confirme antes de cada PR;
     - aí o próprio Claude abre o PR.
   - **Interface web do GitHub:** a pessoa abre `changes/` no navegador, usa **Add file → Create new file**, cola o conteúdo e escolhe **Propose changes**. O GitHub cria o branch e o PR sozinho.

   Nos dois caminhos, o autor e a data entram no registro, e o product owner recebe o PR.
6. **O product owner revisa e decide:**
   - **aceitar:** faz o **merge** do PR, e o status passa para `aceito`;
   - **recusar:** **fecha** o PR com um comentário.

   O merge é o gatilho do estágio 2.

```mermaid
flowchart TD
  src["Ideia (pessoa), issue no GitHub<br/>ou alerta (estágio 6)"] --> chat["Conversa no claude.ai<br/>com a skill intent-template"]
  chat --> draft["intent.md (status: proposto)"]
  draft --> fix["Quem teve a ideia corrige"]
  fix --> pr["PR em produto-specs<br/>(conector com escrita ou GitHub web)"]
  pr --> check["intent-check.yml<br/>seções obrigatórias presentes?"]
  check -- "falta seção" --> fix
  check -- "ok" --> po{"Product owner<br/>(CODEOWNERS)"}
  po -- "pede ajuste" --> fix
  po -- "fecha o PR" --> rej["Recusado<br/>(registro no PR)"]
  po -- "merge" --> acc["Aceito<br/>→ dispara o estágio 2"]
```

## Arquivos de exemplo

### O modelo: `templates/intent.md`

```markdown
# Intenção: <título curto>

- **Autor:** <nome>, <papel e área>
- **Status:** proposto
- **Origem:** <conversa | issue #<n> | alerta do monitoramento>
- **Data da ideia:** <AAAA-MM-DD>

## Problema
O que acontece hoje, com o impacto em números quando houver.

## Resultado esperado
O que deve passar a ser verdade. Sem descrever a solução técnica.

## Usuários e sistemas afetados
Quem é afetado e o que é tocado.

## Restrições
As regras que a solução precisa respeitar: dados pessoais, autenticação, desempenho, prazos, sistemas que não podem mudar.

## Fora do escopo
O que esta mudança não vai fazer.

## Perguntas em aberto
O que ainda não se sabe. Elas são levadas para o spec.
```

### O exemplo: `changes/2026-11-status-do-pedido/intent.md`

```markdown
# Intenção: status do pedido na área do cliente

- **Autor:** Marina Duarte, coordenadora de atendimento
- **Status:** proposto
- **Origem:** conversa
- **Data da ideia:** 2026-11-03

## Problema
Cerca de 40% dos contatos no atendimento são "onde está meu pedido?". O cliente
não tem como ver o status sozinho: o atendente consulta o sistema de pedidos e
responde à mão, e a fila no fim do mês passa de dois dias.

## Resultado esperado
O cliente logado vê, na área do cliente, cada pedido em aberto com o status,
o próximo passo e uma data prevista, sem precisar falar com o atendimento.

## Usuários e sistemas afetados
- Clientes com conta no portal.
- Atendimento (menos contatos).
- Área do cliente (Next.js), API do Strapi e o sistema de pedidos (ERP).

## Restrições
- Nenhum dado pessoal novo exposto: só o que o cliente já vê hoje no e-mail do pedido.
- Usar o login que já existe. Nenhum cadastro, token ou papel novo.
- O sistema de pedidos aceita no máximo 50 requisições por segundo.

## Fora do escopo
Cancelar ou alterar um pedido pelo portal.

## Perguntas em aberto
1. Pedidos de clientes que compraram sem conta (como convidados) entram?
2. A data prevista pode ser mostrada como compromisso ou só como estimativa?
```

Alguns cuidados que o exemplo mostra:
- o **problema** vem com um número;
- o **resultado esperado** não fala de tecnologia;
- as **restrições** vão aparecer de novo, rastreadas, no `spec.md`;
- as **perguntas em aberto** não são escondidas.

### A skill: `intent-template`

A mesma skill serve aos dois públicos:
- **no claude.ai,** para quem propõe a ideia: o Owner a envia em **Customize > Skills** como um ZIP da pasta;
- **no Claude Code,** pelo plugin da organização, em `claude-plugins/plugins/sdlc/skills/intent-template/` (montado no estágio 3), para quando o agente de monitoramento escreve o intent.

Nos dois casos ela fica disponível para toda a organização. No Team isso vem ligado por padrão. No Enterprise, o Owner liga em **Organization settings > Plugins & skills**.

`intent-template/SKILL.md`:

```markdown
---
name: intent-template
description: Escreve um intent.md no modelo da empresa a partir de uma ideia, um ticket ou um alerta. Use quando alguém quiser propor uma mudança, uma funcionalidade ou uma correção em um dos portais, ou pedir para "registrar uma ideia", "abrir uma intenção" ou "escrever o intent".
---

# Escrever um intent.md

1. Antes de escrever, faça as perguntas de um analista, uma ou duas por vez,
   até ter: o problema (com números, se houver), quem é afetado, como seria o
   melhor, o que fica de fora e as restrições conhecidas.
2. Escreva no modelo de `template.md`, nesta pasta. Mantenha as palavras de
   quem teve a ideia. Não proponha solução técnica: ela vem no spec.
3. Restrições de dados pessoais (LGPD): pergunte sempre se a mudança mostra,
   guarda ou envia dado pessoal, e registre a resposta em "Restrições".
4. Nunca copie dados reais de clientes para o intent: use descrições ("o nome
   do cliente"), não valores.
5. O que não estiver claro vai para "Perguntas em aberto", numerado.
6. O status é sempre "proposto". Quem aceita é o product owner, no merge.
7. Sugira o nome da pasta: `changes/<AAAA-MM>-<slug-em-kebab-case>/intent.md`.
```

A pasta da skill leva junto o `template.md`, com o mesmo conteúdo de `templates/intent.md`. Um arquivo de apoio pode ficar na pasta e ser citado no `SKILL.md`: o Claude o lê quando precisa.

### Quem aprova: `CODEOWNERS`

```
# Toda intenção, spec e plano passa pelo product owner do produto.
/changes/            @empresa/portal-product-owners
# O modelo e as automações são do time de plataforma.
/templates/          @empresa/plataforma
/.github/            @empresa/plataforma
```

Nas regras do branch `main` do `-specs`, ligue:
- **Require a pull request before merging**;
- **Require review from Code Owners**;
- **Dismiss stale pull request approvals when new commits are pushed**;
- o check `intent-check` como obrigatório.

### O checklist do product owner: `.github/pull_request_template.md`

```markdown
## Mudança
<!-- id da pasta, por exemplo 2026-11-status-do-pedido -->

## Checklist do product owner
- [ ] O problema está claro e tem um impacto descrito
- [ ] O resultado esperado não descreve uma solução técnica
- [ ] As restrições de dados pessoais (LGPD) foram perguntadas e registradas
- [ ] As perguntas em aberto estão numeradas
- [ ] Nenhum dado real de cliente aparece no texto
```

### A checagem da estrutura: `.github/workflows/intent-check.yml`

Uma checagem determinística e barata: o PR só passa se todo `intent.md` alterado tiver as seções do modelo.

```yaml
name: intent-check
on:
  pull_request:
    paths:
      - "changes/**/intent.md"
permissions:
  contents: read
jobs:
  intent-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Seções obrigatórias
        env:
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
        run: |
          set -euo pipefail
          status=0
          for f in $(git diff --name-only --diff-filter=AM "$BASE_SHA"...HEAD -- 'changes/**/intent.md'); do
            for s in "## Problema" "## Resultado esperado" "## Usuários e sistemas afetados" \
                     "## Restrições" "## Fora do escopo" "## Perguntas em aberto"; do
              if ! grep -qF "$s" "$f"; then
                echo "::error file=$f::falta a seção \"$s\""
                status=1
              fi
            done
            grep -q '^- \*\*Autor:\*\* ' "$f" || { echo "::error file=$f::falta a linha de autor"; status=1; }
          done
          exit "$status"
```

## Governança

| Pergunta | Resposta |
|---|---|
| **O que é a prova?** | O próprio `intent.md` comitado. O histórico do git em `-specs` mostra o autor, a data e cada revisão |
| **Quem aprova?** | O product owner, pelo CODEOWNERS. O merge registra o aceite e o fechamento do PR registra a recusa, com o motivo no comentário |
| **E o intent escrito pelo agente?** | Vale a mesma regra, venha o gatilho de uma pessoa ou de um evento: o product owner revisa e corrige antes do merge |
| **Dados pessoais** | O intent descreve dados, nunca os copia. A skill pergunta sobre a LGPD, e o checklist do PR confere |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado:** tempo até o intent comitado | Da primeira conversa ao `intent.md` com merge. O playbook espera que caia de semanas de levantamento e refinamento para horas | A "Data da ideia" do arquivo e a data do merge no git. Como aproximação, a abertura e o merge do PR |
| **Tardio:** taxa de sobrevivência | A parcela de intents que o product owner aceita para o Design, em vez de fechar | PRs com merge × PRs fechados em `changes/` |
| **Tardio:** rotatividade | Quantas mudanças o `intent.md` sofre depois do primeiro commit do `spec.md` da mesma mudança | `git log` da pasta da mudança |

Exemplos com o `gh` e o `git`, rodados no repositório `-specs`:

```bash
# Tempo médio, em horas, da abertura ao merge dos PRs de intenção (últimos 100)
gh pr list --state merged --limit 100 --search "intent.md in:files" \
  --json createdAt,mergedAt \
  | jq '[.[] | ((.mergedAt | fromdate) - (.createdAt | fromdate)) / 3600] | add / length'

# Rotatividade: commits no intent.md depois do primeiro commit do spec.md
dir=changes/2026-11-status-do-pedido
first_spec=$(git log --reverse --format=%H -- "$dir/spec.md" | head -1)
git rev-list --count "$first_spec"..HEAD -- "$dir/intent.md"
```

A busca `in:files` do primeiro exemplo é uma aproximação. Se o time usar um rótulo `intent` nos PRs, troque por `--label intent`.

## Armadilhas

- **Um intent que já é uma solução.** "Criar um endpoint `/orders/status`" é design, e não intenção. O spec fica pior, porque herda uma decisão que ninguém analisou.
- **Um intent escrito pelo agente que entra sem revisão.** O agente entende errado com confiança. A revisão de quem teve a ideia e do product owner é o controle.
- **Dados reais de clientes no texto.** Um print de tela do sistema de pedidos colado na conversa vira dado pessoal versionado para sempre no git.
- **Intents grandes demais.** Se o resultado esperado tem várias frases independentes, são várias mudanças. Separe-as, uma pasta para cada.
- **Duas fontes da verdade sem ligação.** Se a empresa também usa Jira ou outro sistema, escolha qual dos dois é a fonte de cada artefato. Ver a fonte da verdade, no estágio 3.
