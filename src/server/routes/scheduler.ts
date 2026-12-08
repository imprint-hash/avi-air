import { Hono } from 'hono';
import { createDailyPostOnce } from '../core/post';

export const scheduler = new Hono();

// runs at 00:00 UTC every day (see devvit.json): a fresh course post for the new day
scheduler.post('/daily-post', async (c) => {
  try {
    const r = await createDailyPostOnce();
    return c.json({ status: 'success', message: r.created ? `posted ${r.id}` : `already posted ${r.id}` }, 200);
  } catch (e) {
    console.error('daily post failed', e);
    return c.json({ status: 'error', message: 'daily post failed' }, 500);
  }
});
