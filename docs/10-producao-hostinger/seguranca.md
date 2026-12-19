# Segurança da VPS: SSH, portas e rotas

Levantamento de 2026-12-19 na VPS `n8n-prod` (Hostinger KVM 2), feito só com leitura. Usei os dois Caddyfiles, `docker ps`, `ss -tlnp` e `sshd -T`, a consulta ao banco do n8n e requisições de fora da VPS. O jeito de refazer a checagem está no fim do documento.

## Resumo

| Tema | Situação |
|---|---|
| Portas abertas | só **22**, **80** e **443** |
| Firewall | o ufw está **desligado**; quem segura as outras portas é o Docker, que só publica em 127.0.0.1 |
| SSH | login por chave, mas **root também entra com senha** (pendência) |
| AOS | tudo atrás de login, menos a página de login, o health check e o bundle |
| n8n | o editor pede login; os webhooks ativos pedem Basic Auth, header ou token |
| Launchpad / CMS | o site é público (com noindex); a API do Strapi tem leitura pública do conteúdo publicado |

## SSH

O acesso está descrito em [ssh.md](ssh.md). Configuração efetiva (`sshd -T`):

| Opção | Valor |
|---|---|
| `pubkeyauthentication` | yes |
| `permitrootlogin` | yes |
| `passwordauthentication` | **yes** |
| `kbdinteractiveauthentication` | no |

**Por que a senha está ligada:** o `sshd_config` faz `Include /etc/ssh/sshd_config.d/*.conf` logo no começo. O sshd fica com o **primeiro** valor que lê para cada opção. Os arquivos são lidos em ordem alfabética, então `50-cloud-init.conf` (`PasswordAuthentication yes`) vence `60-cloudimg-settings.conf` (`no`).

Com isso, a porta 22 aceita tentativas de adivinhar a senha de root, vindas de qualquer lugar.

### Desligar o login por senha (pendente)

Faça numa sessão já aberta, sem fechá-la até testar:

```bash
ssh n8n-prod
sed -i 's/^PasswordAuthentication yes/PasswordAuthentication no/' /etc/ssh/sshd_config.d/50-cloud-init.conf
sshd -t && systemctl reload ssh
sshd -T | grep passwordauthentication     # deve mostrar "no"
```

Antes de fechar a sessão, teste noutro terminal que a chave ainda entra:

```bash
ssh -o PreferredAuthentications=publickey n8n-prod true
```

Se algo der errado, o terminal do navegador no hPanel (VPS → Terminal) entra sem SSH.

O próximo passo, opcional, é `PermitRootLogin prohibit-password`: root só entra com chave. O usuário `aos` (grupo `sudo`) serve para o dia a dia.

### Senha de root

A senha de root foi definida em 2026-12-10 e não está guardada neste repositório. Para trocar:

- pelo terminal, com `ssh -t n8n-prod passwd` (não precisa da senha antiga);
- pelo hPanel, em VPS → Configurações → Senha de root.

Guarde a nova num gerenciador de senhas.

## Portas

Testadas de fora da VPS:

| Porta | Estado | O que é |
|---|---|---|
| 22 | aberta | sshd |
| 80 | aberta | Caddy (redireciona para HTTPS) |
| 443 | aberta | Caddy (`/opt/n8n-stack/services/Caddyfile`), TLS do Let's Encrypt |
| 5050, 5001, 5432, 6379, 6333 | fechadas | só em 127.0.0.1 (veja abaixo) |
| 8080, 3000, 1337, 5678, 2019 | fechadas | só na rede Docker |

Atenção: **o Docker passa por cima do ufw**. Uma porta publicada como `"5432:5432"`, sem `127.0.0.1:`, fica aberta na internet mesmo com o ufw ligado. Ao mexer num compose, publique sempre como `127.0.0.1:PORTA:PORTA` ou não publique.

### Serviços privados e como chegar neles

| Serviço | Endereço na VPS | Acesso |
|---|---|---|
| pgAdmin | 127.0.0.1:5050 | `ssh -L 5050:127.0.0.1:5050 n8n-prod` e abrir http://localhost:5050 |
| Docling | 127.0.0.1:5001 | `ssh -L 5001:127.0.0.1:5001 n8n-prod` |
| Postgres do n8n | 127.0.0.1:5432 | `ssh -L 5432:127.0.0.1:5432 n8n-prod` |
| Redis do n8n | 127.0.0.1:6379 | `ssh -L 6379:127.0.0.1:6379 n8n-prod` |
| Qdrant | 127.0.0.1:6333 | `ssh -L 6333:127.0.0.1:6333 n8n-prod` |
| static-files (nginx) | só na rede Docker | o `static-files.yml` pede `8080:80`, mas o container rodando não publica nada |
| aos-observability-db, lp-db, lp-strapi, lp-next, n8n:5678 | só na rede Docker | pelo Caddy ou por `docker exec` |

## Rotas públicas

Todas passam pelo Caddy da stack do n8n. Os códigos foram medidos de fora, sem credenciais.

### n8n — https://n8n.newnext.tech

| Rota | Resposta | Observação |
|---|---|---|
| `/` | 200 | a página do editor; tudo pede o login do n8n |
| `/rest/settings` | 200 | as configurações públicas que a tela de login usa (normal) |
| `/api/v1/*` | 401 | a API pública pede a API key |
| `/healthz` | 200 | health check |
| `/webhook/*` | depende do workflow | vai para o `n8n-webhook`; veja a seção abaixo |
| `/webhook-test/*`, `/webhook-waiting/*` | 404 sem teste ativo | só respondem enquanto um teste ou uma espera estiver ativa |

### AOS — https://aos.newnext.tech

O gateway `aos-web` (`deploy/Caddyfile`) pergunta ao backend antes de cada rota, com `forward_auth` em `/api/auth/check`.

| Rota | Resposta | Observação |
|---|---|---|
| `/login`, `/use-acp/login.html`, `/use-acp/assets/*` | 200 | abertas de propósito; o bundle vem do repositório público |
| `/api/auth/*`, `/api/health` | abertas | login e health check |
| `/`, `/use-acp/` | 302 → `/login` | |
| `/api/*` | 401 | |
| `/acp/claude|codex|agy|software-factory/*` | 401 | os WebSockets dos hubs |

### Launchpad — https://lp.newnext.tech e https://cms.newnext.tech

| Rota | Resposta | Observação |
|---|---|---|
| `lp.newnext.tech/` | 307 → `/en/` | site público, com `X-Robots-Tag: noindex…` em toda resposta |
| `cms.newnext.tech/admin` | 200 | a tela abre, mas pede o login do Strapi |
| `cms.newnext.tech/api/pages` (e o resto do conteúdo) | 200 | **leitura pública** do conteúdo publicado, que o site usa |
| `cms.newnext.tech/api/users`, `/api/upload/files` | 403 | |
| `cms.newnext.tech/mcp` | 404 | fechado no Caddy; o AOS usa o MCP por dentro do Docker |

O papel *Public* do Strapi deve continuar só com `find`/`findOne`. Nunca dê `create`, `update` ou `delete` a ele.

## Webhooks ativos do n8n

São 11 workflows ativos com webhooks de produção, lidos de `webhook_entity` e da configuração dos nós. **Nenhum responde sem credencial.** Os caminhos de chat e de Telegram têm UUIDs e ficam fora deste documento, porque o repositório é público.

| Workflow | Gatilho | Caminho | Proteção |
|---|---|---|---|
| Extract text from images with Telegram Bot & OCR Tesseractjs | Webhook (POST) | `tesseract` | Basic Auth (401 sem senha) |
| Google Maps Scraper | Webhook (GET) | `nodejs-map-scraper` | Basic Auth |
| Kokoro Dora Eng | Webhook (POST) | `kokoto-dora-eng` | Basic Auth |
| Kokoro Dora PT | Webhook (POST) | `pf_dora` | Basic Auth |
| Multimodal RAG | Webhook (GET/POST) | `multimodal-rag-get`, `multimodal-rag-get-telegram`, `multimodal-rag-set` | Basic Auth |
| Multimodal RAG | MCP Server Trigger | `multimodal-rag` | chave no header |
| OCR | Webhook (POST) | `ocr` | Basic Auth |
| OCR NF-e | Webhook (POST) | `ocr-nfe-vlm` | Basic Auth |
| The ultimate free AI-powered researcher with Gemini Google Search 2 | Webhook (POST) | `tavily` | Basic Auth |
| Tesseractjs, Google Maps Scraper, Multimodal RAG, OCR, OCR NF-e, Researcher | Chat Trigger | `<uuid>/chat` | não públicos (404 de fora) |
| Odisseia Bot - telegram, Telegram ChatBot v2 | Telegram Trigger | `<uuid>/webhook` | caminho com UUID e o token secreto do Telegram |

Três workflows estão ativos mas não registram nenhum webhook: *Consulta de Produtos → Telegram*, *Image Classifier* e *NF-e Parser*. A *Consulta de Produtos* tem um chat marcado como público, com login do n8n, que hoje não está no ar.

**Regra:** todo webhook novo nasce com autenticação (Basic Auth, header ou JWT). Um chat só fica público com o login do n8n ligado.

## Pendências

1. **Desligar o login por senha no SSH** (veja acima). É a mais importante.
2. Avaliar `PermitRootLogin prohibit-password` e usar o `aos` no dia a dia.
3. Decidir sobre uma segunda camada de firewall. O mais simples é o firewall da Hostinger, no hPanel ou na API, só com 22, 80 e 443. Ele fica fora da VPS, então o Docker não passa por cima dele.
4. Conferir de tempos em tempos que o papel *Public* do Strapi continua só com leitura.

## Como refazer a checagem

Rotas (de fora da VPS):

```bash
for u in https://n8n.newnext.tech/ https://n8n.newnext.tech/api/v1/workflows \
         https://aos.newnext.tech/ https://aos.newnext.tech/api/sessions https://aos.newnext.tech/acp/claude/status \
         https://lp.newnext.tech/ https://cms.newnext.tech/admin https://cms.newnext.tech/api/users https://cms.newnext.tech/mcp; do
  printf "%-45s %s\n" "$u" "$(curl -sk -o /dev/null -m 10 -w '%{http_code} %{redirect_url}' "$u")"
done
```

Portas (de fora da VPS):

```bash
for p in 22 80 443 5050 5001 5432 6379 6333 8080 3000 1337 5678 2019; do
  timeout 4 bash -c "</dev/tcp/189.24.9.14/$p" 2>/dev/null && echo "$p aberta" || echo "$p fechada"
done
```

Na VPS:

```bash
ssh n8n-prod 'ss -tlnp | grep -v 127.0.0; docker ps --format "{{.Names}}\t{{.Ports}}"; sshd -T | grep -E "^(passwordauthentication|permitrootlogin) "'
```

Webhooks registrados no n8n:

```bash
ssh n8n-prod 'docker exec n8n-stack-postgres-1 psql -U postgres -d n8n -c "
SELECT w.name, we.method, we.\"webhookPath\", we.node
FROM webhook_entity we JOIN workflow_entity w ON w.id = we.\"workflowId\" ORDER BY 1, 3;"'
```
