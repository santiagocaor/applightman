// js/plan.js — Plano interactivo de un piso: ver los puntos, colocarlos y abrir su ficha
import * as store from './store.js';
import * as ui from './ui.js';
import * as api from './api.js';
import * as points from './points.js';
import { openSection } from './accordion.js';
import { escapeHtml, pointCategoryColor, normalizeZone, normalizePointNumber, pointCode, pointFloor, zonesForEtage, pointNumbersForZone, nextPointNumber, zoneArticleTemplate, pointHistory, isPointActive, isPointPlaced, planPosition, planForEtage, nudgePosition, planCoordinate, normalizeRotation, rotateFraction, planScreenSize, alignmentGuides, equalSpacingGuides, pointReplacementCounts, parseRecordDate, toDateOnly } from './utils.js';

const PLANS_KEY = 'lightman_plans';
const PLAN_ETAGE_KEY = 'lightman_plan_etage';
// Todo punto con al menos un reemplazo registrado late siempre en el plano, sin importar cuándo fue.
// El ojo de la leyenda filtra: solo los puntos remplazados, o todos (se recuerda en el aparato).
const PLAN_ONLY_REPLACED_KEY = 'lightman_plan_only_replaced';
function onlyReplaced() {
    try { return localStorage.getItem(PLAN_ONLY_REPLACED_KEY) === '1'; } catch { return false; }
}
// Pannes répétées: cada punto a vigilar lleva su número de fallas (mismo período que "Points à surveiller")
const PLAN_PROBLEMS_KEY = 'lightman_plan_problems';
function problemsEnabled() {
    try { return localStorage.getItem(PLAN_PROBLEMS_KEY) !== '0'; } catch { return true; }
}
// Cuadrícula siempre visible en el plano (botón « Grille »); se recuerda en el aparato
const PLAN_GRID_KEY = 'lightman_plan_grid';
let gridOn = (() => { try { return localStorage.getItem(PLAN_GRID_KEY) === '1'; } catch { return false; } })();
// Giro del plano (botón « Pivoter »), por piso: para verlo como se está parado en el piso; se recuerda en el aparato
const PLAN_ROTATION_KEY = 'lightman_plan_rotation';
let rotation = 0;
// Los planos ya convertidos se guardan aquí para verlos sin conexión (el service worker no borra esta caché)
const PLAN_CACHE = 'lightman-plans';
const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
// Ancho de la imagen hecha a partir de un PDF: nítida con zoom, liviana para el teléfono
const PDF_RENDER_WIDTH = 4000;
// Zoom continuo (botones ×1,5 y dos dedos) entre el plano completo y 12 veces
const ZOOM_MIN = 1;
const ZOOM_MAX = 12;
const ZOOM_STEP = 1.5;

const $ = (id) => document.getElementById(id);
const els = {
    card: $('plan-card'),
    etage: $('plan-etage'),
    legend: $('plan-legend'),
    zoomIn: $('plan-zoom-in'),
    zoomOut: $('plan-zoom-out'),
    zoomFit: $('plan-zoom-fit'),
    zoomLevel: $('plan-zoom-level'),
    stage: $('plan-stage'),
    place: $('plan-place-btn'),
    placeText: $('plan-place-text'),
    status: $('plan-status'),
    viewport: $('plan-viewport'),
    canvas: $('plan-canvas'),
    rotor: $('plan-rotor'),
    image: $('plan-image'),
    markers: $('plan-markers'),
    panel: $('plan-panel'),
    unplaced: $('plan-unplaced'),
    nudge: $('plan-nudge'),
    grid: $('plan-grid'),
    loupe: $('plan-loupe'),
    loupeMap: $('plan-loupe-map'),
    loupeGrid: $('plan-loupe-grid'),
    projX: $('plan-proj-x'),
    projY: $('plan-proj-y'),
    guideX: $('plan-guide-x'),
    guideY: $('plan-guide-y'),
    gaps: $('plan-gaps'),
    gridBtn: $('plan-grid-btn'),
    rotateBtn: $('plan-rotate-btn'),
    expand: $('plan-expand-btn'),
    expandIcon: $('plan-expand-icon'),
    expandText: $('plan-expand-text'),
    sheetToggle: $('plan-sheet-toggle')
};

let plans = readPlans();
let plansFetched = false;
let currentPlan = null;
let imageUrl = '';
let zoom = 1;
let pinch = null;
let lastPinchEnd = 0;
// Mouse: arrastrar el plano para desplazarlo (la « manito » de Acrobat)
let pan = null;
let lastPanEnd = 0;
// Doble clic / doble toque: acerca donde se tocó; con zoom, vuelve al plano completo
let lastTap = null;
const TAP_ZOOM = 3;
// Computadora con mouse: al pasar sobre un punto aparece su resumen (en vez del title del navegador)
const HOVER_TIPS = typeof window !== 'undefined' && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
// null; { type: 'new' } para colocar un punto; { type: 'move', code } para mover uno
let mode = null;
let pendingPosition = null;
let selectedCode = '';
let statusNote = '';
// Ubicar en serie: tras validar un punto se pasa solo al siguiente de « À placer »
let series = false;

function readPlans() {
    const value = store.readJson(store.scopedKey(PLANS_KEY), []);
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
        remember(store.scopedKey(PLANS_KEY), plans);
    } catch (error) {
        // Se reintenta la próxima vez que se abra la pestaña; mientras, se dice por qué no hay planos
        console.error('Plans Error:', error);
        setStatus(planListError(error.message));
        return;
    }
    fillPlanSelect();
    forgetRemovedPlans();
    // "Points à surveiller" ya sabe qué puntos se pueden ver en un plano
    points.renderProblems();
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
        const viewport = page.getViewport({ scale: Math.min(8, PDF_RENDER_WIDTH / base.width) });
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
    return `https://lightman.invalid/plans/${encodeURIComponent(plan.id)}?v=${encodeURIComponent(plan.updated || '')}&w=${PDF_RENDER_WIDTH}`;
}

async function openCache() {
    try {
        return 'caches' in window ? await caches.open(PLAN_CACHE) : null;
    } catch {
        return null;
    }
}

// Los planos borrados de Drive ya no ocupan espacio en el teléfono
async function forgetRemovedPlans() {
    const cache = await openCache();
    if (!cache) return;
    try {
        const ids = new Set(plans.map(plan => encodeURIComponent(plan.id)));
        const stale = (await cache.keys()).filter(request => {
            const match = /\/plans\/([^?]+)\?/.exec(request.url);
            return match && !ids.has(match[1]);
        });
        await Promise.all(stale.map(request => cache.delete(request)));
    } catch (error) {
        console.warn('Nettoyage des plans :', error);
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
    els.expand?.classList.toggle('hidden-field', !plan);
    els.gridBtn?.classList.toggle('hidden-field', !plan);
    els.rotateBtn?.classList.toggle('hidden-field', !plan);
    if (!plan && isExpanded()) setExpanded(false);
    if (!plan) {
        els.stage?.classList.add('hidden-field');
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
        rotation = savedRotation(plan.etage);
        applyRotation();
        els.stage?.classList.remove('hidden-field');
        setZoom(1);
        // Otro piso en pantalla completa: llena el alto como al abrirla
        autoFill = isExpanded();
        followViewport();
        renderPlanMarkers();
        updateIdleStatus();
    } catch (error) {
        console.error('Plan Error:', error);
        els.stage?.classList.add('hidden-field');
        setStatus(`Plan indisponible : ${error.message}`);
    }
}

// ---------- Puntos sobre el plano ----------

function planPoints() {
    if (!currentPlan) return [];
    const floor = pointFloor(currentPlan.etage);
    return store.getPoints().filter(point => pointFloor(point.etage) === floor);
}

// En reposo no hay texto: los puntos, la leyenda y la fila « À placer » ya lo dicen
function updateIdleStatus() {
    if (!currentPlan || mode) return;
    setStatus('');
}

// Puntos activos del piso que aún no están en el plano, en orden de código
function waitingPoints() {
    return currentPlan ? planPoints().filter(point => !isPointPlaced(point) && isPointActive(point)).sort((a, b) => a.point.localeCompare(b.point, 'fr', { numeric: true })) : [];
}

// Puntos del piso que aún no están en el plano: un toque y se colocan, o todos seguidos con « Placer en série »
function renderUnplaced() {
    if (!els.unplaced) return;
    const waiting = waitingPoints();
    els.unplaced.classList.toggle('hidden-field', waiting.length === 0);
    if (waiting.length === 0) {
        els.unplaced.innerHTML = '';
        return;
    }
    const target = mode && mode.type === 'move' ? mode.code : '';
    const seriesButton = waiting.length > 1 && !series
        ? '<button type="button" class="plan-series-btn" data-series-start><span aria-hidden="true" class="material-symbols-rounded">playlist_play</span> Placer en série</button>'
        : '';
    els.unplaced.innerHTML = `${seriesButton}<span class="plan-unplaced-title">À placer (${waiting.length}) :</span>${waiting.map(point => `<button type="button" class="plan-chip${point.point === target ? ' active' : ''}" data-place="${escapeHtml(point.point)}" title="${escapeHtml(point.emplacement || point.point)}">${escapeHtml(point.point)}</button>`).join('')}`;
}

export function renderPlanMarkers() {
    if (!els.markers || !currentPlan) return;
    const counts = pointReplacementCounts(store.getAllRecords());
    const problems = new Map(points.currentProblemPoints().map(item => [item.code, item]));
    const showProblems = problemsEnabled();
    const placed = planPoints().filter(isPointPlaced);
    // Filtro « solo remplazados »: al colocar o mover un punto se ven todos, para no encimar uno nuevo.
    // En un piso sin ningún punto remplazado no se filtra (si no, el plano quedaría vacío y sin el ojo
    // en la leyenda para volver a mostrarlos).
    const filterReplaced = onlyReplaced() && !mode && placed.some(point => counts.has(point.point.toUpperCase()));
    let hiddenCount = 0;
    const markers = placed.map(point => {
        const recent = counts.get(point.point.toUpperCase()) || 0;
        const problem = problems.get(point.point.toUpperCase());
        if (filterReplaced && !recent && point.point !== selectedCode) {
            hiddenCount++;
            return '';
        }
        // El punto que se está moviendo solo se ve en su posición en espera
        if (pendingPosition && mode && mode.type === 'move' && point.point === mode.code) return '';
        const classes = ['plan-marker', point.point === selectedCode ? 'selected' : '', isPointActive(point) ? '' : 'inactive', point.isPending ? 'pending' : '', recent ? 'recent' : '', problem && showProblems ? 'problem' : ''].filter(Boolean).join(' ');
        const label = escapeHtml(point.num_point || '•');
        const title = [point.point, point.emplacement, recent ? `remplacé ${recent > 1 ? `${recent} fois` : 'une fois'}` : ''].filter(Boolean).join(' · ');
        const badge = problem && showProblems ? ` data-failures="${problem.failures}"` : '';
        return `<button type="button" class="${classes}" style="left: ${point.x}%; top: ${point.y}%; --marker-color: ${pointCategoryColor(point.categorie)};" data-code="${escapeHtml(point.point)}"${badge}${HOVER_TIPS ? '' : ` title="${escapeHtml(title)}"`} aria-label="Point ${escapeHtml(title)}">${label}</button>`;
    });
    renderLegend(counts, placed, problems, hiddenCount);
    if (pendingPosition) {
        // En espera, el punto es una cruz fina: su centro es el lugar exacto. Al validar vuelve a ser su número.
        const moving = mode && mode.type === 'move' ? store.findPoint(mode.code) : null;
        const title = moving ? `${moving.point} — glissez la poignée pour ajuster` : 'Glissez la poignée pour ajuster';
        markers.push(`<span class="plan-marker new plan-cross" id="plan-pending" style="left: ${pendingPosition.x}%; top: ${pendingPosition.y}%;" title="${escapeHtml(title)}" aria-hidden="true"></span>`);
        // Poignée a un lado del punto: se arrastra sin que el dedo tape el punto
        markers.push(`<span class="plan-handle" id="plan-handle" style="left: ${pendingPosition.x}%; top: ${pendingPosition.y}%;" title="Glissez pour déplacer le point" aria-hidden="true"><span class="material-symbols-rounded">open_with</span></span>`);
    }
    els.markers.innerHTML = markers.join('');
    els.nudge?.classList.toggle('hidden-field', !pendingPosition);
    els.grid?.classList.toggle('hidden-field', !pendingPosition && !gridOn);
    if (pendingPosition) {
        renderGuides(guidesAt(pendingPosition));
    } else {
        renderGuides();
    }
    renderProjection();
    placeHandle();
    updatePlanGrid();
    updatePanCursor();
    renderLoupeDots();
    renderLoupe();
    renderUnplaced();
    if (selectedCode && !els.panel?.classList.contains('hidden-field') && els.panel?.dataset.view === 'detail') {
        showDetail(selectedCode, false);
    }
    if (!mode) updateIdleStatus();
}

// Leyenda: los puntos con reemplazos (laten) y los reemplazados 2 veces o más (llevan su número),
// cada uno con su botón para mostrarlo u ocultarlo
function renderLegend(counts, placed, problems, hidden = 0) {
    if (!els.legend) return;
    const recent = placed.filter(point => counts.has(point.point.toUpperCase())).length;
    const repeated = placed.filter(point => problems.has(point.point.toUpperCase())).length;
    const plural = (n) => (n > 1 ? 's' : '');
    const toggle = (attr, on, label) => `<button type="button" class="plan-legend-toggle icon-only" ${attr} aria-pressed="${on}" title="${label}" aria-label="${label}">
               <span aria-hidden="true" class="material-symbols-rounded">${on ? 'visibility' : 'visibility_off'}</span>
           </button>`;
    const parts = [];
    if (recent) {
        const on = onlyReplaced();
        const label = on ? 'Afficher tous les points' : 'Afficher seulement les points remplacés';
        parts.push(`<span class="plan-legend-group"><span class="plan-legend-item"><span class="plan-legend-pulse" aria-hidden="true"></span>${recent} point${plural(recent)} remplacé${plural(recent)}${on && hidden ? ` <span class="plan-legend-note">(${hidden} autre${plural(hidden)} masqué${plural(hidden)})</span>` : ''}</span>
           <button type="button" class="plan-legend-toggle icon-only" data-replaced-toggle aria-pressed="${on}" title="${label}" aria-label="${label}">
               <span aria-hidden="true" class="material-symbols-rounded">${on ? 'visibility_off' : 'visibility'}</span>
           </button></span>`);
    }
    if (repeated) {
        const on = problemsEnabled();
        parts.push(`<span class="plan-legend-group"><span class="plan-legend-item"><span class="plan-legend-badge${on ? '' : ' off'}" aria-hidden="true">3</span>${repeated} remplacé${plural(repeated)} 2 fois ou plus</span>
           ${toggle('data-problems-toggle', on, on ? 'Masquer le nombre de remplacements' : 'Afficher le nombre de remplacements')}</span>`);
    }
    els.legend.innerHTML = parts.join('');
    els.legend.classList.toggle('hidden-field', parts.length === 0);
}

// ---------- Panel: ficha del punto ----------

// Muestra la ficha: en pantalla completa se despliega; si no, se desplaza la página hasta ella
function revealPanel() {
    if (isExpanded()) {
        setSheetOpen(true);
        return;
    }
    els.panel?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function hidePanel() {
    if (!els.panel) return;
    els.panel.classList.add('hidden-field');
    els.panel.innerHTML = '';
    els.panel.dataset.view = '';
}

function showDetail(code, scroll = true) {
    const point = store.findPoint(code);
    if (!point || !els.panel) return hidePanel();
    const changed = selectedCode !== point.point;
    selectedCode = point.point;
    const history = pointHistory(store.getAllRecords(), point.point);
    const article = point.description || point.id_item;
    const badges = [
        point.isPending ? '<span class="point-badge pending">En attente d\'envoi</span>' : '',
        isPointActive(point) ? '' : '<span class="point-badge inactive">Inactif</span>'
    ].join('');
    els.panel.dataset.view = 'detail';
    els.panel.innerHTML = `
        <article class="point-card" style="--pc-accent: ${pointCategoryColor(point.categorie)};">
            <header class="pc-head">
                <h3 class="pc-code">${escapeHtml(point.point)}</h3>${badges}
                <button type="button" class="pc-close" data-plan-action="close" aria-label="Fermer la fiche" title="Fermer"><span aria-hidden="true" class="material-symbols-rounded">close</span></button>
            </header>
            ${point.categorie ? `<p class="pc-cat"><span aria-hidden="true" class="material-symbols-rounded">sell</span>${escapeHtml(point.categorie)}</p>` : ''}
            ${article ? `<p class="pc-article">${point.quantite !== '' ? `<span class="pc-mult">${escapeHtml(point.quantite)} ×</span> ` : ''}${escapeHtml(article)}</p>` : ''}
            ${point.emplacement ? `<p class="pc-meta"><span aria-hidden="true" class="material-symbols-rounded">pin_drop</span>${escapeHtml(point.emplacement)}</p>` : ''}
            ${point.note ? `<p class="pc-meta pc-note"><span aria-hidden="true" class="material-symbols-rounded">notes</span>${escapeHtml(point.note)}</p>` : ''}
            <h4 class="pc-section">Historique des remplacements${history.length ? `<span class="pc-count">${history.length}</span>` : ''}</h4>
            ${points.historyTimelineHtml(history)}
            <div class="pc-actions">
                ${isPointActive(point) ? '<button type="button" class="btn-primary pc-main-action" data-plan-action="record"><span aria-hidden="true" class="material-symbols-rounded">add_circle</span> Enregistrer un remplacement ici</button>' : ''}
                <div class="pc-tools">
                    <button type="button" class="pc-tool" data-plan-action="edit"><span aria-hidden="true" class="material-symbols-rounded">edit</span><span>Modifier</span></button>
                    <button type="button" class="pc-tool" data-plan-action="move"><span aria-hidden="true" class="material-symbols-rounded">open_with</span><span>Déplacer</span></button>
                    <button type="button" class="pc-tool" data-plan-action="unplace"><span aria-hidden="true" class="material-symbols-rounded">location_off</span><span>Retirer</span></button>
                    <button type="button" class="pc-tool danger" data-plan-action="delete"><span aria-hidden="true" class="material-symbols-rounded">delete</span><span>Supprimer</span></button>
                </div>
            </div>
        </article>`;
    els.panel.classList.remove('hidden-field');
    // Con el filtro del ojo, el punto abierto se dibuja aunque no tenga reemplazos.
    // Solo si cambió: renderPlanMarkers vuelve a llamar showDetail con el mismo punto
    if (onlyReplaced() && changed) renderPlanMarkers();
    else renderMarkerSelection();
    if (scroll) revealPanel();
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

// Última zona usada al crear un punto en cada piso: el siguiente punto empieza en ella
const lastNewZone = {};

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
            <div id="plan-new-details">
                <div class="form-group">
                    <label for="plan-emplacement">Emplacement (recommandé)</label>
                    <input type="text" id="plan-emplacement" placeholder="Ex. : couloir devant le 2107" autocomplete="off">
                </div>
                <div class="form-group">
                    <label for="plan-categorie">Catégorie</label>
                    <select id="plan-categorie"></select>
                </div>
                <div class="form-group">
                    <label for="plan-description">Article installé</label>
                    <select id="plan-description"></select>
                </div>
                <div class="form-group">
                    <label for="plan-quantite">Quantité (luminaires du point)</label>
                    <input type="number" id="plan-quantite" min="1" inputmode="numeric" placeholder="3">
                </div>
                <div class="form-group">
                    <label for="plan-note">Note (optionnel)</label>
                    <input type="text" id="plan-note" autocomplete="off">
                </div>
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
            hint.textContent = `${code}${existing.emplacement ? ` · ${existing.emplacement}` : ''} existe déjà (pas encore sur le plan) : il sera placé ici.`;
            hint.classList.add('is-code');
        } else {
            const from = article.dataset.auto === '1' ? article.dataset.from : '';
            hint.textContent = `Nouveau point : ${code}${num.dataset.auto === '1' ? ' (numéro suivant)' : ''}${from ? ` · article de ${from} proposé` : ''}`;
            hint.classList.add('is-code');
        }
        // Un punto ya registrado conserva sus datos (se corrigen con Modifier)
        $('plan-new-details')?.classList.toggle('hidden-field', Boolean(existing));
    };
    const category = $('plan-categorie');
    const article = $('plan-description');
    const fillArticles = () => {
        const chosen = category.value;
        const previousId = article.selectedOptions[0]?.dataset.id || '';
        const items = store.appOptions.opciones.filter(opt => opt.description && (!chosen || opt.categorie === chosen));
        article.replaceChildren(new Option("Sélectionnez l'article", ''), ...items.map(opt => {
            const option = new Option(opt.id ? `${opt.description} — ${opt.id}` : opt.description, `${opt.id}\u0000${opt.description}`);
            Object.assign(option.dataset, { id: opt.id || '', description: opt.description, categorie: opt.categorie || '' });
            return option;
        }));
        const keep = [...article.options].find(opt => previousId && opt.dataset.id === previousId);
        if (keep) keep.selected = true;
    };
    const categories = [...new Set(store.appOptions.opciones.map(opt => opt.categorie).filter(Boolean))];
    category.replaceChildren(new Option('Sélectionnez la catégorie', ''), ...categories.map(c => new Option(c, c)));
    category.addEventListener('change', fillArticles);
    article.addEventListener('change', () => {
        const chosen = article.selectedOptions[0]?.dataset.categorie;
        if (chosen && category.value !== chosen) category.value = chosen;
    });
    fillArticles();
    // Número propuesto: el siguiente al mayor de la zona; si se escribe otro, se respeta
    const suggestNumber = () => {
        if (num.value && num.dataset.auto !== '1') return;
        const next = nextPointNumber(located(), etage, zone.value);
        num.value = next;
        num.dataset.auto = next ? '1' : '';
    };
    // Artículo propuesto: el del punto anterior de la zona (categoría, artículo y cantidad); si se elige otro, se respeta
    const quantityInput = $('plan-quantite');
    const suggestArticle = () => {
        if (article.value && article.dataset.auto !== '1') return;
        const template = zoneArticleTemplate(store.getPoints(), etage, zone.value);
        if (!template) {
            if (article.dataset.auto === '1') {
                article.value = '';
                if (quantityInput) quantityInput.value = '';
            }
            article.dataset.auto = '';
            article.dataset.from = '';
            return;
        }
        if (template.categorie && [...category.options].some(opt => opt.value === template.categorie)) category.value = template.categorie;
        fillArticles();
        const match = [...article.options].find(opt => template.id_item && opt.dataset.id === template.id_item)
            || [...article.options].find(opt => template.description && opt.dataset.description === template.description);
        if (!match) return;
        match.selected = true;
        if (quantityInput && template.quantite !== '') quantityInput.value = template.quantite;
        article.dataset.auto = '1';
        article.dataset.from = template.point;
    };
    category.addEventListener('change', () => { article.dataset.auto = ''; refresh(); });
    article.addEventListener('change', () => { article.dataset.auto = ''; refresh(); });
    zone.addEventListener('input', () => { suggestNumber(); suggestArticle(); refresh(); });
    zone.addEventListener('change', () => { zone.value = normalizeZone(zone.value); suggestNumber(); suggestArticle(); refresh(); });
    num.addEventListener('input', () => { num.dataset.auto = ''; refresh(); });
    num.addEventListener('change', () => { num.value = normalizePointNumber(num.value); refresh(); });
    $('plan-new-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        // Un número ya placé por error no debe mover ese punto sin preguntar
        const typed = store.findPoint(pointCode(etage, zone.value, num.value));
        if (typed && isPointPlaced(typed)) {
            const move = await ui.showConfirm(`Le point ${typed.point}${typed.emplacement ? ` (${typed.emplacement})` : ''} est déjà placé ailleurs sur le plan. Le déplacer ici ?`, { confirmLabel: 'Déplacer ici', cancelLabel: 'Annuler' });
            if (!move) return;
        }
        const chosen = article.selectedOptions[0];
        const quantity = Number($('plan-quantite')?.value);
        placeNewPoint(etage, zone.value, num.value, {
            emplacement: String($('plan-emplacement')?.value ?? '').trim(),
            categorie: chosen?.dataset.categorie || category.value,
            id_item: chosen?.dataset.id || '',
            description: chosen?.dataset.description || '',
            quantite: Number.isFinite(quantity) && quantity > 0 ? quantity : '',
            note: String($('plan-note')?.value ?? '').trim()
        });
    });
    if (lastNewZone[etage]) zone.value = lastNewZone[etage];
    suggestNumber();
    suggestArticle();
    refresh();
    zone.focus({ preventScroll: true });
    revealPanel();
}

function placeNewPoint(etage, zoneValue, numValue, details) {
    const zone = normalizeZone(zoneValue);
    const num = normalizePointNumber(numValue);
    const code = pointCode(etage, zone, num);
    if (!code || !pendingPosition) {
        ui.showToast('Indiquez la zone et le numéro du point.', 'warning');
        return;
    }
    const existing = store.findPoint(code);
    lastNewZone[etage] = zone;
    const point = existing
        ? { ...existing, ...pendingPosition }
        : { point: code, etage, zone, num_point: num, ...details, actif: 'Oui', ...pendingPosition };
    if (!store.savePoint(point)) {
        ui.notifyStorageFull(`le point ${code} n'a pas été placé`, 'Réessayez de valider.');
        return;
    }
    ui.showToast(existing ? `Point ${code} placé sur le plan.` : `Point ${code} créé et placé sur le plan.`, 'success');
    if (navigator.vibrate) navigator.vibrate([120]);
    finishPlacement(code);
}

function finishPlacement(code) {
    stopNudge();
    mode = null;
    pendingPosition = null;
    updatePlaceButton();
    els.canvas?.classList.remove('placing');
    // Todas las secciones abiertas (lista, Inventaire, Non localisés) ven el punto recién colocado
    points.refreshPointViews();
    if (series && continueSeries(code)) return;
    // Seleccionado antes de dibujar: con el filtro del ojo, un punto sin reemplazos igual se ve
    selectedCode = code;
    renderPlanMarkers();
    showDetail(code);
}

// ---------- Ubicar en serie ----------

function startSeries() {
    const first = waitingPoints()[0];
    if (!first) return;
    series = true;
    hidePanel();
    selectedCode = '';
    startMode({ type: 'move', code: first.point });
}

// Tras validar o saltar `code`: el siguiente punto por ubicar (después de `code` en el orden, o el primero).
// Devuelve false si ya no queda ninguno (la serie termina).
function continueSeries(code, { skipped = false } = {}) {
    const waiting = waitingPoints().filter(point => point.point !== code);
    if (waiting.length === 0) {
        series = false;
        if (!skipped) ui.showToast("Tous les points de l'étage sont placés.", 'success');
        return false;
    }
    const after = waiting.find(point => point.point.localeCompare(code, 'fr', { numeric: true }) > 0) || waiting[0];
    startMode({ type: 'move', code: after.point });
    return true;
}

function skipSeriesPoint() {
    if (!series || !mode || mode.type !== 'move') return;
    const code = mode.code;
    stopNudge();
    pendingPosition = null;
    if (!continueSeries(code, { skipped: true })) cancelMode();
}

// ---------- Modos: colocar, mover ----------

function updatePlaceButton() {
    if (!els.place) return;
    const active = Boolean(mode);
    els.place.setAttribute('aria-pressed', String(active));
    els.place.classList.toggle('active', active);
    // La segunda palabra se oculta en pantalla completa en un teléfono, donde la fila de arriba es estrecha
    if (els.placeText) els.placeText.innerHTML = active ? 'Annuler<span class="plan-place-more"> le placement</span>' : 'Placer<span class="plan-place-more"> un point</span>';
}

function cancelMode() {
    series = false;
    mode = null;
    pendingPosition = null;
    els.canvas?.classList.remove('placing');
    updatePlaceButton();
    stopNudge();
    if (els.panel?.dataset.view === 'new' || els.panel?.dataset.view === 'move') hidePanel();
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
        setStatus('Touchez le plan à l\'endroit du point, puis ajustez avec la poignée ou les flèches.');
    } else {
        const point = store.findPoint(mode.code);
        if (point && isPointPlaced(point)) {
            // Ya está en el plano: queda en espera en su lugar, listo para arrastrarlo por la poignée
            pendingPosition = { x: point.x, y: point.y };
            setStatus(`Glissez la poignée à côté de ${mode.code}, ou utilisez les flèches, puis validez.`);
            renderPlanMarkers();
            showMovePanel(mode.code);
            return;
        }
        setStatus(`Touchez l'emplacement de ${mode.code} sur le plan${point && point.emplacement ? ` (${point.emplacement})` : ''}.`);
        // En série, la ficha sale enseguida: dice qué punto toca y permite saltarlo
        if (series) showMovePanel(mode.code);
    }
    renderPlanMarkers();
}

// Mover: el punto queda en espera hasta "Valider ici"
function showMovePanel(code) {
    const point = store.findPoint(code);
    if (!point || !els.panel) return;
    const remaining = series ? waitingPoints().length : 0;
    const where = point.emplacement ? ` (${escapeHtml(point.emplacement)})` : '';
    const help = pendingPosition
        ? `Glissez la poignée <span aria-hidden="true" class="material-symbols-rounded" style="font-size: 1rem; vertical-align: -0.2rem;">open_with</span> à côté du point ou utilisez les flèches pour l'ajuster${where}.`
        : `Touchez le plan à l'emplacement du point${where}.`;
    els.panel.dataset.view = 'move';
    els.panel.innerHTML = `
        <div class="plan-move">
            <h3 class="point-detail-title">Position de ${escapeHtml(point.point)}</h3>
            ${series ? `<p class="help-text" style="margin: 0 0 0.25rem;">Placement en série · ${remaining} point${remaining > 1 ? 's' : ''} à placer</p>` : ''}
            <p class="help-text" style="margin-top: 0;">${help}</p>
            <div class="plan-actions">
                <button type="button" class="btn-primary" data-plan-action="confirm-move"${pendingPosition ? '' : ' disabled'}><span aria-hidden="true" class="material-symbols-rounded">check</span> ${series ? 'Valider et suivant' : 'Valider ici'}</button>
                ${series && remaining > 1 ? '<button type="button" class="btn-secondary" data-plan-action="skip"><span aria-hidden="true" class="material-symbols-rounded">skip_next</span> Passer</button>' : ''}
                <button type="button" class="btn-secondary" data-plan-action="cancel"><span aria-hidden="true" class="material-symbols-rounded">close</span> ${series ? 'Terminer' : 'Annuler'}</button>
            </div>
        </div>`;
    els.panel.classList.remove('hidden-field');
    revealPanel();
}

function confirmMove() {
    if (!mode || mode.type !== 'move' || !pendingPosition) return;
    const point = store.findPoint(mode.code);
    if (!point) return;
    const wasPlaced = isPointPlaced(point);
    const before = { x: point.x, y: point.y };
    const after = { ...pendingPosition };
    if (!store.savePoint({ ...point, ...after })) {
        ui.notifyStorageFull(`le point ${point.point} n'a pas été ${wasPlaced ? 'déplacé' : 'placé'}`, 'Réessayez de valider.');
        return;
    }
    // « Annuler » en el aviso: el punto vuelve a donde estaba (o fuera del plano si recién se ubicaba)
    ui.showToast(wasPlaced ? `Point ${point.point} déplacé.` : `Point ${point.point} placé sur le plan.`, 'success', {
        actionLabel: 'Annuler',
        duration: 10000,
        onAction: () => undoMove(point.point, before, after)
    });
    if (navigator.vibrate) navigator.vibrate([120]);
    finishPlacement(point.point);
}

// Deshace el último movimiento de un punto, si nadie lo ha vuelto a mover desde entonces
function undoMove(code, before, after) {
    const point = store.findPoint(code);
    if (!point) return;
    const same = (a, b) => planCoordinate(a) === planCoordinate(b);
    if (!same(point.x, after.x) || !same(point.y, after.y)) {
        ui.showToast(`${code} a changé de place depuis : rien n'a été annulé.`, 'warning');
        return;
    }
    if (!store.savePoint({ ...point, x: before.x, y: before.y })) {
        ui.notifyStorageFull(`le déplacement de ${code} n'a pas été annulé`, 'Réessayez.');
        return;
    }
    const placedBack = isPointPlaced({ x: before.x, y: before.y });
    ui.showToast(placedBack ? `${code} est revenu à sa place.` : `${code} est de nouveau à placer.`, 'info');
    points.refreshPointViews();
    // Si su ficha está abierta, se vuelve a dibujar con la posición de antes
    if (!placedBack && selectedCode === code && !mode) {
        selectedCode = '';
        hidePanel();
    }
    renderPlanMarkers();
    if (selectedCode === code && !mode) showDetail(code, false);
}

// ---------- Ajuste fino del punto en espera ----------

const NUDGE = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
let nudgeTimer = null;
let drag = null;
let lastDragEnd = 0;

// Distancia de pantalla a la que un punto arrastrado se pega a la línea de otro
const SNAP_PX = 6;

// Los otros puntos del plano: con ellos se alinea el punto en espera
function alignmentTargets() {
    const moving = mode && mode.type === 'move' ? mode.code : '';
    return planPoints().filter(point => isPointPlaced(point) && point.point !== moving);
}

// Tolerancias en % del plano: la de "pegarse" (SNAP_PX en pantalla) y la de "coincide" (casi exacta)
function snapTolerances() {
    const size = planScreenSize(els.image?.getBoundingClientRect(), rotation);
    if (!size.width || !size.height) return null;
    // gap: las coordenadas se guardan con 2 decimales; una separación copiada puede diferir en 0,01 al volver
    return { x: (SNAP_PX / size.width) * 100, y: (SNAP_PX / size.height) * 100, exact: 0.005, gap: 0.02 };
}

// Guías que se ven en una posición: alineada con otro punto (líneas rosas) y separaciones
// iguales en su fila o columna (cotas). Solo las que coinciden de verdad, sin pegar nada.
function guidesAt(position) {
    const tol = snapTolerances();
    if (!tol || !position) return undefined;
    const targets = alignmentTargets();
    const { gapsX, gapsY } = equalSpacingGuides(position, targets, tol.gap, tol.gap, tol.x, tol.y);
    return { ...alignmentGuides(position, targets, tol.exact, tol.exact), gapsX, gapsY };
}

// snap = true al arrastrar: cerca de la línea de otro punto, se pega a ella; en una fila o columna
// de puntos, se pega también a la misma distancia que la de los otros (o al medio entre dos).
// Si las dos cosas compiten en un eje, gana la más cercana al dedo.
// Con las flechas no se pega (el ajuste de 1 píxel debe poder alejarse); las guías salen solo si coincide.
function showPendingAt(position, { snap = false } = {}) {
    const tol = snapTolerances();
    let next = position;
    if (tol && snap) {
        const targets = alignmentTargets();
        const aligned = alignmentGuides(position, targets, tol.x, tol.y);
        next = { x: aligned.x ?? position.x, y: aligned.y ?? position.y };
        const spacing = equalSpacingGuides(next, targets, tol.x, tol.y, tol.x, tol.y);
        ['x', 'y'].forEach(axis => {
            if (spacing[axis] === null) return;
            if (aligned[axis] === null || Math.abs(spacing[axis] - position[axis]) < Math.abs(aligned[axis] - position[axis])) {
                next[axis] = planCoordinate(spacing[axis]);
            }
        });
    }
    const guides = guidesAt(next);
    renderGuides(guides);
    pendingPosition = next;
    position = next;
    ['plan-pending', 'plan-handle'].forEach(id => {
        const element = $(id);
        if (!element) return;
        element.style.left = `${position.x}%`;
        element.style.top = `${position.y}%`;
    });
    renderProjection();
    renderLoupe();
}

// ---------- Cuadrícula ----------

// Divisiones de la cuadrícula en % del plano, de la más marcada a la más fina. Una división solo se
// dibuja si sus cuadros miden al menos GRID_MIN_PX en pantalla: al hacer zoom (o en la lupa)
// aparecen líneas más finas, sin que el plano quede tapado cuando se ve entero.
const GRID_STEPS = [10, 5, 1, 0.5, 0.25];
const GRID_ALPHA = [0.3, 0.16, 0.08, 0.07, 0.06];
const LOUPE_GRID_ALPHA = [0.55, 0.38, 0.24, 0.2, 0.16];
const GRID_MIN_PX = 1.8;

function paintGrid(element, width, height, alphas) {
    const steps = GRID_STEPS.map((pct, i) => ({ pct, alpha: alphas[i] }))
        .filter(({ pct }, i) => i === 0 || Math.min(width, height) * pct / 100 >= GRID_MIN_PX);
    const line = (direction, alpha) => `linear-gradient(to ${direction}, rgba(37, 99, 235, ${alpha}) 1px, transparent 1px)`;
    element.style.backgroundImage = steps.flatMap(({ alpha }) => [line('right', alpha), line('bottom', alpha)]).join(', ');
    element.style.backgroundSize = steps.flatMap(({ pct }) => {
        const size = `${(width * pct) / 100}px ${(height * pct) / 100}px`;
        return [size, size];
    }).join(', ');
}

// Botón « Grille »: muestra u oculta la cuadrícula fuera del ajuste de un punto
function setGridOn(on) {
    gridOn = on;
    try { localStorage.setItem(PLAN_GRID_KEY, on ? '1' : '0'); } catch { /* sin espacio: solo esta vez */ }
    syncGridButton();
    els.grid?.classList.toggle('hidden-field', !pendingPosition && !gridOn);
    updatePlanGrid();
}

function syncGridButton() {
    if (!els.gridBtn) return;
    els.gridBtn.setAttribute('aria-pressed', String(gridOn));
    els.gridBtn.classList.toggle('active', gridOn);
    els.gridBtn.title = gridOn ? 'Masquer la grille' : 'Afficher la grille';
}

// La cuadrícula del plano, según el tamaño con que se ve el plano ahora
function updatePlanGrid() {
    if (!els.grid || els.grid.classList.contains('hidden-field')) return;
    // La cuadrícula gira con el plano: se dibuja con el ancho y el alto propios del plano
    const size = planScreenSize(els.image?.getBoundingClientRect(), rotation);
    if (size.width && size.height) paintGrid(els.grid, size.width, size.height, GRID_ALPHA);
}

// ---------- Lupa ----------

const LOUPE_ZOOM = 3;

// Los otros puntos del plano dentro de la lupa (se dibujan una vez por cambio de marcadores)
function renderLoupeDots() {
    if (!els.loupeMap) return;
    els.loupeMap.innerHTML = pendingPosition
        ? alignmentTargets().map(point => `<span class="plan-loupe-dot" style="left: ${point.x}%; top: ${point.y}%; --marker-color: ${pointCategoryColor(point.categorie)};"></span>`).join('')
        : '';
}

// La lupa sigue al punto en espera: el plano ampliado ×3 (sobre lo que se ve) centrado en el punto.
// Va arriba a la izquierda del plano, o a la derecha si el punto queda debajo de ella.
function renderLoupe() {
    const loupe = els.loupe;
    const map = els.loupeMap;
    if (!loupe || !map) return;
    const rect = els.image?.getBoundingClientRect();
    const show = Boolean(pendingPosition && imageUrl && rect && rect.width && rect.height);
    loupe.classList.toggle('hidden-field', !show);
    if (!show) return;
    // En un plano bajo (teléfono) la lupa no ocupa más de la mitad de la altura visible
    const loupeSize = Math.round(Math.min(132, Math.max(84, (els.viewport?.clientHeight || 264) * 0.5)));
    loupe.style.width = `${loupeSize}px`;
    loupe.style.height = `${loupeSize}px`;
    const size = planScreenSize(rect, rotation);
    const width = size.width * LOUPE_ZOOM;
    const height = size.height * LOUPE_ZOOM;
    if (map.dataset.src !== imageUrl) {
        map.style.backgroundImage = `url("${imageUrl}")`;
        map.dataset.src = imageUrl;
    }
    map.style.width = `${width}px`;
    map.style.height = `${height}px`;
    const pointX = (pendingPosition.x / 100) * width;
    const pointY = (pendingPosition.y / 100) * height;
    const offsetX = loupeSize / 2 - pointX;
    const offsetY = loupeSize / 2 - pointY;
    // Con el plano girado, la lupa gira igual alrededor del punto (que queda en su centro)
    map.style.transformOrigin = `${pointX}px ${pointY}px`;
    map.style.transform = `translate(${offsetX}px, ${offsetY}px) rotate(${rotation}deg)`;
    // La cuadrícula del plano, dibujada en la propia lupa (sobre un plano tan grande el navegador
    // pierde las líneas finas): mismas divisiones del 10 %, 5 % y 1 %, alineadas con el plano
    if (els.loupeGrid) {
        paintGrid(els.loupeGrid, width, height, LOUPE_GRID_ALPHA);
        els.loupeGrid.style.backgroundPosition = `${offsetX}px ${offsetY}px`;
        els.loupeGrid.style.transform = rotation ? `rotate(${rotation}deg)` : '';
    }
    const view = els.viewport?.getBoundingClientRect();
    if (view) {
        const at = rotateFraction(pendingPosition.x / 100, pendingPosition.y / 100, rotation);
        const x = rect.left + at.u * rect.width - view.left;
        const y = rect.top + at.v * rect.height - view.top;
        loupe.classList.toggle('right', x < loupeSize + 30 && y < loupeSize + 30);
    }
}

// La poignée va abajo a la derecha del punto, o a la izquierda si el punto está cerca del borde derecho
// de lo que se ve (allí están los botones de zoom)
function placeHandle() {
    const handle = $('plan-handle');
    const marker = $('plan-pending');
    if (!handle || !marker || !els.viewport) return;
    const view = els.viewport.getBoundingClientRect();
    const box = marker.getBoundingClientRect();
    handle.classList.toggle('left', box.left + box.width / 2 > view.right - 110);
}

// Líneas punteadas que prolongan la cruz por todo el plano: muestran dónde cae el punto
// respecto a puertas, columnas u otros puntos lejanos
function renderProjection() {
    const on = Boolean(pendingPosition);
    els.projX?.classList.toggle('hidden-field', !on);
    els.projY?.classList.toggle('hidden-field', !on);
    if (!on) return;
    if (els.projX) els.projX.style.left = `${pendingPosition.x}%`;
    if (els.projY) els.projY.style.top = `${pendingPosition.y}%`;
}

function renderGuides(guides = { x: null, y: null }) {
    if (els.guideX) {
        els.guideX.classList.toggle('hidden-field', guides.x === null);
        if (guides.x !== null) els.guideX.style.left = `${guides.x}%`;
    }
    if (els.guideY) {
        els.guideY.classList.toggle('hidden-field', guides.y === null);
        if (guides.y !== null) els.guideY.style.top = `${guides.y}%`;
    }
    // Cotas de distancias iguales: un tramo por separación, con topes y un pequeño hueco entre tramos seguidos
    if (els.gaps) {
        const gapsX = (guides.gapsX || []).map(gap => `<span class="plan-gap plan-gap-x" style="left: calc(${gap.from}% + 2px); width: calc(${gap.to - gap.from}% - 4px); top: ${gap.at}%;"></span>`);
        const gapsY = (guides.gapsY || []).map(gap => `<span class="plan-gap plan-gap-y" style="top: calc(${gap.from}% + 2px); height: calc(${gap.to - gap.from}% - 4px); left: ${gap.at}%;"></span>`);
        els.gaps.innerHTML = gapsX.concat(gapsY).join('');
    }
}

function nudge(direction, pixels = 1) {
    if (!pendingPosition || !els.image) return;
    const [dx, dy] = NUDGE[direction] || [0, 0];
    showPendingAt(nudgePosition(pendingPosition, dx * pixels, dy * pixels, els.image.getBoundingClientRect(), rotation));
}

function stopNudge() {
    clearTimeout(nudgeTimer);
    nudgeTimer = null;
    placeHandle();
}

// Un toque: 1 píxel. Mantener apretado: se repite y acelera.
function startNudge(direction) {
    stopNudge();
    nudge(direction);
    let ticks = 0;
    const repeat = () => {
        ticks += 1;
        nudge(direction, ticks > 25 ? 4 : 1);
        nudgeTimer = setTimeout(repeat, 45);
    };
    nudgeTimer = setTimeout(repeat, 350);
}

function initNudge() {
    // Al girar el teléfono o cambiar el tamaño de la ventana el plano cambia de tamaño: la cuadrícula también
    window.addEventListener('resize', () => {
        updatePlanGrid();
        renderLoupe();
    });
    els.viewport?.addEventListener('scroll', () => {
        if (!drag) placeHandle();
        renderLoupe();
    }, { passive: true });
    els.nudge?.addEventListener('pointerdown', (event) => {
        const button = event.target.closest('[data-nudge]');
        if (!button) return;
        event.preventDefault();
        startNudge(button.dataset.nudge);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(type => els.nudge?.addEventListener(type, stopNudge));
    // Teclado (PC): sin el ratón, con Entrée para el botón con foco
    els.nudge?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-nudge]');
        if (button && event.detail === 0) nudge(button.dataset.nudge);
    });
    document.addEventListener('keydown', (event) => {
        if (!pendingPosition || !mode) return;
        // En otra pestaña el plano no se ve: las flechas vuelven a desplazar la página
        if (!els.stage || els.stage.getClientRects().length === 0) return;
        const tag = event.target?.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
        const direction = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[event.key];
        if (!direction) return;
        event.preventDefault();
        nudge(direction, event.shiftKey ? 10 : 1);
    });
    // Arrastrar el punto en espera: sigue al dedo desde donde se tocó, así el dedo no lo tapa
    els.markers?.addEventListener('pointerdown', (event) => {
        const marker = event.target.closest('#plan-pending, #plan-handle');
        if (!marker || !pendingPosition) return;
        event.preventDefault();
        marker.setPointerCapture?.(event.pointerId);
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, start: { ...pendingPosition }, moved: false };
    });
    els.markers?.addEventListener('pointermove', (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
        showPendingAt(nudgePosition(drag.start, dx, dy, els.image.getBoundingClientRect(), rotation), { snap: true });
    });
    const endDrag = (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        if (drag.moved) lastDragEnd = Date.now();
        drag = null;
        placeHandle();
    };
    els.markers?.addEventListener('pointerup', endDrag);
    els.markers?.addEventListener('pointercancel', endDrag);
}

function onCanvasClick(event) {
    // Al soltar los dos dedos del zoom el navegador puede enviar un toque: no coloca nada
    if (Date.now() - lastPinchEnd < 400) return;
    // Tocar o soltar el punto en espera no lo cambia de lugar
    if (event.target.closest('#plan-pending, #plan-handle') || Date.now() - lastDragEnd < 400) return;
    // Soltar el mouse después de arrastrar el plano no coloca ni abre nada
    if (Date.now() - lastPanEnd < 300) return;
    const marker = event.target.closest('.plan-marker[data-code]');
    if (!mode) {
        if (marker) showDetail(marker.dataset.code);
        return;
    }
    // Ya hay un punto en espera: se ajusta con la poignée o las flechas, un toque no lo mueve por accidente
    if (pendingPosition) return;
    const position = planPosition(event.clientX, event.clientY, els.image.getBoundingClientRect(), rotation);
    if (!position) return;
    pendingPosition = position;
    renderPlanMarkers();
    setStatus('Ajustez en glissant la poignée ou avec les flèches, puis validez.');
    if (mode.type === 'move') {
        // La ficha ya abierta (en série) pasa a « Valider »: se vuelve a dibujar con el punto en espera
        showMovePanel(mode.code);
        return;
    }
    if (els.panel?.dataset.view !== 'new') showNewPointForm();
}

async function onPanelClick(event) {
    const button = event.target.closest('[data-plan-action]');
    if (!button) return;
    const action = button.dataset.planAction;
    if (action === 'close') {
        selectedCode = '';
        hidePanel();
        // Con el filtro del ojo, el punto sin reemplazos que estaba abierto vuelve a ocultarse
        if (onlyReplaced()) renderPlanMarkers();
        else renderMarkerSelection();
    } else if (action === 'cancel') {
        cancelMode();
        updateIdleStatus();
    } else if (action === 'confirm-move') {
        confirmMove();
    } else if (action === 'skip') {
        skipSeriesPoint();
    } else if (action === 'record') {
        setExpanded(false);
        ui.prefillFromPoint(store.findPoint(selectedCode));
    } else if (action === 'edit') {
        // El formulario está debajo del plano: se sale de la pantalla completa
        setExpanded(false);
        points.editPoint(selectedCode);
    } else if (action === 'move') {
        startMode({ type: 'move', code: selectedCode });
    } else if (action === 'delete') {
        if (await points.confirmDeletePoint(selectedCode)) {
            selectedCode = '';
            hidePanel();
            renderPlanMarkers();
        }
    } else if (action === 'unplace') {
        const point = store.findPoint(selectedCode);
        if (!point) return;
        const ok = await ui.showConfirm(`Retirer ${point.point} du plan ? Le point et son historique sont conservés.`);
        if (!ok) return;
        if (!store.savePoint({ ...point, x: '', y: '' })) {
            ui.notifyStorageFull(`le point ${point.point} n'a pas été retiré du plan`, '');
            return;
        }
        selectedCode = '';
        hidePanel();
        points.refreshPointViews();
        renderPlanMarkers();
    }
}

// Desde la lista de puntos o tras crear uno: abre el plano de su piso, listo para tocar su lugar
export async function placePointOnPlan(code) {
    const point = store.findPoint(code);
    if (!point) return;
    if (!plansFetched) await loadPlanList();
    const plan = planForEtage(plans, point.etage);
    if (!plan) {
        ui.showToast(`Aucun plan pour l'étage ${point.etage} : ajoutez-le dans le dossier Lightman › Plans de Google Drive.`, 'warning');
        return;
    }
    openSection('plan-card');
    if (els.etage) els.etage.value = plan.etage;
    if (!currentPlan || currentPlan.id !== plan.id || els.stage?.classList.contains('hidden-field')) await showPlan(plan.etage);
    if (currentPlan !== plan && currentPlan?.id !== plan.id) return;
    selectedCode = '';
    hidePanel();
    startMode({ type: 'move', code: point.point });
    if (!isExpanded()) els.card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ¿Hay plano para el piso de este punto? (según la última lista recibida)
// Imagen del plano de un piso para otras secciones (Inventaire): la misma copia guardada en el aparato
export async function planImageFor(etage) {
    if (!plansFetched) await loadPlanList();
    const plan = planForEtage(plans, etage);
    return plan ? planBlob(plan) : null;
}

export function hasPlanFor(etage) {
    return Boolean(planForEtage(plans, etage));
}

// ---------- Ir a un punto ----------

// Centra el plano en un punto, lo resalta y abre su ficha; cambia de piso si hace falta
export async function goToPoint(code) {
    const point = store.findPoint(code);
    if (!point) return;
    if (!plansFetched) await loadPlanList();
    const plan = planForEtage(plans, point.etage);
    if (!plan) {
        ui.showToast(`Aucun plan pour l'étage ${point.etage}.`, 'warning');
        return;
    }
    if (!isPointPlaced(point)) {
        ui.showToast(`${point.point} n'est pas encore sur le plan.`, 'warning', {
            actionLabel: 'Placer sur le plan',
            onAction: () => placePointOnPlan(point.point),
            duration: 8000
        });
        return;
    }
    if (mode) cancelMode();
    openSection('plan-card');
    if (els.etage) els.etage.value = plan.etage;
    if (!currentPlan || currentPlan.id !== plan.id || els.stage?.classList.contains('hidden-field')) await showPlan(plan.etage);
    if (!currentPlan || currentPlan.id !== plan.id) return;
    // Primero la ficha: en pantalla completa encoge el plano, y el centrado debe hacerse después
    showDetail(point.point, false);
    renderMarkerSelection();
    userZoom(Math.max(zoom, 3));
    await new Promise(resolve => requestAnimationFrame(resolve));
    const viewport = els.viewport;
    if (viewport && els.canvas) {
        const at = rotateFraction(point.x / 100, point.y / 100, rotation);
        viewport.scrollLeft = at.u * els.canvas.offsetWidth - viewport.clientWidth / 2;
        viewport.scrollTop = at.v * els.canvas.offsetHeight - viewport.clientHeight / 2;
    }
    if (!isExpanded()) els.stage?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const marker = [...(els.markers?.querySelectorAll('.plan-marker[data-code]') || [])].find(m => m.dataset.code === point.point);
    if (marker) {
        marker.classList.remove('found');
        void marker.offsetWidth;
        marker.classList.add('found');
        setTimeout(() => marker.classList.remove('found'), 2600);
    }
}

// ---------- Pantalla completa ----------

function isExpanded() {
    return Boolean(els.card?.classList.contains('expanded'));
}

function setSheetOpen(open) {
    els.card?.classList.toggle('sheet-collapsed', !open);
    els.sheetToggle?.setAttribute('aria-expanded', String(open));
    els.sheetToggle?.setAttribute('aria-label', open ? 'Réduire la fiche' : 'Afficher la fiche');
}

// El plano ocupa toda la pantalla; el botón "atrás" del teléfono lo cierra
function setExpanded(expanded, { fromHistory = false } = {}) {
    if (!els.card || expanded === isExpanded()) return;
    els.card.classList.toggle('expanded', expanded);
    document.body.classList.toggle('plan-expanded', expanded);
    els.expand?.setAttribute('aria-pressed', String(expanded));
    if (els.expandIcon) els.expandIcon.textContent = expanded ? 'close_fullscreen' : 'open_in_full';
    if (els.expandText) els.expandText.textContent = expanded ? 'Fermer' : 'Agrandir';
    setSheetOpen(true);
    if (!mode) updateIdleStatus();
    if (expanded) {
        if (!fromHistory) {
            try { history.pushState({ planExpanded: true }, ''); } catch { /* sin historial: solo el botón cierra */ }
        }
        // Teléfono en vertical: el plano llena el alto y se recorre de lado
        requestAnimationFrame(() => {
            const fill = fillZoom();
            setZoom(fill > 1.15 ? fill : 1);
            autoFill = true;
        });
    } else {
        autoFill = false;
        if (!fromHistory && history.state && history.state.planExpanded) {
            try { history.back(); } catch { /* nada */ }
        }
        requestAnimationFrame(() => {
            setZoom(1);
            els.card.scrollIntoView({ block: 'start' });
        });
    }
}

function initExpand() {
    els.expand?.addEventListener('click', () => setExpanded(!isExpanded()));
    els.sheetToggle?.addEventListener('click', () => setSheetOpen(els.card.classList.contains('sheet-collapsed')));
    window.addEventListener('popstate', () => {
        if (isExpanded()) setExpanded(false, { fromHistory: true });
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && isExpanded() && !document.querySelector('.confirm-overlay.show')) setExpanded(false);
    });
}

// Al salir de la pestaña Points, el plano vuelve a su tamaño normal
export function collapsePlan() {
    setExpanded(false);
}

// ---------- Giro ----------

function savedRotations() {
    try {
        const value = JSON.parse(localStorage.getItem(PLAN_ROTATION_KEY) || '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

function savedRotation(etage) {
    return normalizeRotation(savedRotations()[pointFloor(etage)]);
}

// El lienzo ocupa el recuadro del plano ya girado (así el zoom y el desplazamiento siguen funcionando);
// dentro, el plano con sus puntos gira alrededor del centro. Los números de los puntos y la poignée
// se enderezan (--plan-unrotate) para leerse siempre derechos.
function applyRotation() {
    const canvas = els.canvas;
    const rotor = els.rotor;
    if (!canvas || !rotor) return;
    const width = els.image?.naturalWidth;
    const height = els.image?.naturalHeight;
    const on = Boolean(rotation && width && height);
    canvas.classList.toggle('rotated', on);
    canvas.style.aspectRatio = on ? (rotation % 180 ? `${height} / ${width}` : `${width} / ${height}`) : '';
    rotor.style.width = on && rotation % 180 ? `${(width / height) * 100}%` : '';
    rotor.style.transform = on ? `translate(-50%, -50%) rotate(${rotation}deg)` : '';
    canvas.style.setProperty('--plan-unrotate', `${on ? -rotation : 0}deg`);
    if (els.rotateBtn) {
        els.rotateBtn.classList.toggle('active', on);
        els.rotateBtn.setAttribute('aria-pressed', String(on));
        els.rotateBtn.title = on ? `Plan pivoté de ${rotation}° — pivoter encore d'un quart de tour` : 'Pivoter le plan d\'un quart de tour';
    }
}

// Un cuarto de vuelta a la derecha; a la cuarta vuelve al plano derecho. Lo que se veía al centro sigue al centro.
function rotatePlan() {
    if (!currentPlan) return;
    const viewport = els.viewport;
    const before = viewport && els.canvas?.offsetWidth
        ? rotateFraction(
            (viewport.scrollLeft + viewport.clientWidth / 2) / els.canvas.offsetWidth,
            (viewport.scrollTop + viewport.clientHeight / 2) / els.canvas.offsetHeight,
            360 - rotation)
        : null;
    rotation = normalizeRotation(rotation + 90);
    const all = savedRotations();
    const floor = pointFloor(currentPlan.etage);
    if (rotation) all[floor] = rotation; else delete all[floor];
    remember(PLAN_ROTATION_KEY, JSON.stringify(all));
    applyRotation();
    // Pantalla completa: el plano vuelve a llenar el alto, como al abrirla; si no, mismo zoom
    if (isExpanded()) {
        const fill = fillZoom();
        setZoom(fill > 1.15 ? fill : 1);
        autoFill = true;
    } else {
        setZoom(zoom);
    }
    if (before && viewport) {
        const at = rotateFraction(before.u, before.v, rotation);
        viewport.scrollLeft = at.u * els.canvas.offsetWidth - viewport.clientWidth / 2;
        viewport.scrollTop = at.v * els.canvas.offsetHeight - viewport.clientHeight / 2;
    }
    renderPlanMarkers();
    if (navigator.vibrate) navigator.vibrate(15);
}

// ---------- Zoom ----------

// Zoom con el que el plano llena el alto del visor (0 si aún no hay imagen)
function fillZoom() {
    const viewport = els.viewport;
    const image = els.image;
    // Alto / ancho del plano tal como se ve: girado un cuarto de vuelta, se invierten
    const ratio = image?.naturalWidth && image?.naturalHeight
        ? (rotation % 180 ? image.naturalWidth / image.naturalHeight : image.naturalHeight / image.naturalWidth)
        : 0;
    if (!viewport || !ratio || !viewport.clientWidth) return 0;
    return viewport.clientHeight / (viewport.clientWidth * ratio);
}

// En pantalla completa, mientras la persona no haya cambiado el zoom: si el visor crece (ficha plegada
// o cerrada), el plano crece con él para no dejar una franja vacía. Nunca se achica solo.
let autoFill = false;
function followViewport() {
    if (!autoFill || !isExpanded()) return;
    const fill = fillZoom();
    if (!(fill > zoom + 0.01 && fill > 1.15)) return;
    // El punto abierto se queda donde está en la pantalla
    const marker = selectedCode ? els.markers?.querySelector(`.plan-marker[data-code="${CSS.escape(selectedCode)}"]`) : null;
    const box = marker?.getBoundingClientRect();
    setZoom(fill, box && box.width ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null);
}

// Zoom pedido por la persona: deja de seguir el tamaño del visor
function userZoom(next, anchor = null) {
    autoFill = false;
    setZoom(next, anchor);
}

// Cambia el zoom dejando fijo el punto bajo el dedo (o el centro de lo que se ve)
function setZoom(next, anchor = null) {
    const viewport = els.viewport;
    if (!els.canvas || !viewport) return;
    const previous = zoom;
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
    const rect = viewport.getBoundingClientRect();
    const ax = anchor ? anchor.x - rect.left : viewport.clientWidth / 2;
    const ay = anchor ? anchor.y - rect.top : viewport.clientHeight / 2;
    const contentX = (viewport.scrollLeft + ax) / previous;
    const contentY = (viewport.scrollTop + ay) / previous;
    els.canvas.style.width = `${zoom * 100}%`;
    viewport.scrollLeft = contentX * zoom - ax;
    viewport.scrollTop = contentY * zoom - ay;
    if (els.zoomOut) els.zoomOut.disabled = zoom <= ZOOM_MIN;
    if (els.zoomIn) els.zoomIn.disabled = zoom >= ZOOM_MAX;
    if (els.zoomFit) els.zoomFit.disabled = zoom <= ZOOM_MIN;
    if (els.zoomLevel) els.zoomLevel.textContent = `${Math.round(zoom * 100)} %`;
    hideTip();
    updatePlanGrid();
    renderLoupe();
    updatePanCursor();
}

// ---------- Resumen al pasar el mouse ----------

let tipEl = null;
function hideTip() {
    if (tipEl) tipEl.hidden = true;
}

function formatTipDate(value) {
    const date = parseRecordDate(toDateOnly(value));
    return isNaN(date) ? '' : date.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });
}

function showTip(marker) {
    const point = store.findPoint(marker.dataset.code);
    if (!point) return hideTip();
    if (!tipEl) {
        tipEl = document.createElement('div');
        tipEl.className = 'plan-tip';
        tipEl.setAttribute('role', 'tooltip');
        document.body.appendChild(tipEl);
    }
    const history = pointHistory(store.getAllRecords(), point.point);
    const article = point.description || point.id_item;
    const problem = marker.dataset.failures;
    const last = history.length ? formatTipDate(history[0].fecha || history[0].date) : '';
    tipEl.innerHTML = `
        <strong class="plan-tip-code">${escapeHtml(point.point)}</strong>
        ${point.emplacement ? `<span class="plan-tip-line">${escapeHtml(point.emplacement)}</span>` : ''}
        ${article ? `<span class="plan-tip-line">${point.quantite !== '' && point.quantite !== undefined ? `${escapeHtml(point.quantite)} × ` : ''}${escapeHtml(article)}</span>` : ''}
        <span class="plan-tip-line plan-tip-muted">${history.length
            ? `${history.length} remplacement${history.length > 1 ? 's' : ''}${last ? ` · dernier le ${escapeHtml(last)}` : ''}`
            : 'Aucun remplacement enregistré'}</span>
        ${problem ? `<span class="plan-tip-line plan-tip-alert">${escapeHtml(problem)} pannes sur la période</span>` : ''}
        ${isPointActive(point) ? '' : '<span class="plan-tip-line plan-tip-muted">Inactif</span>'}`;
    tipEl.hidden = false;
    // Encima del punto; si no cabe arriba, debajo. Nunca fuera de la pantalla.
    const r = marker.getBoundingClientRect();
    const t = tipEl.getBoundingClientRect();
    const margin = 8;
    let left = r.left + r.width / 2 - t.width / 2;
    left = Math.max(margin, Math.min(window.innerWidth - t.width - margin, left));
    let top = r.top - t.height - 10;
    if (top < margin) top = r.bottom + 10;
    tipEl.style.left = `${Math.round(left)}px`;
    tipEl.style.top = `${Math.round(top)}px`;
}

function initTips() {
    if (!HOVER_TIPS || !els.markers) return;
    els.markers.addEventListener('pointerover', (event) => {
        if (event.pointerType !== 'mouse' || pan?.moved || mode) return;
        const marker = event.target.closest('.plan-marker[data-code]');
        if (marker) showTip(marker);
    });
    els.markers.addEventListener('pointerout', (event) => {
        const marker = event.target.closest('.plan-marker[data-code]');
        if (marker && !marker.contains(event.relatedTarget)) hideTip();
    });
    els.viewport?.addEventListener('scroll', hideTip, { passive: true });
    els.markers.addEventListener('click', hideTip);
}

// La manito solo aparece cuando hay plano escondido que recorrer
function updatePanCursor() {
    const viewport = els.viewport;
    if (!viewport) return;
    const pannable = viewport.scrollWidth > viewport.clientWidth + 1 || viewport.scrollHeight > viewport.clientHeight + 1;
    viewport.classList.toggle('can-pan', pannable);
}

// Dos toques/clics seguidos en el mismo lugar: acerca ahí, o vuelve al plano completo si ya hay zoom.
// No actúa sobre un punto (eso abre su ficha), al colocar un punto, ni justo después de un pellizco.
function handleTap(event) {
    const target = event.target;
    if (mode || target.closest?.('.plan-marker, .plan-handle, button, input, select, textarea, a') || Date.now() - lastPinchEnd < 400) {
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
    const anchor = { x: event.clientX, y: event.clientY };
    if (zoom > ZOOM_MIN + 0.01) {
        userZoom(ZOOM_MIN);
    } else {
        userZoom(TAP_ZOOM, anchor);
        // El lugar tocado queda al centro de lo que se ve
        const viewport = els.viewport;
        const rect = viewport.getBoundingClientRect();
        viewport.scrollLeft += anchor.x - (rect.left + viewport.clientWidth / 2);
        viewport.scrollTop += anchor.y - (rect.top + viewport.clientHeight / 2);
    }
}

const touchDistance = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
const touchMiddle = (touches) => ({ x: (touches[0].clientX + touches[1].clientX) / 2, y: (touches[0].clientY + touches[1].clientY) / 2 });

function initGestures() {
    const viewport = els.viewport;
    if (!viewport) return;
    // Dos dedos: zoom del plano (no de la página)
    viewport.addEventListener('touchstart', (event) => {
        if (event.touches.length === 2) {
            pinch = { distance: touchDistance(event.touches), zoom };
            event.preventDefault();
        }
    }, { passive: false });
    viewport.addEventListener('touchmove', (event) => {
        if (!pinch || event.touches.length !== 2) return;
        event.preventDefault();
        userZoom(pinch.zoom * touchDistance(event.touches) / pinch.distance, touchMiddle(event.touches));
    }, { passive: false });
    const endPinch = (event) => {
        if (pinch && event.touches.length < 2) {
            pinch = null;
            lastPinchEnd = Date.now();
        }
    };
    viewport.addEventListener('touchend', endPinch);
    viewport.addEventListener('touchcancel', endPinch);
    // Doble toque con el dedo (el mouse pasa por la manito de abajo)
    let touchTap = null;
    viewport.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse') return;
        touchTap = event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY, time: Date.now() } : null;
    });
    viewport.addEventListener('pointerup', (event) => {
        if (event.pointerType === 'mouse' || !touchTap || touchTap.id !== event.pointerId) return;
        const still = Math.hypot(event.clientX - touchTap.x, event.clientY - touchTap.y) < 12 && Date.now() - touchTap.time < 350;
        touchTap = null;
        if (still) handleTap(event);
    });
    // Computadora: arrastrar con el botón izquierdo desplaza el plano; un clic sin mover sigue colocando o abriendo el punto
    viewport.addEventListener('pointerdown', (event) => {
        if (event.pointerType !== 'mouse' || event.button !== 0) return;
        if (event.target.closest('#plan-pending, #plan-handle, button, input, select, textarea, a')) return;
        if (!viewport.classList.contains('can-pan')) {
            // Sin plano que recorrer, un clic simple igual puede ser la mitad de un doble clic
            pan = { id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false, fixed: true };
            return;
        }
        // Sin esto el navegador arrastra la imagen o selecciona texto
        event.preventDefault();
        pan = { id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false };
    });
    viewport.addEventListener('pointermove', (event) => {
        if (!pan || event.pointerId !== pan.id || pan.fixed) return;
        const dx = event.clientX - pan.x;
        const dy = event.clientY - pan.y;
        if (!pan.moved) {
            if (Math.abs(dx) + Math.abs(dy) < 5) return;
            pan.moved = true;
            viewport.setPointerCapture?.(event.pointerId);
            viewport.classList.add('panning');
        }
        viewport.scrollLeft = pan.left - dx;
        viewport.scrollTop = pan.top - dy;
    });
    const endPan = (event) => {
        if (!pan || event.pointerId !== pan.id) return;
        const moved = pan.moved;
        if (moved) lastPanEnd = Date.now();
        pan = null;
        viewport.classList.remove('panning');
        if (!moved) handleTap(event);
    };
    viewport.addEventListener('pointerup', endPan);
    viewport.addEventListener('pointercancel', endPan);
    window.addEventListener('resize', updatePanCursor);
    els.image?.addEventListener('load', updatePanCursor);
    // Computadora: Ctrl + rueda (o pellizco en el trackpad)
    viewport.addEventListener('wheel', (event) => {
        if (!event.ctrlKey) return;
        event.preventDefault();
        userZoom(zoom * Math.exp(-event.deltaY * 0.01), { x: event.clientX, y: event.clientY });
    }, { passive: false });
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
    // Al abrir la sección el plano recién se ve: la poignée se recoloca según lo visible
    els.card.addEventListener('section-open', () => requestAnimationFrame(placeHandle));
    els.etage?.addEventListener('change', () => showPlan(els.etage.value));
    els.zoomIn?.addEventListener('click', () => userZoom(zoom * ZOOM_STEP));
    els.zoomOut?.addEventListener('click', () => userZoom(zoom / ZOOM_STEP));
    els.zoomFit?.addEventListener('click', () => userZoom(1));
    initGestures();
    initTips();
    initNudge();
    // La ficha se pliega, se cierra o cambia de alto: el plano aprovecha el espacio
    if (els.viewport && 'ResizeObserver' in window) new ResizeObserver(() => followViewport()).observe(els.viewport);
    initExpand();
    syncGridButton();
    els.gridBtn?.addEventListener('click', () => setGridOn(!gridOn));
    els.rotateBtn?.addEventListener('click', rotatePlan);
    els.legend?.addEventListener('click', (event) => {
        if (event.target.closest('[data-replaced-toggle]')) {
            remember(PLAN_ONLY_REPLACED_KEY, onlyReplaced() ? '0' : '1');
            renderPlanMarkers();
        } else if (event.target.closest('[data-problems-toggle]')) {
            remember(PLAN_PROBLEMS_KEY, problemsEnabled() ? '0' : '1');
            renderPlanMarkers();
        }
    });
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
    els.unplaced?.addEventListener('click', (event) => {
        if (event.target.closest('[data-series-start]')) {
            startSeries();
            return;
        }
        const chip = event.target.closest('[data-place]');
        if (!chip) return;
        hidePanel();
        selectedCode = '';
        startMode({ type: 'move', code: chip.dataset.place });
    });
    setZoom(1);
}
