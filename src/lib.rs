//! Grid Position — controllable top-down F1 race on Soroban.
//!
//! Fixed-step integer physics shared with the TypeScript client.
//! Input log: `[reaction_ms, tick0, tick1, …]` where each tick packs
//! steer (low 2 bits) + throttle (next 2 bits).
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Vec};

pub const TEAM_COUNT: u32 = 10;
pub const GRID_SIZE: u32 = 10;
pub const LAPS: u32 = 2;
/// Track length in fixed units (1 unit ≈ small world step).
pub const TRACK_LEN: u32 = 2400;
pub const RACE_DIST: u32 = LAPS * TRACK_LEN;
pub const MAX_TICKS: u32 = 900;

/// Half-width of asphalt in lateral fixed units.
pub const HALF_ASPHALT: i32 = 48;
pub const HALF_GRASS: i32 = 70;
pub const BARRIER: i32 = 78;

pub const MAX_SPEED: i32 = 28;
pub const ACCEL: i32 = 2;
pub const BRAKE: i32 = 4;
pub const DRAG: i32 = 1;
pub const GRIP: i32 = 3; // heading pull toward track each tick
pub const GRASS_DRAG: i32 = 3;

pub const MIN_REACTION_MS: u32 = 100;
pub const MAX_REACTION_MS: u32 = 8_000;
pub const JUMP_PENALTY_PLACES: u32 = 3;

pub const RUN_TTL_THRESHOLD: u32 = 120;
pub const RUN_TTL_EXTEND_TO: u32 = 300;
pub const SCORE_TTL_THRESHOLD: u32 = 17_280;
pub const SCORE_TTL_EXTEND_TO: u32 = 518_400;

pub const POINTS: [u32; 10] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

/// Pack: steer 0=left 1=center 2=right; throttle 0=brake 1=coast 2=accel.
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
    s: u32,      // progress along track
    lat: i32,    // lateral
    hdg: i32,    // heading vs tangent, degrees*1 (-60..60)
    spd: i32,    // speed
    finished_tick: u32,
}

fn isin(deg: i32) -> i32 {
    // Approx sin in Q0 with amplitude 100, deg in -90..90
    let d = deg.clamp(-90, 90);
    // piecewise: sin≈ d*(180-|d|)*4/(40500) style — use simple linear for gameplay
    // return (d * 100) / 90  → -100..100
    (d * 100) / 90
}

fn icos(deg: i32) -> i32 {
    // cos ≈ 100 - |sin|/2 for small angles — better: icos(d)=isin(90-|d|) with sign
    let ad = deg.abs().clamp(0, 90);
    ((90 - ad) * 100) / 90
}

fn curvature_at(s: u32) -> i32 {
    // Higher in corner segments of the lap (TRACK_LEN).
    let p = s % TRACK_LEN;
    // hairpin ~0.55-0.70, S ~0.70-0.85, chicane ~0.85-0.95
    if (1320..1680).contains(&p) {
        8
    } else if (1680..2040).contains(&p) {
        6
    } else if (2040..2280).contains(&p) {
        7
    } else if (600..900).contains(&p) {
        4
    } else {
        1
    }
}

fn step_car(car: &mut Car, steer: u32, throttle: u32) {
    if car.finished_tick > 0 {
        return;
    }
    // Turn rate depends on speed (slower = tighter)
    let turn = if car.spd < 8 {
        6
    } else if car.spd < 16 {
        4
    } else if car.spd < 22 {
        3
    } else {
        2
    };
    if steer == 0 {
        car.hdg -= turn;
    } else if steer == 2 {
        car.hdg += turn;
    }
    // Slight drift: grip pulls heading toward 0
    if car.hdg > 0 {
        car.hdg = (car.hdg - GRIP).max(0);
    } else if car.hdg < 0 {
        car.hdg = (car.hdg + GRIP).min(0);
    }
    car.hdg = car.hdg.clamp(-55, 55);

    // Throttle / brake / coast
    if throttle == 2 {
        car.spd += ACCEL;
    } else if throttle == 0 {
        car.spd -= BRAKE;
    } else {
        car.spd -= DRAG;
    }

    // Grass / barrier
    let alat = car.lat.abs();
    if alat > HALF_ASPHALT {
        car.spd -= GRASS_DRAG;
        if alat > BARRIER {
            // Bounce
            car.lat = if car.lat > 0 { BARRIER - 2 } else { -(BARRIER - 2) };
            car.hdg = -car.hdg / 2;
            car.spd = (car.spd / 2).max(0);
        }
    }
    // Corner speed scrub if heading high
    let curv = curvature_at(car.s);
    if car.spd > 18 && curv >= 6 && car.hdg.abs() < 8 {
        // understeer scrub when not turning enough into corner
        car.spd -= 1;
    }
    car.spd = car.spd.clamp(0, MAX_SPEED);

    // Integrate
    let forward = (car.spd * icos(car.hdg)) / 100;
    let lateral = (car.spd * isin(car.hdg)) / 100;
    if forward > 0 {
        car.s = car.s.saturating_add(forward as u32);
    }
    car.lat = (car.lat + lateral).clamp(-(BARRIER + 4), BARRIER + 4);
}

fn ai_input(seed: u64, car_id: u32, tick: u32, car: Car) -> (u32, u32) {
    let n = mix(seed, car_id as u64 * 1009 + tick as u64 * 17);
    let curv = curvature_at(car.s);
    let target_spd = if curv >= 7 {
        14
    } else if curv >= 5 {
        18
    } else {
        24
    };
    // Target slight inside on corners
    let target_lat: i32 = if curv >= 6 {
        if n % 2 == 0 { -10 } else { 10 }
    } else {
        ((mix(seed, 40 + car_id as u64) % 21) as i32) - 10
    };

    let mut steer = 1u32;
    if car.lat > target_lat + 4 || car.hdg > 6 {
        steer = 0; // left
    } else if car.lat < target_lat - 4 || car.hdg < -6 {
        steer = 2;
    }
    // Also steer into heading correction
    if car.hdg > 12 {
        steer = 0;
    } else if car.hdg < -12 {
        steer = 2;
    }

    let throttle = if car.spd > target_spd + 2 {
        0u32 // brake
    } else if car.spd < target_spd - 1 {
        2u32 // accel
    } else {
        1u32 // coast
    };
    (steer, throttle)
}

fn replay(seed: u64, inputs: &Vec<u32>, jumped: bool) -> Result<Outcome, Error> {
    let mut cars = [Car {
        s: 0,
        lat: 0,
        hdg: 0,
        spd: 0,
        finished_tick: 0,
    }; GRID_SIZE as usize];

    for i in 0..GRID_SIZE as usize {
        // Grid stagger
        cars[i].s = 0;
        cars[i].lat = ((mix(seed, 50 + i as u64) % 41) as i32) - 20;
        cars[i].spd = if jumped && i == 0 { 0 } else { 6 };
        cars[i].hdg = 0;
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
        if jumped && tick < 40 && throttle == 2 {
            throttle = 1; // stall
        }
        step_car(&mut cars[0], steer, throttle);

        for i in 1..GRID_SIZE as usize {
            let (s, t) = ai_input(seed, i as u32, tick, cars[i]);
            step_car(&mut cars[i], s, t);
        }

        // Soft separation
        for i in 0..GRID_SIZE as usize {
            for j in (i + 1)..GRID_SIZE as usize {
                if cars[i].finished_tick > 0 || cars[j].finished_tick > 0 {
                    continue;
                }
                let ds = cars[i].s.abs_diff(cars[j].s);
                let dlat = (cars[i].lat - cars[j].lat).unsigned_abs();
                if ds < 18 && dlat < 16 {
                    if cars[i].s >= cars[j].s {
                        cars[j].lat += if cars[j].lat >= 0 { 6 } else { -6 };
                        cars[j].spd = (cars[j].spd - 2).max(0);
                    } else {
                        cars[i].lat += if cars[i].lat >= 0 { 6 } else { -6 };
                        cars[i].spd = (cars[i].spd - 2).max(0);
                    }
                }
            }
        }

        tick += 1;
        for c in cars.iter_mut() {
            if c.finished_tick == 0 && c.s >= RACE_DIST {
                c.finished_tick = tick;
                c.s = RACE_DIST;
            }
        }
        if cars.iter().all(|c| c.finished_tick > 0) {
            break;
        }
        if cars[0].finished_tick > 0 && tick >= cars[0].finished_tick.saturating_add(80) {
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
        progress: cars[0].s.min(RACE_DIST),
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
