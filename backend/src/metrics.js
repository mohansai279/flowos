// metrics.js: FlowOS watches itself. Counts requests, errors and speed.
import { terminalCount } from './services/terminal.js';

const started = Date.now();
let requests = 0, errors = 0;
const times = [];

export function measure(req, res, next) {
  const begin = performance.now();
  res.on('finish', () => {
    requests++;
    if (res.statusCode >= 500) errors++;
    times.push(performance.now() - begin);
    if (times.length > 1000) times.shift();
  });
  next();
}
export function snapshot() {
  const sorted = [...times].sort((a, b) => a - b);
  return {
    uptimeSeconds: Math.round((Date.now() - started) / 1000), requests, errors,
    slowest5PercentMs: Math.round(sorted[Math.floor(sorted.length * 0.95)] || 0),
    memoryMb: Math.round(process.memoryUsage().rss / 1048576), terminals: terminalCount(),
  };
}
