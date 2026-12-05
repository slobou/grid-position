#![cfg(test)]
use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env};

fn setup() -> (Env, Address, GridPositionClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(GridPosition, ());
    let client = GridPositionClient::new(&env, &id);
    let player = Address::generate(&env);
    (env, player, client)
}

fn good_race_ms(seed: u64) -> u32 {
    // Beat most rivals: pick below the minimum rival floor.
    let _ = seed;
    MIN_RACE_MS + 1_000
}

#[test]
fn start_race_stores_seed_and_team() {
    let (env, player, client) = setup();
    let race = client.start_race(&player, &3, &0);
    assert_eq!(race.team, 3);
    assert!(race.seed > 0);
    assert_eq!(race.status, RaceStatus::Active);
    assert_eq!(race.started_ledger, env.ledger().sequence());
}

#[test]
fn bad_team_rejected() {
    let (_env, player, client) = setup();
    let err = client.try_start_race(&player, &TEAM_COUNT, &0u32).err().unwrap();
    assert_eq!(err, Ok(Error::BadTeam));
}

#[test]
fn cannot_start_twice_while_active() {
    let (_env, player, client) = setup();
    client.start_race(&player, &0, &0);
    let err = client.try_start_race(&player, &1, &0u32).err().unwrap();
    assert_eq!(err, Ok(Error::AlreadyRacing));
}

#[test]
fn abandon_frees_slot() {
    let (_env, player, client) = setup();
    client.start_race(&player, &0, &0);
    assert_eq!(client.abandon_race(&player).status, RaceStatus::Abandoned);
    let again = client.start_race(&player, &2, &0);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn impossible_reaction_rejected() {
    let (_env, player, client) = setup();
    client.start_race(&player, &1, &0);
    let err = client
        .try_submit_race(&player, &50u32, &good_race_ms(0))
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::ImpossibleReaction));
}

#[test]
fn bad_reaction_too_slow_rejected() {
    let (_env, player, client) = setup();
    client.start_race(&player, &1, &0);
    let err = client
        .try_submit_race(&player, &(MAX_REACTION_MS + 1), &good_race_ms(0))
        .err()
        .unwrap();
    assert_eq!(err, Ok(Error::BadReaction));
}

#[test]
fn bad_race_time_rejected() {
    let (_env, player, client) = setup();
    client.start_race(&player, &1, &0);
    let err = client.try_submit_race(&player, &200u32, &(MIN_RACE_MS - 1)).err().unwrap();
    assert_eq!(err, Ok(Error::BadRaceTime));
    let err2 = client.try_submit_race(&player, &200u32, &(MAX_RACE_MS + 1)).err().unwrap();
    assert_eq!(err2, Ok(Error::BadRaceTime));
}

#[test]
fn jump_start_ranks_worse() {
    let (_env, player, client) = setup();
    let race = client.start_race(&player, &0, &0);
    let (place_jump, _) = rank_race(race.seed, MIN_RACE_MS + JUMP_RACE_PENALTY_MS);
    let (place_good, _) = rank_race(race.seed, MIN_RACE_MS + 1_000);
    assert!(place_jump >= place_good);
    let result = client.submit_race(&player, &0u32, &(MIN_RACE_MS + 5_000));
    assert!(result.jumped);
    assert_eq!(result.race_ms, MIN_RACE_MS + 5_000 + JUMP_RACE_PENALTY_MS);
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
    let (_env, player, client) = setup();
    client.start_race(&player, &4, &0);
    let race_ms = MIN_RACE_MS + 3_000;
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
    let (_env, player, client) = setup();
    client.start_race(&player, &1, &0);
    client.submit_race(&player, &250u32, &(MIN_RACE_MS + 4_000));
    let again = client.start_race(&player, &5, &0);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn season_ttl_written() {
    let (env, player, client) = setup();
    client.start_race(&player, &2, &0);
    client.submit_race(&player, &180u32, &(MIN_RACE_MS + 2_000));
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
    let (env, _, client) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    client.start_race(&a, &0, &0);
    client.submit_race(&a, &300u32, &(MIN_RACE_MS + 20_000));
    client.start_race(&b, &1, &0);
    client.submit_race(&b, &150u32, &(MIN_RACE_MS + 5_000));
    client.start_race(&c, &2, &0);
    client.submit_race(&c, &220u32, &(MIN_RACE_MS + 12_000));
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
    let (_env, player, client) = setup();
    client.start_race(&player, &3, &0);
    client.submit_race(&player, &280u32, &(MIN_RACE_MS + 15_000));
    client.start_race(&player, &5, &0);
    client.submit_race(&player, &190u32, &(MIN_RACE_MS + 6_000));
    client.start_race(&player, &5, &0);
    client.submit_race(&player, &250u32, &(MIN_RACE_MS + 10_000)); // worse race — keep 6k
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), 1);
    assert_eq!(board.get(0).unwrap().race_ms, MIN_RACE_MS + 6_000);
    assert_eq!(board.get(0).unwrap().reaction_ms, 190);
    assert_eq!(board.get(0).unwrap().team, 5);
}

#[test]
fn jump_starts_excluded_from_leaderboard() {
    let (env, player, client) = setup();
    let other = Address::generate(&env);
    client.start_race(&player, &0, &0);
    client.submit_race(&player, &0u32, &(MIN_RACE_MS + 5_000)); // jump
    client.start_race(&other, &2, &0);
    client.submit_race(&other, &200u32, &(MIN_RACE_MS + 8_000));
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), 1);
    assert_eq!(board.get(0).unwrap().player, other);
}

#[test]
fn leaderboard_caps_at_ten() {
    let (env, _, client) = setup();
    for i in 0..12u32 {
        let p = Address::generate(&env);
        client.start_race(&p, &(i % TEAM_COUNT), &0u32);
        client.submit_race(&p, &(120 + i * 10), &(MIN_RACE_MS + 1_000 + i * 1_000));
    }
    let board = client.leaderboard(&0u32);
    assert_eq!(board.len(), LEADERBOARD_CAP);
    assert_eq!(board.get(0).unwrap().race_ms, MIN_RACE_MS + 1_000);
    assert_eq!(board.get(9).unwrap().race_ms, MIN_RACE_MS + 10_000);
}

#[test]
fn bump_leaderboard_extends_ttl() {
    let (env, player, client) = setup();
    client.start_race(&player, &1, &0);
    client.submit_race(&player, &175u32, &(MIN_RACE_MS + 4_000));
    client.bump_leaderboard(&0u32);
    assert!(env.as_contract(&client.address, || {
        env.storage().persistent().has(&DataKey::Leaderboard(0))
            && env.storage().persistent().has(&DataKey::StartsBoard(0))
    }));
}

#[test]
fn starts_leaderboard_orders_by_reaction() {
    let (env, _, client) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    client.start_race(&a, &0, &0);
    client.submit_race(&a, &300u32, &(MIN_RACE_MS + 20_000));
    client.start_race(&b, &1, &0);
    client.submit_race(&b, &150u32, &(MIN_RACE_MS + 25_000));
    client.start_race(&c, &2, &0);
    client.submit_race(&c, &220u32, &(MIN_RACE_MS + 18_000));
    let starts = client.starts_leaderboard(&0u32);
    assert_eq!(starts.len(), 3);
    assert_eq!(starts.get(0).unwrap().reaction_ms, 150);
    assert_eq!(starts.get(0).unwrap().team, 1);
    assert_eq!(starts.get(1).unwrap().reaction_ms, 220);
    assert_eq!(starts.get(2).unwrap().reaction_ms, 300);
}

#[test]
fn starts_board_keeps_best_reaction_per_player() {
    let (_env, player, client) = setup();
    client.start_race(&player, &3, &0);
    client.submit_race(&player, &280u32, &(MIN_RACE_MS + 15_000));
    client.start_race(&player, &5, &0);
    client.submit_race(&player, &190u32, &(MIN_RACE_MS + 20_000));
    client.start_race(&player, &5, &0);
    client.submit_race(&player, &250u32, &(MIN_RACE_MS + 10_000));
    let starts = client.starts_leaderboard(&0u32);
    assert_eq!(starts.len(), 1);
    assert_eq!(starts.get(0).unwrap().reaction_ms, 190);
    assert_eq!(starts.get(0).unwrap().team, 5);
}

#[test]
fn bad_track_rejected() {
    let (_env, player, client) = setup();
    let err = client.try_start_race(&player, &0u32, &TRACK_COUNT).err().unwrap();
    assert_eq!(err, Ok(Error::BadTrack));
}
