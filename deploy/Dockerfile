# syntax=docker/dockerfile:1.7
#
# Agents OS in production (aos.newnext.tech; demo/HOSTINGER-PROD-PLAN.md, docs/10-producao-hostinger).
#
#   target app: the backend, the four hubs (Claude, Codex, agy, Software Factory), the kanban
#               worker and launchpad's dev servers, each in a pane of the tmux session `av`
#               (deploy/av-prod.sh), as the non-root user `node`
#   target web: the gateway (deploy/Caddyfile) with the built demo and its login page
#
# Built on the VPS by deploy/up.sh. No key or password goes into an image: they come from
# deploy/.env when the containers start.

ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm AS app

# Pinned: a rebuild must not move the agents to versions nobody tried
ARG PNPM_VERSION=10.28.2
ARG CLAUDE_AGENT_ACP_VERSION=0.116.0
ARG CODEX_ACP_VERSION=1.13.0
# The Playwright that @playwright/mcp@0.0.86 (the design-system QA's browser) is built on
ARG PLAYWRIGHT_VERSION=1.66.0-alpha-2026-11-18

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl git iproute2 less procps sqlite3 tini tmux \
    && rm -rf /var/lib/apt/lists/*

# Google Chrome, the browser channel the Playwright MCP opens by default, with its libraries
RUN npx -y "playwright@${PLAYWRIGHT_VERSION}" install --with-deps chrome \
    && rm -rf /root/.npm /var/lib/apt/lists/*

# The ACP adapters, installed once: no agent start downloads anything
RUN npm install -g "pnpm@${PNPM_VERSION}" \
        "@agentclientprotocol/claude-agent-acp@${CLAUDE_AGENT_ACP_VERSION}" \
        "@agentclientprotocol/codex-acp@${CODEX_ACP_VERSION}" \
    && npm cache clean --force \
    && ln -s /usr/local/lib/node_modules/@agentclientprotocol/codex-acp/node_modules/@openai/codex/bin/codex.js /usr/local/bin/codex \
    && codex --version

# Launchpad pins Yarn 4 (packageManager): corepack's yarn replaces the image's Yarn 1
RUN rm -f /usr/local/bin/yarn /usr/local/bin/yarnpkg && corepack enable yarn
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# Antigravity's CLI from Google's installer, which checks the download's SHA-512. It only offers
# the latest release (no version can be pinned), so the build prints which one it got. It goes to
# /usr/local/bin, not the home folder: that is a volume at runtime, which would hide it and keep an
# old copy across rebuilds; there the agent can't update itself either
RUN curl -fsSL https://antigravity.google/cli/install.sh -o /tmp/agy-install.sh \
    && HOME=/tmp/agy-home bash /tmp/agy-install.sh --dir /usr/local/bin \
    && rm -rf /tmp/agy-install.sh /tmp/agy-home \
    && agy --version

WORKDIR /app

# Dependencies first, so a code change doesn't reinstall them. Dev dependencies too: the hubs and
# the factory import ws, the LangChain packages and the rest of what the repo lists under them
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json backend/
RUN pnpm install --frozen-lockfile

COPY . .

# The browser build for this deployment (demo/lib/deployment.ts): hubs behind /acp, only the
# engines and harness it runs, no Newio, sessions starting in the workspaces volume
ARG VITE_ACP_HUB_BASE=/acp
ARG VITE_ACP_AGENTS=claude,codex,agy,software-factory
ARG VITE_NEWIO=off
ARG VITE_ACP_DEFAULT_FOLDER=/workspaces
RUN VITE_ACP_HUB_BASE="${VITE_ACP_HUB_BASE}" \
    VITE_ACP_AGENTS="${VITE_ACP_AGENTS}" \
    VITE_NEWIO="${VITE_NEWIO}" \
    VITE_ACP_DEFAULT_FOLDER="${VITE_ACP_DEFAULT_FOLDER}" \
    node_modules/.bin/vite build

RUN chmod 0755 deploy/*.sh \
    && mkdir -p /workspaces /var/log/aos \
    && chown node:node /workspaces /var/log/aos

USER node
ENV HOME=/home/node \
    AOS_WORKSPACES=/workspaces \
    AOS_LOG_DIR=/var/log/aos

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/deploy/av-prod.sh"]


FROM caddy:2-alpine AS web
COPY --from=app /app/demo/dist /srv/use-acp
COPY deploy/Caddyfile /etc/caddy/Caddyfile
