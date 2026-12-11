// js/unlocated.js — « Non localisés » (pestaña Points): reemplazos del Historique que todavía no se ven
// en un plano. Líneas sin punto → « Ajouter l'emplacement » (se abre en Saisie); puntos aún no
// ubicados → « Placer » (se abre el plano en modo colocar).
import * as store from './store.js';
import * as ui from './ui.js';
import * as plan from './plan.js';
import { escapeHtml, pointCategoryColor, pointFloor, unlocatedRecords, docReference, DOC_LABELS, etageKey, parseRecordDate, toDateOnly } from './utils.js';

// Los cambios se ubican en los planos desde diciembre de 2026: lo anterior no se cuenta
export const LOCATION_START = '2026-12-01';
const ETAGE_KEY = 'lightman_unlocated_etage';
const $ = (id) => document.getElementById(id);
const els = {};

function read(key, fallback) {
    try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function write(key, value) {
    try { localStorage.setItem(key, value); } catch { /* sin espacio: no se recuerda */ }
}

function formatDay(value) {
    const date = parseRecordDate(toDateOnly(value));
    return isNaN(date) ? '' : date.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });
}

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

function docText(record) {
    const doc = docReference(record);
    return doc ? `${DOC_LABELS[doc.kind]}${doc.number ? ` ${doc.number}` : ''}` : String(record.tache ?? '').trim();
}

function currentData() {
    return unlocatedRecords(store.getAllRecords(), store.getPoints(), { since: LOCATION_START });
}

// « 9 » → « Étage 9 »; los nombres que no son un número (ascensores…) tal cual
const floorLabel = (label) => (label === '?' ? 'Sans étage' : /^\d/.test(label) ? `Étage ${label}` : label);

function floorOf(value) {
    return String(value ?? '').trim();
}

export function renderUnlocated() {
    if (!els.card) return;
    const data = currentData();
    // Pisos presentes, en orden natural
    const floors = new Map();
    data.missing.forEach(record => { const f = floorOf(etageKey(record)) || '?'; floors.set(pointFloor(f) || '?', f); });
    data.unplaced.forEach(entry => { const f = floorOf(entry.etage) || '?'; floors.set(pointFloor(f) || '?', f); });
    const floorList = [...floors.entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr', { numeric: true }));
    const chosen = read(ETAGE_KEY, '');
    els.etage.replaceChildren(new Option('Tous les étages', ''), ...floorList.map(([key, label]) => new Option(floorLabel(label), key)));
    els.etage.value = floorList.some(([key]) => key === chosen) ? chosen : '';
    const want = els.etage.value;
    const keyOf = value => pointFloor(floorOf(value)) || '?';
    const missing = data.missing.filter(record => !want || keyOf(etageKey(record)) === want);
    const unplaced = data.unplaced.filter(entry => !want || keyOf(entry.etage) === want);
    const placeRecords = unplaced.reduce((n, entry) => n + entry.records.length, 0);

    if (!missing.length && !unplaced.length) {
        els.summary.textContent = '';
        els.list.innerHTML = '<p class="help-text" style="margin: 0;">Tous les remplacements depuis le 1er décembre 2026 sont localisés sur un plan.</p>';
        return;
    }
    els.summary.innerHTML = [
        missing.length ? `<span><strong>${missing.length}</strong> ligne${missing.length > 1 ? 's' : ''} sans emplacement</span>` : '',
        unplaced.length ? `<span><strong>${unplaced.length}</strong> point${unplaced.length > 1 ? 's' : ''} à placer (${plural(placeRecords, 'remplacement')})</span>` : ''
    ].filter(Boolean).join('');

    const groups = floorList.filter(([key]) => !want || key === want).map(([key, label]) => {
        const pts = unplaced.filter(entry => keyOf(entry.etage) === key);
        const recs = missing.filter(record => keyOf(etageKey(record)) === key);
        if (!pts.length && !recs.length) return '';
        const hasPlan = label !== '?' && plan.hasPlanFor(label);
        const pointRows = pts.map(entry => {
            const last = entry.records[0];
            const article = entry.point?.description || entry.point?.id_item || last.description || last.id_item || '';
            return `<li class="ul-item" style="--ul-accent: ${pointCategoryColor(entry.point?.categorie || last.categorie)};">
                <div class="ul-main">
                    <span class="ul-title">${escapeHtml(entry.code)}</span>
                    <span class="ul-line">${escapeHtml([plural(entry.records.length, 'remplacement'), `dernier le ${formatDay(last.fecha || last.date)}`].join(' · '))}</span>
                    ${article ? `<span class="ul-line ul-muted">${escapeHtml(article)}</span>` : ''}
                </div>
                ${hasPlan && entry.point
                    ? `<button type="button" class="ul-action" data-ul-place="${escapeHtml(entry.point.point)}"><span aria-hidden="true" class="material-symbols-rounded">add_location</span>Placer</button>`
                    : `<span class="ul-note">${entry.point ? 'Pas de plan' : 'Point en cours de création'}</span>`}
            </li>`;
        }).join('');
        const recordRows = recs.map(record => {
            const article = String(record.description ?? '').trim() || String(record.id_item ?? '').trim();
            const what = [record.quantite ? `${record.quantite} ×` : '', article].filter(Boolean).join(' ');
            const zone = String(record.zone ?? '').trim();
            return `<li class="ul-item" style="--ul-accent: ${pointCategoryColor(record.categorie)};">
                <div class="ul-main">
                    <span class="ul-title">${escapeHtml(formatDay(record.fecha || record.date))}</span>
                    <span class="ul-line">${escapeHtml([docText(record), record.locataire ? String(record.locataire).trim() : ''].filter(Boolean).join(' · '))}</span>
                    ${what ? `<span class="ul-line ul-muted">${escapeHtml(what)}${zone ? ` · Zone ${escapeHtml(zone)}, sans numéro` : ''}</span>` : ''}
                </div>
                <button type="button" class="ul-action" data-ul-edit="${escapeHtml(record.uuid)}"><span aria-hidden="true" class="material-symbols-rounded">edit_location_alt</span>Emplacement</button>
            </li>`;
        }).join('');
        const title = floorLabel(label);
        return `<section class="ul-group">
            <h3 class="ul-group-title">${escapeHtml(title)}<span>${pts.length + recs.length}</span></h3>
            ${pts.length ? `<p class="ul-sub">Points à placer sur le plan</p><ul class="ul-list">${pointRows}</ul>` : ''}
            ${recs.length ? `<p class="ul-sub">Lignes sans emplacement</p><ul class="ul-list">${recordRows}</ul>` : ''}
        </section>`;
    }).join('');
    els.list.innerHTML = groups;
}

export function initUnlocated() {
    els.card = $('unlocated-card');
    if (!els.card) return;
    Object.assign(els, { etage: $('ul-etage'), summary: $('ul-summary'), list: $('ul-list') });
    els.card.addEventListener('section-open', renderUnlocated);
    els.etage.addEventListener('change', () => { write(ETAGE_KEY, els.etage.value); renderUnlocated(); });
    els.list.addEventListener('click', (event) => {
        const place = event.target.closest('[data-ul-place]');
        const edit = event.target.closest('[data-ul-edit]');
        if (place) plan.placePointOnPlan(place.dataset.ulPlace);
        if (edit && ui.editRecord(edit.dataset.ulEdit)) {
            ui.showToast("Indiquez la zone et le numéro dans « Emplacement sur le plan », puis enregistrez.", 'success', { duration: 6000 });
        }
    });
}
