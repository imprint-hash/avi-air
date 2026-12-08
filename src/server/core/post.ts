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

// one post per day, even if the scheduler fires twice
export const createDailyPostOnce = async () => {
  const day = dayOf(Date.now());
  const existing = await redis.get(`posted:d${day}`);
  if (existing) return { id: existing, created: false };
  const post = await createPost();
  return { id: post.id, created: true };
};
