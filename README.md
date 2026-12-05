# DuoFrame — a real-time photo booth for two

Two people join the same room from their own devices. The host takes four photos and passes the booth, then the
guest takes four. DuoFrame then combines all eight into one alternating vertical strip (host 1, guest 1, host 2,
guest 2, …). Both people can customize the strip and download the same PNG or JPEG.

```
duoframe/
├── backend/     Spring Boot 4.2 · Java 25 · Spring Web MVC · Spring WebSocket · Spring Data JPA · Flyway · MySQL
├── frontend/    Plain HTML5 / CSS3 / ES modules — MediaDevices camera, WebSocket client, Canvas strip renderer
├── db/          One-time MySQL setup script
└── scripts/     API smoke test, WebSocket test, browser end-to-end tests
```

## Quick start

**Requirements:** JDK 25, Maven 3.9+, MySQL 8.0+ (tested on 9.7).

```bash
# 1. Create the database and user (once)
mysql -u root -p < db/mysql-setup.sql

# 2. Run the app (Flyway creates the tables on first start)
cd backend
mvn spring-boot:run
```

Open <http://localhost:8080>. To try it alone, use a normal window and a private window, or two browsers.

| Setting | Env var | Default |
|---|---|---|
| JDBC URL | `DB_URL` | `jdbc:mysql://localhost:3306/duoframe?serverTimezone=UTC&characterEncoding=UTF-8` |
| DB user / password | `DB_USER` / `DB_PASSWORD` | `duoframe` / `duoframe` |
| Photo & strip storage folder | `STORAGE_DIR` | `./data/storage` |
| HTTP port | `PORT` | `8080` |

Other settings live in [backend/src/main/resources/application.properties](backend/src/main/resources/application.properties)
(`duoframe.room-retention=48h`, `duoframe.max-photo-size=8MB`, `duoframe.allowed-origins`, …).

**Production jar:** `mvn package` bundles `frontend/` as static content into
`backend/target/duoframe-backend-0.1.0.jar`. Run it with `java -jar`.

**Frontend development:** `mvn spring-boot:run -Dspring-boot.run.profiles=dev` serves `../frontend` straight from
disk, so HTML/CSS/JS edits show up on reload.

**No MySQL at hand?** `--spring.profiles.active=h2` uses an embedded H2 file database in MySQL mode. MySQL is the
default and supported database.

### Using it from a phone

Browsers only allow camera access on **HTTPS or `localhost`**. To test from a phone on the same Wi-Fi, put the app
behind HTTPS, for example with a tunnel (`cloudflared tunnel --url http://localhost:8080`, `ngrok http 8080`) or a
reverse proxy with a certificate. WebSockets go over the same origin (`wss://…/ws`), so no extra configuration is
needed.

## How it works

### Flow

1. **Landing:** "Create a Room" makes a 6-character code (no ambiguous `0/O/1/I/L`) and an invite link
   `/r/K7PQ2M`. Others can join with the link or by typing the code.
2. **Waiting room:** both people see each other's connection status (online / reconnecting / offline), whose turn
   it is, what the active person is doing (e.g. "In front of the camera"), and live progress dots (n/4).
3. **Host session:** full-screen vertical camera with a shutter, a 1/4…4/4 counter, a vertical rail of four slots,
   an optional 3-second timer and front/back camera switching. Every shot is reviewed (**Retake** / **Use photo**).
   After four, a contact sheet allows retaking any photo before **Pass to {partner}**.
4. **Guest session:** the guest is notified (toast, vibration, tab title), sees the host's four as a preview, and
   uses the same camera UI. The host follows progress live but sees the guest's photos only at the reveal.
5. **Final strip:** when the guest presses **Develop our strip**, the strip is composed automatically. Both people
   can change the title, date, paper (Cream / Blush / Sage / Noir), layout (Classic single column or side-by-side
   pairs) and film (Natural / Warm / B&W). Changes sync to both, and both download the same stored PNG or JPEG.

### Architecture

```
 Browser A ──REST (create/join/upload/submit/settings/strip)──┐
          ◀─WebSocket /ws  (hello → state snapshots, ping)──┐ │      ┌────────────┐
                                                           Spring Boot ─────── MySQL │ rooms, participants,
 Browser B ──REST──────────────────────────────────────────┘ │      │   (Flyway)  │ photo metadata
          ◀─WebSocket──────────────────────────────────────────┘      └────────────┘
                                                           │
                                                           └──── File storage (STORAGE_DIR): photo & strip images
```

- **The server holds the state.** Every change (join, upload, pass, finish, settings, strip, presence) commits to
  MySQL, then a viewer-specific **snapshot** is pushed to each participant's sockets. Snapshots carry a `revision`,
  and clients drop older ones. Reconnecting only needs a new `hello`, which returns a full snapshot, so nothing
  is replayed.
- **Concurrency:** every write locks the room row (`SELECT … FOR UPDATE`). Two people can't both take the guest
  seat, and an upload can't race the hand-over. The integration tests cover this with six simultaneous joins.
- **Images live on disk, not in MySQL.** The database stores only `storage_key`, size, dimensions and a SHA-256.
  Files are written atomically. A replaced file is deleted only after the new metadata commits, and new files are
  cleaned up if the transaction rolls back.
- **Strip generation:** the strip is composed with the **Canvas API** from the eight stored photos, using
  self-hosted fonts and fixed layout math so both browsers produce the same image. The browser that last changed
  the settings renders and uploads the PNG for that settings revision (the guest renders the first one). If that
  person is offline, the partner takes over after a few seconds. The server accepts only the first strip per
  revision, validates it, and stores it with a server-encoded JPEG. Both people download those stored files.

### Backend packages (`com.duoframe`)

| Package | Contents |
|---|---|
| `controller` | `RoomController`, `PhotoController`, `StripController` (REST), `RoomWebSocketHandler` + `RoomBroadcaster` (real time), `ParticipantArgumentResolver` (bearer-token auth), `ApiExceptionHandler`, `SpaController` (`/r/{code}`) |
| `service` | `RoomService` (create/join/auth/snapshots), `PhotoService` (turn rules, uploads, hand-over), `StripService` (settings, strip storage, JPEG encoding), `PresenceService` (online/offline with grace period), `FileStorageService`, `ImageInspector`, `TokenService`, `RoomCleanupService` (48 h retention) |
| `entity` | `Room`, `Participant`, `Photo` + enums `RoomStatus`, `ParticipantRole`, `StripTheme`, `StripLayout`, `StripFilter` |
| `repository` | Spring Data JPA repositories (`RoomRepository` has the locking query) |
| `dto` | Request/response records (`RoomStateDto` is the snapshot) |
| `config` | `WebSocketConfig`, `DuoFrameProperties`, scheduling, request-size limit, security headers |

### Rules enforced by the server

| Requirement | How |
|---|---|
| Exactly two participants | Guest seat taken under a row lock; a third person gets `409 ROOM_FULL` |
| Exactly four confirmed photos each | Slots 1–4, filled in order; submit requires 4 (`PHOTOS_INCOMPLETE`) |
| Only the active participant captures | Upload/submit check `RoomStatus` → `403 NOT_YOUR_TURN` |
| Guest can't start before the pass | Status stays `HOST_CAPTURING` until the host submits; the host can't pass before the guest joined |
| Synchronized status and progress | WebSocket snapshot after every committed change |
| Disconnects and reconnects | Presence grace period (6 s), heartbeat ping, client backoff, auto-resync, session restore from `localStorage` |
| No duplicate submissions | Create/join idempotent per client token; uploads are `PUT` per slot and identical bytes are a no-op; submit and strip upload idempotent |
| No unauthorized access | 256-bit bearer token per participant (stored as SHA-256); token bound to its room; photos visible only per turn rules; WebSocket rejects unknown or foreign tokens and cross-origin handshakes |
| Files not in MySQL | `FileStorageService` + `storage_key` columns |
| Strip only after both finish | `ROOM_NOT_COMPLETED` before; stale revisions rejected (`STRIP_OUTDATED`) |

## API

All authenticated calls send `Authorization: Bearer <token>`. The browser generates the token
(`crypto.getRandomValues`) and sends it once when creating or joining. Errors return
`{"code": "ROOM_FULL", "message": "…"}`.

| Method & path | Auth | Purpose |
|---|---|---|
| `POST /api/rooms` `{displayName, token, localDate}` | — | Create a room (caller = HOST) |
| `GET /api/rooms/{code}/invite` | — | Host name and whether the guest seat is free |
| `POST /api/rooms/{code}/join` `{displayName, token}` | — | Take the GUEST seat (or restore your own seat) |
| `GET /api/rooms/{code}` | ✓ | Snapshot for the caller |
| `PUT /api/rooms/{code}/photos/{slot}` (raw `image/jpeg` or `image/png`) | ✓ | Store or retake photo 1–4 |
| `POST /api/rooms/{code}/submit` | ✓ | Pass to partner (host) / finish (guest) |
| `GET /api/rooms/{code}/photos/{host\|guest}/{slot}` | ✓ | A photo, if visible to the caller |
| `PUT /api/rooms/{code}/strip/settings` `{title, date, theme, layout, filter}` | ✓ | Shared strip customization |
| `PUT /api/rooms/{code}/strip?revision=N` (raw `image/png`) | ✓ | Store the rendered strip for settings revision N |
| `GET /api/rooms/{code}/strip/{png\|jpeg}[?download=true]` | ✓ | Download the final strip |

**WebSocket `/ws`:** the client sends `{"type":"hello","room":"K7PQ2M","token":"…"}` first. The server replies with
`{"type":"state","state":{…}}` and sends a new one after every change. The client also sends `{"type":"ping"}`
(answered with a pong) and `{"type":"activity","value":"camera|review|idle"}`. Close codes
`4401/4403/4404/4410` mean "don't reconnect"; anything else means reconnect and say hello again.

## Testing

```bash
cd backend && mvn test           # 13 tests: full REST flow, concurrency, auth, WebSocket sync & presence (H2 in MySQL mode)

# Against a running server (MySQL):
scripts/smoke-test.sh            # 53 REST checks: rules, idempotency, isolation, downloads
node scripts/ws-test.mjs         # 29 WebSocket checks: auth/close codes, live pushes, grace period, reconnect

# Browser end-to-end in real Chrome with a synthetic camera (needs `npm i playwright-core` in the working dir):
node scripts/e2e-browser.mjs     # create → join → 4 + 4 photos (incl. retakes) → strip → customize → PNG/JPEG
node scripts/e2e-reconnect.mjs   # guest drops offline, host continues, guest auto-reconnects and catches up
node scripts/strip-order-check.mjs  # renders the strip through frontend/js/strip.js and checks A B A B A B A B
```

## Notes and limits

- Rooms and files are deleted 48 hours after the last activity (`duoframe.room-retention`).
- Presence is kept in memory. The app is built for a single instance; running several would need a shared pub/sub
  (e.g. Redis) for broadcasts and presence.
- The front camera preview and saved photos are mirrored, like a mirror and like most photo-booth apps.
