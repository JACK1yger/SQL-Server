import sql from 'mssql';
import 'dotenv/config';

const config = {
  server: process.env.DB_SERVER || JACKLYGER,
  port: Number(process.env.DB_PORT || 1433),
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || '123',
  database: process.env.DB_DATABASE || 'LabBD2',
  options: {
    encrypt: process.env.DB_ENCRYPT === 'true',
    trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE === 'true',
    enableArithAbort: true
  },
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000
  }
};

let poolPromise;

/** Возвращает (лениво) один общий пул подключений */
export function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(config)
      .connect()
      .then(pool => {
        console.log('[MSSQL] Connected:', `${config.server}:${config.port}/${config.database}`);
        return pool;
      })
      .catch(err => {
        console.error('[MSSQL] Connection error:', err);
        poolPromise = undefined;
        throw err;
      });
  }
  return poolPromise;
}

export { sql };
