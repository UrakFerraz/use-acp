# SSH na VPS da Hostinger

A VPS de produção (Hostinger KVM 2, id 2259179, Campinas) já está configurada no `~/.ssh/config` com o alias `n8n-prod`:

```sshconfig
Host n8n-prod
    HostName 189.24.9.14
    User root
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
    StrictHostKeyChecking accept-new
    ServerAliveInterval 30
```

## Conectar

```bash
ssh n8n-prod
```

O mesmo sem o alias: `ssh -i ~/.ssh/id_ed25519 root@189.24.9.14`.

Testar sem abrir uma sessão:

```bash
ssh -o BatchMode=yes -o ConnectTimeout=10 n8n-prod 'hostname && uptime'
```

## Na VPS

- `cd /opt/aos`: o repositório do AOS. Atualize com `deploy/up.sh`.
- `docker exec -it aos-app tmux attach -t av`: os painéis do tmux em produção. Direto daqui: `ssh -t n8n-prod docker exec -it aos-app tmux attach -t av`.
- `/var/log/aos` (dentro do `aos-app`): os logs.

Os detalhes da operação estão no [README](README.md). Portas, rotas públicas e privadas e as pendências do SSH estão em [seguranca.md](seguranca.md).

## Se não conectar

- **`Permission denied (publickey)`**: a chave pública não está na VPS. Adicione `~/.ssh/id_ed25519.pub` em hPanel → VPS → Configurações → Chaves SSH, ou pela API da Hostinger.
- **Timeout**: confira se o firewall da Hostinger libera a porta 22 e se a VPS está ligada.
- **Emergência**: use o terminal do navegador em hPanel → VPS.
