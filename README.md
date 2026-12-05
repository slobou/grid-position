# F1 Lights Out

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet. Pick a team, nail the five-light start, then drive two laps on a pixel circuit. Reaction time boosts your launch; race time ranks you against a seeded grid and fills the on-chain board.

## How to play

1. Connect a Testnet wallet (or use Practice / Start race offline).
2. Pick a real F1 team livery (educational branding).
3. **Start race** — on-chain `start_race(team)` stores seed + team with a short temporary TTL.
4. Five red lights come on one by one, then a random hold, then **lights out**.
5. Press **Space**, click, or tap as soon as the lights go out (live reaction timer).
6. **Drive** with **WASD / arrow keys** for two laps. Stay on the racing line; grass slows you down. A good reaction gives a short launch boost; a jump start locks controls briefly.
7. Results: place, reaction, race time, F1 points (25…1), and a transaction link.
8. Check **Fastest Races** on the home page — global on-chain leaderboard (no wallet needed to view). Empty until someone finishes a real run through the UI.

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

- **ID:** `CCSV4BQ7653PSRM7CJSUT3FKY422ZUQC2BAFBFV7VCXCFO3NKNWCIBQF`
- Explorer: https://stellar.expert/explorer/testnet/contract/CCSV4BQ7653PSRM7CJSUT3FKY422ZUQC2BAFBFV7VCXCFO3NKNWCIBQF
- Methods: `start_race`, `abandon_race`, `submit_race`, `get_race`, `get_season`, `global_wins`, `leaderboard`, `bump_leaderboard`

`submit_race(reaction_ms, race_ms)` derives rival race times from the seed, ranks the grid by race time, awards F1 points, writes season stats (incl. best reaction + best race), and updates the global top-10 board (one entry per player, best valid race only).

## Tests

```bash
cargo test
```

Covers ranking by race time, jump penalty, impossible reaction, bad race bounds, abandon, season TTL, leaderboard ordering, one entry per player, jump exclusion, and board cap (18 tests).
