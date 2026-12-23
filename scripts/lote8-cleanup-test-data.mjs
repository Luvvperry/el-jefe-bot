// Limpieza única (Lote 8): borra los registros de prueba que el Lote 4 dejó
// en el banco de producción. Solo toca los identificadores exactos:
//   - código de premio JEFE-FS3U5N (arcade_codes)
//   - progreso de la torre del usuario ficticio 521@test (torre_progress)
//   - fila de usuario del usuario ficticio 521@test (users)
// Nunca borra datos de usuarios reales. Idempotente: si ya se limpió,
// no borra nada y lo reporta.
//
// Uso (con el bot APAGADO para no pelear por el lock de SQLite):
//   node scripts/lote8-cleanup-test-data.mjs [ruta/a/el-jefe.db]
import Database from 'better-sqlite3';

const dbPath = process.argv[2] ?? new URL('../data/el-jefe.db', import.meta.url).pathname;
const db = new Database(dbPath);

const before = {
  arcade: db.prepare("SELECT COUNT(*) AS c FROM arcade_codes WHERE code = 'JEFE-FS3U5N'").get().c,
  torre: db.prepare("SELECT COUNT(*) AS c FROM torre_progress WHERE user_jid = '521@test'").get().c,
  users: db.prepare("SELECT COUNT(*) AS c FROM users WHERE jid = '521@test'").get().c,
};
console.log('Antes:', JSON.stringify(before));

const cleaned = {
  arcadeCodes: db.prepare("DELETE FROM arcade_codes WHERE code = 'JEFE-FS3U5N'").run().changes,
  torreRows: db.prepare("DELETE FROM torre_progress WHERE user_jid = '521@test'").run().changes,
  users: db.prepare("DELETE FROM users WHERE jid = '521@test'").run().changes,
};
console.log('Borrados:', JSON.stringify(cleaned));

const after = {
  arcade: db.prepare("SELECT COUNT(*) AS c FROM arcade_codes WHERE code = 'JEFE-FS3U5N'").get().c,
  torre: db.prepare("SELECT COUNT(*) AS c FROM torre_progress WHERE user_jid = '521@test'").get().c,
  users: db.prepare("SELECT COUNT(*) AS c FROM users WHERE jid = '521@test'").get().c,
};
console.log('Después:', JSON.stringify(after));
db.close();
console.log(after.arcade === 0 && after.torre === 0 && after.users === 0 ? 'Limpieza OK.' : 'OJO: quedaron registros de prueba.');
