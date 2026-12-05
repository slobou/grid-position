#![cfg(test)]
use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _, Temporary as _},
        Address as _, Ledger,
    },
    Address, Env,
};

fn setup() -> (Env, Address, Address, GridPositionClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(GridPosition, (&admin,));
    let client = GridPositionClient::new(&env, &id);
    let player = Address::generate(&env);
    (env, admin, player, client)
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

fn start_and_submit(env: &Env, client: &GridPositionClient<'static>, player: &Address, team: u32, track: u32, reaction: u32, race_ms: u32) {
    client.start_race(player, &team, &track);
    advance_for_race(env, race_ms);
    client.submit_race(player, &reaction, &race_ms);
}

#[test]
fn start_race_stores_seed_team_and_expires() {
    let (env, _, player, client) = setup();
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
    let (_env, _, player, client) = setup();
    let err = client.try_start_race(&player, &TEAM_COUNT, &0u32).err().unwrap();
    assert_eq!(err, Ok(Error::BadTeam));
}

#[test]
fn cannot_start_twice_while_active() {
    let (_env, _, player, client) = setup();
    client.start_race(&player, &0, &0);
    let err = client.try_start_race(&player, &1, &0u32).err().unwrap();
    assert_eq!(err, Ok(Error::AlreadyRacing));
}

#[test]
fn abandon_frees_slot() {
    let (_env, _, player, client) = setup();
    client.start_race(&player, &0, &0);
    assert_eq!(client.abandon_race(&player).status, RaceStatus::Abandoned);
    let again = client.start_race(&player, &2, &0);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn impossible_reaction_rejected() {
    let (env, _, player, client) = setup();
    client.start_race(&player, &1, &0);
    advance_for_race(&env, good_race_ms(0));
    let err = client
        .try_submit_race(&player, &50u32, &good_race_ms(0))
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::ImpossibleReaction));
}

#[test]
fn bad_reaction_too_slow_rejected() {
    let (env, _, player, client) = setup();
    client.start_race(&player, &1, &0);
    advance_for_race(&env, good_race_ms(0));
    let err = client
        .try_submit_race(&player, &(MAX_REACTION_MS + 1), &good_race_ms(0))
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::BadReaction));
}

#[test]
fn bad_race_time_rejected() {
    let (env, _, player, client) = setup();
    client.start_race(&player, &1, &0);
    advance_for_race(&env, MIN_RACE_MS);
    let err = client.try_submit_race(&player, &200u32, &(MIN_RACE_MS - 1)).err().unwrap();
    assert_eq!(err, Ok(Error::BadRaceTime));
    let err2 = client.try_submit_race(&player, &200u32, &(MAX_RACE_MS + 1)).err().unwrap();
    assert_eq!(err2, Ok(Error::BadRaceTime));
}

#[test]
fn too_fast_rejected() {
    let (_env, _, player, client) = setup();
    client.start_race(&player, &1, &0);
    // No ledger time advance — claiming a 20s race immediately is TooFast.
    let err = client
        .try_submit_race(&player, &200u32, &(MIN_RACE_MS + 8_000))
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::TooFast));
}

#[test]
fn jump_start_ranks_worse() {
    let (env, _, player, client) = setup();
    let race = client.start_race(&player, &0, &0);
    let race_ms = MIN_RACE_MS + 5_000;
    let (place_jump, _) = rank_race(race.seed, race_ms + JUMP_RACE_PENALTY_MS);
    let (place_good, _) = rank_race(race.seed, MIN_RACE_MS + 1_000);
    assert!(place_jump >= place_good);
    advance_for_race(&env, race_ms);
    let result = client.submit_race(&player, &0u32, &race_ms);
    assert!(result.jumped);
    assert_eq!(result.race_ms, race_ms + JUMP_RACE_PENALTY_MS);
    assert!(result.place >= 1 && result.place <= GRID_SIZE);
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
    let (env, _, player, client) = setup();
    client.start_race(&player, &4, &0);
    let race_ms = MIN_RACE_MS + 3_000;
    advance_for_race(&env, race_ms);
    let result = client.submit_race(&player, &210u32, &race_ms);
    assert!(!result.jumped);
    assert_eq!(result.reaction_ms, 210);
    assert_eq!(result.race_ms, race_ms);
    assert!(result.place >= 1 && result.place <= GRID_SIZE);
    assert_eq!(result.points, POINTS[(result.place - 1) as usize]);
    let season = client.get_season(&player);
    assert_eq!(season.races, 1);
    assert_eq!(season.points, result.points);
    assert_eq!(season.best_place, result.place);
    assert_eq!(season.best_reaction_ms, 210);
    assert_eq!(season.best_race_ms, race_ms);
}

#[test]
fn finished_does_not_block_new_start() {
    let (env, _, player, client) = setup();
    start_and_submit(&env, &client, &player, 1, 0, 250, MIN_RACE_MS + 4_000);
    let again = client.start_race(&player, &5, &0);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn season_ttl_written() {
    let (env, _, player, client) = setup();
    start_and_submit(&env, &client, &player, 2, 0, 180, MIN_RACE_MS + 2_000);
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
    let (env, _, _, client) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    start_and_submit(&env, &client, &a, 0, 0, 300, MIN_RACE_MS + 20_000);
    start_and_submit(&env, &client, &b, 1, 0, 150, MIN_RACE_MS + 5_000);
    start_and_submit(&env, &client, &c, 2, 0, 220, MIN_RACE_MS + 12_000);
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), 3);
    assert_eq!(board.get(0).unwrap().race_ms, MIN_RACE_MS + 5_000);
    assert_eq!(board.get(1).unwrap().race_ms, MIN_RACE_MS + 12_000);
    assert_eq!(board.get(2).unwrap().race_ms, MIN_RACE_MS + 20_000);
    assert_eq!(board.get(0).unwrap().team, 1);
    assert_eq!(board.get(0).unwrap().reaction_ms, 150);
}

#[test]
fn leaderboard_one_entry_per_player_keeps_best() {
    let (env, _, player, client) = setup();
    start_and_submit(&env, &client, &player, 3, 0, 280, MIN_RACE_MS + 15_000);
    start_and_submit(&env, &client, &player, 5, 0, 190, MIN_RACE_MS + 6_000);
    start_and_submit(&env, &client, &player, 5, 0, 250, MIN_RACE_MS + 10_000);
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), 1);
    assert_eq!(board.get(0).unwrap().race_ms, MIN_RACE_MS + 6_000);
    assert_eq!(board.get(0).unwrap().reaction_ms, 190);
    assert_eq!(board.get(0).unwrap().team, 5);
}

#[test]
fn jump_starts_excluded_from_leaderboard() {
    let (env, _, player, client) = setup();
    let other = Address::generate(&env);
    start_and_submit(&env, &client, &player, 0, 0, 0, MIN_RACE_MS + 5_000);
    start_and_submit(&env, &client, &other, 2, 0, 200, MIN_RACE_MS + 8_000);
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), 1);
    assert_eq!(board.get(0).unwrap().player, other);
}

#[test]
fn leaderboard_caps_at_ten() {
    let (env, _, _, client) = setup();
    for i in 0..12u32 {
        let p = Address::generate(&env);
        start_and_submit(
            &env,
            &client,
            &p,
            i % TEAM_COUNT,
            0,
            120 + i * 10,
            MIN_RACE_MS + 1_000 + i * 1_000,
        );
    }
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), LEADERBOARD_CAP);
    assert_eq!(board.get(0).unwrap().race_ms, MIN_RACE_MS + 1_000);
    assert_eq!(board.get(9).unwrap().race_ms, MIN_RACE_MS + 10_000);
}

#[test]
fn bump_leaderboard_extends_ttl() {
    let (env, _, player, client) = setup();
    start_and_submit(&env, &client, &player, 1, 0, 175, MIN_RACE_MS + 4_000);
    client.bump_leaderboard(&0u32);
    assert!(env.as_contract(&client.address, || {
        env.storage().persistent().has(&DataKey::Leaderboard(0))
            && env.storage().persistent().has(&DataKey::StartsBoard(0))
    }));
}

#[test]
fn starts_leaderboard_orders_by_reaction() {
    let (env, _, _, client) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    start_and_submit(&env, &client, &a, 0, 0, 300, MIN_RACE_MS + 20_000);
    start_and_submit(&env, &client, &b, 1, 0, 150, MIN_RACE_MS + 25_000);
    start_and_submit(&env, &client, &c, 2, 0, 220, MIN_RACE_MS + 18_000);
    let starts = client.starts_leaderboard(&0u32);
    assert_eq!(starts.len(), 3);
    assert_eq!(starts.get(0).unwrap().reaction_ms, 150);
    assert_eq!(starts.get(0).unwrap().team, 1);
    assert_eq!(starts.get(1).unwrap().reaction_ms, 220);
    assert_eq!(starts.get(2).unwrap().reaction_ms, 300);
}

#[test]
fn starts_board_keeps_best_reaction_per_player() {
    let (env, _, player, client) = setup();
    start_and_submit(&env, &client, &player, 3, 0, 280, MIN_RACE_MS + 15_000);
    start_and_submit(&env, &client, &player, 5, 0, 190, MIN_RACE_MS + 20_000);
    start_and_submit(&env, &client, &player, 5, 0, 250, MIN_RACE_MS + 10_000);
    let starts = client.starts_leaderboard(&0u32);
    assert_eq!(starts.len(), 1);
    assert_eq!(starts.get(0).unwrap().reaction_ms, 190);
    assert_eq!(starts.get(0).unwrap().team, 5);
}

#[test]
fn bad_track_rejected() {
    let (_env, _, player, client) = setup();
    let err = client.try_start_race(&player, &0u32, &TRACK_COUNT).err().unwrap();
    assert_eq!(err, Ok(Error::BadTrack));
}

#[test]
fn race_expires_after_window_blocks_submit() {
    let (env, _, player, client) = setup();
    let race = client.start_race(&player, &0, &0);
    assert_eq!(race.expires_at, env.ledger().sequence() + RACE_TTL);
    env.ledger().with_mut(|l| {
        l.sequence_number = race.expires_at + 1;
        l.timestamp += 600;
    });
    let err = client
        .try_submit_race(&player, &200u32, &(MIN_RACE_MS + 1_000))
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
    let (env, _, player, client) = setup();
    start_and_submit(&env, &client, &player, 2, 0, 180, MIN_RACE_MS + 2_000);
    let season = client.get_season(&player);
    assert_eq!(season.races, 1);
    // Start a race and let it expire — season must remain.
    client.start_race(&player, &3, &0);
    env.ledger().with_mut(|l| {
        l.sequence_number += RACE_TTL + 5;
        l.timestamp += 700;
    });
    let _ = client.try_submit_race(&player, &200u32, &(MIN_RACE_MS + 1_000));
    let season2 = client.get_season(&player);
    assert_eq!(season2.races, 1);
    assert_eq!(season2.points, season.points);
}

#[test]
fn instance_ttl_extended_on_write() {
    let (env, _, player, client) = setup();
    client.start_race(&player, &0, &0);
    let ttl = env.as_contract(&client.address, || env.storage().instance().get_ttl());
    assert!(ttl >= INSTANCE_TTL_THRESHOLD);
}

#[test]
fn race_ttl_is_fixed_window() {
    let (env, _, player, client) = setup();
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
    let (env, _, player, client) = setup();
    start_and_submit(&env, &client, &player, 1, 0, 175, MIN_RACE_MS + 4_000);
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
    let (_env, admin, _, client) = setup();
    assert_eq!(client.admin(), admin);
}
