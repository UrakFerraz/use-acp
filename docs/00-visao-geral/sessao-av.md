# A sessão tmux `av` (`scripts/av.sh`)

`scripts/av.sh` sobe o ambiente inteiro numa sessão tmux chamada `av`: o Postgres, os seis hubs, o backend, o Vite, o kanban worker e o connector do Newio. São dez processos numa janela só, `main`, cada um no seu painel.

```bash
scripts/av.sh              # (re)cria a sessão e entra nela
scripts/av.sh --no-attach  # (re)cria a sessão e volta para o shell
scripts/av.sh --help
```

Rode fora da sessão `av`. De dentro dela o script se recusa, porque recriar a sessão mataria o próprio script.

## O layout

A janela é dividida na horizontal e na vertical: uma coluna estreita à esquerda com os serviços, e os hubs numa grade de 3 × 2 à direita, onde há mais espaço para o tráfego.

```
┌──────────┬────────┬────────┬────────┐
│ backend  │ 3003   │ 3005   │ 3006   │
├──────────┤ Claude │ Codex  │OpenCode│
│ vite     ├────────┼────────┼────────┤
├──────────┤ 3007   │ 3008   │ 3009   │
│ kanban   │ agy    │ Teams  │Factory │
├──────────┤        │        │        │
│ newio    │        │        │        │
└──────────┴────────┴────────┴────────┘
```

| Painel | Título na borda | Comando |
|---|---|---|
| `av:0.0` | 3010 Backend | `pnpm backend:dev` |
| `av:0.1` | 5173 Vite | `pnpm dev` |
| `av:0.2` | Kanban worker | `pnpm kanban:worker` |
| `av:0.3` | Newio connector | `pnpm newio:connector` |
| `av:0.4` | 3003 Claude Code | `node demo/hub/cli.ts --port 3003 -- npx @agentclientprotocol/claude-agent-acp` |
| `av:0.5` | 3005 Codex | `… --port 3005 -- npx @agentclientprotocol/codex-acp@1.13.0` |
| `av:0.6` | 3006 OpenCode | `… --port 3006 -- opencode acp` |
| `av:0.7` | 3007 agy | `… --port 3007 -- node demo/agy-acp/index.ts --workspace <repo>` |
| `av:0.8` | 3008 Agents Teams | `… --port 3008 --guard agents-teams -- node demo/teams-acp/index.ts --workspace <repo>` |
| `av:0.9` | 3009 Software Factory | `node --env-file-if-exists=.env.local demo/hub/cli.ts --port 3009 --guard software-factory -- node demo/software-factory-acp/index.ts --workspace <repo>` |

O título de cada painel aparece na borda de cima (`pane-border-status` do `~/.tmux.conf`). O tamanho da sessão sai do terminal em que o script roda; sem terminal, fica 240 × 60, e o tmux redimensiona tudo ao entrar.

## O que o script faz, em ordem

1. **Postgres.** Roda `docker compose up -d --wait`, o mesmo que `pnpm db:up`. Se o container já está de pé, não faz nada.
2. **Para a sessão antiga, se houver.** Manda Ctrl-C para todos os painéis de todas as janelas de `av`. Os hubs tratam o sinal e encerram os agentes deles (`demo/hub/cli.ts`, com 5 s de tolerância antes do SIGKILL, `KILL_GRACE_MS` em `demo/hub/spawn.ts`). O script espera até 20 s as portas 3003, 3005–3010 e 5173 ficarem livres e então roda `tmux kill-session`.
3. **Confere as portas.** Se alguma ainda está ocupada por um processo fora de `av`, mostra quem é (`ss -ltnp`) e para com erro, sem matar nada.
4. **Monta a janela** e manda o comando de cada painel. Os comandos são digitados no shell do painel, então ficam no histórico dele.
5. **Entra na sessão** (`tmux attach`, ou `switch-client` se você já está em outra sessão tmux). `--no-attach` pula esse passo.

### A ordem de subida

Os hubs sobem na hora. Os quatro serviços esperam uns pelos outros com `scripts/av.sh wait`, que testa portas (`--port`) e processos (`--proc`, uma regex do `pgrep -f`):

```mermaid
flowchart LR
  hubs["Hubs 3003–3009<br/>(na hora)"]
  be["Backend<br/>pnpm backend:dev"]
  vite["Vite<br/>espera :3010"]
  kanban["Kanban worker<br/>espera :3010 :5173 :3003 :3009"]
  newio["Newio connector<br/>espera :3010 e o worker, + 3 s"]
  be --> vite --> kanban --> newio
  hubs --> kanban
```

A fila existe por dois motivos:

- **O pnpm não pode subir duas vezes ao mesmo tempo.** Ao rodar, ele instala a própria versão (`packageManager: pnpm@10.28.2`) numa pasta temporária do store. Duas execuções simultâneas brigam por essa pasta e uma delas cai com `ENOENT … rename … lock.yaml`. Os hubs não usam pnpm, por isso sobem juntos.
- **O worker e o connector precisam do que vem antes.** O worker fala com o backend e com os hubs 3009 e 3003. O connector fala com o backend.

Cada espera mostra `[av] waiting for …` no painel e desiste depois de 120 s com `[av] gave up …`. Nesse caso, resolva o que faltou e rode de novo o comando do painel (seta para cima e Enter).

## Variáveis de ambiente

- **O hub 3009 lê `.env.local`** (`node --env-file-if-exists`). O roster `design-system` (`demo/software-factory-acp/configs/sssf.design-system.config.yaml`) precisa de `LAUNCHPAD_STRAPI_TOKEN`, que fica nesse arquivo. Uma variável já exportada no shell vale mais que a do arquivo.
- **O backend lê `.env.local` sozinho** (`backend/package.json`).
- Os outros hubs herdam só o ambiente do shell, como antes.

## Rodar de novo

Rodar `scripts/av.sh` com a sessão de pé **sempre recria tudo**. Isso interrompe turnos de chat, runs do factory e cards do kanban em andamento:

- a página perde a conexão e reconecta sozinha quando os hubs voltam, mas os processos dos agentes são novos;
- um card que estava `running` fica `failed` quando o backend nota que o worker sumiu (60 s sem sinal, `sweepStaleClaims`).

Para reiniciar **um processo só**, não rode o script: vá ao painel, Ctrl-C, seta para cima e Enter. É o caminho para um hub depois de mudar `demo/hub`, `demo/teams-acp` ou `demo/software-factory-acp` (os hubs só carregam o código ao iniciar), e para o backend quando o `node --watch` para de ver mudanças no WSL.

## Conferir que subiu

```bash
ss -ltn | grep -E ':(300[3-9]|3010|5173) '         # oito portas
curl -s localhost:3003/status                        # cada hub responde /status
curl -s -o /dev/null -w '%{http_code}\n' localhost:3010/api/kanban/cards   # 200
tmux capture-pane -p -t av:0.3 | grep running        # os agentes do Newio
```

O demo fica em http://localhost:5173/use-acp/. Para um agente que "não conecta", veja [Como rodar](como-rodar.md#quando-um-agente-não-conecta).
