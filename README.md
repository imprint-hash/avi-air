# avi-air

**Fly your own Reddit avatar through a new 3D sky course every day.** Thread gold rings, dodge rocks, and race today's best pilots, live or against their ghosts. Every day brings a new named course, and the community votes on tomorrow's sky.

avi-air is a daily game built on Devvit Web with three.js. It runs inside a Reddit post.

---

## How to play

1. Open today's post and tap **Fly today's course**.
2. **Drag anywhere** to steer (on a computer you can also use WASD or the arrow keys).
3. **Fly through the gold rings.** Each ring gives a speed boost, and hitting the centre gives a bigger one. Missing a ring adds 3 seconds.
4. **Dodge the rocks.** You have 3 lives. Every hit costs one and slows you down. Three hits and you fall out of the sky.
5. **It keeps getting faster.** Your speed roughly doubles from the first ring to the last.
6. Cross the finish line. Your **first landed flight each day** goes on the board. After that you can practise as often as you like.

A short tip card appears on your first flight, so new players learn as they go.

## What makes it a daily Reddit game

- **A new course every day.** The route, rings, rocks and scenery are generated from the day number, so everyone flies the same course and it changes at 00:00 UTC. Each day has a name, like *Day 1: Maple Bend* or *Day 2: Juniper Crossing*.
- **A new post every day, automatically.** A scheduled job creates the day's post at 00:00 UTC, so a community always has a fresh course without a moderator lifting a finger.
- **Your avatar is the pilot.** Your snoovatar sits in the cockpit, head and shoulders out.
- **Race other redditors three ways:**
  - **Ghosts.** Today's top 3 pilots fly beside you as ghost planes with their avatars and names. If fewer than 3 people have flown yet, clearly labelled *Gold / Silver / Bronze pace* pilots fill in.
  - **Live race.** The start screen shows who else is there right now. Anyone can tap **Race everyone here** and every pilot on that screen gets the same countdown and flies together, with live positions (Devvit realtime).
  - **Today's board.** It resets every day, with avatars beside each time.
- **The community shapes tomorrow.** After landing, vote for tomorrow's sky: *Clear day*, *Golden hour* or *Stormy*.
- **Leave a mark in the sky.** Pilots who landed can write a short sky message (like "gg" or "see you tomorrow") that floats along the course for everyone else that day.
- **Streak flair.** Landing on consecutive days earns subreddit flair (Pilot, 3-day flyer, 7-day pilot).
- **Share to comments.** One tap posts your time and rank as a comment to challenge others.
- **Feed card.** The post shows today's course name, how many pilots have flown, and yesterday's winner.

## Two worlds

Pick your world on the start screen. The course, rings, rocks and board are the same, so times stay fair.

- **Sky Islands:** floating islands of real scanned rock with grass, snow, blossom and pine tops, over a sea of clouds, under a real photographed sky.
- **Snow Valley:** a narrow snowy canyon at pink dusk. Snowy firs climb the walls, snow falls the whole way, an **ice tunnel** with icicles runs through the middle, and the course finishes over a frozen lake.

## Polish

- Engine and wind sound that rise with your speed, ring chimes, and a sound toggle.
- Speed streaks, camera shake on hits, and a widening field of view as you speed up.
- Phone vibration on rings and hits (where the device supports it).
- Works on phones (touch) and desktop (mouse or keyboard).

## Tech

- **Devvit Web:** a Hono server with Redis for boards, flight paths, votes, streaks and sky messages. Reddit API for avatars, flair and comments. Realtime for live races. Scheduler for the daily post.
- **Client:** three.js with GLTF models, PBR materials, image-based lighting from photo skies, instanced forests, and a procedural valley with a slope-blended snow and rock shader.
- **Art:** models built in Blender for this game (plane, islands, rings, trees). Rock scans, snow, rock and grass textures, and sky photos are CC0 from [Poly Haven](https://polyhaven.com).

### Project layout

- `src/client/splash.*`: the feed card (inline view)
- `src/client/game.*`: the game (expanded view)
- `src/server/routes/api.ts`: board, flights, votes, sky messages, sharing, live race relay
- `src/server/routes/scheduler.ts`: the daily post
- `src/shared/api.ts`: shared types, day numbers and course names
- `public/models/`: models, skies and textures
- `blender/`: the Blender scripts that build the plane, islands, rings and feed-card image (`blender -b -P build_v2.py -- <outdir>`)

Started from Reddit's official Devvit three.js template.

### Commands

- `npm run dev`: playtest live on Reddit
- `npm run build`: build client and server
- `npm run deploy`: type-check, lint and upload a new version

## Moderators

Install the app in your subreddit. A post is created on install and then every day at 00:00 UTC. You can also create one any time from the subreddit menu: **Post today's flight**.
