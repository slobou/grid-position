//! Grid Position — top-down Formula-style race on Soroban.
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env};

pub const TEAM_COUNT: u32 = 6;
pub const GRID_SIZE: u32 = 10;
pub const LAPS: u32 = 2;
pub const TRACK_LEN: u32 = 80;
pub const RACE_DIST: u32 = LAPS * TRACK_LEN;
pub const LANE_MAX: u32 = 4;
pub const MAX_TICKS: u32 = 220;
pub const MAX_SPEED: u32 = 4;

pub const IN_LEFT: u32 = 0;
pub const IN_RIGHT: u32 = 1;
pub const IN_ACCEL: u32 = 2;
pub const IN_BRAKE: u32 = 3;
pub const IN_COAST: u32 = 4;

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
    pub fn race_distance(_env: Env) -> u32 { RACE_DIST }
    pub fn grid_size(_env: Env) -> u32 { GRID_SIZE }
}
