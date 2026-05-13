# SHADOW BOX

A 2-player online mind-game in your browser. Read your opponent, swing in directions they aren't dodging, win three rounds.

Built with vanilla JS, Canvas 2D, Web Audio, and a single Node.js WebSocket server. No build step.

## Quick start

```bash
npm install
node server.js
```

Open `http://localhost:3001` in two browser tabs (or two devices on your LAN). Tab 1: **CREATE ROOM**. Tab 2: **JOIN ROOM** with the 4-character code (or paste the share link).

The Node server also serves `index.html`, so the URL the host hands out is exactly what the joiner uses.

### Configuration

- `PORT` environment variable overrides the default `3001`.
- The client auto-detects the WebSocket URL from `window.location`. Override with `?server=ws://host:port`.
- Auto-fill a room code with `?room=ABCD`.

## How to play

- **Read phase (RPS).** Both players pick rock / paper / scissors. Winner becomes the **attacker** ("swiper"). Loser becomes the **defender** ("dodger"). Tie re-runs.
- **Strike phase.** Attacker picks a direction (up / down / left / right). Defender picks a direction simultaneously. If they match: defender dodged, roles swap, back to RPS. If they don't match: hit lands.
- After a hit, the attacker continues — but can't reuse a direction they've already hit with.
- **Three consecutive hits = round win.** First to `roundsToWin` rounds wins the match.

### Layers on top

- **Mindset meter.** Wins fill it, losses drain it. At 100 you're **Locked In** (+0.5s on your timer). At 0 you're **Tilted** (your input panel shakes).
- **Pattern tracker.** Both players' last 3 directions show as small arrows. Repeats glow red — opponents can punish a habit.
- **Taunts.** 3 per match, between actions. Shrug / throat slash / victory dance. Pure mind games.
- **Comeback / Clutch Mode.** Down 0-2 and win a round → COMEBACK banner. Win two in a row → golden tint on your fighter.
- **Spectators.** 3rd-8th joiners watch live (max 6).
- **Rejoin.** Drop connection, refresh, rejoin with the same name + room code.

### Controls

- RPS: `1` / `2` / `3`
- Direction: `W` `A` `S` `D` or arrow keys
- Or tap the buttons (mobile-friendly, 80×80 minimum touch targets)

## Sharing over the local network

1. Find your machine's LAN IP:
   - macOS: `ipconfig getifaddr en0`
   - Linux: `ip addr show` (look for `inet 192.168.x.x`)
   - Windows: `ipconfig`
2. Start the server: `node server.js`
3. Share `http://YOUR_IP:3001` with anyone on the same Wi-Fi.

## Internet play via ngrok (no deploy)

```bash
npm install -g ngrok    # or download from ngrok.com
node server.js          # in one shell
ngrok http 3001         # in another
```

ngrok prints a URL like `https://abc123.ngrok-free.app`. Share that link. Because the WebSocket URL is inferred from the page's host, it just works — no extra config.

## Deploy on Render.com (free tier)

1. Push this folder to a GitHub repo.
2. On Render: **New → Web Service**, point at the repo.
3. Settings:
   - **Build command:** `npm install`
   - **Start command:** `node server.js`
   - **Environment:** Node
   - **Port:** Render injects `PORT` automatically; the server reads it.
4. Deploy. Share the `https://*.onrender.com` URL.

Render's free tier sleeps after 15 minutes of inactivity; the first request after sleep takes ~30s to wake.

## Project structure

```
ShadowBox/
├── server.js       # Node WebSocket server + static file host. Authoritative game state.
├── index.html      # Full client: CSS, Canvas fighters, Web Audio, UI, all inline.
├── package.json    # Only dependency: ws
└── README.md
```

The server holds both players' inputs in memory and only broadcasts results when **both** have submitted (or the timer expires and a random valid choice is assigned). Clients never see the opponent's choice early — this is enforced server-side.
