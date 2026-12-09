import { requestExpandedMode } from '@devvit/web/client';
import { courseName, dayOf, type SplashResponse } from '../shared/api';

const startButton = document.getElementById('start-button') as HTMLButtonElement;
startButton.addEventListener('click', (e) => {
  requestExpandedMode(e, 'game');
});

const day = dayOf(Date.now());
const dayEl = document.getElementById('day')!;
const titleEl = document.getElementById('course')!;
const metaEl = document.getElementById('meta')!;
dayEl.textContent = `Day ${day} · today’s course`;
titleEl.textContent = courseName(day);

void fetch('/api/splash')
  .then((r) => (r.ok ? (r.json() as Promise<SplashResponse>) : null))
  .then((s) => {
    if (!s) return;
    const bits: string[] = [];
    if (s.kind === 'custom') {
      dayEl.textContent = `Player course · u/${s.by ?? ''}`;
      titleEl.textContent = s.name;
      startButton.textContent = 'Fly this course';
      bits.push(s.pilotsToday ? `${s.pilotsToday} pilot${s.pilotsToday === 1 ? '' : 's'} landed it` : 'Be the first to land it');
    } else {
      if (s.kind === 'sprint') { dayEl.textContent = `Day ${s.day} · 20-second sprint`; titleEl.textContent = `${s.name} sprint`; startButton.textContent = 'Fly the sprint'; }
      bits.push(s.pilotsToday ? `${s.pilotsToday} pilot${s.pilotsToday === 1 ? '' : 's'} flew today` : 'Be the first to fly today');
      if (s.yesterday) bits.push(`Yesterday’s best: u/${s.yesterday.user}, ${(s.yesterday.ms / 1000).toFixed(1)}s`);
    }
    metaEl.textContent = bits.join(' · ');
  })
  .catch(() => undefined);
