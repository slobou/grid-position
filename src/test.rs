#![cfg(test)]
use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env, Vec};

fn setup() -> (Env, Address, GridPositionClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(GridPosition, ());
    let client = GridPositionClient::new(&env, &id);
    let player = Address::generate(&env);
    (env, player, client)
}

fn racing_line(env: &Env, reaction_ms: u32, ticks: u32) -> Vec<u32> {
    let mut v = Vec::new(env);
    v.push_back(reaction_ms);
    for t in 0..ticks {
        let zone = t % 80;
        let throttle = if zone > 58 { 0 } else { 2 };
        let steer = if zone < 8 { 0 } else if zone > 70 { 2 } else { 1 };
        v.push_back(pack_input(steer, throttle));
    }
    v
}

fn full_throttle(env: &Env, reaction_ms: u32, ticks: u32) -> Vec<u32> {
    let mut v = Vec::new(env);
    v.push_back(reaction_ms);
    for _ in 0..ticks {
        v.push_back(pack_input(1, 2));
    }
    v
}

#[test]
fn start_race_stores_seed_and_team() {
    let (env, player, client) = setup();
    let race = client.start_race(&player, &2);
    assert_eq!(race.team, 2);
    assert!(race.seed > 0);
    assert_eq!(race.status, RaceStatus::Active);
    assert_eq!(race.started_ledger, env.ledger().sequence());
}

#[test]
fn abandon_race_frees_slot_for_new_start() {
    let (_env, player, client) = setup();
    client.start_race(&player, &0);
    let left = client.abandon_race(&player);
    assert_eq!(left.status, RaceStatus::Abandoned);
    let again = client.start_race(&player, &3);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn short_eleven_second_style_run_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &0);
    // ~11s at 20Hz ≈ 220 ticks — old broken finish length
    let v = full_throttle(&env, 200, 220);
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::ImpossiblePace));
}

#[test]
fn incomplete_laps_rejected_even_with_many_ticks() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    // Coast the whole time — won't complete 2 checkpointed laps
    let mut v = Vec::new(&env);
    v.push_back(200u32);
    for _ in 0..1200 {
        v.push_back(pack_input(1, 1));
    }
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::ImpossiblePace));
}

#[test]
fn valid_race_needs_min_ticks_and_laps() {
    let (env, player, client) = setup();
    client.start_race(&player, &2);
    // Long enough proper drive to finish 2 laps via sectors
    let v = racing_line(&env, 220, 2800);
    let result = client.submit_race(&player, &v);
    assert_eq!(result.status, RaceStatus::Finished);
    assert!(result.ticks >= MIN_RACE_TICKS);
    assert!(result.place >= 1 && result.place <= GRID_SIZE);
    assert_eq!(result.points, POINTS[(result.place - 1) as usize]);
}

#[test]
fn min_lap_time_blocks_line_hopping() {
    // Directly unit-test replay: even flat-out cannot finish under MIN_RACE_TICKS
    let (env, _p, _c) = setup();
    let v = full_throttle(&env, 200, MIN_RACE_TICKS - 1);
    let out = replay(99, &v, false).unwrap();
    assert!(out.laps < LAPS || out.ticks < MIN_RACE_TICKS);
}

#[test]
fn impossible_reaction_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let v = full_throttle(&env, 50, 50);
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::ImpossibleReaction));
}

#[test]
fn same_seed_and_inputs_are_deterministic() {
    let (env, player, client) = setup();
    let race = client.start_race(&player, &0);
    let v = racing_line(&env, 180, 600);
    let a = replay(race.seed, &v, false).unwrap();
    let b = replay(race.seed, &v, false).unwrap();
    assert_eq!(a.place, b.place);
    assert_eq!(a.ticks, b.ticks);
    assert_eq!(a.progress, b.progress);
    assert_eq!(a.laps, b.laps);
}

#[test]
fn coast_slows_vs_throttle() {
    let (env, _, _) = setup();
    let mut coast = Vec::new(&env);
    coast.push_back(200u32);
    for _ in 0..100 {
        coast.push_back(pack_input(1, 1));
    }
    let mut thr = Vec::new(&env);
    thr.push_back(200u32);
    for _ in 0..100 {
        thr.push_back(pack_input(1, 2));
    }
    let a = replay(7, &coast, false).unwrap();
    let b = replay(7, &thr, false).unwrap();
    assert!(b.progress > a.progress);
}

#[test]
fn finished_race_does_not_block_new_start() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let v = racing_line(&env, 220, 2800);
    client.submit_race(&player, &v);
    let again = client.start_race(&player, &4);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn checkpoint_extends_active_race() {
    let (_env, player, client) = setup();
    client.start_race(&player, &4);
    assert_eq!(client.checkpoint(&player).status, RaceStatus::Active);
}

#[test]
fn helpers_expose_constants() {
    let (_env, _player, client) = setup();
    assert_eq!(client.race_distance(), RACE_DIST as u32);
    assert_eq!(client.grid_size(), GRID_SIZE);
}

#[test]
fn pack_unpack_roundtrip() {
    assert_eq!(unpack_steer(pack_input(2, 0)), 2);
    assert_eq!(unpack_throttle(pack_input(1, 2)), 2);
}
