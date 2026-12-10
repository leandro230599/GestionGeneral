(() => {
  'use strict';

  const state = {
    tab: 'resumen',
    info: null,
    summary: null,
    categoriasPalets: [],
    puestos: [],
    palets: [],
    cigarrillos: [],
    faltantes: [],
    pedidos: [],
    historial: [],
    cigFilter: 'todos',
    faltanteStatusFilter: 'pendiente',
    pedidoStatusFilter: 'pedido',
    usuario: localStorage.getItem('gg_usuario') || ''
  };

  const TAB_TITLES = {
    resumen: 'Resumen General',
    palets: 'Palets y Depósito',
    cigarrillos: 'Control de Cigarrillos',
    faltantes: 'Lista de Faltantes',
    pedidos: 'Pedidos a Proveedores',
    historial: 'Historial de Movimientos'
  };

  // ==================== HELPERS ====================
  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleString('es-AR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return iso;
    }
  }

  function formatCajas(n) {
    const num = Number(n) || 0;
    if (num === 0) return '0 cajas';
    if (num === 0.5) return '½ caja';
    if (num === 1) return '1 caja';
    if (num % 1 === 0.5) return `${Math.floor(num)} ½ cajas`;
    return `${num} cajas`;
  }

  function toast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 2500);
  }

  async function copyText(text, okMsg = 'Copiado al portapapeles') {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast(okMsg, 'success');
    } catch {
      toast('No se pudo copiar automáticamente', 'error');
    }
  }

  async function api(path, options = {}) {
    const currentUser = state.usuario || 'Sin puesto';
    const headers = {
      'X-Usuario': encodeURIComponent(currentUser),
      ...(options.headers || {})
    };
    if (options.body && typeof options.body === 'object') {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify({ ...options.body, usuario: currentUser });
    }
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Error ${res.status}`);
    }
    return data;
  }

  // ==================== MODAL ====================
  function openModal(title, html) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modalBackdrop').classList.remove('hidden');
  }

  function closeModal() {
    $('modalBackdrop').classList.add('hidden');
    $('modalBody').innerHTML = '';
  }

  // ==================== CUSTOM PUESTOS (NO PRESETS) ====================
  function renderPuestosSelect() {
    const select = $('userRoleSelect');
    const names = state.puestos.map((p) => p.nombre);
    if (state.usuario && !names.includes(state.usuario)) {
      names.push(state.usuario);
    }

    select.innerHTML =
      `<option value="">Sin puesto</option>` +
      names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('') +
      `<option value="__new__">+ Crear puesto...</option>`;

    select.value = state.usuario || '';
  }

  async function promptNewPuesto() {
    const name = prompt('Escribí el nombre del nuevo puesto (ej: Caja 1, Depósito, Dueña):', '');
    if (!name || !name.trim()) {
      renderPuestosSelect();
      return;
    }
    const clean = name.trim();
    try {
      state.puestos = await api('/api/puestos', { method: 'POST', body: { nombre: clean } });
      state.usuario = clean;
      localStorage.setItem('gg_usuario', clean);
      renderPuestosSelect();
      toast(`Puesto "${clean}" creado y seleccionado`, 'success');
    } catch (err) {
      toast(err.message, 'error');
      renderPuestosSelect();
    }
  }

  function initUserPicker() {
    const select = $('userRoleSelect');
    select.addEventListener('change', () => {
      if (select.value === '__new__') {
        promptNewPuesto();
      } else {
        state.usuario = select.value;
        localStorage.setItem('gg_usuario', state.usuario);
      }
    });
    $('btnAddPuesto').onclick = promptNewPuesto;
  }

  // ==================== NAVIGATION ====================
  function setTab(tabName) {
    state.tab = tabName;
    $('pageTitle').textContent = TAB_TITLES[tabName] || 'Gestión General';
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
    $('sidebar').classList.remove('open');
    $('sidebarOverlay').classList.add('hidden');
    renderCurrentTab();
  }

  // ==================== DATA LOADING ====================
  let reloadTimer = null;
  function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      loadAllData();
    }, 120);
  }

  async function loadInfo() {
    try {
      state.info = await api('/api/info');
      const primaryUrl = state.info.ips.length > 0 ? state.info.ips[0].url : `http://localhost:${state.info.port}`;
      $('lanUrlText').textContent = primaryUrl;
      $('lanBannerUrl').textContent = primaryUrl;
    } catch {
      $('lanUrlText').textContent = window.location.origin;
      $('lanBannerUrl').textContent = window.location.origin;
    }
  }

  async function loadAllData() {
    try {
      const [summary, categoriasPalets, puestos, palets, cigarrillos, faltantes, pedidos, historial] = await Promise.all([
        api('/api/summary'),
        api('/api/categorias-palets'),
        api('/api/puestos'),
        api('/api/palets'),
        api('/api/cigarrillos'),
        api('/api/faltantes'),
        api('/api/pedidos'),
        api('/api/historial?limit=150')
      ]);
      state.summary = summary;
      state.categoriasPalets = categoriasPalets;
      state.puestos = puestos;
      state.palets = palets;
      state.cigarrillos = cigarrillos;
      state.faltantes = faltantes;
      state.pedidos = pedidos;
      state.historial = historial;
      renderPuestosSelect();
      updateBadges();
      renderCurrentTab();
    } catch (err) {
      toast(`Error cargando datos: ${err.message}`, 'error');
    }
  }

  function updateBadges() {
    if (!state.summary) return;
    const s = state.summary.stats;
    setBadge('badgeCigarrillos', s.cigFaltantesCount);
    setBadge('badgeFaltantes', s.faltantesPendientes);
    setBadge('badgePedidos', s.pedidosActivos);
  }

  function setBadge(id, count) {
    const el = $(id);
    if (!el) return;
    if (count > 0) {
      el.textContent = count;
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  }

  function renderCurrentTab() {
    if (state.tab === 'resumen') renderResumen();
    else if (state.tab === 'palets') renderPalets();
    else if (state.tab === 'cigarrillos') renderCigarrillos();
    else if (state.tab === 'faltantes') renderFaltantes();
    else if (state.tab === 'pedidos') renderPedidos();
    else if (state.tab === 'historial') renderHistorial();
  }

  // ==================== RENDER: RESUMEN ====================
  function renderResumen() {
    if (!state.summary) return;
    const s = state.summary.stats;

    $('summaryStats').innerHTML = `
      <div class="stat-card" data-goto="palets">
        <div class="stat-top"><span class="stat-label">PALETS EN DEPÓSITO</span><span>🏗️</span></div>
        <div class="stat-value">${s.totalPalets}</div>
        <div class="stat-sub">${s.totalBultos} bultos sueltos · ${s.paletsItems} cargados</div>
      </div>
      <div class="stat-card" data-goto="cigarrillos">
        <div class="stat-top"><span class="stat-label">CIGARRILLOS</span><span>🚬</span></div>
        <div class="stat-value">${s.totalCajasCig} <span style="font-size:0.9rem;font-weight:600;color:var(--text-muted)">cajas</span></div>
        <div class="stat-sub">${s.cigEnStock} en stock · ${s.cigFaltantesCount} faltantes</div>
      </div>
      <div class="stat-card" data-goto="faltantes">
        <div class="stat-top"><span class="stat-label">FALTANTES</span><span>⚠️</span></div>
        <div class="stat-value" style="color:${s.faltantesUrgentes ? 'var(--danger)' : 'inherit'}">${s.faltantesPendientes}</div>
        <div class="stat-sub">${s.faltantesUrgentes ? `${s.faltantesUrgentes} urgentes` : 'Sin urgentes'}</div>
      </div>
      <div class="stat-card" data-goto="pedidos">
        <div class="stat-top"><span class="stat-label">PEDIDOS SOLICITADOS</span><span>📋</span></div>
        <div class="stat-value">${s.pedidosActivos}</div>
        <div class="stat-sub">Pendientes de recibir</div>
      </div>
    `;

    // Pending faltantes + cigarettes with 0 cajas
    const alerts = [];
    for (const f of state.summary.faltantesPendientes) {
      alerts.push(`
        <div class="alert-item ${f.prioridad === 'urgente' ? 'danger' : 'warn'}">
          <div>
            <strong>${esc(f.producto)}</strong> ${f.cantidad ? `<span class="badge badge-neutral">${esc(f.cantidad)}</span>` : ''}
            <div class="muted">${esc(f.categoria)} · anotado por ${esc(f.created_by || 'Sin puesto')}</div>
          </div>
          <span class="badge ${f.prioridad === 'urgente' ? 'badge-danger' : 'badge-warn'}">${esc(f.prioridad)}</span>
        </div>
      `);
    }
    for (const c of state.summary.cigFaltantes) {
      alerts.push(`
        <div class="alert-item danger">
          <div>
            <strong>🚬 ${esc(c.tipo)}</strong>
            <div class="muted">Sin cajas en stock (0 cajas)</div>
          </div>
          <span class="badge badge-danger">Faltante</span>
        </div>
      `);
    }

    $('summaryAlerts').innerHTML = alerts.length
      ? alerts.slice(0, 12).join('')
      : `<div class="empty-state">No hay faltantes pendientes.</div>`;

    const hist = state.summary.historial || [];
    $('summaryHistory').innerHTML = hist.length
      ? hist.slice(0, 10).map((h) => `
          <div class="hist-item">
            <div>
              <div><strong>${esc(h.usuario)}</strong> · ${esc(h.detalle)}</div>
              <div class="muted">${formatDate(h.created_at)}</div>
            </div>
            <span class="badge badge-neutral">${esc(h.modulo)}</span>
          </div>
        `).join('')
      : `<div class="empty-state">Todavía no hay movimientos registrados.</div>`;
  }

  // ==================== RENDER: PALETS ====================
  function getAllPaletCategoryNames() {
    const set = new Set(state.categoriasPalets.map((c) => c.nombre));
    for (const p of state.palets) {
      if (p.categoria) set.add(p.categoria);
    }
    return Array.from(set);
  }

  function renderPalets() {
    const catSelect = $('paletCatFilter');
    const prevCat = catSelect.value;
    const cats = getAllPaletCategoryNames();
    catSelect.innerHTML =
      `<option value="">Todas las categorías</option>` +
      cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    if (cats.includes(prevCat)) catSelect.value = prevCat;

    const q = $('paletSearch').value.trim().toLowerCase();
    const cat = catSelect.value;
    const groupBy = $('paletGroupBy').value;
    const sortBy = $('paletSortBy').value;

    const filtered = state.palets.filter((p) => {
      if (cat && p.categoria !== cat) return false;
      if (q) {
        const hay = `${p.producto} ${p.sabor} ${p.categoria} ${p.ubicacion} ${p.notas}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Sort items
    filtered.sort((a, b) => {
      if (sortBy === 'categoria') {
        const cCmp = (a.categoria || '').localeCompare(b.categoria || '', 'es', { sensitivity: 'base' });
        if (cCmp !== 0) return cCmp;
        return (a.producto || '').localeCompare(b.producto || '', 'es', { sensitivity: 'base' });
      }
      if (sortBy === 'palets_desc') {
        return Number(b.palets || 0) - Number(a.palets || 0);
      }
      if (sortBy === 'palets_asc') {
        return Number(a.palets || 0) - Number(b.palets || 0);
      }
      // default: producto
      const pCmp = (a.producto || '').localeCompare(b.producto || '', 'es', { sensitivity: 'base' });
      if (pCmp !== 0) return pCmp;
      return (a.sabor || '').localeCompare(b.sabor || '', 'es', { sensitivity: 'base' });
    });

    if (!filtered.length) {
      $('paletsContainer').innerHTML = `<div class="empty-state">No hay palets cargados todavía. Usá "+ Agregar palet" para empezar.</div>`;
      return;
    }

    if (groupBy === 'producto' || groupBy === 'categoria') {
      const groups = new Map();
      for (const p of filtered) {
        const key = groupBy === 'categoria' ? (p.categoria || 'Otros').trim() : p.producto.trim();
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(p);
      }

      $('paletsContainer').innerHTML = Array.from(groups.entries()).map(([groupName, rows]) => {
        const sumPalets = Math.round(rows.reduce((a, r) => a + Number(r.palets || 0), 0) * 100) / 100;
        const sumBultos = rows.reduce((a, r) => a + Number(r.bultos || 0), 0);
        const icon = groupBy === 'categoria' ? '🏷️' : '📦';
        const extraBadge = groupBy === 'producto'
          ? `<span class="badge badge-blue">${esc(rows[0].categoria)}</span>`
          : '';
        return `
          <div class="palet-group">
            <div class="palet-group-header">
              <div class="palet-group-title">
                <span>${icon} ${esc(groupName)}</span>
                ${extraBadge}
              </div>
              <div class="muted">
                Total: <strong>${sumPalets} palet(s)</strong>${sumBultos ? ` + <strong>${sumBultos} bultos</strong>` : ''} · ${rows.length} ítem(s)
              </div>
            </div>
            <div class="palet-rows">
              ${rows.map((r) => renderPaletRow(r, groupBy)).join('')}
            </div>
          </div>
        `;
      }).join('');
    } else {
      $('paletsContainer').innerHTML = `
        <div class="palet-group">
          <div class="palet-rows">
            ${filtered.map((r) => renderPaletRow(r, 'ninguno')).join('')}
          </div>
        </div>
      `;
    }
  }

  function renderPaletRow(p, groupBy) {
    const isZero = Number(p.palets) === 0 && Number(p.bultos) === 0;
    const title = groupBy === 'producto'
      ? (p.sabor ? esc(p.sabor) : 'General / Único')
      : `${esc(p.producto)}${p.sabor ? ` — ${esc(p.sabor)}` : ''}`;

    return `
      <div class="palet-row ${isZero ? 'zero-stock' : ''}">
        <div>
          <div class="item-main-title">
            ${title}
            ${groupBy === 'ninguno' ? `<span class="badge badge-blue">${esc(p.categoria)}</span>` : ''}
            ${isZero ? '<span class="badge badge-danger">Sin stock</span>' : ''}
          </div>
          <div class="item-meta">
            ${p.ubicacion ? `<span>📍 ${esc(p.ubicacion)}</span>` : ''}
            ${p.notas ? `<span>📝 ${esc(p.notas)}</span>` : ''}
            <span>🕒 ${formatDate(p.updated_at)} (${esc(p.updated_by || 'Sin puesto')})</span>
          </div>
        </div>

        <div class="stepper-box">
          <span class="stepper-label">Palets</span>
          <div class="stepper">
            <button class="minus" data-palet-adj="${p.id}" data-dp="-1" title="Restar 1 palet">−</button>
            <span class="stepper-val">${p.palets}</span>
            <button class="plus" data-palet-adj="${p.id}" data-dp="1" title="Sumar 1 palet">+</button>
          </div>
        </div>

        <div class="stepper-box">
          <span class="stepper-label">Bultos / Packs</span>
          <div class="stepper">
            <button class="minus" data-palet-adj="${p.id}" data-db="-1" title="Restar 1 bulto">−</button>
            <span class="stepper-val">${p.bultos}</span>
            <button class="plus" data-palet-adj="${p.id}" data-db="1" title="Sumar 1 bulto">+</button>
          </div>
        </div>

        <div class="row-actions">
          <button class="btn btn-xs btn-warn-soft" data-palet-faltante="${p.id}" title="Anotar en faltantes">⚠️ Falta</button>
          <button class="btn btn-xs btn-outline" data-palet-edit="${p.id}">Editar</button>
          <button class="btn btn-xs btn-danger-soft" data-palet-del="${p.id}" title="Eliminar">🗑️</button>
        </div>
      </div>
    `;
  }

  function openNewCategoriaModal() {
    openModal('Nueva categoría de palets', `
      <form id="catForm">
        <div class="form-grid">
          <div class="form-field full">
            <label>Nombre de la categoría *</label>
            <input type="text" name="nombre" required placeholder="Ej: Jugos, Aguas, Energizantes..." />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="btnCancelModal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar categoría</button>
        </div>
      </form>
    `);

    $('btnCancelModal').onclick = closeModal;
    $('catForm').onsubmit = async (e) => {
      e.preventDefault();
      const nombre = String(new FormData(e.target).get('nombre') || '').trim();
      if (!nombre) return;
      try {
        await api('/api/categorias-palets', { method: 'POST', body: { nombre } });
        toast(`Categoría "${nombre}" agregada`, 'success');
        closeModal();
        loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  function openPaletModal(item = null) {
    const isEdit = Boolean(item);
    const cats = getAllPaletCategoryNames();
    const currentCat = item?.categoria || cats[0] || 'Bebidas sin alcohol';

    openModal(isEdit ? 'Editar palet' : 'Agregar palet al depósito', `
      <form id="paletForm">
        <div class="form-grid">
          <div class="form-field">
            <label>Producto / Marca *</label>
            <input type="text" name="producto" required placeholder="Ej: Jugo Fresh, Coca-Cola 2.25L" value="${esc(item?.producto || '')}" />
          </div>
          <div class="form-field">
            <label>Sabor / Variedad</label>
            <input type="text" name="sabor" placeholder="Ej: Naranja, Pomelo, Sin Azúcar" value="${esc(item?.sabor || '')}" />
          </div>
          <div class="form-field">
            <label>Categoría</label>
            <select name="categoria" id="paletModalCatSelect">
              ${cats.map((c) => `<option value="${esc(c)}" ${currentCat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              <option value="__new_cat__">+ Crear nueva categoría...</option>
            </select>
          </div>
          <div class="form-field hidden" id="paletNewCatWrap">
            <label>Nombre de la nueva categoría *</label>
            <input type="text" name="nueva_categoria" id="paletNewCatInput" placeholder="Ej: Energizantes" />
          </div>
          <div class="form-field">
            <label>Ubicación en depósito</label>
            <input type="text" name="ubicacion" placeholder="Ej: Fondo izquierda, Pasillo 2" value="${esc(item?.ubicacion || '')}" />
          </div>
          <div class="form-field">
            <label>Cantidad de palets</label>
            <input type="number" step="0.5" min="0" name="palets" value="${item ? item.palets : 1}" />
          </div>
          <div class="form-field">
            <label>Bultos / Packs sueltos</label>
            <input type="number" step="1" min="0" name="bultos" value="${item ? item.bultos : 0}" />
          </div>
          <div class="form-field full">
            <label>Notas</label>
            <input type="text" name="notas" placeholder="Opcional" value="${esc(item?.notas || '')}" />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="btnCancelModal">Cancelar</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Agregar palet'}</button>
        </div>
      </form>
    `);

    const catSel = $('paletModalCatSelect');
    const newCatWrap = $('paletNewCatWrap');
    catSel.onchange = () => {
      newCatWrap.classList.toggle('hidden', catSel.value !== '__new_cat__');
    };

    $('btnCancelModal').onclick = closeModal;
    $('paletForm').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      if (body.categoria === '__new_cat__') {
        const nueva = String(body.nueva_categoria || '').trim();
        if (!nueva) return toast('Escribí el nombre de la nueva categoría', 'error');
        body.categoria = nueva;
      }
      delete body.nueva_categoria;

      try {
        if (isEdit) {
          await api(`/api/palets/${item.id}`, { method: 'PUT', body });
          toast('Palet actualizado', 'success');
        } else {
          await api('/api/palets', { method: 'POST', body });
          toast('Palet agregado al depósito', 'success');
        }
        closeModal();
        loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // ==================== RENDER: CIGARRILLOS ====================
  function renderCigarrillos() {
    const q = $('cigSearch').value.trim().toLowerCase();
    const filter = state.cigFilter;

    const filtered = state.cigarrillos.filter((c) => {
      const cajas = Number(c.cajas || 0);
      if (filter === 'en_stock' && cajas <= 0) return false;
      if (filter === 'faltantes' && cajas > 0) return false;
      if (q) {
        const hay = `${c.tipo} ${c.notas}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const totalCajas = Math.round(filtered.reduce((a, c) => a + Number(c.cajas || 0), 0) * 100) / 100;
    const enStockCount = state.cigarrillos.filter((c) => Number(c.cajas || 0) > 0).length;
    const faltantesCount = state.cigarrillos.filter((c) => Number(c.cajas || 0) <= 0).length;

    $('cigSummaryBar').innerHTML = `
      <div class="cig-chip">En stock: <strong>${enStockCount}</strong></div>
      <div class="cig-chip">Faltantes: <strong>${faltantesCount}</strong></div>
      <div class="cig-chip">Total cajas mostradas: <strong>${totalCajas}</strong></div>
    `;

    if (!filtered.length) {
      $('cigContainer').innerHTML = `<div class="empty-state">No hay cigarrillos en esta vista. Tocá "+ Nuevo cigarrillo" para cargar.</div>`;
      return;
    }

    $('cigContainer').innerHTML = `<div class="cig-grid">${filtered.map((c) => {
      const cajas = Number(c.cajas || 0);
      const isFaltante = cajas <= 0;

      return `
        <div class="cig-card ${isFaltante ? 'zero-stock' : ''}">
          <div class="cig-head">
            <div>
              <div class="cig-brand">${esc(c.tipo)}</div>
              <div class="muted">🕒 ${formatDate(c.updated_at)} (${esc(c.updated_by || 'Sin puesto')})</div>
            </div>
            <span class="badge ${isFaltante ? 'badge-danger' : 'badge-green'}">
              ${isFaltante ? 'Faltante' : 'En stock'}
            </span>
          </div>

          <div class="cig-counters">
            <div class="cig-counter-box">
              <span class="stepper-label">Cantidad (cajas / medias cajas)</span>
              <div class="cig-cajas-val">${formatCajas(cajas)}</div>
              <div class="cig-step-row">
                <button class="cig-step-btn minus" data-cig-adj="${c.id}" data-dc="-1" title="Restar 1 caja">−1</button>
                <button class="cig-step-btn minus" data-cig-adj="${c.id}" data-dc="-0.5" title="Restar media caja">−½</button>
                <button class="cig-step-btn plus" data-cig-adj="${c.id}" data-dc="0.5" title="Sumar media caja">+½</button>
                <button class="cig-step-btn plus" data-cig-adj="${c.id}" data-dc="1" title="Sumar 1 caja">+1</button>
              </div>
            </div>
          </div>

          ${c.notas ? `<div class="muted">📝 ${esc(c.notas)}</div>` : ''}

          <div class="cig-actions-row">
            <button class="btn btn-xs btn-warn-soft" data-cig-faltante="${c.id}">⚠️ Pasar a faltantes</button>
            <div class="row-actions">
              <button class="btn btn-xs btn-outline" data-cig-edit="${c.id}">Editar</button>
              <button class="btn btn-xs btn-danger-soft" data-cig-del="${c.id}">🗑️</button>
            </div>
          </div>
        </div>
      `;
    }).join('')}</div>`;
  }

  function openCigModal(item = null) {
    const isEdit = Boolean(item);
    openModal(isEdit ? 'Editar cigarrillo' : 'Agregar cigarrillo', `
      <form id="cigForm">
        <div class="form-grid">
          <div class="form-field full">
            <label>Tipo de cigarrillo *</label>
            <input type="text" name="tipo" required placeholder="Ej: Marlboro Box 20, Philip Morris Caps, Red Point" value="${esc(item?.tipo || '')}" />
          </div>
          <div class="form-field full">
            <label>Cantidad de cajas (podés poner 0.5 para media caja, 1.5, etc.)</label>
            <input type="number" step="0.5" min="0" name="cajas" value="${item ? item.cajas : 1}" />
          </div>
          <div class="form-field full">
            <label>Notas</label>
            <input type="text" name="notas" placeholder="Opcional" value="${esc(item?.notas || '')}" />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="btnCancelModal">Cancelar</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar' : 'Agregar'}</button>
        </div>
      </form>
    `);

    $('btnCancelModal').onclick = closeModal;
    $('cigForm').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        if (isEdit) {
          await api(`/api/cigarrillos/${item.id}`, { method: 'PUT', body });
          toast('Cigarrillo actualizado', 'success');
        } else {
          await api('/api/cigarrillos', { method: 'POST', body });
          toast('Cigarrillo agregado', 'success');
        }
        closeModal();
        loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // ==================== RENDER: FALTANTES ====================
  function renderFaltantes() {
    const q = $('faltanteSearch').value.trim().toLowerCase();
    const st = state.faltanteStatusFilter;

    const filtered = state.faltantes.filter((f) => {
      if (st !== 'todos' && f.estado !== st) return false;
      if (q) {
        const hay = `${f.producto} ${f.categoria} ${f.cantidad} ${f.notas} ${f.created_by}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      $('faltantesContainer').innerHTML = `<div class="empty-state">No hay faltantes en esta vista.</div>`;
      return;
    }

    $('faltantesContainer').innerHTML = filtered.map((f) => `
      <div class="faltante-row prio-${esc(f.prioridad)} estado-${esc(f.estado)}">
        <div>
          <div class="item-main-title">
            ${esc(f.producto)}
            ${f.cantidad ? `<span class="badge badge-blue">${esc(f.cantidad)}</span>` : ''}
            <span class="badge badge-neutral">${esc(f.categoria)}</span>
            <span class="badge ${f.prioridad === 'urgente' ? 'badge-danger' : f.prioridad === 'normal' ? 'badge-warn' : 'badge-green'}">${esc(f.prioridad)}</span>
            ${f.estado === 'pedido' ? '<span class="badge badge-blue">Pedido</span>' : ''}
            ${f.estado === 'resuelto' ? '<span class="badge badge-green">Entró / Resuelto</span>' : ''}
          </div>
          <div class="item-meta">
            ${f.notas ? `<span>📝 ${esc(f.notas)}</span>` : ''}
            <span>👤 ${esc(f.created_by || 'Sin puesto')}</span>
            <span>🕒 ${formatDate(f.created_at)}</span>
          </div>
        </div>
        <div class="row-actions">
          ${f.estado === 'pendiente' ? `<button class="btn btn-xs btn-primary" data-faltante-topedido="${f.id}">📋 Pasar a pedidos</button>` : ''}
          ${f.estado !== 'resuelto'
            ? `<button class="btn btn-xs btn-success" data-faltante-state="${f.id}" data-state="resuelto">✓ Entró / Resuelto</button>`
            : `<button class="btn btn-xs btn-outline" data-faltante-state="${f.id}" data-state="pendiente">Volver a faltantes</button>`}
          <button class="btn btn-xs btn-danger-soft" data-faltante-del="${f.id}">🗑️</button>
        </div>
      </div>
    `).join('');
  }

  function openPassToPedidoModal(faltante) {
    const activePedidos = state.pedidos.filter((p) => p.estado === 'pedido');
    openModal('Pasar faltante a pedidos', `
      <form id="passPedidoForm">
        <p class="muted" style="margin-top:0">Producto: <strong>${esc(faltante.producto)}</strong> ${faltante.cantidad ? `(${esc(faltante.cantidad)})` : ''}</p>
        <div class="form-grid">
          <div class="form-field full">
            <label>Elegí a qué pedido sumarlo</label>
            <select name="pedidoId" id="passPedidoSelect">
              <option value="new">+ Crear pedido nuevo...</option>
              ${activePedidos.map((p) => `<option value="${p.id}">${esc(p.proveedor)} (${p.items.length} ítems)</option>`).join('')}
            </select>
          </div>
          <div class="form-field full" id="newProvWrap">
            <label>Proveedor / Lista de pedido *</label>
            <input type="text" name="proveedor" id="newProvInput" placeholder="Ej: Distribuidora Bebidas, Cigarrillos, Mayorista" />
          </div>
          <div class="form-field full">
            <label>Cantidad solicitada</label>
            <input type="text" name="cantidad" value="${esc(faltante.cantidad || '')}" placeholder="Ej: 2 palets, 3 cajas" />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="btnCancelModal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Pasar a pedidos</button>
        </div>
      </form>
    `);

    const sel = $('passPedidoSelect');
    const wrap = $('newProvWrap');
    if (activePedidos.length > 0) {
      sel.value = String(activePedidos[0].id);
      wrap.classList.add('hidden');
    }
    sel.onchange = () => {
      wrap.classList.toggle('hidden', sel.value !== 'new');
    };
    $('btnCancelModal').onclick = closeModal;

    $('passPedidoForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const pedidoId = fd.get('pedidoId');
      const cantidad = String(fd.get('cantidad') || '').trim();
      try {
        if (pedidoId === 'new') {
          const proveedor = String(fd.get('proveedor') || '').trim();
          if (!proveedor) return toast('Escribí el nombre del proveedor', 'error');
          await api('/api/pedidos', {
            method: 'POST',
            body: {
              proveedor,
              estado: 'pedido',
              faltanteId: faltante.id,
              items: [{ producto: faltante.producto, cantidad, notas: faltante.notas || '', faltanteId: faltante.id }]
            }
          });
        } else {
          await api(`/api/pedidos/${pedidoId}/items`, {
            method: 'POST',
            body: {
              producto: faltante.producto,
              cantidad,
              notas: faltante.notas || '',
              faltanteId: faltante.id
            }
          });
        }
        toast('Pasado a pedidos correctamente', 'success');
        closeModal();
        loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // ==================== RENDER: PEDIDOS ====================
  function renderPedidos() {
    const q = $('pedidoSearch').value.trim().toLowerCase();
    const st = state.pedidoStatusFilter;

    const filtered = state.pedidos.filter((p) => {
      if (st !== 'todos' && p.estado !== st) return false;
      if (q) {
        const itemsTxt = p.items.map((i) => `${i.producto} ${i.cantidad}`).join(' ');
        const hay = `${p.proveedor} ${p.notas} ${itemsTxt}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      $('pedidosContainer').innerHTML = `<div class="empty-state">No hay pedidos en esta vista. Tocá "+ Nuevo pedido" o pasá un faltante a pedidos.</div>`;
      return;
    }

    const estadoLabel = {
      pedido: { txt: 'Pedido (Solicitado)', cls: 'badge-blue' },
      resuelto: { txt: 'Entró / Resuelto', cls: 'badge-green' },
      cancelado: { txt: 'Cancelado', cls: 'badge-danger' }
    };

    $('pedidosContainer').innerHTML = filtered.map((p) => {
      const est = estadoLabel[p.estado] || { txt: p.estado, cls: 'badge-neutral' };
      const doneCount = p.items.filter((i) => i.recibido).length;
      return `
        <div class="pedido-card">
          <div class="pedido-head">
            <div>
              <div class="item-main-title">${esc(p.proveedor)}</div>
              <div class="muted">Creado ${formatDate(p.created_at)} por ${esc(p.created_by || 'Sin puesto')} · ${doneCount}/${p.items.length} entraron</div>
            </div>
            <span class="badge ${est.cls}">${est.txt}</span>
          </div>

          ${p.notas ? `<div class="muted">📝 ${esc(p.notas)}</div>` : ''}

          <div class="pedido-items">
            ${p.items.length ? p.items.map((it) => `
              <div class="pedido-item ${it.recibido ? 'done' : ''}">
                <input type="checkbox" ${it.recibido ? 'checked' : ''} data-pitem-toggle="${p.id}:${it.id}" title="Marcar que entró" />
                <div class="pedido-item-body">
                  <div class="pedido-item-name">${esc(it.producto)} ${it.cantidad ? `<span class="badge badge-neutral">${esc(it.cantidad)}</span>` : ''}</div>
                  ${it.notas ? `<div class="muted">${esc(it.notas)}</div>` : ''}
                </div>
                <button class="btn btn-xs btn-ghost" data-pitem-del="${p.id}:${it.id}" title="Quitar ítem">✕</button>
              </div>
            `).join('') : `<div class="muted" style="padding:6px">Sin productos todavía. Agregá abajo.</div>`}
          </div>

          <form class="inline-add-item" data-pedido-additem="${p.id}">
            <input type="text" name="producto" placeholder="Agregar producto..." required />
            <input type="text" name="cantidad" placeholder="Cant." style="max-width:110px" />
            <button type="submit" class="btn btn-sm btn-primary">+</button>
          </form>

          <div class="pedido-footer">
            <div class="row-actions">
              ${p.estado !== 'resuelto'
                ? `<button class="btn btn-xs btn-success" data-pedido-resolve="${p.id}">✓ Entró / Resuelto</button>`
                : `<button class="btn btn-xs btn-outline" data-pedido-reopen="${p.id}">Volver a pedidos</button>`}
            </div>
            <div class="row-actions">
              <button class="btn btn-xs btn-danger-soft" data-pedido-del="${p.id}">🗑️</button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function openNewPedidoModal() {
    openModal('Nuevo pedido a proveedor', `
      <form id="newPedidoForm">
        <div class="form-grid">
          <div class="form-field full">
            <label>Proveedor / Distribuidora *</label>
            <input type="text" name="proveedor" required placeholder="Ej: Distribuidora Bebidas, Mayorista" />
          </div>
          <div class="form-field full">
            <label>Productos (uno por línea, ej: "Jugo Fresh Pomelo - 2 palets")</label>
            <textarea name="itemsText" rows="5" placeholder="Jugo Fresh Pomelo - 2 palets&#10;Coca-Cola 2.25L - 3 palets&#10;Marlboro Box 20 - 2 cajas"></textarea>
          </div>
          <div class="form-field full">
            <label>Notas</label>
            <input type="text" name="notas" placeholder="Opcional" />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="btnCancelModal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Crear pedido</button>
        </div>
      </form>
    `);

    $('btnCancelModal').onclick = closeModal;
    $('newPedidoForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const proveedor = String(fd.get('proveedor') || '').trim();
      const notas = String(fd.get('notas') || '').trim();
      const rawLines = String(fd.get('itemsText') || '').split('\n').map((l) => l.trim()).filter(Boolean);
      const items = rawLines.map((line) => {
        const parts = line.split(/\s[-–]\s/);
        return parts.length >= 2
          ? { producto: parts[0].trim(), cantidad: parts.slice(1).join(' - ').trim() }
          : { producto: line, cantidad: '' };
      });
      try {
        await api('/api/pedidos', { method: 'POST', body: { proveedor, notas, items, estado: 'pedido' } });
        toast('Pedido creado', 'success');
        closeModal();
        loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // ==================== RENDER: HISTORIAL ====================
  function renderHistorial() {
    const mod = $('histModuloFilter').value;
    const q = $('histSearch').value.trim().toLowerCase();

    const filtered = state.historial.filter((h) => {
      if (mod && h.modulo !== mod) return false;
      if (q) {
        const hay = `${h.modulo} ${h.accion} ${h.detalle} ${h.usuario}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    $('historialContainer').innerHTML = filtered.length
      ? filtered.map((h) => `
          <div class="hist-item">
            <div>
              <div><strong>${esc(h.usuario)}</strong> · ${esc(h.detalle)}</div>
              <div class="muted">${formatDate(h.created_at)}</div>
            </div>
            <span class="badge badge-neutral">${esc(h.modulo)}</span>
          </div>
        `).join('')
      : `<div class="empty-state">No hay movimientos para mostrar.</div>`;
  }

  // ==================== SSE REAL-TIME SYNC ====================
  function connectSSE() {
    const pill = $('livePill');
    const txt = $('liveText');
    const es = new EventSource('/api/events');

    es.onopen = () => {
      pill.classList.remove('offline');
      txt.textContent = 'En vivo';
    };

    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'update') {
          scheduleReload();
        }
      } catch {
        // ignore
      }
    };

    es.onerror = () => {
      pill.classList.add('offline');
      txt.textContent = 'Reconectando...';
    };
  }

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    $('mainNav').addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item');
      if (btn && btn.dataset.tab) setTab(btn.dataset.tab);
    });

    $('btnMenuToggle').onclick = () => {
      $('sidebar').classList.toggle('open');
      $('sidebarOverlay').classList.toggle('hidden');
    };
    $('sidebarOverlay').onclick = () => {
      $('sidebar').classList.remove('open');
      $('sidebarOverlay').classList.add('hidden');
    };

    $('modalClose').onclick = closeModal;
    $('modalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('modalBackdrop')) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    $('btnCopyLan').onclick = () => copyText($('lanUrlText').textContent, 'Dirección de red local copiada');
    $('btnCopyLanBanner').onclick = () => copyText($('lanBannerUrl').textContent, 'Link copiado para abrir en otra PC o celular');

    // Palets filters & sorting
    $('paletSearch').oninput = renderPalets;
    $('paletCatFilter').onchange = renderPalets;
    $('paletGroupBy').onchange = renderPalets;
    $('paletSortBy').onchange = renderPalets;

    // Cigarrillos filters
    $('cigSearch').oninput = renderCigarrillos;
    $('cigFilterPills').addEventListener('click', (e) => {
      const pill = e.target.closest('.pill');
      if (!pill) return;
      state.cigFilter = pill.dataset.filter;
      $('cigFilterPills').querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === pill));
      renderCigarrillos();
    });

    // Faltantes & Pedidos filters
    $('faltanteSearch').oninput = renderFaltantes;
    $('pedidoSearch').oninput = renderPedidos;
    $('histModuloFilter').onchange = renderHistorial;
    $('histSearch').oninput = renderHistorial;

    $('faltanteFilterPills').addEventListener('click', (e) => {
      const pill = e.target.closest('.pill');
      if (!pill) return;
      state.faltanteStatusFilter = pill.dataset.status;
      $('faltanteFilterPills').querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === pill));
      renderFaltantes();
    });

    $('pedidoFilterPills').addEventListener('click', (e) => {
      const pill = e.target.closest('.pill');
      if (!pill) return;
      state.pedidoStatusFilter = pill.dataset.status;
      $('pedidoFilterPills').querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === pill));
      renderPedidos();
    });

    // Primary add buttons
    $('btnAddCategoria').onclick = openNewCategoriaModal;
    $('btnAddPalet').onclick = () => openPaletModal();
    $('btnAddCig').onclick = () => openCigModal();
    $('btnAddPedido').onclick = () => openNewPedidoModal();

    // Quick add faltante
    $('quickFaltanteForm').onsubmit = async (e) => {
      e.preventDefault();
      const producto = $('qfProducto').value.trim();
      if (!producto) return;
      try {
        await api('/api/faltantes', {
          method: 'POST',
          body: {
            producto,
            cantidad: $('qfCantidad').value.trim(),
            categoria: $('qfCategoria').value,
            prioridad: $('qfPrioridad').value,
            notas: $('qfNotas').value.trim()
          }
        });
        $('qfProducto').value = '';
        $('qfCantidad').value = '';
        $('qfNotas').value = '';
        toast('Faltante anotado', 'success');
        loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    // Global delegated clicks inside main content
    document.querySelector('.content').addEventListener('click', async (e) => {
      const goto = e.target.closest('[data-goto]');
      if (goto) return setTab(goto.dataset.goto);

      // Palets
      const paletAdj = e.target.closest('[data-palet-adj]');
      if (paletAdj) {
        const id = Number(paletAdj.dataset.paletAdj);
        const deltaPalets = Number(paletAdj.dataset.dp || 0);
        const deltaBultos = Number(paletAdj.dataset.db || 0);
        try {
          await api(`/api/palets/${id}/adjust`, { method: 'PATCH', body: { deltaPalets, deltaBultos } });
          loadAllData();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }

      const paletEdit = e.target.closest('[data-palet-edit]');
      if (paletEdit) {
        const item = state.palets.find((p) => p.id === Number(paletEdit.dataset.paletEdit));
        if (item) openPaletModal(item);
        return;
      }

      const paletDel = e.target.closest('[data-palet-del]');
      if (paletDel) {
        const item = state.palets.find((p) => p.id === Number(paletDel.dataset.paletDel));
        if (item && confirm(`¿Eliminar "${item.producto}${item.sabor ? ' ' + item.sabor : ''}" del depósito?`)) {
          await api(`/api/palets/${item.id}`, { method: 'DELETE' });
          toast('Palet eliminado');
          loadAllData();
        }
        return;
      }

      const paletFalt = e.target.closest('[data-palet-faltante]');
      if (paletFalt) {
        const item = state.palets.find((p) => p.id === Number(paletFalt.dataset.paletFaltante));
        if (item) {
          await api('/api/faltantes', {
            method: 'POST',
            body: {
              producto: `${item.producto}${item.sabor ? ' ' + item.sabor : ''}`,
              categoria: item.categoria || 'Otros',
              cantidad: '1 palet',
              prioridad: Number(item.palets) === 0 ? 'urgente' : 'normal',
              notas: `Stock actual en depósito: ${item.palets} palet(s), ${item.bultos} bultos`
            }
          });
          toast('Anotado en faltantes', 'success');
          loadAllData();
        }
        return;
      }

      // Cigarrillos
      const cigAdj = e.target.closest('[data-cig-adj]');
      if (cigAdj) {
        const id = Number(cigAdj.dataset.cigAdj);
        const deltaCajas = Number(cigAdj.dataset.dc || 0);
        try {
          await api(`/api/cigarrillos/${id}/adjust`, { method: 'PATCH', body: { deltaCajas } });
          loadAllData();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }

      const cigEdit = e.target.closest('[data-cig-edit]');
      if (cigEdit) {
        const item = state.cigarrillos.find((c) => c.id === Number(cigEdit.dataset.cigEdit));
        if (item) openCigModal(item);
        return;
      }

      const cigDel = e.target.closest('[data-cig-del]');
      if (cigDel) {
        const item = state.cigarrillos.find((c) => c.id === Number(cigDel.dataset.cigDel));
        if (item && confirm(`¿Eliminar "${item.tipo}"?`)) {
          await api(`/api/cigarrillos/${item.id}`, { method: 'DELETE' });
          toast('Cigarrillo eliminado');
          loadAllData();
        }
        return;
      }

      const cigFalt = e.target.closest('[data-cig-faltante]');
      if (cigFalt) {
        const item = state.cigarrillos.find((c) => c.id === Number(cigFalt.dataset.cigFaltante));
        if (item) {
          await api('/api/faltantes', {
            method: 'POST',
            body: {
              producto: item.tipo,
              categoria: 'Cigarrillos',
              cantidad: '1 caja',
              prioridad: Number(item.cajas) <= 0 ? 'urgente' : 'normal',
              notas: `Stock actual: ${formatCajas(item.cajas)}`
            }
          });
          toast('Cigarrillo anotado en faltantes', 'success');
          loadAllData();
        }
        return;
      }

      // Faltantes
      const faltState = e.target.closest('[data-faltante-state]');
      if (faltState) {
        const id = Number(faltState.dataset.faltanteState);
        const estado = faltState.dataset.state;
        await api(`/api/faltantes/${id}`, { method: 'PUT', body: { estado } });
        toast(estado === 'resuelto' ? 'Marcado como Entró / Resuelto' : 'Devuelto a faltantes', 'success');
        loadAllData();
        return;
      }

      const faltToPed = e.target.closest('[data-faltante-topedido]');
      if (faltToPed) {
        const item = state.faltantes.find((f) => f.id === Number(faltToPed.dataset.faltanteTopedido));
        if (item) openPassToPedidoModal(item);
        return;
      }

      const faltDel = e.target.closest('[data-faltante-del]');
      if (faltDel) {
        const id = Number(faltDel.dataset.faltanteDel);
        if (confirm('¿Eliminar este faltante?')) {
          await api(`/api/faltantes/${id}`, { method: 'DELETE' });
          toast('Faltante eliminado');
          loadAllData();
        }
        return;
      }

      // Pedidos
      const pedResolve = e.target.closest('[data-pedido-resolve]');
      if (pedResolve) {
        const id = Number(pedResolve.dataset.pedidoResolve);
        await api(`/api/pedidos/${id}`, { method: 'PUT', body: { estado: 'resuelto' } });
        toast('Pedido marcado como Entró / Resuelto', 'success');
        loadAllData();
        return;
      }

      const pedReopen = e.target.closest('[data-pedido-reopen]');
      if (pedReopen) {
        const id = Number(pedReopen.dataset.pedidoReopen);
        await api(`/api/pedidos/${id}`, { method: 'PUT', body: { estado: 'pedido' } });
        toast('Pedido vuelto a pendientes');
        loadAllData();
        return;
      }

      const pedDel = e.target.closest('[data-pedido-del]');
      if (pedDel) {
        const ped = state.pedidos.find((p) => p.id === Number(pedDel.dataset.pedidoDel));
        if (ped && confirm(`¿Eliminar el pedido de "${ped.proveedor}"?`)) {
          await api(`/api/pedidos/${ped.id}`, { method: 'DELETE' });
          toast('Pedido eliminado');
          loadAllData();
        }
        return;
      }

      const pitemDel = e.target.closest('[data-pitem-del]');
      if (pitemDel) {
        const [pedId, itemId] = pitemDel.dataset.pitemDel.split(':').map(Number);
        await api(`/api/pedidos/${pedId}/items/${itemId}`, { method: 'DELETE' });
        loadAllData();
        return;
      }
    });

    // Delegated change events (pedido checkbox)
    document.querySelector('.content').addEventListener('change', async (e) => {
      const chk = e.target.closest('[data-pitem-toggle]');
      if (chk) {
        const [pedId, itemId] = chk.dataset.pitemToggle.split(':').map(Number);
        await api(`/api/pedidos/${pedId}/items/${itemId}`, { method: 'PATCH', body: { recibido: chk.checked } });
        loadAllData();
      }
    });

    // Delegated submit for inline add item in pedidos
    document.querySelector('.content').addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-pedido-additem]');
      if (!form) return;
      e.preventDefault();
      const pedId = Number(form.dataset.pedidoAdditem);
      const fd = new FormData(form);
      const producto = String(fd.get('producto') || '').trim();
      const cantidad = String(fd.get('cantidad') || '').trim();
      if (!producto) return;
      try {
        await api(`/api/pedidos/${pedId}/items`, { method: 'POST', body: { producto, cantidad } });
        form.reset();
        loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  // ==================== INIT ====================
  initUserPicker();
  bindEvents();
  loadInfo();
  loadAllData();
  connectSSE();
})();
