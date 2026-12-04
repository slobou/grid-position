# F1 Lights Out

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Reaction-start Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet. Pick a team, watch the five red lights, launch on lights-out, and your reaction time against a seeded grid decides who wins the drag to the line. No steering or driving.

## How to play

1. Connect a Testnet wallet (or use Practice / Start race offline).
2. Pick a real F1 team livery (educational branding).
3. **Start race** — on-chain `start_race(team)` stores seed + team with a short temporary TTL.
4. Five red lights come on one by one, then a random hold, then **lights out**.
5. Press **Space**, click, or tap as soon as the lights go out. The reaction timer shows live ms.
6. A short animated drag race shows the grid racing to the finish.
7. Results: positions, reaction times, F1 points, and a transaction link.
8. Check **Fastest Starts** on the home page — the global on-chain leaderboard (no wallet needed to view).

### Jump starts & impossible times

- Pressing before lights-out is a **jump start** (`reaction_ms = 0`) — you rank last and are **not** written to the leaderboard.
- Reactions under **100 ms** are rejected as impossible on-chain.

### Active race stuck?

**Resume** the lights sequence or **Abandon** the race. Finished, abandoned, or TTL-expired races never block a new start.

## TTL design

| Storage | What | Threshold | Extend to |
|---------|------|-----------|-----------|
| Temporary | Active race (seed + team) | 120 ledgers | 300 ledgers |
| Persistent | Season board + global wins | 17,280 ledgers | 518,400 ledgers |
| Persistent | **Global leaderboard** | 34,560 ledgers | 1,036,800 ledgers |

The leaderboard gets the **longest** TTL because it is shared, long-lived state for every visitor — not a per-session race. It is extended on every write (`submit_reaction`) and on every read (`leaderboard` / `bump_leaderboard`). Active races stay short so a stuck session cannot lock you out.

## Contract (Testnet)

- **ID:** `CAIUGVTI6PXRMI62YIFTN7XVN7AU2J25NC2CPLVXCNZNBBSO66DZBWYM`
- Explorer: https://stellar.expert/explorer/testnet/contract/CAIUGVTI6PXRMI62YIFTN7XVN7AU2J25NC2CPLVXCNZNBBSO66DZBWYM
- Methods: `start_race`, `abandon_race`, `submit_reaction`, `get_race`, `get_season`, `global_wins`, `leaderboard`, `bump_leaderboard`

`submit_reaction(ms)` derives rival times from the seed, ranks the grid, awards F1 points (25…1), writes season stats, and updates the global top-10 board (one entry per player, best valid reaction only).

## Tests

```bash
cargo test
```

Covers ranking, jump start → last, impossible reaction, abandon, season TTL, leaderboard ordering, one entry per player, jump exclusion, and board cap.
