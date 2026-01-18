import { getPool, sql } from "../db.js";

/**
 * Запись события в таблицу EventLogs
 */
export async function logToDb(eventType, actor, recordId, detailsObj) {
  try {
    console.log("[LOG-TO-DB] TRY INSERT:", { eventType, actor, recordId, detailsObj });

    const pool = await getPool();
    await pool.request()
      .input("eventType", sql.NVarChar, eventType)
      .input("actor", sql.NVarChar, actor || "unknown")
      .input("recordId", sql.NVarChar, String(recordId ?? ""))
      .input("details", sql.NVarChar, JSON.stringify(detailsObj))
      .query(`
        INSERT INTO dbo.eventlogs (EventType, Actor, RecordId, Details)
        VALUES (@eventType, @actor, @recordId, @details)
      `);

    console.log("[LOG-TO-DB] INSERT SUCCESS");
  } catch (err) {
    console.error("Ошибка записи лога в БД:", err);
  }
}
