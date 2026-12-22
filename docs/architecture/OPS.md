# Operations Runbook

`docs/OPS_RUNBOOK.md` is the canonical production operations runbook.

This root file is intentionally short so there is one live source of truth for
deployment topology, health checks, worker flags, rollback, and incident
commands.

## Canonical Docs

- Live operations: [docs/OPS_RUNBOOK.md](docs/OPS_RUNBOOK.md)
- Post-deploy smoke: [docs/PRODUCTION_SMOKE_CHECKLIST.md](docs/PRODUCTION_SMOKE_CHECKLIST.md)
- Expected ranges and alert thresholds: [BASELINES.md](BASELINES.md)
- Data integrity rules: [TRUTH_REGISTRY.md](TRUTH_REGISTRY.md)

## Release Gates

```bash
npm run check:release
BACKEND_URL=https://prezzreali.mt npm run check:release:remote
```

The local gate runs build, typecheck, frontend tests, backend tests,
invariants, bundle size, and affiliate tag checks. The remote gate adds
production baselines, smoke probes, and live affiliate redirect verification.
