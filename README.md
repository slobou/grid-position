# F1 Lights Out

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet. Pick a team, nail the five-light start, then race on-grid lights-out on a chosen circuit (Monza/Silverstone/Interlagos/Monaco/Suzuka homage) with follow-cam + minimap. Reaction time boosts your launch; race time ranks you against a seeded grid and fills the on-chain board.

## How to play

1. Connect a Testnet wallet (or use Practice / Start race offline).
2. Pick a real F1 team livery (educational branding).
3. **Start race** — on-chain `start_race(player, team, track)` stores seed + team + `expires_at` in a **fixed temporary window** (~10 min / 120 ledgers). The HUD shows the countdown.
4. Five red lights come on one by one, then a random hold, then **lights out**.
5. Press **Space**, click, or tap as soon as the lights go out (live reaction timer).
6. **Drive** with **WASD / arrow keys** for three laps (camera follows your car; minimap top-right). Stay on the racing line; grass slows you down. A good reaction gives a short launch boost; a jump start locks controls briefly. You start at the **back of the grid**. Finish and submit **before the on-chain window expires**.
7. Results: place, reaction, race time, F1 points (25…1), and a transaction link.
8. Check **Fastest Starts** (best reaction + team) and **Fastest Races** on the home page — both per-track on-chain boards (no wallet needed to view). Empty until someone finishes a real run through the UI.

### Audio

- **Mute** toggles all race SFX, the geared engine synth, and the background music.
- Engine and race cues are original WebAudio synths (gear shifts drop RPM; engine stays quiet under the music).
- **Music:** original looping “broadcast pulse” synth (bass / kick / hats / lead) — **not** the official F1 theme or any copyrighted broadcast track. Composed in-code for this project (no third-party sample pack).

### Jump starts & anti-cheat

- Pressing before lights-out is a **jump start** (`reaction_ms = 0`) — +2s race penalty on-chain, ranks worse, **not** written to the leaderboard.
- Reactions under **100 ms** are rejected as impossible on-chain.
- Race time must be between **12s** and **240s**.
- `submit_race` rejects **TooFast** if the ledger timestamp since `start_race` has not covered the claimed `race_ms` (2s slack). The client waits for the clock before submitting.

### Active race stuck?

**Resume** the lights sequence or **Abandon** the race. Finished, abandoned, or TTL-expired races never block a new start.

## How we use TTL (and why)

| Storage | What | TTL | When extended | Why |
|---------|------|-----|---------------|-----|
| **Temporary** | Active `Race` (seed, team, track, `expires_at`, `started_ts`) | **Fixed 120 ledgers** (~10 min). Threshold = extend-to. | **Never renewed.** Set once on `start_race`. | Hard gameplay deadline — miss the window and the entry is gone; you cannot submit. |
| **Instance** | `Admin`, `GlobalWins` | Threshold ~29 d / extend ~30 d | Every **write** (`start_race`, `abandon_race`, `submit_race`, `bump_leaderboard`, `upgrade`) | Keeps the contract instance + WASM footprint alive. |
| **Persistent** | Per-player `SeasonBoard` | Threshold 1 d / extend 30 d | On `submit_race` | Personal season stats should outlive a single session. |
| **Persistent** | Per-track Fastest Races + Fastest Starts | Threshold 2 d / extend 60 d | On `submit_race` (new/updated row), on `start_race` (touch), and on submitted `bump_leaderboard` | Shared boards; longest lived. Touched on every start so empty tracks still get care. |

**Reads do not bump TTL.** `leaderboard` / `starts_leaderboard` / `get_*` are usually invoked via `simulateTransaction`, which never commits. Calling them from the UI cannot extend storage. Use the real `bump_leaderboard(track)` transaction (or any write) to persist TTL. Events (`race`/`start`, `finish`, `record`, `abandon`) show up on stellar.expert for submitted txs.

## Contract (Testnet)

- **ID:** `CAOL227U6LBVJ75WYQCJBNJ5R2AJQI3UIZNKDDFE7OMFS5YAKU6NL7EF`
- Explorer: https://stellar.expert/explorer/testnet/contract/CAOL227U6LBVJ75WYQCJBNJ5R2AJQI3UIZNKDDFE7OMFS5YAKU6NL7EF
- Methods: `start_race`, `abandon_race`, `submit_race`, `get_race`, `get_season`, `global_wins`, `leaderboard`, `starts_leaderboard`, `bump_leaderboard`, `admin`, `upgrade`
- Admin can `upgrade(new_wasm_hash)` in place without losing boards.

`submit_race(reaction_ms, race_ms)` ranks by race time, awards F1 points, writes season stats, updates **Fastest Races**, and updates **Fastest Starts** (best reaction + team). Jump starts are excluded from both boards.

## Tests

```bash
cargo test
```

28 tests: ranking, jump penalty, bounds, TooFast, race window expiry, instance/board TTL extension, season survival after expiry, dual boards, one entry per player, board cap, admin constructor.
