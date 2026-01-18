import { getPool, sql } from "../db.js";

/**
 * Запись события в таблицу логов
 * @param {string} tableName - Таблица где произошло изменение
 * @param {string} operation - INSERT | UPDATE | DELETE
 * @param {string|number} recordId - ID изменённой записи
 * @param {string} userName - Логин админа или пользователя
 * @param {string} description - Доп. информация
 */
export async function logEvent(tableName, operation, recordId, userName, description) {
    try {
        const pool = await getPool();

        await pool.request()
            .input("tableName", sql.NVarChar, tableName)
            .input("operation", sql.NVarChar, operation)
            .input("recordId", sql.NVarChar, String(recordId))
            .input("userName", sql.NVarChar, userName)
            .input("description", sql.NVarChar, description)
            .query(`
                INSERT INTO EventLogs (TableName, Operation, RecordId, UserName, Description)
                VALUES (@tableName, @operation, @recordId, @userName, @description)
            `);

    } catch (err) {
        console.error("Ошибка записи лога:", err);
    }
}
