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

fn drive_log(env: &Env, reaction_ms: u32, ticks: u32, steer: u32, throttle: u32) -> Vec<u32> {
    let mut v = Vec::new(env);
    v.push_back(reaction_ms);
    let code = pack_input(steer, throttle);
    for _ in 0..ticks {
        v.push_back(code);
    }
    v
}

fn racing_line(env: &Env, reaction_ms: u32, ticks: u32) -> Vec<u32> {
    let mut v = Vec::new(env);
    v.push_back(reaction_ms);
    for t in 0..ticks {
        // Mostly accel, brake into "corners", gentle steer
        let curv_zone = (t * 8) % 100;
        let throttle = if curv_zone > 70 { 0 } else { 2 };
        let steer = if t % 40 < 5 { 0 } else if t % 40 > 35 { 2 } else { 1 };
        v.push_back(pack_input(steer, throttle));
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
fn abandon_race_frees_slot_for_new_start() {
    let (_env, player, client) = setup();
    client.start_race(&player, &0);
    let left = client.abandon_race(&player);
    assert_eq!(left.status, RaceStatus::Abandoned);
    let again = client.start_race(&player, &3);
    assert_eq!(again.status, RaceStatus::Active);
    assert_eq!(again.team, 3);
}

#[test]
fn finished_race_does_not_block_new_start() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let v = racing_line(&env, 220, 500);
    client.submit_race(&player, &v);
    let again = client.start_race(&player, &4);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn empty_inputs_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let empty = Vec::new(&env);
    let err = client.try_submit_race(&player, &empty).err().unwrap();
    assert_eq!(err, Ok(Error::EmptyInputs));
}

#[test]
fn impossible_reaction_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let v = drive_log(&env, 50, 10, 1, 2);
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::ImpossibleReaction));
}

#[test]
fn bad_input_code_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let mut v = Vec::new(&env);
    v.push_back(200u32);
    v.push_back(0xFFu32);
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::BadInput));
}

#[test]
fn too_many_ticks_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &0);
    let v = drive_log(&env, 180, MAX_TICKS + 1, 1, 2);
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::TooManyTicks));
}

#[test]
fn replay_awards_place_and_points() {
    let (env, player, client) = setup();
    client.start_race(&player, &3);
    let v = racing_line(&env, 231, 550);
    let result = client.submit_race(&player, &v);
    assert_eq!(result.status, RaceStatus::Finished);
    assert!(result.place >= 1 && result.place <= GRID_SIZE);
    assert_eq!(result.points, POINTS[(result.place - 1) as usize]);
    assert_eq!(result.reaction_ms, 231);
    assert!(!result.jumped);
    assert!(result.progress > 0);
}

#[test]
fn coast_slows_car_vs_full_throttle() {
    let (env, _player, _client) = setup();
    let mut coast = Vec::new(&env);
    coast.push_back(200u32);
    for _ in 0..80 {
        coast.push_back(pack_input(1, 1));
    }
    let mut thr = Vec::new(&env);
    thr.push_back(200u32);
    for _ in 0..80 {
        thr.push_back(pack_input(1, 2));
    }
    let a = replay(42, &coast, false).unwrap();
    let b = replay(42, &thr, false).unwrap();
    assert!(b.progress > a.progress);
}

#[test]
fn jump_start_applies_place_penalty() {
    let (env, player, client) = setup();
    let race = client.start_race(&player, &0);
    let fair = racing_line(&env, 250, 500);
    let jump = racing_line(&env, 0, 500);
    let a = replay(race.seed, &fair, false).unwrap();
    let b = replay(race.seed, &jump, true).unwrap();
    assert!(b.place >= a.place);
    let result = client.submit_race(&player, &jump);
    assert!(result.jumped);
}

#[test]
fn same_seed_and_inputs_are_deterministic() {
    let (env, player, client) = setup();
    let race = client.start_race(&player, &0);
    let v = racing_line(&env, 180, 200);
    let a = replay(race.seed, &v, false).unwrap();
    let b = replay(race.seed, &v, false).unwrap();
    assert_eq!(a.place, b.place);
    assert_eq!(a.ticks, b.ticks);
    assert_eq!(a.progress, b.progress);
}

#[test]
fn checkpoint_extends_active_race() {
    let (_env, player, client) = setup();
    client.start_race(&player, &4);
    let again = client.checkpoint(&player);
    assert_eq!(again.status, RaceStatus::Active);
}

#[test]
fn season_ttl_written_on_finish() {
    let (env, player, client) = setup();
    client.start_race(&player, &2);
    let v = racing_line(&env, 200, 550);
    client.submit_race(&player, &v);
    assert!(env.as_contract(&client.address, || {
        env.storage()
            .persistent()
            .has(&DataKey::Season(player.clone()))
    }));
}

#[test]
fn helpers_expose_constants() {
    let (_env, _player, client) = setup();
    assert_eq!(client.race_distance(), RACE_DIST);
    assert_eq!(client.grid_size(), GRID_SIZE);
}

#[test]
fn pack_unpack_roundtrip() {
    assert_eq!(unpack_steer(pack_input(0, 2)), 0);
    assert_eq!(unpack_throttle(pack_input(0, 2)), 2);
    assert_eq!(unpack_steer(pack_input(2, 0)), 2);
    assert_eq!(unpack_throttle(pack_input(1, 1)), 1);
}
