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

fn accel_burst(env: &Env, reaction_ms: u32, n: u32) -> Vec<u32> {
    let mut v = Vec::new(env);
    v.push_back(reaction_ms);
    for _ in 0..n {
        v.push_back(IN_ACCEL);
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
    let v = accel_burst(&env, 220, 200);
    client.submit_race(&player, &v);
    let again = client.start_race(&player, &4);
    assert_eq!(again.status, RaceStatus::Active);
    assert_eq!(again.team, 4);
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
fn reaction_only_without_ticks_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let mut v = Vec::new(&env);
    v.push_back(200u32);
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::EmptyInputs));
}

#[test]
fn impossible_reaction_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let mut v = Vec::new(&env);
    v.push_back(50u32);
    for _ in 0..10 {
        v.push_back(IN_ACCEL);
    }
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::ImpossibleReaction));
}

#[test]
fn bad_input_code_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &1);
    let mut v = Vec::new(&env);
    v.push_back(200u32);
    v.push_back(99u32);
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::BadInput));
}

#[test]
fn too_many_ticks_rejected() {
    let (env, player, client) = setup();
    client.start_race(&player, &0);
    let v = accel_burst(&env, 180, MAX_TICKS + 1);
    let err = client.try_submit_race(&player, &v).err().unwrap();
    assert_eq!(err, Ok(Error::TooManyTicks));
}

#[test]
fn replay_awards_place_and_points() {
    let (env, player, client) = setup();
    client.start_race(&player, &3);
    let mut v = Vec::new(&env);
    v.push_back(231u32);
    for t in 0..200u32 {
        if t % 17 == 0 {
            v.push_back(IN_LEFT);
        } else if t % 19 == 0 {
            v.push_back(IN_RIGHT);
        } else {
            v.push_back(IN_ACCEL);
        }
    }
    let result = client.submit_race(&player, &v);
    assert_eq!(result.status, RaceStatus::Finished);
    assert!(result.place >= 1 && result.place <= GRID_SIZE);
    assert_eq!(result.points, POINTS[(result.place - 1) as usize]);
    assert_eq!(result.reaction_ms, 231);
    assert!(!result.jumped);
    assert!(result.progress > 0);
    assert!(result.ticks > 0);

    let season = client.get_season(&player);
    assert_eq!(season.races, 1);
    assert_eq!(season.points, result.points);
    assert_eq!(season.best_place, result.place);
}

#[test]
fn jump_start_applies_place_penalty() {
    let (env, player, client) = setup();
    let race = client.start_race(&player, &0);
    let fair = accel_burst(&env, 250, 200);
    let jump = accel_burst(&env, 0, 200);
    let a = replay(race.seed, 0, &fair, false).unwrap();
    let b = replay(race.seed, 0, &jump, true).unwrap();
    assert!(b.place >= a.place);
    let result = client.submit_race(&player, &jump);
    assert!(result.jumped);
    assert_eq!(result.reaction_ms, 0);
}

#[test]
fn same_seed_and_inputs_are_deterministic() {
    let (env, player, client) = setup();
    let race = client.start_race(&player, &0);
    let mut v = Vec::new(&env);
    v.push_back(180u32);
    for t in 0..120u32 {
        v.push_back(if t % 5 == 0 { IN_ACCEL } else { IN_COAST });
    }
    let a = replay(race.seed, 0, &v, false).unwrap();
    let b = replay(race.seed, 0, &v, false).unwrap();
    assert_eq!(a.place, b.place);
    assert_eq!(a.points, b.points);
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
    let v = accel_burst(&env, 200, 200);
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
