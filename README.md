# F1 Lights Out

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet. Pick a team, nail the five-light start, then race on-grid lights-out on a chosen circuit (Monza/Silverstone/Interlagos/Monaco/Suzuka homage) with follow-cam + minimap. Reaction time boosts your launch; your live finishing place and race time go on-chain and fill the board.

## How to play

1. Connect a Testnet wallet (or use Practice / Start race offline).
2. Pick a real F1 team livery (educational branding).
3. **Start race** — pays **1 Testnet XLM** entry into the per-track prize pool via the native SAC, and stores seed + team + `expires_at` in a **fixed temporary window** (~10 min / 120 ledgers). The HUD shows the countdown.
4. Five red lights come on one by one, then a random hold, then **lights out**.
5. Press **Space**, click, or tap as soon as the lights go out (live reaction timer).
6. **Drive** with **WASD / arrow keys** for three laps (camera follows your car; minimap top-right). Full 10-car grid. You start at the **back**. Finish and submit **before the on-chain window expires**.
7. Results: live-sim classification tower, reaction, race time, F1 points (25…1), optional XLM payout, and a transaction link.
8. Check **Fastest Starts** and **Fastest Races** per track on the home page.

### Honesty: what the chain trusts

The browser sim is the race of record. When you finish, the client builds a classification from each car’s actual finish time (or a projected time if they have not finished yet), then submits:

- **`reaction_ms`, `race_ms`, and `place` are client-reported.** The contract sanity-checks bounds (reaction ≥ 100 ms or jump=0; race 12–240s; place 1..=10), **TooFast** vs ledger timestamp since `start_race`, and the fixed race TTL window. It does **not** re-simulate the pack.
- **Tower / points / payouts** all use that submitted `place` (F1 points 25…1; prize bps by place + optional record bonus). The results tower is the live field, not a seed-ranked rival board.
- Jump starts add **+2s** to race time on-chain. Leaderboards exclude jumps.
- **Retire (DNF)** classifies you last with no time, no points, and no prize. On-chain it only calls `abandon_race` (entry stays in the pool; nothing is written to the boards).

### Prize pool (Testnet XLM)

| Piece | Detail |
|-------|--------|
| Token | Native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Entry | 1 XLM (`10_000_000` stroops) on every `start_race` → `Pool(track)` |
| Payouts | P1 0.50 / P2 0.30 / P3 0.15 XLM (as fractions of entry), +0.10 XLM new #1 record bonus |
| Cap | Total payout ≤ **35% of that track’s pool** and ≤ pool balance (safe math) |
| Admin | `fund_pool(track, amount)` seeds the pool; `upgrade` keeps state |
| Abandon | Entry stays in the pool (no refund) |

### Audio

- **Mute** toggles SFX, geared engine, and original broadcast-pulse BGM (not the F1 theme).

### Jump starts & anti-cheat

- Jump = `reaction_ms = 0` → +2s race penalty, excluded from boards.
- Impossible reactions (&lt;100 ms) rejected.
- `TooFast` if ledger time since start cannot cover claimed `race_ms` (2s slack).

## How we use TTL (and why)

| Storage | What | TTL | When extended | Why |
|---------|------|-----|---------------|-----|
| **Temporary** | Active `Race` | Fixed **120 ledgers** | Never renewed | Hard submit deadline |
| **Instance** | Admin, Token, GlobalWins, Pools | ~29 d / ~30 d | Every write | Keep contract alive |
| **Persistent** | Season | 1 d / 30 d | `submit_race` | Season stats |
| **Persistent** | Boards | 2 d / 60 d | submit / start touch / `bump_leaderboard` | Shared boards |

**Reads do not bump TTL** (simulations don’t commit). Use `bump_leaderboard` or any write.

## Contract (Testnet)

- **ID:** `CBYTTAHDZEVL4CX4YEQDDT3EXM3VQPBEKAZH3EG2ROLRL5R7AJA43FTA`
- Explorer: https://stellar.expert/explorer/testnet/contract/CBYTTAHDZEVL4CX4YEQDDT3EXM3VQPBEKAZH3EG2ROLRL5R7AJA43FTA
- Methods: `start_race`, `abandon_race`, `submit_race`, `get_race`, `get_season`, `global_wins`, `leaderboard`, `starts_leaderboard`, `bump_leaderboard`, `pool`, `entry_fee`, `fund_pool`, `admin`, `token`, `upgrade`

## Tests

```bash
cargo test
```

32+ tests including TTL, TooFast, BadPlace, expiry, sim place → points/payout, and prize-pool entry/payout cap.
