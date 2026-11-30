//! Grid Position — top-down Formula-style race on Soroban.
//!
//! `start_race` locks a ledger seed + scuderia (short temporary TTL).
//! The browser drives; `submit_race` replays the input log, ranks the grid,
//! and writes season points (long persistent TTL).
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Vec};

pub const TEAM_COUNT: u32 = 6;
pub const GRID_SIZE: u32 = 10;
pub const LAPS: u32 = 2;
pub const TRACK_LEN: u32 = 80;
pub const RACE_DIST: u32 = LAPS * TRACK_LEN;
pub const LANE_MAX: u32 = 4;
pub const MAX_TICKS: u32 = 220;
pub const MAX_SPEED: u32 = 4;

/// Input codes per tick: 0 left, 1 right, 2 accel, 3 brake, 4 coast.
pub const IN_LEFT: u32 = 0;
pub const IN_RIGHT: u32 = 1;
pub const IN_ACCEL: u32 = 2;
pub const IN_BRAKE: u32 = 3;
pub const IN_COAST: u32 = 4;

pub const RUN_TTL_THRESHOLD: u32 = 120;
pub const RUN_TTL_EXTEND_TO: u32 = 300;
pub const SCORE_TTL_THRESHOLD: u32 = 17_280;
pub const SCORE_TTL_EXTEND_TO: u32 = 518_400;

/// F1-like points for places 1..10.
pub const POINTS: [u32; 10] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RaceStatus {
    Active,
    Finished,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Race {
    pub player: Address,
    pub seed: u64,
    pub team: u32,
    pub status: RaceStatus,
    pub started_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RaceResult {
    pub place: u32,
    pub points: u32,
    pub ticks: u32,
    pub progress: u32,
    pub status: RaceStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SeasonBoard {
    pub points: u32,
    pub wins: u32,
    pub best_place: u32,
    pub races: u32,
    pub last_race_ledger: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Race(Address),
    Season(Address),
    GlobalWins,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyRacing = 1,
    NoActiveRace = 2,
    RaceFinished = 3,
    BadInput = 4,
    TooManyTicks = 5,
    EmptyInputs = 6,
    BadTeam = 7,
}

#[contract]
pub struct GridPosition;

#[contractimpl]
impl GridPosition {
    pub fn __constructor(_env: Env) {}

    pub fn start_race(env: Env, player: Address, team: u32) -> Result<Race, Error> {
        player.require_auth();
        if team >= TEAM_COUNT {
            return Err(Error::BadTeam);
        }
        let key = DataKey::Race(player.clone());
        let temp = env.storage().temporary();
        if temp.has(&key) {
            let existing: Race = temp.get(&key).unwrap();
            if existing.status == RaceStatus::Active {
                return Err(Error::AlreadyRacing);
            }
        }
        let race = Race {
            player: player.clone(),
            seed: make_seed(&env),
            team,
            status: RaceStatus::Active,
            started_ledger: env.ledger().sequence(),
        };
        temp.set(&key, &race);
        temp.extend_ttl(&key, RUN_TTL_THRESHOLD, RUN_TTL_EXTEND_TO);
        Ok(race)
    }

    pub fn checkpoint(env: Env, player: Address) -> Result<Race, Error> {
        player.require_auth();
        let key = DataKey::Race(player.clone());
        let temp = env.storage().temporary();
        let race: Race = temp.get(&key).ok_or(Error::NoActiveRace)?;
        if race.status != RaceStatus::Active {
            return Err(Error::RaceFinished);
        }
        temp.extend_ttl(&key, RUN_TTL_THRESHOLD, RUN_TTL_EXTEND_TO);
        Ok(race)
    }

    pub fn submit_race(env: Env, player: Address, inputs: Vec<u32>) -> Result<RaceResult, Error> {
        player.require_auth();
        let key = DataKey::Race(player.clone());
        let temp = env.storage().temporary();
        let mut race: Race = temp.get(&key).ok_or(Error::NoActiveRace)?;
        if race.status != RaceStatus::Active {
            return Err(Error::RaceFinished);
        }
        if inputs.is_empty() {
            return Err(Error::EmptyInputs);
        }
        if inputs.len() > MAX_TICKS {
            return Err(Error::TooManyTicks);
        }
        for i in inputs.iter() {
            if i > IN_COAST {
                return Err(Error::BadInput);
            }
        }

        let outcome = replay(race.seed, race.team, &inputs)?;
        race.status = RaceStatus::Finished;
        temp.set(&key, &race);
        temp.extend_ttl(&key, RUN_TTL_THRESHOLD, RUN_TTL_EXTEND_TO);
        touch_season(&env, &player, outcome.place, outcome.points);

        Ok(RaceResult {
            place: outcome.place,
            points: outcome.points,
            ticks: outcome.ticks,
            progress: outcome.progress,
            status: RaceStatus::Finished,
        })
    }

    pub fn get_race(env: Env, player: Address) -> Result<Race, Error> {
        env.storage()
            .temporary()
            .get(&DataKey::Race(player))
            .ok_or(Error::NoActiveRace)
    }

    pub fn get_season(env: Env, player: Address) -> SeasonBoard {
        env.storage()
            .persistent()
            .get(&DataKey::Season(player))
            .unwrap_or(empty_season())
    }

    pub fn global_wins(env: Env) -> u32 {
        env.storage()
            .persistent()
            .get(&DataKey::GlobalWins)
            .unwrap_or(0u32)
    }

    pub fn race_distance(_env: Env) -> u32 {
        RACE_DIST
    }

    pub fn grid_size(_env: Env) -> u32 {
        GRID_SIZE
    }
}

struct Outcome {
    place: u32,
    points: u32,
    ticks: u32,
    progress: u32,
}

#[derive(Clone, Copy)]
struct Car {
    progress: u32,
    lane: u32,
    speed: u32,
    finished_tick: u32,
}

fn replay(seed: u64, player_team: u32, inputs: &Vec<u32>) -> Result<Outcome, Error> {
    let _player_idx = (player_team % GRID_SIZE) as usize;
    let mut cars = [Car {
        progress: 0,
        lane: 2,
        speed: 1,
        finished_tick: 0,
    }; GRID_SIZE as usize];

    for i in 0..GRID_SIZE as usize {
        cars[i].progress = 0;
        cars[i].lane = 1 + ((mix(seed, 50 + i as u64) % 3) as u32);
        cars[i].speed = 1;
    }

    let n_inputs = inputs.len();
    let mut tick: u32 = 0;
    while tick < MAX_TICKS {
        let inp = if tick < n_inputs {
            inputs.get(tick).unwrap_or(IN_COAST)
        } else {
            IN_COAST
        };

        step_car(&mut cars[0], inp, true);

        for i in 1..GRID_SIZE as usize {
            let ai = ai_input(seed, i as u32, tick, cars[i]);
            step_car(&mut cars[i], ai, false);
        }

        for i in 0..GRID_SIZE as usize {
            for j in (i + 1)..GRID_SIZE as usize {
                if cars[i].finished_tick > 0 || cars[j].finished_tick > 0 {
                    continue;
                }
                if cars[i].lane == cars[j].lane
                    && cars[i].progress / 2 == cars[j].progress / 2
                {
                    if cars[i].progress >= cars[j].progress {
                        if cars[j].lane < LANE_MAX {
                            cars[j].lane += 1;
                        } else if cars[j].lane > 0 {
                            cars[j].lane -= 1;
                        }
                        if cars[j].speed > 0 {
                            cars[j].speed -= 1;
                        }
                    }
                }
            }
        }

        tick += 1;
        for c in cars.iter_mut() {
            if c.finished_tick == 0 && c.progress >= RACE_DIST {
                c.finished_tick = tick;
            }
        }

        let all_done = cars.iter().all(|c| c.finished_tick > 0);
        if all_done {
            break;
        }
        if cars[0].finished_tick > 0 && tick >= cars[0].finished_tick.saturating_add(30) {
            break;
        }
    }

    let mut order: [usize; GRID_SIZE as usize] = [0; GRID_SIZE as usize];
    for i in 0..GRID_SIZE as usize {
        order[i] = i;
    }
    for i in 0..GRID_SIZE as usize {
        for j in (i + 1)..GRID_SIZE as usize {
            let a = cars[order[i]];
            let b = cars[order[j]];
            let swap = if a.finished_tick > 0 && b.finished_tick > 0 {
                a.finished_tick > b.finished_tick
            } else if a.finished_tick > 0 {
                false
            } else if b.finished_tick > 0 {
                true
            } else {
                a.progress < b.progress
            };
            if swap {
                let t = order[i];
                order[i] = order[j];
                order[j] = t;
            }
        }
    }

    let mut place = GRID_SIZE;
    for (p, &idx) in order.iter().enumerate() {
        if idx == 0 {
            place = (p as u32) + 1;
            break;
        }
    }
    let points = if place >= 1 && place <= 10 {
        POINTS[(place - 1) as usize]
    } else {
        0
    };

    Ok(Outcome {
        place,
        points,
        ticks: tick,
        progress: cars[0].progress.min(RACE_DIST),
    })
}

fn step_car(car: &mut Car, input: u32, _is_player: bool) {
    if car.finished_tick > 0 {
        return;
    }
    match input {
        IN_LEFT => {
            if car.lane > 0 {
                car.lane -= 1;
            } else if car.speed > 0 {
                car.speed -= 1;
            }
        }
        IN_RIGHT => {
            if car.lane < LANE_MAX {
                car.lane += 1;
            } else if car.speed > 0 {
                car.speed -= 1;
            }
        }
        IN_ACCEL => {
            if car.speed < MAX_SPEED {
                car.speed += 1;
            }
        }
        IN_BRAKE => {
            if car.speed > 0 {
                car.speed -= 1;
            }
        }
        _ => {
            if car.speed > 2 && mix(car.progress as u64, car.lane as u64) % 5 == 0 {
                car.speed -= 1;
            }
        }
    }
    let mut step = car.speed;
    if car.lane == 0 || car.lane == LANE_MAX {
        if step > 1 {
            step -= 1;
        }
    }
    car.progress = car.progress.saturating_add(step);
}

fn ai_input(seed: u64, car_id: u32, tick: u32, car: Car) -> u32 {
    let n = mix(seed, car_id as u64 * 1009 + tick as u64 * 17);
    let target_lane = 1 + ((mix(seed, 77 + car_id as u64) % 3) as u32);
    if car.lane < target_lane && n % 3 == 0 {
        return IN_RIGHT;
    }
    if car.lane > target_lane && n % 3 == 1 {
        return IN_LEFT;
    }
    if car.speed < MAX_SPEED - 1 {
        return IN_ACCEL;
    }
    if n % 11 == 0 {
        return IN_BRAKE;
    }
    IN_COAST
}

pub fn mix(seed: u64, n: u64) -> u64 {
    seed.wrapping_mul(0x9E37_79B9_7F4A_7C15)
        .wrapping_add(n.wrapping_mul(0xC2B2_AE3D_27D4_EB4F))
        .wrapping_add(0x85EB_CA77_C2B2_AE63)
}

fn make_seed(env: &Env) -> u64 {
    let seq = env.ledger().sequence() as u64;
    let ts = env.ledger().timestamp();
    let noise: u64 = env.prng().gen();
    seq.wrapping_mul(0x1000_0000_01B3)
        .wrapping_add(ts)
        .wrapping_mul(31)
        ^ noise
}

fn empty_season() -> SeasonBoard {
    SeasonBoard {
        points: 0,
        wins: 0,
        best_place: 99,
        races: 0,
        last_race_ledger: 0,
    }
}

fn touch_season(env: &Env, player: &Address, place: u32, points: u32) {
    let key = DataKey::Season(player.clone());
    let persist = env.storage().persistent();
    let mut board = persist.get(&key).unwrap_or(empty_season());
    board.points = board.points.saturating_add(points);
    board.races = board.races.saturating_add(1);
    board.last_race_ledger = env.ledger().sequence();
    if place < board.best_place {
        board.best_place = place;
    }
    if place == 1 {
        board.wins = board.wins.saturating_add(1);
        let gw = DataKey::GlobalWins;
        let w: u32 = persist.get(&gw).unwrap_or(0);
        persist.set(&gw, &(w + 1));
        persist.extend_ttl(&gw, SCORE_TTL_THRESHOLD, SCORE_TTL_EXTEND_TO);
    }
    persist.set(&key, &board);
    persist.extend_ttl(&key, SCORE_TTL_THRESHOLD, SCORE_TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
