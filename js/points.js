// js/points.js — Pestaña Points: crear y corregir los puntos del plano sin abrir la hoja
import * as store from './store.js';
import * as ui from './ui.js';
import * as plan from './plan.js';
import * as api from './api.js';
import { openSection, isSectionOpen } from './accordion.js';
import * as inventory from './inventory.js';
import * as unlocated from './unlocated.js';
import { escapeHtml, pointCategoryColor, docReference, DOC_LABELS, docHtml, normalizeZone, normalizePointNumber, pointCode, zonesForEtage, pointNumbersForZone, nextPointNumber, zoneArticleTemplate, filterPoints, sortPoints, pointHistory, pointHistories, isPointActive, isPointPlaced, naturalCompare, parseRecordDate, problemPoints, monthsSince } from './utils.js';

const $ = (id) => document.getElementById(id);

const els = {
    form: $('point-form'),
    titleText: $('point-form-title-text'),
    supportNote: $('points-support-note'),
    etage: $('pt-etage'),
    zone: $('pt-zone'),
    num: $('pt-num'),
    hint: $('pt-code-hint'),
    openExisting: $('pt-open-existing'),
    emplacement: $('pt-emplacement'),
    categorie: $('pt-categorie'),
    description: $('pt-description'),
    quantite: $('pt-quantite'),
    actifGroup: $('pt-actif-group'),
    actif: $('pt-actif'),
    note: $('pt-note'),
    saveText: $('pt-save-text'),
    cancel: $('pt-cancel-btn'),
    search: $('pt-search'),
    filterEtage: $('pt-filter-etage'),
    filterZone: $('pt-filter-zone'),
    count: $('points-count'),
    list: $('points-list-container'),
    problemsPeriod: $('problems-period'),
    problems: $('problems-list')
};

// Código del punto que se está corrigiendo; vacío al crear uno nuevo
let editingCode = '';
let openCode = '';

function allLocated() {
    return [...store.getAllRecords(), ...store.getPoints()];
}

function currentCode() {
    const etage = editingCode ? (store.findPoint(editingCode)?.etage ?? els.etage?.value) : els.etage?.value;
    return pointCode(etage, els.zone?.value, els.num?.value);
}

function fillDatalist(list, values) {
    if (!list) return;
    list.replaceChildren(...values.map(value => {
        const option = document.createElement('option');
        option.value = value;
        return option;
    }));
}

function fillSelect(select, values, placeholder) {
    if (!select) return;
    const previous = select.value;
    const options = [placeholder, ...values].map(([value, label, data]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        if (data) Object.assign(option.dataset, data);
        return option;
    });
    select.replaceChildren(...options);
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
}

// ---------- Formulario ----------

function fillEtageOptions() {
    const etages = (store.appOptions.etage || []).map(e => String(e).trim()).filter(Boolean);
    fillSelect(els.etage, etages.map(e => [e, e]), ['', "Sélectionnez l'étage"]);
    if (els.etage && els.etage.options[0]) els.etage.options[0].disabled = true;
}

function fillCategoryOptions() {
    const categories = [...new Set(store.appOptions.opciones.map(opt => opt.categorie).filter(Boolean))];
    fillSelect(els.categorie, categories.map(c => [c, c]), ['', 'Sélectionnez la catégorie']);
}

// Artículos de la categoría elegida; la opción guarda su Id
function fillArticleOptions() {
    if (!els.description) return;
    const category = els.categorie ? els.categorie.value : '';
    const previousId = els.description.selectedOptions[0]?.dataset.id || '';
    const items = store.appOptions.opciones.filter(opt => opt.description && (!category || opt.categorie === category));
    const options = items.map(opt => [`${opt.id}\u0000${opt.description}`, opt.id ? `${opt.description} — ${opt.id}` : opt.description, { id: opt.id || '', description: opt.description, categorie: opt.categorie || '' }]);
    fillSelect(els.description, options, ['', "Sélectionnez l'article"]);
    if (previousId) selectArticle(previousId, '');
}

function selectArticle(id, description) {
    if (!els.description) return;
    const match = [...els.description.options].find(opt => id && opt.dataset.id === id)
        || [...els.description.options].find(opt => description && opt.dataset.description === description);
    els.description.value = match ? match.value : '';
}

function refreshFormLists() {
    const etage = els.etage ? els.etage.value : '';
    fillDatalist($('pt-zones-list'), zonesForEtage(allLocated(), etage));
    fillDatalist($('pt-nums-list'), pointNumbersForZone(allLocated(), etage, els.zone ? els.zone.value : ''));
}

// Número propuesto: el siguiente al mayor de la zona; si se escribe otro, se respeta
function suggestNumber() {
    if (!els.num || editingCode) return;
    if (els.num.value && els.num.dataset.auto !== '1') return;
    const next = nextPointNumber(allLocated(), els.etage ? els.etage.value : '', els.zone ? els.zone.value : '');
    els.num.value = next;
    els.num.dataset.auto = next ? '1' : '';
}

// Artículo propuesto: el del punto anterior de la zona; si se elige otro, se respeta
function suggestArticle() {
    if (!els.description || editingCode) return;
    if (els.description.value && els.description.dataset.auto !== '1') return;
    const template = zoneArticleTemplate(store.getPoints(), els.etage ? els.etage.value : '', els.zone ? els.zone.value : '');
    if (!template) {
        if (els.description.dataset.auto === '1') {
            els.description.value = '';
            if (els.quantite) els.quantite.value = '';
        }
        els.description.dataset.auto = '';
        els.description.dataset.from = '';
        return;
    }
    if (els.categorie && template.categorie && [...els.categorie.options].some(opt => opt.value === template.categorie)) els.categorie.value = template.categorie;
    fillArticleOptions();
    selectArticle(template.id_item, template.description);
    if (!els.description.value) return;
    if (els.quantite && template.quantite !== '') els.quantite.value = template.quantite;
    els.description.dataset.auto = '1';
    els.description.dataset.from = template.point;
}

function updateCodeHint() {
    if (!els.hint) return;
    if (editingCode) {
        const renamed = currentCode();
        const taken = renamed && renamed !== editingCode ? store.findPoint(renamed) : null;
        els.hint.classList.remove('is-code', 'field-warning');
        if (!renamed) {
            els.hint.textContent = 'Indiquez la zone et le numéro.';
            els.hint.classList.add('field-warning');
        } else if (taken) {
            els.hint.textContent = `Le point ${renamed} existe déjà : choisissez un autre numéro.`;
            els.hint.classList.add('field-warning');
        } else if (renamed !== editingCode) {
            els.hint.textContent = `Nouveau code : ${editingCode} → ${renamed} (l'historique suit)`;
            els.hint.classList.add('is-code');
        } else {
            els.hint.textContent = `Point : ${editingCode}`;
            els.hint.classList.add('is-code');
        }
        els.openExisting?.classList.add('hidden-field');
        return;
    }
    const code = currentCode();
    const existing = code && !editingCode ? store.findPoint(code) : null;
    els.hint.classList.remove('is-code', 'field-warning');
    if (existing) {
        els.hint.textContent = `Le point ${code} existe déjà${existing.emplacement ? ` (${existing.emplacement})` : ''}.`;
        els.hint.classList.add('field-warning');
    } else if (code) {
        const from = els.description?.dataset.auto === '1' ? els.description.dataset.from : '';
        els.hint.textContent = `Point : ${code}${els.num?.dataset.auto === '1' ? ' (numéro suivant)' : ''}${from ? ` · article de ${from} proposé` : ''}`;
        els.hint.classList.add('is-code');
    } else {
        els.hint.textContent = '';
    }
    els.openExisting?.classList.toggle('hidden-field', !existing);
}

function setMode(code) {
    editingCode = code;
    const editing = Boolean(code);
    if (els.titleText) els.titleText.textContent = editing ? `Modifier le point ${code}` : 'Nouveau point';
    if (els.saveText) els.saveText.textContent = editing ? 'Enregistrer les modifications' : 'Enregistrer le point';
    const cancelText = $('pt-cancel-text');
    if (cancelText) cancelText.textContent = editing ? 'Annuler la modification' : 'Fermer';
    $('pt-form-help')?.classList.toggle('hidden-field', editing);
    els.actifGroup?.classList.toggle('hidden-field', !editing);
    // Al corregir, el piso no cambia; la zona y el número sí (renombra el punto y mueve su historial)
    if (els.etage) els.etage.disabled = editing;
}

function resetForm(keepPlace = true) {
    const etage = els.etage ? els.etage.value : '';
    const zone = els.zone ? els.zone.value : '';
    els.form?.reset();
    setMode('');
    // Varios puntos seguidos en la misma zona: piso y zona se conservan
    if (keepPlace) {
        if (els.etage) els.etage.value = etage;
        if (els.zone) els.zone.value = zone;
    }
    if (els.num) els.num.dataset.auto = '';
    if (els.description) els.description.dataset.auto = '';
    fillArticleOptions();
    suggestNumber();
    suggestArticle();
    refreshFormLists();
    updateCodeHint();
}

// La tarjeta del formulario está oculta: aparece para corregir un punto o para crear uno sin plano
function showForm() {
    $('point-form-card')?.classList.remove('hidden-field');
    openSection('point-form-card', { scroll: true });
}

function closeForm() {
    resetForm(false);
    $('point-form-card')?.classList.add('hidden-field');
    openSection('points-list-card');
}

export function editPoint(code) {
    const point = store.findPoint(code);
    if (!point) return;
    setMode(point.point);
    if (els.etage) {
        if (![...els.etage.options].some(opt => opt.value === point.etage)) {
            els.etage.add(new Option(point.etage, point.etage));
        }
        els.etage.value = point.etage;
    }
    if (els.zone) els.zone.value = point.zone;
    if (els.num) {
        els.num.value = point.num_point;
        els.num.dataset.auto = '';
    }
    if (els.description) els.description.dataset.auto = '';
    if (els.emplacement) els.emplacement.value = point.emplacement;
    if (els.categorie) els.categorie.value = point.categorie;
    fillArticleOptions();
    selectArticle(point.id_item, point.description);
    if (els.quantite) els.quantite.value = point.quantite === '' ? '' : point.quantite;
    if (els.actif) els.actif.value = isPointActive(point) ? 'Oui' : 'Non';
    if (els.note) els.note.value = point.note;
    updateCodeHint();
    showForm();
}

// Cambiar la zona o el número de un punto: el punto pasa al código nuevo con sus datos y su posición,
// y sus reemplazos se mueven con él. Al final se borra el código antiguo (la hoja solo lo borra si
// ya no le quedan reemplazos).
async function renamePoint(oldCode, newCode) {
    const previous = store.findPoint(oldCode);
    if (!previous) return;
    if (!newCode) {
        ui.showToast('Indiquez la zone et le numéro du point.', 'warning');
        return;
    }
    if (store.findPoint(newCode)) {
        ui.showToast(`Le point ${newCode} existe déjà : choisissez un autre numéro.`, 'warning');
        return;
    }
    const lines = pointHistory(store.getAllRecords(), oldCode).length;
    if (lines > 0 && store.apiUrl && !navigator.onLine) {
        ui.showToast('Connectez-vous pour changer le code : ses remplacements doivent être déplacés dans la feuille.', 'warning');
        return;
    }
    const ok = await ui.showConfirm(
        `Changer ${oldCode} en ${newCode} ?${lines ? ` ${lines > 1 ? `Ses ${lines} remplacements suivront` : 'Son remplacement suivra'} le nouveau code.` : ''}`,
        { confirmLabel: 'Changer le code', cancelLabel: 'Annuler', icon: 'edit' }
    );
    if (!ok) return;
    const zone = normalizeZone(els.zone?.value);
    const num = normalizePointNumber(els.num?.value);
    const article = els.description?.selectedOptions[0];
    const quantity = Number(els.quantite?.value);
    const point = {
        ...previous,
        point: newCode,
        zone,
        num_point: num,
        emplacement: String(els.emplacement?.value ?? '').trim(),
        categorie: article?.dataset.categorie || (els.categorie ? els.categorie.value : ''),
        id_item: article?.dataset.id || '',
        description: article?.dataset.description || '',
        quantite: Number.isFinite(quantity) && quantity > 0 ? quantity : '',
        actif: els.actif ? els.actif.value : 'Oui',
        note: String(els.note?.value ?? '').trim()
    };
    delete point.isPending;
    ui.showLoader(`Changement de ${oldCode} en ${newCode}...`);
    try {
        await api.moveRecordsToPoint(oldCode, { zone, num_point: num, point: newCode });
    } catch (error) {
        ui.hideLoader();
        ui.showToast(`Changement interrompu (${error.message}) : ${error.moved || 0} remplacement(s) déplacé(s) sur ${lines}. Réessayez plus tard.`, 'error', { duration: 8000 });
        api.refreshViews();
        return;
    }
    ui.hideLoader();
    if (!store.replacePoint(oldCode, point)) {
        ui.notifyStorageFull(`le point n'a pas été renommé`, lines ? `Ses remplacements sont déjà passés à ${newCode} : enregistrez de nouveau pour terminer.` : 'Le formulaire est conservé pour réessayer.');
        api.refreshViews();
        return;
    }
    if (openCode === oldCode) openCode = newCode;
    ui.showToast(`Point ${oldCode} renommé en ${newCode}.`, 'success');
    if (navigator.vibrate) navigator.vibrate([120]);
    closeForm();
    refreshPointViews();
    plan.renderPlanMarkers();
}

async function onSubmit(event) {
    event.preventDefault();
    const etage = els.etage ? els.etage.value : '';
    const zone = normalizeZone(els.zone?.value);
    const num = normalizePointNumber(els.num?.value);
    const renamed = editingCode ? currentCode() : '';
    const code = editingCode || pointCode(etage, zone, num);
    const emplacement = String(els.emplacement?.value ?? '').trim();

    if (!code) {
        ui.showToast("Indiquez l'étage, la zone et le numéro du point.", 'warning');
        return;
    }
    if (!editingCode && store.findPoint(code)) {
        ui.showToast(`Le point ${code} existe déjà : ouvrez-le pour le modifier.`, 'warning');
        return;
    }
    if (editingCode && renamed !== editingCode) {
        await renamePoint(editingCode, renamed);
        return;
    }
    const article = els.description?.selectedOptions[0];
    const quantity = Number(els.quantite?.value);
    const previous = editingCode ? store.findPoint(editingCode) : null;
    const point = {
        point: code,
        etage: previous ? previous.etage : etage,
        zone: previous ? previous.zone : zone,
        num_point: previous ? previous.num_point : num,
        emplacement,
        categorie: article?.dataset.categorie || (els.categorie ? els.categorie.value : ''),
        id_item: article?.dataset.id || '',
        description: article?.dataset.description || '',
        quantite: Number.isFinite(quantity) && quantity > 0 ? quantity : '',
        actif: editingCode && els.actif ? els.actif.value : 'Oui',
        note: String(els.note?.value ?? '').trim(),
        // La posición en el plano no se edita aquí: se conserva
        x: previous ? previous.x : '',
        y: previous ? previous.y : ''
    };
    if (!store.savePoint(point)) {
        ui.notifyStorageFull(`le point ${code} n'a pas été enregistré`);
        return;
    }
    // Un punto nuevo, o uno que aún no está en el plano, se puede colocar enseguida
    const placed = Boolean(previous) && previous.x !== '' && previous.y !== '';
    ui.showToast(editingCode ? `Point ${code} modifié.` : `Point ${code} enregistré.`, 'success', placed ? {} : {
        actionLabel: 'Placer sur le plan',
        onAction: () => plan.placePointOnPlan(code),
        duration: 8000
    });
    if (navigator.vibrate) navigator.vibrate([120]);
    openCode = code;
    // Tras corregir, el formulario se cierra; tras crear, sigue abierto para el siguiente punto
    if (editingCode) closeForm();
    else resetForm(true);
    refreshPointViews();
}

// ---------- Lista ----------

export function formatDay(value) {
    const date = parseRecordDate(value);
    return date ? date.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' }) : String(value ?? '');
}

// Historial en forma de línea de tiempo (ficha del punto en el plano):
// fecha, documento (tournée o bon de travail) y cantidad × artículo
export function historyTimelineHtml(records) {
    if (records.length === 0) return '<p class="pc-empty">Aucun remplacement enregistré à ce point.</p>';
    return `<ol class="pc-timeline">${records.map(r => {
        const article = r.description || r.id_item;
        const doc = docReference(r);
        const docText = doc ? `${DOC_LABELS[doc.kind]}${doc.number ? ` ${doc.number}` : ''}` : String(r.tache ?? '').trim();
        return `<li class="pc-event">
            <span class="pc-date">${escapeHtml(formatDay(r.fecha || r.date))}</span>
            ${docHtml(doc, docText)}
            <span class="pc-line"><span class="pc-mult">${escapeHtml(r.quantite)} ×</span> ${escapeHtml(article)}</span>
        </li>`;
    }).join('')}</ol>`;
}

// Borrar un punto: solo sin reemplazos registrados (su historial quedaría sin punto).
// Devuelve true si se borró.
export async function confirmDeletePoint(code) {
    const point = store.findPoint(code);
    if (!point) return false;
    const history = pointHistory(store.getAllRecords(), point.point);
    if (history.length > 0) {
        ui.showToast(`${point.point} a ${history.length} remplacement${history.length > 1 ? 's' : ''} : il ne peut pas être supprimé. S'il n'existe plus, modifiez-le et mettez Actif sur Non.`, 'warning', { duration: 7000 });
        return false;
    }
    const ok = await ui.showConfirm(`Supprimer le point ${point.point}${point.emplacement ? ` (${point.emplacement})` : ''} ? Il sera retiré de la feuille Points et du plan.`);
    if (!ok) return false;
    if (!store.deletePoint(point.point)) {
        ui.notifyStorageFull(`le point ${point.point} n'a pas été supprimé`, '');
        return false;
    }
    if (editingCode === point.point) closeForm();
    if (openCode === point.point) openCode = '';
    ui.showToast(`Point ${point.point} supprimé.`, 'success');
    refreshPointViews();
    plan.renderPlanMarkers();
    return true;
}

export function historySummary(history) {
    const last = history[0];
    return history.length
        ? `${history.length} remplacement${history.length > 1 ? 's' : ''} · dernier : ${formatDay(last.fecha || last.date)}`
        : 'Aucun remplacement';
}

function pointItemHtml(point, histories) {
    const history = histories.get(String(point.point ?? '').trim().toUpperCase()) || [];
    const article = point.description || point.id_item;
    const summary = historySummary(history);
    const badges = [
        point.isPending ? '<span class="point-badge pending">En attente d\'envoi</span>' : '',
        isPointActive(point) ? '' : '<span class="point-badge inactive">Inactif</span>'
    ].join('');
    const open = point.point === openCode ? ' open' : '';
    return `
        <details class="point-card point-item" style="--pc-accent: ${pointCategoryColor(point.categorie)};"${open} data-code="${escapeHtml(point.point)}">
            <summary>
                <header class="pc-head">
                    <h3 class="pc-code">${escapeHtml(point.point)}</h3>${badges}
                    <span aria-hidden="true" class="material-symbols-rounded pc-chevron">expand_more</span>
                </header>
                ${point.categorie ? `<p class="pc-cat"><span aria-hidden="true" class="material-symbols-rounded">sell</span>${escapeHtml(point.categorie)}</p>` : ''}
                ${article ? `<p class="pc-article">${point.quantite !== '' ? `<span class="pc-mult">${escapeHtml(point.quantite)} ×</span> ` : ''}${escapeHtml(article)}</p>` : ''}
                ${point.emplacement ? `<p class="pc-meta"><span aria-hidden="true" class="material-symbols-rounded">pin_drop</span>${escapeHtml(point.emplacement)}</p>` : ''}
                <p class="pc-meta"><span aria-hidden="true" class="material-symbols-rounded">history</span>${escapeHtml(summary)}</p>
                <p class="pc-meta"><span aria-hidden="true" class="material-symbols-rounded">${isPointPlaced(point) ? 'map' : 'wrong_location'}</span>${isPointPlaced(point) ? 'Placé sur le plan' : 'Pas encore sur le plan'}</p>
            </summary>
            <div class="pc-body">
                ${point.note ? `<p class="pc-meta pc-note"><span aria-hidden="true" class="material-symbols-rounded">notes</span>${escapeHtml(point.note)}</p>` : ''}
                <h4 class="pc-section">Historique des remplacements${history.length ? `<span class="pc-count">${history.length}</span>` : ''}</h4>
                ${historyTimelineHtml(history)}
                <div class="pc-actions">
                    ${isPointActive(point) ? `<button type="button" class="btn-primary pc-main-action point-record-btn" data-code="${escapeHtml(point.point)}"><span aria-hidden="true" class="material-symbols-rounded">add_circle</span> Enregistrer un remplacement ici</button>` : ''}
                    <div class="pc-tools">
                        <button type="button" class="pc-tool point-edit-btn" data-code="${escapeHtml(point.point)}"><span aria-hidden="true" class="material-symbols-rounded">edit</span><span>Modifier</span></button>
                        <button type="button" class="pc-tool point-place-btn" data-code="${escapeHtml(point.point)}"><span aria-hidden="true" class="material-symbols-rounded">${isPointPlaced(point) ? 'open_with' : 'add_location'}</span><span>${isPointPlaced(point) ? 'Déplacer' : 'Placer'}</span></button>
                        <button type="button" class="pc-tool danger point-delete-btn" data-code="${escapeHtml(point.point)}"><span aria-hidden="true" class="material-symbols-rounded">delete</span><span>Supprimer</span></button>
                    </div>
                </div>
            </div>
        </details>`;
}

function refreshFilterOptions(points) {
    const etages = [...new Set(points.map(p => p.etage).filter(Boolean))].sort(naturalCompare);
    fillSelect(els.filterEtage, etages.map(e => [e, e]), ['all', 'Tous']);
    const etage = els.filterEtage ? els.filterEtage.value : 'all';
    const zones = [...new Set(points.filter(p => etage === 'all' || p.etage === etage).map(p => p.zone).filter(Boolean))].sort(naturalCompare);
    fillSelect(els.filterZone, zones.map(z => [z, z]), ['all', 'Toutes']);
}

export function renderPointsList() {
    if (!els.list) return;
    const points = store.getPoints();
    refreshFilterOptions(points);
    const shown = sortPoints(filterPoints(points, {
        etage: els.filterEtage ? els.filterEtage.value : 'all',
        zone: els.filterZone ? els.filterZone.value : 'all',
        search: els.search ? els.search.value : ''
    }));
    if (els.count) {
        els.count.textContent = points.length === 0
            ? ''
            : shown.length === points.length ? `${points.length} point${points.length > 1 ? 's' : ''}` : `${shown.length} sur ${points.length} points`;
    }
    if (points.length === 0) {
        els.list.innerHTML = '<p class="help-text">Aucun point pour le moment. Les points apparaissent ici dès qu\'un remplacement a une zone et un numéro, ou quand vous en ajoutez un.</p>';
        return;
    }
    if (shown.length === 0) {
        els.list.innerHTML = '<p class="help-text">Aucun point ne correspond aux filtres.</p>';
        return;
    }
    const histories = pointHistories(store.getAllRecords());
    els.list.innerHTML = shown.map(point => pointItemHtml(point, histories)).join('');
}

// ---------- Points à surveiller: los que más fallan ----------

const PROBLEM_PERIOD_KEY = 'lightman_problem_period';
const PROBLEMS_SHOWN = 10;
let showAllProblems = false;

function problemPeriod() {
    let value = '';
    try { value = localStorage.getItem(PROBLEM_PERIOD_KEY) || ''; } catch { /* sin almacenamiento */ }
    return ['6', '12', 'all'].includes(value) ? value : '12';
}

// Inicio del período elegido ('' = todo el historial); el plano usa el mismo
export function problemSince() {
    const period = problemPeriod();
    return period === 'all' ? '' : monthsSince(Number(period));
}

export function currentProblemPoints() {
    return problemPoints(store.getAllRecords(), { since: problemSince() });
}

function frequencyText(avgDays) {
    if (!avgDays) return 'le même jour';
    if (avgDays < 60) return `environ tous les ${avgDays} jours`;
    const months = Math.round(avgDays / 30.4);
    return `environ tous les ${months} mois`;
}

export function renderProblems() {
    if (!els.problems) return;
    if (els.problemsPeriod) els.problemsPeriod.value = problemPeriod();
    const list = currentProblemPoints();
    if (list.length === 0) {
        els.problems.innerHTML = '<p class="help-text" style="margin: 0;">Aucun point n\'a été remplacé plusieurs fois sur cette période.</p>';
        return;
    }
    const shown = showAllProblems ? list : list.slice(0, PROBLEMS_SHOWN);
    const items = shown.map((item, index) => {
        const point = store.findPoint(item.code);
        const onPlan = point && isPointPlaced(point) && plan.hasPlanFor(point.etage);
        const facts = [
            `${item.failures} remplacements`,
            frequencyText(item.avgDays),
            `dernière : ${formatDay(item.last)}`
        ].join(' · ');
        return `<li><button type="button" class="problem-item" data-problem="${escapeHtml(item.code)}" style="border-left-color: ${pointCategoryColor(point?.categorie)};">
            <span class="problem-rank" aria-hidden="true">${index + 1}</span>
            <span class="problem-main">
                <span class="problem-title"><span class="point-code">${escapeHtml(item.code)}</span>${point?.emplacement ? ` <span class="problem-place">${escapeHtml(point.emplacement)}</span>` : ''}</span>
                <span class="problem-facts">${escapeHtml(facts)}</span>
            </span>
            <span class="problem-go" title="${onPlan ? 'Voir sur le plan' : 'Ouvrir la fiche'}"><span aria-hidden="true" class="material-symbols-rounded">${onPlan ? 'map' : 'chevron_right'}</span><span class="visually-hidden">${onPlan ? 'Voir sur le plan' : 'Ouvrir la fiche'}</span></span>
        </button></li>`;
    }).join('');
    const more = list.length > PROBLEMS_SHOWN
        ? `<button type="button" class="etage-show-all" data-problems-more>${showAllProblems ? 'Afficher moins' : `Afficher les ${list.length - PROBLEMS_SHOWN} autres`}</button>`
        : '';
    els.problems.innerHTML = `<ol class="problem-list">${items}</ol>${more}`;
}

// Un punto de la lista: al plano si está colocado; si no, su ficha en "Points enregistrés"
function openProblem(code) {
    const point = store.findPoint(code);
    if (point && isPointPlaced(point) && plan.hasPlanFor(point.etage)) {
        plan.goToPoint(point.point);
        return;
    }
    if (els.search) els.search.value = point ? '' : code;
    if (els.filterEtage) els.filterEtage.value = 'all';
    if (els.filterZone) els.filterZone.value = 'all';
    openCode = point ? point.point : '';
    openSection('points-list-card');
    renderPointsList();
    const item = point ? [...(els.list?.querySelectorAll('.point-item') || [])].find(el => el.dataset.code === point.point) : els.list;
    item?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function initProblems() {
    els.problemsPeriod?.addEventListener('change', () => {
        try { localStorage.setItem(PROBLEM_PERIOD_KEY, els.problemsPeriod.value); } catch { /* sin almacenamiento */ }
        showAllProblems = false;
        renderProblems();
        plan.renderPlanMarkers();
    });
    els.problems?.addEventListener('click', (event) => {
        if (event.target.closest('[data-problems-more]')) {
            showAllProblems = !showAllProblems;
            renderProblems();
            return;
        }
        const item = event.target.closest('[data-problem]');
        if (item) openProblem(item.dataset.problem);
    });
}

// Llamada al recibir datos o al enviar la cola: listas del formulario y lista de puntos
export function refreshPointViews() {
    fillEtageOptions();
    fillCategoryOptions();
    fillArticleOptions();
    refreshFormLists();
    updateCodeHint();
    renderPointsList();
    renderProblems();
    if (isSectionOpen('inventory-card')) inventory.renderInventory();
    if (isSectionOpen('unlocated-card')) unlocated.renderUnlocated();
}

export function setPointsSupport(supported) {
    els.supportNote?.classList.toggle('hidden-field', supported);
}

export function initPoints() {
    if (!els.form) return;
    els.form.addEventListener('submit', onSubmit);
    els.etage?.addEventListener('change', () => { suggestNumber(); suggestArticle(); refreshFormLists(); updateCodeHint(); });
    els.zone?.addEventListener('input', () => { suggestNumber(); suggestArticle(); refreshFormLists(); updateCodeHint(); });
    els.zone?.addEventListener('change', () => { els.zone.value = normalizeZone(els.zone.value); suggestNumber(); suggestArticle(); refreshFormLists(); updateCodeHint(); });
    els.num?.addEventListener('input', () => { els.num.dataset.auto = ''; updateCodeHint(); });
    els.num?.addEventListener('change', () => { els.num.value = normalizePointNumber(els.num.value); updateCodeHint(); });
    els.categorie?.addEventListener('change', () => {
        if (els.description) els.description.dataset.auto = '';
        fillArticleOptions();
        updateCodeHint();
    });
    els.description?.addEventListener('change', () => {
        els.description.dataset.auto = '';
        updateCodeHint();
        const category = els.description.selectedOptions[0]?.dataset.categorie;
        if (category && els.categorie && els.categorie.value !== category) {
            els.categorie.value = category;
        }
    });
    els.openExisting?.addEventListener('click', () => editPoint(currentCode()));
    els.cancel?.addEventListener('click', closeForm);
    $('pt-add-btn')?.addEventListener('click', () => { resetForm(false); showForm(); });
    els.search?.addEventListener('input', renderPointsList);
    els.filterEtage?.addEventListener('change', () => {
        if (els.filterZone) els.filterZone.value = 'all';
        renderPointsList();
    });
    els.filterZone?.addEventListener('change', renderPointsList);
    els.list?.addEventListener('click', (event) => {
        const button = event.target.closest('.point-edit-btn');
        if (button) editPoint(button.dataset.code);
        const place = event.target.closest('.point-place-btn');
        if (place) plan.placePointOnPlan(place.dataset.code);
        const remove = event.target.closest('.point-delete-btn');
        if (remove) confirmDeletePoint(remove.dataset.code);
        const record = event.target.closest('.point-record-btn');
        if (record) ui.prefillFromPoint(store.findPoint(record.dataset.code));
    });
    els.list?.addEventListener('toggle', (event) => {
        const item = event.target.closest?.('.point-item');
        if (item && item.open) openCode = item.dataset.code;
    }, true);
    initProblems();
    refreshPointViews();
}
