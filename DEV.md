# Local Development

## Start everything

```bash
pnpm dev:full
```

Opens:
- Frontend: http://localhost:3001
- Backend API: http://localhost:5001
- Vite proxies /api → backend automatically

## Why products weren't showing

The shell had `NODE_ENV=production` set globally. This caused the backend to
refuse startup because affiliate tags weren't set. `dotenv` doesn't override
existing env vars.

Fix applied: `pnpm dev:backend` now explicitly sets `NODE_ENV=development`.

## Local MongoDB

117 products seeded from production. MongoDB runs via brew services:
```bash
brew services start mongodb-community  # if not running
mongosh malta-price-compare            # inspect data
```

## Environments

| Env | Frontend | Backend | DB |
|---|---|---|---|
| dev | localhost:3001 | localhost:5001 | local MongoDB |
| staging | malta-price-compare-staging.up.railway.app | Railway staging | Atlas staging |
| prod | prezzreali.mt | Railway prod | Atlas prod |

## Seed more data locally (optional)

```bash
# Pull latest from prod Atlas (read-only export):
set -a && source backend/.env.prod && set +a
mongodump --uri $MONGODB_URI --db prezzreali --out /tmp/prod-dump
mongorestore --db malta-price-compare /tmp/prod-dump/prezzreali
```
