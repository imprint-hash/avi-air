import { Hono } from 'hono';
import { context, realtime, redis, reddit } from '@devvit/web/server';
import {
  SKIES,
  SKY_MESSAGES,
  courseName,
  dayOf,
  type SplashResponse,
  type BoardRow,
  type FinishRequest,
  type FinishResponse,
  type InitResponse,
  type LiveMsg,
  type LobbyRequest,
  type LobbyResponse,
  type NoteRequest,
  type Sky,
  type SkyNote,
  type VoteRequest,
  type VoteResponse,
} from '../../shared/api';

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

async function board(day: number): Promise<BoardRow[]> {
  const rows = await redis.zRange(k(day, 'board'), 0, 9, { by: 'rank' });
  return Promise.all(rows.map(async (r) => ({ user: r.member, ms: r.score, avatar: await avatarOf(r.member) })));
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

// light data for the feed card: today's course name, pilots so far, yesterday's winner
api.get('/splash', async (c) => {
  const day = dayNow();
  const [pilots, top] = await Promise.all([redis.zCard(k(day, 'board')), redis.zRange(k(day - 1, 'board'), 0, 0, { by: 'rank' })]);
  const y = top[0];
  return c.json<SplashResponse>({ day, name: courseName(day), pilotsToday: pilots, yesterday: y ? { user: y.member, ms: y.score } : null });
});

api.get('/init', async (c) => {
  const { postId } = context;
  if (!postId) return c.json({ status: 'error', message: 'postId missing' }, 400);
  const day = dayNow();
  const username = (await reddit.getCurrentUsername()) ?? null;
  const [avatar, sky, pilots, b, v, notesRaw, ghostsRaw] = await Promise.all([
    username ? avatarOf(username) : Promise.resolve(null),
    skyFor(day),
    redis.zCard(k(day, 'board')),
    board(day),
    votes(day),
    redis.zRange(k(day, 'notes'), -24, -1, { by: 'rank' }),
    redis.zRange(k(day, 'board'), 0, 2, { by: 'rank' }),
  ]);
  let ranked = false, myBest: number | null = null, streak = 0, myVote: Sky | null = null;
  if (username) {
    const [s, st, mv] = await Promise.all([
      redis.zScore(k(day, 'board'), username),
      redis.get(`streak:${username}`),
      redis.hGet(k(day, 'voter'), username),
    ]);
    ranked = s !== undefined && s !== null;
    myBest = ranked ? Number(s) : null;
    const [lastDay, n] = (st ?? '0:0').split(':').map(Number);
    streak = lastDay === day || lastDay === day - 1 ? (n ?? 0) : 0;
    myVote = (mv as Sky | undefined) ?? null;
  }
  const notes: SkyNote[] = notesRaw.map((r) => {
    const [user, msg] = r.member.split('|');
    return { user: user ?? '?', msg: Number(msg) };
  });
  const ghosts = await Promise.all(
    ghostsRaw.map(async (r) => {
      const p = await redis.get(k(day, `path:${r.member}`));
      return { user: r.member, avatar: await avatarOf(r.member), path: p ? (JSON.parse(p) as number[]) : [] };
    })
  );
  return c.json<InitResponse>({
    type: 'init', postId, username, avatar, day, sky, pilotsToday: pilots, ranked, myBest, streak,
    board: b, notes, votes: v, myVote, ghosts: ghosts.filter((g) => g.path.length > 8 && g.user !== username),
    channel: chan(postId, day),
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
    // one race start per 20 s per post, so two people pressing at once join the same race
    const key = `race:${ch}`;
    const cur = await redis.get(key);
    if (cur) { const [at, race] = cur.split('|'); if (Number(at) > now - 15000) return c.json<LobbyResponse>({ ok: true, now, at: Number(at), race }); }
    const at = now + 5000, race = `${at}`;
    await redis.set(key, `${at}|${race}`, { expiration: new Date(now + 60000) });
    await realtime.send<LiveMsg>(ch, { kind: 'go', by: username, at, race });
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
  const ms = Math.round(Number(body.ms));
  const day = dayNow();
  if (!username || !Number.isFinite(ms) || ms < 25000 || ms > 600000) {
    return c.json<FinishResponse>({ type: 'finish', ranked: false, rank: null, pilotsToday: await redis.zCard(k(day, 'board')), streak: 0, flair: null, board: await board(day) });
  }
  const already = await redis.zScore(k(day, 'board'), username);
  let ranked = false, streak: number, flair: string | null = null;
  if (already === undefined || already === null) {
    ranked = true;
    await redis.zAdd(k(day, 'board'), { member: username, score: ms });
    const path = Array.isArray(body.path) ? body.path.slice(0, 2400).map((n) => Math.round(Number(n) * 100) / 100) : [];
    await redis.set(k(day, `path:${username}`), JSON.stringify(path));
    const st = (await redis.get(`streak:${username}`)) ?? '0:0';
    const [lastDay, n] = st.split(':').map(Number);
    streak = lastDay === day - 1 ? (n ?? 0) + 1 : lastDay === day ? (n ?? 1) : 1;
    await redis.set(`streak:${username}`, `${day}:${streak}`);
  } else {
    const [, n] = ((await redis.get(`streak:${username}`)) ?? '0:0').split(':').map(Number);
    streak = n ?? 0;
  }
  const rank = await redis.zRank(k(day, 'board'), username);
  if (ranked && context.subredditName) {
    flair = flairFor(streak, rank === 0 ? 1 : null);
    try {
      await reddit.setUserFlair({ subredditName: context.subredditName, username, text: flair, backgroundColor: '#ff5a1f', textColor: 'light' });
    } catch (e) {
      console.error('flair failed', e);
    }
  }
  return c.json<FinishResponse>({
    type: 'finish', ranked, rank: rank === undefined || rank === null ? null : rank + 1,
    pilotsToday: await redis.zCard(k(day, 'board')), streak, flair, board: await board(day),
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

api.post('/share', async (c) => {
  const username = await reddit.getCurrentUsername();
  const { postId } = context;
  const day = dayNow();
  if (!username || !postId) return c.json({ ok: false }, 400);
  const s = await redis.zScore(k(day, 'board'), username);
  if (s === undefined || s === null) return c.json({ ok: false }, 400);
  const rank = await redis.zRank(k(day, 'board'), username);
  const t = (Number(s) / 1000).toFixed(1);
  const text = `Day ${day} flight: ${t}s, #${(rank ?? 0) + 1} today. Beat it!`;
  try {
    await reddit.submitComment({ id: postId, text, runAs: 'USER' });
    return c.json({ ok: true, text });
  } catch (e) {
    console.error('share as user failed, posting as the app', e);
  }
  try {
    await reddit.submitComment({ id: postId, text: `u/${username} flew Day ${day} in ${t}s, #${(rank ?? 0) + 1} today. Beat it!` });
    return c.json({ ok: true, text });
  } catch (e) {
    console.error('share failed', e);
    return c.json({ ok: false, text }, 200);
  }
});
