# Builds the site and the server into one image. deploy.sh sends it the committed files.

# Stops if there is a secret in any of the files. The next steps copy from here, so none can skip it.
FROM ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f AS scan
COPY . /source
RUN gitleaks dir /source --redact --verbose

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS client
COPY --from=scan /source/vendor /source/vendor
COPY --from=scan /source/messages /source/messages
COPY --from=scan /source/client /source/client
WORKDIR /source/client
RUN npm ci && npm run build

FROM rust:1.100.1-slim-trixie@sha256:bdf548b9314415469f081d13981d641e7720fb716ca288af2006993cdf8fd819 AS server
COPY --from=scan /source/vendor /source/vendor
COPY --from=scan /source/server /source/server
WORKDIR /source/server
RUN cargo build --release --locked

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
COPY --from=client /source/client/dist /site
COPY --from=server /source/server/target/release/hanabi-server /usr/local/bin/
ENV HANABI_ADDRESS=0.0.0.0:8080 HANABI_SITE=/site HANABI_SAVES=/data/games.db
# The disk can belong to root, so this gives it to user 1000, and then runs the server as that user.
# Without a disk it stops, instead of saving games where the next deploy would delete them.
CMD ["sh", "-c", "chown 1000:1000 /data && exec setpriv --reuid=1000 --regid=1000 --clear-groups --no-new-privs hanabi-server"]
