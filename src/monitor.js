import { Interface, getAddress } from 'ethers';
import { evaluateFailureAlert } from './store.js';

const registryInterface = new Interface([
  'event RecordIssued(bytes32 indexed recordId, string bookId, address indexed borrower, uint256 dueDate, bytes32 docHash)',
  'event RecordRevoked(bytes32 indexed recordId)',
]);
const watchedTopics = [
  registryInterface.getEvent('RecordIssued').topicHash,
  registryInterface.getEvent('RecordRevoked').topicHash,
];

export class RegistryMonitor {
  constructor({ provider, address, store, startBlock, pollIntervalMs = 12_000, alertThreshold = 1, alertWindowMinutes = 5 }) {
    this.provider = provider;
    this.address = getAddress(address);
    this.store = store;
    this.configuredStartBlock = startBlock;
    this.pollIntervalMs = pollIntervalMs;
    this.alertThreshold = alertThreshold;
    this.alertWindowMinutes = alertWindowMinutes;
    this.timer = null;
    this.running = false;
    this.lastError = null;
    this.chainId = null;
  }

  async start() {
    if (this.running) return;
    const network = await this.provider.getNetwork();
    this.chainId = network.chainId.toString();
    const head = await this.provider.getBlockNumber();
    if (!this.store.cursor) {
      const nextBlock = this.configuredStartBlock ?? head;
      this.store.setCursor({ chainId: this.chainId, address: this.address, nextBlock });
      console.log(`Starting registry scan at block ${nextBlock} on chain ${this.chainId}`);
    } else {
      if (this.store.cursor.chainId !== this.chainId || this.store.cursor.address !== this.address) {
        throw new Error('Stored cursor belongs to a different chain or contract; use a fresh DATA_DIR or correct configuration.');
      }
      console.log(`Resuming registry scan at block ${this.store.cursor.nextBlock} on chain ${this.chainId}`);
    }
    this.running = true;
    await this.pollOnce();
    this.timer = setInterval(() => this.pollOnce().catch((error) => this.recordError(error)), this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
  }

  recordError(error) {
    this.lastError = error instanceof Error ? error.message : String(error);
    console.error('Registry polling failed:', this.lastError);
  }

  async pollOnce() {
    const head = await this.provider.getBlockNumber();
    let nextBlock = this.store.cursor.nextBlock;
    while (nextBlock <= head) {
      const logs = await this.provider.getLogs({
        address: this.address,
        fromBlock: nextBlock,
        toBlock: nextBlock,
        topics: [watchedTopics],
      });
      for (const log of logs) this.persistLog(log);
      await this.findFailedTransactions(nextBlock);
      this.store.setCursor({ chainId: this.chainId, address: this.address, nextBlock: nextBlock + 1 });
      nextBlock += 1;
    }
    this.lastError = null;
  }

  persistLog(log) {
    const parsed = registryInterface.parseLog(log);
    if (!parsed) return;
    const issued = parsed.name === 'RecordIssued';
    const event = {
      id: `${this.chainId}:${log.transactionHash}:${log.index}`,
      type: issued ? 'issued' : 'revoked',
      recordId: parsed.args.recordId,
      bookId: issued ? parsed.args.bookId : null,
      borrower: issued ? parsed.args.borrower : null,
      dueDate: issued ? parsed.args.dueDate.toString() : null,
      docHash: issued ? parsed.args.docHash : null,
      transactionHash: log.transactionHash,
      blockNumber: log.blockNumber,
      logIndex: log.index,
      timestamp: new Date().toISOString(),
    };
    this.store.addEvent(event);
  }

  async findFailedTransactions(blockNumber) {
    const block = await this.provider.getBlock(blockNumber, true);
    if (!block) return;
    for (const transaction of block.transactions) {
      const hash = typeof transaction === 'string' ? transaction : transaction.hash;
      const receipt = await this.provider.getTransactionReceipt(hash);
      if (!receipt || receipt.status !== 0) continue;
      const failure = {
        id: `${this.chainId}:${hash}`,
        transactionHash: hash,
        blockNumber,
        from: receipt.from,
        to: receipt.to,
        timestamp: new Date(Number(block.timestamp) * 1000).toISOString(),
        status: 'failed',
      };
      this.store.addFailure(failure);
      this.alertIfTriggered(failure);
    }
  }

  alertIfTriggered(failure) {
    const alert = evaluateFailureAlert(this.store.failures, this.alertThreshold, this.alertWindowMinutes);
    if (alert.triggered) {
      const entry = { timestamp: new Date().toISOString(), transactionHash: failure.transactionHash, ...alert };
      this.store.addAlert(entry);
      console.warn(`ALERT: ${alert.rule}. Recent failures: ${alert.recentFailures}.`);
    }
  }

  summary() {
    const alert = evaluateFailureAlert(this.store.failures, this.alertThreshold, this.alertWindowMinutes);
    return {
      chainId: this.chainId,
      contractAddress: this.address,
      issued: this.store.events.filter((event) => event.type === 'issued').length,
      revoked: this.store.events.filter((event) => event.type === 'revoked').length,
      failedTransactions: this.store.failures.length,
      alert,
      lastScannedBlock: this.store.cursor.nextBlock - 1,
      lastError: this.lastError,
    };
  }
}
