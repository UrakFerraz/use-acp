# aos-deployer (deploy/deployer/server.mjs): the docker CLI with its compose plugin, plus Node to
# run the server. Built on the VPS by deploy/up.sh, with the rest of the project `aos`.
FROM docker:28-cli

RUN apk add --no-cache nodejs tzdata

WORKDIR /deployer
COPY lib.mjs server.mjs ./

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1

ENTRYPOINT ["node", "/deployer/server.mjs"]
