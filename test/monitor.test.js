import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Interface } from 'ethers';
import { RegistryMonitor } from '../src/monitor.js';
import { JsonlStore } from '../src/store.js';

const contractAddress = '0x0000000000000000000000000000000000000011';
const transactionHash = `0x${'ab'.repeat(32)}`;
const registryInterface = new Interface([
  'event RecordIssued(bytes32 indexed recordId, string bookId, address indexed borrower, uint256 dueDate, bytes32 docHash)',
  'event RecordRevoked(bytes32 indexed recordId)',
]);

function makeLog(eventName, args, index) {
  const fragment = registryInterface.getEvent(eventName);
  const encoded = registryInterface.encodeEventLog(fragment, args);
  return {
    address: contractAddress,
    topics: encoded.topics,
    data: encoded.data,
    transactionHash,
    blockNumber: 5,
    index,
  };
}

function tempStore() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-monitor-'));
  return { directory, store: new JsonlStore(directory) };
}

function fakeProvider(logs = [], failed = false) {
  return {
    async getNetwork() { return { chainId: 11155111n }; },
    async getBlockNumber() { return 5; },
    async getLogs({ fromBlock, toBlock }) {
      return fromBlock === 5 && toBlock === 5 ? logs : [];
    },
    async getBlock() {
      return { timestamp: Math.floor(Date.now() / 1000), transactions: failed ? [transactionHash] : [] };
    },
    async getTransactionReceipt(hash) {
      return { status: failed ? 0 : 1, from: contractAddress, to: contractAddress, transactionHash: hash };
    },
  };
}

test('decodes and persists issued and revoked registry logs while advancing its cursor', async () => {
  const recordId = `0x${'11'.repeat(32)}`;
  const docHash = `0x${'22'.repeat(32)}`;
  const logs = [
    makeLog('RecordIssued', [recordId, 'BOOK-101', contractAddress, 1_800_000_000n, docHash], 0),
    makeLog('RecordRevoked', [recordId], 1),
  ];
  const { directory, store } = tempStore();
  const monitor = new RegistryMonitor({ provider: fakeProvider(logs), address: contractAddress, store, startBlock: 5 });

  await monitor.start();
  monitor.stop();
  assert.equal(monitor.summary().issued, 1);
  assert.equal(monitor.summary().revoked, 1);
  assert.equal(monitor.summary().lastScannedBlock, 5);
  assert.equal(store.events[0].bookId, 'BOOK-101');
  assert.equal(new JsonlStore(directory).events.length, 2);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('persists reverted transaction receipts and triggers the configured alert', async () => {
  const { directory, store } = tempStore();
  const monitor = new RegistryMonitor({
    provider: fakeProvider([], true), address: contractAddress, store, startBlock: 5,
    alertThreshold: 1, alertWindowMinutes: 5,
  });

  await monitor.start();
  monitor.stop();
  assert.equal(monitor.summary().failedTransactions, 1);
  assert.equal(monitor.summary().alert.triggered, true);
  assert.equal(store.alerts.length, 1);
  assert.equal(new JsonlStore(directory).failures[0].transactionHash, transactionHash);
  fs.rmSync(directory, { recursive: true, force: true });
});
