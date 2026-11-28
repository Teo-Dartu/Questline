# Questline

Multi-agent team manager. Parser, delegator, pipeline, and the Teams webhook are verified locally.

Groq calls use `openai/gpt-oss-20b`. `llama-3.1-8b-instant` is not available on this project's key.

## Commands

- `npx tsc --noEmit`
- `npm run test:parser`
- `npm run test:delegator`
- `npm run test:pipeline`
- `npm start` serves `GET /health` and `POST /api/teams-webhook`

`npm start` does not load `.env`. For a live Groq call, run `tsx --env-file=.env src/server.ts`.
