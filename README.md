# Grid Position

**Live:** https://grid-position-six.vercel.app  
**Repo:** https://github.com/slobou/grid-position  

Top-down Formula 1 for Oppia **Pura Vida Arcade** on Stellar Soroban Testnet.

## Play

1. Connect Testnet wallet (or **Practice offline**).
2. Pick a team → Start race (seed + short TTL).
3. Start lights → launch on lights-out.
4. Drive with throttle/coast/brake and steering. Laps only count after ordered **sector checkpoints** with a minimum lap time — no start/finish hopping.
5. Submit race — contract replays the same fixed-step physics; rejects impossible pace/reaction.

### Controls

Steer A/D · Accel W (hold) · Coast = release Accel · Brake S

### Active race stuck?

Resume or Abandon. Finished / abandoned / expired never block a new start.

## Physics

Shared integer sim (, , , ) plus **4 sectors/lap** and  /  so a real 2-lap race takes roughly a minute or more.

## Contract (Testnet)

- **ID:** 
- Explorer: https://stellar.expert/explorer/testnet/contract/CBTPZEHX2UYKXZY5GQMNC6ZIWPCJKI7ZVW5DVVO323NYRXZ3W7LCYJCH
- Methods: start_race, abandon_race, checkpoint, submit_race, get_race, get_season, global_wins

## Tests


running 13 tests
test test::pack_unpack_roundtrip ... ok
test test::helpers_expose_constants ... ok
test test::impossible_reaction_rejected ... ok
test test::min_lap_time_blocks_line_hopping ... ok
test test::checkpoint_extends_active_race ... ok
test test::coast_slows_vs_throttle ... ok
test test::start_race_stores_seed_and_team ... ok
test test::short_eleven_second_style_run_rejected ... ok
test test::abandon_race_frees_slot_for_new_start ... ok
test test::same_seed_and_inputs_are_deterministic ... ok
test test::incomplete_laps_rejected_even_with_many_ticks ... ok
test test::finished_race_does_not_block_new_start ... ok
test test::valid_race_needs_min_ticks_and_laps ... ok

test result: ok. 13 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.52s — short 11s-style runs rejected, incomplete laps rejected, valid checkpointed races accepted, coast vs throttle, determinism.
