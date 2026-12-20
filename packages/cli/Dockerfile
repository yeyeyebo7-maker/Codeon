FROM alpine AS base

ARG BUN_RUNTIME_TRANSPILER_CACHE_PATH=0
ENV BUN_RUNTIME_TRANSPILER_CACHE_PATH=${BUN_RUNTIME_TRANSPILER_CACHE_PATH}
RUN apk add --no-cache libgcc libstdc++

FROM base AS build-amd64
COPY dist/cli-linux-x64-baseline-musl/bin/codeon /usr/local/bin/codeon

FROM base AS build-arm64
COPY dist/cli-linux-arm64-musl/bin/codeon /usr/local/bin/codeon

ARG TARGETARCH
FROM build-${TARGETARCH}
RUN ln -s codeon /usr/local/bin/codeon2 && codeon --version && codeon2 --version
ENTRYPOINT ["codeon"]
