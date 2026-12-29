# Engineering backlog

[Start here](../README.md) · [Delivery and quality gates](delivery.md)

Each linked file is an issue body with its proposed GitHub title as the heading. Use the stable KY IDs in issue references until GitHub numbers exist. Copy the metadata into labels and milestone fields. Replace document paths with repository links when importing. Dependencies are hard prerequisites for completion. Teams can start against fixtures earlier.

## Epic ownership

|Epic|Proposed lead|Issues in delivery order|
|---|---|---|
|Foundation|Platform|[KY-001](issues/KY-001.md)|
|Backend|Go|[KY-002](issues/KY-002.md), [KY-003](issues/KY-003.md), [KY-015](issues/KY-015.md), [KY-021](issues/KY-021.md)|
|Identity|Go|[KY-004](issues/KY-004.md)|
|Rooms|Go|[KY-005](issues/KY-005.md), [KY-011](issues/KY-011.md), [KY-012](issues/KY-012.md)|
|Realtime|Go|[KY-006](issues/KY-006.md), [KY-013](issues/KY-013.md)|
|Game engine|Go|[KY-007](issues/KY-007.md), [KY-008](issues/KY-008.md), [KY-017](issues/KY-017.md), [KY-018](issues/KY-018.md)|
|Frontend|Client|[KY-009](issues/KY-009.md), [KY-014](issues/KY-014.md), [KY-022](issues/KY-022.md), [KY-030](issues/KY-030.md)|
|Testing|QA + engineering|[KY-010](issues/KY-010.md), [KY-024](issues/KY-024.md), [KY-036](issues/KY-036.md), [KY-038](issues/KY-038.md)|
|Localization|Client|[KY-016](issues/KY-016.md), [KY-028](issues/KY-028.md)|
|Voting|Go|[KY-019](issues/KY-019.md), [KY-020](issues/KY-020.md)|
|Offline play|Client|[KY-023](issues/KY-023.md), [KY-025](issues/KY-025.md)|
|History|Client|[KY-026](issues/KY-026.md), [KY-027](issues/KY-027.md)|
|PWA|Client|[KY-029](issues/KY-029.md)|
|Security|Platform|[KY-031](issues/KY-031.md), [KY-032](issues/KY-032.md)|
|Observability|Platform|[KY-033](issues/KY-033.md), [KY-034](issues/KY-034.md)|
|Deployment|Platform|[KY-035](issues/KY-035.md), [KY-037](issues/KY-037.md)|

## M1

|Issue|Title|Epic|Priority|Size|Depends on|
|---|---|---|---|---|---|
|[KY-001](issues/KY-001.md)|Bootstrap the workspace and local checks|Foundation|P0|M|-|
|[KY-002](issues/KY-002.md)|Freeze v1 wire shapes and privacy fixtures|Backend|P0|M|1|
|[KY-003](issues/KY-003.md)|Build the Go API and atomic room store|Backend|P0|M|2|
|[KY-004](issues/KY-004.md)|Issue and validate anonymous sessions|Identity|P0|M|3|
|[KY-005](issues/KY-005.md)|Create and join bounded lobbies|Rooms|P0|L|4|
|[KY-006](issues/KY-006.md)|Stream authenticated room snapshots|Realtime|P0|L|5|
|[KY-007](issues/KY-007.md)|Implement pure Go dealing and projections|Game engine|P0|M|2|
|[KY-008](issues/KY-008.md)|Commit host start and deliver private cards|Game engine|P0|L|5,6,7|
|[KY-009](issues/KY-009.md)|Build web lobby and private card screens|Frontend|P0|L|2|
|[KY-010](issues/KY-010.md)|Gate the two-window private deal|Testing|P0|M|8,9|

## M2

|Issue|Title|Epic|Priority|Size|Depends on|
|---|---|---|---|---|---|
|[KY-011](issues/KY-011.md)|Expire rooms and maintain presence|Rooms|P0|L|10|
|[KY-012](issues/KY-012.md)|Transfer host and handle departures|Rooms|P0|L|11|
|[KY-013](issues/KY-013.md)|Recover streams across reconnect and restart|Realtime|P0|L|11|
|[KY-014](issues/KY-014.md)|Restore rooms and expose host controls|Frontend|P0|M|12,13|
|[KY-015](issues/KY-015.md)|Migrate nonsecret PostgreSQL metadata|Backend|P0|M|10|
|[KY-016](issues/KY-016.md)|Prepare bilingual word packs|Localization|P0|M|15|
|[KY-017](issues/KY-017.md)|Publish deterministic rules vectors|Game engine|P0|M|10|
|[KY-018](issues/KY-018.md)|Implement clue turns and discussion in Go|Game engine|P0|L|17,16|
|[KY-019](issues/KY-019.md)|Resolve secret ballots and revotes|Voting|P0|L|18|
|[KY-020](issues/KY-020.md)|Resolve White guesses and game outcomes|Voting|P0|M|19|
|[KY-021](issues/KY-021.md)|Expose live game actions over v1|Backend|P0|L|20,12,13|
|[KY-022](issues/KY-022.md)|Ship the complete online round interface|Frontend|P0|L|21,14|

## M3

|Issue|Title|Epic|Priority|Size|Depends on|
|---|---|---|---|---|---|
|[KY-023](issues/KY-023.md)|Implement the TypeScript offline reducer|Offline play|P0|L|17,16|
|[KY-024](issues/KY-024.md)|Enforce cross-engine parity in CI|Testing|P0|M|23,20|
|[KY-025](issues/KY-025.md)|Build private Pass & Play handoffs|Offline play|P0|L|23|
|[KY-026](issues/KY-026.md)|Create capped local result storage|History|P1|M|10|
|[KY-027](issues/KY-027.md)|Record and browse both modes locally|History|P1|M|26,25,22|
|[KY-028](issues/KY-028.md)|Complete Indonesian and English UI|Localization|P1|M|22,25,27|
|[KY-029](issues/KY-029.md)|Install and launch the web app offline|PWA|P0|L|25,27|
|[KY-030](issues/KY-030.md)|Harden responsive and accessible navigation|Frontend|P1|M|28,29|

## M2

|Issue|Title|Epic|Priority|Size|Depends on|
|---|---|---|---|---|---|
|[KY-031](issues/KY-031.md)|Automate privacy and authorization regressions|Security|P0|M|10|

## M4

|Issue|Title|Epic|Priority|Size|Depends on|
|---|---|---|---|---|---|
|[KY-032](issues/KY-032.md)|Enforce production privacy and abuse controls|Security|P0|L|31,21,29|

## M2

|Issue|Title|Epic|Priority|Size|Depends on|
|---|---|---|---|---|---|
|[KY-033](issues/KY-033.md)|Instrument the Go service with OpenTelemetry|Observability|P0|M|10|

## M4

|Issue|Title|Epic|Priority|Size|Depends on|
|---|---|---|---|---|---|
|[KY-034](issues/KY-034.md)|Provision operational dashboards and alerts|Observability|P1|M|33,21|
|[KY-035](issues/KY-035.md)|Deploy reproducible staging infrastructure|Deployment|P0|L|32,33,30|
|[KY-036](issues/KY-036.md)|Qualify release flows and failure recovery|Testing|P0|L|35,24,27,34|
|[KY-037](issues/KY-037.md)|Rehearse rollback and gate web launch|Deployment|P0|M|36|

## M5

|Issue|Title|Epic|Priority|Size|Depends on|
|---|---|---|---|---|---|
|[KY-038](issues/KY-038.md)|Expand long-session resilience coverage|Testing|P2|M|37|

## Dependency graph

K1 means KY-001. Arrows point from prerequisite to dependent. Orange nodes show one longest path to launch. K38 is optional follow-up.

```mermaid
flowchart TD
  K1 --> K2
  K2 --> K3
  K3 --> K4
  K4 --> K5
  K5 --> K6
  K2 --> K7
  K5 --> K8
  K6 --> K8
  K7 --> K8
  K2 --> K9
  K8 --> K10
  K9 --> K10
  K10 --> K11
  K11 --> K12
  K11 --> K13
  K12 --> K14
  K13 --> K14
  K10 --> K15
  K15 --> K16
  K10 --> K17
  K17 --> K18
  K16 --> K18
  K18 --> K19
  K19 --> K20
  K20 --> K21
  K12 --> K21
  K13 --> K21
  K21 --> K22
  K14 --> K22
  K17 --> K23
  K16 --> K23
  K23 --> K24
  K20 --> K24
  K23 --> K25
  K10 --> K26
  K26 --> K27
  K25 --> K27
  K22 --> K27
  K22 --> K28
  K25 --> K28
  K27 --> K28
  K25 --> K29
  K27 --> K29
  K28 --> K30
  K29 --> K30
  K10 --> K31
  K31 --> K32
  K21 --> K32
  K29 --> K32
  K10 --> K33
  K33 --> K34
  K21 --> K34
  K32 --> K35
  K33 --> K35
  K30 --> K35
  K35 --> K36
  K24 --> K36
  K27 --> K36
  K34 --> K36
  K36 --> K37
  K37 --> K38
  classDef critical fill:#ffd399,color:#242424,stroke:#924000
  class K1,K2,K3,K4,K5,K6,K8,K10,K15,K16,K18,K19,K20,K21,K22,K27,K29,K32,K35,K36,K37 critical
```

## Critical path to M4

Assuming unlimited parallel capacity, M = 2 and L = 4 relative effort units, this path totals 64 units. Recompute after estimation or dependency changes.

```mermaid
flowchart LR
  K1 --> K2 --> K3 --> K4 --> K5 --> K6 --> K8 --> K10 --> K15 --> K16 --> K18 --> K19 --> K20 --> K21 --> K22 --> K27 --> K29 --> K32 --> K35 --> K36 --> K37
```
