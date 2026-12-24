# Deployment and recovery

## Single-host demonstration

Use Docker Engine with Compose v2 on a host with a free loopback port 8080. Clone the repository and change into its root. Generate a unique random password for this stack and save it in a password manager. Use the same value each time you manage its PostgreSQL volume. Changing the environment variable alone does not update an existing database role.

In Bash, run the following commands.

```bash
export FORGE_PASSWORD="$(openssl rand -hex 32)"
docker compose config --quiet
docker compose up --build -d --wait
curl -fsS http://127.0.0.1:8080/api/health
```

In PowerShell 7, use these commands.

```powershell
$env:FORGE_PASSWORD = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
docker compose config --quiet
docker compose up --build -d --wait
Invoke-RestMethod http://127.0.0.1:8080/api/health
```

Check `docker compose ps` and `docker compose logs --tail 60 api alpha beta`. The health endpoint reads the database. Verify Redis heartbeats separately by checking for two workers on the dashboard. Run a word count and inspect its result to check end-to-end delivery through RabbitMQ.

Use `docker compose stop` and `docker compose start` for a temporary stop. Use `docker compose down` to remove containers while keeping the named PostgreSQL volume. On restart, re-export the original password and use `docker compose up -d --wait`. Keep the same Compose project name and directory. The `-v` option to `down` removes persisted data.

### Configuration

| Setting             | Standalone default | Compose setting                                                 |
| ------------------- | ------------------ | --------------------------------------------------------------- |
| `FORGE_DISTRIBUTED` | false              | true                                                            |
| `FORGE_DISPATCH`    | true               | API only                                                        |
| `FORGE_WORKERS`     | 3                  | API 0, alpha and beta 1 each, maximum 16 per process            |
| `FORGE_NODE`        | local              | Unique worker prefix per service                                |
| `FORGE_DEMO`        | true               | false, set before first start to seed sample data               |
| `FORGE_LATENCY`     | 2200               | 2200 ms of simulated work, range 0–10000                        |
| `SERVER_ADDRESS`    | 127.0.0.1          | API listens inside the container, host mapping is loopback only |

The Compose password is shared by the three local services for convenience. Database, broker and Redis ports have no host bindings. Treat container environment and diagnostic output as sensitive. Never commit credentials or database files.

## Rollout plan for a private operator environment

1. **Isolate access.** Place the API behind a TLS reverse proxy with SSO and restrict every route to trusted operators. Block direct network access to the app and backing services. The sample has no built-in accounts, tenant isolation or roles. Set request body limits, rate limits and a retention policy. Keep real secrets and personal data out of job payloads.
2. **Provision durable storage.** Use a dedicated PostgreSQL database with encrypted backups. Give a migration role DDL access and a separate application role DML and sequence access. Provision distinct credentials and private encrypted connections for PostgreSQL, RabbitMQ and Redis. Configure Spring datasource, RabbitMQ and Redis properties through a secret manager. Use a dedicated RabbitMQ vhost and Redis instance.
3. **Build and stage.** Select a commit with passing quality and security checks. Build the [image](../Dockerfile) once, scan it, push to a private registry and record its digest. Pin base and service images for releases. Run the cluster test in an isolated Compose project using a fresh database, `FORGE_DEMO=false` and `FORGE_LATENCY=3500`. Run `python3 tools/cluster_test.py` with Python 3.10+ only on this disposable stack. It pauses the queue, terminates one worker and restarts the API.
4. **Prepare the database.** Back it up before changes and rehearse a restore. Apply [schema.sql](../src/main/resources/schema.sql) once on a fresh database. Use reviewed, versioned migrations for later schema changes. Set `SPRING_SQL_INIT_MODE=never` for all processes when managing DDL externally.
5. **Roll out.** Pause new claims, let active leases drain and record remaining work. Start one dispatcher and API, then headless workers with unique names and synchronized clocks. Set `FORGE_DEMO=false` and `FORGE_LATENCY=0` outside demos. Configure restart policies in the host supervisor. Resume, submit a known input and confirm exactly one successful result in its history.
6. **Observe.** Monitor API errors, time since the oldest due task, heartbeat counts, expired leases, dead letters and database growth. Investigate scheduler warnings and verify delivery through a canary job. Health alone cannot identify broker or worker failure.
7. **Roll back.** Pause claims and stop the new workers. Restore the previous image digest with the compatible schema. If a restore is necessary, stop all writers, recover to a separate database and reconcile tasks submitted since the backup before switching traffic. Recheck heartbeats and canary output, then resume.

## Database rehearsal

Run from a POSIX shell with credentials set. These commands restore into an unused database on a disposable test instance. Use a new database name for each rehearsal and keep dumps outside the repository.

```sh
docker compose exec -T db pg_dump -U taskforge -Fc taskforge > ../taskforge.dump
docker compose exec -T db createdb -U taskforge restore_check
docker compose exec -T db pg_restore -U taskforge -d restore_check --exit-on-error < ../taskforge.dump
docker compose exec -T db psql -U taskforge -d restore_check -c 'select status, count(*) from tasks group by status'
```

PostgreSQL owns task durability. Broker messages and Redis heartbeats can be rebuilt. After a crash, give the dispatcher time to republish lost notifications and reclaim expired leases before manually redriving dead letters.
