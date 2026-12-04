# F1 Lights Out

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Reaction-start Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet. Pick a team, watch the five red lights, launch on lights-out, and your reaction time against a seeded grid decides who wins the drag to the line. No steering or driving.

## How to play

1. Connect a Testnet wallet (or use Practice offline).
2. Pick a real F1 team livery (educational branding).
3. **Start race** — on-chain `start_race(team)` stores seed + team with a short temporary TTL.
4. Five red lights come on one by one, then a random hold, then **lights out**.
5. Press **Space**, click, or tap as soon as the lights go out.
6. A short animated drag race (about 3–5 s) shows the grid racing to the finish.
7. Results: positions, reaction times, F1 points, and a transaction link.

### Jump starts & impossible times

- Pressing before lights-out is a **jump start** (`reaction_ms = 0`) — you rank last.
- Reactions under **100 ms** are rejected as impossible on-chain.

### Active race stuck?

**Resume** the lights sequence or **Abandon** the race. Finished, abandoned, or TTL-expired races never block a new start.

## TTL design

| Storage | What | Threshold | Extend to |
|---------|------|-----------|-----------|
| Temporary | Active race (seed + team) | 120 ledgers | 300 ledgers |
| Persistent | Season board + global wins | 17,280 ledgers | 518,400 ledgers |

Season stats extend on every finish. Active races expire quickly so a stuck session cannot lock you out.

## Contract (Testnet)

- **ID:** `CBLZ3YU7SZBZU2LTVZLEX2MC2ZJAQPU5TD72I63MGR43KLCFXSTQJPCU`
- Explorer: https://stellar.expert/explorer/testnet/contract/CBLZ3YU7SZBZU2LTVZLEX2MC2ZJAQPU5TD72I63MGR43KLCFXSTQJPCU
- Methods: `start_race`, `abandon_race`, `submit_reaction`, `get_race`, `get_season`, `global_wins`

`submit_reaction(ms)` derives rival reaction times from the race seed, ranks the grid, awards F1 points (25…1), and writes season stats.

## Tests

```bash
cargo test
```

Covers ranking, jump start → last, impossible reaction (&lt;100 ms), bad/slow reaction, abandon frees the slot, season TTL, and deterministic rivals.
