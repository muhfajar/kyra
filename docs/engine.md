# Undercover rules v1

## Fixed behavior and proposed choices

Six to twelve players. Every active player gets one clue per round. Only the host advances discussion. Eliminated players cannot give clues or vote. Reveal the eliminated role immediately. A tied ballot gets one revote. A second tie eliminates nobody. Eliminated Mr. White may guess the civilian word.

**Assumptions requiring product review** — the choices below complete unspecified details and are the proposed fixture baseline.

|Decision|Proposed v1 rule|
|---|---|
|Composition|6–8 players have one Undercover, 9–12 have two. Optional White defaults off and replaces one Civilian. Others are Civilians.|
|Private deal|A player sees their own role and assigned word. White sees the role and no word. Only eliminated roles are ever public. Confirm explicit role labels before release.|
|Order|Stable ascending seat order for clues every round. Online clue is public text, 1–80 Unicode scalar values after trim. Offline a spoken clue may be acknowledged instead.|
|Voting|Every active player votes once, mandatory, no self-votes. Highest count wins the ballot. A revote includes all active voters and only the tied leaders as targets. No abstention.|
|Victory|White wins alone on a correct guess. Otherwise Civilians win when no Undercover or White survives. Undercover wins if at least one survives and Undercover plus surviving White equals or exceeds Civilians. Surviving White wins alone at parity with Civilians if no Undercover remains. White does not share an Undercover victory.|
|Guess|One guess or explicit pass, no timer. Wrong guess or pass removes White permanently. Resolve before checking faction parity.|
|End|One game per room. Finished results are available until leave or expiry. A new game needs a new room. No survivor card recap.|
|Interruptions|A disconnected player remains eligible. Wait for reconnect or inactivity expiry. No automatic clue, vote, kick, replacement or forced guess. A missing required actor can stall play. Product must approve any alternative.|
|Host|Host controls are separate from participation. An eliminated host may advance discussion or transfer control. Offline the organizer taps advance on the shared device.|
|Repeated ties|A second tie starts the next round with unchanged survivors. No arbitrary round limit.|
|Languages|Host selects the word locale at setup. Device language affects UI only. Proposed words and aliases are plain text. Players are responsible for clue content. No semantic moderation.|

## Reducer boundary

Both engines use the same domain semantics. Go never trusts client randomness or actor identity. TypeScript owns the shared-device game only. Keep functions pure, copy mutable collections before mutation and expose separate view constructors. No clocks, network, storage, global RNG, telemetry or UI in either reducer.

```go
type Seat int
type Pair struct { Civilian, Undercover string }
type DealInput struct {
    Seats []Seat
    Order []Seat
    White bool
    Words Pair
}
type Command struct {
    Kind string
    Actor Seat
    Target Seat
    Text string
}
// State has unexported fields. Host is supplied by the trusted adapter.
func Start(in DealInput) (State, error)
func Apply(prev State, host Seat, cmd Command) (State, []Effect, error)
func Public(s State) PublicView
func Self(s State, seat Seat) (SelfView, error)
```

```ts
type Seat = number
type DealInput = {
  seats: readonly Seat[], order: readonly Seat[], white: boolean,
  words: {civilian: string, undercover: string}
}
type Command =
  | {kind: 'clue' | 'guess', actor: Seat, text: string}
  | {kind: 'vote', actor: Seat, target: Seat}
  | {kind: 'advance' | 'passGuess', actor: Seat}
type Result = {ok: true, state: State, effects: readonly Effect[]}
  | {ok: false, state: State, code: RuleError}
declare function start(input: DealInput): Result | {ok: false, code: 'INVALID_INPUT' | 'PLAYER_COUNT'}
declare function apply(prev: State, host: Seat, command: Command): Result
declare function publicView(state: State): PublicView
declare function selfView(state: State, seat: Seat): SelfView
```

Signatures illustrate domain boundaries. HTTP maps type to kind and derives actor from the session. Transfer, leave, activity, revision, host selection and presence belong to the room service. Offline pass screens supply the current seat. A spoken clue maps to a fixed nonsecret marker such as ✓. Offline does not record audio. The offline adapter must hide private input between players and remove it from the navigation stack and accessibility tree. No persistent snapshots. Reload or process termination abandons the game.

**State** includes ordered seats, active set, hidden role map, pair, phase, round, turn cursor, clues, current candidates, private votes by seat, public eliminations, pending White seat and winner. Effects are ordered facts such as phaseChanged, eliminated, roundStarted and finished. Effects contain only phase, public reveal, round or winner as applicable. Never include a raw command. Self views derive hasVoted by membership in the private ballot. Use the wire projection shapes without transport IDs, timestamps or revisions for parity.

**Deal algorithm** — validate distinct positive integer seats and an exact permutation. Reject blank or equivalent words. Sort seats ascending for play. Assign Undercover to the first U entries of order, White to the next if enabled, Civilian to the rest. Start round 1 in clues. The Go application draws a uniform pair index and Fisher–Yates permutation using crypto/rand.Int. Offline use platform secure random bytes with rejection sampling for each bounded draw, including pair index. Fail closed if unavailable. Neither implementation accepts a production seed. Tests inject the resulting pair and order, avoiding dependence on RNG implementation.

**Text** — use valid Unicode, reject control and bidi override characters, trim ASCII spaces, NFC, preserve case for display. For comparison additionally collapse repeated ASCII spaces and lowercase ASCII A–Z. Keep accents and punctuation significant. This limited rule is deliberate for reproducible ID/EN comparison. Limit guesses and pack words to 64 Unicode scalars. The adapter validates empty and overlong values before mutation. Use Go x/text normalization and JS normalize with code-point iteration.

## State transition table

|From|Input and guards|Atomic result|
|---|---|---|
|Lobby|Host start, valid count and pack|Deal, clues, first active seat|
|Clues|Current active actor, unused turn|Append clue. Advance cursor or enter discussion with null turn|
|Discussion|Host advance only|Open vote for all active seats, empty ballots|
|Vote or revote|Active actor with no selection, active candidate other than self|Store privately. While incomplete update count only|
|Vote completed with tie|Multiple maxima|Clear votes, set tied candidates in ascending order, enter revote|
|Revote completed with tie|Multiple maxima|Clear ballot and clues, increment round, enter clues|
|Either ballot completed uniquely|One maximum|Clear votes, remove target, append public seat/role/round. If White enter guess, otherwise evaluate victory|
|Guess|Only pending eliminated White, valid guess or pass|On match finish for White. Otherwise clear pending actor and evaluate victory|
|Evaluate|Internal only|Apply victory table or increment round, clear clues and start from first active|
|Finished|Any engine command|INVALID_PHASE, unchanged|

Evaluation is part of the triggering command. Never publish intermediate hidden state. Retain public reveals through finish, drop clues at finish and discard the deal. A reveal must be present even if it ends the game. For identical invalid inputs use this precedence after wire validation and replay checks — membership, revision, phase, actor eligibility, duplicate action, target, text. Rejection returns unchanged state and no effects. Wrong turn is FORBIDDEN. Duplicate vote is ALREADY_ACTED. A clue repeated after the turn moves is FORBIDDEN or INVALID_PHASE according to phase.

## Executable fixture plan

Example fixture input. A runner expands each clue list in ascending active seat order and each vote list by the same voter order. The real vector files should include the expected views after **every** command.

```json
{
 "schema":1,"id":"six-white-guess","host":1,
 "deal":{"seats":[1,2,3,4,5,6],"order":[2,6,1,3,4,5],"white":true,
         "words":{"civilian":"Pantai","undercover":"Gurun"}},
 "steps":[
   {"clues":["Ombak","Panas","Air","Biru","Kapal","Angin"]},
   {"kind":"advance","actor":1},
   {"targets":[6,6,6,6,6,1]},
   {"kind":"guess","actor":6,"text":"  PANTAI  "}
 ],
 "checkpoints":[
   {"step":0,"phase":"clues","turnSeat":1},
   {"step":6,"phase":"discussion"},
   {"step":7,"phase":"vote"},
   {"step":13,"phase":"guess","reveal":{"seat":6,"role":"mrWhite","round":1}},
   {"step":14,"phase":"finished","winner":"mrWhite"}
 ]
}
```

M1 uses the same input with white false. Seat 6 then receives Civilian. Additional golden vectors follow.

|Scenario|Input|Expected|
|---|---|---|
|Tie twice|Six voters choose [2,1,1,2,1,2] twice|Candidates [1,2] on revote, then round 2, six active|
|Tie broken|Same first vote then [2,1,2,2,2,2], White off|2 revealed Undercover, civilian victory|
|Wrong guess|Example with Gurun or pass|Round 2, five active, seat 6 denied clue and vote|
|Parity|White off, order above, eliminate 1,3,4,5 in successive rounds|Seat 2 wins at one versus one|
|White alone|White on, remove 2 then 1,3,4|White wins at parity against seat 5|
|Validation|Out of turn, self vote, repeated vote, candidate outside tie, guest advance|Matching errors, no mutation or new effect|

Canonicalize recursively by sorted object keys, stable arrays, explicit nulls, enum strings and integers. Compare phase, round, turn, public view, every recipient view, rule errors, ordered effects and a test-only private state representation after each step. No timestamps or map iteration order. Both runners compare to reviewed goldens before comparing to each other. Generate traces once as JSON and feed both runners. Print synthetic fixture ID, command index and differing path on failure. Exclude test state exporters and vectors from production builds.
