import { Hono } from 'hono';
import { createDailyPostOnce, createFeaturedPostOnce, createSprintPostOnce } from '../core/post';

export const scheduler = new Hono();

// runs at 00:00, 08:00 and 16:00 UTC (see devvit.json):
// midnight = the new day's course, morning = a 20-second sprint, afternoon = a featured player course
scheduler.post('/daily-post', async (c) => {
  try {
    const h = new Date().getUTCHours();
    const r = h >= 15 ? await createFeaturedPostOnce() : h >= 7 ? await createSprintPostOnce() : await createDailyPostOnce();
    return c.json({ status: 'success', message: r.created ? `posted ${r.id}` : `nothing new (${r.id ?? 'none'})` }, 200);
  } catch (e) {
    console.error('scheduled post failed', e);
    return c.json({ status: 'error', message: 'scheduled post failed' }, 500);
  }
});
