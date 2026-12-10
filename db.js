const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'gestion.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);

// Auto-upgrade if an older schema exists (e.g. cigarrillos without 'tipo' column)
try {
  const cols = db.prepare(`PRAGMA table_info(cigarrillos)`).all();
  if (cols.length > 0 && !cols.some((c) => c.name === 'tipo')) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE IF EXISTS pedido_items;
      DROP TABLE IF EXISTS pedidos;
      DROP TABLE IF EXISTS faltantes;
      DROP TABLE IF EXISTS cigarrillos;
      DROP TABLE IF EXISTS palets;
      DROP TABLE IF EXISTS historial;
      DROP TABLE IF EXISTS meta;
      PRAGMA foreign_keys = ON;
    `);
  }
} catch {
  // Fresh DB
}

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS categorias_palets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE
  );

  CREATE TABLE IF NOT EXISTS puestos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE
  );

  CREATE TABLE IF NOT EXISTS palets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto TEXT NOT NULL,
    sabor TEXT NOT NULL DEFAULT '',
    categoria TEXT NOT NULL DEFAULT 'Bebidas sin alcohol',
    palets REAL NOT NULL DEFAULT 0,
    bultos INTEGER NOT NULL DEFAULT 0,
    ubicacion TEXT NOT NULL DEFAULT '',
    notas TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS cigarrillos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo TEXT NOT NULL,
    cajas REAL NOT NULL DEFAULT 0,
    notas TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS faltantes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto TEXT NOT NULL,
    categoria TEXT NOT NULL DEFAULT 'Otros',
    cantidad TEXT NOT NULL DEFAULT '',
    prioridad TEXT NOT NULL DEFAULT 'normal',
    estado TEXT NOT NULL DEFAULT 'pendiente',
    notas TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    proveedor TEXT NOT NULL,
    estado TEXT NOT NULL DEFAULT 'pedido',
    notas TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pedido_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    faltante_id INTEGER,
    producto TEXT NOT NULL,
    cantidad TEXT NOT NULL DEFAULT '',
    notas TEXT NOT NULL DEFAULT '',
    recibido INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS historial (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    modulo TEXT NOT NULL,
    accion TEXT NOT NULL,
    detalle TEXT NOT NULL,
    usuario TEXT NOT NULL DEFAULT 'Sin puesto',
    created_at TEXT NOT NULL
  );
`);

// Ensure default pallet categories exist (no placeholder inventory data)
const defaultPaletCats = [
  'Bebidas sin alcohol',
  'Cervezas',
  'Bebidas con alcohol',
  'Otros'
];

const insertCat = db.prepare(`INSERT OR IGNORE INTO categorias_palets (nombre) VALUES (?)`);
for (const c of defaultPaletCats) {
  insertCat.run(c);
}

function nowISO() {
  return new Date().toISOString();
}

function logAction(modulo, accion, detalle, usuario = 'Sin puesto') {
  const cleanUser = (usuario || 'Sin puesto').trim() || 'Sin puesto';
  db.prepare(
    `INSERT INTO historial (modulo, accion, detalle, usuario, created_at) VALUES (?, ?, ?, ?, ?)`
  ).run(modulo, accion, detalle, cleanUser, nowISO());
}

module.exports = {
  db,
  DB_PATH,
  nowISO,
  logAction
};
