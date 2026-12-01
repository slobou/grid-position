export type Team = {
  id: number;
  name: string;
  short: string;
  primary: string;
  secondary: string;
  accent: string;
};

/** Invented Costa Rican–flavored scuderias — no trademarked F1 teams. */
export const TEAMS: Team[] = [
  {
    id: 0,
    name: "Arenal Apex",
    short: "ARN",
    primary: "#0d9488",
    secondary: "#f97316",
    accent: "#042f2e",
  },
  {
    id: 1,
    name: "Cerro Verde",
    short: "CVR",
    primary: "#16a34a",
    secondary: "#eab308",
    accent: "#052e16",
  },
  {
    id: 2,
    name: "Pacífico Speed",
    short: "PAC",
    primary: "#0284c7",
    secondary: "#f8fafc",
    accent: "#0c4a6e",
  },
  {
    id: 3,
    name: "Volcán Racing",
    short: "VOL",
    primary: "#e11d48",
    secondary: "#1c1917",
    accent: "#fff1f2",
  },
  {
    id: 4,
    name: "Tico Torque",
    short: "TTO",
    primary: "#06b6d4",
    secondary: "#d946ef",
    accent: "#083344",
  },
  {
    id: 5,
    name: "Selva Grid",
    short: "SLV",
    primary: "#84cc16",
    secondary: "#1e3a5f",
    accent: "#f7fee7",
  },
];

export function teamById(id: number): Team {
  return TEAMS[id % TEAMS.length];
}

/** Rival liveries for AI cars (indices 1..GRID-1). */
export const AI_COLORS = [
  "#64748b",
  "#f59e0b",
  "#8b5cf6",
  "#14b8a6",
  "#ef4444",
  "#3b82f6",
  "#a3e635",
  "#ec4899",
  "#78716c",
];
