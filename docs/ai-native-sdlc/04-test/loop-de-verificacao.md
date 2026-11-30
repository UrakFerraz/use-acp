# Dar ao Claude um loop de verificação

## O que muda

| | Tradicional | AI-native |
|---|---|---|
| **Quando chega o sinal de que funciona** | Tarde: o CI minutos depois, o QA dias depois, a produção semanas depois | **Na sessão:** o Claude roda os testes, o build ou o print, e itera até a checagem passar |
| **Quem confere a saída do agente** | Uma pessoa, que vira o gargalo | A própria sessão. O que chega ao engenheiro **já passou** |
| **Quem monta o loop** | — | O engenheiro que conduz a sessão |

**A diferença para o subagente `verifier`.** O loop roda durante a tarefa toda, quantas vezes for preciso. O [`verifier`](../03-build/sessoes-paralelas-e-subagentes.md) faz a checagem final, num contexto limpo, quando a sessão acha que terminou. Assim, o veredito não é moldado pelas mesmas suposições que produziram o código.

## Pré-requisitos e o que montar

- **Pré-requisitos:** nenhum.
- **O que montar:**
  - uma suíte de testes e um build que rodam localmente **com um único comando**;
  - para a interface, um jeito de o Claude **ver o resultado**: um navegador por MCP (Playwright) ou prints.

## Passo a passo

1. **Embrulhe a verificação num único comando,** que termina com código diferente de zero se algo falhar. Nesta stack, é o `npm run verify` em cada repositório (abaixo).
2. **No `CLAUDE.md`, liste cada comando com um exemplo de saída saudável.**
3. **Torne o alvo mensurável,** para o Claude conferir sem perguntar. Exemplos:
   - "todos os testes de `tests/api/pedidos-status.test.ts` passam";
   - "a rota responde 200 só com os quatro campos";
   - "o print bate com o mock aprovado".
4. **Na correção de bug, escreva primeiro o teste que falha:**
   - peça ao Claude para reproduzir o bug como teste;
   - rode o teste e confirme que ele falha **pelo motivo esperado**;
   - comite o teste.

   Só depois peça para fazê-lo passar **sem editar o teste**, com um hook garantindo isso (passo 7). Um teste que existia antes da correção, e que o agente não pôde reescrever, é a prova de que o bug acabou.
5. **Na interface, feche o loop visualmente:**
   - dê ao Claude um navegador e o mock;
   - itere: implementar, tirar o print, comparar, ajustar.

   Duas ou três rodadas é o normal, com melhora a cada uma.
6. **Faça da verificação parte de "pronto"** no `CLAUDE.md`: rode tudo antes de dizer que terminou, e mostre a saída.
7. **Proteja o loop.** Um agente que corrige código não pode enfraquecer a checagem. Há duas formas:
   - um hook que bloqueia a edição dos arquivos de teste durante a correção;
   - recusar na revisão qualquer diff de correção que mexa num teste.

```mermaid
flowchart TD
  task["Tarefa"] --> kind{"Correção de bug?"}
  kind -- "sim" --> red["Claude escreve o teste que reproduz o bug"]
  red --> fails{"Falha pelo<br/>motivo esperado?"}
  fails -- "não" --> red
  fails -- "sim" --> lock["Comita o teste e trava<br/>(npm run fix:start)"]
  lock --> impl["Implementa"]
  kind -- "não" --> impl
  impl --> verify["npm run verify"]
  verify -- "vermelho" --> impl
  verify -- "verde" --> ui{"Muda a interface?"}
  ui -- "sim" --> shot["Playwright: print × mock"]
  shot -- "diferente" --> impl
  shot -- "bate" --> done
  ui -- "não" --> done["Mostra a saída<br/>e o verifier confirma"]
```

## Arquivos de exemplo

### Um comando só: `package.json`

`portal-cms`:

```json
{
  "scripts": {
    "lint": "eslint . --max-warnings=0",
    "typecheck": "tsc --noEmit",
    "test": "jest --runInBand",
    "build": "strapi build",
    "check:api-policy": "node scripts/check-api-policy.mjs",
    "verify": "npm run lint && npm run typecheck && npm run check:api-policy && npm test && npm run build && echo \"verify ok\"",
    "fix:start": "node scripts/fix-lock.mjs start",
    "fix:end": "node scripts/fix-lock.mjs end"
  }
}
```

`portal-web`:

```json
{
  "scripts": {
    "lint": "eslint . --max-warnings=0",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:e2e": "playwright test",
    "build": "next build",
    "verify": "npm run lint && npm run typecheck && npm test && npm run build && echo \"verify ok\"",
    "fix:start": "node scripts/fix-lock.mjs start",
    "fix:end": "node scripts/fix-lock.mjs end"
  }
}
```

O `test:e2e` fica fora do `verify` do web porque é mais lento. O `verifier` e o CI o rodam.

### A seção de verificação do `CLAUDE.md`

Vale para os dois repositórios, cada um com os seus comandos:

```markdown
## Verificando o seu trabalho
- Build e checagens: `npm run verify`. Precisa terminar com "verify ok".
- Testes: nunca pule (`.skip`, `.only`) nem apague um teste que falha.
- Lint: zero avisos.
- Interface (portal-web): `npm run test:e2e -- <spec>` para o fluxo alterado.

Rode tudo isso antes de dizer que a tarefa terminou, e cole a saída.
Se um teste falhar, corrija o código, não o teste.
```

### O teste que falha primeiro: `tests/api/pedidos-status.test.ts` (no CMS)

O bug: o cliente A conseguia ver os pedidos do cliente B ao trocar um parâmetro na URL. O teste reproduz o bug **antes** da correção.

```ts
import request from "supertest";
import { criarCliente, loginComo, strapiDeTeste } from "../helpers";

describe("GET /api/minha-conta/pedidos/status", () => {
  it("não mostra pedidos de outro cliente, mesmo com ?cliente=", async () => {
    const a = await criarCliente({ pedidos: ["1001"] });
    const b = await criarCliente({ pedidos: ["2002"] });
    const token = await loginComo(a);

    const res = await request(strapiDeTeste().server.httpServer)
      .get(`/api/minha-conta/pedidos/status?cliente=${b.id}`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.pedidos.map((p: { numero: string }) => p.numero)).toEqual(["1001"]);
  });
});
```

### O hook que trava o teste: `scripts/fix-lock.mjs` e `hooks/test-lock.mjs`

O engenheiro começa a correção com `npm run fix:start -- tests/api/pedidos-status.test.ts`. A trava fica num arquivo fora do git, e o hook recusa qualquer edição nos arquivos travados até o `npm run fix:end`.

`scripts/fix-lock.mjs`:

```js
import { writeFileSync, rmSync, mkdirSync } from "node:fs";

const [cmd, ...files] = process.argv.slice(2);
const lock = ".claude/locked-tests.json"; // no .gitignore
if (cmd === "start") {
  if (!files.length) throw new Error("diga quais testes travar: npm run fix:start -- <arquivos>");
  mkdirSync(".claude", { recursive: true });
  writeFileSync(lock, JSON.stringify({ files, since: new Date().toISOString() }, null, 2));
  console.log(`travados durante a correção: ${files.join(", ")}`);
} else if (cmd === "end") {
  rmSync(lock, { force: true });
  console.log("trava removida");
}
```

`plugins/portal-stack/hooks/test-lock.mjs`, registrado no `hooks.json` do plugin como mais um `PreToolUse` em `Edit|Write`:

```js
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
const lockFile = path.join(root, ".claude/locked-tests.json");
const file = input.tool_input?.file_path;
if (!file || !existsSync(lockFile)) process.exit(0);

const { files } = JSON.parse(readFileSync(lockFile, "utf8"));
const rel = path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
if (files.includes(rel)) {
  process.stderr.write(
    `${rel} está travado durante esta correção. Faça o teste passar mudando o código, não o teste.\n`,
  );
  process.exit(2);
}
```

Como os outros hooks de `Edit|Write`, este não vê um comando de shell. Por isso o [`REVIEW.md`](../05-deploy/revisao-de-pr.md) do estágio 5 traz a outra metade da regra: um PR de correção que altera um teste já comitado no próprio PR é um achado **Importante**.

### O navegador para o loop visual: `portal-web/.mcp.json`

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@<versao-aprovada>"]
    }
  }
}
```

Fixe a versão do pacote, em vez de `@latest`: troque `<versao-aprovada>` pela versão que o time de plataforma aprovou. O servidor também precisa estar na lista de servidores MCP aprovados das managed settings ([estágio 5](../05-deploy/managed-settings.md)).

Com ele, o Claude abre a página local, tira o print e compara com o mock. O mock é o export do Claude Design ou o PNG do Figma, comitado em `tests/visual/mocks/`.

Para o CI, a mesma comparação vira um teste do Playwright:

```ts
import { expect, test } from "@playwright/test";

test("painel de status bate com o mock aprovado", async ({ page }) => {
  await page.goto("/pedidos");
  await expect(page.getByRole("heading", { name: "Meus pedidos" })).toBeVisible();
  await expect(page).toHaveScreenshot("pedidos-status.png", { maxDiffPixelRatio: 0.02 });
});
```

### A verificação como garantia: um hook `Stop` (opcional)

Se a organização quiser **garantir**, e não só pedir, que a sessão não termine com o verify vermelho, um hook `Stop` roda o `npm run verify` sempre que houve mudança. Sair com o código 2 impede a parada e manda a falha ao Claude.

```js
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const input = JSON.parse(readFileSync(0, "utf8"));
if (input.stop_hook_active) process.exit(0); // evita laço: já estamos continuando por causa deste hook
const cwd = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;

const dirty = spawnSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" }).stdout.trim();
if (!dirty) process.exit(0);

const v = spawnSync("npm", ["run", "verify"], { cwd, encoding: "utf8", timeout: 600_000 });
if (v.status !== 0) {
  process.stderr.write(`npm run verify falhou. Corrija antes de encerrar:\n${(v.stdout + v.stderr).slice(-4000)}`);
  process.exit(2);
}
```

O verify inteiro leva minutos. Use este hook nas sessões autônomas (auto mode, CI), e não necessariamente nas interativas. Confira o campo `stop_hook_active` e o comportamento do código 2 no `Stop` na [referência de hooks](https://code.claude.com/docs/en/hooks) da versão instalada.

## Governança

| Pergunta | Resposta |
|---|---|
| **O que é obrigatório?** | A verificação antes de dizer "pronto", e a trava dos testes durante a correção. As duas viram hooks quando a organização quer garantia |
| **Qual é a prova?** | A saída literal do `npm run verify`, do teste ou da comparação de print que o Claude rodou e colou. A prova vem da ferramenta, não da palavra do agente |
| **Onde fica o registro?** | No histórico da sessão e no check run do PR. A exportação de OpenTelemetry **não** inclui prompts, respostas nem saídas de ferramentas por padrão: se o time de observabilidade precisar disso, ligue as configurações de conteúdo, sabendo que elas capturam dados sensíveis |
| **Quem aprova?** | O code owner que revisa o PR. Com a prova mecânica anexada, ele foca na intenção e no risco |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | A taxa de sucesso do CI **na primeira execução** nos PRs escritos pelo agente | O próprio CI. Os commits do Claude Code levam o trailer `Co-Authored-By: Claude`, que separa esses PRs |
| **Tardio** | O tempo de revisão por PR, que deve cair quando os testes pegam o que os revisores pegavam, e a taxa de falha de mudanças | Os metadados dos PRs e o registro de incidentes |

```bash
# PRs com commits do Claude e o resultado da primeira execução do CI (últimos 50)
gh pr list --state merged --limit 50 --json number,commits \
  | jq -r '.[] | select(any(.commits[]; .messageBody | test("Co-Authored-By: Claude"))) | .number' \
  | while read -r n; do
      sha=$(gh pr view "$n" --json commits -q '.commits[0].oid')
      gh api "repos/{owner}/{repo}/commits/$sha/check-runs" -q '[.check_runs[].conclusion] | all(. == "success")' \
        | sed "s/^/#$n primeira execução verde: /"
    done
```

## Armadilhas

- **Verificar não fazer parte de "pronto".** O Claude para quando acha que terminou, e quem descobre o erro é o revisor.
- **O agente poder editar o teste durante a correção.** O caminho mais curto para o verde é mudar a expectativa.
- **Um alvo que não dá para medir.** "Deixe a página bonita" não fecha o loop. "Bate com o mock, com no máximo 2% de diferença" fecha.
- **Pular o teste que falha primeiro.** Sem ele, não há prova de que o bug existia, nem de que acabou.
- **O verify depender de algo que só existe numa máquina.** O banco do compose, as variáveis do `.env.example` e os mocks do CMS precisam estar no repositório, senão o loop funciona para uma pessoa só.
