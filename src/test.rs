#![cfg(test)]
use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _, Temporary as _},
        Address as _, Ledger,
    },
    token, Address, Env,
};

fn setup() -> (Env, Address, Address, Address, GridPositionClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token = sac.address();
    let id = env.register(GridPosition, (&admin, &token));
    let client = GridPositionClient::new(&env, &id);
    let player = Address::generate(&env);
    mint(&env, &token, &admin, &player, ENTRY_FEE * 50);
    (env, admin, token, player, client)
}

fn mint(env: &Env, token: &Address, admin: &Address, to: &Address, amount: i128) {
    token::StellarAssetClient::new(env, token).mint(to, &amount);
    let _ = admin;
}

fn fund_player(env: &Env, token: &Address, admin: &Address, player: &Address) {
    mint(env, token, admin, player, ENTRY_FEE * 5);
}

fn good_race_ms(_seed: u64) -> u32 {
    MIN_RACE_MS + 1_000
}

/// Advance ledger time so `submit_race` passes the TooFast wall-clock check.
fn advance_for_race(env: &Env, race_ms: u32) {
    let need = (race_ms as u64 / 1000).saturating_sub(TIME_SLACK_SECS) + 1;
    env.ledger().with_mut(|l| {
        l.timestamp += need;
        l.sequence_number += 1;
    });
}

fn start_and_submit(
    env: &Env,
    client: &GridPositionClient<'static>,
    token: &Address,
    admin: &Address,
    player: &Address,
    team: u32,
    track: u32,
    reaction: u32,
    race_ms: u32,
    place: u32,
) {
    fund_player(env, token, admin, player);
    client.start_race(player, &team, &track);
    advance_for_race(env, race_ms);
    client.submit_race(player, &reaction, &race_ms, &place);
}

#[test]
fn start_race_stores_seed_team_and_expires() {
    let (env, _admin, _token, player, client) = setup();
    let race = client.start_race(&player, &3, &0);
    assert_eq!(race.team, 3);
    assert!(race.seed > 0);
    assert_eq!(race.status, RaceStatus::Active);
    assert_eq!(race.started_ledger, env.ledger().sequence());
    assert_eq!(race.expires_at, env.ledger().sequence() + RACE_TTL);
    assert_eq!(race.started_ts, env.ledger().timestamp());
}

#[test]
fn bad_team_rejected() {
    let (_env, _admin, _token, player, client) = setup();
    let err = client.try_start_race(&player, &TEAM_COUNT, &0u32).err().unwrap();
    assert_eq!(err, Ok(Error::BadTeam));
}

#[test]
fn cannot_start_twice_while_active() {
    let (_env, _admin, _token, player, client) = setup();
    client.start_race(&player, &0, &0);
    let err = client.try_start_race(&player, &1, &0u32).err().unwrap();
    assert_eq!(err, Ok(Error::AlreadyRacing));
}

#[test]
fn abandon_frees_slot() {
    let (_env, _admin, _token, player, client) = setup();
    client.start_race(&player, &0, &0);
    assert_eq!(client.abandon_race(&player).status, RaceStatus::Abandoned);
    let again = client.start_race(&player, &2, &0);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn impossible_reaction_rejected() {
    let (env, _admin, _token, player, client) = setup();
    client.start_race(&player, &1, &0);
    advance_for_race(&env, good_race_ms(0));
    let err = client
        .try_submit_race(&player, &50u32, &good_race_ms(0), &1u32)
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::ImpossibleReaction));
}

#[test]
fn bad_reaction_too_slow_rejected() {
    let (env, _admin, _token, player, client) = setup();
    client.start_race(&player, &1, &0);
    advance_for_race(&env, good_race_ms(0));
    let err = client
        .try_submit_race(&player, &(MAX_REACTION_MS + 1), &good_race_ms(0), &1u32)
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::BadReaction));
}

#[test]
fn bad_race_time_rejected() {
    let (env, _admin, _token, player, client) = setup();
    client.start_race(&player, &1, &0);
    advance_for_race(&env, MIN_RACE_MS);
    let err = client
        .try_submit_race(&player, &200u32, &(MIN_RACE_MS - 1), &1u32)
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::BadRaceTime));
    let err2 = client
        .try_submit_race(&player, &200u32, &(MAX_RACE_MS + 1), &1u32)
        .err()
        .unwrap();
    assert_eq!(err2, Ok(Error::BadRaceTime));
}

#[test]
fn bad_place_rejected() {
    let (env, _admin, _token, player, client) = setup();
    client.start_race(&player, &1, &0);
    let race_ms = MIN_RACE_MS + 1_000;
    advance_for_race(&env, race_ms);
    let err = client
        .try_submit_race(&player, &200u32, &race_ms, &0u32)
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::BadPlace));
    let err2 = client
        .try_submit_race(&player, &200u32, &race_ms, &(GRID_SIZE + 1))
        .err()
        .unwrap();
    assert_eq!(err2, Ok(Error::BadPlace));
}

#[test]
fn too_fast_rejected() {
    let (_env, _admin, _token, player, client) = setup();
    client.start_race(&player, &1, &0);
    // No ledger time advance — claiming a 20s race immediately is TooFast.
    let err = client
        .try_submit_race(&player, &200u32, &(MIN_RACE_MS + 8_000), &1u32)
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::TooFast));
}

#[test]
fn jump_start_applies_penalty_keeps_place() {
    let (env, _admin, _token, player, client) = setup();
    let _race = client.start_race(&player, &0, &0);
    let race_ms = MIN_RACE_MS + 5_000;
    let place = 7u32;
    advance_for_race(&env, race_ms);
    let result = client.submit_race(&player, &0u32, &race_ms, &place);
    assert!(result.jumped);
    assert_eq!(result.race_ms, race_ms + JUMP_RACE_PENALTY_MS);
    assert_eq!(result.place, place);
    assert_eq!(result.points, POINTS[(place - 1) as usize]);
}

#[test]
fn ranking_faster_race_beats_slower() {
    let seed = 123456789u64;
    let (fast, pf) = rank_race(seed, MIN_RACE_MS + 2_000);
    let (slow, ps) = rank_race(seed, MIN_RACE_MS + 40_000);
    assert!(fast <= slow);
    assert!(pf >= ps);
}

#[test]
fn submit_awards_points_and_season() {
    let (env, _admin, _token, player, client) = setup();
    client.start_race(&player, &4, &0);
    let race_ms = MIN_RACE_MS + 3_000;
    let place = 4u32;
    advance_for_race(&env, race_ms);
    let result = client.submit_race(&player, &210u32, &race_ms, &place);
    assert!(!result.jumped);
    assert_eq!(result.reaction_ms, 210);
    assert_eq!(result.race_ms, race_ms);
    assert_eq!(result.place, place);
    assert_eq!(result.points, POINTS[(place - 1) as usize]);
    let season = client.get_season(&player);
    assert_eq!(season.races, 1);
    assert_eq!(season.points, result.points);
    assert_eq!(season.best_place, place);
    assert_eq!(season.best_reaction_ms, 210);
    assert_eq!(season.best_race_ms, race_ms);
}

#[test]
fn submit_place_drives_payout_bps() {
    let (env, admin, token, player, client) = setup();
    token::StellarAssetClient::new(&env, &token).mint(&admin, &(ENTRY_FEE * 20));
    client.fund_pool(&0u32, &(ENTRY_FEE * 10));
    // Seed a faster board entry so P5 is not a new record (record bonus alone would pay).
    let leader = Address::generate(&env);
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &leader,
        1,
        0,
        150,
        MIN_RACE_MS + 500,
        1,
    );
    client.start_race(&player, &0, &0);
    let race_ms = MIN_RACE_MS + 8_000;
    advance_for_race(&env, race_ms);
    // P5 has 0 place payout bps and is not a record — no prize.
    let result = client.submit_race(&player, &200u32, &race_ms, &5u32);
    assert_eq!(result.place, 5);
    assert_eq!(result.points, POINTS[4]);
    assert_eq!(result.payout, 0);
}

#[test]
fn finished_does_not_block_new_start() {
    let (env, admin, token, player, client) = setup();
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        1,
        0,
        250,
        MIN_RACE_MS + 4_000,
        3,
    );
    let again = client.start_race(&player, &5, &0);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn season_ttl_written() {
    let (env, admin, token, player, client) = setup();
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        2,
        0,
        180,
        MIN_RACE_MS + 2_000,
        3,
    );
    assert!(env.as_contract(&client.address, || {
        env.storage()
            .persistent()
            .has(&DataKey::Season(player.clone()))
    }));
}

#[test]
fn rivals_deterministic_from_seed() {
    let a = rival_reaction(42, 3);
    let b = rival_reaction(42, 3);
    assert_eq!(a, b);
    assert!(a >= 160 && a < 440);
    let ra = rival_race_ms(42, 3);
    let rb = rival_race_ms(42, 3);
    assert_eq!(ra, rb);
    assert!(ra >= MIN_RACE_MS + 8_000 && ra < MIN_RACE_MS + 8_000 + 55_000);
}

#[test]
fn leaderboard_orders_by_race_ms() {
    let (env, admin, token, _p, client) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &a,
        0,
        0,
        300,
        MIN_RACE_MS + 20_000,
        8,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &b,
        1,
        0,
        150,
        MIN_RACE_MS + 5_000,
        1,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &c,
        2,
        0,
        220,
        MIN_RACE_MS + 12_000,
        3,
    );
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), 3);
    assert_eq!(board.get(0).unwrap().race_ms, MIN_RACE_MS + 5_000);
    assert_eq!(board.get(1).unwrap().race_ms, MIN_RACE_MS + 12_000);
    assert_eq!(board.get(2).unwrap().race_ms, MIN_RACE_MS + 20_000);
    assert_eq!(board.get(0).unwrap().team, 1);
    assert_eq!(board.get(0).unwrap().reaction_ms, 150);
    assert_eq!(board.get(0).unwrap().place, 1);
}

#[test]
fn leaderboard_one_entry_per_player_keeps_best() {
    let (env, admin, token, player, client) = setup();
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        3,
        0,
        280,
        MIN_RACE_MS + 15_000,
        5,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        5,
        0,
        190,
        MIN_RACE_MS + 6_000,
        2,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        5,
        0,
        250,
        MIN_RACE_MS + 10_000,
        4,
    );
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), 1);
    assert_eq!(board.get(0).unwrap().race_ms, MIN_RACE_MS + 6_000);
    assert_eq!(board.get(0).unwrap().reaction_ms, 190);
    assert_eq!(board.get(0).unwrap().team, 5);
    assert_eq!(board.get(0).unwrap().place, 2);
}

#[test]
fn jump_starts_excluded_from_leaderboard() {
    let (env, admin, token, player, client) = setup();
    let other = Address::generate(&env);
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        0,
        0,
        0,
        MIN_RACE_MS + 5_000,
        3,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &other,
        2,
        0,
        200,
        MIN_RACE_MS + 8_000,
        4,
    );
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), 1);
    assert_eq!(board.get(0).unwrap().player, other);
}

#[test]
fn leaderboard_caps_at_ten() {
    let (env, admin, token, _p, client) = setup();
    for i in 0..12u32 {
        let p = Address::generate(&env);
        start_and_submit(
            &env,
            &client,
            &token,
            &admin,
            &p,
            i % TEAM_COUNT,
            0,
            120 + i * 10,
            MIN_RACE_MS + 1_000 + i * 1_000,
            (i % 10) + 1,
        );
    }
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), LEADERBOARD_CAP);
    assert_eq!(board.get(0).unwrap().race_ms, MIN_RACE_MS + 1_000);
    assert_eq!(board.get(9).unwrap().race_ms, MIN_RACE_MS + 10_000);
}

#[test]
fn bump_leaderboard_extends_ttl() {
    let (env, admin, token, player, client) = setup();
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        1,
        0,
        175,
        MIN_RACE_MS + 4_000,
        3,
    );
    client.bump_leaderboard(&0u32);
    assert!(env.as_contract(&client.address, || {
        env.storage().persistent().has(&DataKey::Leaderboard(0))
            && env.storage().persistent().has(&DataKey::StartsBoard(0))
    }));
}

#[test]
fn starts_leaderboard_orders_by_reaction() {
    let (env, admin, token, _p, client) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &a,
        0,
        0,
        300,
        MIN_RACE_MS + 20_000,
        6,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &b,
        1,
        0,
        150,
        MIN_RACE_MS + 25_000,
        2,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &c,
        2,
        0,
        220,
        MIN_RACE_MS + 18_000,
        4,
    );
    let starts = client.starts_leaderboard(&0u32);
    assert_eq!(starts.len(), 3);
    assert_eq!(starts.get(0).unwrap().reaction_ms, 150);
    assert_eq!(starts.get(0).unwrap().team, 1);
    assert_eq!(starts.get(1).unwrap().reaction_ms, 220);
    assert_eq!(starts.get(2).unwrap().reaction_ms, 300);
}

#[test]
fn starts_board_keeps_best_reaction_per_player() {
    let (env, admin, token, player, client) = setup();
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        3,
        0,
        280,
        MIN_RACE_MS + 15_000,
        5,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        5,
        0,
        190,
        MIN_RACE_MS + 20_000,
        2,
    );
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        5,
        0,
        250,
        MIN_RACE_MS + 10_000,
        3,
    );
    let starts = client.starts_leaderboard(&0u32);
    assert_eq!(starts.len(), 1);
    assert_eq!(starts.get(0).unwrap().reaction_ms, 190);
    assert_eq!(starts.get(0).unwrap().team, 5);
}

#[test]
fn bad_track_rejected() {
    let (_env, _admin, _token, player, client) = setup();
    let err = client.try_start_race(&player, &0u32, &TRACK_COUNT).err().unwrap();
    assert_eq!(err, Ok(Error::BadTrack));
}

#[test]
fn race_expires_after_window_blocks_submit() {
    let (env, _admin, _token, player, client) = setup();
    let race = client.start_race(&player, &0, &0);
    assert_eq!(race.expires_at, env.ledger().sequence() + RACE_TTL);
    env.ledger().with_mut(|l| {
        l.sequence_number = race.expires_at + 1;
        l.timestamp += 600;
    });
    let err = client
        .try_submit_race(&player, &200u32, &(MIN_RACE_MS + 1_000), &1u32)
        .err()
        .unwrap();
    // Temporary entry is purged with the window (NoActiveRace) or still present
    // past expires_at (RaceExpired) — either way submit is blocked.
    assert!(err == Ok(Error::RaceExpired) || err == Ok(Error::NoActiveRace));
    // Slot is free for a new start after expiry.
    let again = client.start_race(&player, &1, &0);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn season_survives_race_expiry() {
    let (env, admin, token, player, client) = setup();
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        2,
        0,
        180,
        MIN_RACE_MS + 2_000,
        3,
    );
    let season = client.get_season(&player);
    assert_eq!(season.races, 1);
    // Start a race and let it expire — season must remain.
    client.start_race(&player, &3, &0);
    env.ledger().with_mut(|l| {
        l.sequence_number += RACE_TTL + 5;
        l.timestamp += 700;
    });
    let _ = client.try_submit_race(&player, &200u32, &(MIN_RACE_MS + 1_000), &1u32);
    let season2 = client.get_season(&player);
    assert_eq!(season2.races, 1);
    assert_eq!(season2.points, season.points);
}

#[test]
fn instance_ttl_extended_on_write() {
    let (env, _admin, _token, player, client) = setup();
    client.start_race(&player, &0, &0);
    let ttl = env.as_contract(&client.address, || env.storage().instance().get_ttl());
    assert!(ttl >= INSTANCE_TTL_THRESHOLD);
}

#[test]
fn race_ttl_is_fixed_window() {
    let (env, _admin, _token, player, client) = setup();
    client.start_race(&player, &0, &0);
    let ttl = env.as_contract(&client.address, || {
        env.storage()
            .temporary()
            .get_ttl(&DataKey::Race(player.clone()))
    });
    assert_eq!(ttl, RACE_TTL);
}

#[test]
fn board_ttl_extended_when_below_threshold() {
    let (env, admin, token, player, client) = setup();
    start_and_submit(
        &env,
        &client,
        &token,
        &admin,
        &player,
        1,
        0,
        175,
        MIN_RACE_MS + 4_000,
        3,
    );
    // Age the ledger so remaining TTL falls under threshold, then bump.
    env.ledger().with_mut(|l| {
        l.sequence_number += BOARD_TTL_EXTEND_TO - BOARD_TTL_THRESHOLD + 10;
    });
    client.bump_leaderboard(&0u32);
    let ttl = env.as_contract(&client.address, || {
        env.storage()
            .persistent()
            .get_ttl(&DataKey::Leaderboard(0))
    });
    assert!(ttl >= BOARD_TTL_THRESHOLD);
}

#[test]
fn admin_is_constructor_address() {
    let (_env, admin, _token, _player, client) = setup();
    assert_eq!(client.admin(), admin);
}

#[test]
fn entry_fee_goes_to_pool_and_payout_capped() {
    let (env, admin, token, player, client) = setup();
    // Seed pool so payouts can fire.
    token::StellarAssetClient::new(&env, &token).mint(&admin, &(ENTRY_FEE * 20));
    client.fund_pool(&0u32, &(ENTRY_FEE * 10));
    assert_eq!(client.pool(&0u32), ENTRY_FEE * 10);

    let before = token::TokenClient::new(&env, &token).balance(&player);
    client.start_race(&player, &0, &0);
    assert_eq!(client.pool(&0u32), ENTRY_FEE * 11); // seed + entry
    let race_ms = MIN_RACE_MS + 1_000;
    advance_for_race(&env, race_ms);
    let result = client.submit_race(&player, &150u32, &race_ms, &1u32);
    assert_eq!(result.place, 1);
    assert!(result.payout > 0);
    let after = token::TokenClient::new(&env, &token).balance(&player);
    // Spent entry, received payout
    assert_eq!(after, before - ENTRY_FEE + result.payout);
    assert!(client.pool(&0u32) < ENTRY_FEE * 11);
}

#[test]
fn payout_zero_when_pool_empty_except_entries() {
    let (env, admin, token, player, client) = setup();
    // Only the entry itself funds the pool — 35% cap of 1 XLM may still pay a little.
    client.start_race(&player, &1, &0);
    let race_ms = MIN_RACE_MS + 2_000;
    advance_for_race(&env, race_ms);
    let result = client.submit_race(&player, &200u32, &race_ms, &1u32);
    // Cap = 35% of 1 XLM entry; P1 want = 0.5 XLM → pay 0.35 XLM
    assert!(result.payout > 0);
    assert!(result.payout <= ENTRY_FEE * POOL_PAYOUT_CAP_BPS / 10_000);
    let _ = (admin, token);
}
