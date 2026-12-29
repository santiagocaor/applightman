// js/utils.js

// Colores de las gráficas: pocos tonos y cada uno con un solo significado en toda la app.
// - categorías de material (gráfica de evolución por categoría e historial): verde, violeta, amarillo
//   y rosa, de la más usada a la menos usada. Validados entre todos los pares (las líneas se cruzan),
//   en claro y en oscuro; con daltonismo se apoyan en la forma del punto y en el número de cada línea;
// - tipos de tarea: azul = Bon de travail, naranja = Tournée;
// - volumen total y rankings: tinta neutra para el n.º 1 y gris para los demás.
const CATEGORY_COLORS = {
    light: ['#008300', '#6250d6', '#eda100', '#e87ba4'],
    dark: ['#008300', '#9085e9', '#c98500', '#d55181']
};
// Categoría sin nombre, o más categorías que tonos: gris neutro
const CATEGORY_FALLBACK = { light: '#b8b6ad', dark: '#5f5e5a' };

const TASK_COLORS = {
    light: { bon: '#2a78d6', tournee: '#eb6834', other: '#898781' },
    dark: { bon: '#3987e5', tournee: '#d95926', other: '#898781' }
};

export const NEUTRAL_COLORS = {
    light: { ink: '#334155', muted: '#b8b6ad' },
    dark: { ink: '#cbd5e1', muted: '#5f5e5a' }
};

let categoryOrder = [];

// Fija qué color lleva cada categoría: la posición en la lista decide el color, así un filtro
// nunca cambia el color de una categoría. Las que aparecen después se añaden al final.
export function setCategoryOrder(names) {
    categoryOrder = [];
    (names || []).forEach(registerCategory);
}

function registerCategory(name) {
    const key = String(name ?? '').trim();
    if (key && key !== 'Inconnu' && !categoryOrder.includes(key)) categoryOrder.push(key);
    return categoryOrder.indexOf(key);
}

export function getCategoryColor(categoryName, dark = false) {
    const mode = dark ? 'dark' : 'light';
    const index = registerCategory(categoryName);
    const palette = CATEGORY_COLORS[mode];
    return index >= 0 && index < palette.length ? palette[index] : CATEGORY_FALLBACK[mode];
}

// Color de los puntos en el plano y en la pestaña Points: fijo por categoría
// (PL rojo, Flux Compact verde, LED azul, Halogène naranja). Las gráficas siguen con su paleta,
// donde el azul y el naranja ya significan Bon de travail y Tournée.
const POINT_CATEGORY_COLORS = [
    [/^pl\b/, '#dc2626'],
    [/flux|compact/, '#16a34a'],
    [/^led\b/, '#2563eb'],
    // Ámbar, más amarillo que el naranja de antes: no se confunde con el rojo de PL
    [/halog/, '#d97706']
];

export function pointCategoryColor(categoryName, dark = false) {
    const key = String(categoryName ?? '').trim().toLowerCase();
    const match = key && POINT_CATEGORY_COLORS.find(([pattern]) => pattern.test(key));
    return match ? match[1] : getCategoryColor(categoryName, dark);
}

// Color de un tipo de tarea: el mismo en todas las gráficas
export function taskColor(task, dark = false) {
    const colors = TASK_COLORS[dark ? 'dark' : 'light'];
    const kind = docReference({ tache: task })?.kind;
    return colors[kind] || colors.other;
}

// [FIX L-3] UUID generado con la API criptográfica del navegador (no Math.random)
export function generateUUID() {
    if (crypto && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    // Fallback seguro para navegadores sin crypto.randomUUID
    const arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    arr[6] = (arr[6] & 0x0f) | 0x40; // version 4
    arr[8] = (arr[8] & 0x3f) | 0x80; // variant RFC 4122
    return [...arr].map((b, i) =>
        ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0')
    ).join('');
}

// Escapa texto para insertarlo en HTML, tanto en contenido como en atributos
export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[ch]);
}

// Fecha local en formato YYYY-MM-DD (valueAsDate y toISOString usan UTC y adelantan el día por la noche)
export function localDateString(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

// Fecha de un registro como "AAAA-MM-DD", el mismo día en cualquier teléfono.
// Una versión antigua de Apps Script envía las celdas de fecha como un instante UTC: la medianoche en la zona
// horaria de la hoja (p. ej. "2026-10-01T04:00:00.000Z" para Montreal, o "...T00:00:00.000Z" para GMT).
// Leído con la zona del teléfono, ese instante puede caer el día anterior. La medianoche de cualquier zona
// entre UTC-12 y UTC+12 queda a menos de 12 horas de las 00:00 UTC del mismo día, así que sumando 12 horas
// y tomando el día UTC se recupera el día escrito en la hoja. Solo se aplica a instantes en hora exacta
// (o en cuarto de hora), que es como llegan las fechas; cualquier otra hora se lee como fecha local.
export function toDateOnly(value) {
    if (value === null || value === undefined) return '';
    const text = String(value).trim();
    if (text === '' || /^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const isInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text);
    const d = isInstant ? new Date(text) : null;
    if (!d || isNaN(d)) return text;
    const onTheHour = d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0 && d.getUTCMinutes() % 15 === 0;
    if (!onTheHour) return localDateString(d);
    return new Date(d.getTime() + 12 * 3600 * 1000).toISOString().slice(0, 10);
}

// new Date('YYYY-MM-DD') se interpreta en UTC y cae en el día anterior en América; aquí se lee como fecha local
export function parseRecordDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return new Date(value);
}

// Clave AAAA-MM del mes de un registro; null si la fecha no es válida
export function recordMonthKey(record) {
    const value = record.date || record.fecha;
    if (!value) return null;
    const d = parseRecordDate(value);
    if (isNaN(d)) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// Cantidad reemplazada por día de la semana. values va de lunes (0) a viernes (4);
// weekend suma lo registrado en sábado y domingo, que la gráfica de lunes a viernes no muestra
export function weekdayTotals(records) {
    const values = [0, 0, 0, 0, 0];
    let weekend = 0;
    records.forEach(record => {
        const value = record.date || record.fecha;
        if (!value) return;
        const d = parseRecordDate(value);
        if (isNaN(d)) return;
        const qty = Number(record.quantite || 0);
        const day = d.getDay(); // 0 = domingo ... 6 = sábado
        if (day >= 1 && day <= 5) {
            values[day - 1] += qty;
        } else {
            weekend += qty;
        }
    });
    return { values, weekend };
}

// Cantidad reemplazada por mes para cada grupo (categoría, locatario…), lista para una gráfica.
// groups va del grupo más usado al menos usado; data[grupo][i] corresponde a months[i].
export function monthlyByGroup(records, getGroup, { fillGaps = false } = {}) {
    const totals = {};
    const groupTotals = {};
    records.forEach(record => {
        const month = recordMonthKey(record);
        if (!month) return;
        const group = getGroup(record);
        const qty = Number(record.quantite || 0);
        totals[month] = totals[month] || {};
        totals[month][group] = (totals[month][group] || 0) + qty;
        groupTotals[group] = (groupTotals[group] || 0) + qty;
    });

    let months = Object.keys(totals).sort();
    // En una gráfica de líneas los meses sin registros deben aparecer, en 0, para no falsear la escala del tiempo
    if (fillGaps && months.length > 0) months = monthRange(months[0], months[months.length - 1]);
    const groups = Object.keys(groupTotals)
        .sort((a, b) => groupTotals[b] - groupTotals[a] || a.localeCompare(b, 'fr'));
    const data = {};
    groups.forEach(group => {
        data[group] = months.map(month => (totals[month] && totals[month][group]) || 0);
    });
    return { months, groups, data };
}

// Lo mismo por categoría de material; los registros sin categoría van a "Inconnu"
export function monthlyByCategory(records, options) {
    const { months, groups, data } = monthlyByGroup(
        records,
        record => String(record.categorie ?? '').trim() || 'Inconnu',
        options
    );
    return { months, categories: groups, data };
}

// Identifica la referencia de un registro: su ID y, si no lo tiene, su descripción
export function referenceKey(record) {
    return String(record.id_item ?? '').trim() || String(record.description ?? '').trim() || 'Inconnu';
}

// Identifica el locatario de un registro; los que no tienen uno se agrupan como "Non assigné"
export function locataireKey(record) {
    return String(record.locataire ?? '').trim() || 'Non assigné';
}

// Identifica el piso de un registro; vacío si no tiene uno
export function etageKey(record) {
    return String(record.etage ?? '').trim();
}

// Las cabinas de ascensor ("ASC. # 22") no son pisos: en las estadísticas se agrupan en "Ascenseurs"
export const ELEVATOR_GROUP = 'Ascenseurs';

export function isElevator(etage) {
    return /^asc/i.test(String(etage ?? '').trim());
}

// Piso de un registro para las estadísticas: el piso tal cual, o "Ascenseurs" para cualquier cabina
export function etageGroupKey(record) {
    const etage = etageKey(record);
    return isElevator(etage) ? ELEVATOR_GROUP : etage;
}

// Nombre visible de un piso: "Étage 2", "Étage SS1"... y "Ascenseurs" sin el prefijo
export function etageLabel(key) {
    return key === ELEVATOR_GROUP ? ELEVATOR_GROUP : `Étage ${key}`;
}

export const DOC_LABELS = { bon: 'Bon de travail', tournee: 'Tournée', soumission: 'Soumission' };

// Tipo y número del bon, la tournée o la soumission de un registro; null si la tarea no lleva número.
// Algunas hojas antiguas guardan el número en otra columna: se usa la propia y, si está vacía, cualquier otra.
export function docReference(record) {
    const task = String(record.tache ?? '').trim().toLowerCase();
    let kind = null;
    if (task.includes('bon') || task.includes('travail') || task.includes('trabajo')) {
        kind = 'bon';
    } else if (task.includes('soumission')) {
        kind = 'soumission';
    } else if (task.includes('tourn') || task.includes('ronde')) {
        kind = 'tournee';
    }
    if (!kind) return null;
    const own = { bon: record.num_bon, tournee: record.num_tache, soumission: record.num_soumission }[kind];
    const number = String(own || record.num_bon || record.num_tache || record.num_soumission || '').trim();
    return { kind, number };
}

// --- Ubicación en el plano: piso-zona-número (p. ej. 10-Z24-05) ---------------------------------

// Zona tal como aparece en el plano: "24" o "z24" -> "Z24"; "24b" -> "Z24B" (zonas repetidas);
// un lugar sin zona se escribe con su abreviación ("esc" -> "ESC")
export function normalizeZone(value) {
    const text = String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
    if (!text) return '';
    const numbered = /^Z?-?(\d+)([A-Z]?)$/.exec(text);
    return numbered ? `Z${numbered[1]}${numbered[2]}` : text;
}

// Número del punto dentro de la zona, con dos cifras: "5" -> "05"
export function normalizePointNumber(value) {
    const text = String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
    if (!text) return '';
    return /^\d+$/.test(text) ? text.padStart(2, '0') : text;
}

// Piso tal como va en el código: sin espacios ni signos ("ASC. # 22" -> "ASC22", "16A" igual)
export function pointFloor(etage) {
    return String(etage ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// Código completo del punto; vacío si falta el piso, la zona o el número
export function pointCode(etage, zone, number) {
    const floor = pointFloor(etage);
    const z = normalizeZone(zone);
    const n = normalizePointNumber(number);
    return floor && z && n ? `${floor}-${z}-${n}` : '';
}

// Zonas ya usadas en un piso, para proponerlas al escribir (Z2, Z10, Z24A...)
export function zonesForEtage(records, etage) {
    const floor = String(etage ?? '').trim();
    if (!floor) return [];
    const zones = new Set();
    records.forEach(record => {
        if (String(record.etage ?? '').trim() !== floor) return;
        const zone = normalizeZone(record.zone);
        if (zone) zones.add(zone);
    });
    return [...zones].sort(naturalCompare);
}

// Números de punto ya usados en una zona de un piso
export function pointNumbersForZone(records, etage, zone) {
    const floor = String(etage ?? '').trim();
    const z = normalizeZone(zone);
    if (!floor || !z) return [];
    const numbers = new Set();
    records.forEach(record => {
        if (String(record.etage ?? '').trim() !== floor || normalizeZone(record.zone) !== z) return;
        const n = normalizePointNumber(record.num_point);
        if (n) numbers.add(n);
    });
    return [...numbers].sort(naturalCompare);
}

// Número que sigue al mayor ya usado en la zona ("01" si la zona es nueva), para no repetir uno por error.
// Vacío sin piso o sin zona.
export function nextPointNumber(records, etage, zone) {
    if (!String(etage ?? '').trim() || !normalizeZone(zone)) return '';
    const used = pointNumbersForZone(records, etage, zone).filter(n => /^\d+$/.test(n)).map(Number);
    return normalizePointNumber(String((used.length ? Math.max(...used) : 0) + 1));
}

// Artículo del punto anterior de la zona (el de número más alto que tenga artículo): al crear
// varios puntos seguidos en una zona suelen llevar la misma categoría, artículo y cantidad.
// null si la zona aún no tiene ninguno.
export function zoneArticleTemplate(points, etage, zone) {
    const floor = String(etage ?? '').trim();
    const z = normalizeZone(zone);
    if (!floor || !z) return null;
    const candidates = (points || []).filter(point => String(point.etage ?? '').trim() === floor
        && normalizeZone(point.zone) === z && (point.id_item || point.description));
    if (candidates.length === 0) return null;
    const last = candidates.sort((a, b) => naturalCompare(normalizePointNumber(b.num_point), normalizePointNumber(a.num_point)))[0];
    return { point: last.point, categorie: last.categorie || '', id_item: last.id_item || '', description: last.description || '', quantite: last.quantite ?? '' };
}

// Fecha (AAAA-MM-DD) del primer registro con zona o punto: desde ahí se empezó a ubicar los cambios.
// Vacío si todavía no hay ninguno.
export function locationTrackingStart(records) {
    let first = '';
    records.forEach(record => {
        if (!String(record.zone ?? '').trim() && !String(record.point ?? '').trim()) return;
        const day = toDateOnly(record.fecha || record.date);
        if (day && (!first || day < first)) first = day;
    });
    return first;
}

// Filtro de ubicación del Historique: 'missing' = sin código de punto (aunque tenga zona) desde que se
// empezó a ubicar los cambios; 'located' = con código de punto; 'all' = sin filtro
export function filterByLocation(records, mode = 'all') {
    if (mode === 'located') return records.filter(record => String(record.point ?? '').trim());
    if (mode !== 'missing') return records;
    const start = locationTrackingStart(records);
    if (!start) return [];
    return records.filter(record => {
        // Una recepción de material no es un cambio de luces: no tiene ubicación
        if (String(record.point ?? '').trim() || isReceptionTask(record.tache)) return false;
        const day = toDateOnly(record.fecha || record.date);
        return Boolean(day) && day >= start;
    });
}

// Texto bajo los campos: el código que se guardará, o lo que falta para formarlo
export function pointHint(etage, zone, number) {
    const code = pointCode(etage, zone, number);
    if (code) return { text: `Point : ${code}`, warning: false };
    const hasZone = Boolean(normalizeZone(zone));
    const hasNumber = Boolean(normalizePointNumber(number));
    if (hasNumber && !hasZone) return { text: 'Indiquez la zone pour former le code du point.', warning: true };
    if (hasZone && !hasNumber) return { text: 'Zone seule : ajoutez le numéro du point si vous le connaissez.', warning: false };
    if ((hasZone || hasNumber) && !String(etage ?? '').trim()) return { text: "Choisissez l'étage pour former le code du point.", warning: true };
    return { text: '', warning: false };
}

// Registros ya guardados que podrían ser el mismo reemplazo registrado dos veces: mismo día, misma
// referencia, mismo piso y mismo número de bon, tournée o soumission (sin número: mismo tipo de tarea y
// mismo locataire). La cantidad no cuenta, así se detecta también el mismo reemplazo con otra cantidad.
// Se compara con todos los registros que tiene la app (los de la hoja y los pendientes), no solo con los
// de este teléfono. El registro que se está editando no se compara consigo mismo.
export function findPossibleDuplicates(record, existing = [], ignoreUuid = '') {
    const clean = (value) => String(value ?? '').replace(/#/g, '').trim().toLowerCase();
    const refOf = (r) => clean(r.id_item) || clean(r.description);
    const day = toDateOnly(record.fecha || record.date);
    const ref = refOf(record);
    if (!day || !ref) return [];
    const doc = docReference(record);
    return existing.filter(other => {
        if (ignoreUuid && other.uuid === ignoreUuid) return false;
        if (toDateOnly(other.fecha || other.date) !== day || refOf(other) !== ref) return false;
        if (clean(other.etage) !== clean(record.etage)) return false;
        // Mismo artículo en dos puntos distintos del mismo bon: son dos reemplazos, no un duplicado
        if (clean(record.point) && clean(other.point) && clean(record.point) !== clean(other.point)) return false;
        const otherDoc = docReference(other);
        if (doc && doc.number) {
            return Boolean(otherDoc) && otherDoc.kind === doc.kind && clean(otherDoc.number) === clean(doc.number);
        }
        return clean(other.tache) === clean(record.tache) && clean(other.locataire) === clean(record.locataire);
    });
}

// Descripción corta de una línea para el aviso: "22 oct. 2026 · Bon de travail 119275977 · Étage 18 · F32T8 · 36 ampoules"
export function describeRecordLine(record) {
    const date = parseRecordDate(toDateOnly(record.fecha || record.date));
    const doc = docReference(record);
    const qty = Number(record.quantite || 0);
    return [
        isNaN(date) ? '' : date.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' }),
        doc ? `${DOC_LABELS[doc.kind]}${doc.number ? ` ${doc.number}` : ''}` : String(record.tache ?? '').trim(),
        etageKey(record) ? `Étage ${etageKey(record)}` : '',
        String(record.point ?? '').trim() ? `Point ${String(record.point).trim()}` : '',
        String(record.description ?? '').trim() || String(record.id_item ?? '').trim(),
        `${qty} ampoule${qty > 1 ? 's' : ''}`
    ].filter(Boolean).join(' · ');
}

const DOC_NUMBER_NAMES = {
    bon: { one: 'bon de travail', many: 'bons de travail' },
    tournee: { one: 'tournée', many: 'tournées' },
    soumission: { one: 'soumission', many: 'soumissions' }
};

// Los bons y las tournées tienen 9 cifras. Un bon puede llevar un sufijo de secuencia ("123456789-48").
// Un número provisional (cuando no se conoce el bon) empieza por 100, p. ej. 100 + fecha: "10003122026".
export const DOC_NUMBER_DIGITS = 9;

// Problema de forma de un número de bon o tournée, o null si está bien (o vacío, o provisional).
// { chars: true } si lleva otra cosa que cifras; { digits } si no tiene 9 cifras.
export function docNumberIssue(kind, value) {
    const number = String(value ?? '').trim();
    if (!number || (kind !== 'bon' && kind !== 'tournee')) return null;
    if (/^100\d+$/.test(number)) return null;
    const pattern = kind === 'bon' ? /^\d+(-\d{1,3})?$/ : /^\d+$/;
    if (!pattern.test(number)) return { chars: true };
    const digits = number.split('-')[0].length;
    return digits === DOC_NUMBER_DIGITS ? null : { digits };
}

// Aviso corto que se muestra debajo del campo mientras se escribe el número
export function docNumberHint(kind, value) {
    const issue = docNumberIssue(kind, value);
    if (!issue) return '';
    if (issue.chars) return kind === 'bon'
        ? 'Seulement des chiffres (et un suffixe comme « -48 » si le bon en a un).'
        : 'Seulement des chiffres.';
    const diff = Math.abs(issue.digits - DOC_NUMBER_DIGITS);
    const s = (n) => (n > 1 ? 's' : '');
    return issue.digits < DOC_NUMBER_DIGITS
        ? `${issue.digits} chiffre${s(issue.digits)} : il en manque ${diff} (un numéro a ${DOC_NUMBER_DIGITS} chiffres).`
        : `${issue.digits} chiffres : ${diff} de trop (un numéro a ${DOC_NUMBER_DIGITS} chiffres).`;
}

// Avisos sobre el número de bon, tournée o soumission de un registro antes de guardarlo.
// Avisa si falta, si lleva caracteres inesperados, o si no tiene la cantidad de cifras esperada: 9 para
// bons y tournées (un bon con sufijo, "123456789-45", se mide antes del guion; un provisional "100…" se acepta).
// Para las soumissions el largo habitual se aprende de los registros (al menos 10 y el 60 % con el mismo largo).
export function docNumberWarnings(record, existing = []) {
    const doc = docReference(record);
    if (!doc) return [];
    const own = { bon: record.num_bon, tournee: record.num_tache, soumission: record.num_soumission }[doc.kind];
    const number = String(own ?? '').trim();
    const names = DOC_NUMBER_NAMES[doc.kind];
    if (!number) return [`Le numéro de ${names.one} est vide.`];
    if (doc.kind !== 'soumission') {
        const issue = docNumberIssue(doc.kind, number);
        if (!issue) return [];
        if (issue.chars) return [`Le numéro de ${names.one} « ${number} » contient des caractères inattendus.`];
        return [`Le numéro de ${names.one} « ${number} » a ${issue.digits} chiffres ; il en faut ${DOC_NUMBER_DIGITS}.`];
    }
    if (!/^\d+(-\d+)?$/.test(number)) return [`Le numéro de ${names.one} « ${number} » contient des caractères inattendus.`];

    const lengthCounts = {};
    let samples = 0;
    existing.forEach(other => {
        const ref = docReference(other);
        if (!ref || ref.kind !== doc.kind || !/^\d+(-\d+)?$/.test(ref.number)) return;
        const length = ref.number.split('-')[0].length;
        lengthCounts[length] = (lengthCounts[length] || 0) + 1;
        samples += 1;
    });
    const [usual, count] = Object.entries(lengthCounts).sort((a, b) => b[1] - a[1])[0] || [];
    const digits = number.split('-')[0].length;
    if (samples >= 10 && count / samples >= 0.6 && digits !== Number(usual)) {
        return [`Le numéro de ${names.one} « ${number} » a ${digits} chiffres ; les ${names.many} en ont habituellement ${usual}.`];
    }
    return [];
}

// Bon de travail y tournées distintos por mes. Cada bon o tournée genera varias filas (una por
// material), así que se cuenta cada número una sola vez dentro del mes. Las filas sin número no se pueden
// distinguir y no cuentan (se devuelven en withoutNumber). Devuelve los meses seguidos, con 0 donde no hubo ninguno.
// Los totales cuentan cada número una sola vez en todo el período, aunque aparezca en varios meses.
export function uniqueDocsByMonth(records) {
    const seen = { bon: {}, tournee: {} };
    const overall = { bon: new Set(), tournee: new Set() };
    let withoutNumber = 0;
    records.forEach(record => {
        const doc = docReference(record);
        const month = recordMonthKey(record);
        if (!doc || doc.kind === 'soumission' || !month) return;
        if (!doc.number) {
            withoutNumber += 1;
            return;
        }
        const number = doc.number.toLowerCase();
        seen[doc.kind][month] = seen[doc.kind][month] || new Set();
        seen[doc.kind][month].add(number);
        overall[doc.kind].add(number);
    });

    const keys = [...Object.keys(seen.bon), ...Object.keys(seen.tournee)].sort();
    const months = keys.length > 0 ? monthRange(keys[0], keys[keys.length - 1]) : [];
    const countsFor = (kind) => months.map(month => (seen[kind][month] ? seen[kind][month].size : 0));
    const bon = countsFor('bon');
    const tournee = countsFor('tournee');
    return { months, bon, tournee, totalBon: overall.bon.size, totalTournee: overall.tournee.size, withoutNumber };
}

export function recordDay(record) {
    const raw = record.date || record.fecha;
    if (!raw) return '';
    const date = parseRecordDate(raw);
    return isNaN(date) ? '' : localDateString(date);
}

// Ordena los registros del historial: 'date-desc' (por defecto), 'date-asc' o 'qty-desc'
export function sortRecords(records, mode = 'date-desc') {
    const time = (record) => {
        const value = parseRecordDate(record.fecha || record.date || 0).getTime();
        return isNaN(value) ? 0 : value;
    };
    const qty = (record) => Number(record.quantite || 0);
    const compare = {
        'date-asc': (a, b) => time(a) - time(b),
        'qty-desc': (a, b) => qty(b) - qty(a) || time(b) - time(a)
    }[mode] || ((a, b) => time(b) - time(a));
    return [...records].sort(compare);
}

// Junta las líneas de un mismo bon, tournée o soumission, aunque sean de días distintos. Lo que no tiene
// número, o tiene una sola línea, queda como línea suelta. Conserva el orden en que aparece cada visita.
// Cada grupo lleva sus días: `days` en el orden en que aparecen y `firstDay`/`lastDay` (el más antiguo y el más reciente).
export function groupHistory(records) {
    const items = [];
    const groups = new Map();
    records.forEach(record => {
        const qty = Number(record.quantite || 0);
        const doc = docReference(record);
        if (!doc || !doc.number) {
            items.push({ type: 'single', record, total: qty });
            return;
        }
        const key = `${doc.kind}|${doc.number.toLowerCase()}`;
        let group = groups.get(key);
        if (!group) {
            group = { type: 'group', key, kind: doc.kind, number: doc.number, lines: [], total: 0 };
            groups.set(key, group);
            items.push(group);
        }
        group.lines.push(record);
        group.total += qty;
    });

    return items.map(item => {
        if (item.type !== 'group') return item;
        if (item.lines.length === 1) return { type: 'single', record: item.lines[0], total: item.total };
        const unique = (values) => [...new Set(values.map(value => String(value ?? '').trim()).filter(Boolean))];
        const days = [...new Set(item.lines.map(recordDay))];
        const dated = days.filter(Boolean).sort();
        return {
            ...item,
            days,
            firstDay: dated[0] || '',
            lastDay: dated[dated.length - 1] || '',
            etages: unique(item.lines.map(line => line.etage)).sort(naturalCompare),
            locataires: unique(item.lines.map(line => line.locataire)).sort()
        };
    });
}

// Lo ya anotado para el bon, la tournée o la soumission que se está escribiendo (mismo número y mismo día).
// probe lleva lo que hay en el formulario: tache, num_bon, num_tache, num_soumission y date.
export function visitSummary(records, probe) {
    const doc = docReference(probe);
    const day = recordDay({ fecha: probe.date });
    if (!doc || !doc.number || !day) return null;
    const wanted = doc.number.toLowerCase();
    const summary = { kind: doc.kind, number: doc.number, lines: 0, bulbs: 0 };
    records.forEach(record => {
        const other = docReference(record);
        if (other && other.kind === doc.kind && other.number.toLowerCase() === wanted && recordDay(record) === day) {
            summary.lines += 1;
            summary.bulbs += Number(record.quantite || 0);
        }
    });
    return summary;
}

// Artículos distintos de los últimos registros (el más reciente primero), para repetirlos con un toque
export function recentReferences(history, limit = 5) {
    const seen = new Set();
    const result = [];
    for (const record of history) {
        const id = String(record.id_item ?? '').trim();
        const description = String(record.description ?? '').trim();
        if (!id && !description) continue;
        const key = id || description.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({ id, description, categorie: String(record.categorie ?? '').trim() });
        if (result.length >= limit) break;
    }
    return result;
}

const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

// Pisos que se ofrecen para un locataire, en el orden de la lista de pisos. Sin locataire, o si su fila en
// la hoja no tiene pisos (vacía o "Tous"), se ofrecen todos. `keep` (el piso ya elegido) nunca se pierde.
export function etagesForLocataire(allEtages, locataire, mapping = {}, keep = '') {
    const all = (allEtages || []).map(value => String(value ?? '').trim()).filter(Boolean);
    const name = String(locataire ?? '').trim();
    const key = name && mapping ? Object.keys(mapping).find(candidate => sameText(candidate, name)) : null;
    const assigned = key ? mapping[key] : null;
    if (!Array.isArray(assigned) || assigned.length === 0) return all;
    const list = all.filter(etage => assigned.some(value => sameText(value, etage)));
    if (list.length === 0) return all;
    const kept = String(keep ?? '').trim();
    if (kept && !list.some(etage => sameText(etage, kept))) list.push(kept);
    return list;
}

// Artículos más usados por un locataire en un piso: primero los de ese locataire en ese piso; si hay pocos,
// se completa con los de ese piso y luego con los de ese locataire. Se ordena por veces usado, luego por
// ampoules y luego por el uso más reciente. La réception de matériel no cuenta.
export function mostUsedReferences(records, { locataire = '', etage = '' } = {}, limit = 5) {
    const hasLocataire = String(locataire ?? '').trim() !== '';
    const hasEtage = String(etage ?? '').trim() !== '';
    if (!hasLocataire && !hasEtage) return [];
    const tiers = [];
    if (hasLocataire && hasEtage) tiers.push(record => sameText(record.locataire, locataire) && sameText(record.etage, etage));
    if (hasEtage) tiers.push(record => sameText(record.etage, etage));
    if (hasLocataire) tiers.push(record => sameText(record.locataire, locataire));

    const usable = (records || []).filter(record => !isReceptionTask(record.tache)
        && (String(record.id_item ?? '').trim() || String(record.description ?? '').trim()));
    const result = [];
    const seen = new Set();
    for (const matches of tiers) {
        const stats = new Map();
        usable.filter(matches).forEach(record => {
            const id = String(record.id_item ?? '').trim();
            const description = String(record.description ?? '').trim();
            const key = id || description.toLowerCase();
            const time = parseRecordDate(record.date || record.fecha).getTime() || 0;
            const entry = stats.get(key) || { id, description, categorie: String(record.categorie ?? '').trim(), uses: 0, bulbs: 0, last: 0 };
            entry.uses += 1;
            entry.bulbs += Number(record.quantite || 0);
            entry.last = Math.max(entry.last, time);
            stats.set(key, entry);
        });
        const ranked = [...stats.entries()]
            .sort(([, a], [, b]) => b.uses - a.uses || b.bulbs - a.bulbs || b.last - a.last);
        for (const [key, entry] of ranked) {
            if (seen.has(key)) continue;
            seen.add(key);
            result.push({ id: entry.id, description: entry.description, categorie: entry.categorie, uses: entry.uses });
            if (result.length >= limit) return result;
        }
    }
    return result;
}

// Con el orden por cantidad, cada visita compite con su total y no con su línea más grande
export function orderHistoryItems(items, mode) {
    return mode === 'qty-desc' ? [...items].sort((a, b) => b.total - a.total) : items;
}

// Cifras del resultado del historial: líneas, ampolletas y bons o tournées distintos
export function historyTotals(records) {
    const docs = uniqueDocsByMonth(records);
    return {
        lines: records.length,
        bulbs: records.reduce((sum, record) => sum + Number(record.quantite || 0), 0),
        bons: docs.totalBon,
        tournees: docs.totalTournee
    };
}

const CSV_HEADERS = ['Date', 'Type de tâche', 'Tournée', 'Bon de travail', 'Soumission', 'Locataire', 'Étage', 'Catégorie', 'Description', 'Quantité', 'Id', 'Note'];

// Una celda que empieza con = + - @ se abriría como fórmula en Excel; en los textos libres se antepone un apóstrofo.
// Étage y los números se dejan intactos (un piso puede ser "-1").
function csvCell(value, freeText) {
    let text = String(value ?? '');
    const risky = freeText ? /^[=+\-@\t\r]/ : /^[=@]/;
    if (risky.test(text)) text = `'${text}`;
    return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Texto CSV (separador ;, como espera Excel en francés) de los registros indicados
export function recordsToCsv(records, describe = (record) => record.description) {
    const freeTextColumns = new Set([1, 5, 7, 8, 11]);
    const rows = records.map(record => [
        recordDay(record), record.tache, record.num_tache, record.num_bon, record.num_soumission,
        record.locataire, record.etage, record.categorie, describe(record), Number(record.quantite || 0),
        record.id_item, record.note
    ]);
    return [CSV_HEADERS, ...rows]
        .map((row, rowIndex) => row.map((cell, index) => csvCell(cell, rowIndex > 0 && freeTextColumns.has(index))).join(';'))
        .join('\r\n');
}

// Nombre legible de la referencia: la descripción, o su identificador si no la tiene
export function referenceLabel(record) {
    return String(record.description ?? '').trim() || referenceKey(record);
}

// Meses con registros, del más reciente al más antiguo
export function recordMonths(records) {
    const months = new Set();
    records.forEach(record => {
        const key = recordMonthKey(record);
        if (key) months.add(key);
    });
    return [...months].sort().reverse();
}

function rankBy(records, getName) {
    const totals = {};
    records.forEach(record => {
        const name = getName(record);
        totals[name] = (totals[name] || 0) + Number(record.quantite || 0);
    });
    return Object.keys(totals)
        .map(name => ({ name, total: totals[name] }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'fr'));
}

// Resumen de un mes para el reporte imprimible; las listas van de mayor a menor
export function monthlyReport(records, monthKey) {
    const inMonth = records.filter(record => recordMonthKey(record) === monthKey);
    const docs = uniqueDocsByMonth(inMonth);
    return {
        month: monthKey,
        total: inMonth.reduce((sum, record) => sum + Number(record.quantite || 0), 0),
        lines: inMonth.length,
        bons: docs.totalBon,
        tournees: docs.totalTournee,
        etages: rankBy(inMonth.filter(record => etageKey(record)), etageGroupKey),
        references: rankBy(inMonth, referenceLabel),
        categories: rankBy(inMonth, record => String(record.categorie ?? '').trim() || 'Inconnu'),
        locataires: rankBy(inMonth, locataireKey)
    };
}

// Mes anterior a una clave AAAA-MM ("2026-01" -> "2025-12")
export function previousMonthKey(key) {
    const index = monthIndex(key) - 1;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

// Total de ampoules de los `count` meses que terminan en monthKey (incluido), con 0 en los meses sin registros
export function monthlyTrend(records, monthKey, count = 6) {
    const totals = {};
    records.forEach(record => {
        const key = recordMonthKey(record);
        if (key) totals[key] = (totals[key] || 0) + Number(record.quantite || 0);
    });
    const end = monthIndex(monthKey);
    return Array.from({ length: count }, (_, i) => {
        const index = end - count + 1 + i;
        const month = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
        return { month, total: totals[month] || 0 };
    });
}

// Meses seguidos desde el primero hasta el último, incluidos los que no tienen registros
export function monthRange(firstKey, lastKey) {
    const months = [];
    for (let index = monthIndex(firstKey); index <= monthIndex(lastKey); index += 1) {
        months.push(`${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`);
    }
    return months;
}

// Cantidad por mes de las referencias elegidas. El eje cubre todo el período de los registros,
// con los meses seguidos y en 0 donde la referencia no tuvo reemplazos.
export function monthlySeries(records, selectedKeys, getKey = referenceKey) {
    const wanted = new Set(selectedKeys);
    const totals = {};
    let first = null;
    let last = null;
    records.forEach(record => {
        const month = recordMonthKey(record);
        if (!month) return;
        if (first === null || month < first) first = month;
        if (last === null || month > last) last = month;

        const key = getKey(record);
        if (!wanted.has(key)) return;
        totals[key] = totals[key] || {};
        totals[key][month] = (totals[key][month] || 0) + Number(record.quantite || 0);
    });

    const months = first === null ? [] : monthRange(first, last);
    const series = {};
    selectedKeys.forEach(key => {
        series[key] = months.map(month => (totals[key] && totals[key][month]) || 0);
    });
    return { months, series };
}

// Las recepciones de material son entradas de stock, no reemplazos: no cuentan como consumo
export function isReceptionTask(task) {
    return /r[eé]ception/i.test(String(task ?? ''));
}

function monthIndex(key) {
    const [year, month] = key.split('-').map(Number);
    return year * 12 + (month - 1);
}

// Períodos de las estadísticas: 'all', 'last-N' (los N últimos meses, incluido el actual),
// 'year' (el año en curso) o un mes concreto AAAA-MM
export function monthInPeriod(monthKey, period, now = new Date()) {
    if (!period || period === 'all') return true;
    if (!monthKey) return false;
    const last = /^last-(\d+)$/.exec(period);
    if (last) {
        const current = now.getFullYear() * 12 + now.getMonth();
        const index = monthIndex(monthKey);
        return index > current - Number(last[1]) && index <= current;
    }
    if (period === 'year') return monthKey.startsWith(`${now.getFullYear()}-`);
    return monthKey === period;
}

// Meses que los registros no cubren enteros: el mes en curso y el primer mes si los datos empiezan
// después del día 1. Devuelve un Map mes -> motivo, para marcarlos en las gráficas.
export function incompleteMonths(records, now = new Date()) {
    const result = new Map();
    let first = null;
    records.forEach(record => {
        const raw = record.date || record.fecha;
        if (!raw) return;
        const d = parseRecordDate(raw);
        if (!isNaN(d) && (first === null || d < first)) first = d;
    });
    if (first === null) return result;

    const toKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (first.getDate() > 1) result.set(toKey(first), { kind: 'start', day: first.getDate() });
    result.set(toKey(now), { kind: 'current', day: now.getDate() });
    return result;
}

// Días de calendario entre dos fechas, ambas incluidas
export function daysBetween(start, end) {
    const from = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
    const to = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
    return Math.round((to - from) / 86400000) + 1;
}

// Inicio del seguimiento: fecha del primer registro (null si no hay fechas válidas)
export function trackingStart(records) {
    let first = null;
    records.forEach(record => {
        const raw = record.date || record.fecha;
        if (!raw) return;
        const d = parseRecordDate(raw);
        if (!isNaN(d) && (first === null || d < first)) first = d;
    });
    return first;
}

// Parte de un mes AAAA-MM que cubre el seguimiento, en días de calendario (0 a 1).
// Solo el primer mes es parcial: empezar el 8 de junio cuenta 23/30 = 0,77; los siguientes valen 1.
// until limita el final (hoy, cuando solo hay datos del mes en curso).
export function monthCoverage(key, start, until = null) {
    if (!start) return 0;
    const [year, month] = key.split('-').map(Number);
    const monthStart = new Date(year, month - 1, 1);
    const monthEnd = new Date(year, month, 0);
    const from = start > monthStart ? start : monthStart;
    const to = until && until < monthEnd ? until : monthEnd;
    if (from > to) return 0;
    return daysBetween(from, to) / monthEnd.getDate();
}

// Media mensual ponderada: total de ampoules dividido entre los meses de seguimiento, donde el primer
// mes cuenta como la fracción cubierta desde el primer registro. El mes en curso no entra mientras
// haya meses anteriores, porque aún está a medias; los meses sin registros cuentan como 0.
// months: meses que entran en el cálculo (por defecto, del primero al último de monthlyTotals).
// Devuelve { average, months } con months = meses equivalentes (p. ej. 5,8).
export function weightedMonthlyAverage(monthlyTotals, start, months = null, now = new Date()) {
    const keys = Object.keys(monthlyTotals).sort();
    const list = months || (keys.length ? monthRange(keys[0], keys[keys.length - 1]) : []);
    const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    let used = list.filter(key => key < currentKey && monthCoverage(key, start) > 0);
    let until = null;
    if (used.length === 0 && list.includes(currentKey)) {
        used = [currentKey];
        until = now;
    }
    let total = 0;
    let weight = 0;
    used.forEach(key => {
        weight += monthCoverage(key, start, until);
        total += Number(monthlyTotals[key] || 0);
    });
    if (weight <= 0) return { average: 0, months: 0 };
    return { average: total / weight, months: weight };
}

// Consumo por referencia: total de ampoules y media mensual de cada una, de la más usada a la menos usada.
// La media usa los mismos meses para todas: « months » (los del período, aunque una referencia no tenga
// registros en alguno) o, si no se dan, del primer al último mes con registros. El primer mes cuenta al
// prorata y el mes en curso no entra, como en la tarjeta « Moyenne mensuelle ». describe(record) da el
// nombre visible. Devuelve { rows: [{ key, label, category, etages, total, average }], groups, total, average }, con
// etages = los pisos donde se reemplazó (en orden natural, « Ascenseurs » al final), elevators = los números
// de las cabinas de ascensor (« ASC. # 6 » → « 6 ») y
// groups = las categorías de la más usada a la menos usada: [{ name, total, average, rows }]
export function consumptionByReference(records, start, describe = (record) => referenceKey(record), { months: wantedMonths = null, now = new Date() } = {}) {
    const byKey = new Map();
    const allMonths = {};
    (records || []).forEach(record => {
        const month = recordMonthKey(record);
        if (!month) return;
        const quantity = Number(record.quantite || 0);
        const key = referenceKey(record);
        if (!byKey.has(key)) byKey.set(key, { key, label: describe(record) || key, category: String(record.categorie ?? '').trim() || 'Inconnu', floors: new Set(), cabins: new Set(), monthly: {}, total: 0 });
        const entry = byKey.get(key);
        const floor = etageGroupKey(record);
        if (floor) entry.floors.add(floor);
        if (floor === ELEVATOR_GROUP) {
            const cabin = etageKey(record).replace(/^asc[^0-9a-z]*/i, '').trim();
            if (cabin) entry.cabins.add(cabin);
        }
        entry.total += quantity;
        entry.monthly[month] = (entry.monthly[month] || 0) + quantity;
        allMonths[month] = (allMonths[month] || 0) + quantity;
    });
    const keys = Object.keys(allMonths).sort();
    const months = wantedMonths && wantedMonths.length ? wantedMonths : keys.length ? monthRange(keys[0], keys[keys.length - 1]) : [];
    const rows = [...byKey.values()]
        .map(({ key, label, category, floors, cabins, monthly, total }) => ({
            key,
            label,
            category,
            etages: [...floors].sort((a, b) => (a === ELEVATOR_GROUP) - (b === ELEVATOR_GROUP) || naturalCompare(a, b)),
            elevators: [...cabins].sort(naturalCompare),
            total,
            average: weightedMonthlyAverage(monthly, start, months, now).average
        }))
        .sort((a, b) => b.total - a.total || naturalCompare(a.label, b.label));
    // Mismos meses para todas: la media de una categoría es la suma de las medias de sus descripciones
    const byCategory = new Map();
    rows.forEach(row => {
        if (!byCategory.has(row.category)) byCategory.set(row.category, { name: row.category, total: 0, average: 0, rows: [] });
        const group = byCategory.get(row.category);
        group.total += row.total;
        group.average += row.average;
        group.rows.push(row);
    });
    const groups = [...byCategory.values()].sort((a, b) => b.total - a.total || naturalCompare(a.name, b.name));
    return {
        rows,
        groups,
        total: rows.reduce((sum, row) => sum + row.total, 0),
        average: weightedMonthlyAverage(allMonths, start, months, now).average
    };
}

// Admite números y textos como "4,50" o "4.50 $"; devuelve null si no hay un precio válido
export function parsePrice(value) {
    if (typeof value === 'number') return isFinite(value) ? value : null;
    if (value === undefined || value === null) return null;
    const cleaned = String(value).replace(/[\s$]/g, '').replace(',', '.');
    if (cleaned === '') return null;
    const parsed = Number(cleaned);
    return isNaN(parsed) ? null : parsed;
}

// Orden natural: 1, 2, 10, 16A, RDC
export function naturalCompare(a, b) {
    return String(a).localeCompare(String(b), 'fr', { numeric: true, sensitivity: 'base' });
}

// [FIX M-4] Retrasa la ejecución de una función hasta que el usuario deja de actuar
export function debounce(fn, delay = 250) {
    let timer;
    return function (...args) {
        clearTimeout(timer);
        timer = setTimeout(() => fn.apply(this, args), delay);
    };
}

// --- Hoja Points: los puntos del plano ---------------------------------------------------------

const POINT_TEXT_FIELDS = ['point', 'etage', 'zone', 'num_point', 'emplacement', 'categorie', 'id_item', 'description', 'actif', 'note'];

// Punto con todos sus campos como texto; zona y número con el formato del código.
// Si falta el código se arma con piso, zona y número.
export function normalizePointRow(row = {}) {
    const point = {};
    POINT_TEXT_FIELDS.forEach(field => {
        point[field] = String(row[field] ?? '').trim();
    });
    point.zone = normalizeZone(point.zone);
    point.num_point = normalizePointNumber(point.num_point);
    point.point = (point.point || pointCode(point.etage, point.zone, point.num_point)).toUpperCase().replace(/\s+/g, '');
    const quantity = Number(row.quantite);
    point.quantite = row.quantite === '' || row.quantite === null || row.quantite === undefined || !Number.isFinite(quantity) ? '' : quantity;
    point.x = planCoordinate(row.x);
    point.y = planCoordinate(row.y);
    return point;
}

// Posición en el plano, en % del ancho o del alto (0 a 100, dos decimales); '' si no está colocado
export function planCoordinate(value) {
    if (value === '' || value === null || value === undefined) return '';
    const number = Number(value);
    if (!Number.isFinite(number)) return '';
    return Math.round(Math.min(100, Math.max(0, number)) * 100) / 100;
}

export function isPointPlaced(point) {
    return point?.x !== '' && point?.y !== '' && point?.x !== undefined && point?.y !== undefined;
}

// Toque en el plano -> posición en % de la imagen (rect = getBoundingClientRect de la imagen)
export function planPosition(clientX, clientY, rect, rotation = 0) {
    if (!rect || !rect.width || !rect.height) return null;
    const plan = rotateFraction((clientX - rect.left) / rect.width, (clientY - rect.top) / rect.height, 360 - normalizeRotation(rotation));
    return {
        x: planCoordinate(plan.u * 100),
        y: planCoordinate(plan.v * 100)
    };
}

// Plano girado en la pantalla: 0, 90, 180 o 270° en el sentido de las agujas del reloj
export function normalizeRotation(value) {
    const quarter = Math.round(Number(value) / 90);
    if (!Number.isFinite(quarter)) return 0;
    return (((quarter % 4) + 4) % 4) * 90;
}

// Un lugar del plano (fracciones 0–1 de su ancho y alto) visto con el plano girado:
// sus fracciones dentro del recuadro que ocupa en la pantalla. Girar 360 − r deshace el giro r.
export function rotateFraction(u, v, rotation) {
    switch (normalizeRotation(rotation)) {
    case 90: return { u: 1 - v, v: u };
    case 180: return { u: 1 - u, v: 1 - v };
    case 270: return { u: v, v: 1 - u };
    default: return { u, v };
    }
}

// Un desplazamiento en la pantalla (píxeles) expresado en los ejes del plano girado
export function screenVectorToPlan(dx, dy, rotation) {
    switch (normalizeRotation(rotation)) {
    case 90: return { dx: dy, dy: -dx };
    case 180: return { dx: -dx, dy: -dy };
    case 270: return { dx: -dy, dy: dx };
    default: return { dx, dy };
    }
}

// Lo que miden en pantalla el ancho y el alto propios del plano (rect = el recuadro girado que ocupa)
export function planScreenSize(rect, rotation) {
    if (!rect) return { width: 0, height: 0 };
    return normalizeRotation(rotation) % 180 ? { width: rect.height, height: rect.width } : { width: rect.width, height: rect.height };
}

// Ajuste fino: mueve una posición del plano unos píxeles de pantalla (rect = la imagen tal como se ve).
// Un paso nunca es menor que 0,01 %, para que cada toque de flecha se note. Con el plano girado,
// « arriba » sigue siendo arriba en la pantalla.
export function nudgePosition(position, dxPx, dyPx, rect, rotation = 0) {
    if (!position || !rect || !rect.width || !rect.height) return position;
    const step = (px, size) => {
        if (!px) return 0;
        const value = (px / size) * 100;
        return Math.sign(value) * Math.max(0.01, Math.abs(value));
    };
    const size = planScreenSize(rect, rotation);
    const move = screenVectorToPlan(dxPx, dyPx, rotation);
    return {
        x: planCoordinate(Number(position.x) + step(move.dx, size.width)),
        y: planCoordinate(Number(position.y) + step(move.dy, size.height))
    };
}

// Guías de alineación: el punto más cercano en cada eje, si está a menos de la tolerancia (en %).
// Devuelve la x y la y a las que alinearse, o null en ese eje.
export function alignmentGuides(position, others, toleranceX, toleranceY) {
    const result = { x: null, y: null };
    if (!position) return result;
    let bestX = Infinity;
    let bestY = Infinity;
    (others || []).forEach(other => {
        const ox = Number(other.x);
        const oy = Number(other.y);
        if (other.x === '' || other.y === '' || !Number.isFinite(ox) || !Number.isFinite(oy)) return;
        const dx = Math.abs(ox - position.x);
        const dy = Math.abs(oy - position.y);
        if (dx <= toleranceX && dx < bestX) { bestX = dx; result.x = ox; }
        if (dy <= toleranceY && dy < bestY) { bestY = dy; result.y = oy; }
    });
    return result;
}

// Distancias iguales entre puntos de una misma fila (eje x) o columna (eje y).
// Fila del punto: los otros puntos a menos de rowTolerance en el otro eje. Posiciones propuestas:
// - repetir una separación de la fila a partir de un punto (sin otro punto en medio);
// - el punto medio entre dos vecinos de la fila.
// Devuelve la más cercana dentro de la tolerancia y las cotas que dibujar: la nueva separación
// y las de la fila que miden lo mismo (from/to en el eje, at en el otro eje).
export function equalSpacingGuides(position, others, toleranceX, toleranceY, rowToleranceX = toleranceX, rowToleranceY = toleranceY) {
    const result = { x: null, y: null, gapsX: [], gapsY: [] };
    if (!position) return result;
    const points = (others || [])
        .filter(other => other && other.x !== '' && other.y !== '')
        .map(other => ({ x: Number(other.x), y: Number(other.y) }))
        .filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
    const solve = (main, cross, tolerance, rowTolerance) => {
        const here = position[main];
        const line = points
            .filter(point => Math.abs(point[cross] - position[cross]) <= rowTolerance)
            .sort((a, b) => a[main] - b[main]);
        if (line.length < 2) return null;
        const gaps = [];
        for (let i = 1; i < line.length; i++) {
            const gap = line[i][main] - line[i - 1][main];
            if (gap > 0) gaps.push({ from: line[i - 1], to: line[i], size: gap });
        }
        if (!gaps.length) return null;
        const candidates = [];
        gaps.forEach(gap => candidates.push({ value: (gap.from[main] + gap.to[main]) / 2, size: gap.size / 2, anchor: gap.from, other: gap.to }));
        line.forEach((anchor, i) => {
            const before = line[i - 1]?.[main] ?? -Infinity;
            const after = line[i + 1]?.[main] ?? Infinity;
            gaps.forEach(gap => {
                const right = anchor[main] + gap.size;
                const left = anchor[main] - gap.size;
                if (right < after && right <= 100) candidates.push({ value: right, size: gap.size, anchor });
                if (left > before && left >= 0) candidates.push({ value: left, size: gap.size, anchor });
            });
        });
        let best = null;
        candidates.forEach(candidate => {
            const distance = Math.abs(candidate.value - here);
            if (distance <= tolerance && (!best || distance < best.distance)) best = { ...candidate, distance };
        });
        if (!best) return null;
        const at = position[cross];
        const segment = (a, b, crossAt) => ({ from: Math.min(a, b), to: Math.max(a, b), at: crossAt });
        const marks = [segment(best.anchor[main], best.value, at)];
        if (best.other) {
            marks.push(segment(best.value, best.other[main], at));
        } else {
            // Las separaciones de la fila que miden lo mismo que la nueva (con la misma tolerancia)
            gaps.filter(gap => Math.abs(gap.size - best.size) <= tolerance)
                .forEach(gap => marks.push(segment(gap.from[main], gap.to[main], (gap.from[cross] + gap.to[cross]) / 2)));
        }
        return { value: best.value, marks };
    };
    const alongX = solve('x', 'y', toleranceX, rowToleranceY);
    const alongY = solve('y', 'x', toleranceY, rowToleranceX);
    if (alongX) { result.x = alongX.value; result.gapsX = alongX.marks; }
    if (alongY) { result.y = alongY.value; result.gapsY = alongY.marks; }
    return result;
}

// Plano de un piso: el nombre del archivo da el piso ("Étage 9.pdf" -> "9"); se compara sin espacios ni signos
export function planForEtage(plans, etage) {
    const key = pointFloor(etage);
    if (!key) return null;
    return (plans || []).find(plan => pointFloor(plan.etage) === key) || null;
}

export function isPointActive(point) {
    return !/^(non|no|false|0)$/i.test(String(point?.actif ?? '').trim());
}

// Reemplazos registrados en un punto, del más reciente al más antiguo
export function pointHistory(records, code) {
    const target = String(code ?? '').trim().toUpperCase();
    if (!target) return [];
    return records
        .filter(record => String(record.point ?? '').trim().toUpperCase() === target)
        .sort((a, b) => String(toDateOnly(b.fecha || b.date)).localeCompare(String(toDateOnly(a.fecha || a.date))));
}

// Historial de todos los puntos de una vez (código → reemplazos, del más reciente al más antiguo):
// la lista de puntos lo usa para no recorrer todos los registros por cada punto
export function pointHistories(records) {
    const byPoint = new Map();
    (records || []).forEach(record => {
        const code = String(record.point ?? '').trim().toUpperCase();
        if (!code) return;
        if (!byPoint.has(code)) byPoint.set(code, []);
        byPoint.get(code).push(record);
    });
    byPoint.forEach(list => list.sort((a, b) => String(toDateOnly(b.fecha || b.date)).localeCompare(String(toDateOnly(a.fecha || a.date)))));
    return byPoint;
}

// Plano "por remplazos": cuántas veces se cambió cada punto desde una fecha ('' = desde siempre).
// Cada registro cuenta como un cambio, sea cual sea la cantidad.
export function pointReplacementCounts(records, since = '') {
    const counts = new Map();
    (records || []).forEach(record => {
        const code = String(record.point ?? '').trim().toUpperCase();
        if (!code) return;
        if (since && toDateOnly(record.fecha || record.date) < since) return;
        counts.set(code, (counts.get(code) || 0) + 1);
    });
    return counts;
}

// Primer día de los últimos N días (hoy incluido), para marcar los puntos cambiados hace poco
export function recentSince(days, today = new Date()) {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (Number(days) - 1));
    return localDateString(start);
}

// Fecha (AAAA-MM-DD) de hace `months` meses: el inicio de "los 12 últimos meses"
export function monthsSince(months, today = new Date()) {
    return localDateString(new Date(today.getFullYear(), today.getMonth() - Number(months), today.getDate() + 1));
}

// Puntos que más se reemplazan desde una fecha ('' = desde siempre). Cuenta cada línea de reemplazo,
// aunque sean del mismo día (mañana y tarde son dos intervenciones); solo las recepciones de material
// no cuentan. Solo salen los puntos con minFailures o más.
// Devuelve [{ code, failures, bulbs, first, last, avgDays }], del que más falla al que menos.
export function problemPoints(records, { since = '', minFailures = 2 } = {}) {
    const byPoint = new Map();
    (records || []).forEach(record => {
        const code = String(record.point ?? '').trim().toUpperCase();
        if (!code || isReceptionTask(record.tache)) return;
        const day = toDateOnly(record.fecha || record.date);
        if (!day || (since && day < since)) return;
        const entry = byPoint.get(code) || { code, days: new Set(), count: 0, bulbs: 0 };
        entry.days.add(day);
        entry.count += 1;
        entry.bulbs += Number(record.quantite) || 0;
        byPoint.set(code, entry);
    });
    const dayNumber = (day) => {
        const [y, m, d] = day.split('-').map(Number);
        return Date.UTC(y, m - 1, d) / 86400000;
    };
    return [...byPoint.values()]
        .filter(entry => entry.count >= minFailures)
        .map(entry => {
            const days = [...entry.days].sort();
            const first = days[0];
            const last = days[days.length - 1];
            const avgDays = entry.count > 1 ? Math.round((dayNumber(last) - dayNumber(first)) / (entry.count - 1)) : null;
            return { code: entry.code, failures: entry.count, bulbs: entry.bulbs, first, last, avgDays };
        })
        .sort((a, b) => b.failures - a.failures
            || (a.avgDays ?? Infinity) - (b.avgDays ?? Infinity)
            || b.last.localeCompare(a.last)
            || a.code.localeCompare(b.code));
}

// Lista de la pestaña Points: por piso, zona y texto libre (código, emplacement, artículo o nota)
export function filterPoints(points, { etage = 'all', zone = 'all', search = '' } = {}) {
    const term = String(search ?? '').trim().toLowerCase();
    return points.filter(point => {
        if (etage !== 'all' && String(point.etage).trim() !== etage) return false;
        if (zone !== 'all' && normalizeZone(point.zone) !== zone) return false;
        if (!term) return true;
        return [point.point, point.emplacement, point.description, point.id_item, point.categorie, point.note]
            .some(value => String(value ?? '').toLowerCase().includes(term));
    });
}

// Orden natural del código: 9-Z2-01 antes que 10-Z1-01, y 10-Z2-05 antes que 10-Z10-01
export function sortPoints(points) {
    return [...points].sort((a, b) => naturalCompare(a.point, b.point));
}

// Cambio de referencia (Conversion LED, Changement de référence…) en un punto de Points:
// el punto con el artículo y la cantidad nuevos, o null si Points ya tiene ese artículo
export function pointAfterReferenceChange(point, record) {
    if (!point || !record) return null;
    const newId = String(record.id_item ?? '').trim();
    const newDesc = String(record.description ?? '').trim();
    if (!newId && !newDesc) return null;
    const sameArticle = newId ? String(point.id_item ?? '').trim() === newId : String(point.description ?? '').trim() === newDesc;
    if (sameArticle) return null;
    const quantity = Number(record.quantite);
    return {
        ...point,
        categorie: String(record.categorie ?? '').trim() || point.categorie,
        id_item: newId,
        description: newDesc,
        quantite: Number.isFinite(quantity) && quantity > 0 ? quantity : point.quantite
    };
}

// Inventario de un piso: puntos activos, luces (suma de « Quantité ») y totales por categoría y descripción.
// category / description vacíos = todas. byDescription se limita a la categoría elegida.
// etage ALL_ETAGES = todo el edificio (byEtage da el total de cada piso).
export const ALL_ETAGES = '*';
export function floorInventory(points, etage, { category = '', description = '' } = {}) {
    const all = etage === ALL_ETAGES;
    const floor = all ? '' : pointFloor(etage);
    const catOf = point => String(point.categorie ?? '').trim() || 'Sans catégorie';
    const descOf = point => String(point.description ?? '').trim() || String(point.id_item ?? '').trim() || 'Sans description';
    const lightsOf = point => {
        const n = Number(String(point.quantite ?? '').replace(',', '.'));
        return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const onFloor = (points || []).filter(point => (all ? pointFloor(point.etage) : floor && pointFloor(point.etage) === floor) && isPointActive(point));
    // nameOf: el nombre mostrado, si la clave agrupa por algo más (descripción dentro de su categoría)
    const group = (list, keyOf, extra = () => ({}), nameOf = keyOf) => {
        const map = new Map();
        list.forEach(point => {
            const key = keyOf(point);
            const row = map.get(key) || { name: nameOf(point), points: 0, lights: 0, ...extra(point) };
            row.points += 1;
            row.lights += lightsOf(point);
            map.set(key, row);
        });
        return [...map.values()].sort((a, b) => b.lights - a.lights || b.points - a.points || a.name.localeCompare(b.name, 'fr', { numeric: true }));
    };
    const inCategory = category ? onFloor.filter(point => catOf(point) === category) : onFloor;
    const selected = description ? inCategory.filter(point => descOf(point) === description) : inCategory;
    const sum = list => list.reduce((total, point) => total + lightsOf(point), 0);
    return {
        total: { points: onFloor.length, lights: sum(onFloor) },
        selection: { points: selected.length, lights: sum(selected) },
        byCategory: group(onFloor, catOf),
        // Una misma descripción en dos categorías son dos filas (una en cada categoría)
        byDescription: group(inCategory, point => `${catOf(point)}\u0000${descOf(point)}`, point => ({ category: catOf(point) }), descOf),
        byEtage: group(selected, point => String(point.etage ?? '').trim())
            .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })),
        items: selected,
        missingQuantity: selected.filter(point => lightsOf(point) === 0).length,
        categoryOf: catOf,
        descriptionOf: descOf
    };
}

// Documento de un reemplazo en las fichas: el tipo (« Bon de travail ») y debajo su número
export function docHtml(doc, fallbackText = '') {
    const icon = '<span aria-hidden="true" class="material-symbols-rounded">receipt_long</span>';
    if (doc && doc.number) {
        return `<span class="pc-doc">${icon}<span class="pc-doc-text"><span class="pc-doc-kind">${escapeHtml(DOC_LABELS[doc.kind])}</span><span class="pc-doc-num">${escapeHtml(doc.number)}</span></span></span>`;
    }
    const text = doc ? DOC_LABELS[doc.kind] : fallbackText;
    return text ? `<span class="pc-doc">${icon}<span class="pc-doc-text">${escapeHtml(text)}</span></span>` : '';
}

// Reemplazos del Historique que todavía no se ven en un plano (las recepciones de material no cuentan):
// - missing: líneas sin código de punto → hay que indicar el emplacement en la línea;
// - unplaced: puntos con reemplazos que aún no están ubicados en el plano (un punto agrupa sus líneas).
export function unlocatedRecords(records, points, { since = '' } = {}) {
    const byCode = new Map((points || []).map(point => [String(point.point ?? '').trim().toUpperCase(), point]));
    const missing = [];
    const unplaced = new Map();
    (records || []).forEach(record => {
        if (isReceptionTask(record.tache)) return;
        const day = toDateOnly(record.fecha || record.date);
        if (since && (!day || day < since)) return;
        const code = String(record.point ?? '').trim().toUpperCase();
        if (!code) {
            missing.push(record);
            return;
        }
        const point = byCode.get(code);
        if (point && isPointPlaced(point)) return;
        const entry = unplaced.get(code) || { code, etage: String(point?.etage ?? record.etage ?? '').trim() || etageKey(record), point: point || null, records: [] };
        entry.records.push(record);
        unplaced.set(code, entry);
    });
    const newestFirst = (a, b) => String(toDateOnly(b.fecha || b.date)).localeCompare(String(toDateOnly(a.fecha || a.date)));
    missing.sort(newestFirst);
    const list = [...unplaced.values()];
    list.forEach(entry => entry.records.sort(newestFirst));
    list.sort((a, b) => a.code.localeCompare(b.code, 'fr', { numeric: true }));
    return { missing, unplaced: list };
}
