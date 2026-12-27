# Krikbuzz Live — System Architecture

## 1. Project Overview

Krikbuzz Live is a real-time cricket match centre built with React, Node.js, Express, PostgreSQL, WebSockets, and Gemini AI.

The application provides live match scores, ball-by-ball updates, match commentary, fan predictions, leaderboards, live chat, and AI-powered match insights.

The system is designed around a REST API for standard operations and WebSockets for real-time match updates.

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, JavaScript |
| Backend | Node.js, Express |
| Database | PostgreSQL (Supabase) |
| Real-time communication | Native WebSocket (`ws`) |
| Authentication | JWT |
| Password hashing | bcryptjs |
| AI integration | Google Gemini |
| Validation | Zod |
| Security middleware | Helmet, authentication and rate limiting middleware |
| Testing | Node.js test runner, Vitest, Supertest |

## 3. High-Level Architecture

```mermaid
flowchart TD
    U[Fan / Admin] --> FE[React Frontend]
    FE --> API[Express REST API]
    FE <-->|WebSocket| WS[WebSocket Hub]
    API --> AUTH[Authentication]
    API --> MATCH[Match Services]
    API --> SCORE[Scoring Services]
    API --> PRED[Prediction Services]
    API --> CHAT[Chat Services]
    API --> AI[AI Services]
    MATCH --> DB[(Supabase PostgreSQL)]
    SCORE --> DB
    PRED --> DB
    CHAT --> DB
    AUTH --> DB
    AI --> GEM[Gemini AI]
    SIM[Match Simulator] --> SCORE
    SCORE --> WS
    WS --> FE
```

## 4. Frontend Architecture

The frontend is located in `client/` and uses React with Vite.

Important files:

- `src/App.jsx` — Main application interface and user interactions.
- `src/main.jsx` — Frontend entry point.
- `src/context/AuthContext.jsx` — Authentication state and user context.
- `src/services/api.js` — REST API communication and authentication storage.
- `src/services/wsClient.js` — WebSocket connection and live event handling.
- `src/styles.css` — Application styling.

The frontend communicates with the backend through HTTP requests for standard operations and WebSockets for real-time match events.

## 5. Backend Architecture

The backend is located in `server/` and follows a modular service-oriented structure.

### Core application

- `src/server.js` — Starts the HTTP server and application services.
- `src/app.js` — Configures Express middleware and API routes.
- `src/config/env.js` — Environment variable validation using Zod.
- `src/config/db.js` — PostgreSQL connection pool.
- `src/utils/AppError.js` — Application error handling utilities.

### Feature modules

| Module | Responsibility |
|---|---|
| `auth` | Registration, login, authentication and password reset |
| `matches` | Match information and match-related operations |
| `scoring` | Cricket scoring rules and score persistence |
| `simulator` | Automated demo match simulation |
| `predictions` | Fan predictions and prediction scoring |
| `chat` | Match chat and message moderation |
| `ai` | AI commentary and Ask the Match functionality |

### Middleware

The backend uses middleware for:

- JWT authentication and authorization.
- Admin role verification.
- Request validation.
- Rate limiting.
- Centralized error handling.
- HTTP security headers through Helmet.

## 6. Real-Time Communication

Krikbuzz Live uses native WebSockets through the `ws` library.

The WebSocket hub is responsible for managing live client connections and distributing match events.

The client WebSocket service handles incoming events and merges ball updates into the existing client-side match state.

The connection supports match-specific subscriptions and replay from a supplied sequence position, allowing clients to catch up on missed events.

The demo simulator generates automated match activity, while the scoring service processes and persists ball events.

## 7. Cricket Scoring and Match Simulation

The scoring module contains the cricket scoring engine and scoring service.

Its responsibilities include:

- Processing ball events.
- Updating innings and match scores.
- Maintaining batting and bowling statistics.
- Handling extras and wicket information.
- Persisting score changes.

The simulator module contains probability logic and a simulator manager for generating demo match events.

## 8. AI Integration

The AI module contains:

- `ai.client.js` — Gemini AI client integration.
- `commentary.queue.js` — Asynchronous commentary processing.
- `askMatch.service.js` — Match-related question answering.

AI commentary is generated using relevant ball-event context. Commentary processing is designed to avoid blocking the scoring flow.

Ask the Match provides contextual cricket insights using available match information.

## 9. Database Architecture

Krikbuzz Live uses Supabase-hosted PostgreSQL for persistent application data.

Database connection management is implemented through a reusable PostgreSQL connection pool.

SQL migrations are maintained in `server/src/db/migrations/`:

- `001_init.sql` — Initial application database schema.
- `002_password_reset_tokens.sql` — Password reset token support.
- `003_token_version.sql` — Authentication token version support.

The database stores application data such as users, matches, teams, players, innings, ball events, statistics, predictions, chat messages, AI insights, and password reset tokens.

## 10. Authentication and Security

Authentication is implemented using JWT-based sessions.

Security features include:

- Password hashing using bcryptjs.
- JWT verification through authentication middleware.
- Role-based authorization for admin operations.
- Token version checks to invalidate older sessions after password resets.
- Password reset tokens with one-time-use and expiration checks.
- Request validation and rate limiting.
- Helmet security headers.
- Environment-based configuration for secrets and database credentials.

Sensitive environment variables must remain outside public source control.

## 11. Testing Strategy

The backend uses Node.js built-in test runner for automated tests.

The test suite covers areas including:

- API contracts.
- Authentication and password reset.
- AI commentary and Ask the Match.
- Chat rate limiting and moderation.
- Cricket scoring and prediction logic.
- Match simulation.
- WebSocket replay and client connections.

Frontend WebSocket service tests are also maintained in the client source tree.

Run backend tests:

```bash
npm --prefix server test
```

Build the frontend:

```bash
npm --prefix client run build
```

## 12. Repository Structure

```text
Krikbuzz-Live/
├── client/
│   ├── src/
│   │   ├── context/
│   │   ├── services/
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── index.html
│   └── package.json
│
├── server/
│   ├── src/
│   │   ├── config/
│   │   ├── db/
│   │   │   └── migrations/
│   │   ├── middleware/
│   │   ├── modules/
│   │   ├── utils/
│   │   ├── ws/
│   │   ├── app.js
│   │   └── server.js
│   ├── tests/
│   └── package.json
│
├── README.md
└── ARCHITECTURE.md
```

## 13. Environment Configuration

The backend uses `server/.env` for private configuration, including:

- `DATABASE_URL`
- `JWT_SECRET`
- `GEMINI_API_KEY`
- SMTP configuration where required
- Admin seed configuration

The frontend uses its own environment configuration for the backend API URL.

Use the supplied `.env.example` files as templates. Never commit actual credentials or secrets.

## 14. Design Principles

Krikbuzz Live follows these architectural principles:

1. Separation of frontend, backend, and persistence layers.
2. Modular backend services organized by application feature.
3. REST APIs for standard operations and WebSockets for live updates.
4. Persistent database storage for important match and user data.
5. Asynchronous AI processing to keep scoring responsive.
6. Authentication, authorization, validation, and rate limiting at the API boundary.
7. Automated testing for important business logic and real-time behavior.
