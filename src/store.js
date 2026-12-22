import fs from 'node:fs';
import path from 'node:path';

export class JsonlStore {
  constructor(directory = path.resolve('data')) {
    this.directory = directory;
    fs.mkdirSync(directory, { recursive: true });
    this.paths = {
      events: path.join(directory, 'events.jsonl'),
      failures: path.join(directory, 'failures.jsonl'),
      alerts: path.join(directory, 'alerts.jsonl'),
      cursor: path.join(directory, 'cursor.json'),
    };
    this.events = this.readJsonl(this.paths.events);
    this.failures = this.readJsonl(this.paths.failures);
    this.alerts = this.readJsonl(this.paths.alerts);
    this.eventIds = new Set(this.events.map((item) => item.id));
    this.failureIds = new Set(this.failures.map((item) => item.id));
    this.cursor = this.readCursor();
  }

  readJsonl(file) {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  readCursor() {
    if (!fs.existsSync(this.paths.cursor)) return null;
    return JSON.parse(fs.readFileSync(this.paths.cursor, 'utf8'));
  }

  append(file, record) {
    fs.appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8');
  }

  addEvent(event) {
    if (this.eventIds.has(event.id)) return false;
    this.append(this.paths.events, event);
    this.events.push(event);
    this.eventIds.add(event.id);
    return true;
  }

  addFailure(failure) {
    if (this.failureIds.has(failure.id)) return false;
    this.append(this.paths.failures, failure);
    this.failures.push(failure);
    this.failureIds.add(failure.id);
    return true;
  }

  addAlert(alert) {
    this.append(this.paths.alerts, alert);
    this.alerts.push(alert);
  }

  setCursor(cursor) {
    const temporary = `${this.paths.cursor}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(cursor, null, 2)}\n`, 'utf8');
    fs.renameSync(temporary, this.paths.cursor);
    this.cursor = cursor;
  }
}

export function evaluateFailureAlert(failures, threshold, windowMinutes, now = Date.now()) {
  const windowStart = now - windowMinutes * 60_000;
  const recent = failures.filter((failure) => Date.parse(failure.timestamp) >= windowStart);
  return {
    rule: `Alert when ${threshold} or more failed transaction(s) occur within ${windowMinutes} minute(s)`,
    threshold,
    windowMinutes,
    recentFailures: recent.length,
    triggered: recent.length >= threshold,
    latestFailure: recent.at(-1) ?? null,
  };
}
