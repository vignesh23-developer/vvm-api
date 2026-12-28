# End-to-end security tests

These start the real application against a throwaway local Postgres and Redis.
Razorpay, S3 and Google are replaced in memory; no real service is contacted.

    TEST_DB_PORT=5432 TEST_DB_USER=postgres TEST_DB_PASSWORD=... pnpm test:e2e

| Variable | Default |
| --- | --- |
| `TEST_DB_HOST` (must be local) | `127.0.0.1` |
| `TEST_DB_PORT` | `5432` |
| `TEST_DB_USER` / `TEST_DB_PASSWORD` | `postgres` / empty |
| `TEST_DB_NAME` (must contain "test") | `vvm_test` |
| `TEST_REDIS_HOST` / `TEST_REDIS_PORT` | `127.0.0.1` / `6379` |

The user needs the CREATEDB right: one database per Jest worker is created
(`vvm_test_1`, `vvm_test_2`, …) and its schema is synchronised from the entities.
