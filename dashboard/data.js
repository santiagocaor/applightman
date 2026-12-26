// dashboard/data.js
// Lógica del tablero de dirección, sin DOM: lectura de los datos, períodos, filtros y totales.
// Reutiliza las reglas de la app (js/utils.js) para que las cifras coincidan con Statistiques.
import {
    toDateOnly, recordMonthKey, isReceptionTask, normalizeZone, normalizePointNumber, pointCode, docReference, etageGroupKey, etageLabel,
    monthRange, naturalCompare, weightedMonthlyAverage, trackingStart, incompleteMonths, ELEVATOR_GROUP
} from '../js/utils.js';

export { etageLabel, ELEVATOR_GROUP, trackingStart };


const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

// Encabezados de la hoja Registros (o del CSV exportado por la app) -> campos de un registro
const HEADER_FIELDS = {
    'date': 'date', 'fecha': 'date',
    'type de tâche': 'tache', 'tâche': 'tache',
    'tournée': 'num_tache', '# type de tâche': 'num_tache',
    'bon de travail': 'num_bon', '# bon de travail': 'num_bon',
    'soumission': 'num_soumission', '# soumission': 'num_soumission',
    'étage': 'etage', 'locataire': 'locataire', 'locataires': 'locataire',
    'catégorie': 'categorie', 'description': 'description',
    'quantité': 'quantite', 'id': 'id_item', 'note': 'note',
    'motif': 'motif', 'produit retiré': 'produit_retire', 'uuid': 'uuid',
    'zone': 'zone', 'n° point': 'num_point', 'point': 'point'
};

// Registro con la forma que usa el tablero. Acepta los registros de Apps Script (o de la app) y las filas de un CSV.
export function normalizeRecord(raw) {
    const quantity = Number(String(raw.quantite ?? '').replace(',', '.'));
    return {
        date: toDateOnly(raw.date || raw.fecha),
        tache: text(raw.tache),
        num_tache: text(raw.num_tache),
        num_bon: text(raw.num_bon),
        num_soumission: text(raw.num_soumission),
        etage: text(raw.etage),
        locataire: text(raw.locataire),
        categorie: text(raw.categorie),
        description: text(raw.description) || text(raw.id_item),
        id_item: text(raw.id_item),
        quantite: Number.isFinite(quantity) && quantity > 0 ? quantity : 0,
        note: text(raw.note),
        motif: text(raw.motif),
        produit_retire: text(raw.produit_retire),
        ...pointFields(raw)
    };
}

// Zona, número y código del punto; el código se arma si la hoja solo trae la zona y el número
function pointFields(raw) {
    const zone = normalizeZone(raw.zone);
    const number = normalizePointNumber(raw.num_point);
    return { zone, num_point: number, point: text(raw.point) || pointCode(raw.etage, zone, number) };
}

// Los registros que cuentan: con fecha válida, y sin las réceptions de matériel (son entradas de stock)
export function prepareRecords(rawRecords) {
    return (Array.isArray(rawRecords) ? rawRecords : [])
        .map(normalizeRecord)
        .filter(record => recordMonthKey(record) && !isReceptionTask(record.tache));
}

// Lee un CSV (exportado de Google Sheets con "," o de la app con ";"). Respeta las comillas.
export function parseCsv(content) {
    const source = String(content ?? '').replace(/^\uFEFF/, '');
    const firstLine = source.split(/\r?\n/, 1)[0] || '';
    const delimiter = [';', ',', '\t'].reduce((best, candidate) =>
        (firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best), ',');

    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i];
        if (quoted) {
            if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
            else if (char === '"') quoted = false;
            else cell += char;
        } else if (char === '"') {
            quoted = true;
        } else if (char === delimiter) {
            row.push(cell); cell = '';
        } else if (char === '\n' || char === '\r') {
            if (char === '\r' && source[i + 1] === '\n') i += 1;
            row.push(cell); rows.push(row); row = []; cell = '';
        } else {
            cell += char;
        }
    }
    if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }

    const [header, ...body] = rows.filter(line => line.some(value => value.trim() !== ''));
    if (!header) return [];
    const fields = header.map(name => HEADER_FIELDS[name.trim().toLowerCase()] || null);
    if (!fields.includes('date') || !fields.includes('quantite')) {
        throw new Error("Le fichier n'a pas les colonnes « Date » et « Quantité » de la feuille Registros.");
    }
    return body.map(values => {
        const raw = {};
        fields.forEach((field, index) => {
            if (!field) return;
            // La app exporta los textos libres con un apóstrofo delante (protección contra fórmulas)
            raw[field] = String(values[index] ?? '').replace(/^'(?=[=+\-@])/, '');
        });
        return raw;
    });
}

// --- Períodos ---------------------------------------------------------------------------------

export function monthKeyOf(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(key, delta) {
    const [year, month] = key.split('-').map(Number);
    const index = year * 12 + (month - 1) + delta;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

// Meses con datos, del más antiguo al más reciente
export function dataMonths(records) {
    return [...new Set(records.map(recordMonthKey).filter(Boolean))].sort();
}

// Opciones del filtro "Période": cada mes (el más reciente primero) y algunos tramos.
// value: "AAAA-MM", "last-3", "last-12" o "all"
export function periodOptions(records) {
    const months = dataMonths(records);
    const options = [];
    if (months.length > 1) {
        options.push({ value: 'last-3', label: '3 derniers mois' });
        options.push({ value: 'last-12', label: '12 derniers mois' });
        options.push({ value: 'all', label: "Tout l'historique" });
    }
    return [...[...months].reverse().map(month => ({ value: month, label: monthLabel(month) })), ...options];
}

// Período con el que se abre el informe (y al pulsar « Réinitialiser »): todo el historial. Con un solo
// mes de datos no existe « Tout l'historique » en la lista: ese mes.
export function defaultPeriod(records) {
    const months = dataMonths(records);
    if (months.length === 0) return '';
    return months.length > 1 ? 'all' : months[0];
}

// { from, to } (meses incluidos) de un período, con el último mes con datos como referencia
export function periodRange(value, records) {
    const months = dataMonths(records);
    if (months.length === 0) return null;
    const last = months[months.length - 1];
    if (/^\d{4}-\d{2}$/.test(value)) return { from: value, to: value };
    const lastN = /^last-(\d+)$/.exec(value || '');
    if (lastN) {
        // Nunca antes del primer mes con datos: el título no anuncia meses que no existen
        const from = shiftMonth(last, -(Number(lastN[1]) - 1));
        return { from: from < months[0] ? months[0] : from, to: last };
    }
    return { from: months[0], to: last };
}

export function inRange(record, range) {
    const key = recordMonthKey(record);
    return Boolean(key && range && key >= range.from && key <= range.to);
}

// --- Filtros ----------------------------------------------------------------------------------

// Clave de un artículo: su Id, o su descripción si no tiene Id
export function articleKey(record) {
    return record.id_item || record.description;
}

// filters: { locataire, etage, zone, point, categorie, article } ('' = todos). El piso usa la clave agrupada
// (las cabinas de ascensor cuentan juntas como "Ascenseurs"); el artículo, su Id.
export function applyFilters(records, filters = {}) {
    return records.filter(record => {
        if (filters.article && articleKey(record) !== filters.article) return false;
        if (filters.locataire && record.locataire !== filters.locataire) return false;
        if (filters.etage && etageGroupKey(record) !== filters.etage) return false;
        if (filters.zone && record.zone !== filters.zone) return false;
        if (filters.point && record.point !== filters.point) return false;
        if (filters.categorie && record.categorie !== filters.categorie) return false;
        return true;
    });
}

// Valores de cada filtro presentes en los datos
export function filterOptions(records) {
    const values = (pick) => [...new Set(records.map(pick).filter(Boolean))];
    // Artículos: { value: Id, label: descripción } ordenados por nombre; si dos comparten nombre, se añade el Id
    const names = new Map();
    records.forEach(record => {
        const key = articleKey(record);
        if (key && !names.has(key)) names.set(key, record.description || key);
    });
    const nameCount = {};
    names.forEach(name => { nameCount[name] = (nameCount[name] || 0) + 1; });
    const articles = [...names.entries()]
        .map(([value, name]) => ({ value, label: nameCount[name] > 1 && value !== name ? `${name} (${value})` : name }))
        .sort((a, b) => a.label.localeCompare(b.label, 'fr', { numeric: true }));
    return {
        article: articles,
        locataire: values(record => record.locataire).sort((a, b) => a.localeCompare(b, 'fr')),
        etage: values(etageGroupKey).sort(naturalCompare),
        zone: values(record => record.zone).sort(naturalCompare),
        point: values(record => record.point).sort(naturalCompare),
        categorie: values(record => record.categorie).sort((a, b) => a.localeCompare(b, 'fr'))
    };
}

// Pisos que se pueden elegir (claves agrupadas, con datos). Con un locataire elegido, solo los suyos según
// la hoja (pestaña Locataire: mapping { locataire: [pisos] }); si la hoja no le asigna pisos (o ninguno
// tiene datos), los pisos donde ese locataire tiene registros.
export function etageOptions(records, locataire = '', mapping = {}) {
    const all = filterOptions(records).etage;
    const name = String(locataire ?? '').trim().toLowerCase();
    if (!name) return all;
    const key = Object.keys(mapping || {}).find(candidate => candidate.trim().toLowerCase() === name);
    const assigned = key && Array.isArray(mapping[key]) ? mapping[key] : [];
    if (assigned.length) {
        const wanted = new Set(assigned.map(etage => etageGroupKey({ etage }).toLowerCase()));
        const list = all.filter(etage => wanted.has(etage.toLowerCase()));
        if (list.length) return list;
    }
    return filterOptions(records.filter(record => record.locataire.trim().toLowerCase() === name)).etage;
}

// Artículos que se pueden elegir: los de la categoría elegida, o todos si no hay ninguna
export function articleOptions(records, categorie = '') {
    return filterOptions(categorie ? records.filter(record => record.categorie === categorie) : records).article;
}

// Categorías y artículos que se pueden elegir: solo los que hay en el período, el locataire y el piso
// elegidos (los artículos, además, de la categoría elegida). Así, con un piso elegido, los menús solo
// listan lo que hay en ese piso.
export function scopedOptions(records, { range = null, locataire = '', etage = '', categorie = '' } = {}) {
    const scope = applyFilters(records, { locataire, etage }).filter(record => !range || inRange(record, range));
    return {
        categorie: filterOptions(scope).categorie,
        article: articleOptions(scope, categorie)
    };
}

// --- Totales ----------------------------------------------------------------------------------

export function bulbs(records) {
    return records.reduce((sum, record) => sum + record.quantite, 0);
}

// Bons de travail y tournées distintos (un bon tiene una fila por material)
export function documentCounts(records) {
    const sets = { bon: new Set(), tournee: new Set() };
    records.forEach(record => {
        const doc = docReference(record);
        if (doc && sets[doc.kind] && doc.number) sets[doc.kind].add(doc.number.toLowerCase());
    });
    return { bons: sets.bon.size, tournees: sets.tournee.size };
}

// Ampoules por documento: las de las líneas con número de bon o de tournée, entre los documentos distintos.
// Solo los meses dados, si se dan. { bon, tournee } (0 si no hay documentos de ese tipo)
export function bulbsPerDocument(records, months = null) {
    const totals = { bon: { bulbs: 0, docs: new Set() }, tournee: { bulbs: 0, docs: new Set() } };
    const wanted = months ? new Set(months) : null;
    records.forEach(record => {
        if (wanted && !wanted.has(recordMonthKey(record))) return;
        const doc = docReference(record);
        if (!doc || !totals[doc.kind] || !doc.number) return;
        totals[doc.kind].bulbs += record.quantite;
        totals[doc.kind].docs.add(doc.number.toLowerCase());
    });
    const average = ({ bulbs, docs }) => (docs.size ? bulbs / docs.size : 0);
    return { bon: average(totals.bon), tournee: average(totals.tournee) };
}

// Pisos de cada locataire, para comparar locataires de distinto tamaño: los de « Locataire / Étages » en
// los parámetros de la app; si un locataire no los tiene, los pisos distintos donde hubo reemplazos para él
// (las cabinas de ascensor no cuentan). Map nombre en minúsculas → número de pisos
export function floorsByLocataire(records, mapping = {}) {
    const result = new Map();
    Object.entries(mapping || {}).forEach(([name, etages]) => {
        const list = new Set((Array.isArray(etages) ? etages : []).map(etage => String(etage ?? '').trim().toLowerCase()).filter(Boolean));
        if (String(name).trim() && list.size) result.set(String(name).trim().toLowerCase(), list.size);
    });
    const seen = new Map();
    records.forEach(record => {
        const name = String(record.locataire ?? '').trim().toLowerCase();
        const etage = etageGroupKey(record);
        if (!name || !etage || etage === ELEVATOR_GROUP || result.has(name)) return;
        if (!seen.has(name)) seen.set(name, new Set());
        seen.get(name).add(etage.toLowerCase());
    });
    seen.forEach((etages, name) => result.set(name, etages.size));
    return result;
}

export function summary(records) {
    const docs = documentCounts(records);
    return {
        bulbs: bulbs(records),
        lines: records.length,
        bons: docs.bons,
        tournees: docs.tournees,
        etages: new Set(records.map(etageGroupKey).filter(Boolean)).size
    };
}

// Clasificación por una clave, de mayor a menor (desempate por nombre). value = ampoules.
export function rankBy(records, keyOf, labelOf = (key) => key) {
    const totals = new Map();
    records.forEach(record => {
        const key = keyOf(record);
        if (!key) return;
        totals.set(key, (totals.get(key) || 0) + record.quantite);
    });
    return [...totals.entries()]
        .map(([key, value]) => ({ key, label: labelOf(key), value }))
        .sort((a, b) => b.value - a.value || naturalCompare(a.label, b.label));
}

// Meses seguidos de una ventana (con 0 donde no hubo registros) y su total de ampoules y documentos
export function monthlySeries(records, months) {
    const byMonth = new Map(months.map(month => [month, []]));
    records.forEach(record => {
        const key = recordMonthKey(record);
        if (byMonth.has(key)) byMonth.get(key).push(record);
    });
    return months.map(month => {
        const list = byMonth.get(month);
        return { month, bulbs: bulbs(list), ...documentCounts(list) };
    });
}

// Bons de travail y tournées distintos de cada mes de la ventana: un bon con varias filas cuenta una vez en
// su mes. totalBons y totalTournees cuentan cada número una sola vez en toda la ventana (como en Statistiques).
export function monthlyDocuments(records, months) {
    const wanted = new Set(months);
    const inWindow = records.filter(record => wanted.has(recordMonthKey(record)));
    const totals = documentCounts(inWindow);
    return {
        rows: monthlySeries(inWindow, months).map(({ month, bons, tournees }) => ({ month, bons, tournees })),
        totalBons: totals.bons,
        totalTournees: totals.tournees
    };
}

// Ampoules por mes y por categoría: { categories: [...], series: { categoria: [valores por mes] } }.
// Las categorías van de la más usada a la menos usada en la ventana.
export function monthlyByCategory(records, months) {
    const index = new Map(months.map((month, i) => [month, i]));
    const series = {};
    records.forEach(record => {
        const i = index.get(recordMonthKey(record));
        if (i === undefined) return;
        const name = record.categorie || 'Inconnu';
        if (!series[name]) series[name] = months.map(() => 0);
        series[name][i] += record.quantite;
    });
    const total = (name) => series[name].reduce((sum, value) => sum + value, 0);
    const categories = Object.keys(series).sort((a, b) => total(b) - total(a) || a.localeCompare(b, 'fr'));
    return { categories, series };
}

// Ampoules por mes según el tipo de tarea: bons de travail (pedidos), tournées (rondas) y el resto
export function monthlyByTask(records, months) {
    const rows = months.map(month => ({ month, bon: 0, tournee: 0, autre: 0 }));
    const index = new Map(months.map((month, i) => [month, i]));
    records.forEach(record => {
        const i = index.get(recordMonthKey(record));
        if (i === undefined) return;
        const kind = docReference(record)?.kind;
        const bucket = kind === 'bon' || kind === 'tournee' ? kind : 'autre';
        rows[i][bucket] += record.quantite;
    });
    return rows;
}

// Ventana de meses de las gráficas mensuales: los 12 meses que terminan en el final del período
// (o el período entero si es más largo), sin meses anteriores al primer registro
export function chartMonths(range, records) {
    const months = dataMonths(records);
    if (!range || months.length === 0) return [];
    const length = monthRange(range.from, range.to).length;
    const from = shiftMonth(range.to, -(Math.max(12, length) - 1));
    return monthRange(from < months[0] ? months[0] : from, range.to);
}

// Media mensual de ampoules en la ventana, ponderada: el primer mes cuenta como la parte cubierta
// desde el inicio del seguimiento (start, de trackingStart sobre todos los registros) y el mes en curso no entra
export function averagePerMonth(records, months, start, now = new Date()) {
    const totals = {};
    monthlySeries(records, months).forEach(item => { totals[item.month] = item.bulbs; });
    return weightedMonthlyAverage(totals, start, months, now);
}

// Meses incompletos entre los que se muestran: el primero si el seguimiento empezó después del día 1,
// y el mes en curso. Map "AAAA-MM" → « partiel (à partir du 8) » / « en cours (jusqu'au 23) »
export function partialMonths(records, months, now = new Date()) {
    const result = new Map();
    incompleteMonths(records, now).forEach((info, month) => {
        if (!months.includes(month)) return;
        result.set(month, info.kind === 'start' ? `partiel (à partir du ${info.day})` : `en cours (jusqu'au ${info.day})`);
    });
    return result;
}

// "8 juin 2026"
export function dayLabel(date) {
    return `${date.getDate()} ${MONTHS_LONG[date.getMonth()]} ${date.getFullYear()}`;
}


// --- Textos -----------------------------------------------------------------------------------

const MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

export function monthLabel(key) {
    const [year, month] = key.split('-').map(Number);
    return `${MONTHS_LONG[month - 1]} ${year}`;
}

export function shortMonthLabel(key) {
    const [year, month] = key.split('-').map(Number);
    return `${MONTHS_SHORT[month - 1]} ${String(year).slice(2)}`;
}

export function rangeLabel(range) {
    if (!range) return '';
    if (range.from === range.to) return monthLabel(range.from);
    return `${monthLabel(range.from)} – ${monthLabel(range.to)}`;
}

// --- Enlace de lectura para la dirección ----------------------------------------------------------
// El enlace lleva la dirección de Apps Script, el token de lectura y el nombre del edificio después de "#":
// esa parte nunca se envía al servidor de la página. Solo se aceptan direcciones de Google Apps Script.

const APPS_SCRIPT_URL = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;

export function isAppsScriptUrl(url) {
    return APPS_SCRIPT_URL.test(String(url ?? '').trim());
}

export function buildShareLink(pageUrl, { url, token, building = '' }) {
    if (!isAppsScriptUrl(url)) throw new Error("L'adresse Apps Script doit être celle de Google (…/exec).");
    if (!String(token ?? '').trim()) throw new Error('Indiquez le jeton de lecture.');
    const base = String(pageUrl).split('#')[0];
    const params = new URLSearchParams({ u: url.trim(), k: token.trim() });
    if (String(building).trim()) params.set('b', building.trim());
    return `${base}#${params.toString()}`;
}

// { url, token, building } a partir del "#..." de la dirección, o null si no es un enlace de lectura válido
export function parseShareHash(hash) {
    const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
    const url = params.get('u') || '';
    const token = params.get('k') || '';
    if (!isAppsScriptUrl(url) || !token) return null;
    return { url, token, building: (params.get('b') || '').slice(0, 60) };
}
