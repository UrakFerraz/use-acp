# Stage 4 · Test

No modelo tradicional, o teste é um portão no fim. No AI-native, ele acontece **o tempo todo**, de duas formas:

| Página | Play | O que entrega |
|---|---|---|
| [Loop de verificação](loop-de-verificacao.md) | *Give Claude a feedback loop* | O `npm run verify` em cada repositório, o Playwright para a interface, o teste que falha antes da correção, o hook que impede o agente de enfraquecer o teste, e a verificação como parte de "pronto" |
| [Evals contínuas no CI](evals-continuas-no-ci.md) | *Continuous evals in CI* | A suíte de tarefas reais que roda de novo a cada mudança no `CLAUDE.md`, nas skills ou nos hooks, inclusive no plugin da organização |

A diferença entre as duas:

| | Testa | Roda |
|---|---|---|
| **O loop de verificação** | O **código** que o agente escreveu nesta tarefa | Durante a sessão, quantas vezes for preciso |
| **As evals** | A **configuração do agente** (`CLAUDE.md`, skills, hooks, modelo) | No CI, a cada mudança nessa configuração e toda noite |
