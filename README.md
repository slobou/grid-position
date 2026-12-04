# Grid Position

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Top-down Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet.

## Play

1. Connect a Testnet wallet (or use Practice offline).
2. Pick a team, then Start race (seed + short temporary TTL).
3. Start lights: wait for lights out, then Accel.
4. Drive with throttle, coast, brake, and steering. A lap only counts after ordered sector checkpoints with a minimum lap time — no start/finish hopping.
5. Submit race: the contract replays the same fixed-step physics and rejects impossible pace or reaction.

### Controls

| Action | Keys |
|--------|------|
| Steer | A / D or arrows |
| Accel | W / up (hold) |
| Coast | release Accel |
| Brake | S / down |

### Active race stuck?

Resume or Abandon. Finished, abandoned, or TTL-expired races never block a new start.

## Physics

Client and contract share one integer sim (progress, lateral, heading, speed) plus four sectors per lap and minimum lap/race tick gates. A clean 2-lap race takes roughly a minute or more.

## Contract (Testnet)

- **ID:** `CBTPZEHX2UYKXZY5GQMNC6ZIWPCJKI7ZVW5DVVO323NYRXZ3W7LCYJCH`
- Explorer: https://stellar.expert/explorer/testnet/contract/CBTPZEHX2UYKXZY5GQMNC6ZIWPCJKI7ZVW5DVVO323NYRXZ3W7LCYJCH
- Methods: start_race, abandon_race, checkpoint, submit_race, get_race, get_season, global_wins

## Tests

`cargo test` covers short 11s-style runs rejected, incomplete laps rejected, valid checkpointed races accepted, coast vs throttle, and determinism.
