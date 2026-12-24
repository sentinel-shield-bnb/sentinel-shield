# The image Shield's enclave runs: the watcher and the door (Rust), the agent (Node) and nothing else. GitHub builds
# it from this repository for each version (.github/workflows/image.yml) and signs where it came from;
# the enclave's compose pins it by digest, so what the enclave attests is this file and this code.
#
#   docker build -f deploy/enclave/Dockerfile -t shield .
ARG RUST=rust:1.97.1-bookworm@sha256:0e2bcaef56d041a486784e54104a81aebe0da44bd03019bd70bc0401e42e4a97
ARG NODE=node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

FROM ${RUST} AS vigia
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY bin bin
RUN cargo build --release --locked -p shield

# the door, apart: what Nym's client brings with it never meets the watcher or the agent
FROM ${RUST} AS puerta
WORKDIR /src/puerta
COPY puerta/Cargo.toml puerta/Cargo.lock puerta/flujos.json ./
COPY puerta/src src
RUN cargo build --release --locked

FROM ${NODE} AS agente
WORKDIR /srv/shield/agente
COPY agente/package.json agente/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY agente/src src
COPY agente/contratos contratos
COPY puerta/flujos.json flujos.json

FROM ${NODE}
# npm, yarn and corepack have no use in here
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
 && groupadd --system --gid 10001 shield \
 && useradd --system --uid 10001 --gid 10001 --home-dir /srv/shield/data --shell /usr/sbin/nologin shield \
 && install -d -o root -g shield -m 750 /srv/shield /srv/shield/bin \
 && install -d -o shield -g shield -m 700 /srv/shield/config /srv/shield/data /srv/shield/data/agente /srv/shield/data/compartido /srv/shield-web/datos /run/shield-door
# this base has no root certificates, and the watcher reads BNB Chain over HTTPS with the system's
COPY --from=vigia /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
# owned by root: the agent runs them and cannot change them
COPY --from=vigia --chown=root:shield --chmod=750 /src/target/release/shield /srv/shield/bin/shield
COPY --from=puerta --chown=root:shield --chmod=750 /src/puerta/target/release/shield-door /srv/shield/bin/shield-door
COPY --from=agente --chown=root:shield /srv/shield/agente /srv/shield/agente
ENV NODE_ENV=production SHIELD_ENCLAVE=1
USER shield
WORKDIR /srv/shield/data/agente
EXPOSE 8080
ENTRYPOINT ["node", "/srv/shield/agente/src/cli.mjs", "enclave"]
