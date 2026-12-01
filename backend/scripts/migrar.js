// Aplica las migraciones pendientes a la base configurada en .env (sin necesitar el cliente mysql).
//   npm run migrar
// Cada migración se marca en la tabla Migraciones_Aplicadas para no repetirla.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const DIR = path.join(__dirname, '..', '..', 'database');

// Comprueba si la migración ya está presente aunque se haya aplicado a mano antes de existir este script.
const yaPresente = {
  'migracion_002_foto_perfil.sql': `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Usuarios' AND COLUMN_NAME = 'foto_url'`,
  'migracion_004_verificacion_email.sql': `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Usuarios' AND COLUMN_NAME = 'email_verificado'`,
};

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'uniraite',
    multipleStatements: true,
  });
  await conn.query(`CREATE TABLE IF NOT EXISTS Migraciones_Aplicadas (
      nombre VARCHAR(100) PRIMARY KEY, aplicada DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
  const [hechas] = await conn.query('SELECT nombre FROM Migraciones_Aplicadas');
  const aplicadas = new Set(hechas.map((h) => h.nombre));

  const archivos = fs.readdirSync(DIR).filter((f) => /^migracion_\d+.*\.sql$/.test(f)).sort();
  for (const f of archivos) {
    if (aplicadas.has(f)) continue;
    let presente = false;
    if (yaPresente[f]) {
      const [[r]] = await conn.query(yaPresente[f]);
      presente = Number(r.n) > 0;
    }
    if (!presente) await conn.query(fs.readFileSync(path.join(DIR, f), 'utf8'));
    await conn.query('INSERT INTO Migraciones_Aplicadas (nombre) VALUES (?)', [f]);
    console.log(`${f}: ${presente ? 'ya estaba' : 'aplicada'}`);
  }
  console.log('Base de datos al día.');
  await conn.end();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
