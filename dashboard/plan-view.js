// dashboard/plan-view.js
// Pestaña « Vue des plans »: el plano de un piso con sus puntos, como « Plan de l'étage » en la app, pero de
// solo lectura. Los puntos cambiados en el período (y con los filtros) llevan su color y su número de
// reemplazos; los demás quedan como un círculo tenue. Los planos se leen de Drive a través de Apps Script
// (solo con el token completo) y se guardan en la misma caché del navegador que usa la app.
import { categoryColor } from './palette.js';
import * as P from './plans.js';
import * as D from './data.js';
import { docReference, DOC_LABELS } from '../js/utils.js';

const PLAN_CACHE = 'lightman-plans';
const PDF_RENDER_WIDTH = 4000;
const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const ROTATION_KEY = 'lightman_plan_rotation';
const VIEW_KEY = 'lightman_dashboard_view';
const REQUEST_TIMEOUT_MS = 60000;
const ZOOM_MAX = 6;
const ZOOM_STEP = 1.5;
// Ancho de cada plano en el archivo exportado: nítido en pantalla sin que el archivo pese demasiado
const EXPORT_WIDTH = 1600;

const $ = (id) => document.getElementById(id);
const fmt = (value) => Number(value || 0).toLocaleString('fr-CA');

let context = () => ({});
let plans = null;
let plansPromise = null;
let plansError = '';
let floor = '';
let chosenByUser = false;
// Filtros propios de la pestaña: período, categoría y artículo ('' = por defecto / todos); el piso es « floor »
const planFilters = { period: '', categorie: '', article: '' };
let zoom = 1;
let drawn = '';
let selected = '';
// Líneas que se ven ahora en la pestaña (para la ficha de un punto)
let lastRecords = [];
// Se arrastró el plano: ese clic no cierra la ficha
let dragMoved = false;
let renderToken = 0;
// Los planos ya leídos, para no volver a convertirlos al cambiar de piso (los dos últimos)
const bitmaps = new Map();

// ---------- Pestañas ----------

export function currentView() {
    return $('tab-plans')?.getAttribute('aria-selected') === 'true' ? 'plans' : 'report';
}

export function setView(view, { remember = true } = {}) {
    const plansOn = view === 'plans';
    [['tab-report', 'view-report', !plansOn], ['tab-plans', 'view-plans', plansOn]].forEach(([tabId, panelId, on]) => {
        const tab = $(tabId);
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
        $(panelId).hidden = !on;
    });
    if (remember) {
        try { sessionStorage.setItem(VIEW_KEY, view); } catch { /* sin almacenamiento: no se recuerda */ }
    }
    // Con los planos a la vista se ocultan los filtros del informe (la pestaña tiene los suyos)
    document.body.classList.toggle('plans-mode', plansOn);
    if (plansOn) refreshPlanView();
}

function bindTabs() {
    const tabs = [$('tab-report'), $('tab-plans')];
    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => setView(index === 1 ? 'plans' : 'report'));
        tab.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
            const next = tabs[(index + 1) % 2];
            next.focus();
            setView(next === tabs[1] ? 'plans' : 'report');
        });
    });
}

// getContext() → { url, token, readOnly, points, allRecords (todas las líneas), dark }
// La pestaña tiene sus propios filtros (período, piso, categoría, artículo); los de la izquierda son del informe.
export function initPlanView(getContext) {
    context = getContext;
    bindTabs();
    $('plan-floor').addEventListener('change', (event) => {
        floor = event.target.value;
        chosenByUser = true;
        selected = '';
        refreshPlanView();
    });
    [['plan-period', 'period'], ['plan-categorie', 'categorie'], ['plan-article', 'article']].forEach(([id, key]) => {
        $(id).addEventListener('change', (event) => {
            planFilters[key] = event.target.value;
            // Otra categoría: el artículo elegido puede no ser de ella
            if (key === 'categorie') planFilters.article = '';
            selected = '';
            refreshPlanView();
        });
    });
    $('plan-reset').addEventListener('click', () => {
        Object.assign(planFilters, { period: '', categorie: '', article: '' });
        chosenByUser = false;
        selected = '';
        refreshPlanView();
    });
    $('plan-zoom-in').addEventListener('click', () => setZoom(zoom * ZOOM_STEP));
    $('plan-zoom-out').addEventListener('click', () => setZoom(zoom / ZOOM_STEP));
    $('plan-zoom-fit').addEventListener('click', () => setZoom(1));
    $('plan-markers').addEventListener('click', (event) => {
        const marker = event.target.closest('.plan-marker');
        if (!marker) return;
        selected = marker.dataset.code;
        $('plan-markers').querySelectorAll('.plan-marker.selected').forEach(item => item.classList.remove('selected'));
        marker.classList.add('selected');
        showDetail(marker.dataset.code);
    });
    // La ficha se cierra con la X, con Échap o tocando el plano fuera de un punto (sin arrastrar)
    $('plan-point').addEventListener('click', (event) => {
        if (event.target.closest('[data-action="close"]')) closeDetail();
    });
    $('plan-viewport').addEventListener('click', (event) => {
        if (!event.target.closest('.plan-marker') && !dragMoved) closeDetail();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && selected && currentView() === 'plans') closeDetail();
    });
    $('plan-viewport').addEventListener('scroll', () => placeDetail());
    window.addEventListener('resize', () => placeDetail());
    bindDrag();
    let saved = '';
    try { saved = sessionStorage.getItem(VIEW_KEY) || ''; } catch { /* sin almacenamiento */ }
    if (saved === 'plans') setView('plans', { remember: false });
}

// ---------- Datos ----------

async function callApi(action, extra = {}) {
    const { url, token } = context();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(url, { method: 'POST', body: JSON.stringify({ action, token, ...extra }), signal: controller.signal });
        if (!response.ok) throw new Error(`Erreur HTTP ${response.status}`);
        const result = await response.json();
        if (result.status !== 'success') throw new Error(result.message || 'Erreur du serveur');
        return result;
    } catch (error) {
        throw new Error(error.name === 'AbortError' ? 'délai dépassé' : error.message, { cause: error });
    } finally {
        clearTimeout(timer);
    }
}

function loadPlans() {
    if (plans) return Promise.resolve(plans);
    if (!plansPromise) {
        plansPromise = callApi('getPlans')
            .then(result => {
                plans = Array.isArray(result.plans) ? result.plans : [];
                plansError = '';
                return plans;
            })
            .catch(error => {
                plansError = error.message;
                plansPromise = null;
                return null;
            });
    }
    return plansPromise;
}

function loadScript(src) {
    return new Promise((resolve, reject) => {
        if (window.pdfjsLib) return resolve();
        const script = document.createElement('script');
        script.src = src;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Lecteur PDF indisponible'));
        document.head.appendChild(script);
    });
}

function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

// Primera página del PDF como imagen PNG (igual que la app)
async function renderPdf(bytes) {
    await loadScript(PDFJS_URL);
    const pdfjs = window.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    const pdf = await pdfjs.getDocument({ data: bytes }).promise;
    try {
        const page = await pdf.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(8, PDF_RENDER_WIDTH / base.width) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        return await new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Conversion du plan impossible'))), 'image/png'));
    } finally {
        pdf.destroy();
    }
}

// La misma clave que la app: un plano ya abierto en la app se ve aquí al instante (mismo sitio)
function cacheKey(plan) {
    return `https://lightman.invalid/plans/${encodeURIComponent(plan.id)}?v=${encodeURIComponent(plan.updated || '')}&w=${PDF_RENDER_WIDTH}`;
}

async function openCache() {
    try {
        return 'caches' in window ? await caches.open(PLAN_CACHE) : null;
    } catch {
        return null;
    }
}

async function planBlob(plan) {
    const cache = await openCache();
    const key = cacheKey(plan);
    if (cache) {
        const hit = await cache.match(key);
        if (hit) return hit.blob();
    }
    const { plan: file } = await callApi('getPlan', { fileId: plan.id });
    const bytes = base64ToBytes(file.data);
    const blob = file.mimeType === 'application/pdf' ? await renderPdf(bytes) : new Blob([bytes], { type: file.mimeType });
    if (cache) {
        try {
            await cache.put(key, new Response(blob, { headers: { 'Content-Type': blob.type || 'image/png' } }));
        } catch (error) {
            console.warn('Plan non enregistré dans le navigateur :', error);
        }
    }
    return blob;
}

async function planBitmap(plan) {
    const key = `${plan.id}|${plan.updated || ''}`;
    if (bitmaps.has(key)) return bitmaps.get(key);
    const bitmap = await createImageBitmap(await planBlob(plan));
    bitmaps.set(key, bitmap);
    while (bitmaps.size > 2) {
        const [oldest] = bitmaps.keys();
        bitmaps.get(oldest).close?.();
        bitmaps.delete(oldest);
    }
    return bitmap;
}

function rotationFor(etage) {
    try {
        return P.savedRotation(localStorage.getItem(ROTATION_KEY), etage);
    } catch {
        return 0;
    }
}

// Dibuja el plano girado como en la app (un cuarto de vuelta a la derecha por cada 90°), a lo ancho dado
function drawPlan(canvas, bitmap, rotation, width = null) {
    const sideways = rotation % 180 !== 0;
    const naturalWidth = sideways ? bitmap.height : bitmap.width;
    const naturalHeight = sideways ? bitmap.width : bitmap.height;
    const scale = width ? Math.min(1, width / naturalWidth) : 1;
    canvas.width = Math.round(naturalWidth * scale);
    canvas.height = Math.round(naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(scale, scale);
    if (rotation === 90) { ctx.translate(naturalWidth, 0); ctx.rotate(Math.PI / 2); }
    if (rotation === 180) { ctx.translate(naturalWidth, naturalHeight); ctx.rotate(Math.PI); }
    if (rotation === 270) { ctx.translate(0, naturalHeight); ctx.rotate(-Math.PI / 2); }
    ctx.drawImage(bitmap, 0, 0);
    ctx.restore();
    return ctx;
}

// ---------- Vista ----------

function status(message) {
    $('plan-status').textContent = message;
}

function unavailableReason(ctx) {
    if (!ctx.url) return 'Connectez le tableau à la feuille (Paramètres) pour afficher les plans.';
    if (ctx.readOnly) return 'Les plans ne s\'affichent qu\'avec la connexion de l\'app (jeton complet) : l\'accès en lecture ne les inclut pas.';
    return '';
}

function hideFloor() {
    $('plan-card').hidden = true;
    $('plan-top-card').hidden = true;
    $('plan-summary').textContent = '';
}

function dateLabel(date) {
    if (!date) return '';
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });
}

function article(point) {
    return point.description || point.id_item || point.categorie || '';
}

let currentList = [];

// Elemento con clase y texto (todo lo que viene de la hoja entra como texto, nunca como HTML)
function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter(child => child !== null && child !== undefined && child !== ''));
    return node;
}

function icon(name) {
    const node = el('span', 'material-symbols-rounded', name);
    node.setAttribute('aria-hidden', 'true');
    return node;
}

function closeDetail() {
    selected = '';
    $('plan-markers').querySelectorAll('.plan-marker.selected').forEach(item => item.classList.remove('selected'));
    showDetail('');
}

// Coloca la ficha flotante junto a su punto, dentro del marco del plano (a la derecha si cabe, si no a la
// izquierda). En el teléfono la ficha sube desde abajo de la pantalla (CSS) y no se coloca.
function placeDetail() {
    const box = $('plan-point');
    if (box.hidden || !selected) return;
    const marker = [...$('plan-markers').children].find(item => item.dataset.code === selected);
    if (!marker || getComputedStyle(box).position === 'fixed') {
        box.style.left = '';
        box.style.top = '';
        return;
    }
    const area = box.parentElement.getBoundingClientRect();
    const dot = marker.getBoundingClientRect();
    const gap = 12;
    const margin = 8;
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    let left = dot.right - area.left + gap;
    if (left + width > area.width - margin) left = dot.left - area.left - gap - width;
    left = Math.max(margin, Math.min(left, area.width - width - margin));
    const top = Math.max(margin, Math.min(dot.top - area.top + dot.height / 2 - 40, area.height - height - margin));
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
}

// Ficha del punto elegido, como en la app: código, categoría, cantidad × artículo, emplacement e historial
// de los reemplazos en el período y con los filtros del informe (y cuántos hay fuera)
function showDetail(code) {
    const box = $('plan-point');
    const point = currentList.find(item => item.point === code && item.times);
    if (!point) {
        box.hidden = true;
        box.replaceChildren();
        return;
    }
    const ctx = context();
    const history = P.pointHistory(lastRecords, point.point);
    const outside = P.pointHistory(ctx.allRecords, point.point).length - history.length;
    box.style.setProperty('--pc-accent', categoryColor(point.categorie, Boolean(ctx.dark)));
    const close = el('button', 'pc-close', icon('close'));
    close.type = 'button';
    close.dataset.action = 'close';
    close.title = 'Fermer';
    close.setAttribute('aria-label', 'Fermer la fiche');
    const name = article(point);
    const items = history.map(record => {
        const doc = docReference(record);
        const docText = doc ? DOC_LABELS[doc.kind] : String(record.tache || '').trim();
        const docNode = docText
            ? el('span', 'pc-doc', icon('receipt_long'), el('span', 'pc-doc-text', el('span', '', docText), doc && doc.number ? el('span', 'pc-doc-num', doc.number) : null))
            : null;
        return el('li', 'pc-event',
            el('span', 'pc-date', dateLabel(record.date)),
            docNode,
            el('span', 'pc-line', `${fmt(record.quantite)} × ${record.description || record.id_item || ''}`));
    });
    const count = el('span', 'pc-count', fmt(history.length));
    box.replaceChildren(...[
        el('header', 'pc-head', el('h3', 'pc-code', point.point), close),
        point.categorie ? el('p', 'pc-cat', icon('sell'), point.categorie) : null,
        name ? el('p', 'pc-article', point.quantite !== '' && point.quantite !== undefined ? `${fmt(point.quantite)} × ${name}` : name) : null,
        point.emplacement ? el('p', 'pc-meta', icon('pin_drop'), point.emplacement) : null,
        el('h4', 'pc-section', 'Historique des remplacements ', count),
        items.length ? el('ol', 'pc-timeline', ...items) : el('p', 'pc-empty', 'Aucun remplacement dans la période et les filtres choisis.'),
        outside > 0 ? el('p', 'pc-outside', `+ ${fmt(outside)} remplacement${outside > 1 ? 's' : ''} hors de la période ou des filtres choisis`) : null
    ].filter(Boolean));
    box.hidden = false;
    box.scrollTop = 0;
    placeDetail();
}

function markerTitle(point) {
    return [point.point, point.emplacement, article(point), point.times ? `remplacé ${fmt(point.times)} fois` : 'aucun remplacement'].filter(Boolean).join(' · ');
}

function renderMarkers(list, rotation, dark) {
    const box = $('plan-markers');
    // Solo los puntos con reemplazos en el período y con los filtros
    box.replaceChildren(...list.filter(point => point.times).reverse().map(point => {
        const marker = document.createElement('button');
        marker.type = 'button';
        marker.className = `plan-marker${point.point === selected ? ' selected' : ''}`;
        const position = P.markerPosition(point, rotation);
        marker.style.left = `${position.left}%`;
        marker.style.top = `${position.top}%`;
        marker.style.setProperty('--marker-color', categoryColor(point.categorie, dark));
        marker.dataset.code = point.point;
        marker.title = markerTitle(point);
        marker.setAttribute('aria-label', `Point ${markerTitle(point)}`);
        marker.textContent = fmt(point.times);
        return marker;
    }));
}

function renderLegend(list, dark) {
    const categories = [...new Set(list.filter(point => point.times).map(point => point.categorie || 'Autre'))].sort();
    const items = categories.map(name => {
        const item = document.createElement('span');
        const dot = document.createElement('span');
        dot.className = 'legend-dot';
        dot.style.setProperty('--marker-color', categoryColor(name, dark));
        item.append(dot, name);
        return item;
    });
    const note = document.createElement('span');
    note.textContent = 'Le chiffre = nombre de remplacements';
    $('plan-legend').replaceChildren(...items, note);
}

// Solo avisa cuando el plano queda sin puntos que mostrar
function renderSummary(list) {
    let message = '';
    if (!list.length) message = 'Aucun point placé sur ce plan dans l\'app.';
    else if (!list.some(point => point.times)) message = 'Aucun remplacement sur cet étage pour la période et les filtres choisis.';
    $('plan-summary').textContent = message;
}

const TOTAL_COLUMNS = ['Points', 'Lumières', 'Remplacements', 'Ampoules'];

// Tablas de totales del piso (como « Inventaire par étage » en la app). Cada fila: { cells, kind, category }
// kind: '' fila simple · 'group' categoría con su subtotal · 'sub' descripción dentro de la categoría · 'total'
function totalTables(list) {
    const totals = P.floorTotals(list);
    const numbers = row => [row.points, row.lights, row.times, row.bulbs];
    const totalRow = { cells: ['Total', ...numbers(totals.total)], kind: 'total' };
    return [
        {
            title: 'Par catégorie',
            columns: ['Catégorie', ...TOTAL_COLUMNS],
            rows: [...totals.categories.map(c => ({ cells: [c.name, ...numbers(c)], kind: '', category: c.name })), totalRow]
        },
        {
            title: 'Par description',
            columns: ['Description', ...TOTAL_COLUMNS],
            rows: [
                ...totals.categories.flatMap(c => [
                    { cells: [c.name, ...numbers(c)], kind: 'group', category: c.name },
                    ...c.descriptions.map(d => ({ cells: [d.name, ...numbers(d)], kind: 'sub' }))
                ]),
                totalRow
            ]
        }
    ];
}

// Tabla de totales: la primera columna es el nombre, las demás son cifras
function tableElement(table) {
    const element = el('table', 'data-table plan-totals');
    const head = el('tr', '');
    table.columns.forEach((column, index) => {
        const th = el('th', index >= 1 ? 'num' : '', column);
        th.scope = 'col';
        head.append(th);
    });
    const body = el('tbody', '');
    table.rows.forEach(row => {
        const tr = el('tr', row.kind ? `row-${row.kind}` : '');
        row.cells.forEach((value, index) => {
            if (index >= 1) {
                tr.append(el('td', 'num', fmt(value)));
                return;
            }
            const cell = el(index === 0 ? 'th' : 'td', '');
            if (index === 0) cell.scope = 'row';
            if (index === 0 && row.category) {
                const dot = el('span', 'legend-dot');
                dot.style.setProperty('--marker-color', categoryColor(row.category, Boolean(context().dark)));
                dot.setAttribute('aria-hidden', 'true');
                cell.append(dot);
            }
            cell.append(String(value));
            tr.append(cell);
        });
        body.append(tr);
    });
    element.append(el('thead', '', head), body);
    return el('div', 'table-scroll', element);
}

// Solo los puntos con reemplazos en el período y con los filtros (como en el plano)
function renderTop(all) {
    const list = all.filter(point => point.times);
    const card = $('plan-top-card');
    card.hidden = list.length === 0;
    if (!list.length) return;
    $('plan-top').replaceChildren(...totalTables(list).flatMap(table => [el('h4', 'plan-table-title', table.title), tableElement(table)]));
}

function fillFloors(floors) {
    const select = $('plan-floor');
    const options = floors.map(plan => new Option(plan.label, plan.floor));
    select.replaceChildren(...options);
    select.value = floor;
}

// Líneas que la pestaña muestra: reemplazos en un punto del plano, en el período y con la categoría y el
// artículo elegidos (de todos los pisos; cada plano toma los suyos). Un período que ya no existe vuelve al de
// por defecto.
function planSelection(ctx) {
    const base = P.planRecords(ctx.allRecords, ctx.points || []);
    const periods = D.periodOptions(base);
    if (!periods.some(option => option.value === planFilters.period)) planFilters.period = D.defaultPeriod(base);
    const range = D.periodRange(planFilters.period, base);
    const inPeriod = range ? base.filter(record => D.inRange(record, range)) : [];
    const records = D.applyFilters(inPeriod, { categorie: planFilters.categorie, article: planFilters.article });
    return { base, periods, range, inPeriod, records };
}

function floorOptions(selection) {
    const onFloor = selection.inPeriod.filter(record => record.planFloor === floor);
    return {
        categories: D.filterOptions(onFloor).categorie,
        articles: D.articleOptions(onFloor, planFilters.categorie)
    };
}

// Si la categoría o el artículo elegidos no están en este piso, vuelven a « Toutes » / « Tous »
function fitFiltersToFloor(selection) {
    const { categories } = floorOptions(selection);
    let changed = false;
    if (planFilters.categorie && !categories.includes(planFilters.categorie)) {
        planFilters.categorie = '';
        changed = true;
    }
    const { articles } = floorOptions(selection);
    if (planFilters.article && !articles.some(item => item.value === planFilters.article)) {
        planFilters.article = '';
        changed = true;
    }
    return changed;
}

function fillSelectOptions(select, options, value) {
    const placeholder = select.options[0] && select.options[0].value === '' ? select.options[0].cloneNode(true) : null;
    select.replaceChildren(...(placeholder ? [placeholder] : []), ...options.map(option => new Option(option.label, option.value)));
    select.value = options.some(option => option.value === value) ? value : (placeholder ? '' : (options[0]?.value || ''));
}

function fillPlanFilters(selection) {
    fillSelectOptions($('plan-period'), selection.periods, planFilters.period);
    const { categories, articles } = floorOptions(selection);
    fillSelectOptions($('plan-categorie'), categories.map(value => ({ value, label: value })), planFilters.categorie);
    fillSelectOptions($('plan-article'), articles, planFilters.article);
    $('plan-reset').hidden = !planFilters.categorie && !planFilters.article && planFilters.period === D.defaultPeriod(selection.base);
}

// Período y filtros de la pestaña en palabras (subtítulo de cada plano en el archivo exportado)
function planFilterText(selection) {
    const article = planFilters.article
        ? (D.filterOptions(selection.base).article.find(item => item.value === planFilters.article) || {}).label || planFilters.article
        : '';
    return [D.rangeLabel(selection.range), planFilters.categorie, article].filter(Boolean).join(' · ');
}

export async function refreshPlanView() {
    if (currentView() !== 'plans') return;
    const token = ++renderToken;
    const ctx = context();
    const reason = unavailableReason(ctx);
    if (reason) {
        status(reason);
        $('plan-floor').replaceChildren();
        hideFloor();
        return;
    }
    if (!plans) status('Chargement de la liste des plans…');
    const list = await loadPlans();
    if (token !== renderToken) return;
    if (!list) {
        status(`Plans indisponibles (${plansError}).`);
        hideFloor();
        return;
    }
    const floors = P.planFloors(list);
    if (!floors.length) {
        status('Aucun plan dans le dossier des plans sur Google Drive.');
        hideFloor();
        return;
    }
    const points = ctx.points || [];
    let selection = planSelection(ctx);
    // Sin piso elegido: el que tiene más puntos cambiados con estos filtros
    if (!chosenByUser || !floors.some(plan => plan.floor === floor)) floor = P.defaultFloor(floors, points, P.pointStats(selection.records));
    fillFloors(floors);
    // Catégorie y Article: solo lo que hay en el plano de ese piso en el período (si lo elegido no está, « Toutes »)
    if (fitFiltersToFloor(selection)) selection = planSelection(ctx);
    fillPlanFilters(selection);
    lastRecords = selection.records;
    const stats = P.pointStats(selection.records);
    const plan = floors.find(item => item.floor === floor);
    const rotation = rotationFor(plan.etage);
    currentList = P.floorPoints(points, plan.etage, stats);
    renderSummary(currentList);
    // El plano es siempre un dibujo en blanco: los puntos llevan los colores del tema claro, también en oscuro
    renderLegend(currentList, false);
    renderTop(currentList);

    const drawKey = `${plan.id}|${plan.updated || ''}|${rotation}`;
    if (drawn !== drawKey) {
        status(`Chargement du plan de l'${plan.label.toLowerCase()}…`);
        $('plan-card').hidden = true;
        try {
            const bitmap = await planBitmap(plan);
            if (token !== renderToken) return;
            drawPlan($('plan-canvas'), bitmap, rotation);
            $('plan-canvas').setAttribute('aria-label', `Plan de l'${plan.label.toLowerCase()}`);
            drawn = drawKey;
            setZoom(1);
        } catch (error) {
            if (token !== renderToken) return;
            status(`Plan indisponible (${error.message}).`);
            return;
        }
    }
    status(points.length ? '' : 'Aucun point reçu de la feuille : placez les points dans l\'app (Plan de l\'étage).');
    $('plan-card').hidden = false;
    renderMarkers(currentList, rotation, false);
    if (!currentList.some(point => point.point === selected && point.times)) selected = '';
    showDetail(selected);
}

// ---------- Zoom y desplazamiento ----------

// Cambia el zoom; el punto bajo el ratón (o el centro, con los botones) queda en su sitio
function setZoom(value, anchor = null) {
    const viewport = $('plan-viewport');
    const sheet = $('plan-sheet');
    const next = Math.min(ZOOM_MAX, Math.max(1, value));
    const box = viewport.getBoundingClientRect();
    const ax = anchor ? anchor.x - box.left : viewport.clientWidth / 2;
    const ay = anchor ? anchor.y - box.top : viewport.clientHeight / 2;
    const fx = (viewport.scrollLeft + ax) / (sheet.offsetWidth || 1);
    const fy = (viewport.scrollTop + ay) / (sheet.offsetHeight || 1);
    zoom = next;
    sheet.style.width = `${zoom * 100}%`;
    viewport.classList.toggle('zoomed', zoom > 1);
    viewport.scrollLeft = fx * sheet.offsetWidth - ax;
    viewport.scrollTop = fy * sheet.offsetHeight - ay;
    placeDetail();
    $('plan-zoom-out').disabled = zoom <= 1;
    $('plan-zoom-fit').disabled = zoom <= 1;
    $('plan-zoom-in').disabled = zoom >= ZOOM_MAX;
    const touch = window.matchMedia('(pointer: coarse)').matches;
    // Aviso sobre el plano: tocar un punto abre su ficha; luego, cómo hacer zoom o desplazar el plano
    const move = zoom > 1
        ? (touch ? 'glissez le doigt pour déplacer le plan' : 'faites glisser le plan pour le déplacer')
        : (touch ? 'écartez deux doigts pour zoomer' : 'Ctrl + molette ou double-clic pour zoomer');
    $('plan-hint').replaceChildren(
        icon('touch_app'),
        el('strong', '', touch ? 'Touchez un point pour voir sa fiche' : 'Cliquez sur un point pour voir sa fiche'),
        el('span', 'plan-hint-more', ` · ${move}`)
    );
}

// Zoom y desplazamiento del plano:
// - ratón: Ctrl + rueda (o pellizco en el trackpad) y doble clic (Maj + doble clic aleja); con el plano
//   ampliado, la mano para arrastrarlo;
// - teléfono: dos dedos para ampliar; un dedo desplaza el plano ampliado (o la página).
function bindDrag() {
    const viewport = $('plan-viewport');
    viewport.addEventListener('wheel', (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        setZoom(zoom * Math.exp(-event.deltaY * 0.01), { x: event.clientX, y: event.clientY });
    }, { passive: false });
    viewport.addEventListener('dblclick', (event) => {
        if (event.target.closest('.plan-marker')) return;
        event.preventDefault();
        setZoom(event.shiftKey ? zoom / ZOOM_STEP : zoom * ZOOM_STEP, { x: event.clientX, y: event.clientY });
    });

    let drag = null;
    viewport.addEventListener('pointerdown', (event) => {
        dragMoved = false;
        if (event.pointerType !== 'mouse' || event.button !== 0 || zoom <= 1 || event.target.closest('.plan-marker')) return;
        drag = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
        viewport.classList.add('dragging');
        viewport.setPointerCapture(event.pointerId);
    });
    viewport.addEventListener('pointermove', (event) => {
        if (!drag) return;
        if (Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) > 4) dragMoved = true;
        viewport.scrollLeft = drag.left - (event.clientX - drag.x);
        viewport.scrollTop = drag.top - (event.clientY - drag.y);
    });
    const end = () => {
        drag = null;
        viewport.classList.remove('dragging');
    };
    viewport.addEventListener('pointerup', end);
    viewport.addEventListener('pointercancel', end);

    // Dos dedos: la distancia entre ellos da el zoom, alrededor del punto medio
    let pinch = null;
    const spread = touches => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const middle = touches => ({ x: (touches[0].clientX + touches[1].clientX) / 2, y: (touches[0].clientY + touches[1].clientY) / 2 });
    viewport.addEventListener('touchstart', (event) => {
        if (event.touches.length === 2) pinch = { distance: spread(event.touches) || 1, zoom };
    }, { passive: true });
    viewport.addEventListener('touchmove', (event) => {
        if (!pinch || event.touches.length !== 2) return;
        event.preventDefault();
        setZoom(pinch.zoom * (spread(event.touches) / pinch.distance), middle(event.touches));
    }, { passive: false });
    viewport.addEventListener('touchend', (event) => {
        if (event.touches.length < 2) pinch = null;
    });
}

// ---------- Archivo exportado ----------

function drawMarkers(ctx, list, rotation, dark, width, height) {
    const radius = Math.max(10, Math.round(width * 0.011));
    // Solo los puntos con reemplazos; los más cambiados se dibujan encima
    list.filter(point => point.times).reverse().forEach(point => {
        const position = P.markerPosition(point, rotation);
        const x = (position.left / 100) * width;
        const y = (position.top / 100) * height;
        ctx.beginPath();
        const text = fmt(point.times);
        ctx.font = `700 ${Math.round(radius * 1.05)}px Outfit, system-ui, sans-serif`;
        const w = Math.max(radius * 2, ctx.measureText(text).width + radius * 0.9);
        const left = x - w / 2;
        ctx.moveTo(left + radius, y - radius);
        ctx.arcTo(left + w, y - radius, left + w, y + radius, radius);
        ctx.arcTo(left + w, y + radius, left, y + radius, radius);
        ctx.arcTo(left, y + radius, left, y - radius, radius);
        ctx.arcTo(left, y - radius, left + w, y - radius, radius);
        ctx.closePath();
        ctx.fillStyle = categoryColor(point.categorie, dark);
        ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
        ctx.shadowBlur = 3;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x, y + 1);
    });
}

// Tarjetas para el archivo HTML: un plano por piso con puntos cambiados en la selección, con sus puntos
// marcados y la tabla de esos puntos. onProgress(hecho, total). Sin acceso a los planos: { cards: [], reason }.
export async function exportPlanCards(onProgress = () => {}) {
    const ctx = context();
    const reason = unavailableReason(ctx);
    if (reason) return { cards: [], reason };
    const list = await loadPlans();
    if (!list) return { cards: [], reason: plansError };
    const points = ctx.points || [];
    // Con los filtros de la pestaña (período, categoría, artículo), un plano por piso con puntos cambiados
    const selection = planSelection(ctx);
    const stats = P.pointStats(selection.records);
    const filterText = planFilterText(selection);
    const floors = P.planFloors(list)
        .map(plan => ({ plan, items: P.floorPoints(points, plan.etage, stats) }))
        .filter(({ items }) => items.some(point => point.times));
    const cards = [];
    for (const [index, { plan, items }] of floors.entries()) {
        onProgress(index, floors.length);
        try {
            const rotation = rotationFor(plan.etage);
            const canvas = document.createElement('canvas');
            const draw = drawPlan(canvas, await planBitmap(plan), rotation, EXPORT_WIDTH);
            drawMarkers(draw, items, rotation, false, canvas.width, canvas.height);
            const summary = P.floorSummary(items);
            cards.push({
                title: plan.label,
                sub: `${filterText} · informations disponibles pour les remplacements faits depuis décembre 2026 · le chiffre sur chaque point = nombre de remplacements`,
                image: canvas.toDataURL('image/jpeg', 0.85),
                alt: `Plan de l'${plan.label.toLowerCase()} avec ${summary.replaced} points remplacés`,
                wide: true,
                tables: totalTables(items.filter(point => point.times)).map(table => ({
                    title: table.title,
                    columns: table.columns,
                    rows: table.rows.map(row => ({ cells: row.cells, kind: row.kind }))
                }))
            });
        } catch (error) {
            console.warn(`Plan ${plan.label} non exporté :`, error);
        }
    }
    onProgress(floors.length, floors.length);
    return { cards, reason: '' };
}
