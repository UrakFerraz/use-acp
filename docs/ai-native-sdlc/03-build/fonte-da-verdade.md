# A fonte da verdade (sistemas existentes)

Esta é uma barra lateral do playbook, dentro do estágio Build. Ela trata de um problema real: os processos existentes já registram o trabalho em algum lugar, como o Jira, uma ferramenta de requisitos com rastreabilidade regulatória, o Figma ou um comitê de mudanças. Esses sistemas são difíceis de tirar do lugar, então o processo AI-native precisa se encaixar em volta deles.

**A regra: para cada artefato, escolha uma única fonte da verdade.**

## As três configurações

| Configuração | Como funciona | Quando serve |
|---|---|---|
| **O repositório é a fonte** | O markdown é o oficial, e o sistema antigo só aponta para os arquivos nos commits | É a opção mais limpa para uma organização puxada pela engenharia |
| **O sistema antigo é a fonte** | O Jira, o ServiceNow ou a ferramenta de requisitos guarda o registro, e o markdown é uma cópia de trabalho. O Claude lê o registro no início da sessão e grava o resultado de volta por um conector MCP, na mesma sessão | Quando a auditoria ou a regulação exige o sistema antigo |
| **A ligação como mínimo** | Cada artefato anota o id do registro, e cada registro no sistema antigo guarda o SHA do commit do markdown | É o ponto de partida recomendado: aceita duas fontes, mas mantém as duas ligadas |

## A escolha para os projetos

As premissas do guia usam **GitHub Issues e Projects** para gerir o trabalho. Com isso, a escolha fica assim:

| Artefato | Fonte da verdade | Ligação |
|---|---|---|
| Intenção, spec e plano | **O repositório `-specs`** | A issue cita a pasta da mudança, e o cabeçalho do `intent.md` cita a issue (`Origem: issue #<n>`) |
| Andamento do trabalho (quem, quando, em que coluna) | **GitHub Projects** | O título dos PRs leva o id da mudança, e a issue fecha quando os PRs entram |
| Código, testes e revisão | **Os repositórios `-web` e `-cms`** | O PR cita o `plan.md` (check `plan-link`) |
| Telas e mocks | **O Figma** ou o export do Claude Design, se o time usar | O link vai no `spec.md`, e o mock exportado é comitado junto do spec quando for a referência do teste visual |
| Incidentes | **O issue tracker** ou a ferramenta de incidentes | O `intent.md` gerado pelo monitoramento cita o id do incidente |

```mermaid
flowchart LR
  issue["GitHub Issue<br/>(andamento)"] -- "cita changes/&lt;id&gt;/" --> specs["portal-specs<br/>intent · spec · plan<br/>(fonte da verdade)"]
  specs -- "Origem: issue #n" --> issue
  specs -- "plan.md citado" --> pr["PRs em -web e -cms<br/>[id] no título"]
  pr -- "fecha" --> issue
  figma["Figma / Claude Design"] -. "link no spec.md" .-> specs
```

## Se a empresa usar o Jira

Para quem já usa o Jira como registro oficial, a recomendação do playbook é começar pela **ligação como mínimo**:

1. O `intent.md` leva o id do ticket no cabeçalho: `Origem: PORTAL-123`.
2. Um passo do workflow que gera o spec ([estágio 2](../02-design/requisitos-e-design.md)) grava no ticket o link e o SHA do commit do `spec.md`. Pode ser a API do Jira, ou o Claude com o conector do Atlassian.
3. Se depois o Jira tiver de ser a fonte, o Claude passa a ler o ticket no início da sessão e a gravar o resultado no próprio ticket, pelo conector MCP, na mesma sessão.

O conector MCP de um sistema externo deve estar na lista de servidores aprovados das managed settings ([estágio 5](../05-deploy/managed-settings.md)).

## Armadilhas

- **Duas fontes sem ligação.** O spec diz uma coisa e o ticket diz outra, e ninguém sabe qual vale.
- **Copiar o texto de um lado para o outro à mão.** As cópias se desencontram na segunda alteração. Ligue por id e SHA, ou deixe o Claude gravar de volta.
- **Escolher uma fonte para tudo.** O andamento do trabalho e o conteúdo do spec têm naturezas diferentes. Escolha artefato por artefato.
