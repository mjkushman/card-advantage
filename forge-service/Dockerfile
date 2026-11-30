ARG FORGE_VERSION=2.0.16
ARG FORGE_SHA256=feb1338c2f4a8c62e9289b6270caa7fcc38f2441d5ec4d7cff237c2c1a3b15d0

FROM debian:bookworm-slim AS fetch
ARG FORGE_VERSION
ARG FORGE_SHA256
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl bzip2 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /tmp/forge
RUN curl -fsSL -o forge.tar.bz2 "https://github.com/Card-Forge/forge/releases/download/forge-${FORGE_VERSION}/forge-installer-${FORGE_VERSION}.tar.bz2" \
 && echo "${FORGE_SHA256}  forge.tar.bz2" | sha256sum -c - \
 && mkdir /opt/forge \
 && tar -xjf forge.tar.bz2 -C /opt/forge "forge-gui-desktop-${FORGE_VERSION}-jar-with-dependencies.jar" res \
 && chmod -R go-w /opt/forge \
 && rm forge.tar.bz2

FROM node:22-bookworm-slim AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim
ARG FORGE_VERSION
ENV JAVA_HOME=/opt/java/openjdk
ENV PATH="${JAVA_HOME}/bin:${PATH}"
COPY --from=eclipse-temurin:21-jre /opt/java/openjdk /opt/java/openjdk
COPY --from=fetch /opt/forge /opt/forge
COPY --from=build /build/dist /srv/forge-service/dist
COPY --from=build /build/package.json /srv/forge-service/package.json
ENV FORGE_VERSION=${FORGE_VERSION} \
    FORGE_HOME=/opt/forge \
    FORGE_JAR=/opt/forge/forge-gui-desktop-${FORGE_VERSION}-jar-with-dependencies.jar \
    HOME=/home/node
WORKDIR /opt/forge
USER node
EXPOSE 8080
CMD ["node", "/srv/forge-service/dist/server.js"]
