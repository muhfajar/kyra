# KYRA · The Midnight Club

**Proposed interface and motion guide** · Web first · Expo Router, React Native Web and TypeScript

![Peek, a lavender mask with curious eyes and lime sparkles](docs/design/peek.svg)

Meet **Peek**. This little mask checks both sides of the room, blinks, then goes still. It welcomes the group, watches seats fill and celebrates the result. Every player sees the same mascot. Peek never looks toward a suspect or reacts to a private choice.

[Original Lottie animation](docs/design/peek.json) · [Static fallback](docs/design/peek.svg) · [Engineering plan](README.md)

The visual direction, mascot, copy, tokens and timings are design proposals. The [rules](docs/engine.md) and [view contracts](docs/contracts.md) govern what each player can see and do.

## 1. Make it feel like a tabletop game

Imagine a stack of chunky cards on a purple felt table. A lime invitation sticks out of the deck. Friends claim places around the table as they arrive. When the host starts, one face-down card slides toward you.

- **One obvious move.** Give the next legal action the brightest color and a physical press. When waiting, explain whose turn it is in that same space.
- **Build anticipation in public.** Bounce a newly occupied seat. Let the sixth arrival light up the table. Keep every secret card back, soundless reveal and voting response identical across roles.
- **Keep the table readable.** Use the mascot on entry, handoff and results. During clues and voting, give that space to names and decisions.
- **Let the room carry the drama.** No countdown during discussion, artificial delays, automatic turn changes, flashing warnings or continuous confetti.

## 2. Visual system

|Token|Value|Use|
|---|---|---|
|felt|#19152D|Page background, dark text and outlines|
|table|#30264F|Raised sections and empty seats|
|paper|#FFF9E9|Card face, names and primary text on dark|
|muted|#C6BEDF|Supporting text on felt or table|
|lime|#E1FF66|Single primary action, active turn, ready state|
|iris|#BBA5FF|Peek, online mode, host badge|
|melon|#FF937E|Pass & Play, warnings and public elimination stamps|
|mint|#68E5C0|Confirmed submission and connected indicator|

Use felt lettering on bright surfaces. Pair color with a word and a symbol. Give the background a very subtle repeating diamond pattern outside reading areas. Use a solid background behind copy. Illustrations use simple geometric silhouettes, 3 px dark outlines and small four-point sparkles.

**Type.** Proposed bundled fonts are Fredoka SemiBold for titles and Nunito Sans for UI, with system sans fallback. Verify redistribution licenses before packaging. Use 40/44 for the home title, 28/34 for phase titles, 20/26 bold for buttons, 16/24 for body and 14/20 for supporting labels. Room codes use 32/40 bold tabular characters with 3 px spacing. Show six characters in one selectable text element. Copy the exact unspaced code.

**Shape and spacing.** Use a 4 px grid, 16–24 px page gutters, 12 px between controls and 24 px between groups. Buttons have 18 px corners, 56 px minimum height and a 4 px solid lower edge. Cards have 28 px corners, 3 px outlines and a 6 px offset shadow. Reserve ±4° tilt for decorative cards. Keep text horizontal. Use a 3 px high-contrast focus ring with 3 px separation.

**Responsive layout.** At 320–599 px use one scrolling column, a safe-area footer and a two-column lobby grid. Switch to one column when enlarged names no longer fit. At 600–959 px center a 560 px play surface and use three seats per row. At 960 px and up, use a 1040 px maximum table with a 320 px roster and flexible play area. Keep private views centered at 420 px maximum on every device. Keep handoff screens full viewport. Allow vertical scrolling with software keyboards and 200% text zoom.

## 3. First playable slice

These sketches show consecutive screens. Keep the primary action in thumb reach. Render the live roster in seat order.

```text
 HOME                      LOBBY                     PRIVATE CARD
┌───────────────────────┐ ┌───────────────────────┐ ┌───────────────────────┐
│ KYRA            EN ▾  │ │ ‹ Lobby       6 / 12  │ │ Round 1      Private  │
│       ✦ [Peek]        │ │       H7K4TW   Copy   │ │                       │
│  Who's bluffing?      │ │  Indonesian · White off│ │    ╭─────────────╮    │
│                       │ │                       │ │    │      ✦      │    │
│  [ Create a room    ] │ │  ★ Rani      ● Dito   │ │    │    KYRA     │    │
│  [ Join with code   ] │ │  ● Ayu       ● Jo     │ │    │      ?      │    │
│                       │ │  ● Eka       ● Rio    │ │    ╰─────────────╯    │
│  [ Pass & Play      ] │ │                       │ │  Only you should see  │
│  One device · Offline │ │  Everyone's here?     │ │  this card.           │
│                       │ │                       │ │                       │
│ History    How to play│ │  [ Start game      ]  │ │  [ Reveal my card  ]  │
└───────────────────────┘ └───────────────────────┘ └───────────────────────┘
```

1. **Home.** Play Peek once when home becomes visible. Create uses lime, join uses an outlined lavender button and Pass & Play uses a melon ticket with a shared-device icon. Keep offline play available when disconnected. Explain online unavailability beside the affected controls.
2. **Create.** Ask for a display name, word language, word categories and optional Mr. White toggle. Explain that White receives no word. Show the 6–12 range. Leave device language unchanged.

   Use the same collapsible category picker in Create and Pass & Play. Start with all categories checked. Show the live category and pair counts, lavender outlines and animated lime checks. Offer Select all, Clear all and Done. With no selection, show a melon prompt and disable submission. Show selected names in the collapsed summary and online lobby when a subset is active.
3. **Join.** One paste-friendly code input, one name field and a Join button. Uppercase and trim codes. Show validation under the relevant field. Keep entered values after recoverable failures. Disable repeated taps while waiting.
4. **Lobby.** Show code with copy feedback, settings, occupied seats, host star and connection status. Use seat-based geometric avatars independent of role. Below six show “2 more players needed” with correct pluralization. At six enable Start only for the host. Guests see “Waiting for Rani to start.” At twelve mark room full. Transfer requires choosing a connected member and confirming.
5. **Deal.** On the first matching public and self snapshots for a new game, slide a single identical card back onto the table. Never fan out the other players' cards. Enter the clues phase without waiting for everyone to reveal. A hidden card is a local UI state.
6. **Reveal.** An explicit button reveals the caller's role and word. White sees “You have no word. Listen closely.” Replace the button with **Hide card**. A second action returns to the table. Allow active players to deliberately reopen their own card. Never auto-reveal on refresh, reconnect or navigation.

## 4. Round and handoff screens

|Screen|Composition and action|Feedback|
|---|---|---|
|Clues|Round chip, current seat, ordered clue slips, one input for the active speaker. Others see whose turn it is.|Slide a new public clue into place after confirmation. Keep the latest clue visible without stealing scroll focus.|
|Discussion|Spread the clue slips across the table. Only the host sees **Open voting**.|Show a speech bubble beside the host. No timer.|
|Vote|Eligible seat tiles, local selection outline and explicit **Lock vote**. Exclude self and inactive seats.|After acknowledgement erase the selection. Show only aggregate progress, such as “4 of 6 votes in”. No per-seat voted badges.|
|Revote|Show “It's a tie!” and only tied candidates. All active players vote again.|Reset selection. On a second tie show “Everyone stays” and the new round number.|
|Elimination|Place the public role stamp on the eliminated seat as soon as the reveal arrives.|Keep the name visible and add **Spectating**. Preserve host controls even for an eliminated host.|
|White guess|Only the eligible White sees a private input, **Guess** and **Pass**. Everyone else sees a waiting message.|Clear input on submission. Never echo a guess to the table.|
|Results|Winner banner, rounds, player count and public reveals. Offer **New room** or **Play again** for the relevant mode.|Celebrate once, then leave a quiet result card. No survivor roles or secret words.|
|History|Newest first, mode, date, winner, rounds and group size. Explain the 50-game device limit.|Confirm clear-all and handle unavailable storage without blocking play.|
|Reconnect|Immediately hide private content, freeze submission and show a compact reconnect banner.|Resume from matching snapshots, face down. Announce a changed host. On expiry clear room state and offer Home.|

### Pass & Play

Use the same visual language with a melon device badge. Setup collects 6–12 local names, word language, word categories and White setting. Warn that reloading ends the current game.

```mermaid
flowchart LR
  A[Neutral screen] --> B[Pass to next player]
  B --> C[Player confirms possession]
  C --> D[Reveal card or select vote]
  D --> E[Hide card or lock vote]
  E --> F[Unmount private content]
  F --> G{More players?}
  G -->|Yes| A
  G -->|No| H[Public table]
```

Use “Pass to Dito” and “I'm Dito” before each card or ballot. After confirmation, require a separate reveal tap for cards. Remove prior content before rendering the next name. Do the same before White enters a guess. Spoken clues use **Clue given**. A shared-device player can inspect process memory, so explain that everyone should look away during private turns.

## 5. Motion choreography

Use React Native Animated for press, entry and progress transitions. Use Lottie for illustrated moments. Every animation is interruptible. The reducer and the server determine state. No completion callback may submit, reveal, advance or enable a game action.

|Trigger|Motion|Timing|Reduced motion|
|---|---|---|---|
|Button press and release|Move down 3 px and compress the lower edge, then return|70 ms in, 110 ms out|Instant pressed fill|
|New lobby seat|Scale 0.92 → 1.04 → 1 and fade in|240 ms ease out|Appear immediately|
|Minimum reached|One lime ring expands around Start|320 ms once on crossing 5 → 6|Ready label|
|Deal|Back travels up 24 px and straightens from −4°|280 ms ease out|Static back|
|Reveal|Decorative back compresses horizontally, then mount private face only if still authorized|120 ms out, 100 ms in|Instant swap|
|Hide or privacy interruption|Remove face, input and accessible private nodes synchronously|0 ms|Same|
|Clue accepted|Slip rises 8 px, opacity 0 → 1|160 ms|Instant insert|
|Vote accepted|Generic checkmark draws in and aggregate bar updates|180 ms|Static check|
|Tie|Two illustrated cards gently tilt apart|420 ms once|Static tie label|
|Public elimination|Role text appears immediately, decorative stamp settles from 1.1 scale|200 ms|Static stamp|
|Finish|Paper stars burst behind the winner banner|900 ms once|Static sparkles|

For ordinary exits use ease-in. Never delay concealment. Skip queued animation on new snapshots, backgrounding or navigation. Deduplicate celebrations by game ID, round and relevant transition in memory. Initial hydration and reconnect render settled views.

### Lottie asset plan

|Asset|Trigger and art direction|Playback|Status|
|---|---|---|---|
|[peek.json](docs/design/peek.json)|Home mascot glances left, right and blinks|240 × 180, 30 fps, 60 frames, play once|Included with [SVG poster](docs/design/peek.svg)|
|table-ready.json|Six little dots become a star above the public roster|480 ms, once|Proposed|
|tie.json|Two blank cards tilt apart, question mark between them|420 ms, once|Proposed|
|paper-stars.json|Lime, lavender and melon stars behind the result|900 ms, once|Proposed|

Use original vector shapes with local assets only. No embedded text, remote links, expressions, audio, role-specific art or dynamic personal data. Target 40 KiB compressed per composition, one active player per screen and zero animation dependency on first input. Supply an equivalent static poster for each. A failed player must leave every action usable.

**Integration proposal.** Copy approved assets into apps/client/src/assets/motion. Use a small MotionArt.web.tsx adapter for lottie-web with SVG rendering and MotionArt.native.tsx for lottie-react-native. Validate compatibility with the pinned Expo SDK in KY-001. Share a typed name-to-asset map and local poster. Load the web renderer lazily, bundle it for offline use and destroy the player on unmount. Keep the poster visible until the first frame is ready. Mark art decorative and pointer-transparent.

```tsx
// Example call site. MotionArt owns platform-specific loading and cleanup.
<MotionArt
  name="peek"
  play={isFocused && appIsVisible && !reduceMotion}
  loop={false}
  width={192}
  height={144}
/>
```

Use prefers-reduced-motion on web and AccessibilityInfo on native. React to preference changes while mounted. Show the poster until the preference resolves. Stop playback when hidden. Cache only the bundled public artwork, renderer and posters for offline launch. Never send a room or self snapshot to a motion component.

## 6. Privacy and accessibility are interaction requirements

- Clear revealed state on tab hiding, window blur, route change, native background, disconnect, elimination, handoff, room change and expiry. Cancel pending reveal callbacks and invalidate their generation. Recheck current seat and game before mounting a face. Use an opaque neutral cover during transitions.
- Mount a single face at a time. CSS backface visibility, a blurred word or an opacity-zero node still leaves content accessible. Remove concealed text from the rendered and accessibility trees. Keep private text out of live announcements, notifications, page titles, URLs, logs and persistence.
- Screen readers can read deliberately revealed content on demand. Warn shared-device users before reveal. Return focus to the neutral handoff heading after hiding. Avoid announcing private values automatically.
- Support keyboard and touch equally. Use 48 × 48 minimum targets, visible focus, Escape to conceal and Enter or Space on focused buttons. No hold, drag or precise timing required. Aim for 4.5:1 text contrast and 3:1 control contrast. Avoid flashing or looping attention prompts.
- Preserve keyboard focus when rosters reorder. Announce public turn changes and connection status once. Never announce a selected vote target to the room.

## 7. Bilingual voice

Use short, playful invitations and direct recovery instructions. Keep player names literal. Use translation keys with placeholder interpolation and locale plural rules.

|Key|English|Bahasa Indonesia|
|---|---|---|
|home.tagline|Who's bluffing?|Siapa yang lagi ngibul?|
|home.create|Create a room|Buat ruang|
|home.join|Join with code|Gabung pakai kode|
|home.local|Pass & Play · One device|Main bergiliran · Satu perangkat|
|lobby.start|Start game|Mulai main|
|card.reveal|Reveal my card|Buka kartuku|
|card.hide|Hide card|Sembunyikan kartu|
|local.pass|Pass to {name}|Berikan ke {name}|
|local.ready|I'm {name}|Aku {name}|
|vote.lock|Lock vote|Kunci pilihan|
|vote.tie|It's a tie! Vote again.|Seri! Pilih lagi.|
|vote.skip|Everyone stays.|Semua tetap bermain.|
|network.retry|Reconnecting…|Menyambungkan kembali…|
|room.expired|Room expired. Start a new one.|Ruang sudah ditutup. Buat ruang baru.|

## 8. Implementation and design QA

|Issue|Design acceptance check|
|---|---|
|[KY-009](docs/issues/KY-009.md)|Build the first three screens, shared tokens, Peek and press states. Verify the static fallback before enabling motion.|
|[KY-010](docs/issues/KY-010.md)|Capture both test windows before and after reveal. Interrupt mid-reveal with blur and disconnect. Assert the card stays hidden on return.|
|[KY-014](docs/issues/KY-014.md) and [KY-022](docs/issues/KY-022.md)|Exercise host transfer, duplicate snapshots, tie, public elimination, guess and results. No repeated celebration after reconnect.|
|[KY-025](docs/issues/KY-025.md)|Play through every handoff with Back, backgrounding and enlarged text. Inspect the accessibility tree for the prior seat's content.|
|[KY-028](docs/issues/KY-028.md) and [KY-029](docs/issues/KY-029.md)|Cold-launch offline in both languages. Verify the renderer and poster work without external requests. Block Lottie loading and complete a game.|
|[KY-030](docs/issues/KY-030.md)|Test 320, 390, 768 and 1440 px widths, 200% zoom, keyboard, screen reader and reduced motion. Profile transitions on a mid-range phone. Target smooth 60 fps and no layout shift when art loads.|

Use synthetic names and words for review. Check 6 and 12 seats, long Indonesian labels and maximum-length aliases. Compare every private transition with motion enabled, disabled and interrupted. No animation may change the outcome or reveal information early.
