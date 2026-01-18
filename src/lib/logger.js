// src/lib/logger.js
import fs from 'node:fs';
import path from 'node:path';
import winston from 'winston';
let DailyRotateFile;
try {
  // попробуем импортировать модуль — если его нет, упадём в catch и будем только в консоль
  // это синхронный import, потому что мы в ESM модуле
  // если пакет не установлен — будет исключение
  // eslint-disable-next-line node/no-missing-require
  DailyRotateFile = (await import('winston-daily-rotate-file')).default || (await import('winston-daily-rotate-file'));
} catch (e) {
  // не фатально — будем логировать в консоль
  DailyRotateFile = null;
}

const {
  LOG_LEVEL = 'info',
  LOG_DIR = path.resolve(process.cwd(), './logs'),
  LOG_MAX_DAYS = '14',
} = process.env;

// Попытка создать каталог логов — если не получится, продолжим, но будем логировать в консоль
try {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
} catch (e) {
  // ничего не бросаем — fallback к консоли ниже
  // но можно вывести предупреждение
  // eslint-disable-next-line no-console
  console.warn('logger: could not ensure log dir exists:', e?.message || e);
}

// собственные уровни (включая 'http')
const levels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  verbose: 4,
  debug: 5,
  silly: 6,
};

// redact util — рекурсивно маскирует чувствительные ключи
function redact(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const secretKeys = ['password', 'pwd', 'pass', 'token', 'jwt', 'authorization', 'secret', 'auth'];
  const clone = Array.isArray(obj) ? [...obj] : { ...obj };
  for (const k of Object.keys(clone)) {
    try {
      if (typeof k === 'string' && secretKeys.includes(k.toLowerCase())) {
        clone[k] = '[REDACTED]';
      } else if (typeof clone[k] === 'object' && clone[k] !== null) {
        clone[k] = redact(clone[k]);
      } else if (typeof clone[k] === 'string') {
        // также маскируем длинные-looking tokens
        if (/^[A-Za-z0-9\-_\.]{40,}$/.test(clone[k])) clone[k] = '[REDACTED]';
      }
    } catch {
      // ignore
    }
  }
  return clone;
}

// JSON-формат для файлов — применяем redact и помещаем безопасный meta в info.meta
const jsonFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
  winston.format((info) => {
    // info может содержать message + arbitrary meta keys
    // сохраним meta в info.meta, чтобы JSON-лог выглядел аккуратно
    const meta = { ...info };
    delete meta.level;
    delete meta.message;
    delete meta.timestamp;
    // не мутируем message/level/timestamp — добавляем meta
    info.meta = redact(meta);
    return info;
  })(),
  winston.format.json()
);

// консоль — приятный вид для разработки
const consoleFormat = winston.format.combine(
  winston.format.colorize({ all: true }),
  winston.format.timestamp({ format: 'HH:mm:ss' }),
  winston.format.printf(({ timestamp, level, message, meta = undefined, ...rest }) => {
    // корректно собираем meta: берём meta если есть, иначе берём любые остальные поля
    const restKeys = Object.keys(rest || {});
    const metaObj = (meta && Object.keys(meta).length) ? meta :
                    (restKeys.length ? rest : null);
    const metaStr = metaObj ? ` ${JSON.stringify(redact(metaObj))}` : '';
    return `${timestamp} ${level} ${message}${metaStr}`;
  })
);

// Попробуем создать file-транспорты, но без падения
let techTransport = null;
let auditTransport = null;

if (DailyRotateFile) {
  try {
    techTransport = new DailyRotateFile({
      dirname: LOG_DIR,
      filename: 'app-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxFiles: `${LOG_MAX_DAYS}d`,
      level: LOG_LEVEL,
      handleExceptions: true,
      handleRejections: true,
    });
  } catch (e) {
    // fallback
    // eslint-disable-next-line no-console
    console.warn('logger: failed to create tech file transport:', e?.message || e);
    techTransport = null;
  }

  try {
    auditTransport = new DailyRotateFile({
      dirname: LOG_DIR,
      filename: 'audit-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxFiles: `${LOG_MAX_DAYS}d`,
      level: 'info',
      handleExceptions: true,
      handleRejections: true,
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('logger: failed to create audit file transport:', e?.message || e);
    auditTransport = null;
  }
}

// Построим транспорты с учётом fallback
const techTransports = [];

// всегда добавляем консоль
techTransports.push(new winston.transports.Console({ level: LOG_LEVEL, format: consoleFormat }));

// добавим file transport только если успешно создан
if (techTransport) techTransports.push(techTransport);

// основной логгер (технический)
export const logger = winston.createLogger({
  levels,
  level: LOG_LEVEL,
  transports: techTransports,
  format: jsonFormat,
  exitOnError: false,
});

// отдельный логгер для аудита (логины, 2FA, OIDC и т.п.)
const auditTransports = [new winston.transports.Console({ level: 'info', format: consoleFormat })];
if (auditTransport) auditTransports.push(auditTransport);

export const audit = winston.createLogger({
  levels,
  level: 'info',
  transports: auditTransports,
  format: jsonFormat,
  exitOnError: false,
});

// stream для morgan: app.use(morgan('combined', { stream: logger.stream }))
logger.stream = {
  write: (msg) => {
    const trimmed = (msg || '').toString().trim();
    if (trimmed) logger.info(trimmed);
  },
};

export default logger;
