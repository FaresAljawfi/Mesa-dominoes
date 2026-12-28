# Mesa Dominoes

An installable 4-player remote multiplayer dominoes web app (**PWA**) designed for friends to play together from iPhone, Android, or desktop — each on their own screen.

## Features

- **Real-time 4-player multiplayer** over WebSockets with private 4-letter room codes and shareable invite links (`/join/ABCD`).
- **Installable as an app (PWA)** — zero app-store downloads needed:
  - **iPhone / iPad (Safari):** Open the link → tap **Share** → **Add to Home Screen**.
  - **Android (Chrome) / Desktop (Chrome/Edge):** Open the link → tap **Install**.
- **Configurable table rules:**
  - **Block** (7 tiles each, no boneyard)
  - **Draw** (5 tiles each, 8 in the boneyard)
  - **All Fives / Muggins** (5 tiles each, first double becomes a 4-way **spinner**, instant scoring on multiples of 5!)
  - **2v2 Teams** (across-the-table partners, tap open seats in the lobby to pick teams) or **Free-for-All**
  - Target score: **50 / 100 / 150 / 200**
- **Anti-cheat authoritative server:** Players only receive their own hand and tile counts for opponents.
- **Persistent seat reconnection:** Refreshing or losing cell signal drops you straight back into your seat.
- **Smart Bots:** Fill empty seats so you can play immediately with 1, 2, 3, or 4 humans.
- **Tactile feel:** Synthesized Web Audio domino clacks, heritage/classic pip toggle, Capicúa detection, live emoji reactions, and table chat.

## Run Locally

```bash
npm install
npm start
# Open http://localhost:3000
```

Run tests:

```bash
npm test
```

## Deploy Online (So Friends Can Play Remotely)

Deploy to any Node host with WebSocket support — your friends just open the HTTPS URL and tap **Add to Home Screen**:

### Option 1: Render (Free Tier Ready)
1. Push this folder to a GitHub repository.
2. Go to [Render](https://render.com) → **New** → **Blueprint** (auto-detects `render.yaml`).
3. Share the generated `https://...onrender.com` URL with your 3 friends!

### Option 2: Railway / Fly.io
- Connect the repo and deploy — both auto-detect `npm start` and inject `PORT`.

### Option 3: Docker
```bash
docker build -t mesa-dominoes .
docker run -p 3000:3000 mesa-dominoes
```
