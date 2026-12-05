// js/plan.js — Plano interactivo de un piso: ver los puntos, colocarlos y abrir su ficha
import * as store from './store.js';
import * as ui from './ui.js';
import * as api from './api.js';
import * as points from './points.js';
import { escapeHtml, getCategoryColor, normalizeZone, normalizePointNumber, pointCode, pointFloor, zonesForEtage, pointNumbersForZone, pointHistory, isPointActive, isPointPlaced, planPosition, planForEtage } from './utils.js';

const PLANS_KEY = 'lightman_plans';
const PLAN_ETAGE_KEY = 'lightman_plan_etage';
// Los planos ya convertidos se guardan aquí para verlos sin conexión (el service worker no borra esta caché)
const PLAN_CACHE = 'lightman-plans';
const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
// Ancho de la imagen hecha a partir de un PDF: nítida con zoom, liviana para el teléfono
const PDF_RENDER_WIDTH = 2400;
const ZOOM_LEVELS = [1, 1.5, 2, 3, 4];

const $ = (id) => document.getElementById(id);
const els = {
    card: $('plan-card'),
    etage: $('plan-etage'),
    zoomIn: $('plan-zoom-in'),
    zoomOut: $('plan-zoom-out'),
    place: $('plan-place-btn'),
    placeText: $('plan-place-text'),
    status: $('plan-status'),
    viewport: $('plan-viewport'),
    canvas: $('plan-canvas'),
    image: $('plan-image'),
    markers: $('plan-markers'),
    panel: $('plan-panel')
};

let plans = readPlans();
let plansFetched = false;
let currentPlan = null;
let imageUrl = '';
let zoomIndex = 0;
// null; { type: 'new' } para colocar un punto; { type: 'move', code } para mover uno
let mode = null;
let pendingPosition = null;
let selectedCode = '';
let statusNote = '';

function readPlans() {
    const value = store.readJson(PLANS_KEY, []);
    return Array.isArray(value) ? value : [];
}

function remember(key, value) {
    try { localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value)); } catch { /* sin espacio: se pide de nuevo */ }
}

function setStatus(text) {
    statusNote = text;
    if (els.status) els.status.textContent = text;
}

// ---------- Lista de planos ----------

function fillPlanSelect() {
    if (!els.etage) return;
    const previous = els.etage.value || (() => { try { return localStorage.getItem(PLAN_ETAGE_KEY) || ''; } catch { return ''; } })();
    const sorted = [...plans].sort((a, b) => String(a.etage).localeCompare(String(b.etage), 'fr', { numeric: true }));
    els.etage.replaceChildren(
        new Option(sorted.length ? 'Choisissez un plan' : 'Aucun plan', ''),
        ...sorted.map(plan => new Option(`Étage ${plan.etage}`, plan.etage))
    );
    const keep = sorted.find(plan => plan.etage === previous) || (sorted.length === 1 ? sorted[0] : null);
    els.etage.value = keep ? keep.etage : '';
}

async function loadPlanList() {
    if (!store.apiUrl) {
        setStatus('Configurez Google Sheets pour afficher les plans.');
        return;
    }
    if (plansFetched || !navigator.onLine) return;
    try {
        plans = await api.fetchPlans();
        plansFetched = true;
        remember(PLANS_KEY, plans);
    } catch (error) {
        // Se reintenta la próxima vez que se abra la pestaña; mientras, se dice por qué no hay planos
        console.error('Plans Error:', error);
        setStatus(planListError(error.message));
        return;
    }
    fillPlanSelect();
    if (!plans.length) {
        setStatus('Aucun plan : ajoutez un PDF ou une image nommée « Étage 9 » dans le dossier Lightman › Plans de Google Drive.');
    }
}

function planListError(message) {
    if (/Action inconnue/.test(message)) return 'Le script Google Sheets doit être mis à jour pour afficher les plans.';
    if (/autori|permission|DriveApp|drive\.readonly/i.test(message)) {
        return "Autorisez l'accès à Google Drive : dans Apps Script, exécutez une fois la fonction listPlans et acceptez les permissions.";
    }
    return `Plans indisponibles : ${message}`;
}

// ---------- Imagen del plano ----------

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

// Primera página del PDF como imagen PNG
async function renderPdf(bytes) {
    await loadScript(PDFJS_URL);
    const pdfjs = window.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    const pdf = await pdfjs.getDocument({ data: bytes }).promise;
    try {
        const page = await pdf.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(4, PDF_RENDER_WIDTH / base.width) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const context = canvas.getContext('2d');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: context, viewport }).promise;
        return await new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Conversion du plan impossible'))), 'image/png'));
    } finally {
        pdf.destroy();
    }
}

function cacheKey(plan) {
    return `https://lightman.invalid/plans/${encodeURIComponent(plan.id)}?v=${encodeURIComponent(plan.updated || '')}`;
}

async function openCache() {
    try {
        return 'caches' in window ? await caches.open(PLAN_CACHE) : null;
    } catch {
        return null;
    }
}

// El plano guardado en el teléfono; si cambió en Drive (otra fecha) o no está, se descarga y se guarda
async function planBlob(plan) {
    const cache = await openCache();
    const key = cacheKey(plan);
    if (cache) {
        const hit = await cache.match(key);
        if (hit) return hit.blob();
    }
    if (!navigator.onLine) throw new Error('Ce plan n\'est pas encore enregistré sur l\'appareil : ouvrez-le une fois avec du réseau.');
    const file = await api.fetchPlanFile(plan.id);
    const bytes = base64ToBytes(file.data);
    const blob = file.mimeType === 'application/pdf' ? await renderPdf(bytes) : new Blob([bytes], { type: file.mimeType });
    if (cache) {
        try {
            const prefix = `https://lightman.invalid/plans/${encodeURIComponent(plan.id)}?`;
            const old = (await cache.keys()).filter(request => request.url.startsWith(prefix) && request.url !== key);
            await Promise.all(old.map(request => cache.delete(request)));
            await cache.put(key, new Response(blob, { headers: { 'Content-Type': blob.type || 'image/png' } }));
        } catch (error) {
            console.warn('Plan non enregistré sur l\'appareil :', error);
        }
    }
    return blob;
}

async function showPlan(etage) {
    const plan = planForEtage(plans, etage);
    cancelMode();
    selectedCode = '';
    hidePanel();
    currentPlan = plan;
    els.place?.classList.toggle('hidden-field', !plan);
    if (!plan) {
        els.viewport?.classList.add('hidden-field');
        if (plans.length) setStatus('');
        return;
    }
    remember(PLAN_ETAGE_KEY, plan.etage);
    setStatus('Chargement du plan…');
    try {
        const blob = await planBlob(plan);
        if (currentPlan !== plan) return;
        if (imageUrl) URL.revokeObjectURL(imageUrl);
        imageUrl = URL.createObjectURL(blob);
        els.image.src = imageUrl;
        await els.image.decode().catch(() => {});
        els.viewport?.classList.remove('hidden-field');
        applyZoom();
        renderPlanMarkers();
        updateIdleStatus();
    } catch (error) {
        console.error('Plan Error:', error);
        els.viewport?.classList.add('hidden-field');
        setStatus(`Plan indisponible : ${error.message}`);
    }
}

// ---------- Puntos sobre el plano ----------

function planPoints() {
    if (!currentPlan) return [];
    const floor = pointFloor(currentPlan.etage);
    return store.getPoints().filter(point => pointFloor(point.etage) === floor);
}

function updateIdleStatus() {
    if (!currentPlan || mode) return;
    const all = planPoints();
    const placed = all.filter(isPointPlaced).length;
    const missing = all.length - placed;
    const parts = [`${placed} point${placed > 1 ? 's' : ''} placé${placed > 1 ? 's' : ''} sur ce plan`];
    if (missing > 0) parts.push(`${missing} de l'étage pas encore placé${missing > 1 ? 's' : ''}`);
    setStatus(`${parts.join(' · ')}. Touchez un point pour voir sa fiche.`);
}

export function renderPlanMarkers() {
    if (!els.markers || !currentPlan) return;
    const markers = planPoints().filter(isPointPlaced).map(point => {
        const classes = ['plan-marker', point.point === selectedCode ? 'selected' : '', isPointActive(point) ? '' : 'inactive', point.isPending ? 'pending' : ''].filter(Boolean).join(' ');
        const label = point.num_point || '•';
        const title = [point.point, point.emplacement].filter(Boolean).join(' · ');
        return `<button type="button" class="${classes}" style="left: ${point.x}%; top: ${point.y}%; --marker-color: ${getCategoryColor(point.categorie)};" data-code="${escapeHtml(point.point)}" title="${escapeHtml(title)}" aria-label="Point ${escapeHtml(title)}">${escapeHtml(label)}</button>`;
    });
    if (pendingPosition) {
        markers.push(`<span class="plan-marker new" style="left: ${pendingPosition.x}%; top: ${pendingPosition.y}%;" aria-hidden="true">+</span>`);
    }
    els.markers.innerHTML = markers.join('');
    if (selectedCode && !els.panel?.classList.contains('hidden-field') && els.panel?.dataset.view === 'detail') {
        showDetail(selectedCode, false);
    }
    if (!mode) updateIdleStatus();
}

// ---------- Panel: ficha del punto ----------

function hidePanel() {
    if (!els.panel) return;
    els.panel.classList.add('hidden-field');
    els.panel.innerHTML = '';
    els.panel.dataset.view = '';
}

function showDetail(code, scroll = true) {
    const point = store.findPoint(code);
    if (!point || !els.panel) return hidePanel();
    selectedCode = point.point;
    const history = pointHistory(store.getAllRecords(), point.point);
    const article = point.description || point.id_item;
    const badges = [
        point.isPending ? '<span class="point-badge pending">En attente d\'envoi</span>' : '',
        isPointActive(point) ? '' : '<span class="point-badge inactive">Inactif</span>'
    ].join('');
    els.panel.dataset.view = 'detail';
    els.panel.innerHTML = `
        <div class="history-row plan-detail" style="border-left-color: ${getCategoryColor(point.categorie)};">
            <div class="hr-head">
                <div class="hr-desc"><span class="point-code">${escapeHtml(point.point)}</span>${badges}</div>
                ${point.quantite !== '' ? `<span class="hr-qty" title="Quantité">${escapeHtml(point.quantite)}</span>` : ''}
            </div>
            <ul class="hr-facts">
                ${points.fact('pin_drop', point.emplacement)}
                ${points.fact('local_offer', [point.categorie, article].filter(Boolean).join(' · '))}
                ${points.fact('history', points.historySummary(history))}
            </ul>
            ${point.note ? `<p class="hr-note"><span aria-hidden="true" class="material-symbols-rounded">notes</span><span>${escapeHtml(point.note)}</span></p>` : ''}
            <h3 class="point-detail-title">Historique des remplacements</h3>
            ${points.historyHtml(history)}
            <div class="plan-actions">
                <button type="button" class="btn-secondary" data-plan-action="edit"><span aria-hidden="true" class="material-symbols-rounded">edit</span> Modifier</button>
                <button type="button" class="btn-secondary" data-plan-action="move"><span aria-hidden="true" class="material-symbols-rounded">open_with</span> Déplacer</button>
                <button type="button" class="btn-secondary" data-plan-action="unplace"><span aria-hidden="true" class="material-symbols-rounded">location_off</span> Retirer du plan</button>
                <button type="button" class="btn-secondary" data-plan-action="close"><span aria-hidden="true" class="material-symbols-rounded">close</span> Fermer</button>
            </div>
        </div>`;
    els.panel.classList.remove('hidden-field');
    renderMarkerSelection();
    if (scroll) els.panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderMarkerSelection() {
    els.markers?.querySelectorAll('.plan-marker[data-code]').forEach(marker => {
        marker.classList.toggle('selected', marker.dataset.code === selectedCode);
    });
}

// ---------- Panel: punto nuevo en el lugar tocado ----------

function etageOfPlan() {
    const floor = pointFloor(currentPlan.etage);
    const known = (store.appOptions.etage || []).map(e => String(e).trim()).find(e => pointFloor(e) === floor);
    return known || currentPlan.etage;
}

function fillList(id, values) {
    const list = $(id);
    if (list) list.replaceChildren(...values.map(value => new Option(value, value)));
}

function showNewPointForm() {
    if (!els.panel) return;
    const etage = etageOfPlan();
    els.panel.dataset.view = 'new';
    els.panel.innerHTML = `
        <form id="plan-new-form" class="plan-new" novalidate>
            <h3 class="point-detail-title">Point placé ici — étage ${escapeHtml(etage)}</h3>
            <p class="help-text" style="margin-top: 0;">Indiquez la zone et le numéro. Un point déjà enregistré sera placé ici ; sinon il sera créé.</p>
            <div class="form-group point-fields">
                <div class="point-field">
                    <label for="plan-zone">Zone</label>
                    <input type="text" id="plan-zone" list="plan-zones-list" placeholder="Z24" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="plan-code-hint">
                    <datalist id="plan-zones-list"></datalist>
                </div>
                <div class="point-field">
                    <label for="plan-num">N° point</label>
                    <input type="text" id="plan-num" list="plan-nums-list" placeholder="05" inputmode="numeric" autocomplete="off" spellcheck="false" aria-describedby="plan-code-hint">
                    <datalist id="plan-nums-list"></datalist>
                </div>
            </div>
            <p id="plan-code-hint" class="point-hint" aria-live="polite"></p>
            <div class="form-group" id="plan-emplacement-group">
                <label for="plan-emplacement">Emplacement (recommandé)</label>
                <input type="text" id="plan-emplacement" placeholder="Ex. : couloir devant le 2107" autocomplete="off">
            </div>
            <div class="plan-actions">
                <button type="submit" class="btn-primary"><span aria-hidden="true" class="material-symbols-rounded">add_location</span> Placer ici</button>
                <button type="button" class="btn-secondary" data-plan-action="cancel"><span aria-hidden="true" class="material-symbols-rounded">close</span> Annuler</button>
            </div>
        </form>`;
    els.panel.classList.remove('hidden-field');
    const zone = $('plan-zone');
    const num = $('plan-num');
    const located = () => [...store.getAllRecords(), ...store.getPoints()];
    const refresh = () => {
        fillList('plan-zones-list', zonesForEtage(located(), etage));
        fillList('plan-nums-list', pointNumbersForZone(located(), etage, zone.value));
        const code = pointCode(etage, zone.value, num.value);
        const existing = code ? store.findPoint(code) : null;
        const hint = $('plan-code-hint');
        hint.classList.remove('is-code', 'field-warning');
        if (!code) {
            hint.textContent = '';
        } else if (existing && isPointPlaced(existing)) {
            hint.textContent = `${code} est déjà placé : il sera déplacé ici.`;
            hint.classList.add('field-warning');
        } else if (existing) {
            hint.textContent = `${code}${existing.emplacement ? ` · ${existing.emplacement}` : ''} — point existant`;
            hint.classList.add('is-code');
        } else {
            hint.textContent = `Nouveau point : ${code}`;
            hint.classList.add('is-code');
        }
        $('plan-emplacement-group')?.classList.toggle('hidden-field', Boolean(existing));
    };
    zone.addEventListener('input', refresh);
    zone.addEventListener('change', () => { zone.value = normalizeZone(zone.value); refresh(); });
    num.addEventListener('input', refresh);
    num.addEventListener('change', () => { num.value = normalizePointNumber(num.value); refresh(); });
    $('plan-new-form').addEventListener('submit', (event) => {
        event.preventDefault();
        placeNewPoint(etage, zone.value, num.value, $('plan-emplacement')?.value);
    });
    refresh();
    zone.focus({ preventScroll: true });
    els.panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function placeNewPoint(etage, zoneValue, numValue, emplacementValue) {
    const zone = normalizeZone(zoneValue);
    const num = normalizePointNumber(numValue);
    const code = pointCode(etage, zone, num);
    if (!code || !pendingPosition) {
        ui.showToast('Indiquez la zone et le numéro du point.', 'warning');
        return;
    }
    const existing = store.findPoint(code);
    const point = existing
        ? { ...existing, ...pendingPosition }
        : { point: code, etage, zone, num_point: num, emplacement: String(emplacementValue ?? '').trim(), categorie: '', id_item: '', description: '', quantite: '', actif: 'Oui', note: '', ...pendingPosition };
    store.savePoint(point);
    ui.showToast(existing ? `Point ${code} placé sur le plan.` : `Point ${code} créé et placé sur le plan.`, 'success');
    if (navigator.vibrate) navigator.vibrate([120]);
    finishPlacement(code);
}

function finishPlacement(code) {
    mode = null;
    pendingPosition = null;
    updatePlaceButton();
    els.canvas?.classList.remove('placing');
    points.renderPointsList();
    renderPlanMarkers();
    showDetail(code);
}

// ---------- Modos: colocar, mover ----------

function updatePlaceButton() {
    if (!els.place) return;
    const active = Boolean(mode);
    els.place.setAttribute('aria-pressed', String(active));
    els.place.classList.toggle('active', active);
    if (els.placeText) els.placeText.textContent = active ? 'Annuler le placement' : 'Placer un point';
}

function cancelMode() {
    mode = null;
    pendingPosition = null;
    els.canvas?.classList.remove('placing');
    updatePlaceButton();
    if (els.panel?.dataset.view === 'new') hidePanel();
    renderPlanMarkers();
}

function startMode(nextMode) {
    mode = nextMode;
    pendingPosition = null;
    els.canvas?.classList.add('placing');
    updatePlaceButton();
    if (mode.type === 'new') {
        hidePanel();
        selectedCode = '';
        setStatus('Touchez le plan à l\'endroit du point. Utilisez le zoom pour plus de précision.');
    } else {
        setStatus(`Touchez le nouvel emplacement de ${mode.code} sur le plan.`);
    }
    renderPlanMarkers();
}

function onCanvasClick(event) {
    const marker = event.target.closest('.plan-marker[data-code]');
    if (!mode) {
        if (marker) showDetail(marker.dataset.code);
        return;
    }
    const position = planPosition(event.clientX, event.clientY, els.image.getBoundingClientRect());
    if (!position) return;
    if (mode.type === 'move') {
        const point = store.findPoint(mode.code);
        if (point) {
            store.savePoint({ ...point, ...position });
            ui.showToast(`Point ${point.point} déplacé.`, 'success');
            finishPlacement(point.point);
        }
        return;
    }
    pendingPosition = position;
    renderPlanMarkers();
    if (els.panel?.dataset.view !== 'new') showNewPointForm();
}

async function onPanelClick(event) {
    const button = event.target.closest('[data-plan-action]');
    if (!button) return;
    const action = button.dataset.planAction;
    if (action === 'close') {
        selectedCode = '';
        hidePanel();
        renderMarkerSelection();
    } else if (action === 'cancel') {
        cancelMode();
        updateIdleStatus();
    } else if (action === 'edit') {
        points.editPoint(selectedCode);
    } else if (action === 'move') {
        startMode({ type: 'move', code: selectedCode });
    } else if (action === 'unplace') {
        const point = store.findPoint(selectedCode);
        if (!point) return;
        const ok = await ui.showConfirm(`Retirer ${point.point} du plan ? Le point et son historique sont conservés.`);
        if (!ok) return;
        store.savePoint({ ...point, x: '', y: '' });
        selectedCode = '';
        hidePanel();
        points.renderPointsList();
        renderPlanMarkers();
    }
}

// ---------- Zoom ----------

function applyZoom(previous) {
    if (!els.canvas || !els.viewport) return;
    const viewport = els.viewport;
    // Se conserva el centro de lo que se estaba viendo
    const centerX = previous ? (viewport.scrollLeft + viewport.clientWidth / 2) / previous : 0;
    const centerY = previous ? (viewport.scrollTop + viewport.clientHeight / 2) / previous : 0;
    const zoom = ZOOM_LEVELS[zoomIndex];
    els.canvas.style.width = `${zoom * 100}%`;
    if (previous) {
        viewport.scrollLeft = centerX * zoom - viewport.clientWidth / 2;
        viewport.scrollTop = centerY * zoom - viewport.clientHeight / 2;
    }
    if (els.zoomOut) els.zoomOut.disabled = zoomIndex === 0;
    if (els.zoomIn) els.zoomIn.disabled = zoomIndex === ZOOM_LEVELS.length - 1;
}

function changeZoom(step) {
    const previous = ZOOM_LEVELS[zoomIndex];
    zoomIndex = Math.min(ZOOM_LEVELS.length - 1, Math.max(0, zoomIndex + step));
    applyZoom(previous);
}

// ---------- Inicio ----------

// Al abrir la pestaña Points: lista de planos (una vez por sesión con red) y el último plano visto
export async function openPlanView() {
    if (!els.card) return;
    fillPlanSelect();
    await loadPlanList();
    const etage = els.etage ? els.etage.value : '';
    if (etage && (!currentPlan || currentPlan.etage !== etage)) {
        await showPlan(etage);
    } else if (!etage && !statusNote) {
        setStatus(plans.length ? 'Choisissez un étage pour afficher son plan.' : '');
    }
}

export function initPlan() {
    if (!els.card) return;
    fillPlanSelect();
    els.etage?.addEventListener('change', () => showPlan(els.etage.value));
    els.zoomIn?.addEventListener('click', () => changeZoom(1));
    els.zoomOut?.addEventListener('click', () => changeZoom(-1));
    els.place?.addEventListener('click', () => {
        if (mode) {
            cancelMode();
            updateIdleStatus();
        } else {
            startMode({ type: 'new' });
        }
    });
    els.canvas?.addEventListener('click', onCanvasClick);
    els.panel?.addEventListener('click', onPanelClick);
    applyZoom();
}
