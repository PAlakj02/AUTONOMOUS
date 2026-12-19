# AI Exam Coach

Turns a student's own notes, worksheets and past papers into verified practice papers,
marks their handwritten answers from a photo, and builds the next paper around their weak topics.

- `backend/` — FastAPI API (paper generation + verification, answer marking, print queue). See `backend/README.md`.
- `web-ai-link/` — web app (TanStack Start + React). See `web-ai-link/README.md`.

Quick start:

```bash
cd backend && python3.11 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env   # add GEMINI_API_KEY for real AI; works offline without it
.venv/bin/uvicorn app.main:app --reload --port 8000

cd web-ai-link && npm install && npm run dev
```
