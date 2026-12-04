# Grid Position

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Top-down Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet.

Pixel-art circuit, zoomed camera, start lights, controllable handling, place-based scoring.

## Play

1. Connect a **Testnet** wallet (Friendbot if needed).
2. Pick a team livery.
3. **Start race** stores seed + team (short temporary TTL). Or **Practice offline** to try handling without the chain.
4. **Start lights:** five reds, random hold, lights out — launch with Accel. Reaction shown; jump start = penalty.
5. Drive: steer while throttling; **release Accel to coast/slow**; brake for corners; stay off grass/barriers.
6. **Submit race** — contract replays the packed input log with the same fixed-step physics, ranks the grid, writes season points (long TTL).

### Active race stuck?

Resume or **Abandon**. Finished / abandoned / expired (short TTL) never block a new start.

### Controls

| Action | Keys | Notes |
|--------|------|-------|
| Steer | A/D or arrows | Turn rate depends on speed |
| Accel | W / up | Hold to gain speed |
| Coast | release Accel | Car slows (drag) |
| Brake | S / down | Stronger slowdown |

## Physics (shared)

Client and contract use the same integer fixed-step sim: progress `s`, lateral `lat`, heading `hdg`, speed `spd`. Inputs pack steer+throttle per tick. Coast applies drag; grass and barriers scrub/bounce.

## Contract (Testnet)

- **ID:** `CDV45AMJ3TPVP6SG5NXXZP22JXKIPQAX3OIKUT67TXQRWBCRRE6LHZ2H`
- Explorer: https://stellar.expert/explorer/testnet/contract/CDV45AMJ3TPVP6SG5NXXZP22JXKIPQAX3OIKUT67TXQRWBCRRE6LHZ2H
- Methods: start_race, abandon_race, checkpoint, submit_race, get_race, get_season, global_wins

## Develop

```bash
export DEVELOPER_DIR=/Library/Developer/CommandLineTools
cargo test
cd frontend && npm i && npm run dev
```

## Tests

`cargo test` — abandon, finished overwrite, reaction rules, coast vs throttle, jump penalty, deterministic replay, season TTL.
