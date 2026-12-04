//! Grid Position — F1 Lights Out (reaction start) on Soroban.
//!
//! `start_race` stores seed + team (short temporary TTL).
//! `submit_reaction` ranks the player vs a seeded grid by reaction ms,
//! awards place points, and writes season stats (long persistent TTL).
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env};

pub const TEAM_COUNT: u32 = 10;
pub const GRID_SIZE: u32 = 10;
pub const MIN_REACTION_MS: u32 = 100;
pub const MAX_REACTION_MS: u32 = 8_000;
/// Jump starts are ranked as if they reacted this slowly (last places).
pub const JUMP_RANK_MS: u32 = 9_999;

pub const RUN_TTL_THRESHOLD: u32 = 120;
pub const RUN_TTL_EXTEND_TO: u32 = 300;
pub const SCORE_TTL_THRESHOLD: u32 = 17_280;
pub const SCORE_TTL_EXTEND_TO: u32 = 518_400;

pub const POINTS: [u32; 10] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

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
    pub best_reaction_ms: u32,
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
    BadReaction = 4,
    BadTeam = 5,
    ImpossibleReaction = 6,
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

    pub fn submit_reaction(env: Env, player: Address, reaction_ms: u32) -> Result<RaceResult, Error> {
        player.require_auth();
        let key = DataKey::Race(player.clone());
        let temp = env.storage().temporary();
        let mut race: Race = temp.get(&key).ok_or(Error::NoActiveRace)?;
        if race.status != RaceStatus::Active {
            return Err(Error::RaceFinished);
        }
        if reaction_ms > 0 && reaction_ms < MIN_REACTION_MS {
            return Err(Error::ImpossibleReaction);
        }
        if reaction_ms > MAX_REACTION_MS && reaction_ms != 0 {
            return Err(Error::BadReaction);
        }
        // reaction_ms == 0 → jump start
        let jumped = reaction_ms == 0;
        let (place, points) = rank_grid(race.seed, reaction_ms, jumped);

        race.status = RaceStatus::Finished;
        temp.set(&key, &race);
        temp.extend_ttl(&key, RUN_TTL_THRESHOLD, RUN_TTL_EXTEND_TO);
        touch_season(&env, &player, place, points, if jumped { JUMP_RANK_MS } else { reaction_ms });

        Ok(RaceResult {
            place,
            points,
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

    pub fn grid_size(_env: Env) -> u32 {
        GRID_SIZE
    }
}

/// Rival reactions from seed; player inserted by reaction (jump → last).
pub fn rank_grid(seed: u64, reaction_ms: u32, jumped: bool) -> (u32, u32) {
    let player_ms = if jumped { JUMP_RANK_MS } else { reaction_ms };
    let mut times = [0u32; GRID_SIZE as usize];
    times[0] = player_ms;
    for i in 1..GRID_SIZE as usize {
        // 160–439 ms typical F1 starts
        times[i] = 160 + (mix(seed, 100 + i as u64) % 280) as u32;
    }
    // Place = 1 + how many rivals are strictly faster
    let mut better = 0u32;
    for i in 1..GRID_SIZE as usize {
        if times[i] < player_ms {
            better += 1;
        }
    }
    let place = better + 1;
    let points = if place >= 1 && place <= 10 {
        POINTS[(place - 1) as usize]
    } else {
        0
    };
    // Jump start: still get points for place but place is last-ish
    (place, points)
}

pub fn rival_reaction(seed: u64, rival_index: u32) -> u32 {
    160 + (mix(seed, 100 + rival_index as u64) % 280) as u32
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
        best_reaction_ms: 9_999,
        races: 0,
        last_race_ledger: 0,
    }
}

fn touch_season(env: &Env, player: &Address, place: u32, points: u32, reaction_ms: u32) {
    let key = DataKey::Season(player.clone());
    let persist = env.storage().persistent();
    let mut board = persist.get(&key).unwrap_or(empty_season());
    board.points = board.points.saturating_add(points);
    board.races = board.races.saturating_add(1);
    board.last_race_ledger = env.ledger().sequence();
    if place < board.best_place {
        board.best_place = place;
    }
    if reaction_ms < board.best_reaction_ms && reaction_ms > 0 {
        board.best_reaction_ms = reaction_ms;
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
