# Local testing guide

Step-by-step, from a clean machine to a verified run. Each step says what you should see.

## 0. Requirements
Node 22, Yarn (`corepack enable`), Docker, `curl`, `jq`, a chat provider key (Groq by default), and an OpenAI-compatible embedding server for `deepvk/USER-bge-m3` (1024 dimensions) at `EMBEDDING_BASE_URL`.

## 1. Setup
```bash
cp .env.example .env              # then set JWT_SECRET and CHAT_API_KEY
# JWT_SECRET: openssl rand -hex 32
yarn install
docker compose up -d
docker compose ps                 # both services "healthy"
```

## 2. Tests that need no services
```bash
yarn lint
yarn test            # unit tests
yarn test:e2e        # HTTP-layer tests, AiService mocked
yarn build
```
Expected: all green. If `yarn lint` or `yarn build` fails, fix that first.

## 3. Database
```bash
yarn contract:emit
yarn db:update
yarn db:verify                    # no drift
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql
```
Run the HNSW script again after every `yarn db:update` ([database](database.md#hnsw-index-not-a-migration)).

## 4. Start the API
Start the embedding server first, then:
```bash
curl -s localhost:8091/v1/models | head -c 200   # embedding server answers
yarn start:dev
curl -s localhost:8080/health                    # {"status":"ok"}
```
Swagger: http://localhost:8080/api

## 5. Register, log in, ingest, ask
```bash
curl -s -X POST localhost:8080/user/register -H 'Content-Type: application/json' \
  -d '{"email":"a@b.com","password":"password123"}'
export TOKEN=$(curl -s -X POST localhost:8080/user/login -H 'Content-Type: application/json' \
  -d '{"email":"a@b.com","password":"password123"}' | jq -r .access_token)

curl -s -X POST localhost:8080/ai/documents -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"content":"Our refund policy: customers can request a full refund within 30 days of purchase.","source":"refund"}'
# expect {"id":..,"source":"refund","chunks":1}

curl -s -X POST localhost:8080/ai/ask -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"question":"How many days do I have to get a refund?"}' | jq

curl -N -X POST localhost:8080/ai/ask/stream -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"question":"How many days do I have to get a refund?"}'
# expect: event: sources, many event: token, then event: done
```

## 6. Error cases
```bash
curl -i -X POST localhost:8080/ai/ask -H 'Content-Type: application/json' -d '{"question":"x"}'                      # 401 JSON
curl -i -X POST localhost:8080/ai/ask -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{}'   # 400
curl -s -X POST localhost:8080/ai/ask -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"question":"Who won the 1998 football world cup?"}'                                                           # "No relevant documents found."
```
Provider failure: stop the embedding server, repeat the ask. Expect `503` with "embedding service is unreachable", not `500`.

## 7. User isolation
Register a second user, log in, ask the refund question with that token. Expect `No relevant documents found.` and `sources: []`.

## 8. Evaluation and baseline
Use a fresh docs database (or `TRUNCATE "Chunk","Document" RESTART IDENTITY;`), so only eval documents are searched.
```bash
TOKEN=$TOKEN yarn seed
TOKEN=$TOKEN LABEL=local-$(date +%F) yarn eval        # expect 20/20 (15 on-topic, 5 off-topic)
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn baseline
```
Compare the new file in `eval/results/` with `phase1-local.json`. Record changes in [benchmarks](benchmarks.md).

## 9. Soak and memory
```bash
# terminal 1: note memory before
ps -o pid,rss,cmd -p $(pgrep -f 'node.*main' | head -1)
# terminal 2
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 DURATION_MIN=0 REQUESTS=200 yarn soak
# terminal 1 again, every 5 minutes during the run and once after it
ps -o pid,rss,cmd -p $(pgrep -f 'node.*main' | head -1)
```
RSS should level off and come back near the start value after the run. Save the numbers next to `soak-summary.md`.

## 10. Run the API in Docker (optional)
```bash
docker compose --profile full up -d --build api
curl -s localhost:8080/health
```
The container reads `.env` and reaches the embedding server through `host.docker.internal`. Not yet verified in this repository's history; if it fails, check `docker logs ai-phase1-api`.

## Quick reset
```bash
docker compose down -v && docker compose up -d && yarn db:update
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql
```
