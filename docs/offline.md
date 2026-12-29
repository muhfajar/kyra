# M3 · Pass & Play

[Start a game](../README.md#play-offline-on-one-device) with six to twelve people sharing one screen. The first web visit needs a working static origin. Once **Ready offline** appears, opening the same origin in that browser profile works without a running server. A browser can evict site storage, especially in a private session. If the first install fails, reconnect and reopen the app before relying on offline launch.

## Implementation map

|Issue|Implementation and checks|
|---|---|
|KY-023|[Reducer](../apps/client/src/local/engine.ts) and [deal adapter](../apps/client/src/local/deal.ts). Expo Crypto supplies a UUID and unbiased draws for the pair and Fisher–Yates shuffle. Only the adapter reads the two bundled packs. The reducer consumes a fixed order, pair and commands.|
|KY-024|[Parity runner](../tests/parity.mjs) compares TypeScript with a [Go test exporter](../services/api/internal/undercover/parity_test.go) against rule fixtures and seeded traces. A mismatch reports its trace and step. Run from the repository root with Node 26 and Go using `make parity`.|
|KY-025|[Pass & Play](../apps/client/src/local/PassPlay.tsx) owns the in-memory match. Seat 1 represents the shared device for host actions. A clue advances only when the player confirms speaking. The reducer receives a check mark. The app records no audio.|
|KY-026–027|[History](../apps/client/src/history) saves a terminal summary on each observing device. IndexedDB on web and Expo SQLite on native share the [same validation and retention policy](storage.md). Clearing history leaves the language preference alone. Failed writes show a notice and allow replay.|
|KY-028|[English](../apps/client/src/en.json) and [Indonesian](../apps/client/src/id.json) use the same keys and interpolation fields. Display language follows the device on first launch, defaults to English for other locales and can change mid-game. The word pack is chosen separately at setup.|
|KY-029|[Build script](../apps/client/scripts/pwa.mjs) generates icons, a standalone manifest and an allowlist of public files. [Worker](../apps/client/scripts/worker.js) caches the shell and bundled assets under a build digest. A failed install discards its cache. An upgrade waits until all prior tabs close. Activation deletes only retired KYRA shell versions.|
|KY-030|[Browser tests](../tests/e2e/offline.mjs) exercise narrow screens, focus, keyboard navigation, private handoffs, reduced motion, missing animation assets and automated accessibility scans. `make native` exports Android and iOS bundles.|

## Privacy and motion

Hand the device over on the neutral prompt. Revealing a card takes a separate action after confirming the seat. A hidden card, prior vote selection or guess field is removed from the rendered view. Back, focus loss and backgrounding cover private turns. A player who loses focus can reconfirm and start the same action again. Physical privacy still depends on players looking away. Anyone controlling the device can inspect its memory.

The client keeps the active deal, aliases and ballots in memory. Reload or exit abandons the match. History contains the winning side and aggregate metadata only. The service worker serves the root shell for navigation with route parameters. API calls and WebSockets stay outside its cache. Use HTTPS or loopback and serve the generated worker at /sw.js with a JavaScript MIME type.

The handoff uses [moving cards](../apps/client/assets/pass.json), with a separate tie animation, mascot and victory stars. Press feedback, card flips and entrance transitions respect reduced motion. Game actions never wait for artwork.

## Verification

Run `make check parity integration offline native slice smoke` after bootstrap and Playwright Chromium installation. The offline suite creates a temporary browser profile, tests failed and waiting updates, stops its static server and cold-starts Chrome with networking disabled. It plays a six-seat double tie and a twelve-seat White guess, then deletes the cached renderer for a keyboard-only round. The [storage suite](../tests/e2e/history.mjs) exercises competing tabs, corruption, duplicate finishes, eviction and quota rollback. Online tests verify receipt of local results.

Before native distribution, test SQLite writes, airplane mode, the soft keyboard and backgrounding on real iOS and Android devices. Check VoiceOver and TalkBack during card, ballot and guess handoffs. Review 200% zoom, reduced motion and frame pacing on a mid-range phone. Have Indonesian and English speakers review both layouts and copy. Bundle exports and automated browser scans cover only part of these checks.
