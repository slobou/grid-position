# Grid Position

Top-down Formula-style race for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet.

Pick an original scuderia, race a 10-car grid on a 2D circuit, and your **finishing place** is the result (P1 wins, F1-like points).

## Play

1. Open the Vercel app and connect a **Testnet** Stellar wallet.
2. Fund with Friendbot if needed.
3. Choose a scuderia (invented teams — no trademarked F1 liveries).
4. **Start race** — `start_race` stores a ledger seed + team with a **short temporary TTL**.
5. Drive the canvas race: steer, accel, brake, overtake AI.
6. After the checkered flag, **Submit race** — the contract replays your input log, ranks the grid, and writes **season points** with a **long persistent TTL**.

### Controls

| Action | Desktop | Mobile |
|--------|---------|--------|
| Steer left / right | ← → or A / D | Steer buttons |
| Accelerate | ↑ or W | Accel |
| Brake | ↓ or S | Brake |
| Coast | release keys | release |

## Why two TTLs

| Data | Storage | TTL | Why |
|------|---------|-----|-----|
| Active race (seed, team, status) | Temporary | Short | Cheap; unfinished races evaporate |
| Season board (points, wins, best place) | Persistent | Long | Championship memory across sessions |

## Develop

```bash
export DEVELOPER_DIR=/Library/Developer/CommandLineTools
cargo test
cd frontend && npm i && npm run dev
```
