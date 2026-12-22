import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { JsonRpcProvider, getAddress } from 'ethers';
import { JsonlStore } from './store.js';
import { RegistryMonitor } from './monitor.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.use(express.static(path.resolve(here, '../public')));

const store = new JsonlStore(process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve('data'));
const numberFromEnv = (name, fallback, minimum = 1) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < minimum) throw new Error(`${name} must be an integer >= ${minimum}`);
  return value;
};

let monitor = null;
let provider = null;
let setupError = null;

try {
  if (!process.env.RPC_URL) throw new Error('RPC_URL is required. Copy .env.example to .env and configure the registry RPC URL.');
  if (!process.env.CONTRACT_ADDRESS) throw new Error('CONTRACT_ADDRESS is required. Set it to your deployed SchoolLibraryRegistry address.');
  const address = getAddress(process.env.CONTRACT_ADDRESS);
  provider = new JsonRpcProvider(process.env.RPC_URL);
  monitor = new RegistryMonitor({
    provider,
    address,
    store,
    startBlock: process.env.START_BLOCK ? numberFromEnv('START_BLOCK', 0, 0) : undefined,
    pollIntervalMs: numberFromEnv('POLL_INTERVAL_MS', 12_000),
    alertThreshold: numberFromEnv('ALERT_FAILED_TX_THRESHOLD', 1),
    alertWindowMinutes: numberFromEnv('ALERT_WINDOW_MINUTES', 5),
  });
} catch (error) {
  setupError = error instanceof Error ? error.message : String(error);
}

app.get('/api/summary', (_request, response) => {
  if (!monitor) return response.status(503).json({ error: setupError });
  response.json(monitor.summary());
});
app.get('/api/events', (_request, response) => {
  response.json([...store.events].sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex).slice(0, 10));
});
app.get('/api/failures', (_request, response) => {
  response.json([...store.failures].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 20));
});
app.get('/api/alerts', (_request, response) => {
  response.json([...store.alerts].reverse().slice(0, 20));
});
app.get('/api/health', (_request, response) => {
  const ready = Boolean(monitor && !setupError && !monitor.lastError);
  response.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'error', error: setupError ?? monitor?.lastError ?? null });
});

const port = numberFromEnv('PORT', 3000);
const server = app.listen(port, () => {
  console.log(`Event monitor dashboard: http://localhost:${port}`);
  if (setupError) console.error(setupError);
  else monitor.start().catch((error) => {
    setupError = error instanceof Error ? error.message : String(error);
    console.error('Monitor startup failed:', setupError);
  });
});

async function shutdown() {
  monitor?.stop();
  server.close();
  if (provider) await provider.destroy();
}
process.once('SIGINT', () => shutdown().finally(() => process.exit(0)));
process.once('SIGTERM', () => shutdown().finally(() => process.exit(0)));
