# Skills como conhecimento institucional, e hooks de build

## O que muda

**Skills.** As skills tornam o conhecimento institucional **operacional**:
- **explícito:** está escrito;
- **versionado:** fica no git;
- **aplicado em todo lugar:** por todos os agentes, em todos os repositórios;
- **atualizado num lugar só:** quando a política muda.

A regra do playbook: **escreva uma skill para o conhecimento que precisa ser aplicado sempre do mesmo jeito**. Não escreva uma para o que cabe no `CLAUDE.md` ou num prompt.

**Hooks.** Uma skill é um **controle consultivo**: torna provável que o Claude aplique a política, mas nada o obriga. O que precisa valer sempre ganha uma camada **determinística** atrás, e as três camadas se completam:

| Camada | O que faz |
|---|---|
| **A skill** | Torna a violação **rara** |
| **O hook** | Torna a violação **quase impossível** na sessão |
| **O check obrigatório no PR** | Pega o que chegou ao branch por outro caminho |

## Pré-requisitos e o que montar

- **Pré-requisitos:** nenhum. O [`CLAUDE.md`](claude-md.md) ajuda, mas a skill não depende dele.
- **O que montar:**
  - uma política com um **dono** nomeado e uma fonte oficial escrita;
  - nesta stack, também o **marketplace de plugins da organização**, porque as mesmas skills e hooks valem para os 8 repositórios.

## O marketplace da organização: `claude-plugins`

O playbook diz que a skill pode ficar em `.claude/skills/<nome>/`, dentro do repositório, ou ser distribuída para a organização inteira por um **plugin**. Com 8 repositórios, a segunda opção evita 8 cópias da mesma política.

```
claude-plugins/                          repositório da organização
├── .claude-plugin/
│   └── marketplace.json                 o catálogo
├── CODEOWNERS                           cada pasta de skill com o dono da política
└── plugins/
    ├── sdlc/                            o processo (estágios 1 e 2)
    │   ├── .claude-plugin/plugin.json
    │   └── skills/intent-template/ ...
    ├── politicas/                       as políticas (estágio 2)
    │   ├── .claude-plugin/plugin.json
    │   └── skills/
    │       ├── seguranca-api-strapi/SKILL.md
    │       ├── lgpd-dados-pessoais/SKILL.md
    │       ├── brand-voice/SKILL.md
    │       ├── portal-ux/SKILL.md
    │       └── spec-from-intent/ ...
    └── portal-stack/                    a stack: skills, subagentes e hooks
        ├── .claude-plugin/plugin.json
        ├── skills/
        │   ├── nextjs-conventions/SKILL.md
        │   └── strapi-content-modeling/SKILL.md
        ├── agents/                      verifier, researcher, simplifier
        └── hooks/
            ├── hooks.json
            ├── protect-paths.mjs
            └── format-and-lint.mjs
```

### `.claude-plugin/marketplace.json`

```json
{
  "name": "empresa-plugins",
  "description": "Skills, subagentes e hooks dos portais",
  "owner": { "name": "Time de plataforma" },
  "plugins": [
    { "name": "sdlc", "source": "./plugins/sdlc", "description": "Intenção e especificação (estágios Plan e Design)" },
    { "name": "politicas", "source": "./plugins/politicas", "description": "Segurança da API, LGPD, marca e UX" },
    { "name": "portal-stack", "source": "./plugins/portal-stack", "description": "Next.js + Strapi: convenções, subagentes e hooks de build" }
  ]
}
```

### `plugins/portal-stack/.claude-plugin/plugin.json`

```json
{
  "name": "portal-stack",
  "version": "1.4.0",
  "description": "Convenções Next.js + Strapi, subagentes e hooks de build dos portais"
}
```

**Suba o `version` a cada release.** O usuário só recebe a cópia nova de um plugin quando a versão muda.

### Ligar o marketplace num repositório: `.claude/settings.json`

Este é o arquivo do `portal-cms`. O do `portal-web` é igual, sem o hook da política da API.

```json
{
  "extraKnownMarketplaces": {
    "empresa-plugins": {
      "source": { "source": "github", "repo": "empresa/claude-plugins" }
    }
  },
  "enabledPlugins": {
    "sdlc@empresa-plugins": true,
    "politicas@empresa-plugins": true,
    "portal-stack@empresa-plugins": true
  },
  "permissions": {
    "allow": [
      "Bash(npm run verify)",
      "Bash(npm test *)",
      "Bash(npm run check:api-policy *)",
      "Bash(docker compose up -d db)"
    ]
  },
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/.claude/hooks/api-policy.mjs", "timeout": 30 }
        ]
      }
    ]
  }
}
```

O que cada pessoa e cada admin precisa saber:
- **A chave do marketplace** (`empresa-plugins`) tem de ser igual ao `name` do `marketplace.json`.
- **Num repositório,** o `extraKnownMarketplaces` só vale depois que a pessoa aceita o diálogo de confiança da pasta.
- **O `enabledPlugins` não instala o plugin.** Cada pessoa roda uma vez:

  ```bash
  claude plugin install portal-stack@empresa-plugins --scope project
  ```
- **A atualização automática** em segundo plano vem **desligada** num marketplace próprio. Ela é ligada pelo usuário em `/plugin`, ou para todos pelo admin, com `"autoUpdate": true` nas managed settings ([estágio 5](../05-deploy/managed-settings.md)).
- **Acesso ao git:** a atualização usa as credenciais git da própria pessoa, sem pedir nada. Para um repositório privado por HTTPS, rode `gh auth login` e `gh auth setup-git`.

### Quem é dono de cada skill: `claude-plugins/CODEOWNERS`

```
/plugins/politicas/skills/seguranca-api-strapi/  @empresa/seguranca
/plugins/politicas/skills/lgpd-dados-pessoais/   @empresa/dpo
/plugins/politicas/skills/brand-voice/           @empresa/marca
/plugins/politicas/skills/portal-ux/             @empresa/ux
/plugins/portal-stack/                           @empresa/plataforma @empresa/tech-leads
/plugins/sdlc/                                   @empresa/plataforma
/.claude-plugin/                                 @empresa/plataforma
```

## Passo a passo: uma skill

1. **Escolha um conhecimento que hoje é aplicado sem consistência.** Exemplos:
   - o padrão de segurança da API do Strapi;
   - como modelar um tipo de conteúdo;
   - uma regra da marca.
2. **Escreva a skill:** uma pasta com um `SKILL.md`.
   - O **`description`** do frontmatter diz **quando** ela entra.
   - O **corpo** diz **o que fazer**.
   - Um engenheiro escreve a partir da fonte oficial do dono da política, com ajuda do Claude.
   - Arquivos de apoio (exemplos, modelos, scripts) podem ir na pasta e ser citados no `SKILL.md`.
3. **Coloque a skill no plugin certo** do `claude-plugins`, por PR, com o dono da política como revisor (CODEOWNERS).
4. **Teste se ela é acionada.** Peça a tarefa de vários jeitos diferentes e confira que a skill carrega em todos. Exemplos para a `strapi-content-modeling`:
   - "crie um tipo de conteúdo de FAQ";
   - "preciso de uma coleção de lojas no CMS";
   - "adicione um campo de telefone ao perfil".

   Se algum jeito não aciona, melhore o `description`.
5. **Quando a política mudar,** mude a skill e peça a aprovação do dono.
6. **Distribua:** suba o `version` do plugin. Com o `autoUpdate` ligado pelo admin, as sessões recebem a versão nova sozinhas.

### `plugins/portal-stack/skills/strapi-content-modeling/SKILL.md`

```markdown
---
name: strapi-content-modeling
description: Como modelar tipos de conteúdo, componentes e relações no Strapi 5 dos portais. Use ao criar ou alterar um content type, um componente, uma relação ou um campo no portal-cms.
---

# Modelagem de conteúdo no Strapi

1. Coleção (collectionType) para o que tem vários itens; single type para páginas únicas.
2. Nomes no singular e em kebab-case (`loja`, `pergunta-frequente`); campos em camelCase.
3. Blocos repetidos de página viram componentes em `src/components/<categoria>/`.
4. Ligue `draftAndPublish` em todo conteúdo editorial. Desligue em dados de sistema.
5. Campos com dado pessoal: aplique a skill `lgpd-dados-pessoais` e registre o campo
   em `config/pii-fields.json`.
6. Textos visíveis ao cliente: ligue o i18n no tipo e no campo.
7. Depois de mudar o schema, rode `npm run strapi ts:generate-types` e comite o
   resultado. Nunca edite `types/generated/` à mão.
8. Uma mudança que apaga ou renomeia campo com dados precisa de migration
   (ver `database/migrations/README.md`) e de um ponto de atenção no plano.
```

### `plugins/portal-stack/skills/nextjs-conventions/SKILL.md` (trecho)

```markdown
---
name: nextjs-conventions
description: Convenções do Next.js (App Router) nos portais. Use ao criar ou alterar páginas, layouts, componentes, rotas de API ou o acesso ao CMS no portal-web.
---
...
2. Dados do CMS só por `lib/cms/client.ts`, sempre com `revalidate` ou `cache` explícito.
3. Área do cliente: dados por usuário nunca em cache compartilhado.
...
```

## Hooks como proteção no build

A maior parte das ações durante o build são edições de arquivo e comandos de shell, então são os hooks do build que mais disparam. Na fase de build, eles podem:
- **bloquear edições em caminhos protegidos,** como os tipos gerados do Strapi;
- **rodar o formatador e o linter** depois de cada edição, para o desvio não se acumular;
- **manter credenciais fora do diff;**
- **dar respaldo a qualquer skill** cuja política precise valer sem exceção.

**Um hook roda em toda ação que casa com ele.** Os de build precisam ser **rápidos e limitados ao arquivo alterado**. As checagens pesadas, como a suíte inteira, ficam no commit ou no PR.

**Por que os hooks são em Node:** o playbook usa scripts de shell com `jq`. Nesta stack, todo mundo já tem o Node (é a mesma versão do projeto), e um script `.mjs` funciona igual no Linux, no macOS e no Windows, sem instalar nada.

### Os hooks do plugin: `plugins/portal-stack/hooks/hooks.json`

Dentro de um plugin, o arquivo leva um objeto `hooks` por fora, e `${CLAUDE_PLUGIN_ROOT}` aponta para a pasta do plugin.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          { "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}\"/hooks/protect-paths.mjs", "timeout": 10 }
        ]
      }
    ],
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          { "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}\"/hooks/format-and-lint.mjs", "timeout": 60 }
        ]
      }
    ]
  }
}
```

### Caminhos protegidos: `hooks/protect-paths.mjs` (`PreToolUse`)

Num `PreToolUse`, sair com o código 2 **bloqueia** a edição, e o texto do stderr vai para o Claude como motivo. Por isso a mensagem precisa dizer o que fazer.

```js
// Bloqueia edições em caminhos que não se editam à mão.
import { readFileSync } from "node:fs";
import path from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const file = input.tool_input?.file_path;
if (!file) process.exit(0);

const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
const rel = path.relative(root, path.resolve(root, file)).split(path.sep).join("/");

const rules = [
  { test: (p) => p.startsWith("types/generated/"), why: "tipos gerados do Strapi: rode `npm run strapi ts:generate-types`" },
  { test: (p) => /(^|\/)\.env(\..*)?$/.test(p), why: "arquivo de segredos: peça a variável ao time de plataforma" },
  { test: (p) => p === "package-lock.json", why: "dependências são do time de plataforma: use `npm install` só se o plano pedir" },
  { test: (p) => p.startsWith(".github/workflows/"), why: "workflows de CI são do time de plataforma: abra um PR à parte" },
];

const hit = rules.find((r) => r.test(rel));
if (hit) {
  process.stderr.write(`Edição bloqueada em ${rel}: ${hit.why}.\n`);
  process.exit(2);
}
process.exit(0);
```

### Formatação e lint: `hooks/format-and-lint.mjs` (`PostToolUse`)

Um `PostToolUse` não desfaz a edição, que já aconteceu. Sair com o código 2 manda a mensagem para o Claude, que corrige a linha em seguida.

```js
// Formata o arquivo editado e aponta os erros de lint, só nele.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const input = JSON.parse(readFileSync(0, "utf8"));
const file = input.tool_input?.file_path;
if (!file || !/\.(ts|tsx|js|jsx|mjs|json|css|md)$/.test(file)) process.exit(0);

const cwd = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
const run = (args) => spawnSync("npx", ["--no-install", ...args], { cwd, encoding: "utf8", timeout: 50_000 });

run(["prettier", "--write", file]);

if (/\.(ts|tsx|js|jsx|mjs)$/.test(file)) {
  const lint = run(["eslint", "--max-warnings=0", file]);
  if (lint.status !== 0) {
    process.stderr.write(`ESLint encontrou problemas em ${file}:\n${lint.stdout}${lint.stderr}`);
    process.exit(2);
  }
}
process.exit(0);
```

### A política da API como hook e como check: `portal-cms`

Este é o exemplo do playbook trazido para o Strapi. A regra 6 da skill `seguranca-api-strapi`, "sem dados pessoais em logs", ganha um script determinístico. **O mesmo script** roda em dois lugares: como hook, depois de cada edição, e como check obrigatório no PR.

`scripts/check-api-policy.mjs`:

```js
// Falha se um arquivo da API registrar o corpo da requisição ou um campo com dado pessoal.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const pii = JSON.parse(readFileSync("config/pii-fields.json", "utf8")); // ex.: ["cpf", "telefone", "email", "nome"]
const logCall = /\b(strapi\.log|console)\.(log|info|warn|error|debug)\s*\(/;

function filesFrom(args) {
  if (args.length) return args;
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".ts")) out.push(p);
    }
  };
  walk("src/api");
  return out;
}

let failures = 0;
for (const file of filesFrom(process.argv.slice(2))) {
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (!logCall.test(line)) return;
    const field = pii.find((f) => new RegExp(`\\b${f}\\b`).test(line));
    if (/ctx\.request\.body|\bbody\b/.test(line) || field) {
      console.error(`${file}:${i + 1}: log com ${field ? `o campo pessoal "${field}"` : "o corpo da requisição"}`);
      failures++;
    }
  });
}
if (failures) {
  console.error("Regra 6 de seguranca-api-strapi: registre ids, nunca dados pessoais ou corpos.");
  process.exit(1);
}
```

No `package.json`, ligue o script com `"check:api-policy": "node scripts/check-api-policy.mjs"`.

`.claude/hooks/api-policy.mjs`, que liga o script ao hook do `.claude/settings.json` mostrado acima:

```js
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
const file = input.tool_input?.file_path;
if (!file) process.exit(0);
const rel = path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
if (!/^src\/api\/.+\.ts$/.test(rel)) process.exit(0);

const r = spawnSync("node", ["scripts/check-api-policy.mjs", rel], { cwd: root, encoding: "utf8" });
if (r.status !== 0) {
  process.stderr.write(r.stderr);
  process.exit(2);
}
```

**A lacuna, e como fechá-la.** Um hook em `Edit|Write` **não dispara quando um comando de shell altera um arquivo**. Por isso o mesmo script roda como **check obrigatório** em todo PR do `-cms`, marcado como obrigatório nas regras do branch.

`.github/workflows/api-policy.yml`:

```yaml
name: api-policy
on:
  pull_request:
    paths:
      - "src/api/**"
      - "config/pii-fields.json"
permissions:
  contents: read
jobs:
  api-policy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
      - run: node scripts/check-api-policy.mjs
```

**Pedidos de aprovação não são hooks de build.** Um hook que pede a aprovação de uma pessoa pertence aos portões do [estágio 5](../05-deploy/hooks-como-portoes.md). Uma pergunta durante o build põe uma pessoa no caminho crítico de cada sessão paralela.

```mermaid
flowchart LR
  edit["Claude edita<br/>src/api/.../controller.ts"] --> pre{"PreToolUse<br/>protect-paths"}
  pre -- "caminho protegido<br/>(exit 2)" --> blocked["Edição bloqueada<br/>com o motivo"]
  pre -- "ok" --> done["Edição feita"]
  done --> post1["PostToolUse<br/>format-and-lint"]
  done --> post2["PostToolUse<br/>api-policy"]
  post1 -- "erro (exit 2)" --> fix["Claude corrige"]
  post2 -- "log com dado pessoal<br/>(exit 2)" --> fix
  shell["Arquivo alterado<br/>por comando de shell"] -. "hook não vê" .-> ci["Check obrigatório no PR<br/>api-policy.yml"]
  done --> ci
```

## Governança

| Pergunta | Resposta |
|---|---|
| **A skill garante a política?** | Não: é um controle consultivo. O que tem de valer sempre ganha hook e check no PR |
| **Onde fica o registro?** | O uso de cada skill aparece no histórico da sessão. As mudanças nas skills ficam no git do `claude-plugins` |
| **Quem aprova uma mudança na skill?** | O dono da política, como revisor de código, pelo CODEOWNERS |
| **Um hook de projeto pode ser desligado?** | Sim. Um hook em `.claude/settings.json` ou num plugin pode ser desligado pelo engenheiro, por exemplo com `disableAllHooks` nas configurações locais. O que não pode ser desligado vai para as managed settings ([estágio 5](../05-deploy/managed-settings.md)). Por isso o check obrigatório no PR continua necessário |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | O tempo entre o dono aprovar uma mudança de política e a skill atualizada entrar | O PR na pasta da skill no `claude-plugins` |
| **Tardio** | Os achados da revisão de PR que citam a política. Devem cair para perto de zero. Se não caem, a skill não está sendo acionada ou o texto dela se afastou da política oficial | Os comentários da revisão (estágio 5) |

## Armadilhas

- **Tratar a skill como garantia.** Sem o hook e o check, a política é uma sugestão.
- **Hooks lentos em toda edição.** Rodar a suíte inteira num `PostToolUse` trava a sessão. Limite ao arquivo alterado.
- **Confiar só no `Edit|Write`.** Um `sed` ou um gerador de código passam por fora. O check no PR é a rede.
- **Descrições vagas.** Uma skill que nunca carrega é uma política que não existe. Teste o acionamento com vários jeitos de pedir.
- **Uma cópia da skill em cada repositório.** Ela diverge na primeira mudança. A política mora no plugin.
