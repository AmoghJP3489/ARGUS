# ARGUS — Supply Chain Early-Warning & Risk Intelligence

ARGUS is a supply chain early-warning, supplier verification, causal corridor simulation, and geopolitical/news risk intelligence platform.

## Architecture Overview

- **`frontend/`**: React 19 + TypeScript + Vite 8 + Tailwind CSS 4 web interface served on port `5173`.
- **`backend/`**: Java 21 + Spring Boot 4 (Spring Modulith, Spring AI, Spring Security OAuth2/JWT) API service on port `8080`, backed by:
  - **`db`** (`pgvector/pgvector:pg16` on port `5432`): PostgreSQL + `pgvector` vector store for RAG embeddings.
  - **`tidb`** (`mysql:8.0` on port `4000` -> `3306`): MySQL-compatible primary SQL database for supplier and JPA application data.
  - **`mongo`** (`mongo:7` on port `27017`): MongoDB store for uploaded supplier document metadata.
  - **`redis`** (`redis:7-alpine` on port `6379`): Redis cache for news query and risk assessment caching.
  - **`rapidocr-sidecar`** (`backend/ocr-sidecar/`, Python 3.11 + FastAPI + RapidOCR on port `9090`): Optical character recognition microservice for scanned PDFs and supplier images.

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (macOS / Windows) or Docker Engine + Docker Compose v2 plugin (Linux).
- *(Optional, for LLM-powered risk scoring)*: Local [Ollama](https://ollama.com/) running on the host (`http://localhost:11434`) or a Google GenAI API key (`GOOGLE_API_KEY` with `SPRING_AI_MODEL_CHAT=google-genai`).

## Quick Start

1. **Create your local environment file:**
   ```bash
   cp .env.example .env
   ```
   *(On Windows PowerShell: `Copy-Item .env.example .env`)*

   Review `.env` and replace placeholder secrets (such as `ARGUS_JWT_SECRET_BASE64`, database passwords, and optional `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` or `GOOGLE_API_KEY`) as needed.

2. **Build and start the entire stack:**
   ```bash
   docker compose up --build
   ```
   Docker Compose starts and health-checks `db`, `tidb`, `mongo`, `redis`, and `rapidocr-sidecar` before launching `backend`, and then starts `frontend`.

## Local URLs & Ports

| Service | URL / Address | Port | Notes |
| --- | --- | --- | --- |
| **Frontend (Web UI)** | `http://localhost:5173` | `5173` | Vite + React dev server |
| **Backend API** | `http://localhost:8080` | `8080` | Public health check: `GET /api/causal/health` |
| **RapidOCR Sidecar** | `http://localhost:9090` | `9090` | Health check: `GET /health` |
| **PostgreSQL (`pgvector`)** | `localhost:5432` | `5432` | Database: `ragdb` |
| **MySQL / TiDB (`appdb`)** | `localhost:4000` | `4000` | Maps host `4000` -> container `3306` |
| **MongoDB** | `localhost:27017` | `27017` | Database: `supplier_doc_uploads` |
| **Redis** | `localhost:6379` | `6379` | Cache |

## Stopping & Resetting

- **Stop all containers (preserving database volumes and uploads):**
  ```bash
  docker compose down
  ```

- **Stop all containers and wipe all persisted volumes (full reset):**
  ```bash
  docker compose down -v
  ```
