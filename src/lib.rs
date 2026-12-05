//! Grid Position — F1 Lights Out + pixel race on Soroban.
//!
//! `start_race` stores seed + team (short temporary TTL).
//! `submit_race` takes reaction_ms + race_ms, ranks vs a seeded grid by race time,
//! awards place points, writes season stats, and updates the global
//! fastest-race leaderboard (long persistent TTL).
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Vec};

pub const TEAM_COUNT: u32 = 10;
pub const TRACK_COUNT: u32 = 5;
pub const GRID_SIZE: u32 = 10;
pub const MIN_REACTION_MS: u32 = 100;
pub const MAX_REACTION_MS: u32 = 8_000;
/// Jump starts are ranked as if they reacted this slowly (legacy reaction grid).
pub const JUMP_RANK_MS: u32 = 9_999;
pub const MIN_RACE_MS: u32 = 12_000;
pub const MAX_RACE_MS: u32 = 240_000;
/// Jump-start penalty applied to race time for ranking / board exclusion.
pub const JUMP_RACE_PENALTY_MS: u32 = 2_000;
pub const LEADERBOARD_CAP: u32 = 10;

pub const RUN_TTL_THRESHOLD: u32 = 120;
pub const RUN_TTL_EXTEND_TO: u32 = 300;
pub const SCORE_TTL_THRESHOLD: u32 = 17_280;
pub const SCORE_TTL_EXTEND_TO: u32 = 518_400;
/// Shared global board — longest-lived persistent TTL (bumped on write + read).
pub const BOARD_TTL_THRESHOLD: u32 = 34_560;
pub const BOARD_TTL_EXTEND_TO: u32 = 1_036_800;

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
    pub track: u32,
    pub status: RaceStatus,
    pub started_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RaceResult {
    pub place: u32,
    pub points: u32,
    pub reaction_ms: u32,
    pub race_ms: u32,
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
    pub best_race_ms: u32,
    pub races: u32,
    pub last_race_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LeaderboardEntry {
    pub player: Address,
    pub reaction_ms: u32,
    pub race_ms: u32,
    pub team: u32,
    pub track: u32,
    pub place: u32,
    pub points: u32,
    pub ledger: u32,
}

/// Fastest Starts board — best valid reaction + team (Santiago).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StartEntry {
    pub player: Address,
    pub reaction_ms: u32,
    pub team: u32,
    pub track: u32,
    pub ledger: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Race(Address),
    Season(Address),
    GlobalWins,
    Leaderboard(u32),
    StartsBoard(u32),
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
    BadRaceTime = 7,
    BadTrack = 8,
}

#[contract]
pub struct GridPosition;

#[contractimpl]
impl GridPosition {
    pub fn __constructor(_env: Env) {}

    pub fn start_race(env: Env, player: Address, team: u32, track: u32) -> Result<Race, Error> {
        player.require_auth();
        if team >= TEAM_COUNT {
            return Err(Error::BadTeam);
        }
        if track >= TRACK_COUNT {
            return Err(Error::BadTrack);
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
            track,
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

    /// Finish after lights + drive. `reaction_ms == 0` is a jump start.
    pub fn submit_race(
        env: Env,
        player: Address,
        reaction_ms: u32,
        race_ms: u32,
    ) -> Result<RaceResult, Error> {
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
        if race_ms < MIN_RACE_MS || race_ms > MAX_RACE_MS {
            return Err(Error::BadRaceTime);
        }

        let jumped = reaction_ms == 0;
        let effective_race = if jumped {
            race_ms.saturating_add(JUMP_RACE_PENALTY_MS).min(MAX_RACE_MS)
        } else {
            race_ms
        };
        let (place, points) = rank_race(race.seed, effective_race);

        race.status = RaceStatus::Finished;
        temp.set(&key, &race);
        temp.extend_ttl(&key, RUN_TTL_THRESHOLD, RUN_TTL_EXTEND_TO);
        touch_season(
            &env,
            &player,
            place,
            points,
            if jumped { JUMP_RANK_MS } else { reaction_ms },
            effective_race,
            jumped,
        );
        if !jumped {
            touch_leaderboard(
                &env,
                &player,
                reaction_ms,
                effective_race,
                race.team,
                race.track,
                place,
                points,
            );
            touch_starts_board(&env, &player, reaction_ms, race.team, race.track);
        }

        Ok(RaceResult {
            place,
            points,
            reaction_ms,
            race_ms: effective_race,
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

    /// Fastest races for a track (ascending race_ms). Extends board TTL.
    pub fn leaderboard(env: Env, track: u32) -> Vec<LeaderboardEntry> {
        if track >= TRACK_COUNT {
            return Vec::new(&env);
        }
        let board = load_board(&env, track);
        bump_board(&env, track);
        board
    }

    /// Fastest starts for a track (ascending reaction_ms).
    pub fn starts_leaderboard(env: Env, track: u32) -> Vec<StartEntry> {
        if track >= TRACK_COUNT {
            return Vec::new(&env);
        }
        let board = load_starts(&env, track);
        bump_starts(&env, track);
        board
    }

    /// Cheap TTL bump for both boards on a track.
    pub fn bump_leaderboard(env: Env, track: u32) {
        if track >= TRACK_COUNT {
            return;
        }
        bump_board(&env, track);
        bump_starts(&env, track);
    }

    pub fn track_count(_env: Env) -> u32 {
        TRACK_COUNT
    }
}

/// Rival race times from seed; player inserted by race_ms.
pub fn rank_race(seed: u64, race_ms: u32) -> (u32, u32) {
    let mut better = 0u32;
    for i in 1..GRID_SIZE as usize {
        let rival = rival_race_ms(seed, i as u32);
        if rival < race_ms {
            better += 1;
        }
    }
    let place = better + 1;
    let points = if place >= 1 && place <= 10 {
        POINTS[(place - 1) as usize]
    } else {
        0
    };
    (place, points)
}

/// Legacy reaction grid (kept for client timing tower / tests).
pub fn rank_grid(seed: u64, reaction_ms: u32, jumped: bool) -> (u32, u32) {
    let player_ms = if jumped { JUMP_RANK_MS } else { reaction_ms };
    let mut better = 0u32;
    for i in 1..GRID_SIZE as usize {
        if rival_reaction(seed, i as u32) < player_ms {
            better += 1;
        }
    }
    let place = better + 1;
    let points = if place >= 1 && place <= 10 {
        POINTS[(place - 1) as usize]
    } else {
        0
    };
    (place, points)
}

pub fn rival_reaction(seed: u64, rival_index: u32) -> u32 {
    160 + (mix(seed, 100 + rival_index as u64) % 280) as u32
}

pub fn rival_race_ms(seed: u64, rival_index: u32) -> u32 {
    MIN_RACE_MS + 8_000 + (mix(seed, 200 + rival_index as u64) % 55_000) as u32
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
        best_race_ms: MAX_RACE_MS,
        races: 0,
        last_race_ledger: 0,
    }
}

fn touch_season(
    env: &Env,
    player: &Address,
    place: u32,
    points: u32,
    reaction_ms: u32,
    race_ms: u32,
    jumped: bool,
) {
    let key = DataKey::Season(player.clone());
    let persist = env.storage().persistent();
    let mut board = persist.get(&key).unwrap_or(empty_season());
    board.points = board.points.saturating_add(points);
    board.races = board.races.saturating_add(1);
    board.last_race_ledger = env.ledger().sequence();
    if place < board.best_place {
        board.best_place = place;
    }
    if !jumped && reaction_ms < board.best_reaction_ms && reaction_ms > 0 {
        board.best_reaction_ms = reaction_ms;
    }
    if !jumped && race_ms < board.best_race_ms {
        board.best_race_ms = race_ms;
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

fn load_board(env: &Env, track: u32) -> Vec<LeaderboardEntry> {
    env.storage()
        .persistent()
        .get(&DataKey::Leaderboard(track))
        .unwrap_or_else(|| Vec::new(env))
}

fn bump_board(env: &Env, track: u32) {
    let persist = env.storage().persistent();
    let key = DataKey::Leaderboard(track);
    if persist.has(&key) {
        persist.extend_ttl(&key, BOARD_TTL_THRESHOLD, BOARD_TTL_EXTEND_TO);
    }
}

fn load_starts(env: &Env, track: u32) -> Vec<StartEntry> {
    env.storage()
        .persistent()
        .get(&DataKey::StartsBoard(track))
        .unwrap_or_else(|| Vec::new(env))
}

fn bump_starts(env: &Env, track: u32) {
    let persist = env.storage().persistent();
    let key = DataKey::StartsBoard(track);
    if persist.has(&key) {
        persist.extend_ttl(&key, BOARD_TTL_THRESHOLD, BOARD_TTL_EXTEND_TO);
    }
}

fn touch_starts_board(env: &Env, player: &Address, reaction_ms: u32, team: u32, track: u32) {
    let persist = env.storage().persistent();
    let key = DataKey::StartsBoard(track);
    let old = load_starts(env, track);

    let mut filtered: Vec<StartEntry> = Vec::new(env);
    let mut had_better = false;
    for i in 0..old.len() {
        let e = old.get(i).unwrap();
        if e.player == *player {
            if reaction_ms >= e.reaction_ms {
                had_better = true;
                filtered.push_back(e);
            }
        } else {
            filtered.push_back(e);
        }
    }
    if had_better {
        persist.set(&key, &filtered);
        persist.extend_ttl(&key, BOARD_TTL_THRESHOLD, BOARD_TTL_EXTEND_TO);
        return;
    }

    let entry = StartEntry {
        player: player.clone(),
        reaction_ms,
        team,
        track,
        ledger: env.ledger().sequence(),
    };

    let mut next: Vec<StartEntry> = Vec::new(env);
    let mut inserted = false;
    for i in 0..filtered.len() {
        let e = filtered.get(i).unwrap();
        if !inserted && reaction_ms < e.reaction_ms {
            next.push_back(entry.clone());
            inserted = true;
        }
        next.push_back(e);
    }
    if !inserted {
        next.push_back(entry);
    }

    let mut capped: Vec<StartEntry> = Vec::new(env);
    let lim = LEADERBOARD_CAP.min(next.len());
    for i in 0..lim {
        capped.push_back(next.get(i).unwrap());
    }

    persist.set(&key, &capped);
    persist.extend_ttl(&key, BOARD_TTL_THRESHOLD, BOARD_TTL_EXTEND_TO);
}

fn touch_leaderboard(
    env: &Env,
    player: &Address,
    reaction_ms: u32,
    race_ms: u32,
    team: u32,
    track: u32,
    place: u32,
    points: u32,
) {
    let persist = env.storage().persistent();
    let key = DataKey::Leaderboard(track);
    let old = load_board(env, track);

    // Keep one entry per player — only upgrade if this race is strictly faster.
    let mut filtered: Vec<LeaderboardEntry> = Vec::new(env);
    let mut had_better = false;
    for i in 0..old.len() {
        let e = old.get(i).unwrap();
        if e.player == *player {
            if race_ms >= e.race_ms {
                had_better = true;
                filtered.push_back(e);
            }
        } else {
            filtered.push_back(e);
        }
    }
    if had_better {
        persist.set(&key, &filtered);
        persist.extend_ttl(&key, BOARD_TTL_THRESHOLD, BOARD_TTL_EXTEND_TO);
        return;
    }

    let entry = LeaderboardEntry {
        player: player.clone(),
        reaction_ms,
        race_ms,
        team,
        track,
        place,
        points,
        ledger: env.ledger().sequence(),
    };

    // Insert sorted ascending by race_ms
    let mut next: Vec<LeaderboardEntry> = Vec::new(env);
    let mut inserted = false;
    for i in 0..filtered.len() {
        let e = filtered.get(i).unwrap();
        if !inserted && race_ms < e.race_ms {
            next.push_back(entry.clone());
            inserted = true;
        }
        next.push_back(e);
    }
    if !inserted {
        next.push_back(entry);
    }

    let mut capped: Vec<LeaderboardEntry> = Vec::new(env);
    let lim = LEADERBOARD_CAP.min(next.len());
    for i in 0..lim {
        capped.push_back(next.get(i).unwrap());
    }

    persist.set(&key, &capped);
    persist.extend_ttl(&key, BOARD_TTL_THRESHOLD, BOARD_TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
