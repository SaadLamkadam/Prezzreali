import pino from 'pino';

const LOG_LEVEL = process.env.LOG_LEVEL || 'info';

const transport = pino.transport({
  target: 'pino-pretty',
  options: {
    colorize: true,
    translateTime: 'SYS:standard',
    ignore: 'pid,hostname',
    singleLine: false,
  },
});

export const logger = pino(
  {
    level: LOG_LEVEL,
    timestamp: pino.stdTimeFunctions.isoTime,
  },
  process.env.NODE_ENV === 'production' ? undefined : transport
);
