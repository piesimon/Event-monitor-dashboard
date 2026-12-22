import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateFailureAlert, JsonlStore } from '../src/store.js';

function tempDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'registry-monitor-'));
}

test('persists events and deduplicates them across process restarts', () => {
  const directory = tempDirectory();
  const first = new JsonlStore(directory);
  const event = { id: 'chain:tx:0', type: 'issued', blockNumber: 20 };
  assert.equal(first.addEvent(event), true);
  assert.equal(first.addEvent(event), false);
  const reopened = new JsonlStore(directory);
  assert.deepEqual(reopened.events, [event]);
  reopened.setCursor({ chainId: '11155111', address: '0xabc', nextBlock: 21 });
  assert.equal(new JsonlStore(directory).cursor.nextBlock, 21);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('stores failed transactions once', () => {
  const directory = tempDirectory();
  const store = new JsonlStore(directory);
  const failure = { id: 'chain:tx', transactionHash: 'tx', timestamp: new Date().toISOString() };
  assert.equal(store.addFailure(failure), true);
  assert.equal(store.addFailure(failure), false);
  assert.equal(new JsonlStore(directory).failures.length, 1);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('triggers the configured rolling-window alert only at its threshold', () => {
  const now = Date.now();
  const failures = [
    { timestamp: new Date(now - 60_000).toISOString() },
    { timestamp: new Date(now - 10 * 60_000).toISOString() },
  ];
  assert.equal(evaluateFailureAlert(failures, 2, 5, now).triggered, false);
  const active = evaluateFailureAlert([{ timestamp: new Date(now - 60_000).toISOString() }], 1, 5, now);
  assert.equal(active.triggered, true);
  assert.equal(active.recentFailures, 1);
});
