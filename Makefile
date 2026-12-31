export EXPO_NO_TELEMETRY := 1
export EXPO_OFFLINE := 1
export CI := 1
.PHONY: bootstrap dev web check integration slice
bootstrap:
	cd services/api && go mod download
	cd apps/client && pnpm install --frozen-lockfile
.PHONY: packs
packs:
	node apps/client/scripts/packs.cjs --update
web:
	cd apps/client && pnpm build
.PHONY: worker-setup worker-dev worker-check worker-test worker-deploy
worker-setup:
	cd apps/client && pnpm install --frozen-lockfile
	cd services/worker && pnpm install --frozen-lockfile
worker-dev: web
	cd services/worker && pnpm dev
worker-check worker-deploy: export KYRA_WEB_BUILT := 1
worker-check: web
	cd services/worker && pnpm check && pnpm deploy:worker --dry-run
worker-test: worker-check
	bash scripts/worker-test.sh
worker-deploy: worker-check
	cd services/worker && pnpm deploy:worker
dev: web
	bash scripts/run.sh dev
check:
	cd services/api && test -z "$$(gofmt -l .)" && go vet ./... && go test ./...
	cd apps/client && pnpm check && pnpm exec prettier --check metro.config.js app src scripts ../../tests
	node tests/contracts.mjs
integration:
	bash scripts/run.sh integration
.PHONY: soak soak-smoke
soak soak-smoke:
	bash scripts/run.sh $@
slice: web
	bash scripts/run.sh slice

.PHONY: demo
demo: web
	DEMO=1 bash scripts/run.sh slice

.PHONY: smoke
smoke: web
	PORT=18081 bash scripts/run.sh smoke

.PHONY: parity offline native
parity:
	node tests/parity.mjs
offline: web
	node tests/e2e/offline.mjs
native:
	cd apps/client && pnpm exec expo export --platform android --output-dir ../../.local/android && pnpm exec expo export --platform ios --output-dir ../../.local/ios

.PHONY: pass
pass: web
	python3 -m http.server 8082 --bind 127.0.0.1 --directory apps/client/dist

.PHONY: load release audit
load: web
	PORT=18083 bash scripts/run.sh load
release:
	docker compose build
	node tests/e2e/release.mjs
audit:
	cd apps/client && pnpm audit
	cd services/api && go run golang.org/x/vuln/cmd/govulncheck@v1.1.4 ./...

# DigitalOcean App Platform runs Linux AMD64. Build the app directly, without Compose.
.PHONY: app-image publish-docr
app-image publish-docr: export DOCR_TAG ?= $(shell git rev-parse HEAD)
app-image:
	docker buildx build --platform linux/amd64 --provenance=false --load --tag "kyra:$$DOCR_TAG" .

publish-docr:
	@case "$$DOCR_REGISTRY" in ''|-*|*[!a-z0-9-]*) echo "Set DOCR_REGISTRY to your registry name only" >&2; exit 1;; esac
	@command -v doctl >/dev/null || { echo "Install doctl and run doctl auth init" >&2; exit 1; }
	$(MAKE) app-image
	doctl registries login "$$DOCR_REGISTRY" --expiry-seconds 900
	docker tag "kyra:$$DOCR_TAG" "registry.digitalocean.com/$$DOCR_REGISTRY/kyra:$$DOCR_TAG"
	docker push "registry.digitalocean.com/$$DOCR_REGISTRY/kyra:$$DOCR_TAG"
