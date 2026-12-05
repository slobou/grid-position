# F1 Lights Out

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet. Pick a team, nail the five-light start, then race on-grid lights-out on a chosen circuit (Monza/Silverstone/Interlagos/Monaco/Suzuka homage) with follow-cam + minimap. Reaction time boosts your launch; race time ranks you against a seeded grid and fills the on-chain board.

## How to play

1. Connect a Testnet wallet (or use Practice / Start race offline).
2. Pick a real F1 team livery (educational branding).
3. **Start race** — on-chain `start_race(team)` stores seed + team with a short temporary TTL.
4. Five red lights come on one by one, then a random hold, then **lights out**.
5. Press **Space**, click, or tap as soon as the lights go out (live reaction timer).
6. **Drive** with **WASD / arrow keys** for three laps (camera follows your car; minimap top-right). Stay on the racing line; grass slows you down. A good reaction gives a short launch boost; a jump start locks controls briefly. You start at the **back of the grid**.
7. Results: place, reaction, race time, F1 points (25…1), and a transaction link.
8. Check **Fastest Starts** (best reaction + team) and **Fastest Races** on the home page — both global on-chain boards (no wallet needed to view). Empty until someone finishes a real run through the UI.

### Audio

- **Mute** toggles all race SFX, the geared engine synth, and the background music.
- Engine and race cues are original WebAudio synths (gear shifts drop RPM; engine stays quiet under the music).
- **Music:** original looping “broadcast pulse” synth (bass / kick / hats / lead) — **not** the official F1 theme or any copyrighted broadcast track. Composed in-code for this project (no third-party sample pack).

### Jump starts & impossible times

- Pressing before lights-out is a **jump start** (`reaction_ms = 0`) — +2s race penalty on-chain, ranks worse, **not** written to the leaderboard.
- Reactions under **100 ms** are rejected as impossible on-chain.
- Race time must be between **12s** and **240s**.

### Active race stuck?

**Resume** the lights sequence or **Abandon** the race. Finished, abandoned, or TTL-expired races never block a new start.

## TTL design

| Storage | What | Threshold | Extend to |
|---------|------|-----------|-----------|
| Temporary | Active race (seed + team) | 120 ledgers | 300 ledgers |
| Persistent | Season board + global wins | 17,280 ledgers | 518,400 ledgers |
| Persistent | **Global leaderboard** | 34,560 ledgers | 1,036,800 ledgers |

The leaderboard gets the **longest** TTL because it is shared, long-lived state for every visitor. It is extended on every write (`submit_race`) and on every read (`leaderboard` / `bump_leaderboard`). Active races stay short so a stuck session cannot lock you out.

## Contract (Testnet)

- **ID:** `CC7E2YFVDNK6J2RHXOGGA2Q5MEDZRAKPZB6UCT2QRG55HUXR5OON7OJX`
- Explorer: https://stellar.expert/explorer/testnet/contract/CC7E2YFVDNK6J2RHXOGGA2Q5MEDZRAKPZB6UCT2QRG55HUXR5OON7OJX
- Methods: `start_race`, `abandon_race`, `submit_race`, `get_race`, `get_season`, `global_wins`, `leaderboard`, `starts_leaderboard`, `bump_leaderboard`

`submit_race(reaction_ms, race_ms)` ranks by race time, awards F1 points, writes season stats, updates **Fastest Races**, and updates **Fastest Starts** (best reaction + team). Jump starts are excluded from both boards.

## Tests

```bash
cargo test
```

Covers ranking by race time, jump penalty, impossible reaction, bad race bounds, abandon, season TTL, race + starts boards, one entry per player, jump exclusion, and board cap (21 tests).
