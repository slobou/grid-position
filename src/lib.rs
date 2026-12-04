//! Grid Position — controllable top-down F1 race on Soroban.
//!
//! Fixed-step integer physics shared with the TypeScript client.
//! Laps require ordered sector checkpoints + a minimum lap time.
//! Input log: `[reaction_ms, tick0, tick1, …]` (steer + throttle packed).
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Vec};

pub const TEAM_COUNT: u32 = 10;
pub const GRID_SIZE: u32 = 10;
pub const LAPS: u32 = 2;
pub const TRACK_LEN: u32 = 3200;
pub const RACE_DIST: i32 = (LAPS * TRACK_LEN) as i32;
pub const SECTORS: u32 = 4;
pub const SECTOR_LEN: u32 = TRACK_LEN / SECTORS;
/// ~20s/lap at 20Hz — prevents start/finish line hopping.
pub const MIN_LAP_TICKS: u32 = 400;
/// Reject absurdly short races (old ~11s runs).
pub const MIN_RACE_TICKS: u32 = 1000;
pub const MAX_TICKS: u32 = 5000;

pub const HALF_ASPHALT: i32 = 48;
pub const BARRIER: i32 = 78;
pub const MAX_SPEED: i32 = 6;
pub const ACCEL: i32 = 1;
pub const BRAKE: i32 = 3;
pub const DRAG: i32 = 1;
pub const GRIP: i32 = 3;
pub const GRASS_DRAG: i32 = 2;

pub const MIN_REACTION_MS: u32 = 100;
pub const MAX_REACTION_MS: u32 = 8_000;
pub const JUMP_PENALTY_PLACES: u32 = 3;

pub const RUN_TTL_THRESHOLD: u32 = 120;
pub const RUN_TTL_EXTEND_TO: u32 = 300;
pub const SCORE_TTL_THRESHOLD: u32 = 17_280;
pub const SCORE_TTL_EXTEND_TO: u32 = 518_400;

pub const POINTS: [u32; 10] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

pub fn pack_input(steer: u32, throttle: u32) -> u32 {
    (steer & 3) | ((throttle & 3) << 2)
}
pub fn unpack_steer(code: u32) -> u32 {
    code & 3
}
pub fn unpack_throttle(code: u32) -> u32 {
    (code >> 2) & 3
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RaceStatus {
    Active,
    Finished,
    Abandoned,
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
    pub reaction_ms: u32,
    pub jumped: bool,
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
    ImpossibleReaction = 8,
    ImpossiblePace = 9,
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

    pub fn abandon_race(env: Env, player: Address) -> Result<Race, Error> {
        player.require_auth();
        let key = DataKey::Race(player.clone());
        let temp = env.storage().temporary();
        let mut race: Race = temp.get(&key).ok_or(Error::NoActiveRace)?;
        if race.status != RaceStatus::Active {
            return Err(Error::RaceFinished);
        }
        race.status = RaceStatus::Abandoned;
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
        if inputs.len() < 2 {
            return Err(Error::EmptyInputs);
        }
        let reaction_ms = inputs.get(0).unwrap();
        if reaction_ms > 0 && reaction_ms < MIN_REACTION_MS {
            return Err(Error::ImpossibleReaction);
        }
        if reaction_ms > MAX_REACTION_MS {
            return Err(Error::BadInput);
        }
        let jumped = reaction_ms == 0;
        let drive_len = inputs.len() - 1;
        if drive_len > MAX_TICKS {
            return Err(Error::TooManyTicks);
        }
        for i in 1..inputs.len() {
            let code = inputs.get(i).unwrap();
            if unpack_steer(code) > 2 || unpack_throttle(code) > 2 {
                return Err(Error::BadInput);
            }
        }

        let outcome = replay(race.seed, &inputs, jumped)?;
        if outcome.ticks < MIN_RACE_TICKS {
            return Err(Error::ImpossiblePace);
        }
        if outcome.laps < LAPS {
            return Err(Error::ImpossiblePace);
        }
        race.status = RaceStatus::Finished;
        temp.set(&key, &race);
        temp.extend_ttl(&key, RUN_TTL_THRESHOLD, RUN_TTL_EXTEND_TO);
        touch_season(&env, &player, outcome.place, outcome.points);

        Ok(RaceResult {
            place: outcome.place,
            points: outcome.points,
            ticks: outcome.ticks,
            progress: outcome.progress,
            reaction_ms,
            jumped,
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
        RACE_DIST as u32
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
    laps: u32,
}

#[derive(Clone, Copy)]
struct Car {
    s: i32,
    lat: i32,
    hdg: i32,
    spd: i32,
    lap: u32,
    next_sector: u32,
    lap_start_tick: u32,
    finished_tick: u32,
}

fn isin(deg: i32) -> i32 {
    let d = deg.clamp(-90, 90);
    (d * 100) / 90
}

fn icos(deg: i32) -> i32 {
    let ad = deg.abs().clamp(0, 90);
    ((90 - ad) * 100) / 90
}

fn curvature_at(s: i32) -> i32 {
    let p = ((s.rem_euclid(TRACK_LEN as i32)) as u32) % TRACK_LEN;
    if (1600..2100).contains(&p) {
        8
    } else if (2100..2600).contains(&p) {
        6
    } else if (2600..3000).contains(&p) {
        7
    } else if (700..1100).contains(&p) {
        4
    } else {
        1
    }
}

fn step_car(car: &mut Car, steer: u32, throttle: u32, tick: u32) {
    if car.finished_tick > 0 {
        return;
    }
    let turn = if car.spd < 3 {
        5
    } else if car.spd < 5 {
        3
    } else {
        2
    };
    if steer == 0 {
        car.hdg -= turn;
    } else if steer == 2 {
        car.hdg += turn;
    }
    if car.hdg > 0 {
        car.hdg = (car.hdg - GRIP).max(0);
    } else if car.hdg < 0 {
        car.hdg = (car.hdg + GRIP).min(0);
    }
    car.hdg = car.hdg.clamp(-50, 50);

    if throttle == 2 {
        car.spd += ACCEL;
    } else if throttle == 0 {
        car.spd -= BRAKE;
    } else {
        car.spd -= DRAG;
    }

    let alat = car.lat.abs();
    if alat > HALF_ASPHALT {
        car.spd -= GRASS_DRAG;
        if alat > BARRIER {
            car.lat = if car.lat > 0 { BARRIER - 2 } else { -(BARRIER - 2) };
            car.hdg = -car.hdg / 2;
            car.spd = (car.spd / 2).max(0);
        }
    }
    let curv = curvature_at(car.s.max(0));
    if car.spd > 4 && curv >= 6 && car.hdg.abs() < 10 {
        car.spd -= 1;
    }
    car.spd = car.spd.clamp(0, MAX_SPEED);

    let forward = (car.spd * icos(car.hdg)) / 100;
    let lateral = (car.spd * isin(car.hdg)) / 100;
    car.s += forward;
    car.lat = (car.lat + lateral).clamp(-(BARRIER + 4), BARRIER + 4);

    update_sectors(car, tick);
}

fn update_sectors(car: &mut Car, tick: u32) {
    if car.finished_tick > 0 || car.s < 0 {
        return;
    }
    // Absolute sector index along the race distance
    let abs_s = car.s as u32;
    let target = car.lap * TRACK_LEN + (car.next_sector + 1) * SECTOR_LEN;
    if abs_s < target {
        return;
    }
    // Crossed next sector line
    if car.next_sector + 1 < SECTORS {
        car.next_sector += 1;
        return;
    }
    // Finish-line sector: complete lap only if min time elapsed
    if tick.saturating_sub(car.lap_start_tick) < MIN_LAP_TICKS {
        // Hold just behind the line until min lap time
        let hold = ((car.lap + 1) * TRACK_LEN - 1) as i32;
        if car.s > hold {
            car.s = hold;
        }
        return;
    }
    car.lap += 1;
    car.next_sector = 0;
    car.lap_start_tick = tick;
    if car.lap >= LAPS {
        car.finished_tick = tick;
        car.s = RACE_DIST;
    }
}

fn ai_input(seed: u64, car_id: u32, tick: u32, car: Car) -> (u32, u32) {
    let n = mix(seed, car_id as u64 * 1009 + tick as u64 * 17);
    let curv = curvature_at(car.s.max(0));
    let target_spd = if curv >= 7 {
        3
    } else if curv >= 5 {
        4
    } else {
        5
    };
    let target_lat: i32 = if curv >= 6 {
        if n % 2 == 0 {
            -12
        } else {
            12
        }
    } else {
        ((mix(seed, 40 + car_id as u64) % 21) as i32) - 10
    };
    let mut steer = 1u32;
    if car.lat > target_lat + 5 || car.hdg > 8 {
        steer = 0;
    } else if car.lat < target_lat - 5 || car.hdg < -8 {
        steer = 2;
    }
    if car.hdg > 14 {
        steer = 0;
    } else if car.hdg < -14 {
        steer = 2;
    }
    let throttle = if car.spd > target_spd {
        0u32
    } else if car.spd < target_spd {
        2u32
    } else {
        1u32
    };
    (steer, throttle)
}

fn replay(seed: u64, inputs: &Vec<u32>, jumped: bool) -> Result<Outcome, Error> {
    let mut cars = [Car {
        s: 0,
        lat: 0,
        hdg: 0,
        spd: 0,
        lap: 0,
        next_sector: 0,
        lap_start_tick: 0,
        finished_tick: 0,
    }; GRID_SIZE as usize];

    // Staggered F1 grid: two columns, spaced back from the line
    for i in 0..GRID_SIZE as usize {
        let row = (i / 2) as i32;
        let col = (i % 2) as i32;
        cars[i].s = -(row * 36 + 8);
        cars[i].lat = if col == 0 { -22 } else { 22 };
        cars[i].spd = if jumped && i == 0 { 0 } else { 2 };
        cars[i].hdg = 0;
        cars[i].lap = 0;
        cars[i].next_sector = 0;
        cars[i].lap_start_tick = 0;
    }

    let drive_len = inputs.len() - 1;
    let mut tick: u32 = 0;
    while tick < MAX_TICKS {
        let code = if tick < drive_len {
            inputs.get(tick + 1).unwrap_or(pack_input(1, 1))
        } else {
            pack_input(1, 1)
        };
        let steer = unpack_steer(code);
        let mut throttle = unpack_throttle(code);
        if jumped && tick < 50 && throttle == 2 {
            throttle = 1;
        }
        step_car(&mut cars[0], steer, throttle, tick);

        for i in 1..GRID_SIZE as usize {
            let (s, t) = ai_input(seed, i as u32, tick, cars[i]);
            step_car(&mut cars[i], s, t, tick);
        }

        for i in 0..GRID_SIZE as usize {
            for j in (i + 1)..GRID_SIZE as usize {
                if cars[i].finished_tick > 0 || cars[j].finished_tick > 0 {
                    continue;
                }
                let ds = (cars[i].s - cars[j].s).unsigned_abs();
                let dlat = (cars[i].lat - cars[j].lat).unsigned_abs();
                if ds < 20 && dlat < 18 {
                    if cars[i].s >= cars[j].s {
                        cars[j].lat += if cars[j].lat >= 0 { 8 } else { -8 };
                        cars[j].spd = (cars[j].spd - 1).max(0);
                    } else {
                        cars[i].lat += if cars[i].lat >= 0 { 8 } else { -8 };
                        cars[i].spd = (cars[i].spd - 1).max(0);
                    }
                }
            }
        }

        tick += 1;
        if cars.iter().all(|c| c.finished_tick > 0) {
            break;
        }
        if cars[0].finished_tick > 0 && tick >= cars[0].finished_tick.saturating_add(120) {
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
            } else if a.lap != b.lap {
                a.lap < b.lap
            } else {
                a.s < b.s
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
    if jumped {
        place = (place + JUMP_PENALTY_PLACES).min(GRID_SIZE);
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
        progress: cars[0].s.max(0).min(RACE_DIST) as u32,
        laps: cars[0].lap,
    })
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
