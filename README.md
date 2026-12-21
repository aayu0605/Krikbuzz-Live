# Krikbuzz Live

Real-time cricket live scoring, native WebSocket replay, continuous `demo` ball simulator, over predictions, AI-moderated chat, and grounded Gemini AI commentary/Q&A.

## Tech Stack
- **Frontend:** React + Vite (`client/`)
- **Backend:** Node.js + Express + native `ws` (`server/`)
- **Database:** Supabase PostgreSQL (`pg` pool + SQL migrations + RLS)
- **Auth:** JWT + `bcryptjs` (strict roles: `fan` and `admin`)
- **AI:** Google Gemini API (server-side only, with deterministic fallbacks)

## Quick Start

### 1. Backend
```bash
cd server
cp .env.example .env
# Fill in DATABASE_URL (Supabase Postgres), JWT_SECRET, and GEMINI_API_KEY
npm install
npm run db:migrate
npm run db:seed
npm run dev
```
On startup, the backend automatically starts the continuous `demo` match simulator (`>= 1` persisted ball every 3 seconds; default deadline-compensated target `2000ms`).

### 2. Frontend
```bash
cd client
cp .env.example .env
npm install
npm run dev
```
Open `http://localhost:5173`.

## Testing
```bash
cd server
npm test
```
Covers exact 11-route API contracts, native `/ws?matchId=demo&since=<seq>` replay, 50 simultaneous WebSocket clients, simulator cadence/latency/recovery, prediction buckets (`0-5`, `6-10`, `11+`, 10/3 points) & locking, chat `422` moderation & 5/10s rate limit, and ball-only async AI commentary + grounded Ask the Match.

## Documentation
- Locked API & WebSocket contract: [`docs/api-contract.md`](docs/api-contract.md)
