// Prepara una base de datos de pruebas aislada (uniraite_test) y levanta la API en un puerto libre.
// Se debe requerir ANTES que cualquier módulo de src/ para que tome estas variables.
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.DB_NAME_TEST || 'uniraite_test';
process.env.JWT_SECRET = 'secreto-de-pruebas';
process.env.DOMINIOS_INSTITUCIONALES = 'alumnos.test.edu.mx';
process.env.SMTP_HOST = ''; // modo consola: los códigos quedan en bandejaDesarrollo
process.env.UPLOADS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'uniraite-fotos-'));
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const mysql = require('mysql2/promise');

/** Crea (o recrea) la base de pruebas a partir de database/schema.sql. */
async function crearBaseDePruebas() {
  const nombre = process.env.DB_NAME;
  let sql = fs.readFileSync(path.join(__dirname, '..', '..', 'database', 'schema.sql'), 'utf8');
  sql = sql
    .replace(/DROP DATABASE IF EXISTS uniraite;/, `DROP DATABASE IF EXISTS \`${nombre}\`;`)
    .replace(/CREATE DATABASE uniraite /, `CREATE DATABASE \`${nombre}\` `)
    .replace(/USE uniraite;/, `USE \`${nombre}\`;`);

  const [tablas, triggers = ''] = sql.split(/^DELIMITER \$\$\s*$/m);
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true,
  });
  await conn.query(tablas);
  for (const t of triggers.replace(/^DELIMITER ;\s*$/m, '').split('$$')) {
    if (t.trim()) await conn.query(t);
  }
  await conn.end();
}

/** Arranca la API en un puerto aleatorio y regresa helpers para llamarla. */
async function levantarApi() {
  const app = require('../src/app');
  const servidor = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  const base = `http://127.0.0.1:${servidor.address().port}/api`;

  async function api(metodo, ruta, { token, body } = {}) {
    const res = await fetch(base + ruta, {
      method: metodo,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const texto = await res.text();
    return { status: res.status, data: texto ? JSON.parse(texto) : null };
  }

  return { api, base, cerrar: () => new Promise((ok) => servidor.close(ok)) };
}

module.exports = { crearBaseDePruebas, levantarApi };
