# ask-api — deploy runbook

Operational guide for the production deployment at `https://api.jordimp.net`
(Cloudflare Tunnel → Docker on the homelab, GPU 1).

## What runs

| Service | Image (digest-pinned) | Role |
|---|---|---|
| `ask-embed` | ghcr.io/ggml-org/llama.cpp server-cuda | nomic-embed-text-v1.5 Q4_K_M, embeddings (`:8080`, GPU 1) |
| `ask-gen` | ghcr.io/ggml-org/llama.cpp server-cuda | **porter-qwen3.5-2b-ft Q4_K_M** (LoRA fine-tune of Qwen/Qwen3.5-2B — see `../finetune/README.md`), chat (`:8080`, GPU 1, thinking disabled via `LLAMA_ARG_CHAT_TEMPLATE_KWARGS`) |
| `ask-api` | built from `../Dockerfile` | FastAPI service; entrypoint waits → ingests → serves (`:8000`, host-only bind) |
| `cloudflared` | cloudflare/cloudflared | outbound tunnel connector (token in `.env`), CGNAT-safe |

Calibrated tuning is hardcoded in `docker-compose.yml`: `ASK_THRESHOLD=0.60`,
nomic task prefixes (`search_query:` / `search_document:`).

## Bring up

```bash
cd ask-api/deploy
cp .env.example .env          # then fill TUNNEL_TOKEN (+ model filenames if changed)
docker compose up -d --build  # rebuilds the image (code + vendored corpus)
docker compose logs -f ask-api   # wait for: "indexed N chunks" + "Uvicorn running"
```

The `ask-api` entrypoint waits for both model servers' `/health`, runs
`ask-api ingest` (idempotent — skips when the corpus hash matches), then serves.

## Verify

```bash
curl -s http://127.0.0.1:8000/api/health | jq
./scripts/verify-public.sh     # DNS + edge health + real ask + check-host proof
```

`verify-public.sh` is runnable from anywhere (it goes through the Cloudflare
edge — home network works despite CGNAT / no NAT loopback).

## Idle sleep

Both model servers run with `--sleep-idle-seconds 600`: after 10 minutes
without an inference task they unload model + KV cache from RAM/VRAM and
reload on the next task. Measured (2026-12-16): ask-gen RSS 820.5 → 93.5
MiB (CPU-resident porter); ask-embed frees ~96 MiB of VRAM — the nomic
weights + KV/compute buffers — while the ~296 MiB CUDA context stays
resident by llama.cpp design, and host RSS barely moves because the
weights were GPU-resident (`--n-gpu-layers 99`).

- **Health polling is free** — `/health`, `/props`, `/models`, `/metrics`
  are exempt: they neither trigger a reload nor reset the idle timer, and
  `/health` answers `200 {"status":"ok"}` while sleeping. The entrypoint's
  `wait_for`, ask-api's `/api/health` pings and atalaia's external
  monitoring never wake the models.
- **Cold start** — the first request after idle pays the reload: ~1-3 s for
  ask-embed (81 MB weights + CUDA re-init), ~2-5 s for ask-gen (1.2 GB from
  NVMe) — inside the existing budgets (embed 15 s, generation 30 s, route
  45 s). A burst keeps both servers warm for the next 10 minutes.
- **Change the TTL** — edit `--sleep-idle-seconds` in both `command:`s of
  `docker-compose.yml` (the value is pinned by
  `ask-api/tests/test_deploy_compose.py`) and redeploy with
  `docker compose up -d ask-gen ask-embed`, which recreates only the two
  model servers — `ask-api` and `cloudflared` keep running, no re-ingest.

Evidence after > 600 s without traffic:

```bash
docker stats --no-stream     # ask-gen ~820 → ~93 MiB; ask-embed host RSS barely moves (weights are GPU-resident)
nvidia-smi -i 1              # ~96 MiB VRAM freed by ask-embed (weights + KV; the ~296 MiB CUDA context stays resident)
docker compose exec ask-api python -c \
  "import json,urllib.request as u; print(json.load(u.urlopen('http://ask-embed:8080/props'))['is_sleeping'])"
curl -s http://127.0.0.1:8000/api/health | jq .status   # "ok" while both servers sleep
```

The `/props` command prints `True` while sleeping (model ports are not
published to the host, hence `docker compose exec ask-api`; the same check
against `http://ask-gen:8080/props` covers the generator). Polling `/health`
of both servers from inside the ask-api container and re-reading `/props`
still reports `is_sleeping: true` — polls neither wake the models nor reset
the timer. One real request through the edge then wakes them and answers
inside the route budget: `./scripts/verify-public.sh` (run from `ask-api/`)
or `curl -s https://api.jordimp.net/api/ask -H 'Content-Type: application/json' -d '{"question":"What is CodebaseRAG?","lang":"en"}'`.

## Update the corpus

```bash
cd ask-api
./scripts/sync-corpus.sh       # re-vendor + redact contact data
docker compose -f deploy/docker-compose.yml up -d --build ask-api
```

The corpus is baked into the image, so a corpus change needs a rebuild; the
entrypoint re-ingests automatically (content hash changed).

## Swap / add models

1. Put the GGUF in `LLAMA_MODELS_DIR`
2. Update `EMBED_MODEL_FILE` / `GEN_MODEL_FILE` in `deploy/.env`
3. `docker compose up -d --build` — a different embed model label forces re-ingest
4. Re-calibrate: `ASK_THRESHOLD=0.99 docker compose exec ask-api ask-api eval`
   (prints every score), then set the real threshold and `eval` again

## Eval gate

```bash
# CI-reproducible (deterministic hash/echo, floor 0.70):
scripts/eval.sh
# Real models, full honesty pipeline (floor 0.85, measured 0.917):
docker compose exec ask-api ask-api eval
```

## Test a candidate generation model

`scripts/gen_bench_run.sh` A/B-benches a candidate GGUF **without touching
prod**: boots it on GPU 0, runs the golden + off-corpus battery through the
real pipeline (nomic + prefixes + citation policy), writes JSON with
covered / refused / honest / latency, and answers for side-by-side reading.

```bash
docker compose -f deploy/docker-compose.yml build ask-api   # once — the app image
scripts/gen_bench_run.sh qwen3-1.7b Qwen3-1.7B-Q4_K_M.gguf  # → evals/bench/*.json
```

Reference (2026-10-19, per-language prompts — the golden carries `lang:` keys):
Qwen3-4B-2507 Q4_K_M 21/21 p50 641ms (baseline, in prod) · Qwen3-1.7B Q4_K_M
19/21 · Q3_K_M 17/21 · LFM2.5-1.2B 15/21 (leaks off-corpus) · granite-4.0-1b
8/21 (leaks) · gemma-3-1b 3/21 · salamandra-2b-instruct 0/21 (never cites).
Verdict: keep the 4B; the 1.7B needs a citation-format fine-tune to qualify.
Swap for real = `GEN_MODEL_FILE` in `deploy/.env` + `docker compose up -d --build ask-gen`.

## Rotate the tunnel token

Zero Trust → Networks → Tunnels → `jordimp-homelab` → **Rotate token** → paste
the new token into `.env` → `docker compose up -d cloudflared`.

## Teardown / reboot

- `docker compose down` (add `-v` to also wipe the sqlite index volume)
- `restart: unless-stopped` everywhere: after a host reboot the whole stack
  comes back on its own (docker enabled at boot)

## Security hardening (edge)

Recommended Cloudflare settings for `api.jordimp.net`:

- **Rate limiting rule**: limit `/api/ask` to 10 requests per 10 seconds per IP
  (action: block with 429). This is the first line of defence; the in-app
  token bucket (6/min, burst 3) is the second.
- **Turnstile**: optional. Enable only if anonymous traffic exceeds the
  in-app limits. Insert the Turnstile widget token check at the edge or as
  a pre-flight to `/api/ask`; the app already accepts requests without an
  `Origin` header (non-browser clients), so keep the integration additive.
- **Trusted IP**: the app prefers `CF-Connecting-IP` for client identity;
  do not strip it at the tunnel. The fallback to `X-Forwarded-For` is only
  used when `CF-Connecting-IP` is absent.


- The 4B generator writes mostly-clean Catalan with occasional Spanish lexical
  leakage — accepted for this model size.
- `data/` (sqlite index) lives in the `ask_data` volume; rebuilding the image
  never loses it, the entrypoint only re-ingests when the corpus hash changes.
