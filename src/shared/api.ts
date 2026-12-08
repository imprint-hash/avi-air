export type Sky = 'clear' | 'golden' | 'storm';
export const SKIES: Sky[] = ['clear', 'golden', 'storm'];

export const SKY_MESSAGES = [
  'gg',
  'first try!',
  'that last ring',
  'see you tomorrow',
  'smooth landing',
  'wheee',
] as const;

export type SkyNote = { user: string; msg: number };

export type BoardRow = { user: string; ms: number; avatar: string | null };

export type InitResponse = {
  type: 'init';
  postId: string;
  username: string | null;
  avatar: string | null;
  day: number;
  sky: Sky;
  pilotsToday: number;
  ranked: boolean; // has this player already landed today's counted flight?
  myBest: number | null;
  streak: number;
  board: BoardRow[];
  notes: SkyNote[];
  votes: Record<Sky, number>;
  myVote: Sky | null;
  ghosts: { user: string; avatar: string | null; path: number[] }[];
  channel: string; // realtime channel for live races on this post today
};

export type FinishRequest = {
  ms: number;
  rings: number;
  stars: number;
  path: number[]; // flattened [u, x, y] every 0.25 s
};

export type FinishResponse = {
  type: 'finish';
  ranked: boolean;
  rank: number | null;
  pilotsToday: number;
  streak: number;
  flair: string | null;
  board: BoardRow[];
};

export type NoteRequest = { msg: number };
export type VoteRequest = { sky: Sky };
export type VoteResponse = { votes: Record<Sky, number>; myVote: Sky };

// ---- live racing (Devvit realtime) ----
export type LiveMsg =
  | { kind: 'here'; user: string; avatar: string | null } // in the lobby
  | { kind: 'go'; by: string; at: number; race: string } // race starts at server time `at`
  | { kind: 'pos'; user: string; avatar: string | null; race: string; u: number; x: number; y: number; done?: number; out?: boolean };
export type LobbyRequest = { kind: 'here' } | { kind: 'go' } | { kind: 'pos'; race: string; u: number; x: number; y: number; done?: number; out?: boolean };
export type LobbyResponse = { ok: boolean; now: number; at?: number; race?: string };

// ---- daily course identity ----
export const EPOCH = Date.UTC(2026, 11, 8); // day 1 = 8 Dec 2026 (UTC)
export const dayOf = (t: number) => Math.floor((t - EPOCH) / 86400000) + 1;
const NAME_A = ['Pine', 'Copper', 'Falcon', 'Glacier', 'Harbor', 'Ember', 'Willow', 'Granite', 'Kestrel', 'Lantern', 'Maple', 'Orchard', 'Pebble', 'Quartz', 'Raven', 'Saffron', 'Thistle', 'Juniper', 'Cobalt', 'Heron', 'Marigold', 'Slate', 'Comet', 'Bramble'];
const NAME_B = ['Ridge', 'Run', 'Pass', 'Loop', 'Gap', 'Drop', 'Bend', 'Gorge', 'Spiral', 'Narrows', 'Sprint', 'Crossing', 'Climb'];
export const courseName = (day: number) => `${NAME_A[(day * 7 + 3) % NAME_A.length]} ${NAME_B[(day * 5 + 1) % NAME_B.length]}`;

export type SplashResponse = { day: number; name: string; pilotsToday: number; yesterday: { user: string; ms: number } | null };
