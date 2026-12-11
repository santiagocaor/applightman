// js/inventory.js — « Inventaire par étage » (pestaña Points): luces instaladas en un piso,
// filtradas por categoría y descripción, con su plano mostrando solo los puntos elegidos.
import * as store from './store.js';
import * as plan from './plan.js';
import { escapeHtml, pointCategoryColor, pointFloor, isPointPlaced, floorInventory, ALL_ETAGES } from './utils.js';

const INV_ETAGE_KEY = 'lightman_inventory_etage';
const ZOOM_STEPS = [1, 1.5, 2.25, 3.4, 5];

const $ = (id) => document.getElementById(id);
const els = {};
let filters = { category: '', description: '' };
let zoomIndex = 0;
let imageEtage = '';
let imageUrl = '';
let imageLoad = 0;

function remember(value) {
    try { localStorage.setItem(INV_ETAGE_KEY, value); } catch { /* sin espacio: no se recuerda */ }
}

// Sin elección guardada: todos los pisos
function savedEtage() {
    try { return localStorage.getItem(INV_ETAGE_KEY) || ''; } catch { return ''; }
}
let chosenEtage = null;

const format = (n) => Number(n || 0).toLocaleString('fr-CA', { maximumFractionDigits: 1 });
const plural = (n, word) => `${format(n)} ${word}${Number(n) > 1 ? 's' : ''}`;

// Pisos con al menos un punto activo, en orden natural
function etages() {
    const seen = new Map();
    store.getPoints().forEach(point => {
        const key = pointFloor(point.etage);
        if (key && !seen.has(key)) seen.set(key, String(point.etage).trim());
    });
    return [...seen.values()].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
}

function fillSelect(select, options, value, allLabel) {
    if (!select) return '';
    select.replaceChildren(new Option(allLabel, ''), ...options.map(o => new Option(o.label, o.value)));
    const keep = options.some(o => o.value === value) ? value : '';
    select.value = keep;
    return keep;
}

function fillEtages() {
    const list = etages();
    if (chosenEtage === null) chosenEtage = savedEtage();
    els.etage.replaceChildren(
        new Option(list.length ? 'Tous les étages' : 'Aucun point enregistré', ''),
        ...list.map(etage => new Option(`Étage ${etage}`, etage))
    );
    const keep = chosenEtage ? list.find(etage => pointFloor(etage) === pointFloor(chosenEtage)) : '';
    els.etage.value = keep || '';
}

export function renderInventory() {
    if (!els.card) return;
    fillEtages();
    // Sin piso elegido: todo el edificio (sin plano, con el total de cada piso)
    const etage = els.etage.value || ALL_ETAGES;
    const hasPoints = els.etage.options.length > 1;
    els.body.classList.toggle('hidden-field', !hasPoints);
    if (!hasPoints) {
        els.summary.innerHTML = '';
        els.tables.innerHTML = '';
        return;
    }
    const base = floorInventory(store.getPoints(), etage);
    filters.category = fillSelect(els.category, base.byCategory.map(r => ({ value: r.name, label: `${r.name} (${format(r.lights)})` })), filters.category, 'Toutes');
    const inCategory = floorInventory(store.getPoints(), etage, { category: filters.category });
    // Una descripción presente en varias categorías es una sola opción del filtro
    const descLights = new Map();
    inCategory.byDescription.forEach(r => descLights.set(r.name, (descLights.get(r.name) || 0) + r.lights));
    filters.description = fillSelect(els.description, [...descLights].map(([name, lights]) => ({ value: name, label: `${name} (${format(lights)})` })), filters.description, 'Toutes');
    const inv = floorInventory(store.getPoints(), etage, filters);
    renderSummary(inv);
    renderTables(inv, inCategory);
    if (etage === ALL_ETAGES) {
        imageLoad++;
        els.plan.classList.add('hidden-field');
        els.planStatus.textContent = 'Choisissez un étage pour voir ses points sur le plan.';
        return;
    }
    renderMarkers(inv);
    loadImage(etage);
}

function renderSummary(inv) {
    const scope = els.etage.value ? 'à l\'étage' : 'tous étages';
    const filtered = Boolean(filters.category || filters.description);
    const what = [filters.category, filters.description].filter(Boolean).join(' · ');
    els.summary.innerHTML = `
        <div class="inv-tiles">
            <div class="inv-tile">
                <span class="inv-tile-label">Lumières</span>
                <span class="inv-tile-value">${format(inv.selection.lights)}</span>
                <span class="inv-tile-sub">${filtered ? `sur ${format(inv.total.lights)} ${scope}` : scope}</span>
            </div>
            <div class="inv-tile">
                <span class="inv-tile-label">Points</span>
                <span class="inv-tile-value">${format(inv.selection.points)}</span>
                <span class="inv-tile-sub">${filtered ? `sur ${format(inv.total.points)}` : 'actifs'}</span>
            </div>
        </div>
        ${filtered ? `<p class="inv-selection">${escapeHtml(what)}</p>` : ''}
        ${inv.missingQuantity ? `<p class="field-warning">${plural(inv.missingQuantity, 'point')} sans quantité : ${inv.missingQuantity > 1 ? 'ils ne comptent' : 'il ne compte'} pas dans les lumières.</p>` : ''}`;
}

function tableHtml(title, rows, kind, total, groups = null) {
    if (!rows.length) return '';
    const selected = { category: filters.category, description: filters.description }[kind] ?? '';
    const header = { category: 'Catégorie', description: 'Description', etage: 'Étage' }[kind];
    return `
        <h3 class="inv-table-title">${escapeHtml(title)}</h3>
        <table class="inv-table">
            <thead><tr><th scope="col">${header}</th><th scope="col">Points</th><th scope="col">Lumières</th></tr></thead>
            <tbody>${groups ? groupedRowsHtml(rows, groups, selected) : rows.map(r => {
                const dot = kind === 'etage' ? '' : `<span class="inv-dot" style="background: ${pointCategoryColor(kind === 'category' ? r.name : r.category)};" aria-hidden="true"></span>`;
                const label = kind === 'etage' ? `Étage ${r.name}` : r.name;
                const active = r.name === selected ? ' class="active"' : '';
                return `<tr${active}><th scope="row"><button type="button" class="inv-row-btn" data-inv-${kind}="${escapeHtml(r.name)}"${kind === 'description' ? ` data-inv-cat="${escapeHtml(r.category)}"` : ''}>${dot}<span class="inv-name">${escapeHtml(label)}</span></button></th><td>${format(r.points)}</td><td>${format(r.lights)}</td></tr>`;
            }).join('')}</tbody>
            <tfoot><tr><th scope="row">Total</th><td>${format(total.points)}</td><td>${format(total.lights)}</td></tr></tfoot>
        </table>`;
}

// Descripciones agrupadas por categoría: una fila de categoría (con su subtotal) y debajo sus descripciones
function groupedRowsHtml(rows, groups, selected) {
    return groups.map(group => {
        const items = rows.filter(r => r.category === group.name);
        if (!items.length) return '';
        const dot = `<span class="inv-dot" style="background: ${pointCategoryColor(group.name)};" aria-hidden="true"></span>`;
        const head = `<tr class="inv-group"><th scope="rowgroup"><button type="button" class="inv-row-btn" data-inv-category="${escapeHtml(group.name)}">${dot}<span class="inv-name">${escapeHtml(group.name)}</span></button></th><td>${format(group.points)}</td><td>${format(group.lights)}</td></tr>`;
        return head + items.map(r => {
            const active = r.name === selected ? ' active' : '';
            return `<tr class="inv-sub${active}"><th scope="row"><button type="button" class="inv-row-btn" data-inv-description="${escapeHtml(r.name)}" data-inv-cat="${escapeHtml(r.category)}"><span class="inv-name">${escapeHtml(r.name)}</span></button></th><td>${format(r.points)}</td><td>${format(r.lights)}</td></tr>`;
        }).join('');
    }).join('');
}

function renderTables(inv, inCategory) {
    const descTitle = filters.category ? `Par description — ${filters.category}` : 'Par description';
    const descTotal = { points: inCategory.selection.points, lights: inCategory.selection.lights };
    // Todo el edificio: además, cuánto hay en cada piso (de la selección); tocar un piso lo abre
    const etageTitle = filters.category || filters.description ? `Par étage — ${[filters.category, filters.description].filter(Boolean).join(' · ')}` : 'Par étage';
    const byEtage = els.etage.value ? '' : tableHtml(etageTitle, inv.byEtage, 'etage', inv.selection);
    els.tables.innerHTML = tableHtml('Par catégorie', inv.byCategory, 'category', inv.total) + tableHtml(descTitle, inv.byDescription, 'description', descTotal, filters.category ? null : inv.byCategory) + byEtage;
}

function renderMarkers(inv) {
    const placed = inv.items.filter(isPointPlaced);
    const unplaced = inv.items.length - placed.length;
    els.markers.innerHTML = placed.map(point => {
        const title = [point.point, inv.descriptionOf(point), point.quantite ? `${point.quantite} lumière${Number(point.quantite) > 1 ? 's' : ''}` : '', point.emplacement].filter(Boolean).join(' · ');
        return `<button type="button" class="plan-marker" style="left: ${point.x}%; top: ${point.y}%; --marker-color: ${pointCategoryColor(point.categorie)};" data-code="${escapeHtml(point.point)}" title="${escapeHtml(title)}" aria-label="Point ${escapeHtml(title)}">${escapeHtml(point.num_point || '•')}</button>`;
    }).join('');
    els.planNote.textContent = unplaced
        ? `${plural(unplaced, 'point')} de la sélection ${unplaced > 1 ? 'ne sont' : 'n\'est'} pas encore sur le plan.`
        : '';
}

async function loadImage(etage) {
    if (pointFloor(etage) === pointFloor(imageEtage) && imageUrl) {
        // Cancela una carga de otro piso que siga en curso, y borra su mensaje
        imageLoad++;
        els.planStatus.textContent = '';
        els.plan.classList.remove('hidden-field');
        updatePanCursor();
        return;
    }
    const ticket = ++imageLoad;
    els.plan.classList.add('hidden-field');
    els.planStatus.textContent = 'Chargement du plan…';
    try {
        const blob = await plan.planImageFor(etage);
        if (ticket !== imageLoad) return;
        if (!blob) {
            els.planStatus.textContent = `Pas de plan pour l'étage ${etage} : seuls les totaux sont affichés.`;
            imageEtage = '';
            return;
        }
        if (imageUrl) URL.revokeObjectURL(imageUrl);
        imageUrl = URL.createObjectURL(blob);
        imageEtage = etage;
        els.image.src = imageUrl;
        await els.image.decode().catch(() => {});
        if (ticket !== imageLoad) return;
        setZoom(0);
        els.planStatus.textContent = '';
        els.plan.classList.remove('hidden-field');
        updatePanCursor();
    } catch (error) {
        if (ticket !== imageLoad) return;
        console.error('Inventaire, plan :', error);
        els.planStatus.textContent = `Plan indisponible : ${error.message}`;
    }
}

// Cambia el zoom; anchor (punto de la pantalla) queda al centro de lo que se ve, si no el centro actual
function setZoom(index, anchor = null) {
    zoomIndex = Math.max(0, Math.min(ZOOM_STEPS.length - 1, index));
    const viewport = els.viewport;
    const rect = viewport.getBoundingClientRect();
    const ax = anchor ? anchor.x - rect.left : viewport.clientWidth / 2;
    const ay = anchor ? anchor.y - rect.top : viewport.clientHeight / 2;
    const ratioX = viewport.scrollWidth ? (viewport.scrollLeft + ax) / viewport.scrollWidth : 0.5;
    const ratioY = viewport.scrollHeight ? (viewport.scrollTop + ay) / viewport.scrollHeight : 0.5;
    els.canvas.style.width = `${ZOOM_STEPS[zoomIndex] * 100}%`;
    viewport.scrollLeft = ratioX * viewport.scrollWidth - viewport.clientWidth / 2;
    viewport.scrollTop = ratioY * viewport.scrollHeight - viewport.clientHeight / 2;
    els.zoomOut.disabled = zoomIndex === 0;
    els.zoomIn.disabled = zoomIndex === ZOOM_STEPS.length - 1;
    updatePanCursor();
}

// ---------- Mano (mouse) y doble clic / doble toque, como en « Plan de l'étage » ----------

const TAP_ZOOM_INDEX = 3;
let pan = null;
let lastPanEnd = 0;
let lastTap = null;

function updatePanCursor() {
    const v = els.viewport;
    v.classList.toggle('can-pan', v.scrollWidth > v.clientWidth + 1 || v.scrollHeight > v.clientHeight + 1);
}

// Dos clics/toques seguidos en el mismo lugar: acerca ahí; con zoom, vuelve al plano entero
function handleTap(event) {
    if (event.target.closest?.('.plan-marker, button')) {
        lastTap = null;
        return;
    }
    const now = Date.now();
    const isDouble = lastTap && now - lastTap.time < 350 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 30;
    if (!isDouble) {
        lastTap = { time: now, x: event.clientX, y: event.clientY };
        return;
    }
    lastTap = null;
    if (zoomIndex > 0) setZoom(0);
    else setZoom(TAP_ZOOM_INDEX, { x: event.clientX, y: event.clientY });
}

function initGestures() {
    const viewport = els.viewport;
    viewport.addEventListener('pointerdown', (event) => {
        if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
        const isMouse = event.pointerType === 'mouse';
        // El dedo desplaza solo (scroll nativo); el mouse arrastra con la mano si hay plano escondido
        const canDrag = isMouse && viewport.classList.contains('can-pan') && !event.target.closest('button');
        if (canDrag) event.preventDefault();
        pan = { id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, time: Date.now(), moved: false, drag: canDrag };
    });
    viewport.addEventListener('pointermove', (event) => {
        if (!pan || event.pointerId !== pan.id) return;
        const dx = event.clientX - pan.x;
        const dy = event.clientY - pan.y;
        if (!pan.moved) {
            if (Math.abs(dx) + Math.abs(dy) < 6) return;
            pan.moved = true;
            if (pan.drag) {
                viewport.setPointerCapture?.(event.pointerId);
                viewport.classList.add('panning');
            }
        }
        if (pan.drag) {
            viewport.scrollLeft = pan.left - dx;
            viewport.scrollTop = pan.top - dy;
        }
    });
    const endPan = (event) => {
        if (!pan || event.pointerId !== pan.id) return;
        const { moved, time } = pan;
        if (moved) lastPanEnd = Date.now();
        pan = null;
        viewport.classList.remove('panning');
        if (!moved && event.type === 'pointerup' && Date.now() - time < 500) handleTap(event);
    };
    viewport.addEventListener('pointerup', endPan);
    viewport.addEventListener('pointercancel', endPan);
    window.addEventListener('resize', () => els.viewport && updatePanCursor());
}

export function initInventory() {
    els.card = $('inventory-card');
    if (!els.card) return;
    Object.assign(els, {
        etage: $('inv-etage'),
        category: $('inv-category'),
        description: $('inv-description'),
        body: $('inv-body'),
        summary: $('inv-summary'),
        tables: $('inv-tables'),
        plan: $('inv-plan'),
        viewport: $('inv-viewport'),
        canvas: $('inv-canvas'),
        image: $('inv-image'),
        markers: $('inv-markers'),
        planNote: $('inv-plan-note'),
        planStatus: $('inv-plan-status'),
        zoomIn: $('inv-zoom-in'),
        zoomOut: $('inv-zoom-out')
    });
    els.card.addEventListener('section-open', renderInventory);
    els.etage.addEventListener('change', () => {
        chosenEtage = els.etage.value;
        remember(els.etage.value);
        filters = { category: '', description: '' };
        renderInventory();
    });
    els.category.addEventListener('change', () => {
        filters = { category: els.category.value, description: '' };
        renderInventory();
    });
    els.description.addEventListener('change', () => {
        filters.description = els.description.value;
        renderInventory();
    });
    // Tocar una fila de las tablas la elige como filtro (otra vez: la quita)
    els.tables.addEventListener('click', (event) => {
        const cat = event.target.closest('[data-inv-category]');
        const desc = event.target.closest('[data-inv-description]');
        const floor = event.target.closest('[data-inv-etage]');
        if (floor) {
            // Los filtros se mantienen: se ve en el plano dónde están esas luces en ese piso
            chosenEtage = floor.dataset.invEtage;
            remember(chosenEtage);
            renderInventory();
            els.card.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
        }
        if (cat) {
            const name = cat.dataset.invCategory;
            filters = { category: filters.category === name ? '' : name, description: '' };
        } else if (desc) {
            const name = desc.dataset.invDescription;
            filters = filters.description === name ? { ...filters, description: '' } : { category: desc.dataset.invCat || filters.category, description: name };
        } else {
            return;
        }
        renderInventory();
    });
    // Un punto del plano abre su ficha en « Plan de l'étage »
    els.markers.addEventListener('click', (event) => {
        const marker = event.target.closest('.plan-marker[data-code]');
        // Soltar el mouse después de arrastrar el plano no abre el punto
        if (marker && Date.now() - lastPanEnd > 300) plan.goToPoint(marker.dataset.code);
    });
    initGestures();
    els.zoomIn.addEventListener('click', () => setZoom(zoomIndex + 1));
    els.zoomOut.addEventListener('click', () => setZoom(zoomIndex - 1));
}
