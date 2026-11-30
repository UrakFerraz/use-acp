# Managed settings da organização

O playbook traz um exemplo de *managed settings* para uma empresa regulada, como ponto de partida para adaptar. Esta página faz a adaptação para os portais.
- **O que são:** as configurações que valem para todo engenheiro e que nenhum arquivo do engenheiro, do projeto ou da linha de comando consegue sobrescrever.
- **Como chegam:** no plano Team ou Enterprise, pelo **console de administração do Claude**.

## Onde ficam e como chegam

| Forma de entrega | Onde | Quando usar |
|---|---|---|
| **Pelo servidor** (console) | `claude.ai/admin-settings/claude-code`, em Managed settings. Precisa do papel Owner ou Primary Owner | O ponto de partida. Um JSON validado contra o schema publicado |
| **Por MDM ou arquivo** | `/etc/claude-code/managed-settings.json` (Linux e WSL), `/Library/Application Support/ClaudeCode/managed-settings.json` (macOS), `C:\Program Files\ClaudeCode\managed-settings.json` (Windows) | Quando precisar de uma garantia mais forte do que a de um controle no cliente, ou de entregar arquivos (scripts de hook, `managed-mcp.json`) |

Como a entrega pelo servidor funciona:
- **Busca e cache:** o Claude Code busca as configurações ao iniciar e de hora em hora durante a sessão, e guarda uma cópia em cache.
- **Falha:** se a busca falha, usa o cache. Isso é *fail-open*. `"forceRemoteSettingsRefresh": true` faz o CLI sair em vez disso.

**Limites importantes da entrega pelo servidor**, segundo a documentação:
- **É um controle no cliente, não uma fronteira de segurança.** Num dispositivo sem gestão, um usuário consegue contornar. Um cliente antigo ou modificado também.
- **Não é buscada com Bedrock, Vertex, Foundry** ou um `ANTHROPIC_BASE_URL` próprio. As premissas deste guia usam o Claude direto, então ela vale.
- **Não entrega arquivos.** Os scripts de hook e o `managed-mcp.json` precisam de MDM ou de outro caminho.
- **Precedência:** por padrão, vence a **primeira** fonte gerenciada que define uma chave, e o servidor é consultado antes do MDM. Uma chave no console faz o Claude Code ignorar, sem aviso, a cópia do MDM daquela chave. A opção `managedSourcesBehavior: "merge"` junta as fontes.

**Por que o portão de release não depende disso.** Os hooks deste guia vêm do plugin `portal-stack`, forçado pelas managed settings (abaixo), e não de um arquivo instalado por MDM. O portão de produção ainda tem duas camadas que não dependem do cliente: o secret do Environment `production` e a conferência no servidor `deploy-prod` ([hooks como portões](hooks-como-portoes.md)).

## O ponto de partida para os portais

```json
{
  "permissions": {
    "deny": [
      "Read(./.env)",
      "Read(./.env.*)",
      "Read(./secrets/**)",
      "Read(~/.aws/**)",
      "Read(~/.ssh/**)",
      "Bash(curl *)",
      "Bash(wget *)",
      "Bash(aws *)",
      "Bash(git push --force *)",
      "WebFetch"
    ],
    "allow": [
      "Bash(git *)",
      "Bash(npm run verify)",
      "Bash(npm test *)",
      "Bash(npm run lint)",
      "Bash(npm run test:e2e *)"
    ],
    "disableBypassPermissionsMode": "disable"
  },
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "network": {
      "allowedDomains": ["github.com", "*.githubusercontent.com", "registry.npmjs.org"],
      "allowManagedDomainsOnly": true
    }
  },
  "extraKnownMarketplaces": {
    "empresa-plugins": {
      "source": { "source": "github", "repo": "empresa/claude-plugins" },
      "autoUpdate": true
    }
  },
  "strictKnownMarketplaces": [
    { "source": "github", "repo": "empresa/claude-plugins" }
  ],
  "enabledPlugins": {
    "sdlc@empresa-plugins": true,
    "politicas@empresa-plugins": true,
    "portal-stack@empresa-plugins": true
  },
  "allowManagedHooksOnly": true,
  "allowManagedMcpServersOnly": true,
  "allowedMcpServers": [
    { "serverUrl": "https://deploy-dev.portais.empresa.com/*" },
    { "serverUrl": "https://deploy-staging.portais.empresa.com/*" },
    { "serverUrl": "https://deploy-prod.portais.empresa.com/*" },
    { "serverCommand": ["npx", "@playwright/mcp@<versao-aprovada>"] }
  ],
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://otel.portais.empresa.com"
  },
  "requiredMinimumVersion": "<versao-avaliada>"
}
```

O console valida o JSON contra o schema publicado. Antes de salvar, confira na [referência de settings](https://code.claude.com/docs/en/settings) o formato das chaves que esta página não conseguiu confirmar por completo: `strictKnownMarketplaces`, `requiredMinimumVersion` e o lugar exato de `disableAutoMode`, se for usar.

### O que cada bloco faz, e por quê

| Bloco | O que faz | Por que, aqui |
|---|---|---|
| `permissions.deny` | Tira do alcance os arquivos de segredo, as credenciais da AWS e do SSH, a saída por `curl` e `wget`, o CLI da AWS e o `WebFetch` | O agente nunca precisa ler o `.env` nem falar com a AWS direto. O deploy passa pelo servidor MCP. As regras de negação valem em **todos** os modos, inclusive no `bypassPermissions` |
| `permissions.allow` | Libera os comandos seguros do dia a dia | Sem isso, as sessões paralelas ficam paradas em pedidos de aprovação |
| `disableBypassPermissionsMode` | Desliga o modo que aprova tudo | Esse modo é documentado para containers e VMs isolados, não para máquinas de engenheiro |
| `sandbox` | Isola os comandos de shell no sistema operacional, com uma lista de domínios de rede permitidos | `failIfUnavailable` e `allowUnsandboxedCommands: false` tornam o sandbox obrigatório. `allowManagedDomainsOnly` impede que o engenheiro aprove um domínio novo numa pergunta |
| `extraKnownMarketplaces` com `autoUpdate`, `strictKnownMarketplaces` e `enabledPlugins` | Registra o marketplace da organização, aceita **só** ele e liga os três plugins para todo mundo | É a distribuição central das skills, dos subagentes e dos hooks. O `autoUpdate` vem desligado por padrão num marketplace próprio |
| `allowManagedHooksOnly` | Só rodam os hooks que a organização entrega | Os plugins forçados no `enabledPlugins` gerenciado **são exceção**, então os hooks do `portal-stack` continuam rodando. Já os hooks do `.claude/settings.json` dos repositórios **deixam de rodar**. Por isso o hook da política da API do `portal-cms` precisa ir para o plugin, com um teste no script para só agir quando o `scripts/check-api-policy.mjs` existe |
| `allowManagedMcpServersOnly` com `allowedMcpServers` | Só os servidores MCP da lista | Os três de deploy e o Playwright. Sem o `allowedMcpServers` definido, a primeira chave não restringe nada |
| `env` com OpenTelemetry | Manda métricas e eventos para o coletor da empresa | O `.claude/settings.json` de um repositório **não** consegue definir essas variáveis. As managed settings conseguem |
| `requiredMinimumVersion` | Recusa iniciar com uma versão antiga | Fixa o piso nas versões que o time de plataforma avaliou |

### O que ficou de fora, de propósito

| Chave | Efeito | Quando ligar |
|---|---|---|
| `allowManagedPermissionRulesOnly: true` | Ignora as regras de permissão de qualquer outra fonte, inclusive o `--allowedTools` do CI | Quando a organização quiser que **todas** as permissões venham do console. Nesse caso, os workflows de CI dos estágios 2, 4 e 5 também precisam ter as ferramentas liberadas aqui |
| `disableAutoMode` | Tira o auto mode do ciclo de modos | Se a organização decidir não usar o auto mode. Este guia o usa para trabalho de rotina ([plan mode e auto mode](../03-build/plan-mode-e-auto-mode.md)) |

## Coisas que o sandbox não cobre

Segundo a documentação:
- **O sandbox isola só os comandos de shell** e os processos filhos deles. A leitura e a edição de arquivos, o `WebFetch`, os servidores MCP e os **hooks** rodam fora dele.
- **Um comando digitado pelo engenheiro** no prompt `!` também roda fora do sandbox.
- **Ele não existe no Windows nativo.** Funciona no WSL2.

As regras de `permissions.deny` e os hooks continuam sendo necessários.

## Governança

| Pergunta | Resposta |
|---|---|
| **Quem muda?** | O time de plataforma, com a segurança, pelo console. Guarde uma cópia do JSON num repositório (`claude-plugins/managed-settings.json`) e mude primeiro por PR, para ter revisão e histórico |
| **O que o engenheiro vê?** | Algumas configurações, como os hooks, o `statusLine` e certas variáveis de ambiente, pedem a aprovação do usuário nas sessões interativas na primeira vez |
| **Como saber que está valendo?** | Pela telemetria: a versão, os plugins ligados e as decisões de permissão chegam ao coletor |

## Armadilhas

- **Achar que o console é uma fronteira de segurança.** É um controle no cliente. Os dados e as credenciais sensíveis precisam de proteção do lado do servidor também, como o token de produção que nunca chega à máquina.
- **Ligar o `allowManagedHooksOnly` sem mover os hooks dos repositórios para o plugin.** O hook da política da API para de rodar sem aviso. O check obrigatório no PR continua pegando, mas a sessão perde o retorno imediato.
- **Ligar o `allowManagedPermissionRulesOnly` sem atualizar o CI.** Os `claude -p` dos workflows passam a ter as ferramentas negadas.
- **Ter duas fontes gerenciadas sem saber qual vence.** Uma chave no console esconde a mesma chave no MDM.
- **O sandbox obrigatório no CI.** A chave de API do CI pertence à organização, então recebe estas configurações. Com `failIfUnavailable`, o `claude -p` não inicia se o runner não tiver o sandbox disponível. No Linux, isso significa instalar o `bubblewrap` e o `socat` no runner. Confira também se o `npm test` do CMS consegue falar com o Postgres local de dentro do sandbox. Se não conseguir, a saída é pôr esse comando em `sandbox.excludedCommands`, sabendo que ele passa a rodar fora do sandbox.
- **Plugins carregados com `--plugin-dir` no CI.** Com `allowManagedHooksOnly` e `strictKnownMarketplaces`, confirme no piloto se os hooks de um plugin carregado por `--plugin-dir` rodam. Se não rodarem, acontecem duas coisas:
  - o portão de produção bloqueia tudo, o que é uma falha fechada, segura mas quebrada;
  - as evals deixam de testar os hooks.

  A saída é instalar o plugin pelo marketplace no próprio job, como no [deploy.yml](ci-cd-e-deploy.md), e ligar essas duas chaves só depois de ajustar as evals do `claude-plugins`.
