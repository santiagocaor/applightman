// js/inventory.js — « Inventaire par étage » (pestaña Points): luces instaladas en un piso,
// filtradas por categoría y descripción, con su plano mostrando solo los puntos elegidos.
import * as store from './store.js';
import * as plan from './plan.js';
import { escapeHtml, pointCategoryColor, pointFloor, isPointPlaced, floorInventory } from './utils.js';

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

function savedEtage() {
    try { return localStorage.getItem(INV_ETAGE_KEY) || ''; } catch { return ''; }
}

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
    const previous = els.etage.value || savedEtage();
    els.etage.replaceChildren(
        new Option(list.length ? 'Choisissez un étage' : 'Aucun point enregistré', ''),
        ...list.map(etage => new Option(`Étage ${etage}`, etage))
    );
    const keep = list.find(etage => pointFloor(etage) === pointFloor(previous)) || (list.length === 1 ? list[0] : '');
    els.etage.value = keep || '';
}

export function renderInventory() {
    if (!els.card) return;
    fillEtages();
    const etage = els.etage.value;
    els.body.classList.toggle('hidden-field', !etage);
    if (!etage) {
        els.summary.innerHTML = '';
        els.tables.innerHTML = '';
        return;
    }
    const base = floorInventory(store.getPoints(), etage);
    filters.category = fillSelect(els.category, base.byCategory.map(r => ({ value: r.name, label: `${r.name} (${format(r.lights)})` })), filters.category, 'Toutes');
    const inCategory = floorInventory(store.getPoints(), etage, { category: filters.category });
    filters.description = fillSelect(els.description, inCategory.byDescription.map(r => ({ value: r.name, label: `${r.name} (${format(r.lights)})` })), filters.description, 'Toutes');
    const inv = floorInventory(store.getPoints(), etage, filters);
    renderSummary(inv);
    renderTables(inv, inCategory);
    renderMarkers(inv);
    loadImage(etage);
}

function renderSummary(inv) {
    const filtered = Boolean(filters.category || filters.description);
    const what = [filters.category, filters.description].filter(Boolean).join(' · ');
    els.summary.innerHTML = `
        <div class="inv-tiles">
            <div class="inv-tile">
                <span class="inv-tile-label">Lumières</span>
                <span class="inv-tile-value">${format(inv.selection.lights)}</span>
                <span class="inv-tile-sub">${filtered ? `sur ${format(inv.total.lights)} à l'étage` : 'à l\'étage'}</span>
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

function tableHtml(title, rows, kind, total) {
    if (!rows.length) return '';
    const selected = kind === 'category' ? filters.category : filters.description;
    return `
        <h3 class="inv-table-title">${escapeHtml(title)}</h3>
        <table class="inv-table">
            <thead><tr><th scope="col">${kind === 'category' ? 'Catégorie' : 'Description'}</th><th scope="col">Points</th><th scope="col">Lumières</th></tr></thead>
            <tbody>${rows.map(r => {
                const color = pointCategoryColor(kind === 'category' ? r.name : r.category);
                const active = r.name === selected ? ' class="active"' : '';
                return `<tr${active}><th scope="row"><button type="button" class="inv-row-btn" data-inv-${kind}="${escapeHtml(r.name)}"${kind === 'description' ? ` data-inv-cat="${escapeHtml(r.category)}"` : ''}><span class="inv-dot" style="background: ${color};" aria-hidden="true"></span><span class="inv-name">${escapeHtml(r.name)}</span></button></th><td>${format(r.points)}</td><td>${format(r.lights)}</td></tr>`;
            }).join('')}</tbody>
            <tfoot><tr><th scope="row">Total</th><td>${format(total.points)}</td><td>${format(total.lights)}</td></tr></tfoot>
        </table>`;
}

function renderTables(inv, inCategory) {
    const descTitle = filters.category ? `Par description — ${filters.category}` : 'Par description';
    const descTotal = { points: inCategory.selection.points, lights: inCategory.selection.lights };
    els.tables.innerHTML = tableHtml('Par catégorie', inv.byCategory, 'category', inv.total) + tableHtml(descTitle, inv.byDescription, 'description', descTotal);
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
        els.plan.classList.remove('hidden-field');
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
    } catch (error) {
        if (ticket !== imageLoad) return;
        console.error('Inventaire, plan :', error);
        els.planStatus.textContent = `Plan indisponible : ${error.message}`;
    }
}

function setZoom(index) {
    zoomIndex = Math.max(0, Math.min(ZOOM_STEPS.length - 1, index));
    const viewport = els.viewport;
    const ratioX = viewport.scrollWidth ? (viewport.scrollLeft + viewport.clientWidth / 2) / viewport.scrollWidth : 0.5;
    const ratioY = viewport.scrollHeight ? (viewport.scrollTop + viewport.clientHeight / 2) / viewport.scrollHeight : 0.5;
    els.canvas.style.width = `${ZOOM_STEPS[zoomIndex] * 100}%`;
    viewport.scrollLeft = ratioX * viewport.scrollWidth - viewport.clientWidth / 2;
    viewport.scrollTop = ratioY * viewport.scrollHeight - viewport.clientHeight / 2;
    els.zoomOut.disabled = zoomIndex === 0;
    els.zoomIn.disabled = zoomIndex === ZOOM_STEPS.length - 1;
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
        if (marker) plan.goToPoint(marker.dataset.code);
    });
    els.zoomIn.addEventListener('click', () => setZoom(zoomIndex + 1));
    els.zoomOut.addEventListener('click', () => setZoom(zoomIndex - 1));
}
