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

#[test]
fn start_race_stores_seed_and_team() {
    let (env, player, client) = setup();
    let race = client.start_race(&player, &3);
    assert_eq!(race.team, 3);
    assert!(race.seed > 0);
    assert_eq!(race.status, RaceStatus::Active);
    assert_eq!(race.started_ledger, env.ledger().sequence());
}

#[test]
fn bad_team_rejected() {
    let (_env, player, client) = setup();
    let err = client.try_start_race(&player, &TEAM_COUNT).err().unwrap();
    assert_eq!(err, Ok(Error::BadTeam));
}

#[test]
fn cannot_start_twice_while_active() {
    let (_env, player, client) = setup();
    client.start_race(&player, &0);
    let err = client.try_start_race(&player, &1).err().unwrap();
    assert_eq!(err, Ok(Error::AlreadyRacing));
}

#[test]
fn abandon_frees_slot() {
    let (_env, player, client) = setup();
    client.start_race(&player, &0);
    assert_eq!(client.abandon_race(&player).status, RaceStatus::Abandoned);
    let again = client.start_race(&player, &2);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn impossible_reaction_rejected() {
    let (_env, player, client) = setup();
    client.start_race(&player, &1);
    let err = client.try_submit_reaction(&player, &50u32).err().unwrap();
    assert_eq!(err, Ok(Error::ImpossibleReaction));
}

#[test]
fn bad_reaction_too_slow_rejected() {
    let (_env, player, client) = setup();
    client.start_race(&player, &1);
    let err = client.try_submit_reaction(&player, &(MAX_REACTION_MS + 1)).err().unwrap();
    assert_eq!(err, Ok(Error::BadReaction));
}

#[test]
fn jump_start_ranks_last() {
    let (_env, player, client) = setup();
    let race = client.start_race(&player, &0);
    let (place_jump, _) = rank_grid(race.seed, 0, true);
    let (place_good, _) = rank_grid(race.seed, 200, false);
    assert_eq!(place_jump, GRID_SIZE);
    assert!(place_good < place_jump);
    let result = client.submit_reaction(&player, &0u32);
    assert!(result.jumped);
    assert_eq!(result.place, GRID_SIZE);
    assert_eq!(result.points, POINTS[(GRID_SIZE - 1) as usize]);
}

#[test]
fn ranking_faster_reaction_beats_slower() {
    let seed = 123456789u64;
    let (fast, pf) = rank_grid(seed, 150, false);
    let (slow, ps) = rank_grid(seed, 400, false);
    assert!(fast <= slow);
    assert!(pf >= ps);
}

#[test]
fn submit_awards_points_and_season() {
    let (_env, player, client) = setup();
    client.start_race(&player, &4);
    let result = client.submit_reaction(&player, &210u32);
    assert!(!result.jumped);
    assert_eq!(result.reaction_ms, 210);
    assert!(result.place >= 1 && result.place <= GRID_SIZE);
    assert_eq!(result.points, POINTS[(result.place - 1) as usize]);
    let season = client.get_season(&player);
    assert_eq!(season.races, 1);
    assert_eq!(season.points, result.points);
    assert_eq!(season.best_place, result.place);
    assert_eq!(season.best_reaction_ms, 210);
}

#[test]
fn finished_does_not_block_new_start() {
    let (_env, player, client) = setup();
    client.start_race(&player, &1);
    client.submit_reaction(&player, &250u32);
    let again = client.start_race(&player, &5);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn season_ttl_written() {
    let (env, player, client) = setup();
    client.start_race(&player, &2);
    client.submit_reaction(&player, &180u32);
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
}

#[test]
fn leaderboard_orders_by_reaction() {
    let (env, _, client) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    client.start_race(&a, &0);
    client.submit_reaction(&a, &300u32);
    client.start_race(&b, &1);
    client.submit_reaction(&b, &150u32);
    client.start_race(&c, &2);
    client.submit_reaction(&c, &220u32);
    let board = client.leaderboard();
    assert_eq!(board.len(), 3);
    assert_eq!(board.get(0).unwrap().reaction_ms, 150);
    assert_eq!(board.get(1).unwrap().reaction_ms, 220);
    assert_eq!(board.get(2).unwrap().reaction_ms, 300);
    assert_eq!(board.get(0).unwrap().team, 1);
}

#[test]
fn leaderboard_one_entry_per_player_keeps_best() {
    let (_env, player, client) = setup();
    client.start_race(&player, &3);
    client.submit_reaction(&player, &280u32);
    client.start_race(&player, &5);
    client.submit_reaction(&player, &190u32);
    client.start_race(&player, &5);
    client.submit_reaction(&player, &250u32); // worse — keep 190
    let board = client.leaderboard();
    assert_eq!(board.len(), 1);
    assert_eq!(board.get(0).unwrap().reaction_ms, 190);
    assert_eq!(board.get(0).unwrap().team, 5);
}

#[test]
fn jump_starts_excluded_from_leaderboard() {
    let (env, player, client) = setup();
    let other = Address::generate(&env);
    client.start_race(&player, &0);
    client.submit_reaction(&player, &0u32); // jump
    client.start_race(&other, &2);
    client.submit_reaction(&other, &200u32);
    let board = client.leaderboard();
    assert_eq!(board.len(), 1);
    assert_eq!(board.get(0).unwrap().player, other);
}

#[test]
fn leaderboard_caps_at_ten() {
    let (env, _, client) = setup();
    for i in 0..12u32 {
        let p = Address::generate(&env);
        client.start_race(&p, &(i % TEAM_COUNT));
        // Distinct times 120.. + 10*i
        client.submit_reaction(&p, &(120 + i * 10));
    }
    let board = client.leaderboard();
    assert_eq!(board.len(), LEADERBOARD_CAP);
    assert_eq!(board.get(0).unwrap().reaction_ms, 120);
    assert_eq!(board.get(9).unwrap().reaction_ms, 210);
}

#[test]
fn bump_leaderboard_extends_ttl() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    client.submit_reaction(&player, &175u32);
    client.bump_leaderboard();
    assert!(env.as_contract(&client.address, || {
        env.storage().persistent().has(&DataKey::Leaderboard)
    }));
}
