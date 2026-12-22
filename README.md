# Registry Event Monitor Dashboard

A small Node.js dashboard that monitors the `SchoolLibraryRegistry` contract in the practice-registry project. It listens for `RecordIssued` and `RecordRevoked` logs, records failed transactions from mined block receipts, persists collected data as JSON Lines, and serves a live dashboard.

## Start

```sh
npm install
Copy-Item .env.example .env
```

Set `RPC_URL` and the deployed `CONTRACT_ADDRESS` in `.env`. Set `START_BLOCK` to the registry deployment block if historical events should be collected. Without it, monitoring starts at the current chain head. Then run:

```sh
npm start
```

Open `http://localhost:3000`. Use the chain RPC URL and deployed registry address from your own deployment; do not commit `.env` or private keys.

## What it does

- Polls registry logs and identifies issue/revoke events by contract address and event signature.
- Stores event data, failed transaction receipts, and scan cursor under `data/` as newline-delimited JSON and JSON.
- Resumes from the saved block cursor after restart; deduplicates events and transaction hashes.
- Displays total issued/revoked, last 10 events, failed transactions, chain/contract status, and last scanned block.
- Implements one alert rule: trigger when at least `ALERT_FAILED_TX_THRESHOLD` failed transactions are detected within `ALERT_WINDOW_MINUTES`.

Failed transaction monitoring checks mined blocks and their receipts, since reverted EVM transactions do not emit contract events. The listener scans one block at a time and checks receipts for each transaction; use a reliable RPC provider for a busy network. Configure `START_BLOCK` carefully because historical scanning makes one RPC request per block and can take time.

## Configuration

| Variable | Purpose |
| --- | --- |
| `RPC_URL` | HTTP JSON-RPC endpoint for the registry chain |
| `CONTRACT_ADDRESS` | Deployed `SchoolLibraryRegistry` address |
| `START_BLOCK` | Optional first block to scan; defaults to the current chain head on first run |
| `PORT` | Dashboard port (default `3000`) |
| `POLL_INTERVAL_MS` | Poll cadence (default `12000`) |
| `ALERT_FAILED_TX_THRESHOLD` | Failed transactions required to trigger alert (default `1`) |
| `ALERT_WINDOW_MINUTES` | Rolling alert window (default `5`) |
| `DATA_DIR` | Optional storage directory (default `./data`) |

## API

- `GET /api/summary` — totals, alert state, chain and scan status.
- `GET /api/events` — latest 10 issued/revoked events.
- `GET /api/failures` — latest 20 failed transaction receipts.
- `GET /api/alerts` — latest alert records.
- `GET /api/health` — monitor health.

## Verify

```sh
npm test
```

To demonstrate the alert for assessment, use a test contract call that reverts on the monitored chain, wait for the next polling cycle, and capture the dashboard with the alert visible. Keep test transactions on a development/test network.
