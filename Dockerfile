FROM --platform=$BUILDPLATFORM node:26.8.2-bookworm-slim@sha256:cd9f682fa2885cd1056e830424764158570061c59736a1da836bc3d73df095ae AS client
WORKDIR /src/apps/client
ENV CI=1 EXPO_NO_TELEMETRY=1 EXPO_OFFLINE=1
RUN npm install -g pnpm@12.10.0
COPY apps/client/package.json apps/client/pnpm-lock.yaml apps/client/pnpm-workspace.yaml ./
COPY apps/client/patches/ ./patches/
RUN pnpm install --frozen-lockfile
COPY apps/client/ ./
COPY services/api/internal/catalog/ /src/services/api/internal/catalog/
RUN pnpm build

FROM --platform=$BUILDPLATFORM golang:1.26.12-alpine@sha256:4d2cf55d41880773be5cf6ad35fbdd53d3555d44e476a7892594482eac973bbe AS api
WORKDIR /src
COPY services/api/go.mod services/api/go.sum ./
RUN go mod download
COPY services/api/ ./
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /kyra ./cmd/kyra

FROM alpine:3.23.3@sha256:25109184c71bdad752c8312a8623239686a9a2071e8825f20acb8f2198c3f659
COPY --from=api /kyra /usr/local/bin/kyra
COPY --from=client /src/apps/client/dist/ /srv/web/
USER 65532:65532
ENV WEB_DIR=/srv/web LISTEN_ADDR=:8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/kyra"]
