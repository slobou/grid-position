# Grid Position

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Top-down Formula 1 race for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet.

Pick a team, wait for the **start lights**, race a winding karting-style circuit, and your **finishing place** is the result (P1 wins, F1 points).

## Play

1. Open the Vercel app and connect a **Testnet** Stellar wallet (Friendbot if needed).
2. Choose a team (Ferrari, Mercedes, Red Bull, McLaren, and more).
3. **Start race** — `start_race` stores seed + team with a **short temporary TTL**.
4. **Start lights:** five red lights come on one by one, then go out after a random delay. Launch on lights-out (Accel / up arrow). Reaction time is shown (for example "Reaccion 0.231 s"). Jump start applies a place penalty.
5. Drive the canvas circuit: hairpins, S-bends, chicane, kerbs, tire barriers, grass scrub. Overtake AI.
6. **Submit race** — contract replays reaction + ticks, ranks the grid, rejects impossible reactions under 0.100 s (unless jump start = 0), applies jump penalty, writes **season points** (long persistent TTL).

### Stuck on "already have an active race"?

- The lobby shows **Resume race** or **Abandon race**.
- `abandon_race` marks the race Abandoned so you can start fresh.
- Finished / abandoned races never block a new start.
- Active races also **expire on their own** via short temporary TTL if you walk away.

### Controls

| Action | Desktop | Mobile |
|--------|---------|--------|
| Steer | arrows / A D | Steer buttons |
| Accelerate / launch | up / W | Accel |
| Brake | down / S | Brake |

## Why two TTLs

| Data | Storage | TTL | Why |
|------|---------|-----|-----|
| Active race (seed, team, status) | Temporary | Short | Cheap; unfinished races evaporate |
| Season board (points, wins, best place) | Persistent | Long | Championship memory |

`checkpoint` extends the active race TTL. Abandon frees the slot without waiting.

## Contract (Testnet)

- **ID:** `CCAKLTBHE7EPZQTVSRM4JUE25TNMYQVJJH3S7P5BLBG2ZFUOQUSRYNGS`
- Explorer: https://stellar.expert/explorer/testnet/contract/CCAKLTBHE7EPZQTVSRM4JUE25TNMYQVJJH3S7P5BLBG2ZFUOQUSRYNGS
- Methods: `start_race`, `abandon_race`, `checkpoint`, `submit_race`, `get_race`, `get_season`, `global_wins`
- Input log: reaction_ms first, then drive ticks. reaction_ms 0 = jump start; 1-99 rejected as impossible
- Points: 25, 18, 15, 12, 10, 8, 6, 4, 2, 1

## Develop

```bash
export DEVELOPER_DIR=/Library/Developer/CommandLineTools
cargo test
stellar contract build
cd frontend && npm i && npm run dev
```

## Tests

`cargo test` covers abandon frees slot, finished does not block, reaction validation, jump penalty, deterministic replay, place/points, season TTL, and checkpoint.
