// server.js (замена) — минимально-диагностичный, async IIFE
import process from 'node:process';

function safeLog(...a){ try{ console.log(...a) } catch{} }
function safeErr(...a){ try{ console.error(...a) } catch{} }

(async () => {
  let app;
  try {
    // импортируем app *первым*
    ({ default: app } = await import('./src/app.js'));
    if (!app || typeof app.listen !== 'function') {
      safeErr('[server] ./src/app.js did not export an express app (default)');
      process.exit(1);
    }
  } catch (e) {
    safeErr('[server] failed to import ./src/app.js — showing stack:');
    safeErr(e && e.stack ? e.stack : e);
    process.exit(1);
  }

  // затем импортируем logger (чтобы избежать возможного цикла)
  let logger;
  try {
    ({ logger } = await import('./src/lib/logger.js'));
    if (!logger) {
      safeErr('[server] ./src/lib/logger.js did not export logger, falling back to console');
      logger = { info: safeLog, warn: safeLog, error: safeErr };
    }
  } catch (e) {
    safeErr('[server] failed to import ./src/lib/logger.js — falling back to console');
    safeErr(e && e.stack ? e.stack : e);
    logger = { info: safeLog, warn: safeLog, error: safeErr };
  }

  const port = parseInt(process.env.PORT || '3000', 10) || 3000;
  let server;
  try {
    server = app.listen(port, () => logger.info(`✅ API listening on http://localhost:${port}`));
  } catch (e) {
    logger.error('Failed to start server', { err: e && e.stack ? e.stack : String(e) });
    process.exit(1);
  }

  function shutdown(signal) {
    logger.warn(`Received ${signal}, shutting down...`);
    if (!server) { process.exit(0); }
    const t = setTimeout(() => {
      logger.warn('Forcing exit');
      process.exit(1);
    }, 5000);
    t.unref?.();
    server.close((err) => {
      clearTimeout(t);
      if (err) {
        logger.error('Error closing server', { err: err && err.stack ? err.stack : String(err) });
        process.exit(1);
      } else {
        logger.info('HTTP server closed');
        process.exit(0);
      }
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('uncaughtException', (err) => {
    try { logger.error('Uncaught exception', { err: err && err.stack ? err.stack : String(err) }); }
    catch (e) { safeErr('Uncaught exception', err); }
    setTimeout(() => process.exit(1), 100).unref?.();
  });
  process.on('unhandledRejection', (reason) => {
    try { logger.error('Unhandled rejection', { reason: reason && reason.stack ? reason.stack : String(reason) }); }
    catch (e) { safeErr('Unhandled rejection', reason); }
    setTimeout(() => process.exit(1), 100).unref?.();
  });
})();

// IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'Student')
//     CREATE LOGIN [Student] WITH PASSWORD = N'Student#Pass1', CHECK_POLICY = OFF;
// GO

// IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'Teacher')
//     CREATE LOGIN [Teacher] WITH PASSWORD = N'Teacher#Pass1', CHECK_POLICY = OFF;
