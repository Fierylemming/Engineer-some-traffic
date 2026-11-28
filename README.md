# Traffic Architect — Co-op Edition

A browser road-builder in the spirit of [Traffic Architect](https://trafficarchitect.web.app/): buildings
appear on their own, their cars need to reach other buildings, and the only thing you control is the road
network. Every successful delivery pays. Let congestion build up for too long and the run ends.

It's playable solo and as an **online lobby of up to 4 players sharing one city**, with no install and no
build step — the server serves the client and runs the authoritative simulation.

```
git clone <this repo>
cd Engineer-some-traffic
npm install
npm start
# → Traffic Architect co-op running at http://0.0.0.0:3000
```

Open <http://localhost:3000> in a browser (Chrome/Firefox/Safari/Edge, WebGL2). `PORT=8080 npm start`
moves it. There is no database and no account system: lobbies live in the server's memory, so restarting
the server clears them.

---

## The game

On your first solo city the controls overlay opens by itself — press **Esc** to dismiss it.

- **The map** is a 56 × 56 grass plateau surrounded by forest. A small 16 × 16 parcel and a two-lane
  crossroads are unlocked at the start; the buildable area grows with every stage.
- **Buildings** spawn on their own, at first a handful, later dozens. A building with a red marker has no
  road to its door and makes no trips. Connect a driveway to it and it starts sending cars.
- **Cars** route themselves with A*, drive on the right, queue at junctions, and swap from one road width to
  the next. A trip pays when the car reaches the destination building's driveway.
- **Money** comes from deliveries (each trip pays a base fare plus a distance and destination-value bonus). It buys more road and
  better road. You start with $280.
- **Stages** are the progression: reach a delivery target and the map unlocks further out, new road types
  come online and the toolbox grows. Stage 10 is the last unlock; the city keeps growing after that.
- **Gridlock ends the run.** If too large a share of the cars on the network sits stuck for long enough, the
  run is over — you get a summary and can start a fresh city.

### Road types

| Key | Road      | Cost | Speed | Unlocks | Notes                                   |
| --- | --------- | ---- | ----- | ------- | --------------------------------------- |
| 1   | Dirt Path | $9   | 3.2   | Stage 1 | Cheap, slow, no markings or sidewalks   |
| 2   | Street    | $22  | 5.6   | Stage 1 | The workhorse, two lanes                |
| 3   | Avenue    | $52  | 7.4   | Stage 3 | Wider, faster, more capacity            |
| 4   | Boulevard | $115 | 9.2   | Stage 5 | Widest, fastest, median                 |

Bulldozing refunds 40 %. Traffic lights can be placed on junctions to alternate the right of way.

### Difficulties

| Name      | Traffic | Income | Gridlock limit | Patience |
| --------- | ------- | ------ | -------------- | -------- |
| Relaxed   | 0.72×   | 1.25×  | 72 % stopped   | 16 s     |
| Normal    | 1.0×    | 1.0×   | 58 % stopped   | 11 s     |
| Rush Hour | 1.35×   | 0.85×  | 50 % stopped   | 9 s      |

**Sandbox** mode (a toggle on the menu) ignores money and gridlock — handy for trying layouts.

## Controls

| Input                     | Action                                    |
| ------------------------- | ----------------------------------------- |
| **1–4**                   | Pick a road type                          |
| **Left drag**             | Lay roads along the drag                  |
| **X** / left drag         | Bulldoze (40 % refund)                    |
| **T**                     | Place a traffic light on a junction       |
| **V**                     | Pan tool                                  |
| **WASD / arrows**         | Pan the camera                            |
| **Right drag**            | Pan the camera                            |
| **Mouse wheel**           | Zoom                                      |
| **Q / E**                 | Rotate the camera 45°                     |
| **Space**                 | Pause (host only in multiplayer)          |
| **+/−**                   | Speed 1× / 2× / 3× (host only online)     |
| **H** or **?**            | How-to-play overlay (also "Leave city")   |
| **M**                     | Mute                                      |
| **Enter**                 | Focus chat (multiplayer)                  |
| **Esc**                   | Close overlays / leave chat               |

Click the minimap to jump the camera somewhere else.

## Multiplayer

1. **Create lobby** on the menu. The server hands back a 5-character code (`A–Z`, `2–9`) and you become host.
2. Friends pick **Join lobby** and type the code — or you press **Copy invite** and send the
   `http://host/?room=CODE` link, which pre-fills the code for them.
3. The lobby lists up to four players (blue, orange, green, pink). Only the host can start, restart, change
   speed or pause; anyone can build once the city is running.
4. **Everyone shares the same city, money and delivery count.** Roads appear for all four players the moment
   they're paid for, and each player sees the others' cursors on the map.
5. Chat is available in the lobby and in game (**Enter**). A dropped connection holds your seat for 90
   seconds; reload the page inside that window and you're back in the same lobby with the same code.

Under the hood the server owns the simulation (`server/rooms.js`), ticks it at 30 Hz, and sends a 10 Hz
patch (money, stage, deliveries, car positions, plus changed road/building/light cells). Clients interpolate
cars between patches and send intents (`action`, `cursor`, `chat`); the server validates every build against
money, unlock stage and occupancy, and answers with `actionFailed` plus a toast when a build is rejected.
Building stays allowed while the host has the city paused, so people can plan while it's stopped.

### Wire protocol (JSON, `t` field)

Client → server: `create`, `join`, `leave`, `start`, `restart`, `speed`, `pause`, `action`, `cursor`,
`chat`, `ping`.

Server → client: `joined`, `room`, `game`, `started`, `patch`, `speed`, `paused`, `toast`, `chat`,
`cursor`, `event`, `gameover`, `actionFailed`, `spent`, `error`, `pong`.

## How it's built

```
public/
  index.html, css/style.css      screens, HUD, overlays
  shared/config.js               grid size, road/building types, stages, difficulties
  shared/sim.js                  DOM-free simulation: A*, lane geometry, occupancy, jam, money
  js/renderer.js                 three.js scene: ortho camera, instanced buildings/cars/props
  js/session.js                  SoloSession (local Sim) + MpSession (patch-driven mirror)
  js/input.js, ui.js, audio.js, main.js, net.js
server/
  index.js                       static server + /healthz + /api/rooms + WebSocket /ws
  rooms.js                       RoomManager, Room, tick/patch loop, lobby broadcasts
test/
  sim.test.js                    simulation rules and throughput
  mp.test.js                     websocket protocol against a real server
  client.test.js                 session and interpolation units
  client-boot.test.js            boots the real client in a simulated browser
  helpers/fake-browser.js        jsdom + fake WebGL2 context harness
  render-preview.mjs             headless renderer smoke test (writes PNGs)
```

- **Solo** runs `Sim` directly in the browser at 60 Hz — no server round trip, so it works offline.
- **Online** trusts only the server. `MpSession` never steps the simulation; it applies patches and
  interpolates.
- The same `public/shared/*.js` files are imported by the browser (via HTTP) and by Node (via `import`), so
  road costs, speeds and stage rules can't drift between client and server.
- Rendering uses one directional sun with PCF shadows plus baked-in vertex colours, instanced meshes for
  buildings, cars, trees and driveways, and an orthographic camera. The only texture is a small
  canvas-drawn facade, so there are no external assets to load.

## Tests

```
npm test            # 19 tests: simulation, protocol, sessions, and a booted client
npm run preview     # headless render of the city → preview/*.png
```

`npm test` covers the simulation (building roads, encoding, cars delivering and paying, busy-city
performance, gridlock game over, stage unlocks), the multiplayer server (lobby creation, joining, starting,
patch contents, action validation, host-only controls) and the client sessions (solo build/pay/restart,
patch application, interpolation, action forwarding).

`test/client-boot.test.js` goes further: it boots the **real** `public/js/main.js` inside jsdom with a fake
WebGL2 context (see `test/helpers/fake-browser.js`) and plays the game — starting a solo city, dragging roads
with pointer events, checking the HUD numbers move, bulldozing, switching tools, wheel-zoom/rotate/minimap,
the locked-road toast, pause, help, quit-to-menu, game over and restart, a minute of real-time simulation
without an exception, and a full multiplayer round trip against a spawned server: create lobby → code →
second player joins → roster updates → start → patches → the friend's road appears → chat → a dropped
socket shows the reconnect overlay and reclaims the same seat, plus a check that pointing the client at a
dead lobby server produces a readable error instead of an endless spinner. That's how client-side runtime
errors get caught without a browser in CI.

`npm run preview` boots `Renderer` against a fake DOM with `@napi-rs/canvas` and a small z-buffer
rasteriser, then writes `preview/city-overview.png`, `city-closeup.png`, `city-rotated.png` and `start.png`.
It's a fast way to eyeball scene changes without opening a browser.

## Deploying

Anything that can run Node 18+ and keep a WebSocket open works (Render, Fly, Railway, a VPS, `docker run`).
Set `PORT` if the platform needs a specific one, and make sure the proxy forwards WebSocket upgrades on
`/ws` — otherwise the lobby will sit at "Creating lobby…". A single process is enough; horizontal scaling
would need sticky sessions, since rooms are in memory.

## Scope and simplifications

- The core loop is the target: buildings, cars, roads, deliveries, money, unlocks, gridlock. Buses and trams
  are deliberately **not** implemented.
- The terrain is flat — no rivers, bridges, tunnels or elevation, so everything is a 2D grid problem.
- Roads are bidirectional with two lanes; there are no one-way streets or per-lane turning rules. Capacity
  and speed come from the road type, plus optional junction lights.
- Cars use a simple IDM-style following model with a stand-off rule at junctions and an escape hatch: a car
  stopped for ~38 s gives up on that trip, which keeps one bad junction from freezing the whole city.
- Gridlock can't end a run in the first 90 seconds or while fewer than 18 cars are on the network, so a
  wobbly first minute costs you money rather than the game. A near-total lock-up (over 82 % of cars stuck)
  still ends it at any time.
- The city tops out at 150 buildings and 460 cars; after stage 10 the challenge is keeping what you built
  moving, or blowing it up and trying again.
