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
dev: web
	bash scripts/run.sh dev
check:
	cd services/api && test -z "$$(gofmt -l .)" && go vet ./... && go test ./...
	cd apps/client && pnpm check && pnpm exec prettier --check metro.config.js app src scripts ../../tests
	node tests/contracts.mjs
integration:
	bash scripts/run.sh integration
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
	cd apps/client && pnpm audit --prod
	cd services/api && go run golang.org/x/vuln/cmd/govulncheck@v1.1.4 ./...
