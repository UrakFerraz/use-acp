# Plan mode como ponto de partida, e auto mode

## O que muda

| | Tradicional | AI-native |
|---|---|---|
| **Como começa** | O engenheiro lê o desenho e começa a programar. O "como" (arquivos, ordem, testes) fica na cabeça dele ou num comentário do ticket | O trabalho começa com um **plano escrito**, feito pelo Claude em **plan mode**, em que ele lê o código mas não muda nada |
| **Quando dá para revisar** | Só no diff pronto, quando refazer já é caro | No plano, quando mudar de rumo ainda é editar um documento |
| **O registro** | Nenhum | O plano aprovado é comitado como `plan.md` e entra na trilha de auditoria |

## Pré-requisitos

- **O intent e o spec da mudança**, se existirem ([estágio 1](../01-plan/capturar-intent.md) e [estágio 2](../02-design/requisitos-e-design.md)).
- **O [`CLAUDE.md`](claude-md.md) ajuda,** mas não é obrigatório.

## O que montar

- **O Claude Code com acesso aos repositórios.**
- **Os três repositórios lado a lado** na máquina do engenheiro: `portal-specs`, `portal-cms` e `portal-web`, na mesma pasta pai.

Como os repositórios são separados, a sessão de planejamento abre no `-specs`, que é onde o `plan.md` vai morar, e **acrescenta os dois repositórios de código** com `--add-dir`. Assim o Claude lê os três, e o plano já sai no lugar certo.

```bash
cd ~/code/portal-specs
claude --permission-mode plan --add-dir ../portal-cms --add-dir ../portal-web
```

Para o plan mode ser o padrão de todas as sessões de um repositório, use o `.claude/settings.json` desse repositório:

```json
{
  "permissions": {
    "defaultMode": "plan"
  }
}
```

Durante a sessão, `Shift+Tab` alterna entre os modos, e um prompt que começa com `/plan` roda só aquele pedido em plan mode.

## Passo a passo

1. **Comece em plan mode,** com o comando acima.
2. **Dê ao Claude o `intent.md` e o `spec.md`,** e peça um plano de implementação que nomeie:
   - os arquivos que mudam em cada repositório;
   - a ordem de trabalho;
   - os testes que provam a mudança.
3. **Interrogue o plano:** o que essa mudança pode quebrar? Qual é o passo mais arriscado? Que alternativas você descartou, e por quê?
4. **Itere até que um engenheiro que nunca viu a conversa consiga implementar só com o plano.**
5. **Comite o plano aprovado** como `changes/<id>/plan.md`, num PR no `-specs`. Ele entra na trilha de auditoria, e a revisão de PR do [estágio 5](../05-deploy/revisao-de-pr.md) compara o diff final com ele.
6. **Aceite o plano e deixe o Claude implementar,** um repositório por vez: **o CMS primeiro**, porque o web depende da rota nova. Com um plano sólido, a implementação muitas vezes sai numa passada só. Cada PR nos repositórios de código leva o id da mudança no título e o link do `plan.md` na descrição.
7. **Quando a implementação se afastar do plano, atualize o `plan.md`.**
   - Num repositório único, isso iria no mesmo commit. Aqui o plano está em outro repositório, então a atualização vai num PR no `-specs`, citado no PR do código.
   - A revisão de PR confere se os dois batem, e um check simples garante que o PR do código cita o plano (abaixo).

```mermaid
sequenceDiagram
  autonumber
  participant E as Engenheiro
  participant C as Claude (plan mode)
  participant S as portal-specs
  participant CMS as portal-cms
  participant W as portal-web

  E->>C: intent.md + spec.md, "faça o plano"
  C->>S: lê intent e spec
  C->>CMS: lê rotas, serviços, testes
  C->>W: lê páginas, cliente da API, testes
  C-->>E: plano (arquivos, ordem, riscos, provas)
  E->>C: perguntas: o que quebra? o que você descartou?
  C-->>E: plano revisado
  E->>S: PR com changes/<id>/plan.md (aprovado)
  E->>CMS: sessão de implementação (CMS primeiro)
  E->>W: sessão de implementação (web)
```

## Arquivos de exemplo

### `changes/2026-11-status-do-pedido/plan.md`

```markdown
# Plano: status do pedido na área do cliente

- **De:** [intent.md](intent.md) e [spec.md](spec.md)
- **Aprovado por:** Rafael Lima (engenheiro), 2026-11-10

## Arquivos que mudam

### portal-cms
- novo: `src/api/minha-conta/routes/pedidos-status.ts`
- novo: `src/api/minha-conta/controllers/pedidos-status.ts`
- novo: `src/api/minha-conta/services/pedidos-status.ts` (cache de 60 s por usuário)
- alterado: `src/services/erp/client.ts` (método `listarPedidosAbertos(clienteId)`)
- novo: `tests/api/pedidos-status.test.ts`

### portal-web
- novo: `app/(conta)/pedidos/page.tsx`
- novo: `components/pedidos/status-pedido.tsx`
- alterado: `lib/cms/client.ts` (função `getStatusPedidos(token)`)
- novo: `tests/e2e/pedidos-status.spec.ts`

## Ordem de trabalho
1. CMS: método no cliente do ERP, serviço com cache e rota para Authenticated (R1, R3, R4).
2. CMS: testes da rota: sem login → 401; só os pedidos do próprio usuário; só os quatro campos (R2, R3).
3. Web: função no cliente da API e a página com `revalidate: 60` (R1, R4).
4. Web: estados carregando, vazio e erro, e o rótulo "Previsão de entrega" (R5; ponto de atenção 2).

## Riscos
- Limite de 50 req/s do ERP (ponto de atenção 3): o cache tem de ficar no CMS. O web nunca chama o ERP.
- Rotas novas no Strapi nascem sem permissão: liberar só para Authenticated, nunca para Public.

## Provas
- CMS: testes para os cinco status, um teste que falha se aparecer qualquer campo além dos quatro (R3)
  e um teste que falha se o cliente A enxergar o pedido do cliente B.
- Web: teste ponta a ponta da página com o CMS simulado, e um print que bate com o mock aprovado.
- `npm run verify` verde nos dois repositórios.
```

O plano cita os ids dos requisitos (R1…R5) e dos pontos de atenção. Assim, o revisor consegue conferir o plano contra o spec, linha a linha.

### O PR do código cita o plano: `.github/workflows/plan-link.yml` (no `-web` e no `-cms`)

```yaml
name: plan-link
on:
  pull_request:
    types: [opened, edited, synchronize]
permissions:
  contents: read
jobs:
  plan-link:
    runs-on: ubuntu-latest
    steps:
      - name: O PR cita a mudança e o plano
        env:
          TITLE: ${{ github.event.pull_request.title }}
          BODY: ${{ github.event.pull_request.body }}
        run: |
          set -euo pipefail
          if ! printf '%s' "$TITLE" | grep -Eq '^\[[0-9]{4}-[0-9]{2}-[a-z0-9-]+\] '; then
            echo "::error::o título precisa começar com o id da mudança, por exemplo [2026-11-status-do-pedido]"
            exit 1
          fi
          if ! printf '%s' "$BODY" | grep -q 'changes/.*/plan.md'; then
            echo "::error::a descrição precisa ter o link do plan.md no portal-specs"
            exit 1
          fi
```

Mudanças pequenas sem intent, como subir uma dependência ou corrigir um texto, podem usar um id `[chore]`. Nesse caso, ajuste o check para aceitar esse prefixo sem o link.

## Auto mode

Depois que o engenheiro itera e aprova o plano, o Claude pode aplicar cada mudança **sem pedir licença a cada edição**.
- **Como funciona:** no **auto mode**, um segundo modelo, o classificador, revisa as ações no lugar da pessoa.
- **Disponibilidade:** nos planos Team e Enterprise ele vem disponível por padrão. O administrador pode desligá-lo nas managed settings.
- **O que a documentação avisa:** o auto mode reduz os pedidos de permissão, **mas não garante segurança**.

**Quando o auto mode vira o padrão.** O playbook diz que, para o trabalho de rotina, quando duas condições valem juntas.

As proteções estão maduras:
- o `CLAUDE.md` está afinado;
- há skills de política e hooks que bloqueiam ações inseguras;
- há uma suíte de testes que o Claude consegue rodar.

E a mudança é pequena:
- o spec é fechado;
- o raio de impacto é pequeno;
- o código está bem coberto por testes.

**O que muda para a pessoa.** A revisão deixa de ser acompanhar cada edição e passa a ser revisar os artefatos depois de sessões autônomas mais longas. Junto com as worktrees, o auto mode é o que permite o paralelismo ([sessões paralelas](sessoes-paralelas-e-subagentes.md)). O playbook também diz que ele é a base para fechar o loop no estágio 6.

| Situação no Portal do Cliente | Modo |
|---|---|
| Mudança de rotina com plano aprovado (uma página nova, um campo novo num tipo de conteúdo) | Auto mode |
| Mudança em autenticação, permissões do Users & Permissions, pagamentos ou integração com o ERP | Manual, com o plano revisado pelo tech lead |
| Investigação ou planejamento | Plan mode |

O auto mode exige modelos recentes. A lista de modelos e de provedores aceitos está na [documentação dos modos de permissão](https://code.claude.com/docs/en/permission-modes).

## Governança

| Pergunta | Resposta |
|---|---|
| **Quando acontece a revisão do desenho?** | Antes de qualquer código ser gerado. Mudar de rumo ainda é editar um documento |
| **O que garante isso?** | O plan mode: o Claude não edita arquivos até o engenheiro aceitar o plano |
| **O que fica registrado?** | O plano e as revisões dele, no git do `-specs`, com quem aceitou |
| **Quem aprova?** | Mudanças de rotina: o engenheiro. Mudanças de maior risco (autenticação, dados pessoais, ERP, pagamento): o tech lead |

## Como medir

| Indicador | O que é | De onde vem |
|---|---|---|
| **Antecipado** | A parcela de mudanças que fazem merge já na primeira passada de implementação, e o tempo da aprovação do plano ao PR com merge | Metadados dos PRs (`gh pr list --json`) e a data do commit do `plan.md` |
| **Tardio** | Os ciclos de retrabalho por mudança, e com que frequência o diff final ainda bate com o `plan.md` comitado | Metadados dos PRs e o resultado da passada de conformidade da revisão (estágio 5) |

## Armadilhas

- **Um plano não interrogado.** Se o engenheiro não perguntou o que pode quebrar, o plano é só a primeira ideia do Claude.
- **Um plano que só o autor entende.** O critério é que outra pessoa consiga implementar só com ele.
- **Implementação que se afasta do plano sem atualizá-lo.** A trilha de auditoria quebra, e a passada de conformidade da revisão passa a reclamar de tudo.
- **Começar pelo web.** Sem a rota do CMS pronta, ou pelo menos o contrato combinado, o web inventa a forma da resposta.
- **Auto mode em código sensível.** O classificador reduz o risco, mas não substitui o hook nem a revisão nos caminhos de autenticação e dados pessoais.
