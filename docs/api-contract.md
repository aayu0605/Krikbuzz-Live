# Krikbuzz Live — Locked API & WebSocket Contract

All 11 routes below are **Mandatory** and match the exact Krikbuzz Live specification.
**Required Contract** rules are strictly separated from **Implementation Choices**.

## 1. Routes Overview

| Route | Method | Auth / Role | Required Request / Query | Required Response Format | Implementation Choices (Unspecified) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | Public | None | **Exact:** `{ "status": "ok" }` | HTTP `200`, no wrapper envelope |
| `/api/auth/signup` | `POST` | Public | `{ "email", "password", "name" }` | `{ "token", "user" }` | Role defaults to `"fan"`; `bcrypt` cost 10; HTTP `201` (or `409` duplicate email) |
| `/api/auth/login` | `POST` | Public | `{ "email", "password" }` | `{ "token", "user" }` | HTTP `200` (`401` invalid credentials) |
| `/api/matches` | `GET` | Public *(choice)* | None | Match list JSON | `{ "matches": [...] }` including `"demo"` match summary |
| `/api/matches/:id/balls?since=<seq>` | `GET` | Public *(choice)* | Query: `since=<seq>` (int ≥ 0) | `{ "balls": [...] }` | Default `since=0`; strictly ordered `seq ASC` |
| `/ws?matchId=<id>&since=<seq>` | Native `WS` | Public *(choice)* | Query: `matchId=<id>`, `since=<seq>` | Ball JSON has `"type": "ball"` and increasing int `"seq"` | Replays `seq > since` before flushing buffered live events |
| `/api/matches/:id/predictions` | `POST` | Auth (`fan` \| `admin`) | `{ "innings", "over", "bucket" }` | Unspecified | `bucket` ∈ `{"0-5", "6-10", "11+"}`; 1/fan/over; locks when over starts; `409` locked/duplicate; returns `{ "prediction": ... }` |
| `/api/matches/:id/leaderboard` | `GET` | Public *(choice)* | None | Unspecified | `{ "leaderboard": [...] }` ranked by `points DESC`, `exact_hits DESC` |
| `/api/matches/:id/chat` | `POST` | Auth (`fan` \| `admin`) | `{ "text" }` | Abusive MUST return **HTTP `422`** | 5 msgs / 10s per `(user, match)` (`429`); returns `{ "message": ... }` on allow |
| `/api/matches/:id/ask` | `POST` | Auth or Public *(choice: Auth optional if token present)* | `{ "question" }` | `{ "answer" }` | Grounded strictly in stored DB match statistics |
| `/api/matches/:id/simulate` | `POST` | **`admin` only** | Unspecified | Unspecified | `401` unauth, `403` `fan`; advances/simulates next ball under mutex; returns `{ "ball": ..., "match": ... }` |

## 2. Prediction Rules (Mandatory)
- Allowed buckets: `"0-5"`, `"6-10"`, `"11+"`.
- Exact match: **10 points**.
- Adjacent bucket: **3 points** (`0-5` ↔ `6-10`, `6-10` ↔ `11+`).
- Non-adjacent (`0-5` ↔ `11+`): **0 points**.
- One prediction per fan per over, locked atomically when that over starts.

## 3. Roles (Mandatory)
- Strictly two roles: `"fan"` and `"admin"`.

## 4. WebSocket Ball Payload (Mandatory Fields + Illustrative Choices)
```json
{
  "type": "ball",
  "matchId": "demo",
  "seq": 42,
  "innings": 1,
  "over": 6,
  "ball": 6,
  "isLegalBall": true,
  "runs": 4,
  "extras": 0,
  "extraType": "NONE",
  "isWicket": false,
  "wicketType": null,
  "score": {
    "runs": 58,
    "wickets": 1,
    "legalBalls": 42,
    "overs": "7.0"
  },
  "commentary": null,
  "timestamp": "2026-12-21T14:50:03.120Z"
}
```
Required fields: `type: "ball"` and monotonically increasing integer `seq`.

## 5. Non-Ball Real-Time Events (Implementation Choices)
- `{ "type": "commentary", "matchId", "seq", "text", "source": "GEMINI" | "FALLBACK" }`
- `{ "type": "chat", "matchId", "message": { "id", "userId", "userName", "text", "createdAt" } }`
- `{ "type": "leaderboard", "matchId", "leaderboard": [...] }`
- `{ "type": "match_status", "matchId", "status", "loopCount", "resultSummary" }`

## 6. Chat Rate Limit & Moderation
- **5 messages per 10 seconds** per `(user, match)`. Exceeding returns HTTP `429`.
- Synchronous AI moderation (Gemini) before persistence/broadcast; abusive messages return **HTTP `422`** and are never broadcast.
- Timeout / `429` fallback: local keyword/profanity filter so chat stays usable.

## 7. AI Commentary & Ask the Match
- Commentary: **1 line per ball**, generated **asynchronously** after DB commit & WS broadcast using **only that ball's relevant data**. Never blocks live delivery.
- Ask the Match: answers strictly from stored DB match statistics; never invents missing stats.
