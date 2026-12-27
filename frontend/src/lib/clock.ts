let offset = Date.now() - performance.now();

export function syncClock(serverTime: string) {
  offset = Date.parse(serverTime) - performance.now();
}

export function serverNow() {
  return performance.now() + offset;
}
