# TaskForge

[![Quality](https://github.com/F-MED/TaskForge/actions/workflows/quality.yml/badge.svg)](https://github.com/F-MED/TaskForge/actions/workflows/quality.yml)
[![Security](https://github.com/F-MED/TaskForge/actions/workflows/security.yml/badge.svg)](https://github.com/F-MED/TaskForge/actions/workflows/security.yml)

Schedule a job, watch a worker claim it, then follow every attempt through completion or recovery. TaskForge is a small distributed scheduler with a Spring Boot API, independent Java workers and a React dashboard.

![TaskForge dashboard with activity, workers and scheduled jobs](docs/overview.png)

[Architecture and schema](docs/architecture.md) · [Deployment and recovery](docs/deployment.md) · [Create a task](docs/create.png) · [Attempt history](docs/history.png) · [Mobile view](docs/mobile.png)

## Try it locally

Use Node.js 24.15 or later in the 24.x line, Maven 3.9 and JDK 17. Run these commands from the repository root. Build the UI first so Maven includes it in the executable JAR.

```sh
npm ci --ignore-scripts
npm run build
mvn -B -ntp clean verify
java -jar target/taskforge.jar
```

Open [localhost:8080](http://127.0.0.1:8080). This starts three workers, a local queue and a file-backed H2 database in `data/`. The first launch generates a sample hour of history and six scheduled jobs, including three recurring tasks. For an empty database, pass `--forge.demo=false` on the first launch. For UI development, keep the JAR running and start `npm run dev` in another terminal.

**Use synthetic inputs.** Anyone with access to the dashboard or API can read task data, submit jobs and pause the queue. Keep the service on loopback or put an authenticated gateway in front of it.

### Walk through a failure

1. Choose **New task**, enter a name and select **Number summary**. Leave the sample numbers in place.
2. Set **Simulated failures** to 1 and **Max attempts** to 3. Create the task. The first attempt fails, then the second returns a sum of 151 after a two-second retry delay.
3. Try again with one allowed attempt and one simulated failure. Select the exhausted job in **Dead letters** and choose **Redrive task**. Redrive keeps history and clears injected failures.
4. Set a start delay or repeat interval to see a job in **Schedules**. Cancel it to prevent future runs.

The handlers count words, summarize decimal numbers, compact JSON and calculate SHA-256 checksums. They accept data only. There is no shell or user-supplied code execution.

## Run a distributed queue

Docker Compose starts one API and scheduler, two worker processes, PostgreSQL, RabbitMQ and Redis. Stop the standalone server first. Keep the generated password for as long as the database volume exists. The [deployment guide](docs/deployment.md) includes PowerShell and restart instructions.

```sh
export FORGE_PASSWORD="$(openssl rand -hex 32)"
docker compose up --build -d --wait
```

Open [the dashboard](http://127.0.0.1:8080) and wait for `alpha-1` and `beta-1`. Compose starts with no sample data. Set `FORGE_DEMO=true` before starting a fresh stack to reproduce the screenshots. Run `docker compose down` to stop it.

## HTTP API

Submit a job from a POSIX shell. Times in responses use Unix milliseconds. The custom request header is required for mutations and carries no authentication.

```sh
curl -fsS http://127.0.0.1:8080/api/tasks \
  -H 'Content-Type: application/json' -H 'X-TaskForge: dashboard' \
  -d '{"name":"Daily totals","kind":"NUMBERS","payload":"15, 28, 36, 72","maxAttempts":3,"failFirst":1,"delaySeconds":0,"repeatSeconds":0}'
```

| Method | Path                                    | Purpose                                                          |
| ------ | --------------------------------------- | ---------------------------------------------------------------- |
| GET    | `/api/overview`                         | Latest 500 tasks, last hour of outcomes, workers and pause state |
| GET    | `/api/tasks/{id}`                       | Task, input, result and newest 60 events                         |
| GET    | `/api/health`                           | API and database probe with queue state                          |
| POST   | `/api/tasks`                            | Create a task and receive its ID with HTTP 201                   |
| POST   | `/api/tasks/{id}/cancel`                | Cancel a pending, retrying or running job                        |
| POST   | `/api/tasks/{id}/redrive`               | Restart a dead letter with its original input                    |
| POST   | `/api/queue/pause`, `/api/queue/resume` | Pause or resume dispatch and claims                              |

Send `{}` for actions. Invalid settings return 400, unknown task IDs return 404 and conflicting state transitions return 409. Name and payload must be nonblank with limits of 80 and 8,192 characters. Choose `WORDS`, `NUMBERS`, `JSON` or `CHECKSUM`. Set `maxAttempts` to 1–5, `failFirst` to 0–5 and `delaySeconds` to 0–604800. Set `repeatSeconds` to 0 for one run or 30–86400 for a fixed delay after each success. A malformed handler input consumes attempts. Submit a new task to correct it.

## Verification

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm run verify
python tools/report.py
```

The quality workflow checks TypeScript, Biome, Spotless, JUnit, JaCoCo, Vitest, V8 and Playwright. It uploads coverage reports and browser screenshots. The line and branch gates are 95% and 90% for both applications. The initial suite measured 100% of instrumented lines and branches in both. These figures cover Java and client application code. The cluster test and browser tests verify additional behavior separately.

The [cluster test](tools/cluster_test.py) kills a worker during a job, checks recovery on its peer and verifies history after an API restart. Run it only on a disposable stack. The [security workflow](.github/workflows/security.yml) runs CodeQL, npm audit and OSV checks for resolved Maven runtime dependencies on pushes, pull requests and a daily schedule. Dependabot checks for updates weekly.
