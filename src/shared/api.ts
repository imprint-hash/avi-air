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

// ---- runs: the full daily course, a 20-second sprint of it, or a player-made course ----
export type RunKind = 'full' | 'sprint' | 'custom';
export type Ghost = { user: string; avatar: string | null; path: number[] };
export type RunInfo = { ranked: boolean; myBest: number | null; board: BoardRow[]; ghosts: Ghost[]; pilots: number };
export const SPRINT_RINGS = 6;

// ---- player-made courses ----
export type World = 'islands' | 'valley';
export type Twist = 'calm' | 'wavy' | 'wild';
export const BUILD_RINGS = 10;
export const PAD = [-7, 0, 7]; // the 3x3 pad: x columns; y rows use PAD_Y
export const PAD_Y = [5, 0, -5];
export type CourseDef = {
  name: string;
  twist: Twist;
  world: World;
  seed: number;
  rings: number[]; // pad cell 0-8 for each ring
  rocks: number[][]; // pad cells (max 3) guarding the gap after each ring
};
export type CustomInfo = CourseDef & { id: string; by: string };
export type PublishResponse = { ok: boolean; url?: string; message?: string; coins?: number };

// ---- coins and the hangar ----
export type Item = { id: string; kind: 'paint' | 'pet'; name: string; price: number; color?: number; trim?: number };
export const ITEMS: Item[] = [
  { id: 'paint-red', kind: 'paint', name: 'Signal red', price: 0, color: 0xb11a0c, trim: 0xf2e6cc },
  { id: 'paint-sky', kind: 'paint', name: 'Sky blue', price: 150, color: 0x1f6fc4, trim: 0xf4f6fa },
  { id: 'paint-mint', kind: 'paint', name: 'Mint', price: 150, color: 0x1e9e7a, trim: 0xf3efe2 },
  { id: 'paint-sun', kind: 'paint', name: 'Sunflower', price: 300, color: 0xe8a90c, trim: 0x2a2f3a },
  { id: 'paint-night', kind: 'paint', name: 'Night', price: 400, color: 0x1b2233, trim: 0xd9a441 },
  { id: 'paint-candy', kind: 'paint', name: 'Candy', price: 600, color: 0xe0558f, trim: 0xfff4fa },
  { id: 'pet-none', kind: 'pet', name: 'Fly solo', price: 0 },
  { id: 'pet-cat', kind: 'pet', name: 'Cat', price: 300 },
  { id: 'pet-dog', kind: 'pet', name: 'Dog', price: 500 },
  { id: 'pet-bunny', kind: 'pet', name: 'Bunny', price: 800 },
  { id: 'pet-fox', kind: 'pet', name: 'Fox', price: 1200 },
  { id: 'pet-owl', kind: 'pet', name: 'Owl', price: 2000 },
];
export type Profile = { coins: number; own: string[]; paint: string; pet: string };
export type ShopResponse = { ok: boolean; profile: Profile; message?: string };
export type ShopRequest = { item: string };

export type InitResponse = {
  type: 'init';
  postId: string;
  username: string | null;
  avatar: string | null;
  day: number;
  sky: Sky;
  streak: number;
  notes: SkyNote[];
  votes: Record<Sky, number>;
  myVote: Sky | null;
  channel: string; // realtime channel for live races on this post today
  start: RunKind; // which run this post opens on
  runs: Partial<Record<RunKind, RunInfo>>;
  custom: CustomInfo | null;
  profile: Profile;
};

export type FinishRequest = {
  run: RunKind;
  ms: number;
  rings: number;
  stars: number;
  path: number[]; // flattened [u, x, y] every 0.25 s
};

export type FinishResponse = {
  type: 'finish';
  ranked: boolean;
  rank: number | null;
  pilots: number;
  streak: number;
  flair: string | null;
  board: BoardRow[];
  earned: number;
  coins: number;
};

export type NoteRequest = { msg: number };
export type VoteRequest = { sky: Sky };
export type VoteResponse = { votes: Record<Sky, number>; myVote: Sky };

// ---- live racing (Devvit realtime) ----
export type LiveMsg =
  | { kind: 'here'; user: string; avatar: string | null } // in the lobby
  | { kind: 'go'; by: string; at: number; race: string; run?: RunKind } // race starts at server time `at`
  | { kind: 'pos'; user: string; avatar: string | null; race: string; u: number; x: number; y: number; done?: number; out?: boolean };
export type LobbyRequest = { kind: 'here' } | { kind: 'go'; run?: RunKind } | { kind: 'pos'; race: string; u: number; x: number; y: number; done?: number; out?: boolean };
export type LobbyResponse = { ok: boolean; now: number; at?: number; race?: string };

// ---- daily course identity ----
export const EPOCH = Date.UTC(2026, 11, 8); // day 1 = 8 Dec 2026 (UTC)
export const dayOf = (t: number) => Math.floor((t - EPOCH) / 86400000) + 1;
const NAME_A = ['Pine', 'Copper', 'Falcon', 'Glacier', 'Harbor', 'Ember', 'Willow', 'Granite', 'Kestrel', 'Lantern', 'Maple', 'Orchard', 'Pebble', 'Quartz', 'Raven', 'Saffron', 'Thistle', 'Juniper', 'Cobalt', 'Heron', 'Marigold', 'Slate', 'Comet', 'Bramble'];
const NAME_B = ['Ridge', 'Run', 'Pass', 'Loop', 'Gap', 'Drop', 'Bend', 'Gorge', 'Spiral', 'Narrows', 'Sprint', 'Crossing', 'Climb'];
export const courseName = (day: number) => `${NAME_A[(day * 7 + 3) % NAME_A.length]} ${NAME_B[(day * 5 + 1) % NAME_B.length]}`;

export type SplashResponse = {
  day: number;
  name: string;
  pilotsToday: number;
  yesterday: { user: string; ms: number } | null;
  kind: 'daily' | 'sprint' | 'custom';
  by?: string;
};

// clean a player-typed course name: letters, numbers, spaces and a little punctuation, max 28 chars
export const cleanName = (s: string) => String(s ?? '').replace(/[^A-Za-z0-9 '!?.-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 28);
