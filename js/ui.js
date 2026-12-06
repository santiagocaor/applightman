// js/ui.js
import { getCategoryColor, escapeHtml, localDateString, parseRecordDate, sortRecords, groupHistory, orderHistoryItems, historyTotals, recordsToCsv, docReference, DOC_LABELS, visitSummary, recentReferences, mostUsedReferences, etagesForLocataire, etageKey, docNumberIssue, docNumberHint, DOC_NUMBER_DIGITS, filterByLocation, locationTrackingStart, normalizeZone, normalizePointNumber, zonesForEtage, pointNumbersForZone, pointHint, pointCode } from './utils.js';
import * as store from './store.js';
import { deleteRecord } from './api.js';

export const elements = {
    form: document.getElementById('record-form'),
    loader: document.getElementById('loader'),
    loaderText: document.getElementById('loader-text'),
    configInput: document.getElementById('api-url'),
    configTokenInput: document.getElementById('api-token'),
    saveConfigBtn: document.getElementById('save-config-btn'),
    connStatus: document.getElementById('connection-status'),
    syncBtn: document.getElementById('sync-btn'),
    dateInput: document.getElementById('date'),
    dateDisplay: document.getElementById('date-display'),
    catSelect: document.getElementById('categorie'),
    idInput: document.getElementById('id_item'),
    descSelect: document.getElementById('description'),
    quantiteInput: document.getElementById('quantite'),
    noteInput: document.getElementById('note'),
    tacheSelect: document.getElementById('tache'),
    groupBon: document.getElementById('group-bon'),
    groupSoumission: document.getElementById('group-soumission'),
    groupTacheNum: document.getElementById('group-tache-num'),
    locataireSelect: document.getElementById('locataire'),
    etageSelect: document.getElementById('etage'),
    zoneInput: document.getElementById('zone'),
    numPointInput: document.getElementById('num_point'),
    numBonInput: document.getElementById('num_bon'),
    numSoumissionInput: document.getElementById('num_soumission'),
    numTacheInput: document.getElementById('num_tache'),
    historyContainer: document.getElementById('history-container'),
    syncBadge: document.getElementById('sync-badge'),
    syncStatus: document.getElementById('sync-status'),
    keepVisitInput: document.getElementById('keep-visit'),
    seriesModeInput: document.getElementById('series-mode'),
    seriesBar: document.getElementById('series-bar'),
    seriesCount: document.getElementById('series-count'),
    historySort: document.getElementById('history-sort'),
    recentRefs: document.getElementById('recent-refs'),
    visitSummary: document.getElementById('visit-summary'),
    historyGroupToggle: document.getElementById('history-group'),
    historyExportBtn: document.getElementById('btn-export-history'),
    historyActiveFilters: document.getElementById('history-active-filters'),
    filterMonth: document.getElementById('filter-month'),
    filterEtage: document.getElementById('filter-etage'),
    filterLocataire: document.getElementById('filter-locataire'),
    filterTache: document.getElementById('filter-tache'),
    filterCategorie: document.getElementById('filter-categorie'),
    filterDescription: document.getElementById('filter-description'),
    clearFiltersBtn: document.getElementById('clear-filters-btn'),
    searchHistory: document.getElementById('search-history'),
    historySummary: document.getElementById('history-summary'),
    reloadAppBtn: document.getElementById('reload-app-btn'),
    
    statAvg: document.getElementById('stat-avg'),
    statTopEtage: document.getElementById('stat-top-etage'),
    statTopProduct: document.getElementById('stat-top-product'),
    statTotal: document.getElementById('stat-total'),
    statsDataNotice: document.getElementById('stats-data-notice'),

    filterHistoryMonth: document.getElementById('filter-history-month'),
    filterHistoryEtage: document.getElementById('filter-history-etage'),
    filterHistoryLocataire: document.getElementById('filter-history-locataire'),
    filterHistoryTache: document.getElementById('filter-history-tache'),
    filterHistoryCategorie: document.getElementById('filter-history-categorie'),
    filterHistoryPoint: document.getElementById('filter-history-point'),
    clearHistoryFiltersBtn: document.getElementById('clear-history-filters-btn'),
    
    noteTextInput: document.getElementById('note-text'),
    saveNoteBtn: document.getElementById('save-note-btn'),
    notesListContainer: document.getElementById('notes-list-container')
};

const HISTORY_PAGE_SIZE = 150;
let lastFilteredHistory = [];
let historyVisibleCount = HISTORY_PAGE_SIZE;
let historyFilterKey = "";

// Cambia de vista y marca la pestaña activa, también para lectores de pantalla
export function setActiveView(targetId) {
    document.querySelectorAll('.nav-item').forEach(item => {
        const isActive = item.getAttribute('data-target') === targetId;
        item.classList.toggle('active', isActive);
        if (isActive) {
            item.setAttribute('aria-current', 'page');
        } else {
            item.removeAttribute('aria-current');
        }
    });
    document.querySelectorAll('.view').forEach(view => {
        view.classList.toggle('active', view.id === targetId);
    });
}

export function setConnectionStatus(text, isOk) {
    if (!elements.connStatus) return;
    elements.connStatus.textContent = text;
    elements.connStatus.className = `status-badge ${isOk ? 'success' : 'error'}`;
}

export function showToast(message, type = 'success', { actionLabel = '', onAction = null, duration = 0 } = {}) {
    const existing = document.getElementById('custom-toast');
    if (existing) existing.remove();

    const iconMap = {
        'success': 'check_circle',
        'error': 'cancel',
        'warning': 'warning',
        'info': 'info'
    };

    const toast = document.createElement('div');
    toast.id = 'custom-toast';
    toast.className = 'toast-container';
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.innerHTML = `
        <span aria-hidden="true" class="material-symbols-rounded toast-icon ${type}">${iconMap[type] || iconMap.info}</span>
        <span style="font-weight: 500; font-size: 0.95rem;">${escapeHtml(message)}</span>
        ${actionLabel ? `<button type="button" class="toast-action">${escapeHtml(actionLabel)}</button>` : ''}
    `;

    document.body.appendChild(toast);
    setTimeout(() => toast.classList.add('show'), 10);

    let hideTimer = null;
    const dismiss = () => {
        clearTimeout(hideTimer);
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 400);
    };
    hideTimer = setTimeout(dismiss, duration || 3500);

    const actionButton = toast.querySelector('.toast-action');
    if (actionButton) {
        actionButton.addEventListener('click', () => {
            dismiss();
            if (onAction) onAction();
        });
    }
}

// Aviso tras guardar con "Annuler" unos segundos, que borra la línea recién guardada
export function showSavedToast(message, type, uuid) {
    showToast(message, type, uuid
        ? { actionLabel: 'Annuler', onAction: () => deleteRecord(uuid), duration: 8000 }
        : {});
}

export function showConfirm(message) {
    return new Promise((resolve) => {
        const existing = document.getElementById('custom-confirm');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.id = 'custom-confirm';
        overlay.className = 'confirm-overlay';

        // Se vuelve al control de origen al cerrar; el foco inicial va a "Annuler", la opción segura
        const previouslyFocused = document.activeElement;

        overlay.innerHTML = `
            <div class="confirm-box" role="alertdialog" aria-modal="true" aria-labelledby="custom-confirm-text">
                <div class="confirm-content">
                    <span aria-hidden="true" class="material-symbols-rounded confirm-icon">warning</span>
                    <p id="custom-confirm-text">${escapeHtml(message)}</p>
                </div>
                <div class="confirm-actions">
                    <button type="button" class="btn-cancel">Annuler</button>
                    <button type="button" class="btn-confirm">Confirmer</button>
                </div>
            </div>
        `;
        
        document.body.appendChild(overlay);
        
        setTimeout(() => overlay.classList.add('show'), 10);
        
        const cancelButton = overlay.querySelector('.btn-cancel');
        const confirmButton = overlay.querySelector('.btn-confirm');

        const close = (result) => {
            overlay.classList.remove('show');
            if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus();
            setTimeout(() => {
                overlay.remove();
                resolve(result);
            }, 300);
        };

        cancelButton.addEventListener('click', () => close(false));
        confirmButton.addEventListener('click', () => close(true));

        // Teclado: Escape cancela y Tab se queda dentro del diálogo
        overlay.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                close(false);
            } else if (e.key === 'Tab') {
                e.preventDefault();
                (document.activeElement === cancelButton ? confirmButton : cancelButton).focus();
            }
        });
        cancelButton.focus();
    });
}


export function showLoader(msg = "Chargement...") {
    if (!elements.loader) return;
    elements.loaderText.textContent = msg;
    elements.loader.classList.remove('hidden');
}

export function hideLoader() {
    if (!elements.loader) return;
    elements.loader.classList.add('hidden');
}

export function populateSelect(id, values) {
    const selectElement = document.getElementById(id);
    if (!selectElement) return;
    
    // Rellenar la lista no debe borrar lo que el usuario ya eligió
    const previousValue = selectElement.value;
    const placeholder = selectElement.options[0] ? selectElement.options[0].cloneNode(true) : null;
    selectElement.innerHTML = '';
    if (placeholder) selectElement.appendChild(placeholder);

    const uniqueValues = [...new Set((values || []).map(v => v !== undefined && v !== null ? String(v).trim() : '').filter(Boolean))];
    uniqueValues.forEach(val => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = val;
        selectElement.appendChild(opt);
    });

    if ([...selectElement.options].some(opt => opt.value === previousValue)) {
        selectElement.value = previousValue;
    }
}

// Los artículos con la misma descripción se distinguen por su ID
export function populateDescriptionSelect(opciones) {
    const selectElement = elements.descSelect;
    if (!selectElement) return;

    const previousDesc = selectElement.value;
    const previousId = elements.idInput ? elements.idInput.value : "";
    const placeholder = selectElement.options[0] ? selectElement.options[0].cloneNode(true) : null;
    selectElement.innerHTML = '';
    if (placeholder) selectElement.appendChild(placeholder);

    const seen = new Set();
    const items = (opciones || []).filter(opt => {
        const key = `${opt.description}\u0000${opt.id}`;
        if (!opt.description || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const descCounts = {};
    items.forEach(opt => {
        descCounts[opt.description] = (descCounts[opt.description] || 0) + 1;
    });

    items.forEach(item => {
        const opt = document.createElement('option');
        opt.value = item.description;
        opt.dataset.id = item.id;
        opt.textContent = descCounts[item.description] > 1 && item.id ? `${item.description} — ${item.id}` : item.description;
        selectElement.appendChild(opt);
    });

    selectDescription(previousDesc, previousId);
}

export function selectDescription(description, id) {
    if (!elements.descSelect) return;
    const options = [...elements.descSelect.options];
    const match = options.find(opt => opt.value === description && opt.dataset.id === id)
        || options.find(opt => opt.value === description);
    if (match) match.selected = true;
}

export function populateAllSelects() {
    if (!store.appOptions) return;

    populateSelect('tache', store.appOptions.tache || []);
    populateSelect('locataire', store.appOptions.locataire || []);
    refreshEtageOptions();

    const allCategories = [...new Set(store.appOptions.opciones.map(opt => opt.categorie).filter(Boolean))];
    populateSelect('categorie', allCategories);

    const selectedCat = elements.catSelect ? elements.catSelect.value : "";
    populateDescriptionSelect(selectedCat
        ? store.appOptions.opciones.filter(opt => opt.categorie === selectedCat)
        : store.appOptions.opciones);

    if (elements.idInput && elements.descSelect && !elements.descSelect.value) elements.idInput.value = "";

    renderRecentRefs();
    // Sin motivo marcado (primera carga o formulario vacío) se propone el primero; al editar no se impone ninguno
    renderMotifOptions(selectedMotif() || (store.editingRecordUuid ? '' : defaultMotif()));
    fillProduitsDatalist();
    restoreDraftIfEmpty();
}

export function updateDateDisplay() {
    if (!elements.dateDisplay || !elements.dateInput) return;
    const val = elements.dateInput.value;
    if (val) {
        const parts = val.split('-');
        if (parts.length === 3) {
            const year = parts[0];
            const monthIndex = parseInt(parts[1], 10) - 1;
            const day = parseInt(parts[2], 10);
            
            const months = ["janv", "févr", "mars", "avr", "mai", "juin", "juil", "août", "sept", "oct", "nov", "déc"];
            
            elements.dateDisplay.textContent = `${day}-${months[monthIndex]}-${year}`;
            elements.dateDisplay.classList.remove('placeholder-active');
            return;
        }
    }
    elements.dateDisplay.textContent = "Sélectionnez la date";
    elements.dateDisplay.classList.add('placeholder-active');
}

// Aviso visible en el encabezado cuando no hay conexión o quedan registros sin enviar
function updateSyncStatus() {
    const pill = elements.syncStatus;
    if (!pill) return;
    const pending = store.syncQueue.length;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (!offline && pending === 0) {
        pill.classList.add('hidden-field');
        return;
    }
    const pendingText = `${pending} en attente`;
    const text = offline ? (pending > 0 ? `Hors ligne · ${pendingText}` : 'Hors ligne') : pendingText;
    pill.innerHTML = `<span aria-hidden="true" class="material-symbols-rounded">${offline ? 'cloud_off' : 'sync_problem'}</span><span>${escapeHtml(text)}</span>`;
    pill.title = offline ? 'Pas de connexion : les enregistrements seront envoyés au retour du réseau' : 'Toucher pour synchroniser maintenant';
    pill.classList.remove('hidden-field');
}

export function updateSyncBadge() {
    if (elements.syncBadge) {
        if (store.syncQueue.length > 0) {
            elements.syncBadge.textContent = store.syncQueue.length;
            elements.syncBadge.classList.remove('hidden');
        } else {
            elements.syncBadge.classList.add('hidden');
        }
    }
    updateSyncStatus();
    updateSeriesUi();
}

export function shouldKeepVisit() {
    return Boolean(elements.keepVisitInput && elements.keepVisitInput.checked) || isSeriesMode();
}

// ---------- Saisie en série ----------
// Solo con Google Sheets configurado: sin él, cada línea ya se guarda al instante en el teléfono
export function isSeriesMode() {
    return Boolean(elements.seriesModeInput && elements.seriesModeInput.checked && store.apiUrl && !store.editingRecordUuid);
}

// Última línea añadida a la serie: la barra permite anularla (en vez de un aviso que tapa el botón)
let lastSeriesLine = null;
export function setLastSeriesLine(record) {
    lastSeriesLine = record ? { uuid: record.uuid, label: record.point || record.description || record.id_item || '' } : null;
    updateSeriesUi();
    if (record && elements.seriesBar) {
        elements.seriesBar.classList.remove('flash');
        void elements.seriesBar.offsetWidth;
        elements.seriesBar.classList.add('flash');
    }
}

export function undoLastSeriesLine() {
    if (!lastSeriesLine || !store.isPendingRecord(lastSeriesLine.uuid)) return;
    const { uuid } = lastSeriesLine;
    lastSeriesLine = null;
    deleteRecord(uuid);
}

// Botón de guardar y barra "N lignes à envoyer · Envoyer"
export function updateSeriesUi() {
    const on = isSeriesMode();
    placeMotifForSeries(on);
    const pending = store.syncQueue.length;
    if (elements.seriesBar) {
        elements.seriesBar.classList.toggle('hidden-field', !(on || pending > 0) || pending === 0);
        const last = lastSeriesLine && store.isPendingRecord(lastSeriesLine.uuid) ? lastSeriesLine : null;
        if (elements.seriesCount) {
            elements.seriesCount.textContent = `${pending} ligne${pending > 1 ? 's' : ''} à envoyer${last && last.label ? ` · dernière : ${last.label}` : ''}`;
        }
        document.getElementById('series-undo-btn')?.classList.toggle('hidden-field', !last);
    }
    const submitBtn = elements.form ? elements.form.querySelector('button[type="submit"]') : null;
    if (submitBtn && !store.editingRecordUuid) {
        submitBtn.innerHTML = on
            ? '<span aria-hidden="true" class="material-symbols-rounded">playlist_add</span> Ajouter à la série'
            : '<span aria-hidden="true" class="material-symbols-rounded">save</span> Enregistrer';
    }
}

// Artículo y cantidad que se conservan de una línea a la siguiente en la serie
export function seriesSnapshot() {
    const option = elements.descSelect ? elements.descSelect.selectedOptions[0] : null;
    return {
        categorie: elements.catSelect ? elements.catSelect.value : '',
        id: option && option.value ? (option.dataset.id || '') : '',
        description: option && option.value ? option.value : '',
        quantite: elements.quantiteInput ? elements.quantiteInput.value : ''
    };
}

export function restoreSeriesSnapshot(snapshot) {
    if (!snapshot) return;
    if (snapshot.description || snapshot.id) applyRecentReference(snapshot);
    if (elements.quantiteInput && snapshot.quantite) elements.quantiteInput.value = snapshot.quantite;
    scheduleDraftSave();
}

// Tras añadir una línea: el cursor va al N° point y la página deja arriba el punto, con el motivo debajo
export function focusNextPoint() {
    const input = elements.numPointInput;
    if (!input) return;
    input.focus({ preventScroll: true });
    const group = document.getElementById('group-point') || input;
    const header = document.querySelector('header');
    const offset = (header ? header.getBoundingClientRect().height : 0) + 12;
    window.scrollTo({ top: Math.max(0, group.getBoundingClientRect().top + window.scrollY - offset), behavior: 'smooth' });
}

// En serie, lo que cambia en cada línea va junto: el motivo (y el producto retirado) justo debajo del punto
let motifHome = null;
function placeMotifForSeries(on) {
    const motif = document.getElementById('group-motif');
    const retire = document.getElementById('group-produit-retire');
    const point = document.getElementById('group-point');
    if (!motif || !point) return;
    if (!motifHome) motifHome = { parent: motif.parentNode, next: retire ? retire.nextSibling : motif.nextSibling };
    if (on) {
        if (point.nextElementSibling !== motif) {
            point.after(motif);
            if (retire) motif.after(retire);
        }
    } else if (motif.parentNode !== motifHome.parent || (retire ? retire.nextSibling : motif.nextSibling) !== motifHome.next) {
        motifHome.parent.insertBefore(motif, motifHome.next);
        if (retire) motif.after(retire);
    }
}

// ---------- Saisie: borrador, artículos recientes y resumen de la visita ----------
const DRAFT_FIELDS = ['date', 'tache', 'num_bon', 'num_soumission', 'num_tache', 'locataire', 'etage', 'zone', 'num_point', 'categorie', 'description', 'id_item', 'quantite', 'note', 'motif', 'produit_retire'];
const DRAFT_CONTENT_FIELDS = ['tache', 'num_bon', 'num_soumission', 'num_tache', 'locataire', 'etage', 'zone', 'num_point', 'categorie', 'description', 'note', 'produit_retire'];
let draftTimer = null;
let restoringDraft = false;
let recentList = [];

function readFormValues() {
    const values = {};
    DRAFT_FIELDS.forEach(name => {
        const field = elements.form ? elements.form.elements[name] : null;
        values[name] = field ? String(field.value ?? '') : '';
    });
    return values;
}

function hasDraftContent(values) {
    return DRAFT_CONTENT_FIELDS.some(name => values[name]) || Boolean(values.quantite && values.quantite !== '1');
}

function cancelDraftSave() {
    clearTimeout(draftTimer);
    draftTimer = null;
}

function saveDraftNow() {
    cancelDraftSave();
    if (!elements.form || restoringDraft || store.editingRecordUuid) return;
    const values = readFormValues();
    if (hasDraftContent(values)) {
        store.setDraft(values);
    } else {
        store.clearDraft();
    }
}

function scheduleDraftSave() {
    if (restoringDraft) return;
    cancelDraftSave();
    draftTimer = setTimeout(saveDraftNow, 400);
}

// Devuelve al formulario lo que se estaba escribiendo, solo si el formulario está vacío
function restoreDraftIfEmpty() {
    if (!elements.form || store.editingRecordUuid) return;
    if (hasDraftContent(readFormValues())) return;
    const draft = store.getDraft();
    if (!draft || !hasDraftContent(draft)) return;

    restoringDraft = true;
    try {
        if (draft.date && elements.dateInput) {
            elements.dateInput.value = draft.date;
            updateDateDisplay();
        }
        setLocataireAndEtage(draft.locataire, draft.etage);
        setPoint(draft.zone, draft.num_point);
        if (elements.tacheSelect && draft.tache) {
            elements.tacheSelect.value = draft.tache;
            // El cambio de tarea muestra el campo de número correspondiente (y lo vacía): el número se pone después
            elements.tacheSelect.dispatchEvent(new Event('change'));
            if (elements.numBonInput) elements.numBonInput.value = draft.num_bon || '';
            if (elements.numSoumissionInput) elements.numSoumissionInput.value = draft.num_soumission || '';
            if (elements.numTacheInput) elements.numTacheInput.value = draft.num_tache || '';
        }
        if (elements.catSelect && draft.categorie) {
            elements.catSelect.value = draft.categorie;
            elements.catSelect.dispatchEvent(new Event('change'));
        }
        if (draft.description) {
            selectDescription(draft.description, draft.id_item || '');
            if (elements.idInput) elements.idInput.value = draft.id_item || '';
        }
        if (elements.quantiteInput && draft.quantite) elements.quantiteInput.value = draft.quantite;
        if (elements.noteInput) elements.noteInput.value = draft.note || '';
        if (draft.motif) setMotif(draft.motif, draft.produit_retire);
    } finally {
        restoringDraft = false;
        refreshNumberHints();
    }
    updateVisitSummary();
    if (hasDraftContent(readFormValues())) showToast("Brouillon restauré.", "info");
}

// Aviso debajo del número de bon o tournée si no tiene 9 cifras. Mientras se escribe solo se avisa si sobran
// cifras o hay caracteres raros; si faltan, al salir del campo (final). Una vez visible, se actualiza con cada tecla.
const NUMBER_FIELDS = [['numBonInput', 'bon', 'num_bon-hint'], ['numTacheInput', 'tournee', 'num_tache-hint']];

function updateNumberHint(input, kind, hintId, final) {
    const hint = document.getElementById(hintId);
    if (!input || !hint) return;
    const issue = docNumberIssue(kind, input.value);
    const show = Boolean(issue && (final || issue.chars || issue.digits > DOC_NUMBER_DIGITS));
    hint.textContent = show ? docNumberHint(kind, input.value) : '';
    hint.classList.toggle('hidden-field', !show);
    input.classList.toggle('input-warning', show);
    if (show) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
}

// Tras rellenar el formulario por código (visita, borrador, edición), los avisos se calculan como al salir del campo
export function refreshNumberHints() {
    NUMBER_FIELDS.forEach(([name, kind, hintId]) => updateNumberHint(elements[name], kind, hintId, true));
}

// --- Motivo del cambio ---
function motifList() {
    const fromSheet = store.appOptions && Array.isArray(store.appOptions.motif) ? store.appOptions.motif : [];
    return fromSheet.length > 0 ? fromSheet : store.DEFAULT_MOTIFS;
}

export function selectedMotif() {
    const checked = document.querySelector('#motif-options input[name="motif"]:checked');
    return checked ? checked.value : '';
}

// ¿Este motivo pide el producto que había antes? (columna "Produit retiré" = Oui en la hoja Motifs)
export function motifNeedsRetire(motif) {
    const name = String(motif ?? '').trim().toLowerCase();
    return Boolean(name) && motifList().some(item => item.motif.toLowerCase() === name && item.retire);
}

function updateProduitRetireField() {
    const group = document.getElementById('group-produit-retire');
    if (!group) return;
    const show = motifNeedsRetire(selectedMotif());
    group.classList.toggle('hidden-field', !show);
}

// Botones de un toque con los motivos. `selected` vacío = ninguno marcado (p. ej. al editar un registro antiguo).
// Un motivo que ya no está en la lista (renombrado en la hoja) se conserva para no perderlo al editar.
function renderMotifOptions(selected = selectedMotif()) {
    const container = document.getElementById('motif-options');
    if (!container) return;
    const motifs = motifList().map(item => item.motif);
    const current = String(selected ?? '').trim();
    if (current && !motifs.some(name => name.toLowerCase() === current.toLowerCase())) motifs.push(current);
    container.innerHTML = motifs.map(name => `
        <label class="motif-chip">
            <input type="radio" name="motif" value="${escapeHtml(name)}"${name.toLowerCase() === current.toLowerCase() ? ' checked' : ''}>
            <span>${escapeHtml(name)}</span>
        </label>`).join('');
    updateProduitRetireField();
}

// Motivo de una línea nueva: el primero de la lista (normalmente "Grillée")
function setMotif(motif, produitRetire = '') {
    renderMotifOptions(motif);
    const input = document.getElementById('produit_retire');
    if (input) input.value = produitRetire || '';
    updateProduitRetireField();
}

function defaultMotif() {
    return motifList()[0] ? motifList()[0].motif : '';
}

// Sugerencias para "Produit retiré": las descripciones del catálogo (también se puede escribir otra cosa)
function fillProduitsDatalist() {
    const list = document.getElementById('produits-catalogue');
    if (!list) return;
    const names = [...new Set((store.appOptions.opciones || []).map(opt => String(opt.description || '').trim()).filter(Boolean))];
    list.innerHTML = names.map(name => `<option value="${escapeHtml(name)}"></option>`).join('');
}

// Con "Afficher tous les étages" se ven todos los pisos hasta que se cambie de locataire
let showAllEtages = false;

// Lista de pisos del formulario: solo los del locataire elegido (columna "Étages" de la hoja Locataire).
// `keep` es el piso que debe seguir disponible (el ya elegido, el de un borrador o el del registro que se edita).
export function refreshEtageOptions(keep = elements.etageSelect ? elements.etageSelect.value : '') {
    const all = (store.appOptions && store.appOptions.etage) || [];
    const locataire = elements.locataireSelect ? elements.locataireSelect.value : '';
    const filtered = etagesForLocataire(all, locataire, store.appOptions ? store.appOptions.locataireEtages : {}, keep);
    const isFiltered = !showAllEtages && filtered.length < all.length;
    populateSelect('etage', isFiltered ? filtered : all);
    if (elements.etageSelect && keep !== undefined && [...elements.etageSelect.options].some(opt => opt.value === String(keep))) {
        elements.etageSelect.value = String(keep);
    } else if (elements.etageSelect && !keep) {
        elements.etageSelect.value = '';
    }

    const note = document.getElementById('etage-filter-note');
    const text = document.getElementById('etage-filter-text');
    if (note && text) {
        text.textContent = isFiltered ? `Étages de ${locataire} (${filtered.length}).` : '';
        note.classList.toggle('hidden-field', !isFiltered);
    }
}

// Pone el locataire y el piso juntos: la lista de pisos depende del locataire
function setLocataireAndEtage(locataire, etage) {
    showAllEtages = false;
    if (elements.locataireSelect) elements.locataireSelect.value = locataire || '';
    refreshEtageOptions(etage === undefined || etage === null ? '' : String(etage));
    renderRecentRefs();
}

// Con locataire o piso elegidos: los 5 artículos más usados ahí. Sin ninguno: los 5 últimos guardados.
// Solo se proponen artículos que siguen en el catálogo, como botones de un toque.
function renderRecentRefs() {
    const container = elements.recentRefs;
    if (!container) return;
    const catalog = store.appOptions.opciones || [];
    const locataire = elements.locataireSelect ? elements.locataireSelect.value : '';
    const etage = elements.etageSelect ? elements.etageSelect.value : '';
    const label = document.getElementById('recent-label');
    if (label) {
        const where = [locataire, etage ? `étage ${etage}` : ''].filter(Boolean).join(' · ');
        label.textContent = where ? `Les plus utilisés — ${where}` : 'Articles récents';
    }
    const candidates = (locataire || etage)
        ? mostUsedReferences(store.getAllRecords(), { locataire, etage }, 15)
        : recentReferences(store.getHistory(), 15);
    recentList = candidates
        .map(entry => {
            const option = catalog.find(opt => (entry.id ? opt.id === entry.id : opt.description === entry.description));
            return option ? { id: option.id, description: option.description, categorie: option.categorie || entry.categorie } : null;
        })
        .filter(Boolean)
        .slice(0, 5);

    container.innerHTML = recentList.map((entry, index) =>
        `<button type="button" class="recent-chip" data-ref-index="${index}" title="${escapeHtml(entry.description)}">${escapeHtml(entry.description)}</button>`
    ).join('');
    const group = document.getElementById('recent-refs-group');
    if (group) group.classList.toggle('hidden-field', recentList.length === 0);
}

function applyRecentReference(entry) {
    if (!entry) return;
    if (elements.catSelect) {
        elements.catSelect.value = entry.categorie || '';
        elements.catSelect.dispatchEvent(new Event('change'));
    }
    if (!elements.descSelect) return;
    const option = [...elements.descSelect.options].find(opt => (entry.id ? opt.dataset.id === entry.id : opt.value === entry.description));
    if (option) {
        option.selected = true;
        elements.descSelect.dispatchEvent(new Event('change'));
    }
    // Los eventos de arriba no suben hasta el formulario: el borrador se actualiza aquí
    scheduleDraftSave();
}

// Lo ya anotado para el bon, la tournée o la soumission que se está escribiendo
function updateVisitSummary() {
    const el = elements.visitSummary;
    if (!el) return;
    const summary = visitSummary(store.getAllRecords(), {
        tache: elements.tacheSelect ? elements.tacheSelect.value : '',
        num_bon: elements.numBonInput ? elements.numBonInput.value : '',
        num_tache: elements.numTacheInput ? elements.numTacheInput.value : '',
        num_soumission: elements.numSoumissionInput ? elements.numSoumissionInput.value : '',
        date: elements.dateInput ? elements.dateInput.value : ''
    });
    if (!summary || summary.lines === 0) {
        el.classList.add('hidden-field');
        el.textContent = '';
        return;
    }
    el.textContent = `${DOC_LABELS[summary.kind]} #${summary.number} : ${pluralize(summary.lines, 'ligne')} et ${pluralize(summary.bulbs, 'ampoule')} déjà enregistrées ce jour-là.`;
    el.classList.remove('hidden-field');
}

// ---------- Saisie: zona y número del punto en el plano ----------
function fillDatalist(id, values) {
    const list = document.getElementById(id);
    if (!list) return;
    list.replaceChildren(...values.map(value => {
        const option = document.createElement('option');
        option.value = value;
        return option;
    }));
}

// Sugerencias: las zonas y los números ya usados en el piso elegido, en Registros o en la hoja Points
function refreshPointLists() {
    const records = [...store.getAllRecords(), ...store.getPoints()];
    const etage = elements.etageSelect ? elements.etageSelect.value : '';
    const zone = elements.zoneInput ? elements.zoneInput.value : '';
    fillDatalist('zones-list', zonesForEtage(records, etage));
    fillDatalist('points-list', pointNumbersForZone(records, etage, zone));
}

// Debajo de los campos: el código que se guardará (10-Z24-05) o lo que falta para formarlo
export function updatePointHint() {
    const hint = document.getElementById('point-hint');
    if (!hint) return;
    const etage = elements.etageSelect ? elements.etageSelect.value : '';
    const { text, warning } = pointHint(etage, elements.zoneInput?.value, elements.numPointInput?.value);
    const known = store.findPoint(pointCode(etage, elements.zoneInput?.value, elements.numPointInput?.value));
    hint.textContent = known && known.emplacement ? `${text} · ${known.emplacement}` : text;
    hint.classList.toggle('field-warning', warning);
    hint.classList.toggle('is-code', Boolean(text) && !warning && text.startsWith('Point'));
}

function setPoint(zone, number) {
    if (elements.zoneInput) elements.zoneInput.value = normalizeZone(zone);
    if (elements.numPointInput) elements.numPointInput.value = normalizePointNumber(number);
    refreshPointLists();
    updatePointHint();
}

// Desde la ficha de un punto: abre Saisie con su piso, zona, número, artículo y cantidad.
// Se conservan la tarea y el bon, para registrar varios puntos de la misma visita.
export function prefillFromPoint(point) {
    if (!point || !elements.form) return false;
    if (store.editingRecordUuid) {
        setActiveView('view-registro');
        showToast("Terminez ou annulez la modification en cours avant d'enregistrer un autre point.", 'error');
        return false;
    }
    setActiveView('view-registro');
    const etage = String(point.etage ?? '');
    const all = (store.appOptions && store.appOptions.etage) || [];
    const locataire = elements.locataireSelect ? elements.locataireSelect.value : '';
    const etagesOfLocataire = etagesForLocataire(all, locataire, store.appOptions ? store.appOptions.locataireEtages : {});
    // Si el locataire elegido no ocupa ese piso, se vacía: hay que elegir el del punto
    const clearLocataire = locataire && !etagesOfLocataire.some(value => value.toLowerCase() === etage.trim().toLowerCase());
    setLocataireAndEtage(clearLocataire ? '' : locataire, etage);
    setPoint(point.zone, point.num_point);
    if (point.id_item || point.description) {
        applyRecentReference({ categorie: point.categorie, id: point.id_item, description: point.description });
    }
    if (elements.quantiteInput) elements.quantiteInput.value = point.quantite === '' || point.quantite === undefined ? 1 : point.quantite;
    scheduleDraftSave();
    const missing = [
        clearLocataire ? 'le locataire' : '',
        (point.id_item || point.description) ? '' : "l'article",
        'la tâche',
        'son numéro',
        'le motif'
    ].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' et $1');
    showToast(`Point ${point.point} prêt. Complétez ${missing}.`, 'success');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return true;
}

// Punto ya conocido en la hoja Points: si aún no se eligió artículo, se proponen el suyo y su cantidad.
// Nunca se reemplaza lo que ya se eligió, ni al modificar un registro.
function applyPointDefaults() {
    if (store.editingRecordUuid || !elements.catSelect || !elements.descSelect) return;
    const etage = elements.etageSelect ? elements.etageSelect.value : '';
    const point = store.findPoint(pointCode(etage, elements.zoneInput?.value, elements.numPointInput?.value));
    // En serie el artículo de la línea anterior sigue elegido: el del punto conocido lo sustituye
    const series = isSeriesMode();
    if (!point || (!point.id_item && !point.description) || (elements.descSelect.value && !series)) return;
    const current = elements.descSelect.selectedOptions[0];
    if (series && current && current.value && (point.id_item ? current.dataset.id === point.id_item : current.value === point.description)) {
        if (point.quantite !== '' && elements.quantiteInput) elements.quantiteInput.value = point.quantite;
        return;
    }
    if (point.categorie && elements.catSelect.value !== point.categorie) {
        elements.catSelect.value = point.categorie;
        elements.catSelect.dispatchEvent(new Event('change'));
    }
    const option = [...elements.descSelect.options].find(opt => (point.id_item ? opt.dataset.id === point.id_item : opt.value === point.description));
    if (!option) return;
    option.selected = true;
    elements.descSelect.dispatchEvent(new Event('change'));
    if (point.quantite !== '' && elements.quantiteInput) elements.quantiteInput.value = point.quantite;
    showToast(series ? `Point ${point.point} : ${point.description || point.id_item}${point.quantite !== '' ? ` × ${point.quantite}` : ''}.` : `Article et quantité du point ${point.point} proposés. Vérifiez-les avant d'enregistrer.`, 'success');
    scheduleDraftSave();
}

function initPointFields() {
    if (elements.zoneInput) {
        elements.zoneInput.addEventListener('input', () => {
            refreshPointLists();
            updatePointHint();
        });
        // "24" queda "Z24" al salir del campo
        elements.zoneInput.addEventListener('change', () => {
            elements.zoneInput.value = normalizeZone(elements.zoneInput.value);
            refreshPointLists();
            updatePointHint();
            applyPointDefaults();
        });
    }
    if (elements.numPointInput) {
        elements.numPointInput.addEventListener('input', updatePointHint);
        elements.numPointInput.addEventListener('change', () => {
            elements.numPointInput.value = normalizePointNumber(elements.numPointInput.value);
            updatePointHint();
            applyPointDefaults();
        });
    }
    if (elements.etageSelect) {
        elements.etageSelect.addEventListener('change', () => {
            refreshPointLists();
            updatePointHint();
        });
    }
    refreshPointLists();
    updatePointHint();
}

export function initEntryForm() {
    if (!elements.form) return;
    const onFormChange = () => {
        updateVisitSummary();
        scheduleDraftSave();
    };
    elements.form.addEventListener('input', onFormChange);
    elements.form.addEventListener('change', onFormChange);
    // Al cambiar de locataire, la lista de pisos se reduce a los suyos; si el piso elegido no es suyo, se vacía
    if (elements.locataireSelect) {
        elements.locataireSelect.addEventListener('change', () => {
            showAllEtages = false;
            const etage = elements.etageSelect ? elements.etageSelect.value : '';
            const allowed = etagesForLocataire(store.appOptions.etage || [], elements.locataireSelect.value, store.appOptions.locataireEtages);
            refreshEtageOptions(allowed.includes(etage) ? etage : '');
            renderRecentRefs();
        });
    }
    if (elements.etageSelect) elements.etageSelect.addEventListener('change', renderRecentRefs);
    initPointFields();
    NUMBER_FIELDS.forEach(([name, kind, hintId]) => {
        const input = elements[name];
        if (!input) return;
        input.addEventListener('input', () => {
            const hint = document.getElementById(hintId);
            updateNumberHint(input, kind, hintId, Boolean(hint && !hint.classList.contains('hidden-field')));
        });
        input.addEventListener('blur', () => updateNumberHint(input, kind, hintId, true));
    });
    const motifOptions = document.getElementById('motif-options');
    if (motifOptions) motifOptions.addEventListener('change', updateProduitRetireField);
    // Al cambiar de tarea el número se vacía: su aviso también
    if (elements.tacheSelect) elements.tacheSelect.addEventListener('change', () => setTimeout(refreshNumberHints, 0));
    const showAllButton = document.getElementById('etage-show-all');
    if (showAllButton) {
        showAllButton.addEventListener('click', () => {
            showAllEtages = true;
            refreshEtageOptions();
            if (elements.etageSelect) elements.etageSelect.focus();
        });
    }
    if (elements.recentRefs) {
        elements.recentRefs.addEventListener('click', (event) => {
            const chip = event.target.closest('[data-ref-index]');
            if (chip) applyRecentReference(recentList[Number(chip.dataset.refIndex)]);
        });
    }
}

export function resetFormAndRefresh(keepVisit = false) {
    showAllEtages = false;
    // Lo escrito ya se guardó o se descartó: el borrador anterior ya no vale
    cancelDraftSave();
    store.clearDraft();

    // form.reset() también desmarca la casilla: su estado se conserva
    const keepChecked = Boolean(elements.keepVisitInput && elements.keepVisitInput.checked);
    const seriesChecked = Boolean(elements.seriesModeInput && elements.seriesModeInput.checked);
    const visit = keepVisit ? {
        date: elements.dateInput ? elements.dateInput.value : '',
        tache: elements.tacheSelect ? elements.tacheSelect.value : '',
        numBon: elements.numBonInput ? elements.numBonInput.value : '',
        numSoumission: elements.numSoumissionInput ? elements.numSoumissionInput.value : '',
        numTache: elements.numTacheInput ? elements.numTacheInput.value : '',
        locataire: elements.locataireSelect ? elements.locataireSelect.value : '',
        etage: elements.etageSelect ? elements.etageSelect.value : '',
        // Varios puntos de la misma zona se registran seguidos: la zona se queda, el número se vacía
        zone: elements.zoneInput ? elements.zoneInput.value : '',
        // En una visita el motivo suele repetirse (p. ej. una conversión de todo un pasillo)
        motif: selectedMotif()
    } : null;

    if (elements.form) elements.form.reset();
    setMotif(defaultMotif());
    if (elements.keepVisitInput) elements.keepVisitInput.checked = keepChecked;
    if (elements.seriesModeInput) elements.seriesModeInput.checked = seriesChecked;
    if (elements.dateInput) {
        elements.dateInput.value = localDateString();
        updateDateDisplay();
    }
    if (elements.groupBon) elements.groupBon.classList.add('hidden-field');
    if (elements.groupSoumission) elements.groupSoumission.classList.add('hidden-field');
    if (elements.groupTacheNum) elements.groupTacheNum.classList.add('hidden-field');
    if (elements.numBonInput) elements.numBonInput.required = false;
    if (elements.numSoumissionInput) elements.numSoumissionInput.required = false;
    if (elements.numTacheInput) elements.numTacheInput.required = false;
    if (elements.descSelect) {
        elements.descSelect.innerHTML = '<option value="" disabled selected>Sélectionnez une description</option>';
    }
    
    populateAllSelects();
    
    if (visit) restoreVisit(visit);

    // Reset edit state
    store.setEditingRecordUuid(null);
    if (elements.form) {
        const submitBtn = elements.form.querySelector('button[type="submit"]');
        if (submitBtn) {
            submitBtn.innerHTML = '<span aria-hidden="true" class="material-symbols-rounded">save</span> Enregistrer';
        }
        const cancelBtn = document.getElementById('cancel-edit-btn');
        if (cancelBtn) {
            cancelBtn.style.display = 'none';
        }
    }

    if (!visit) setPoint('', '');
    if (visit) saveDraftNow();
    updateVisitSummary();
    refreshNumberHints();
    updateSeriesUi();
}

// Devuelve al formulario los datos de la visita para anotar otra línea del mismo bon o tournée
function restoreVisit(visit) {
    if (elements.dateInput && visit.date) {
        elements.dateInput.value = visit.date;
        updateDateDisplay();
    }
    setLocataireAndEtage(visit.locataire, visit.etage);
    setPoint(visit.zone, '');
    if (visit.motif) setMotif(visit.motif);
    if (elements.tacheSelect && visit.tache) {
        elements.tacheSelect.value = visit.tache;
        // El cambio de tarea muestra el campo de número correspondiente (y lo vacía): el número se pone después
        elements.tacheSelect.dispatchEvent(new Event('change'));
        if (elements.numBonInput) elements.numBonInput.value = visit.numBon;
        if (elements.numSoumissionInput) elements.numSoumissionInput.value = visit.numSoumission;
        if (elements.numTacheInput) elements.numTacheInput.value = visit.numTache;
    }
    refreshNumberHints();
}

const HISTORY_MONTH_NAMES = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function formatHistoryDate(value) {
    try {
        const d = parseRecordDate(value);
        if (!isNaN(d)) return `${d.getDate()} ${HISTORY_MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
    } catch (error) {
        console.warn("Date illisible :", error);
    }
    return String(value || "-");
}

// Descripción visible de un registro (la del catálogo si existe)
function historyDescription(record) {
    const foundOpt = store.appOptions.opciones.find(opt => opt.id === record.id_item);
    return (foundOpt && foundOpt.description) ? foundOpt.description : (record.description || record.id_item || 'N/A');
}

function historyActionsHtml(r) {
    const pendingLabel = r.isPending ? 'En attente de synchronisation' : 'Synchronisé';
    const syncStyle = r.isPending
        ? 'background: rgba(245, 158, 11, 0.1); color: var(--warning); border: 1px solid rgba(245, 158, 11, 0.2);'
        : 'background: rgba(16, 185, 129, 0.1); color: var(--success); border: 1px solid rgba(16, 185, 129, 0.2);';
    return `
        <div class="hr-actions">
            <div role="img" aria-label="${pendingLabel}" style="width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; border-radius: 50%; ${syncStyle}" title="${pendingLabel}">
                <span aria-hidden="true" class="material-symbols-rounded" style="font-size: 1rem;">${r.isPending ? 'cloud_upload' : 'cloud_done'}</span>
            </div>
            ${r.uuid ? `
            <button class="icon-btn edit-btn" data-uuid="${escapeHtml(r.uuid)}" style="width: 28px; height: 28px; border-radius: 50%; background: rgba(59, 130, 246, 0.1); border-color: rgba(59, 130, 246, 0.2); color: var(--primary); padding: 0; display: flex; align-items: center; justify-content: center;" title="Modifier" aria-label="Modifier cet enregistrement">
                <span aria-hidden="true" class="material-symbols-rounded" style="font-size: 1rem;">edit</span>
            </button>
            <button class="icon-btn delete-btn" data-uuid="${escapeHtml(r.uuid)}" style="width: 28px; height: 28px; border-radius: 50%; background: rgba(239, 68, 68, 0.1); border-color: rgba(239, 68, 68, 0.2); color: var(--error); padding: 0; display: flex; align-items: center; justify-content: center;" title="Supprimer" aria-label="Supprimer cet enregistrement">
                <span aria-hidden="true" class="material-symbols-rounded" style="font-size: 1rem;">delete</span>
            </button>` : ''}
        </div>`;
}

// Un dato de la tarjeta (icono + texto) en su propia casilla, para que no se mezcle con los demás
function historyFact(icon, text, extraClass = '') {
    if (!text) return '';
    return `<li class="hr-fact${extraClass ? ` ${extraClass}` : ''}"><span aria-hidden="true" class="material-symbols-rounded">${icon}</span><span>${escapeHtml(text)}</span></li>`;
}

// Tarjeta de una línea del historial: referencia y cantidad arriba, cada dato en su casilla y,
// abajo, la nota y los botones. Dentro de una visita agrupada se omite lo que ya dice la cabecera.
// Emplacement de cada punto (hoja Points), para mostrarlo y buscarlo en el historial
let emplacementByPoint = new Map();

function refreshEmplacements() {
    emplacementByPoint = new Map(store.getPoints()
        .filter(point => point.emplacement)
        .map(point => [String(point.point).toUpperCase(), point.emplacement]));
}

function recordEmplacement(record) {
    return emplacementByPoint.get(String(record.point ?? '').trim().toUpperCase()) || '';
}

function historyRowHtml(r, inGroup) {
    const doc = docReference(r);
    const docText = doc ? `${DOC_LABELS[doc.kind]}${doc.number ? ` ${doc.number}` : ''}` : String(r.tache ?? '').trim();
    const etage = etageKey(r);
    const etageText = etage ? `Étage ${etage}` : '';
    const category = [r.categorie, r.id_item].map(v => String(v ?? '').trim()).filter(Boolean).join(' · ');
    const qty = Number(r.quantite || 0);
    const retire = String(r.produit_retire ?? '').trim();
    const motifText = [String(r.motif ?? '').trim(), retire ? `avant : ${retire}` : ''].filter(Boolean).join(' · ');
    const pointText = [String(r.point ?? '').trim() || (r.zone ? `Zone ${r.zone}` : ''), recordEmplacement(r)].filter(Boolean).join(' · ');
    const facts = inGroup
        ? [historyFact('layers', etageText), historyFact('location_on', pointText), historyFact('local_offer', category), historyFact('flag', motifText)]
        : [
            historyFact('receipt_long', docText, 'hr-fact-doc'),
            historyFact('event', formatHistoryDate(r.fecha || r.date)),
            historyFact('apartment', String(r.locataire ?? '').trim()),
            historyFact('layers', etageText),
            historyFact('location_on', pointText),
            historyFact('local_offer', category),
            historyFact('flag', motifText)
        ];

    return `
        <div class="history-row" style="border-left-color: ${getCategoryColor(r.categorie)};">
            <div class="hr-head">
                <div class="hr-desc">${escapeHtml(historyDescription(r))}</div>
                <span class="hr-qty" title="Quantité" aria-label="${qty} ampoule${qty > 1 ? 's' : ''}">${escapeHtml(r.quantite)}</span>
            </div>
            <ul class="hr-facts">${facts.join('')}</ul>
            <div class="hr-foot">
                ${r.note ? `<p class="hr-note"><span aria-hidden="true" class="material-symbols-rounded">notes</span><span>${escapeHtml(r.note)}</span></p>` : '<span></span>'}
                ${historyActionsHtml(r)}
            </div>
        </div>`;
}

// Cabecera de una visita (bon, tournée o soumission) con todas sus líneas dentro
function historyGroupHtml(group, open) {
    const dateLabel = group.day ? formatHistoryDate(group.day) : '';
    const etageText = group.etages.length > 0 ? `Étage${group.etages.length > 1 ? 's' : ''} ${group.etages.join(', ')}` : '';
    const count = group.lines.length;
    return `
        <details class="history-group"${open ? ' open' : ''}>
            <summary>
                <div class="hg-main">
                    <span class="hg-title">${escapeHtml(DOC_LABELS[group.kind])} ${escapeHtml(group.number)}</span>
                    <ul class="hr-facts">${[
                        historyFact('event', dateLabel),
                        historyFact('apartment', group.locataires.join(', ')),
                        historyFact('layers', etageText)
                    ].join('')}</ul>
                </div>
                <div class="hg-side">
                    <span class="hr-qty" title="Ampoules">${group.total}</span>
                    <span class="hg-lines">${count} lignes</span>
                </div>
            </summary>
            <div class="hg-body">${group.lines.map(line => historyRowHtml(line, true)).join('')}</div>
        </details>`;
}

// Contador en el título de Filtres y barra fija con los filtros puestos (selectores y búsqueda)
function updateHistoryActiveFilters(searchText) {
    const defs = [
        [elements.filterHistoryMonth, 'Période'],
        [elements.filterHistoryEtage, 'Étage'],
        [elements.filterHistoryLocataire, 'Locataire'],
        [elements.filterHistoryTache, 'Tâche'],
        [elements.filterHistoryCategorie, 'Catégorie'],
        [elements.filterHistoryPoint, 'Emplacement']
    ];
    const selects = defs
        .filter(([control]) => control && control.value !== 'all')
        .map(([control, label]) => `${label} : ${control.selectedOptions[0] ? control.selectedOptions[0].textContent : control.value}`);
    const active = searchText ? [...selects, `Recherche : ${searchText}`] : selects;

    const count = document.getElementById('history-filters-count');
    if (count) {
        count.textContent = selects.length;
        count.classList.toggle('hidden-field', selects.length === 0);
    }

    const bar = elements.historyActiveFilters;
    if (!bar) return;
    bar.classList.toggle('hidden-field', active.length === 0);
    bar.innerHTML = active.length === 0 ? '' : `<span>Filtres actifs :</span>${active.map(text => `<span class="filter-chip">${escapeHtml(text)}</span>`).join('')}<button type="button" data-clear-history-filters>Réinitialiser</button>`;
}

function pluralize(count, singular, plural = `${singular}s`) {
    return `${count} ${count === 1 ? singular : plural}`;
}

// Filtros plegables (cerrados de inicio en pantallas pequeñas), orden y agrupación recordados
export function initHistoryControls() {
    const toggle = document.getElementById('btn-toggle-history-filters');
    const body = document.getElementById('history-filters-body');
    const chevron = document.getElementById('history-filters-chevron');
    if (toggle && body) {
        const setOpen = (open) => {
            body.classList.toggle('hidden-field', !open);
            toggle.setAttribute('aria-expanded', String(open));
            if (chevron) chevron.textContent = open ? 'expand_less' : 'expand_more';
        };
        setOpen(!(window.matchMedia && window.matchMedia('(max-width: 767px)').matches));
        toggle.addEventListener('click', () => setOpen(body.classList.contains('hidden-field')));
    }

    if (elements.historyGroupToggle) {
        elements.historyGroupToggle.checked = store.getHistoryGrouped();
        elements.historyGroupToggle.addEventListener('change', () => {
            store.setHistoryGrouped(elements.historyGroupToggle.checked);
            renderHistory();
        });
    }
    if (elements.historySort) elements.historySort.addEventListener('change', renderHistory);
    if (elements.historyExportBtn) elements.historyExportBtn.addEventListener('click', exportHistoryCsv);
}

// Descarga lo que se está viendo (con los filtros y la búsqueda actuales) como archivo CSV
export function exportHistoryCsv() {
    if (lastFilteredHistory.length === 0) {
        showToast("Aucun enregistrement à exporter.", "warning");
        return;
    }
    const csv = recordsToCsv(lastFilteredHistory, historyDescription);
    // El BOM hace que Excel lea bien los acentos
    const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lightman-historique-${localDateString()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`${pluralize(lastFilteredHistory.length, 'ligne exportée', 'lignes exportées')}.`, "success");
}

// Bajo los filtros: desde qué día cuenta "Sans emplacement"
function updatePointFilterHint(mode) {
    const hint = document.getElementById('filter-history-point-hint');
    if (!hint) return;
    const start = mode === 'missing' ? locationTrackingStart(store.getAllRecords()) : '';
    hint.textContent = mode !== 'missing' ? ''
        : start ? `Lignes sans code de point depuis le ${formatHistoryDate(start)}, premier remplacement localisé.`
        : "Aucun remplacement n'a encore de zone : rien à compléter.";
    hint.classList.toggle('hidden-field', !hint.textContent);
}

export function renderHistory() {
    if (!elements.historyContainer) return;

    const sortMode = elements.historySort ? elements.historySort.value : 'date-desc';
    let history = sortRecords(store.getAllRecords(), sortMode);
    refreshEmplacements();

    // [FIX M-7] Usar la función centralizada de filtrado en lugar de duplicar la lógica
    if (elements.filterHistoryMonth) {
        history = store.filterRecords(history, {
            month: elements.filterHistoryMonth.value,
            etage: elements.filterHistoryEtage ? elements.filterHistoryEtage.value : 'all',
            locataire: elements.filterHistoryLocataire ? elements.filterHistoryLocataire.value : 'all',
            tache: elements.filterHistoryTache ? elements.filterHistoryTache.value : 'all',
            categorie: elements.filterHistoryCategorie ? elements.filterHistoryCategorie.value : 'all'
        });
    }
    const pointMode = elements.filterHistoryPoint ? elements.filterHistoryPoint.value : 'all';
    history = filterByLocation(history, pointMode);
    updatePointFilterHint(pointMode);

    const searchText = elements.searchHistory ? elements.searchHistory.value.trim() : "";
    const searchVal = searchText.toLowerCase();
    if (searchVal !== "") {
        const searchTerms = searchVal.split(/\s+/);

        history = history.filter(r => {
            const desc = String(historyDescription(r)).toLowerCase();
            const id = String(r.id_item || "").toLowerCase();
            const etage = String(r.etage || "").trim().toLowerCase();
            const locataire = String(r.locataire || "").toLowerCase();
            const numTache = String(r.num_tache || "").toLowerCase();
            const numBon = String(r.num_bon || "").toLowerCase();
            const numSoumission = String(r.num_soumission || "").toLowerCase();
            const categorie = String(r.categorie || "").toLowerCase();
            const tache = String(r.tache || "").toLowerCase();
            const note = String(r.note || "").toLowerCase();
            const point = [r.point, r.zone, recordEmplacement(r)].map(v => String(v || "").toLowerCase()).join(' ');

            return searchTerms.every(term => {
                const isNumeric = !isNaN(term) && term.trim() !== "";
                const matchEtage = isNumeric ? (etage === term) : etage.includes(term);

                return desc.includes(term) ||
                       id.includes(term) ||
                       matchEtage ||
                       numTache.includes(term) ||
                       numBon.includes(term) ||
                       numSoumission.includes(term) ||
                       locataire.includes(term) ||
                       categorie.includes(term) ||
                       tache.includes(term) ||
                       point.includes(term) ||
                       note.includes(term);
            });
        });
    }

    lastFilteredHistory = history;
    updateHistoryActiveFilters(searchText);

    if (elements.historySummary) {
        const totals = historyTotals(history);
        const parts = [pluralize(totals.lines, 'ligne'), pluralize(totals.bulbs, 'ampoule')];
        if (totals.bons > 0) parts.push(`${pluralize(totals.bons, 'bon')} de travail`);
        if (totals.tournees > 0) parts.push(pluralize(totals.tournees, 'tournée'));
        elements.historySummary.textContent = parts.join(' · ');
    }

    if (history.length === 0) {
        elements.historyContainer.innerHTML = `
            <div class="empty-state-container">
                <span aria-hidden="true" class="material-symbols-rounded empty-icon">search</span>
                <p class="empty-text">Aucun enregistrement correspondant.</p>
            </div>
        `;
        return;
    }

    // Se dibuja por tramos: los totales y filtros siguen contando todos los registros
    const grouped = store.getHistoryGrouped();
    const filterKey = JSON.stringify([
        searchVal,
        sortMode,
        grouped,
        elements.filterHistoryMonth?.value,
        elements.filterHistoryEtage?.value,
        elements.filterHistoryLocataire?.value,
        elements.filterHistoryTache?.value,
        elements.filterHistoryCategorie?.value,
        elements.filterHistoryPoint?.value
    ]);
    if (filterKey !== historyFilterKey) {
        historyFilterKey = filterKey;
        historyVisibleCount = HISTORY_PAGE_SIZE;
    }

    const items = grouped
        ? orderHistoryItems(groupHistory(history), sortMode)
        : history.map(record => ({ type: 'single', record, total: Number(record.quantite || 0) }));
    const remainingCount = Math.max(0, items.length - historyVisibleCount);

    elements.historyContainer.innerHTML = items.slice(0, historyVisibleCount).map(item =>
        item.type === 'group' ? historyGroupHtml(item, searchVal !== '') : historyRowHtml(item.record, false)
    ).join('') + (remainingCount > 0 ? `
        <button type="button" id="history-show-more" class="btn-secondary" style="width: 100%;">
            <span aria-hidden="true" class="material-symbols-rounded">expand_more</span> Afficher plus (${remainingCount} restants)
        </button>
    ` : '');

    const showMoreBtn = document.getElementById('history-show-more');
    if (showMoreBtn) {
        showMoreBtn.addEventListener('click', () => {
            historyVisibleCount += HISTORY_PAGE_SIZE;
            renderHistory();
        });
    }

    // Agregar eventos a botones de eliminar
    const deleteBtns = elements.historyContainer.querySelectorAll('.delete-btn');
    deleteBtns.forEach(btn => {
        btn.addEventListener('click', async () => {
            const uuid = btn.getAttribute('data-uuid');
            const confirmed = await showConfirm("Voulez-vous vraiment supprimer cet enregistrement ?");
            if (confirmed) {
                await deleteRecord(uuid);
            }
        });
    });

    // Agregar eventos a botones de editar
    const editBtns = elements.historyContainer.querySelectorAll('.edit-btn');
    editBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const uuid = btn.getAttribute('data-uuid');
            const record = store.getAllRecords().find(r => r.uuid === uuid);

            if (record) {
                store.setEditingRecordUuid(uuid);
                // Switch view to saisie (registro)
                setActiveView('view-registro');
                
                // Populate form
                const targetDate = record.fecha || record.date;
                const parsedDate = targetDate ? parseRecordDate(targetDate) : null;
                if (elements.dateInput && parsedDate && !isNaN(parsedDate)) {
                    elements.dateInput.value = localDateString(parsedDate);
                    updateDateDisplay();
                }
                setLocataireAndEtage(record.locataire, record.etage);
                if (elements.tacheSelect) {
                    elements.tacheSelect.value = record.tache;
                    elements.tacheSelect.dispatchEvent(new Event('change'));
                }
                if (elements.numTacheInput) elements.numTacheInput.value = record.num_tache || "";
                if (elements.numBonInput) elements.numBonInput.value = record.num_bon || "";
                if (elements.numSoumissionInput) elements.numSoumissionInput.value = record.num_soumission || "";
                refreshNumberHints();
                setPoint(record.zone, record.num_point);
                // Un registro antiguo sin motivo se queda sin motivo: no se le asigna uno al editarlo
                setMotif(record.motif || '', record.produit_retire || '');
                
                let recordCat = record.categorie || "";
                let recordDesc = record.description || "";
                
                if (record.id_item) {
                    const foundOpt = store.appOptions.opciones.find(opt => opt.id === record.id_item);
                    if (foundOpt) {
                        recordCat = foundOpt.categorie || recordCat;
                        recordDesc = foundOpt.description || recordDesc;
                    }
                }

                if (elements.catSelect) {
                    elements.catSelect.value = recordCat;
                    elements.catSelect.dispatchEvent(new Event('change'));
                }
                if (elements.descSelect) {
                    selectDescription(recordDesc, record.id_item || "");
                    elements.descSelect.dispatchEvent(new Event('change'));

                    // Set ID explicitly after description triggers
                    if (elements.idInput) {
                        elements.idInput.value = record.id_item || "";
                    }
                } else if (elements.idInput) {
                    elements.idInput.value = record.id_item || "";
                }

                if (elements.quantiteInput) elements.quantiteInput.value = record.quantite || 1;
                if (elements.noteInput) elements.noteInput.value = record.note || "";
                
                // Change submit button text
                const submitBtn = elements.form.querySelector('button[type="submit"]');
                if (submitBtn) {
                    submitBtn.innerHTML = '<span aria-hidden="true" class="material-symbols-rounded">save</span> Modifier';
                }
                
                // Show cancel button
                let cancelBtn = document.getElementById('cancel-edit-btn');
                if (!cancelBtn) {
                    cancelBtn = document.createElement('button');
                    cancelBtn.id = 'cancel-edit-btn';
                    cancelBtn.type = 'button';
                    cancelBtn.className = 'btn-secondary';
                    cancelBtn.style.marginTop = '10px';
                    cancelBtn.style.width = '100%';
                    cancelBtn.innerHTML = '<span aria-hidden="true" class="material-symbols-rounded">close</span> Annuler la modification';
                    cancelBtn.addEventListener('click', () => {
                        resetFormAndRefresh();
                        // Volver a historique
                        setActiveView('view-historique');
                    });
                    if (submitBtn && submitBtn.parentNode) {
                        submitBtn.parentNode.insertBefore(cancelBtn, submitBtn.nextSibling);
                    }
                }
                if (cancelBtn) cancelBtn.style.display = 'block';
                
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        });
    });
}

export function renderNotes() {
    if (!elements.notesListContainer) return;
    
    const notes = store.getNotes();
    
    if (notes.length === 0) {
        elements.notesListContainer.innerHTML = '<p class="help-text">Aucune note pour le moment.</p>';
        return;
    }
    
    elements.notesListContainer.innerHTML = notes.map(note => {
        const dateObj = new Date(note.timestamp);
        const dateStr = dateObj.toLocaleDateString('fr-CA', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        
        const noteColorClass = note.color || 'note-blue';
        const completedClass = note.completed ? 'note-completed' : '';
        const checkedAttr = note.completed ? 'checked' : '';
        
        return `
            <div class="card note-item ${escapeHtml(noteColorClass)} ${completedClass}" style="margin-bottom: 0.75rem; padding: 1rem;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.5rem;">
                    <div style="display: flex; align-items: center; gap: 0.5rem;">
                        <input type="checkbox" class="note-checkbox" data-id="${escapeHtml(note.id)}" ${checkedAttr} aria-label="Marquer la note comme terminée" style="width: 18px; height: 18px; cursor: pointer;">
                        <span style="font-size: 0.75rem; color: var(--text-secondary);"><span aria-hidden="true" class="material-symbols-rounded">schedule</span> ${dateStr}</span>
                    </div>
                    <div style="display: flex; gap: 0.5rem;">
                        <button class="icon-btn edit-note-btn" data-id="${escapeHtml(note.id)}" style="width: 28px; height: 28px; background: rgba(59, 130, 246, 0.1); border-color: rgba(59, 130, 246, 0.2); color: var(--primary); padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 50%;" title="Modifier" aria-label="Modifier la note">
                            <span aria-hidden="true" class="material-symbols-rounded" style="font-size: 0.8rem;">edit</span>
                        </button>
                        <button class="icon-btn delete-note-btn" data-id="${escapeHtml(note.id)}" style="width: 28px; height: 28px; background: rgba(239, 68, 68, 0.1); border-color: rgba(239, 68, 68, 0.2); color: var(--error); padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 50%;" title="Supprimer" aria-label="Supprimer la note">
                            <span aria-hidden="true" class="material-symbols-rounded" style="font-size: 0.8rem;">delete</span>
                        </button>
                    </div>
                </div>
                <p class="note-content" style="margin: 0; font-size: 0.95rem; line-height: 1.4; white-space: pre-wrap;">${escapeHtml(note.text)}</p>
            </div>
        `;
    }).join('');
    
    // Add delete event listeners
    const deleteBtns = elements.notesListContainer.querySelectorAll('.delete-note-btn');
    deleteBtns.forEach(btn => {
        btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-id');
            const confirmed = await showConfirm("Voulez-vous vraiment supprimer cette note ?");
            if (confirmed) {
                store.deleteNote(id);
                renderNotes();
                showToast("Note supprimée", "success");
            }
        });
    });

    // Add edit event listeners
    const editBtns = elements.notesListContainer.querySelectorAll('.edit-note-btn');
    editBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const id = btn.getAttribute('data-id');
            const note = store.getNotes().find(n => String(n.id) === String(id));
            
            const noteInput = document.getElementById('note-text');
            const saveBtn = document.getElementById('save-note-btn');
            
            if (note && noteInput && saveBtn) {
                store.setEditingNoteId(id);
                noteInput.value = note.text;
                saveBtn.innerHTML = '<span aria-hidden="true" class="material-symbols-rounded">save</span> Modifier la Note';
                
                const noteColor = note.color || 'note-blue';
                const colorRadio = document.querySelector(`input[name="note_color"][value="${noteColor}"]`);
                if (colorRadio) colorRadio.checked = true;
                
                let cancelBtn = document.getElementById('cancel-edit-note-btn');
                if (!cancelBtn) {
                    cancelBtn = document.createElement('button');
                    cancelBtn.id = 'cancel-edit-note-btn';
                    cancelBtn.type = 'button';
                    cancelBtn.className = 'btn-secondary';
                    cancelBtn.style.marginTop = '10px';
                    cancelBtn.style.width = '100%';
                    cancelBtn.innerHTML = '<span aria-hidden="true" class="material-symbols-rounded">close</span> Annuler la modification';
                    cancelBtn.addEventListener('click', () => {
                        store.setEditingNoteId(null);
                        noteInput.value = '';
                        saveBtn.innerHTML = '<span aria-hidden="true" class="material-symbols-rounded">save</span> Enregistrer la Note';
                        const defaultColor = document.querySelector('input[name="note_color"][value="note-blue"]');
                        if (defaultColor) defaultColor.checked = true;
                        cancelBtn.style.display = 'none';
                    });
                    saveBtn.parentNode.insertBefore(cancelBtn, saveBtn.nextSibling);
                }
                cancelBtn.style.display = 'block';
                
                try {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                } catch(err) {
                    window.scrollTo(0, 0);
                }
                
                // Focus the textarea
                noteInput.focus();
            }
        });
    });
}
