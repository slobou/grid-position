# Grid Position

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Top-down Formula-style race for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet.

Pick an original scuderia, race a 10-car grid on a 2D circuit, and your **finishing place** is the result (P1 wins, F1-like points).

## Play

1. Open the Vercel app and connect a **Testnet** Stellar wallet.
2. Fund with Friendbot if needed.
3. Choose a scuderia (invented teams — no trademarked F1 liveries).
4. **Start race** — `start_race` stores a ledger seed + team with a **short temporary TTL**.
5. Drive the canvas race (no button maze): steer, accel, brake, overtake AI.
6. After the checkered flag, **Submit race** — the contract replays your input log, ranks the grid, rejects impossible runs, and writes **season points** with a **long persistent TTL**.

### Controls

| Action | Desktop | Mobile |
|--------|---------|--------|
| Steer left / right | ← → or A / D | Steer buttons |
| Accelerate | ↑ or W | Accel |
| Brake | ↓ or S | Brake |
| Coast | release keys | release |

Stay off the outer kerbs/grass — edge lanes scrub speed. Camera follows your car; HUD shows place, lap, and mini standings.

## Why two TTLs

| Data | Storage | TTL | Why |
|------|---------|-----|-----|
| Active race (seed, team, status) | Temporary | Short (~minutes of ledgers) | Cheap; unfinished races evaporate |
| Season board (points, wins, best place) | Persistent | Long | Championship memory across sessions |

Call **Extend TTL** mid-race if you pause — `checkpoint` bumps the temporary entry.

## Contract (Testnet)

- **ID:** `CBD5SYCGXW5CNMQ6XDFYCD5RNMXE54CRTN3KNBMURI6PI6MLQ3CCUUGR`
- Explorer: https://stellar.expert/explorer/testnet/contract/CBD5SYCGXW5CNMQ6XDFYCD5RNMXE54CRTN3KNBMURI6PI6MLQ3CCUUGR
- Methods: `start_race`, `checkpoint`, `submit_race`, `get_race`, `get_season`, `global_wins`
- Replay: deterministic AI from seed; player inputs `0..4` per tick (left, right, accel, brake, coast)
- Points: `25, 18, 15, 12, 10, 8, 6, 4, 2, 1` for P1–P10

## Develop

```bash
# Contract
export DEVELOPER_DIR=/Library/Developer/CommandLineTools
cargo test
stellar contract build

# Frontend
cd frontend && npm i && npm run dev
```

## Tests

`cargo test` covers seed storage, bad team/input, tick caps, deterministic replay, place/points scoring, season write, and checkpoint.

## Deploy notes

```bash
stellar contract deploy --wasm target/wasm32v1-none/release/grid_position.wasm \
  --source bosque --network testnet --alias grid-position
```

Set `NEXT_PUBLIC_CONTRACT_ID` on Vercel to the deployed ID.
