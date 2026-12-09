import { redis, reddit } from '@devvit/web/server';
import { courseName, dayOf } from '../../shared/api';

export const createPost = async () => {
  const day = dayOf(Date.now());
  const post = await reddit.submitCustomPost({
    title: `Day ${day}: ${courseName(day)}. Race today’s sky course with your avatar`,
  });
  await redis.set(`posted:d${day}`, post.id);
  return post;
};

export const submitCoursePost = (title: string) => reddit.submitCustomPost({ title });

// one post per day, even if the scheduler fires twice
export const createDailyPostOnce = async () => {
  const day = dayOf(Date.now());
  const existing = await redis.get(`posted:d${day}`);
  if (existing) return { id: existing, created: false };
  const post = await createPost();
  return { id: post.id, created: true };
};

// 08:00 UTC: a 20-second sprint of today's course
export const createSprintPostOnce = async () => {
  const day = dayOf(Date.now());
  const key = `posted:d${day}:sprint`;
  const existing = await redis.get(key);
  if (existing) return { id: existing, created: false };
  const post = await reddit.submitCustomPost({ title: `Day ${day} sprint: 20 seconds on ${courseName(day)}. How fast can you go?` });
  await redis.set(`post:${post.id}`, 'sprint');
  await redis.set(key, post.id);
  return { id: post.id, created: true };
};

// 16:00 UTC: re-post the most-flown player course that hasn't been featured yet
export const createFeaturedPostOnce = async () => {
  const day = dayOf(Date.now());
  const key = `posted:d${day}:featured`;
  const existing = await redis.get(key);
  if (existing) return { id: existing, created: false };
  const recent = await redis.zRange('courses', -40, -1, { by: 'rank' });
  let best: { cid: string; plays: number } | null = null;
  for (const r of recent) {
    if (await redis.get(`featured:${r.member}`)) continue;
    const plays = await redis.zCard(`c:${r.member}:board`);
    if (plays > 0 && (!best || plays > best.plays)) best = { cid: r.member, plays };
  }
  if (!best) return { id: null, created: false };
  const raw = await redis.get(`course:${best.cid}`);
  if (!raw) return { id: null, created: false };
  const c = JSON.parse(raw) as { name: string; by: string };
  const post = await reddit.submitCustomPost({ title: `Community course of the day: “${c.name}” by u/${c.by}` });
  await redis.set(`post:${post.id}`, `custom:${best.cid}`);
  await redis.set(`featured:${best.cid}`, String(day));
  await redis.set(key, post.id);
  return { id: post.id, created: true };
};
