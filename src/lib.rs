//! Grid Position — F1 Lights Out + pixel race on Soroban.
//!
//! Temporary race window (`expires_at`) is fixed and never renewed — finish
//! before it expires or the entry is gone. Instance + persistent TTLs are
//! extended on every *write* (reads are simulations and do not persist).
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, BytesN,
    ContractExecutable, Env, Vec,
};

pub const TEAM_COUNT: u32 = 10;
pub const TRACK_COUNT: u32 = 5;
pub const GRID_SIZE: u32 = 10;
pub const MIN_REACTION_MS: u32 = 100;
pub const MAX_REACTION_MS: u32 = 8_000;
pub const JUMP_RANK_MS: u32 = 9_999;
pub const MIN_RACE_MS: u32 = 12_000;
pub const MAX_RACE_MS: u32 = 240_000;
pub const JUMP_RACE_PENALTY_MS: u32 = 2_000;
pub const LEADERBOARD_CAP: u32 = 10;

/// ~10 min fixed race window (never renewed). Ledger ≈ 5s.
pub const RACE_TTL: u32 = 120;
/// Slack (seconds) when comparing wall time to claimed race_ms.
pub const TIME_SLACK_SECS: u64 = 2;

/// ~1 day / ~30 days — season & wins.
pub const SCORE_TTL_THRESHOLD: u32 = 17_280;
pub const SCORE_TTL_EXTEND_TO: u32 = 518_400;
/// ~2 days / ~60 days — shared boards.
pub const BOARD_TTL_THRESHOLD: u32 = 34_560;
pub const BOARD_TTL_EXTEND_TO: u32 = 1_036_800;
/// Instance + WASM footprint: ~29 d threshold / ~30 d extend (on every write).
pub const INSTANCE_TTL_THRESHOLD: u32 = 17_280 * 29;
pub const INSTANCE_TTL_EXTEND_TO: u32 = 17_280 * 30;

pub const POINTS: [u32; 10] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

/// 1 Testnet XLM entry (stroops).
pub const ENTRY_FEE: i128 = 10_000_000;
/// Max share of the track pool paid out in a single race (35%).
pub const POOL_PAYOUT_CAP_BPS: i128 = 3_500;
/// Place payouts as fractions of ENTRY_FEE (bps of entry).
pub const PAY_P1_BPS: i128 = 5_000; // 0.50 XLM
pub const PAY_P2_BPS: i128 = 3_000; // 0.30 XLM
pub const PAY_P3_BPS: i128 = 1_500; // 0.15 XLM
/// Bonus for a new #1 track record (bps of entry).
pub const RECORD_BONUS_BPS: i128 = 1_000; // 0.10 XLM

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
    /// Absolute ledger sequence when temporary race storage expires.
    pub expires_at: u32,
    /// Ledger unix timestamp at `start_race` (for TooFast checks).
    pub started_ts: u64,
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
    /// XLM stroops paid from the track pool (0 if none).
    pub payout: i128,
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
    Admin,
    Token,
    Pool(u32),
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
    RaceExpired = 9,
    TooFast = 10,
    NotAdmin = 11,
    BadFee = 12,
    BadPlace = 13,
}

#[contract]
pub struct GridPosition;

#[contractimpl]
impl GridPosition {
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Token, &token);
        extend_instance(&env);
    }

    pub fn start_race(env: Env, player: Address, team: u32, track: u32) -> Result<Race, Error> {
        player.require_auth();
        if team >= TEAM_COUNT {
            return Err(Error::BadTeam);
        }
        if track >= TRACK_COUNT {
            return Err(Error::BadTrack);
        }
        // Entry fee → per-track prize pool (native XLM SAC).
        take_entry(&env, &player, track)?;
        let key = DataKey::Race(player.clone());
        let temp = env.storage().temporary();
        if temp.has(&key) {
            let existing: Race = temp.get(&key).unwrap();
            if existing.status == RaceStatus::Active {
                if env.ledger().sequence() <= existing.expires_at {
                    return Err(Error::AlreadyRacing);
                }
                // Expired active race — free the slot.
                temp.remove(&key);
            }
        }
        let seq = env.ledger().sequence();
        let race = Race {
            player: player.clone(),
            seed: make_seed(&env),
            team,
            track,
            status: RaceStatus::Active,
            started_ledger: seq,
            expires_at: seq.saturating_add(RACE_TTL),
            started_ts: env.ledger().timestamp(),
        };
        temp.set(&key, &race);
        // Fixed window: threshold == extend-to, never renewed on submit/abandon.
        temp.extend_ttl(&key, RACE_TTL, RACE_TTL);
        // Touch shared boards so they stay alive even without a new record.
        bump_board(&env, track);
        bump_starts(&env, track);
        extend_instance(&env);
        env.events().publish(
            (symbol_short!("race"), symbol_short!("start"), player.clone()),
            (race.seed, team, track, race.expires_at),
        );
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
        if env.ledger().sequence() > race.expires_at {
            temp.remove(&key);
            return Err(Error::RaceExpired);
        }
        race.status = RaceStatus::Abandoned;
        temp.set(&key, &race);
        // Do not renew TTL — window keeps ticking.
        extend_instance(&env);
        env.events().publish(
            (symbol_short!("race"), symbol_short!("abandon"), player),
            (race.team, race.track),
        );
        Ok(race)
    }

    /// Finish after lights + drive. `reaction_ms == 0` is a jump start.
    /// `place` is the live-sim finishing position (1..=GRID_SIZE), client-reported
    /// and only bounds-checked on chain — same honesty model as race_ms.
    pub fn submit_race(
        env: Env,
        player: Address,
        reaction_ms: u32,
        race_ms: u32,
        place: u32,
    ) -> Result<RaceResult, Error> {
        player.require_auth();
        let key = DataKey::Race(player.clone());
        let temp = env.storage().temporary();
        let race: Race = temp.get(&key).ok_or(Error::NoActiveRace)?;
        if race.status != RaceStatus::Active {
            return Err(Error::RaceFinished);
        }
        if env.ledger().sequence() > race.expires_at {
            temp.remove(&key);
            return Err(Error::RaceExpired);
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
        if place < 1 || place > GRID_SIZE {
            return Err(Error::BadPlace);
        }

        // Ledger wall-clock must cover claimed race duration (minus small slack).
        let elapsed = env.ledger().timestamp().saturating_sub(race.started_ts);
        let need = (race_ms as u64 / 1000).saturating_sub(TIME_SLACK_SECS);
        if elapsed < need {
            return Err(Error::TooFast);
        }

        let jumped = reaction_ms == 0;
        let effective_race = if jumped {
            race_ms.saturating_add(JUMP_RACE_PENALTY_MS).min(MAX_RACE_MS)
        } else {
            race_ms
        };
        let points = POINTS[(place - 1) as usize];

        // Free temporary slot immediately — do not renew race TTL.
        temp.remove(&key);

        touch_season(
            &env,
            &player,
            place,
            points,
            if jumped { JUMP_RANK_MS } else { reaction_ms },
            effective_race,
            jumped,
        );
        let mut new_record = false;
        if !jumped {
            new_record = touch_leaderboard(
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

        let payout = pay_prize(&env, &player, race.track, place, new_record)?;
        extend_instance(&env);

        env.events().publish(
            (symbol_short!("race"), symbol_short!("finish"), player.clone()),
            (place, points, effective_race),
        );
        if new_record {
            env.events().publish(
                (symbol_short!("race"), symbol_short!("record"), player.clone()),
                (effective_race, race.track, place),
            );
        }
        if payout > 0 {
            env.events().publish(
                (symbol_short!("race"), symbol_short!("payout"), player.clone()),
                (payout, race.track, place),
            );
        }

        Ok(RaceResult {
            place,
            points,
            reaction_ms,
            race_ms: effective_race,
            jumped,
            status: RaceStatus::Finished,
            payout,
        })
    }

    pub fn get_race(env: Env, player: Address) -> Result<Race, Error> {
        let key = DataKey::Race(player);
        let temp = env.storage().temporary();
        let race: Race = temp.get(&key).ok_or(Error::NoActiveRace)?;
        if race.status == RaceStatus::Active && env.ledger().sequence() > race.expires_at {
            return Err(Error::RaceExpired);
        }
        Ok(race)
    }

    pub fn get_season(env: Env, player: Address) -> SeasonBoard {
        env.storage()
            .persistent()
            .get(&DataKey::Season(player))
            .unwrap_or(empty_season())
    }

    pub fn global_wins(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::GlobalWins)
            .unwrap_or(0u32)
    }

    pub fn grid_size(_env: Env) -> u32 {
        GRID_SIZE
    }

    /// Fastest races for a track (simulation — does not persist TTL bumps).
    pub fn leaderboard(env: Env, track: u32) -> Vec<LeaderboardEntry> {
        if track >= TRACK_COUNT {
            return Vec::new(&env);
        }
        load_board(&env, track)
    }

    /// Fastest starts for a track (simulation — does not persist TTL bumps).
    pub fn starts_leaderboard(env: Env, track: u32) -> Vec<StartEntry> {
        if track >= TRACK_COUNT {
            return Vec::new(&env);
        }
        load_starts(&env, track)
    }

    /// Submitted write that extends board + instance TTL (reads alone cannot).
    pub fn bump_leaderboard(env: Env, track: u32) {
        if track >= TRACK_COUNT {
            return;
        }
        bump_board(&env, track);
        bump_starts(&env, track);
        extend_instance(&env);
    }

    pub fn track_count(_env: Env) -> u32 {
        TRACK_COUNT
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    pub fn entry_fee(_env: Env) -> i128 {
        ENTRY_FEE
    }

    pub fn pool(env: Env, track: u32) -> i128 {
        if track >= TRACK_COUNT {
            return 0;
        }
        env.storage()
            .instance()
            .get(&DataKey::Pool(track))
            .unwrap_or(0i128)
    }

    /// Admin seeds a track prize pool with native XLM.
    pub fn fund_pool(env: Env, track: u32, amount: i128) -> Result<i128, Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotAdmin)?;
        admin.require_auth();
        if track >= TRACK_COUNT || amount <= 0 {
            return Err(Error::BadFee);
        }
        let token_addr: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let tok = token::Client::new(&env, &token_addr);
        tok.transfer(&admin, &env.current_contract_address(), &amount);
        let key = DataKey::Pool(track);
        let bal: i128 = env.storage().instance().get(&key).unwrap_or(0);
        let next = bal.checked_add(amount).ok_or(Error::BadFee)?;
        env.storage().instance().set(&key, &next);
        extend_instance(&env);
        Ok(next)
    }

    /// Replace WASM in place (keeps storage). Admin only.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotAdmin)?;
        admin.require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(new_wasm_hash));
        extend_instance(&env);
        Ok(())
    }
}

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

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn take_entry(env: &Env, player: &Address, track: u32) -> Result<(), Error> {
    let token_addr: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    let tok = token::Client::new(env, &token_addr);
    tok.transfer(player, &env.current_contract_address(), &ENTRY_FEE);
    let key = DataKey::Pool(track);
    let bal: i128 = env.storage().instance().get(&key).unwrap_or(0);
    let next = bal.checked_add(ENTRY_FEE).ok_or(Error::BadFee)?;
    env.storage().instance().set(&key, &next);
    Ok(())
}

fn place_payout_bps(place: u32) -> i128 {
    match place {
        1 => PAY_P1_BPS,
        2 => PAY_P2_BPS,
        3 => PAY_P3_BPS,
        _ => 0,
    }
}

fn pay_prize(
    env: &Env,
    player: &Address,
    track: u32,
    place: u32,
    new_record: bool,
) -> Result<i128, Error> {
    let key = DataKey::Pool(track);
    let pool: i128 = env.storage().instance().get(&key).unwrap_or(0);
    if pool <= 0 {
        return Ok(0);
    }
    let mut want = ENTRY_FEE
        .checked_mul(place_payout_bps(place))
        .ok_or(Error::BadFee)?
        / 10_000;
    if new_record {
        want = want
            .checked_add(ENTRY_FEE.checked_mul(RECORD_BONUS_BPS).ok_or(Error::BadFee)? / 10_000)
            .ok_or(Error::BadFee)?;
    }
    if want <= 0 {
        return Ok(0);
    }
    let cap = pool
        .checked_mul(POOL_PAYOUT_CAP_BPS)
        .ok_or(Error::BadFee)?
        / 10_000;
    let pay = want.min(cap).min(pool);
    if pay <= 0 {
        return Ok(0);
    }
    let token_addr: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    let tok = token::Client::new(env, &token_addr);
    tok.transfer(&env.current_contract_address(), player, &pay);
    env.storage().instance().set(&key, &(pool - pay));
    Ok(pay)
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
        let inst = env.storage().instance();
        let w: u32 = inst.get(&DataKey::GlobalWins).unwrap_or(0);
        inst.set(&DataKey::GlobalWins, &(w + 1));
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

/// Returns true when this race becomes (or stays) the track #1 record.
fn touch_leaderboard(
    env: &Env,
    player: &Address,
    reaction_ms: u32,
    race_ms: u32,
    team: u32,
    track: u32,
    place: u32,
    points: u32,
) -> bool {
    let persist = env.storage().persistent();
    let key = DataKey::Leaderboard(track);
    let old = load_board(env, track);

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
        return false;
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

    let is_record = capped.len() > 0 && capped.get(0).unwrap().player == *player;
    persist.set(&key, &capped);
    persist.extend_ttl(&key, BOARD_TTL_THRESHOLD, BOARD_TTL_EXTEND_TO);
    is_record
}

#[cfg(test)]
mod test;
