// dashboard/data.js
// Lógica del tablero de dirección, sin DOM: lectura de los datos, períodos, filtros y totales.
// Reutiliza las reglas de la app (js/utils.js) para que las cifras coincidan con Statistiques.
import {
    toDateOnly, recordMonthKey, isReceptionTask, normalizeZone, normalizePointNumber, pointCode, docReference, etageGroupKey, etageLabel,
    monthRange, naturalCompare, incompleteMonths, weightedMonthlyAverage, trackingStart, ELEVATOR_GROUP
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

// Período con el que se abre el informe: el último mes con datos, salvo que sea el mes en curso y aún
// le falte casi todo (antes del día 25): entonces el mes anterior, que es el que se presenta a la dirección.
export function defaultPeriod(records, now = new Date()) {
    const months = dataMonths(records);
    if (months.length === 0) return '';
    const last = months[months.length - 1];
    if (last === monthKeyOf(now) && now.getDate() < 25 && months.length > 1) return months[months.length - 2];
    return last;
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

// El período anterior de la misma duración, o null si cae antes del inicio del historial
export function previousRange(range, records) {
    const months = dataMonths(records);
    if (!range || months.length === 0) return null;
    const length = monthRange(range.from, range.to).length;
    const to = shiftMonth(range.from, -1);
    const from = shiftMonth(range.from, -length);
    return to < months[0] ? null : { from, to };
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

// filters: { locataire, etage, zone, point, categorie, tache, article } ('' = todos). El piso usa la clave agrupada
// (las cabinas de ascensor cuentan juntas como "Ascenseurs"); el artículo, su Id.
export function applyFilters(records, filters = {}) {
    return records.filter(record => {
        if (filters.article && articleKey(record) !== filters.article) return false;
        if (filters.locataire && record.locataire !== filters.locataire) return false;
        if (filters.etage && etageGroupKey(record) !== filters.etage) return false;
        if (filters.zone && record.zone !== filters.zone) return false;
        if (filters.point && record.point !== filters.point) return false;
        if (filters.categorie && record.categorie !== filters.categorie) return false;
        if (filters.tache && record.tache !== filters.tache) return false;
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
        categorie: values(record => record.categorie).sort((a, b) => a.localeCompare(b, 'fr')),
        tache: values(record => record.tache).sort((a, b) => a.localeCompare(b, 'fr'))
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

// Variación entre dos valores: { diff, pct } (pct null si el anterior es 0)
export function variation(current, previous) {
    const diff = current - previous;
    return { diff, pct: previous > 0 ? Math.round((diff / previous) * 100) : null };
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

// Los `limit` primeros y el resto sumado en una fila "Autres"
export function topWithOthers(rows, limit, othersLabel = 'Autres') {
    if (rows.length <= limit) return rows;
    const rest = rows.slice(limit).reduce((sum, row) => sum + row.value, 0);
    return [...rows.slice(0, limit), { key: '__autres__', label: othersLabel, value: rest, isOther: true }];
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

// Ampoules por mes de un elemento (un locataire, un piso o un artículo), con 0 en los meses sin registros
export function monthlyFor(records, months, keyOf, key) {
    return monthlySeries(records.filter(record => keyOf(record) === key), months).map(item => item.bulbs);
}

// Elementos que se pueden elegir en una gráfica de evolución, ordenados por nombre: { key, label, value }
export function choiceList(records, keyOf, labelOf = (key) => key) {
    return rankBy(records, keyOf, labelOf).sort((a, b) => naturalCompare(a.label, b.label));
}

// Elección de una gráfica de evolución: la guardada si sigue en la lista; si no, la más usada
export function pickChoice(choices, saved) {
    if (choices.some(choice => choice.key === saved)) return saved;
    const top = [...choices].sort((a, b) => b.value - a.value)[0];
    return top ? top.key : '';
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

// "8 juin 2026"
export function dayLabel(date) {
    return `${date.getDate()} ${MONTHS_LONG[date.getMonth()]} ${date.getFullYear()}`;
}

// Meses incompletos (inicio del historial a mitad de mes, mes en curso) con su explicación
export function incompleteNotes(records, months, now = new Date()) {
    const notes = [];
    incompleteMonths(records, now).forEach((info, month) => {
        if (!months.includes(month)) return;
        notes.push(info.kind === 'current'
            ? `${monthLabel(month)} est en cours (données jusqu'au ${info.day}).`
            : `${monthLabel(month)} est incomplet : les données commencent le ${info.day}.`);
    });
    return notes;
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

// --- Faits marquants: 3 o 4 frases que resumen el período -----------------------------------------

const fmtNumber = (value) => Number(value || 0).toLocaleString('fr-CA', { maximumFractionDigits: 0 });
const pctOf = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);

// current/previous: registros del período y del anterior (previous null si no hay); series: monthlySeries
// de la ventana de las gráficas. Devuelve [{ icon, text }] en el orden en que se leen.
export function highlights({ current, previous, range, prevRange, inProgress, series, articleName = (key) => key }) {
    const items = [];
    const total = bulbs(current);
    if (total === 0) return [{ icon: 'info', text: `Aucun remplacement enregistré pour ${rangeLabel(range)} avec ces filtres.` }];

    if (inProgress) {
        items.push({ icon: 'schedule', text: `${rangeLabel(range)} est en cours : ${fmtNumber(total)} ampoules remplacées jusqu'ici.` });
    } else if (previous) {
        const before = bulbs(previous);
        const { diff, pct } = variation(total, before);
        if (diff === 0) {
            items.push({ icon: 'trending_flat', text: `${fmtNumber(total)} ampoules remplacées, autant qu'en ${rangeLabel(prevRange)}.` });
        } else {
            const trend = diff < 0 ? 'en baisse' : 'en hausse';
            const amount = pct !== null ? `${Math.abs(pct)} %` : `${fmtNumber(Math.abs(diff))} ampoules`;
            items.push({ icon: diff < 0 ? 'trending_down' : 'trending_up', text: `${fmtNumber(total)} ampoules remplacées, ${trend} de ${amount} par rapport à ${rangeLabel(prevRange)}.` });
        }
    } else {
        items.push({ icon: 'lightbulb', text: `${fmtNumber(total)} ampoules remplacées en ${rangeLabel(range)}.` });
    }

    const etage = rankBy(current, etageGroupKey, etageLabel)[0];
    if (etage) items.push({ icon: 'domain', text: `${etage.label} concentre ${pctOf(etage.value, total)} % des remplacements (${fmtNumber(etage.value)} ampoules).` });

    const article = rankBy(current, record => record.id_item || record.description)[0];
    if (article) items.push({ icon: 'inventory_2', text: `${articleName(article.key)} est l'article le plus remplacé : ${fmtNumber(article.value)} ampoules (${pctOf(article.value, total)} %).` });

    if (series && series.length > 2) {
        const peak = [...series].sort((a, b) => b.bulbs - a.bulbs)[0];
        if (peak && peak.bulbs > 0) items.push({ icon: 'calendar_month', text: `Mois le plus chargé sur ${series.length} mois : ${monthLabel(peak.month)} (${fmtNumber(peak.bulbs)} ampoules).` });
    }
    return items.slice(0, 4);
}

// Puntos de una mini-gráfica (sparkline) en un cuadro de width × height, con margen para el punto final.
// La escala va del mínimo al máximo de la serie: lo que importa es la forma de la tendencia.
export function sparklinePoints(values, width, height, pad = 4) {
    const list = (values || []).map(value => Number(value) || 0);
    if (list.length === 0) return [];
    const max = Math.max(...list);
    const min = Math.min(...list);
    const span = max - min || 1;
    const step = list.length > 1 ? (width - pad * 2) / (list.length - 1) : 0;
    return list.map((value, index) => ({
        x: Math.round((pad + index * step) * 10) / 10,
        y: Math.round((height - pad - ((value - min) / span) * (height - pad * 2)) * 10) / 10
    }));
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
