# O CLAUDE.md

## O que é

O `CLAUDE.md` é o arquivo que dá ao Claude o que uma pessoa nova no time precisaria saber:
- as convenções;
- os comandos;
- a arquitetura;
- os erros que o time vê com mais frequência.

O conhecimento que vivia na cabeça das pessoas ou num wiki vira um arquivo que o agente lê **no começo de toda sessão**. O time inteiro mantém esse arquivo e o corrige sempre que o Claude erra.

## Pré-requisitos e o que montar

- **Pré-requisitos:** nenhum. É o play que o playbook recomenda para começar.
- **O que montar:**
  - um repositório;
  - o Claude Code instalado;
  - um engenheiro que conheça bem o código.

## Passo a passo

1. **Rode `/init` no repositório.** O Claude gera um `CLAUDE.md` inicial a partir do que encontra. Se já existir um, o `/init` sugere melhorias em vez de sobrescrever.
2. **Corte até o que uma pessoa nova precisa no primeiro dia.** Fique com:
   - os comandos de build, teste e lint;
   - as convenções que importam;
   - o que o Claude insiste em errar.
3. **Comite o `CLAUDE.md` na raiz do repositório.** O time compartilha uma versão só, e as mudanças passam por revisão como código.
4. **A regra de trabalho:** quando o Claude comete o mesmo erro duas vezes, a correção vai para o `CLAUDE.md`.
5. **Mantenha o arquivo curto.**
   - O playbook diz: menos de uma página.
   - A [documentação do Claude Code](https://code.claude.com/docs/en/memory) recomenda menos de 200 linhas por arquivo.
   - O Claude lê tudo em toda sessão. Conteúdo velho gasta contexto e diminui a aderência às regras.

## Onde cada coisa fica

O Claude Code junta vários arquivos de memória, do mais amplo ao mais específico. Eles são **concatenados**, e um não substitui o outro:

| Arquivo | Para quê, nesta stack | Versionado? |
|---|---|---|
| `CLAUDE.md` na raiz de cada repositório | Os comandos, as convenções, a arquitetura e os erros recorrentes **daquele** repositório | Sim |
| `.claude/rules/*.md` com `paths` | Regras que só carregam quando o Claude mexe em arquivos de um caminho, como as regras de rotas do Strapi em `src/api/**` | Sim |
| `CLAUDE.local.md` | As preferências de um engenheiro naquele repositório | Não (vai no `.gitignore`) |
| `~/.claude/CLAUDE.md` | As preferências pessoais de cada engenheiro em todos os projetos | Não |
| O `CLAUDE.md` de política gerenciada | Algo que a organização queira em toda sessão, em todas as máquinas | Distribuído pelo time de plataforma |

**O que não vai no `CLAUDE.md`:** as políticas que valem para os 8 repositórios, como segurança, LGPD, marca e UX. Elas são **skills** no plugin da organização ([skills e hooks de build](skills-e-hooks-de-build.md)), atualizadas num lugar só. O `CLAUDE.md` fica com o que é específico do repositório.

## Arquivos de exemplo

### `portal-cms/CLAUDE.md`

```markdown
# portal-cms

Strapi 5 (TypeScript) do Portal do Cliente: o conteúdo do site e a API da área do cliente.

## Comandos
- Banco local: `docker compose up -d db` (Postgres na porta 5433)
- Rodar: `npm run develop` (admin em http://localhost:1337/admin)
- Verificar tudo: `npm run verify` (lint, tipos, testes e build; termina com "verify ok")
- Só os testes: `npm test` (Jest + Supertest, sobe um Strapi de teste contra o Postgres do compose)
- Tipos do Strapi: `npm run strapi ts:generate-types` (gera types/generated/, nunca edite à mão)

## Convenções
- Cada recurso da API fica em `src/api/<recurso>/` com routes, controllers e services.
- Rotas novas nascem fechadas: libere por papel em `src/bootstrap/permissions.ts`, nunca pelo admin.
- Controllers finos: a regra de negócio fica no service.
- Toda rota nova tem teste em `tests/api/`, cobrindo sem login (401) e o acesso de outro usuário.
- Datas trafegam em ISO 8601, em UTC.

## Arquitetura
- O ERP (pedidos) é acessado só por `src/services/erp/client.ts`, com timeout de 3 s.
  Limite do ERP: 50 req/s. Leia com cache, nunca faça polling.
- Mídia vai para o S3 pelo provider de upload; nada é gravado em disco no container.
- As mudanças seguem `portal-specs/changes/<id>/plan.md`. Cite o id no título do PR.

## O que o Claude costuma errar
- Não registre `ctx.request.body` nem o corpo das respostas: podem ter dados pessoais.
- Não suba versões de dependências: o time de plataforma cuida disso.
- Não altere `config/database.ts` nem `config/plugins.ts` sem pedido explícito.
- Não use `entityService`: no Strapi 5, use a Document Service API (`strapi.documents()`).
```

### `portal-web/CLAUDE.md`

```markdown
# portal-web

Next.js (App Router, TypeScript) do Portal do Cliente: site público e área do cliente.

## Comandos
- Rodar: `npm run dev` (http://localhost:3000; precisa do portal-cms em :1337 ou de `CMS_URL`)
- Verificar tudo: `npm run verify` (lint, tipos, testes unitários e build; termina com "verify ok")
- Unitários: `npm test` (Vitest + Testing Library)
- Ponta a ponta: `npm run test:e2e` (Playwright, com o CMS simulado em tests/mocks/)

## Convenções
- Server Components por padrão; `"use client"` só onde há interação.
- Toda leitura do CMS passa por `lib/cms/client.ts`, com `revalidate` explícito.
  Páginas públicas: ISR; área do cliente: dados por usuário, nunca em cache compartilhado.
- Textos para o cliente seguem a skill `brand-voice`; telas seguem a skill `portal-ux`.
- Componentes acessíveis: todo elemento interativo tem rótulo; nada depende só de cor.

## Arquitetura
- `app/(site)/`: páginas públicas. `app/(conta)/`: área do cliente, atrás do middleware de sessão.
- A sessão do cliente é um cookie httpOnly com o JWT do Strapi; o token nunca vai ao browser em JS.
- O web nunca chama o ERP: só a API do portal-cms.
- O webhook de publicação do Strapi chama `app/api/revalidate/route.ts`.

## O que o Claude costuma errar
- Não use `fetch` sem `cache` ou `revalidate` definido na área do cliente.
- Não leia `process.env` em Client Components: só variáveis `NEXT_PUBLIC_*` chegam ao browser.
- Não crie rotas de API em `pages/`: o projeto usa só o App Router.
```

### Uma regra por caminho: `portal-cms/.claude/rules/rotas-da-api.md`

```markdown
---
paths:
  - "src/api/**/*.ts"
---

# Rotas e controllers da API

- Antes de criar ou alterar uma rota, aplique a skill `seguranca-api-strapi`.
- Depois de editar, rode `npm run check:api-policy` e corrija o que ele apontar.
```

Ela só entra no contexto quando o Claude lê ou edita um arquivo da API. Assim, o `CLAUDE.md` principal fica curto.

## Governança

| Pergunta | Resposta |
|---|---|
| **O que é aplicado?** | As convenções, pelo arquivo que o Claude lê em toda sessão |
| **Onde fica o registro?** | No histórico do git do `CLAUDE.md` e de `.claude/rules/` |
| **Quem aprova uma mudança?** | Os code owners do repositório, na revisão do PR. Ponha `CLAUDE.md` e `.claude/` no CODEOWNERS com o tech lead |
| **O que mais testa o arquivo?** | As evals do [estágio 4](../04-test/evals-continuas-no-ci.md) rodam de novo a cada mudança no `CLAUDE.md` e pegam quando um corte remove uma regra importante |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | Com que frequência o Claude repete um erro que o `CLAUDE.md` deveria ter evitado | As mudanças no `CLAUDE.md` no git (cada linha nova em "O que o Claude costuma errar" é um erro que se repetiu) e os achados repetidos da revisão de PR |
| **Tardio** | O tempo até o primeiro PR com merge de uma pessoa nova no time | O histórico de PRs |

```bash
# Quantas regras novas em "O que o Claude costuma errar" por mês
git log --since="6 months ago" --format='%ad' --date=format:'%Y-%m' -p -- CLAUDE.md \
  | awk '/^[0-9]{4}-[0-9]{2}$/ {m=$0} /^\+- Não / {n[m]++} END {for (k in n) print k, n[k]}' | sort
```

## Armadilhas

- **Conteúdo velho.** Um comando que mudou de nome faz o Claude falhar toda sessão, e ele lê o arquivo inteiro sempre.
- **Arquivo longo demais.** Acima do limite, as regras perdem força. Mova o que é por caminho para `.claude/rules/`, e o que é política da organização para skills.
- **Corrigir o mesmo erro na conversa toda vez.** Se o erro se repetiu, ele vai para o arquivo.
- **Copiar o mesmo `CLAUDE.md` para os 8 repositórios.** O que é comum é política, e política é skill. O `CLAUDE.md` é do repositório.
