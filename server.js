const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { URL } = require('node:url');
const { db, DB_PATH, nowISO, logAction } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

// Connected SSE clients for real-time updates across LAN
const sseClients = new Set();

function broadcast(modulo, action = 'change') {
  const payload = `data: ${JSON.stringify({ type: 'update', modulo, action, at: nowISO() })}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push({ interface: name, address: addr.address, url: `http://${addr.address}:${PORT}` });
      }
    }
  }
  const score = (item) => {
    const n = item.interface.toLowerCase();
    if (n.includes('vethernet') || n.includes('wsl') || n.includes('virtual') || n.includes('vmware') || item.address.startsWith('192.168.56.')) return 2;
    if (n.includes('wi-fi') || n.includes('wifi') || n.includes('wlan')) return 0;
    return 1;
  };
  ips.sort((a, b) => score(a) - score(b));
  return ips;
}

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Payload demasiado grande'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toInt(v, fallback = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function roundHalf(n) {
  return Math.max(0, Math.round(n * 2) / 2);
}

function getUserFromReq(req, body) {
  const fromBody = body && typeof body.usuario === 'string' ? body.usuario.trim() : '';
  const fromHeader = typeof req.headers['x-usuario'] === 'string' ? decodeURIComponent(req.headers['x-usuario']).trim() : '';
  return fromBody || fromHeader || 'Sin puesto';
}

function getPedidosWithItems() {
  const pedidos = db.prepare(`SELECT * FROM pedidos ORDER BY id DESC`).all();
  const items = db.prepare(`SELECT * FROM pedido_items ORDER BY id ASC`).all();
  const byPedido = new Map();
  for (const item of items) {
    if (!byPedido.has(item.pedido_id)) byPedido.set(item.pedido_id, []);
    byPedido.get(item.pedido_id).push(item);
  }
  return pedidos.map((p) => ({
    ...p,
    items: byPedido.get(p.id) || []
  }));
}

async function handleAPI(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method;

  // --- SSE Real-time stream ---
  if (method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    });
    res.write(`data: ${JSON.stringify({ type: 'connected', clients: sseClients.size + 1 })}\n\n`);
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // --- Network & Server Info ---
  if (method === 'GET' && pathname === '/api/info') {
    return sendJSON(res, 200, {
      port: PORT,
      ips: getLocalIPs(),
      clients: sseClients.size,
      dbPath: DB_PATH,
      hostname: os.hostname()
    });
  }

  // --- Categorías de Palets ---
  if (method === 'GET' && pathname === '/api/categorias-palets') {
    const rows = db.prepare(`SELECT * FROM categorias_palets ORDER BY id ASC`).all();
    return sendJSON(res, 200, rows);
  }

  if (method === 'POST' && pathname === '/api/categorias-palets') {
    const body = await readBody(req);
    const nombre = String(body.nombre || '').trim();
    if (!nombre) return sendJSON(res, 400, { error: 'El nombre de la categoría es obligatorio' });
    db.prepare(`INSERT OR IGNORE INTO categorias_palets (nombre) VALUES (?)`).run(nombre);
    const rows = db.prepare(`SELECT * FROM categorias_palets ORDER BY id ASC`).all();
    broadcast('categorias', 'create');
    return sendJSON(res, 201, rows);
  }

  // --- Puestos personalizados ---
  if (method === 'GET' && pathname === '/api/puestos') {
    const rows = db.prepare(`SELECT * FROM puestos ORDER BY nombre COLLATE NOCASE ASC`).all();
    return sendJSON(res, 200, rows);
  }

  if (method === 'POST' && pathname === '/api/puestos') {
    const body = await readBody(req);
    const nombre = String(body.nombre || '').trim();
    if (!nombre) return sendJSON(res, 400, { error: 'El nombre del puesto es obligatorio' });
    db.prepare(`INSERT OR IGNORE INTO puestos (nombre) VALUES (?)`).run(nombre);
    const rows = db.prepare(`SELECT * FROM puestos ORDER BY nombre COLLATE NOCASE ASC`).all();
    broadcast('puestos', 'create');
    return sendJSON(res, 201, rows);
  }

  let match = pathname.match(/^\/api\/puestos\/(\d+)$/);
  if (method === 'DELETE' && match) {
    db.prepare(`DELETE FROM puestos WHERE id = ?`).run(Number(match[1]));
    broadcast('puestos', 'delete');
    return sendJSON(res, 200, { ok: true });
  }

  // --- Dashboard Summary ---
  if (method === 'GET' && pathname === '/api/summary') {
    const palets = db.prepare(`SELECT * FROM palets ORDER BY producto COLLATE NOCASE ASC, sabor COLLATE NOCASE ASC`).all();
    const cigarrillos = db.prepare(`SELECT * FROM cigarrillos ORDER BY tipo COLLATE NOCASE ASC`).all();
    const faltantes = db.prepare(`SELECT * FROM faltantes ORDER BY id DESC`).all();
    const pedidos = getPedidosWithItems();
    const historial = db.prepare(`SELECT * FROM historial ORDER BY id DESC LIMIT 20`).all();

    const totalPalets = Math.round(palets.reduce((acc, p) => acc + toNum(p.palets), 0) * 100) / 100;
    const totalBultos = palets.reduce((acc, p) => acc + toInt(p.bultos), 0);

    const totalCajasCig = Math.round(cigarrillos.reduce((acc, c) => acc + toNum(c.cajas), 0) * 100) / 100;
    const cigEnStock = cigarrillos.filter((c) => toNum(c.cajas) > 0).length;
    const cigFaltantes = cigarrillos.filter((c) => toNum(c.cajas) <= 0);

    const faltantesPendientes = faltantes.filter((f) => f.estado === 'pendiente');
    const faltantesUrgentes = faltantesPendientes.filter((f) => f.prioridad === 'urgente');
    const pedidosActivos = faltantes.filter((f) => f.estado === 'pedido');

    return sendJSON(res, 200, {
      stats: {
        paletsItems: palets.length,
        totalPalets,
        totalBultos,
        cigarrillosItems: cigarrillos.length,
        totalCajasCig,
        cigEnStock,
        cigFaltantesCount: cigFaltantes.length,
        faltantesPendientes: faltantesPendientes.length,
        faltantesUrgentes: faltantesUrgentes.length,
        pedidosActivos: pedidosActivos.length
      },
      cigFaltantes,
      faltantesPendientes: faltantesPendientes.slice(0, 10),
      historial
    });
  }

  // --- Backup JSON ---
  if (method === 'GET' && pathname === '/api/backup') {
    const snapshot = {
      exportedAt: nowISO(),
      categorias_palets: db.prepare(`SELECT * FROM categorias_palets ORDER BY id ASC`).all(),
      puestos: db.prepare(`SELECT * FROM puestos ORDER BY id ASC`).all(),
      palets: db.prepare(`SELECT * FROM palets ORDER BY id ASC`).all(),
      cigarrillos: db.prepare(`SELECT * FROM cigarrillos ORDER BY id ASC`).all(),
      faltantes: db.prepare(`SELECT * FROM faltantes ORDER BY id ASC`).all(),
      pedidos: getPedidosWithItems(),
      historial: db.prepare(`SELECT * FROM historial ORDER BY id DESC LIMIT 500`).all()
    };
    const dateTag = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="backup-gestion-${dateTag}.json"`
    });
    return res.end(JSON.stringify(snapshot, null, 2));
  }

  // ======================== PALETS ========================
  if (method === 'GET' && pathname === '/api/palets') {
    const rows = db.prepare(`SELECT * FROM palets ORDER BY producto COLLATE NOCASE ASC, sabor COLLATE NOCASE ASC`).all();
    return sendJSON(res, 200, rows);
  }

  if (method === 'POST' && pathname === '/api/palets') {
    const body = await readBody(req);
    const producto = String(body.producto || '').trim();
    if (!producto) return sendJSON(res, 400, { error: 'El nombre del producto es obligatorio' });

    const sabor = String(body.sabor || '').trim();
    const categoria = String(body.categoria || 'Bebidas sin alcohol').trim() || 'Bebidas sin alcohol';
    const palets = Math.max(0, toNum(body.palets, 0));
    const bultos = Math.max(0, toInt(body.bultos, 0));
    const ubicacion = String(body.ubicacion || '').trim();
    const notas = String(body.notas || '').trim();
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    db.prepare(`INSERT OR IGNORE INTO categorias_palets (nombre) VALUES (?)`).run(categoria);

    const info = db.prepare(`
      INSERT INTO palets (producto, sabor, categoria, palets, bultos, ubicacion, notas, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(producto, sabor, categoria, palets, bultos, ubicacion, notas, ts, usuario);

    const created = db.prepare(`SELECT * FROM palets WHERE id = ?`).get(Number(info.lastInsertRowid));
    logAction('palets', 'agregar', `Agregó ${producto}${sabor ? ' (' + sabor + ')' : ''}: ${palets} palets, ${bultos} bultos`, usuario);
    broadcast('palets', 'create');
    return sendJSON(res, 201, created);
  }

  match = pathname.match(/^\/api\/palets\/(\d+)\/adjust$/);
  if (method === 'PATCH' && match) {
    const id = Number(match[1]);
    const existing = db.prepare(`SELECT * FROM palets WHERE id = ?`).get(id);
    if (!existing) return sendJSON(res, 404, { error: 'Palet no encontrado' });

    const body = await readBody(req);
    const deltaPalets = toNum(body.deltaPalets, 0);
    const deltaBultos = toInt(body.deltaBultos, 0);
    const usuario = getUserFromReq(req, body);

    const newPalets = Math.max(0, Math.round((toNum(existing.palets) + deltaPalets) * 100) / 100);
    const newBultos = Math.max(0, toInt(existing.bultos) + deltaBultos);
    const ts = nowISO();

    db.prepare(`UPDATE palets SET palets = ?, bultos = ?, updated_at = ?, updated_by = ? WHERE id = ?`)
      .run(newPalets, newBultos, ts, usuario, id);

    const updated = db.prepare(`SELECT * FROM palets WHERE id = ?`).get(id);
    const changes = [];
    if (deltaPalets !== 0) changes.push(`${deltaPalets > 0 ? '+' : ''}${deltaPalets} palet(s) → ${newPalets}`);
    if (deltaBultos !== 0) changes.push(`${deltaBultos > 0 ? '+' : ''}${deltaBultos} bulto(s) → ${newBultos}`);
    logAction('palets', 'ajustar', `${existing.producto}${existing.sabor ? ' ' + existing.sabor : ''}: ${changes.join(', ')}`, usuario);
    broadcast('palets', 'adjust');
    return sendJSON(res, 200, updated);
  }

  match = pathname.match(/^\/api\/palets\/(\d+)$/);
  if (match && (method === 'PUT' || method === 'DELETE')) {
    const id = Number(match[1]);
    const existing = db.prepare(`SELECT * FROM palets WHERE id = ?`).get(id);
    if (!existing) return sendJSON(res, 404, { error: 'Palet no encontrado' });

    if (method === 'DELETE') {
      const usuario = getUserFromReq(req);
      db.prepare(`DELETE FROM palets WHERE id = ?`).run(id);
      logAction('palets', 'eliminar', `Eliminó ${existing.producto}${existing.sabor ? ' (' + existing.sabor + ')' : ''}`, usuario);
      broadcast('palets', 'delete');
      return sendJSON(res, 200, { ok: true });
    }

    const body = await readBody(req);
    const producto = String(body.producto ?? existing.producto).trim();
    if (!producto) return sendJSON(res, 400, { error: 'El nombre del producto es obligatorio' });

    const sabor = String(body.sabor ?? existing.sabor).trim();
    const categoria = String(body.categoria ?? existing.categoria).trim() || 'Bebidas sin alcohol';
    const palets = Math.max(0, toNum(body.palets ?? existing.palets, 0));
    const bultos = Math.max(0, toInt(body.bultos ?? existing.bultos, 0));
    const ubicacion = String(body.ubicacion ?? existing.ubicacion).trim();
    const notas = String(body.notas ?? existing.notas).trim();
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    db.prepare(`INSERT OR IGNORE INTO categorias_palets (nombre) VALUES (?)`).run(categoria);

    db.prepare(`
      UPDATE palets
      SET producto = ?, sabor = ?, categoria = ?, palets = ?, bultos = ?, ubicacion = ?, notas = ?, updated_at = ?, updated_by = ?
      WHERE id = ?
    `).run(producto, sabor, categoria, palets, bultos, ubicacion, notas, ts, usuario, id);

    const updated = db.prepare(`SELECT * FROM palets WHERE id = ?`).get(id);
    logAction('palets', 'editar', `Editó ${producto}${sabor ? ' (' + sabor + ')' : ''}: ${palets} palets, ${bultos} bultos`, usuario);
    broadcast('palets', 'update');
    return sendJSON(res, 200, updated);
  }

  // ======================== CIGARRILLOS (CAJAS Y MEDIAS CAJAS) ========================
  if (method === 'GET' && pathname === '/api/cigarrillos') {
    const rows = db.prepare(`SELECT * FROM cigarrillos ORDER BY tipo COLLATE NOCASE ASC`).all();
    return sendJSON(res, 200, rows);
  }

  if (method === 'POST' && pathname === '/api/cigarrillos') {
    const body = await readBody(req);
    const tipo = String(body.tipo || '').trim();
    if (!tipo) return sendJSON(res, 400, { error: 'El tipo de cigarrillo es obligatorio' });

    const cajas = roundHalf(toNum(body.cajas, 0));
    const notas = String(body.notas || '').trim();
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    const info = db.prepare(`
      INSERT INTO cigarrillos (tipo, cajas, notas, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?)
    `).run(tipo, cajas, notas, ts, usuario);

    const created = db.prepare(`SELECT * FROM cigarrillos WHERE id = ?`).get(Number(info.lastInsertRowid));
    logAction('cigarrillos', 'agregar', `Agregó ${tipo}: ${cajas} caja(s)`, usuario);
    broadcast('cigarrillos', 'create');
    return sendJSON(res, 201, created);
  }

  match = pathname.match(/^\/api\/cigarrillos\/(\d+)\/adjust$/);
  if (method === 'PATCH' && match) {
    const id = Number(match[1]);
    const existing = db.prepare(`SELECT * FROM cigarrillos WHERE id = ?`).get(id);
    if (!existing) return sendJSON(res, 404, { error: 'Cigarrillo no encontrado' });

    const body = await readBody(req);
    const deltaCajas = toNum(body.deltaCajas, 0);
    const usuario = getUserFromReq(req, body);
    const nextCajas = roundHalf(toNum(existing.cajas, 0) + deltaCajas);
    const ts = nowISO();

    db.prepare(`UPDATE cigarrillos SET cajas = ?, updated_at = ?, updated_by = ? WHERE id = ?`)
      .run(nextCajas, ts, usuario, id);

    const updated = db.prepare(`SELECT * FROM cigarrillos WHERE id = ?`).get(id);
    logAction('cigarrillos', 'ajustar', `${existing.tipo}: ${deltaCajas > 0 ? '+' : ''}${deltaCajas} caja(s) → ${nextCajas}`, usuario);
    broadcast('cigarrillos', 'adjust');
    return sendJSON(res, 200, updated);
  }

  match = pathname.match(/^\/api\/cigarrillos\/(\d+)$/);
  if (match && (method === 'PUT' || method === 'DELETE')) {
    const id = Number(match[1]);
    const existing = db.prepare(`SELECT * FROM cigarrillos WHERE id = ?`).get(id);
    if (!existing) return sendJSON(res, 404, { error: 'Cigarrillo no encontrado' });

    if (method === 'DELETE') {
      const usuario = getUserFromReq(req);
      db.prepare(`DELETE FROM cigarrillos WHERE id = ?`).run(id);
      logAction('cigarrillos', 'eliminar', `Eliminó ${existing.tipo}`, usuario);
      broadcast('cigarrillos', 'delete');
      return sendJSON(res, 200, { ok: true });
    }

    const body = await readBody(req);
    const tipo = String(body.tipo ?? existing.tipo).trim();
    if (!tipo) return sendJSON(res, 400, { error: 'El tipo de cigarrillo es obligatorio' });

    const cajas = roundHalf(toNum(body.cajas ?? existing.cajas, 0));
    const notas = String(body.notas ?? existing.notas).trim();
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    db.prepare(`
      UPDATE cigarrillos
      SET tipo = ?, cajas = ?, notas = ?, updated_at = ?, updated_by = ?
      WHERE id = ?
    `).run(tipo, cajas, notas, ts, usuario, id);

    const updated = db.prepare(`SELECT * FROM cigarrillos WHERE id = ?`).get(id);
    logAction('cigarrillos', 'editar', `Editó ${tipo}: ${cajas} caja(s)`, usuario);
    broadcast('cigarrillos', 'update');
    return sendJSON(res, 200, updated);
  }

  // ======================== FALTANTES ========================
  if (method === 'GET' && pathname === '/api/faltantes') {
    const rows = db.prepare(`
      SELECT * FROM faltantes
      ORDER BY
        CASE estado WHEN 'pendiente' THEN 0 WHEN 'pedido' THEN 1 ELSE 2 END,
        CASE prioridad WHEN 'urgente' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
        id DESC
    `).all();
    return sendJSON(res, 200, rows);
  }

  if (method === 'POST' && pathname === '/api/faltantes') {
    const body = await readBody(req);
    const producto = String(body.producto || '').trim();
    if (!producto) return sendJSON(res, 400, { error: 'El producto faltante es obligatorio' });

    // Prevent duplicate active faltante/pedido with the same product name
    const dup = db.prepare(`
      SELECT * FROM faltantes
      WHERE LOWER(TRIM(producto)) = LOWER(TRIM(?)) AND estado IN ('pendiente', 'pedido')
      LIMIT 1
    `).get(producto);
    if (dup) {
      return sendJSON(res, 409, {
        error: dup.estado === 'pedido'
          ? `"${producto}" ya está en Pedidos`
          : `"${producto}" ya está anotado en Faltantes`
      });
    }

    const categoria = String(body.categoria || 'Otros').trim() || 'Otros';
    const cantidad = String(body.cantidad || '').trim();
    const prioridad = ['urgente', 'normal', 'baja'].includes(body.prioridad) ? body.prioridad : 'normal';
    const notas = String(body.notas || '').trim();
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    const info = db.prepare(`
      INSERT INTO faltantes (producto, categoria, cantidad, prioridad, estado, notas, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pendiente', ?, ?, ?, ?)
    `).run(producto, categoria, cantidad, prioridad, notas, usuario, ts, ts);

    const created = db.prepare(`SELECT * FROM faltantes WHERE id = ?`).get(Number(info.lastInsertRowid));
    logAction('faltantes', 'agregar', `Anotó faltante (${prioridad}): ${producto}${cantidad ? ' - ' + cantidad : ''}`, usuario);
    broadcast('faltantes', 'create');
    return sendJSON(res, 201, created);
  }

  match = pathname.match(/^\/api\/faltantes\/(\d+)$/);
  if (match && (method === 'PUT' || method === 'DELETE')) {
    const id = Number(match[1]);
    const existing = db.prepare(`SELECT * FROM faltantes WHERE id = ?`).get(id);
    if (!existing) return sendJSON(res, 404, { error: 'Faltante no encontrado' });

    if (method === 'DELETE') {
      const usuario = getUserFromReq(req);
      db.prepare(`DELETE FROM faltantes WHERE id = ?`).run(id);
      logAction('faltantes', 'eliminar', `Eliminó faltante: ${existing.producto}`, usuario);
      broadcast('faltantes', 'delete');
      return sendJSON(res, 200, { ok: true });
    }

    const body = await readBody(req);
    const producto = String(body.producto ?? existing.producto).trim();
    const categoria = String(body.categoria ?? existing.categoria).trim() || 'Otros';
    const cantidad = String(body.cantidad ?? existing.cantidad).trim();
    const prioridad = ['urgente', 'normal', 'baja'].includes(body.prioridad) ? body.prioridad : existing.prioridad;
    const estado = ['pendiente', 'pedido', 'resuelto'].includes(body.estado) ? body.estado : existing.estado;
    const notas = String(body.notas ?? existing.notas).trim();
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    db.prepare(`
      UPDATE faltantes
      SET producto = ?, categoria = ?, cantidad = ?, prioridad = ?, estado = ?, notas = ?, updated_at = ?
      WHERE id = ?
    `).run(producto, categoria, cantidad, prioridad, estado, notas, ts, id);

    const updated = db.prepare(`SELECT * FROM faltantes WHERE id = ?`).get(id);
    const labelEstado = estado === 'resuelto' ? 'Entró / Resuelto' : estado === 'pedido' ? 'Pedidos' : 'Faltantes';
    const mod = estado === 'pedido' || existing.estado === 'pedido' ? 'pedidos' : 'faltantes';
    logAction(mod, 'actualizar', `${producto} → ${labelEstado}`, usuario);
    broadcast('faltantes', 'update');
    return sendJSON(res, 200, updated);
  }

  // ======================== PEDIDOS ========================
  if (method === 'GET' && pathname === '/api/pedidos') {
    return sendJSON(res, 200, getPedidosWithItems());
  }

  if (method === 'POST' && pathname === '/api/pedidos') {
    const body = await readBody(req);
    const proveedor = String(body.proveedor || '').trim();
    if (!proveedor) return sendJSON(res, 400, { error: 'El nombre del proveedor es obligatorio' });

    const estado = ['pedido', 'resuelto', 'cancelado'].includes(body.estado) ? body.estado : 'pedido';
    const notas = String(body.notas || '').trim();
    const items = Array.isArray(body.items) ? body.items : [];
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    const info = db.prepare(`
      INSERT INTO pedidos (proveedor, estado, notas, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(proveedor, estado, notas, usuario, ts, ts);

    const pedidoId = Number(info.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO pedido_items (pedido_id, faltante_id, producto, cantidad, notas, recibido)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const item of items) {
      const prod = String(item.producto || '').trim();
      if (!prod) continue;
      const fid = item.faltanteId ? Number(item.faltanteId) : (body.faltanteId ? Number(body.faltanteId) : null);
      insertItem.run(pedidoId, fid, prod, String(item.cantidad || '').trim(), String(item.notas || '').trim(), item.recibido ? 1 : 0);
    }

    if (body.faltanteId) {
      db.prepare(`UPDATE faltantes SET estado = 'pedido', updated_at = ? WHERE id = ?`).run(ts, Number(body.faltanteId));
      broadcast('faltantes', 'update');
    }

    const created = getPedidosWithItems().find((p) => p.id === pedidoId);
    logAction('pedidos', 'crear', `Creó pedido a ${proveedor} (${created.items.length} ítems)`, usuario);
    broadcast('pedidos', 'create');
    return sendJSON(res, 201, created);
  }

  match = pathname.match(/^\/api\/pedidos\/(\d+)\/items$/);
  if (method === 'POST' && match) {
    const pedidoId = Number(match[1]);
    const existing = db.prepare(`SELECT * FROM pedidos WHERE id = ?`).get(pedidoId);
    if (!existing) return sendJSON(res, 404, { error: 'Pedido no encontrado' });

    const body = await readBody(req);
    const producto = String(body.producto || '').trim();
    if (!producto) return sendJSON(res, 400, { error: 'El producto es obligatorio' });

    const cantidad = String(body.cantidad || '').trim();
    const notas = String(body.notas || '').trim();
    const fid = body.faltanteId ? Number(body.faltanteId) : null;
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    db.prepare(`INSERT INTO pedido_items (pedido_id, faltante_id, producto, cantidad, notas, recibido) VALUES (?, ?, ?, ?, ?, 0)`)
      .run(pedidoId, fid, producto, cantidad, notas);
    db.prepare(`UPDATE pedidos SET updated_at = ? WHERE id = ?`).run(ts, pedidoId);

    if (fid) {
      db.prepare(`UPDATE faltantes SET estado = 'pedido', updated_at = ? WHERE id = ?`).run(ts, fid);
      broadcast('faltantes', 'update');
    }

    const updated = getPedidosWithItems().find((p) => p.id === pedidoId);
    logAction('pedidos', 'agregar_item', `Agregó "${producto}" al pedido de ${existing.proveedor}`, usuario);
    broadcast('pedidos', 'update');
    return sendJSON(res, 201, updated);
  }

  match = pathname.match(/^\/api\/pedidos\/(\d+)\/items\/(\d+)$/);
  if (match && (method === 'PATCH' || method === 'DELETE')) {
    const pedidoId = Number(match[1]);
    const itemId = Number(match[2]);
    const item = db.prepare(`SELECT * FROM pedido_items WHERE id = ? AND pedido_id = ?`).get(itemId, pedidoId);
    if (!item) return sendJSON(res, 404, { error: 'Ítem no encontrado' });

    const usuario = getUserFromReq(req);
    const ts = nowISO();

    if (method === 'DELETE') {
      db.prepare(`DELETE FROM pedido_items WHERE id = ?`).run(itemId);
      db.prepare(`UPDATE pedidos SET updated_at = ? WHERE id = ?`).run(ts, pedidoId);
      logAction('pedidos', 'eliminar_item', `Quitó "${item.producto}" del pedido #${pedidoId}`, usuario);
      broadcast('pedidos', 'update');
      return sendJSON(res, 200, getPedidosWithItems().find((p) => p.id === pedidoId));
    }

    const body = await readBody(req);
    const recibido = body.recibido !== undefined ? (body.recibido ? 1 : 0) : (item.recibido ? 0 : 1);
    db.prepare(`UPDATE pedido_items SET recibido = ? WHERE id = ?`).run(recibido, itemId);
    db.prepare(`UPDATE pedidos SET updated_at = ? WHERE id = ?`).run(ts, pedidoId);

    if (item.faltante_id) {
      const nextFaltState = recibido ? 'resuelto' : 'pedido';
      db.prepare(`UPDATE faltantes SET estado = ?, updated_at = ? WHERE id = ?`).run(nextFaltState, ts, item.faltante_id);
      broadcast('faltantes', 'update');
    }

    broadcast('pedidos', 'update');
    return sendJSON(res, 200, getPedidosWithItems().find((p) => p.id === pedidoId));
  }

  match = pathname.match(/^\/api\/pedidos\/(\d+)$/);
  if (match && (method === 'PUT' || method === 'DELETE')) {
    const id = Number(match[1]);
    const existing = db.prepare(`SELECT * FROM pedidos WHERE id = ?`).get(id);
    if (!existing) return sendJSON(res, 404, { error: 'Pedido no encontrado' });

    if (method === 'DELETE') {
      const usuario = getUserFromReq(req);
      db.prepare(`DELETE FROM pedidos WHERE id = ?`).run(id);
      logAction('pedidos', 'eliminar', `Eliminó pedido de ${existing.proveedor}`, usuario);
      broadcast('pedidos', 'delete');
      return sendJSON(res, 200, { ok: true });
    }

    const body = await readBody(req);
    const proveedor = String(body.proveedor ?? existing.proveedor).trim();
    const estado = ['pedido', 'resuelto', 'cancelado'].includes(body.estado) ? body.estado : existing.estado;
    const notas = String(body.notas ?? existing.notas).trim();
    const usuario = getUserFromReq(req, body);
    const ts = nowISO();

    db.prepare(`UPDATE pedidos SET proveedor = ?, estado = ?, notas = ?, updated_at = ? WHERE id = ?`)
      .run(proveedor, estado, notas, ts, id);

    // If marked as "Entró / Resuelto", mark all its items recibido and linked faltantes resuelto
    if (estado === 'resuelto') {
      db.prepare(`UPDATE pedido_items SET recibido = 1 WHERE pedido_id = ?`).run(id);
      const linked = db.prepare(`SELECT faltante_id FROM pedido_items WHERE pedido_id = ? AND faltante_id IS NOT NULL`).all(id);
      for (const row of linked) {
        db.prepare(`UPDATE faltantes SET estado = 'resuelto', updated_at = ? WHERE id = ?`).run(ts, row.faltante_id);
      }
      if (linked.length > 0) broadcast('faltantes', 'update');
    }

    const updated = getPedidosWithItems().find((p) => p.id === id);
    logAction('pedidos', 'actualizar', `Pedido ${proveedor} → ${estado === 'resuelto' ? 'Entró / Resuelto' : estado}`, usuario);
    broadcast('pedidos', 'update');
    return sendJSON(res, 200, updated);
  }

  // ======================== HISTORIAL ========================
  if (method === 'GET' && pathname === '/api/historial') {
    const modulo = searchParams.get('modulo') || '';
    const limit = Math.min(300, Math.max(10, toInt(searchParams.get('limit'), 100)));
    const rows = modulo
      ? db.prepare(`SELECT * FROM historial WHERE modulo = ? ORDER BY id DESC LIMIT ?`).all(modulo, limit)
      : db.prepare(`SELECT * FROM historial ORDER BY id DESC LIMIT ?`).all(limit);
    return sendJSON(res, 200, rows);
  }

  return sendJSON(res, 404, { error: 'Ruta API no encontrada' });
}

function serveStatic(req, res, url) {
  let reqPath = url.pathname === '/' ? '/index.html' : url.pathname;
  const safePath = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Prohibido');
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': contentType });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleAPI(req, res, url);
    } else {
      serveStatic(req, res, url);
    }
  } catch (err) {
    console.error('[Error]', err);
    if (!res.headersSent) {
      sendJSON(res, 500, { error: err.message || 'Error interno del servidor' });
    }
  }
});

// Keep-alive ping for SSE connections every 25s
setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': ping\n\n');
    } catch {
      sseClients.delete(res);
    }
  }
}, 25000).unref();

server.listen(PORT, HOST, () => {
  const ips = getLocalIPs();
  console.log('');
  console.log('==============================================================');
  console.log('   GESTION GENERAL - Control de Depósito, Cigarrillos y Pedidos');
  console.log('==============================================================');
  console.log(`   En esta PC:      http://localhost:${PORT}`);
  if (ips.length > 0) {
    for (const ip of ips) {
      console.log(`   En red local:    ${ip.url}  (${ip.interface})`);
    }
  } else {
    console.log('   Red local:       Conectá la PC al Wi-Fi/router para ver la IP');
  }
  console.log(`   Base de datos:   ${DB_PATH}`);
  console.log('==============================================================');
  console.log('   Dejá esta ventana abierta mientras usen el programa.');
  console.log('');
});
