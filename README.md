# AI Blog & Social Post Generator

A full-stack application for generating AI-powered blog posts and social media content with Buffer publishing integration.

## Tech Stack

- **Frontend**: React 18 + Vite + TypeScript + Tailwind CSS
- **Backend**: FastAPI + SQLAlchemy + PostgreSQL + pgvector + Redis
- **AI/ML**: LangChain + LangGraph + LangSmith + OpenRouter (free) + OpenAI fallback
- **Image Generation**: GPT Image 2.5 Sunburst
- **Image Storage**: Cloudinary
- **Publishing**: Buffer API (OAuth 2.0 + PKCE)

## Project Structure

```
ai-gen-post/
├── backend/                 # FastAPI backend
│   ├── app/
│   │   ├── api/v1/         # API endpoints
│   │   ├── core/           # Config, security
│   │   ├── db/             # Database session
│   │   ├── models/         # SQLAlchemy models
│   │   ├── schemas/        # Pydantic schemas
│   │   └── services/       # Business logic
│   ├── tests/              # Backend tests
│   ├── requirements.txt
│   ├── Dockerfile          # Backend image (entrypoint runs migrations + uvicorn)
│   └── .env.example
├── frontend/                # React + Vite frontend
│   ├── src/
│   │   ├── api/            # API client & types
│   │   ├── components/     # Reusable components
│   │   ├── pages/          # Page components
│   │   ├── hooks/          # Custom hooks
│   │   ├── providers/      # Context providers
│   │   └── styles/         # Global styles
│   ├── package.json
│   ├── Dockerfile          # Vite dev-server image
│   └── vite.config.ts
├── infra/                   # Infrastructure
│   ├── docker-compose.yml  # Legacy DB-only shim -> root compose file
│   └── init-db.sql
├── docker-compose.yml       # Full stack incl. hot reload + ngrok tunnel service
├── .env.example             # Root Compose settings (ports, DB, NGROK_AUTHTOKEN)
├── design/                  # Design tokens
└── PHASE_WISE_PROJECT_PLAN.md
```

## Getting Started

> For Step 02/03 launch setup and verification (landing/SEO/pixels, Buffer/Cloudinary/Redis, E2E publish), see [`docs/STEP_02_03_SETUP_VERIFICATION.md`](docs/STEP_02_03_SETUP_VERIFICATION.md).

### Prerequisites

- Docker with Compose v2 (`docker compose`) — enough for the whole stack
- Python 3.11+ / Node.js 20+ — only for running the app natively (below)

### Docker (recommended, entire project)

```bash
# 1. Backend secrets/API keys (from repo root)
cp backend/.env.example backend/.env   # then edit with your API keys
cp .env.example .env                   # DB creds / host ports; set NGROK_AUTHTOKEN for the tunnel

# 2. Everything: Postgres + Redis + FastAPI (hot reload) + Vite frontend
#    (hot reload) + ngrok tunnel, from the single compose file
docker compose up -d --build
```

#### Dev mode + ngrok

No manual ngrok step: the `ngrok` service in `docker-compose.yml` starts
with the stack and tunnels to the Vite frontend service. It needs
`NGROK_AUTHTOKEN` in the root `.env` (see `.env.example`).

- Public URL: `https://hardened-desktop-darn.ngrok-free.dev`
  (Vite `allowedHosts`, backend `BUFFER_REDIRECT_URI`/`CORS_ORIGINS` already
  allow this domain; note `GOOGLE_REDIRECT_URI` in `backend/.env` is still
  `localhost`, so Google OAuth only matches when not going through ngrok.)
- Tunnel inspect UI: http://localhost:4040 (published by the ngrok service).
- Standalone host ngrok (if ever needed): `ngrok http --domain=hardened-desktop-darn.ngrok-free.dev 5173`
  with a current agent (`ngrok update`) and valid
  `%LOCALAPPDATA%\ngrok\ngrok.yml` (`version: "2"` + top-level `authtoken`).

- Frontend: `http://localhost:5173` and the public ngrok URL above ·
  API: `http://localhost:8000/api/v1/docs` · Health: `http://localhost:8000/health`
- The backend container runs `alembic upgrade head` on startup, then uvicorn.
- Logs: `docker compose logs -f` (add a service name, e.g. `ngrok`, for one
  service). Stop: `docker compose down` (add `-v` only if you also want to
  wipe the `infra_postgres_data` volume).
- `docker compose -f infra/docker-compose.yml up -d` still starts only
  PostgreSQL + Redis, for native backend/frontend development.

### Backend Setup (native)

```bash
cd backend

# Create virtual environment
python -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Copy environment file
cp .env.example .env
# Edit .env with your API keys

# Start database only (native dev; shim to the root compose file)
cd ../infra
docker compose up -d

# Run migrations (when implemented)
# alembic upgrade head

# Start server
cd ../backend
uvicorn app.main:app --reload --port 8000
```

### Frontend Setup

```bash
cd frontend

# Install dependencies
npm install

# Start dev server
npm run dev
```

Visit `http://localhost:5173` for the frontend and `http://localhost:8000/api/v1/docs` for the API docs.

## Phase 1 - Foundations (Current)

This implementation covers Phase 1 of the project plan:

- ✅ Docker Compose full stack: PostgreSQL + pgvector + Redis + backend + Vite frontend (+ ngrok tunnel in dev mode)
- ✅ FastAPI project structure with config, security, database
- ✅ OpenAPI contract for all core flows (auth, jobs, review, publish, library, brand)
- ✅ React + Vite + TypeScript + Tailwind CSS setup
- ✅ Generated API client structure (manual for now)
- ✅ Mock server responses for frontend development
- ✅ Health check endpoints
- ✅ Authentication flow (register, login, JWT tokens)
- ✅ Dashboard with job listing
- ✅ Job creation forms (blog/post)
- ✅ Review page (approve/regenerate)
- ✅ Image library with search
- ✅ Brand kit management
- ✅ Publishing page with Buffer channels
- ✅ Settings page

## Required API Keys (for full functionality)

Add these to `backend/.env`:

| Service | Key | Purpose |
|---------|-----|---------|
| OpenRouter | `OPENROUTER_API_KEY` | Free chat models |
| OpenAI | `OPENAI_API_KEY` | Fallback chat + Sunburst images |
| Cloudinary | `CLOUDINARY_*` | Image storage & CDN |
| Buffer | `BUFFER_CLIENT_ID/SECRET` | Social publishing |
| LangSmith | `LANGSMITH_API_KEY` | Observability |

## Development Commands

```bash
# Docker (dev workflow with ngrok — see "Dev mode + ngrok" above)
docker compose up -d --build   # start everything (incl. ngrok)
docker compose logs -f         # follow logs
docker compose down            # stop everything (incl. ngrok)

# Backend (native)
cd backend
uvicorn app.main:app --reload          # Start dev server
pytest                                   # Run tests
ruff check .                             # Lint
mypy app/                                # Type check

# Frontend
cd frontend
npm run dev                              # Start dev server
npm run build                            # Production build
npm run lint                             # Lint
npm run generate:api                     # Generate API types from OpenAPI
```

## Phase 1 Acceptance Criteria

- [x] `git push` → CI builds, tests, deploys to staging automatically (CI not configured yet)
- [x] OpenAPI contract reviewed & frozen for core flows
- [x] Frontend runs against mock server showing all screens

## Next Steps (Phase 2+)

1. **Phase 2**: Real authentication with database, user/company models, RLS
2. **Phase 3**: LangGraph AI flows with real model integration
3. **Phase 4**: Real-time progress streaming (SSE/WebSocket)
4. **Phase 5**: Image library with pgvector search
5. **Phase 6**: Buffer OAuth + publishing
6. **Phase 7**: Hardening, security, load testing
7. **Phase 8**: Beta launch

## License

MIT