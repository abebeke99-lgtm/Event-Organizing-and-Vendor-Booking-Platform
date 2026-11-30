const LOG_LEVELS = Object.freeze({ error: 0, warn: 1, info: 2, debug: 3 });
const VALID_LEVELS = new Set(Object.keys(LOG_LEVELS));

export function resolveLogLevel(environment = process.env) {
  const configured = String(environment.LOG_LEVEL || '').trim().toLowerCase();
  if (VALID_LEVELS.has(configured)) return configured;
  return 'info';
}

export function createAppLogger(environment = process.env, sink = console) {
  const threshold = LOG_LEVELS[resolveLogLevel(environment)];

  function emit(level, event, details = {}) {
    if (LOG_LEVELS[level] > threshold) return;
    const write = typeof sink[level] === 'function' ? sink[level] : sink.log;
    write.call(sink, JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      event,
      ...details,
    }));
  }

  return {
    error: (event, details) => emit('error', event, details),
    warn: (event, details) => emit('warn', event, details),
    info: (event, details) => emit('info', event, details),
    debug: (event, details) => emit('debug', event, details),
  };
}

export const appLogger = createAppLogger();
