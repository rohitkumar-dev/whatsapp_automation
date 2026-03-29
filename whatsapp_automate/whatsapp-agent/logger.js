// ─────────────────────────────────────────────────────────────────────────────
//  logger.js — Winston logger with daily-rotating file + colorized console.
//  Log level is controlled by the LOG_LEVEL environment variable (default: info)
// ─────────────────────────────────────────────────────────────────────────────

import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import path from 'path';

const { combine, timestamp, colorize, printf, json, errors } = winston.format;

// ── Console format ────────────────────────────────────────────────────────────
const consoleFormat = combine(
  colorize({ all: true }),
  timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  errors({ stack: true }),
  printf(({ level, message, timestamp, stack }) => {
    return stack
      ? `[${timestamp}] ${level}: ${message}\n${stack}`
      : `[${timestamp}] ${level}: ${message}`;
  }),
);

// ── File format (JSON) ────────────────────────────────────────────────────────
const fileFormat = combine(
  timestamp(),
  errors({ stack: true }),
  json(),
);

// ── Transports ────────────────────────────────────────────────────────────────
const appFileTransport = new DailyRotateFile({
  filename: path.join('logs', 'app-%DATE%.log'),
  datePattern: 'YYYY-MM-DD',
  zippedArchive: false,
  maxSize: '20m',
  maxFiles: '14d',
  format: fileFormat,
  level: 'debug',
});

const errorFileTransport = new DailyRotateFile({
  filename: path.join('logs', 'error-%DATE%.log'),
  datePattern: 'YYYY-MM-DD',
  zippedArchive: false,
  maxSize: '20m',
  maxFiles: '14d',
  format: fileFormat,
  level: 'error',
});

const consoleTransport = new winston.transports.Console({
  format: consoleFormat,
});

// ── Logger instance ───────────────────────────────────────────────────────────
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  transports: [consoleTransport, appFileTransport, errorFileTransport],
  exitOnError: false,
});

export default logger;
