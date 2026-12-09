import { Hono } from 'hono';
import { context, realtime, redis, reddit } from '@devvit/web/server';
import {
  BUILD_RINGS,
  ITEMS,
  SKIES,
  SKY_MESSAGES,
  SPRINT_RINGS,
  cleanName,
  courseName,
  dayOf,
  type BoardRow,
  type CourseDef,
  type CustomInfo,
  type FinishRequest,
  type FinishResponse,
  type Ghost,
  type InitResponse,
  type LiveMsg,
  type LobbyRequest,
  type LobbyResponse,
  type NoteRequest,
  type Profile,
  type PublishResponse,
  type RunInfo,
  type RunKind,
  type ShopRequest,
  type ShopResponse,
  type Sky,
  type SkyNote,
  type SplashResponse,
  type VoteRequest,
  type VoteResponse,
} from '../../shared/api';
import { submitCoursePost } from '../core/post';

export const api = new Hono();

const dayNow = () => dayOf(Date.now());
const k = (day: number, what: string) => `d${day}:${what}`;

async function avatarOf(user: string): Promise<string | null> {
  const cached = await redis.get(`av:${user}`);
  if (cached !== undefined && cached !== null) return cached || null;
  let url: string | null = null;
  try {
    url = (await reddit.getSnoovatarUrl(user)) ?? null;
  } catch {
    /* no avatar */
  }
  await redis.set(`av:${user}`, url ?? '', { expiration: new Date(Date.now() + 6 * 3600e3) });
  return url;
}

// ---------- which course a post shows, and where each run's scores live ----------
type PostKind = { kind: 'daily' | 'sprint' } | { kind: 'custom'; cid: string };
async function postKind(postId: string | undefined): Promise<PostKind> {
  if (!postId) return { kind: 'daily' };
  const v = await redis.get(`post:${postId}`);
  if (v === 'sprint') return { kind: 'sprint' };
  if (v && v.startsWith('custom:')) return { kind: 'custom', cid: v.slice(7) };
  return { kind: 'daily' };
}
type Ref = { board: string; path: (u: string) => string; minMs: number; maxRings: number };
function refFor(run: RunKind, day: number, cid: string | null): Ref {
  if (run === 'custom') return { board: `c:${cid}:board`, path: (u) => `c:${cid}:path:${u}`, minMs: 7000, maxRings: BUILD_RINGS };
  if (run === 'sprint') return { board: k(day, 'sboard'), path: (u) => k(day, `spath:${u}`), minMs: 7000, maxRings: SPRINT_RINGS };
  return { board: k(day, 'board'), path: (u) => k(day, `path:${u}`), minMs: 25000, maxRings: 14 };
}
async function loadCourse(cid: string): Promise<CustomInfo | null> {
  const raw = await redis.get(`course:${cid}`);
  return raw ? (JSON.parse(raw) as CustomInfo) : null;
}

async function boardOf(key: string): Promise<BoardRow[]> {
  const rows = await redis.zRange(key, 0, 9, { by: 'rank' });
  return Promise.all(rows.map(async (r) => ({ user: r.member, ms: r.score, avatar: await avatarOf(r.member) })));
}
async function runInfo(ref: Ref, username: string | null): Promise<RunInfo> {
  const [pilots, board, top, mine] = await Promise.all([
    redis.zCard(ref.board),
    boardOf(ref.board),
    redis.zRange(ref.board, 0, 2, { by: 'rank' }),
    username ? redis.zScore(ref.board, username) : Promise.resolve(undefined),
  ]);
  const ghosts: Ghost[] = (
    await Promise.all(
      top.map(async (r) => {
        const p = await redis.get(ref.path(r.member));
        return { user: r.member, avatar: await avatarOf(r.member), path: p ? (JSON.parse(p) as number[]) : [] };
      })
    )
  ).filter((g) => g.path.length > 8 && g.user !== username);
  const ranked = mine !== undefined && mine !== null;
  return { ranked, myBest: ranked ? Number(mine) : null, board, ghosts, pilots };
}

async function votes(day: number): Promise<Record<Sky, number>> {
  const h = await redis.hGetAll(k(day, 'votes'));
  return { clear: Number(h.clear ?? 0), golden: Number(h.golden ?? 0), storm: Number(h.storm ?? 0) };
}
async function skyFor(day: number): Promise<Sky> {
  const v = await votes(day - 1);
  const best = SKIES.reduce((a, b) => (v[b] > v[a] ? b : a), 'clear' as Sky);
  return v[best] > 0 ? best : 'clear'; // bright day sky unless players voted otherwise
}

// ---------- coins ----------
const DAILY_CAP = 400;
async function profileOf(user: string | null): Promise<Profile> {
  if (!user) return { coins: 0, own: ['paint-red', 'pet-none'], paint: 'paint-red', pet: 'pet-none' };
  const h = await redis.hGetAll(`u:${user}`);
  const own = (h.own ?? '').split(',').filter(Boolean);
  for (const free of ['paint-red', 'pet-none']) if (!own.includes(free)) own.push(free);
  return { coins: Number(h.coins ?? 0), own, paint: h.paint ?? 'paint-red', pet: h.pet ?? 'pet-none' };
}
// adds coins; most earnings share a daily cap so practice farming has a ceiling
async function award(user: string, amount: number, capped = true): Promise<number> {
  let n = Math.max(0, Math.floor(amount));
  if (capped && n > 0) {
    const key = k(dayNow(), `earn:${user}`);
    const got = Number((await redis.get(key)) ?? 0);
    n = Math.max(0, Math.min(n, DAILY_CAP - got));
    if (n > 0) await redis.incrBy(key, n);
  }
  if (n > 0) await redis.hIncrBy(`u:${user}`, 'coins', n);
  return n;
}

// light data for the feed card
api.get('/splash', async (c) => {
  const day = dayNow();
  const pk = await postKind(context.postId);
  if (pk.kind === 'custom') {
    const course = await loadCourse(pk.cid);
    const pilots = await redis.zCard(`c:${pk.cid}:board`);
    return c.json<SplashResponse>({ day, name: course?.name ?? 'Player course', pilotsToday: pilots, yesterday: null, kind: 'custom', by: course?.by ?? '' });
  }
  const [pilots, top] = await Promise.all([redis.zCard(k(day, pk.kind === 'sprint' ? 'sboard' : 'board')), redis.zRange(k(day - 1, 'board'), 0, 0, { by: 'rank' })]);
  const y = top[0];
  return c.json<SplashResponse>({ day, name: courseName(day), pilotsToday: pilots, yesterday: y ? { user: y.member, ms: y.score } : null, kind: pk.kind });
});

api.get('/init', async (c) => {
  const { postId } = context;
  if (!postId) return c.json({ status: 'error', message: 'postId missing' }, 400);
  const day = dayNow();
  const username = (await reddit.getCurrentUsername()) ?? null;
  const pk = await postKind(postId);
  const custom = pk.kind === 'custom' ? await loadCourse(pk.cid) : null;
  const runs: Partial<Record<RunKind, RunInfo>> = {};
  if (custom) runs.custom = await runInfo(refFor('custom', day, custom.id), username);
  else {
    const [full, sprint] = await Promise.all([runInfo(refFor('full', day, null), username), runInfo(refFor('sprint', day, null), username)]);
    runs.full = full; runs.sprint = sprint;
  }
  const [avatar, sky, v, notesRaw, profile] = await Promise.all([
    username ? avatarOf(username) : Promise.resolve(null),
    skyFor(day),
    votes(day),
    redis.zRange(k(day, 'notes'), -24, -1, { by: 'rank' }),
    profileOf(username),
  ]);
  let streak = 0, myVote: Sky | null = null;
  if (username) {
    const [st, mv] = await Promise.all([redis.get(`streak:${username}`), redis.hGet(k(day, 'voter'), username)]);
    const [lastDay, n] = (st ?? '0:0').split(':').map(Number);
    streak = lastDay === day || lastDay === day - 1 ? (n ?? 0) : 0;
    myVote = (mv as Sky | undefined) ?? null;
  }
  const notes: SkyNote[] = notesRaw.map((r) => {
    const [user, msg] = r.member.split('|');
    return { user: user ?? '?', msg: Number(msg) };
  });
  return c.json<InitResponse>({
    type: 'init', postId, username, avatar, day, sky, streak, notes, votes: v, myVote,
    channel: chan(postId, day), start: custom ? 'custom' : pk.kind === 'sprint' ? 'sprint' : 'full', runs, custom, profile,
  });
});

const chan = (postId: string, day: number) => `race_${postId.replace(/[^a-zA-Z0-9]/g, '')}_d${day}`;

// Live racing: clients POST here, the server fans out on the post's realtime channel.
api.post('/live', async (c) => {
  const { postId } = context;
  const username = await reddit.getCurrentUsername();
  if (!postId || !username) return c.json<LobbyResponse>({ ok: false, now: Date.now() }, 400);
  const body = await c.req.json<LobbyRequest>();
  const ch = chan(postId, dayNow());
  const now = Date.now();
  if (body.kind === 'here') {
    await realtime.send<LiveMsg>(ch, { kind: 'here', user: username, avatar: await avatarOf(username) });
    return c.json<LobbyResponse>({ ok: true, now });
  }
  if (body.kind === 'go') {
    // one race start per 15 s per post, so two people pressing at once join the same race
    const key = `race:${ch}`;
    const cur = await redis.get(key);
    if (cur) { const [at, race] = cur.split('|'); if (Number(at) > now - 15000) return c.json<LobbyResponse>({ ok: true, now, at: Number(at), race }); }
    const at = now + 5000, race = `${at}`;
    await redis.set(key, `${at}|${race}`, { expiration: new Date(now + 60000) });
    await realtime.send<LiveMsg>(ch, { kind: 'go', by: username, at, race, ...(body.run === 'sprint' || body.run === 'full' ? { run: body.run } : {}) });
    return c.json<LobbyResponse>({ ok: true, now, at, race });
  }
  const r = (n: number) => Math.round(Number(n) * 1000) / 1000;
  await realtime.send<LiveMsg>(ch, {
    kind: 'pos', user: username, avatar: await avatarOf(username), race: String(body.race).slice(0, 20),
    u: r(body.u), x: r(body.x), y: r(body.y), ...(body.done ? { done: Math.round(body.done) } : {}), ...(body.out ? { out: true } : {}),
  });
  return c.json<LobbyResponse>({ ok: true, now });
});

const flairFor = (streak: number, medalRank: number | null) =>
  streak >= 7 ? `${streak}-day pilot` : streak >= 3 ? `${streak}-day flyer` : medalRank === 1 ? 'Top pilot' : 'Pilot';

api.post('/finish', async (c) => {
  const username = await reddit.getCurrentUsername();
  const body = await c.req.json<FinishRequest>();
  const day = dayNow();
  const pk = await postKind(context.postId);
  const run: RunKind = pk.kind === 'custom' ? 'custom' : body.run === 'sprint' ? 'sprint' : 'full';
  const ref = refFor(run, day, pk.kind === 'custom' ? pk.cid : null);
  const ms = Math.round(Number(body.ms));
  const empty = async (): Promise<FinishResponse> => ({ type: 'finish', ranked: false, rank: null, pilots: await redis.zCard(ref.board), streak: 0, flair: null, board: await boardOf(ref.board), earned: 0, coins: (await profileOf(username ?? null)).coins });
  if (!username || !Number.isFinite(ms) || ms < ref.minMs || ms > 600000) return c.json<FinishResponse>(await empty());
  const ringsHit = Math.max(0, Math.min(ref.maxRings, Math.floor(Number(body.rings) || 0)));
  const starsGot = Math.max(0, Math.min(ref.maxRings * 3, Math.floor(Number(body.stars) || 0)));
  const already = await redis.zScore(ref.board, username);
  let ranked = false, streak = 0, flair: string | null = null, earned: number;
  if (already === undefined || already === null) {
    ranked = true;
    await redis.zAdd(ref.board, { member: username, score: ms });
    const path = Array.isArray(body.path) ? body.path.slice(0, 2400).map((n) => Math.round(Number(n) * 100) / 100) : [];
    await redis.set(ref.path(username), JSON.stringify(path));
    earned = await award(username, (run === 'full' ? 30 : 15) + ringsHit * 2 + starsGot);
    if (run === 'custom' && pk.kind === 'custom') {
      // the builder earns a little every time a new pilot lands their course
      const course = await loadCourse(pk.cid);
      if (course && course.by !== username) await award(course.by, 5, false);
    }
  } else {
    earned = await award(username, ringsHit); // practice: a coin a ring, inside the daily cap
  }
  if (run !== 'custom') {
    const st = (await redis.get(`streak:${username}`)) ?? '0:0';
    const [lastDay, n] = st.split(':').map(Number);
    streak = lastDay === day - 1 ? (n ?? 0) + 1 : lastDay === day ? (n ?? 1) : 1;
    if (lastDay !== day) await redis.set(`streak:${username}`, `${day}:${streak}`);
  }
  const rank = await redis.zRank(ref.board, username);
  if (ranked && run === 'full' && context.subredditName) {
    flair = flairFor(streak, rank === 0 ? 1 : null);
    try {
      await reddit.setUserFlair({ subredditName: context.subredditName, username, text: flair, backgroundColor: '#ff5a1f', textColor: 'light' });
    } catch (e) {
      console.error('flair failed', e);
    }
  }
  return c.json<FinishResponse>({
    type: 'finish', ranked, rank: rank === undefined || rank === null ? null : rank + 1,
    pilots: await redis.zCard(ref.board), streak, flair, board: await boardOf(ref.board), earned, coins: (await profileOf(username)).coins,
  });
});

api.post('/note', async (c) => {
  const username = await reddit.getCurrentUsername();
  const { msg } = await c.req.json<NoteRequest>();
  const day = dayNow();
  if (!username || !(msg >= 0 && msg < SKY_MESSAGES.length)) return c.json({ ok: false }, 400);
  const done = await redis.zScore(k(day, 'board'), username);
  if (done === undefined || done === null) return c.json({ ok: false, message: 'Finish today’s flight first' }, 400);
  await redis.hSet(k(day, 'mynote'), { [username]: String(msg) });
  await redis.zAdd(k(day, 'notes'), { member: `${username}|${msg}`, score: Date.now() });
  return c.json({ ok: true });
});

api.post('/vote', async (c) => {
  const username = await reddit.getCurrentUsername();
  const { sky } = await c.req.json<VoteRequest>();
  const day = dayNow();
  if (!username || !SKIES.includes(sky)) return c.json({ ok: false }, 400);
  const prev = (await redis.hGet(k(day, 'voter'), username)) as Sky | undefined;
  if (prev !== sky) {
    if (prev) await redis.hIncrBy(k(day, 'votes'), prev, -1);
    await redis.hIncrBy(k(day, 'votes'), sky, 1);
    await redis.hSet(k(day, 'voter'), { [username]: sky });
  }
  return c.json<VoteResponse>({ votes: await votes(day), myVote: sky });
});

// share your run as a comment; the first share each day pays 25 coins
api.post('/share', async (c) => {
  const username = await reddit.getCurrentUsername();
  const { postId } = context;
  const day = dayNow();
  if (!username || !postId) return c.json({ ok: false }, 400);
  const { run } = await c.req.json<{ run?: RunKind }>().catch(() => ({ run: undefined }));
  const pk = await postKind(postId);
  const r: RunKind = pk.kind === 'custom' ? 'custom' : run === 'sprint' ? 'sprint' : 'full';
  const course = pk.kind === 'custom' ? await loadCourse(pk.cid) : null;
  const ref = refFor(r, day, pk.kind === 'custom' ? pk.cid : null);
  const s = await redis.zScore(ref.board, username);
  if (s === undefined || s === null) return c.json({ ok: false }, 400);
  const rank = (await redis.zRank(ref.board, username)) ?? 0;
  const t = (Number(s) / 1000).toFixed(1);
  const what = r === 'custom' ? `"${course?.name ?? 'this course'}"` : r === 'sprint' ? `the Day ${day} sprint` : `Day ${day}`;
  const text = `Flew ${what} in ${t}s, #${rank + 1} so far. Beat it!`;
  // Reddit allows one app comment every few seconds; when many players share at once, wait and retry.
  const isRateLimit = (e: unknown) => String(e).includes('RatelimitError') || String(e).includes('RESOURCE_EXHAUSTED');
  const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const tryComment = async (opts: Parameters<typeof reddit.submitComment>[0]) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await reddit.submitComment(opts); return true; } catch (e) {
        if (!isRateLimit(e) || attempt === 2) throw e;
        await wait(5500 + Math.floor(Math.random() * 2000));
      }
    }
    return false;
  };
  let ok = false;
  try {
    ok = await tryComment({ id: postId, text, runAs: 'USER' });
  } catch (e) {
    console.error('share as user failed, posting as the app', e);
    try { ok = await tryComment({ id: postId, text: `u/${username} flew ${what} in ${t}s, #${rank + 1} so far. Beat it!` }); } catch (e2) { console.error('share failed', e2); }
  }
  let bonus = 0;
  if (ok) {
    const key = k(day, `shared:${username}`);
    if (!(await redis.get(key))) { await redis.set(key, '1', { expiration: new Date(Date.now() + 2 * 86400e3) }); bonus = await award(username, 25, false); }
  }
  return c.json({ ok, text, bonus });
});

// ---------- hangar ----------
api.post('/buy', async (c) => {
  const username = await reddit.getCurrentUsername();
  const { item } = await c.req.json<ShopRequest>();
  const it = ITEMS.find((i) => i.id === item);
  if (!username || !it) return c.json<ShopResponse>({ ok: false, profile: await profileOf(username ?? null), message: 'Sign in to use the hangar' });
  const p = await profileOf(username);
  if (!p.own.includes(it.id)) {
    if (p.coins < it.price) return c.json<ShopResponse>({ ok: false, profile: p, message: `You need ${it.price - p.coins} more coins` });
    await redis.hIncrBy(`u:${username}`, 'coins', -it.price);
    p.own.push(it.id);
  }
  await redis.hSet(`u:${username}`, { own: p.own.join(','), [it.kind]: it.id });
  return c.json<ShopResponse>({ ok: true, profile: await profileOf(username) });
});

// ---------- course builder ----------
const cellOk = (n: unknown) => Number.isInteger(n) && Number(n) >= 0 && Number(n) <= 8;
function validCourse(d: CourseDef): string | null {
  if (!cleanName(d.name)) return 'Give your course a name';
  if (!['calm', 'wavy', 'wild'].includes(d.twist) || !['islands', 'valley'].includes(d.world)) return 'Pick a twist and a world';
  if (!Array.isArray(d.rings) || d.rings.length !== BUILD_RINGS || !d.rings.every(cellOk)) return 'Every ring needs a spot';
  if (!Array.isArray(d.rocks) || d.rocks.length !== BUILD_RINGS) return 'Rocks are missing';
  for (const g of d.rocks) if (!Array.isArray(g) || g.length > 3 || !g.every(cellOk) || new Set(g).size !== g.length) return 'Up to 3 rocks per gap';
  return null;
}
api.post('/course', async (c) => {
  const username = await reddit.getCurrentUsername();
  if (!username) return c.json<PublishResponse>({ ok: false, message: 'Sign in to publish a course' });
  const d = await c.req.json<CourseDef>();
  const bad = validCourse(d);
  if (bad) return c.json<PublishResponse>({ ok: false, message: bad });
  const day = dayNow();
  const lim = k(day, `built:${username}`);
  const n = Number((await redis.get(lim)) ?? 0);
  if (n >= 3) return c.json<PublishResponse>({ ok: false, message: 'You can publish 3 courses a day. Come back tomorrow' });
  const def: CourseDef = { name: cleanName(d.name), twist: d.twist, world: d.world, seed: Math.abs(Math.floor(Number(d.seed) || 1)) % 1000000, rings: d.rings.map(Number), rocks: d.rocks.map((g) => g.map(Number)) };
  try {
    const post = await submitCoursePost(`u/${username}’s course: ${def.name}`);
    const info: CustomInfo = { ...def, id: post.id, by: username };
    await redis.set(`course:${post.id}`, JSON.stringify(info));
    await redis.set(`post:${post.id}`, `custom:${post.id}`);
    await redis.zAdd('courses', { member: post.id, score: Date.now() });
    await redis.set(lim, String(n + 1), { expiration: new Date(Date.now() + 2 * 86400e3) });
    await award(username, 100, false);
    const p = await profileOf(username);
    return c.json<PublishResponse>({ ok: true, url: `https://www.reddit.com/r/${context.subredditName}/comments/${post.id.replace(/^t3_/, '')}`, coins: p.coins });
  } catch (e) {
    console.error('publish failed', e);
    return c.json<PublishResponse>({ ok: false, message: 'Could not publish right now. Try again' });
  }
});
