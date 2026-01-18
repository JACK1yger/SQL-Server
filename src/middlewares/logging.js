// src/middlewares/logging.js
import crypto from 'node:crypto';
import { logger } from '../lib/logger.js';

// берём request id из заголовка или генерируем
export function requestId(req, _res, next) {
  req.id = req.headers['x-request-id'] || crypto.randomUUID();
  // пробросим обратно, чтобы фронт/балансер видел тот же id
  resSetHeaderSafe(req, 'x-request-id', req.id);
  next();
}

function resSetHeaderSafe(req, name, value) {
  // Поддержка для тестов/стабильности: req.res может быть не задан
  try { req.res?.setHeader?.(name, value); } catch {}
}

// helper для безопасного копирования метаданных (без секретов)
function safeMeta(req) {
  const meta = {
    reqId: req.id,
    method: req.method,
    url: req.originalUrl || req.url,
    ip: (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').toString(),
    ua: req.headers['user-agent'],
    params: req.params && Object.keys(req.params).length ? { ...req.params } : undefined,
    query: req.query && Object.keys(req.query).length ? { ...req.query } : undefined,
    // body может быть большой — записываем только когда есть (без файлоподобных объектов)
    body: req.body && Object.keys(req.body).length ? { ...req.body } : undefined,
  };

  // не включаем заголовки целиком (там может быть Authorization)
  // но если нужно — добавь только безопасные заголовки
  return meta;
}

export function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();

  const meta = safeMeta(req);

  // логируем входящий запрос как http
  logger.http('REQ', meta);

  // on finish/close
  const onFinish = () => {
    try {
      const durationMs = Number((process.hrtime.bigint() - start) / 1_000_000n);
      const out = {
        ...meta,
        status: res.statusCode,
        durationMs,
        length: Number(res.getHeader('content-length') || 0),
      };
      logger.http('RES', out);
    } catch (e) {
      // ничего не делаем — чтобы не ломать обработку запроса
      logger.error('requestLogger.finish.error', { error: (e && e.message) || e });
    } finally {
      cleanup();
    }
  };

  const onClose = () => {
    try {
      const durationMs = Number((process.hrtime.bigint() - start) / 1_000_000n);
      logger.warn('RES_CLOSED', { ...meta, status: res.statusCode, durationMs });
    } catch (e) {
      logger.error('requestLogger.close.error', { error: (e && e.message) || e });
    } finally {
      cleanup();
    }
  };

  function cleanup() {
    res.removeListener('finish', onFinish);
    res.removeListener('close', onClose);
  }

  res.on('finish', onFinish);
  res.on('close', onClose);

  next();
}
