export type Team = {
  id: number;
  name: string;
  short: string;
  primary: string;
  secondary: string;
  accent: string;
};

/** 2024/25-style grid liveries drawn in CSS/canvas (educational). */
export const TEAMS: Team[] = [
  { id: 0, name: "Ferrari", short: "FER", primary: "#e10600", secondary: "#fff200", accent: "#1a0505" },
  { id: 1, name: "Mercedes", short: "MER", primary: "#00d2be", secondary: "#c0c0c0", accent: "#0a1f1c" },
  { id: 2, name: "Red Bull Racing", short: "RBR", primary: "#1e41ff", secondary: "#ffd200", accent: "#060a2e" },
  { id: 3, name: "McLaren", short: "MCL", primary: "#ff8000", secondary: "#111111", accent: "#2a1000" },
  { id: 4, name: "Aston Martin", short: "AMR", primary: "#00665e", secondary: "#cedc00", accent: "#021412" },
  { id: 5, name: "Alpine", short: "ALP", primary: "#0090ff", secondary: "#ff87bc", accent: "#041428" },
  { id: 6, name: "Williams", short: "WIL", primary: "#00a0de", secondary: "#ffffff", accent: "#041820" },
  { id: 7, name: "Haas", short: "HAA", primary: "#ffffff", secondary: "#e10600", accent: "#111111" },
  { id: 8, name: "Racing Bulls", short: "RB", primary: "#1434cb", secondary: "#ffffff", accent: "#060a2e" },
  { id: 9, name: "Kick Sauber", short: "SAU", primary: "#00e701", secondary: "#111111", accent: "#041204" },
];

export function teamById(id: number): Team {
  return TEAMS[((id % TEAMS.length) + TEAMS.length) % TEAMS.length];
}

/** Rival cars use the remaining team liveries. */
export function rivalTeam(playerTeamId: number, carIndex: number): Team {
  // carIndex 1..9 maps to other teams
  const others = TEAMS.filter((t) => t.id !== playerTeamId);
  return others[(carIndex - 1) % others.length];
}
