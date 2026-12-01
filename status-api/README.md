# Status API

Real-time monitoring service for llama.cpp and Strata engines.

## Local Development
Run via Maven:
```bash
mvn spring-boot:run
```

## Deployment
Run via Docker Compose:
```bash
docker compose up -d --build
```

### Cloudflare Tunnel Configuration (Manual Step)
To expose this service publicly at `api.jordimp.net/status`:
1. Open your **Cloudflare Dashboard**.
2. Navigate to **Zero Trust** -> **Networks** -> **Tunnels**.
3. Edit your existing tunnel.
4. Add a **Public Hostname**:
   - **Public Hostname**: `api.jordimp.net`
   - **Path**: `/status*`
   - **Service Type**: `HTTP`
   - **URL**: `status-api:8081`

Two details that broke the first attempt:

- **The origin is the container name, not `localhost`.** `cloudflared` lives in
  the `ask-api` compose project; it reaches this service over the shared
  `ask-api_default` network (declared as `tunnel` in `docker-compose.yml`).
- **Cloudflare does not strip the path prefix.** A request to
  `api.jordimp.net/status/api/fleet` arrives at the app as `/status/api/fleet`,
  so the image sets `SERVER_SERVLET_CONTEXT_PATH=/status` (see `Dockerfile`).
  Under the tunnel, the deployed paths are the public ones; `mvn spring-boot:run`
  keeps the bare `/api/*` paths for local work.

## API Endpoints

Local (`mvn spring-boot:run`, port 8081) → deployed (container, same port):

| Local | Deployed (public) | Purpose |
|---|---|---|
| `GET /api/status` | `/status/api/status` | Current snapshot (JSON) |
| `GET /api/status/stream` | `/status/api/status/stream` | SSE stream of engine updates |
| `GET /api/health` | `/status/api/health` | Liveness probe |
| `GET /api/fleet` | `/status/api/fleet` | SSE fleet snapshot + scoreboard (what the site's `FleetPanel` calls) |

The four of them are rate limited per client IP (`app.rate-limit-requests-per-minute`,
`CF-Connecting-IP` when present). The filter matches on the path inside the
context, so the `/status` prefix does not switch the limiter off.

## Configuration (`app.*`)
| Property | Description | Default |
|---|---|---|
| `app.probe-timeout-ms` | Timeout for engine probes | 1000 |
| `app.sse-heartbeat-seconds` | Interval for SSE heartbeats | 15 |
| `app.rate-limit-requests-per-minute` | Max requests per IP per minute | 60 |
| `app.cors-allowed-origins` | Comma-separated list of allowed origins | jordimp.net, localhost:4321 |

## Testing
Container health is verified via the `/status/api/health` endpoint (the image
serves under the `/status` context path, which is what the tunnel reaches).
Note that container tests require a running Docker daemon.

## Scoreboard data (F26)

The pool file is mounted read-only into the container and the app reads it
through `APP_POOL_PATH=/data/pool/pool.jsonl` (set in docker-compose.yml):

```
~/ia/llama/ggufbench/results/models -> /data/pool (ro)
```

`FleetService` re-reads when the file's mtime changes; `global` is computed per
SPEC §5 (tools·0.30 + code·0.30 + agent·0.25 + speed·0.15, speed normalized
against the pool max, unmeasured = 0). Rows without `ts` show the file mtime —
never a fabricated date.
