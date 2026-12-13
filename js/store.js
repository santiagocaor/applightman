// js/store.js
import { recordMonthKey, monthInPeriod, setCategoryOrder, toDateOnly, isElevator, ELEVATOR_GROUP, normalizeZone, normalizePointNumber, pointCode, normalizePointRow } from './utils.js';

// Lee JSON de localStorage sin romper la app si el contenido está dañado
export function readJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const value = JSON.parse(raw);
        return value === null || value === undefined ? fallback : value;
    } catch (error) {
        console.warn(`Donnée locale illisible (${key}) :`, error);
        return fallback;
    }
}

function writeJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch (error) {
        console.warn(`Écriture locale impossible (${key}) :`, error);
        return false;
    }
}

// Escribe varios datos como uno solo: si uno no cabe, los ya escritos vuelven a su valor anterior
function writeAllJson(entries) {
    const written = [];
    for (const [key, value] of entries) {
        let before = null;
        try {
            before = localStorage.getItem(key);
        } catch {
            // Sin lectura posible: se intenta escribir igual
        }
        if (!writeJson(key, value)) {
            written.reverse().forEach(([writtenKey, previous]) => {
                try {
                    if (previous === null) localStorage.removeItem(writtenKey);
                    else localStorage.setItem(writtenKey, previous);
                } catch (error) {
                    console.warn(`Retour arrière impossible (${writtenKey}) :`, error);
                }
            });
            return false;
        }
        written.push([key, before]);
    }
    return true;
}

// Número siguiente de una cola: mayor que todos los anteriores, también los que se reemplazan
function nextSeq(queue) {
    return queue.reduce((max, item) => Math.max(max, item.seq || 0), 0) + 1;
}

function readArray(key) {
    const value = readJson(key, []);
    return Array.isArray(value) ? value : [];
}

// Google Sheets devuelve números cuando la celda es numérica: todo se pasa a texto en un solo lugar
function toText(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

const RECORD_TEXT_FIELDS = ['uuid', 'id_item', 'description', 'categorie', 'tache', 'locataire', 'etage', 'num_bon', 'num_tache', 'num_soumission', 'note', 'motif', 'produit_retire', 'zone', 'num_point', 'point'];

function normalizeRecord(record) {
    const normalized = { ...record };
    RECORD_TEXT_FIELDS.forEach(field => {
        normalized[field] = toText(record[field]);
    });
    // La hoja puede devolver 5 en vez de "05" si alguien escribió el número a mano
    normalized.zone = normalizeZone(normalized.zone);
    normalized.num_point = normalizePointNumber(normalized.num_point);
    normalized.point = normalized.point || pointCode(normalized.etage, normalized.zone, normalized.num_point);
    // Todas las fechas se guardan como "AAAA-MM-DD": gráficas, historial y formularios leen el mismo día
    normalized.date = toDateOnly(record.date || record.fecha);
    if (record.fecha !== undefined) normalized.fecha = toDateOnly(record.fecha);
    return normalized;
}

function normalizeItem(item) {
    return {
        ...item,
        id: toText(item.id),
        description: toText(item.description),
        categorie: toText(item.categorie)
    };
}

// { "Locataire A": ["2", "3"] }: solo locataires con al menos un piso; los demás ven todos los pisos
function normalizeLocataireEtages(value) {
    const result = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
    Object.entries(value).forEach(([name, etages]) => {
        const key = toText(name);
        const list = (Array.isArray(etages) ? etages : []).map(toText).filter(Boolean);
        if (key && list.length > 0) result[key] = list;
    });
    return result;
}

function normalizeMotifs(value) {
    const seen = new Set();
    return (Array.isArray(value) ? value : [])
        .map(item => (typeof item === 'string' ? { motif: item, retire: false } : item || {}))
        .map(item => ({ motif: toText(item.motif), retire: item.retire === true }))
        .filter(item => item.motif && !seen.has(item.motif.toLowerCase()) && seen.add(item.motif.toLowerCase()));
}

function normalizeOptions(options) {
    const source = options || {};
    const list = (value) => (Array.isArray(value) ? value : []);
    return {
        opciones: list(source.opciones).map(normalizeItem),
        etage: list(source.etage).map(toText).filter(Boolean),
        tache: list(source.tache).map(toText).filter(Boolean),
        locataire: list(source.locataire).map(toText).filter(Boolean),
        locataireEtages: normalizeLocataireEtages(source.locataireEtages),
        motif: normalizeMotifs(source.motif)
    };
}

export const CONFIG_KEY = "lightman_api_url";
export const TOKEN_KEY = "lightman_api_token";
// [FIX G-1] URL nunca se escribe en el código — el usuario debe configurarla en la pantalla de Configuración
export let apiUrl = localStorage.getItem(CONFIG_KEY) || "";
export let apiToken = localStorage.getItem(TOKEN_KEY) || "";

// Cada hoja guarda sus datos aparte: pendientes, caché, historial, notas, puntos y planos de una URL
// nunca se envían ni se muestran con otra, y el modo de prueba (sin URL) tiene los suyos.
// Los datos guardados antes de esta separación son de la primera hoja que se abre después
// (la configurada en ese momento) y conservan su nombre: nada se copia ni se mueve.
const LEGACY_SCOPE_KEY = 'lightman_legacy_scope';
const TEST_SCOPE = 'test';

export function sheetScope(url) {
    const text = toText(url);
    if (!text) return TEST_SCOPE;
    // FNV-1a: un nombre corto y estable para cada URL, sin guardar la URL en los nombres
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return `sheet-${(hash >>> 0).toString(36)}`;
}

function readLegacyOwner() {
    try {
        return localStorage.getItem(LEGACY_SCOPE_KEY);
    } catch {
        return null;
    }
}

let currentScope = TEST_SCOPE;
let legacyOwner = null;

function selectScope() {
    currentScope = sheetScope(apiUrl);
    legacyOwner = readLegacyOwner();
    if (legacyOwner) return;
    legacyOwner = currentScope;
    try {
        localStorage.setItem(LEGACY_SCOPE_KEY, currentScope);
    } catch {
        // Sin espacio: se vuelve a decidir en el próximo arranque
    }
}

function keyFor(name, scope) {
    return scope === legacyOwner ? name : `${name}::${scope}`;
}

// Nombre en localStorage de un dato de la hoja actual (o del modo de prueba)
export function scopedKey(name) {
    return keyFor(name, currentScope);
}

selectScope();

// Mock Data (solo para el modo de prueba sin URL configurada)
export const mockOptions = {
    opciones: [
        { id: "FC-01", description: "801014 TCP CF14/27K SPIRAL", categorie: "Flux Compact", prix: 4.50 },
        { id: "FC-02", description: "CF11/T2/27K/SPIRAL/E26", categorie: "Flux Compact", prix: 5.25 },
        { id: "LED-01", description: "Ampoule DEL 10 W", categorie: "Éclairage Général", prix: 8.00 }
    ],
    etage: ["25", "24", "23", "22", "21", "20", "19", "18", "17", "16A", "16", "15", "14", "12", "11", "10", "9", "8", "7A", "7", "6", "5", "4", "3", "2", "1", "RDC", "SS1", "SS2", "SS3"],
    tache: ["Bon de travail", "Tournée"],
    locataire: ["Locataire A", "Locataire B", "Locataire C"]
};

export let appOptions = {
    opciones: [],
    etage: [],
    tache: [],
    locataire: []
};

export let records = [];
export let syncQueue = readArray(scopedKey('lightman_sync_queue'));
export let editingRecordUuid = null;
export let dataInfo = readJson(scopedKey('lightman_data_info'), { loaded: 0, total: 0 });

export function setEditingRecordUuid(uuid) {
    editingRecordUuid = uuid;
}

export function setApiUrl(url) {
    apiUrl = toText(url);
    try {
        if (apiUrl) {
            localStorage.setItem(CONFIG_KEY, apiUrl);
        } else {
            localStorage.removeItem(CONFIG_KEY);
        }
    } catch (error) {
        console.warn("Adresse non mémorisée :", error);
    }
    loadScopeState();
}

// Al cambiar de hoja, la app trabaja solo con los datos de la nueva; los de la anterior quedan guardados
function loadScopeState() {
    selectScope();
    syncQueue = readArray(scopedKey('lightman_sync_queue'));
    dataInfo = readJson(scopedKey('lightman_data_info'), { loaded: 0, total: 0 });
    notesQueue = readArray(scopedKey(NOTES_QUEUE_KEY));
    pointsQueue = readArray(scopedKey(POINTS_QUEUE_KEY));
    records = [];
    appOptions = { opciones: [], etage: [], tache: [], locataire: [] };
    editingRecordUuid = null;
}

// Registros, notas y puntos que esperan su envío a la hoja de esa URL
export function pendingCountFor(url) {
    const scope = sheetScope(url);
    return ['lightman_sync_queue', NOTES_QUEUE_KEY, POINTS_QUEUE_KEY]
        .reduce((total, name) => total + readArray(keyFor(name, scope)).length, 0);
}

export function setApiToken(token) {
    apiToken = token;
    if (token) {
        localStorage.setItem(TOKEN_KEY, token);
    } else {
        localStorage.removeItem(TOKEN_KEY);
    }
}

// Los registros del modo de prueba no deben mezclarse con la caché de Google Sheets
// Devuelven false si el teléfono no pudo guardarlo (almacenamiento lleno)
function persistRecords() {
    return writeJson(apiUrl ? scopedKey('lightman_cloud_records') : 'lightman_local_records', records);
}

function persistSyncQueue() {
    return writeJson(scopedKey('lightman_sync_queue'), syncQueue);
}

// Orden de las categorías para sus colores: de la más usada (tono más oscuro) a la menos usada,
// contando todos los registros; después, las del catálogo sin registros. Como se cuenta todo,
// los filtros no cambian el color de una categoría.
function refreshCategoryOrder() {
    const totals = {};
    records.forEach(r => {
        const cat = String(r.categorie ?? '').trim();
        if (cat) totals[cat] = (totals[cat] || 0) + Number(r.quantite || 0);
    });
    const fromRecords = Object.keys(totals).sort((a, b) => totals[b] - totals[a] || a.localeCompare(b, 'fr'));
    const fromCatalog = appOptions.opciones.map(item => item.categorie);
    setCategoryOrder([...fromRecords, ...fromCatalog]);
}

export function setAppOptions(options) {
    appOptions = normalizeOptions(options);
    refreshCategoryOrder();
    // El catálogo de prueba nunca se guarda: solo se conserva el catálogo real
    if (apiUrl) writeJson(scopedKey('lightman_app_options'), appOptions);
}

export function setRecords(newRecords) {
    records = (Array.isArray(newRecords) ? newRecords : []).map(normalizeRecord);
    refreshCategoryOrder();
    persistRecords();
}

export function setDataInfo(loaded, total) {
    dataInfo = { loaded, total: total || loaded };
    writeJson(scopedKey('lightman_data_info'), dataInfo);
}

// Carga el catálogo y los registros guardados; devuelve false si no hay datos válidos
export function loadCachedData() {
    const cachedOptions = readJson(scopedKey('lightman_app_options'), null);
    const cachedRecords = readJson(scopedKey('lightman_cloud_records'), null);
    if (!cachedOptions || !Array.isArray(cachedRecords)) return false;
    appOptions = normalizeOptions(cachedOptions);
    records = cachedRecords.map(normalizeRecord);
    refreshCategoryOrder();
    return true;
}

export function loadLocalRecords() {
    records = readArray('lightman_local_records').map(normalizeRecord);
    refreshCategoryOrder();
}

// Registros en la nube más los pendientes de sincronizar, sin repetir ninguno
export function getAllRecords() {
    const syncedUuids = new Set(records.map(r => r.uuid));
    const pending = syncQueue
        .filter(r => !syncedUuids.has(toText(r.uuid)))
        .map(r => ({ ...normalizeRecord(r), isPending: true }));
    return [...pending, ...records];
}

export function updateSyncQueue(queue) {
    syncQueue = queue;
    persistSyncQueue();
}

// false si no se pudo guardar en el teléfono: entonces la línea no queda pendiente (se perdería al cerrar)
export function addToSyncQueue(record) {
    syncQueue = [...syncQueue, record];
    if (persistSyncQueue()) return true;
    syncQueue = syncQueue.filter(item => item !== record);
    return false;
}

export function isPendingRecord(uuid) {
    return syncQueue.some(r => toText(r.uuid) === uuid);
}

// Saca de la cola los registros que el servidor ya confirmó; lo agregado mientras tanto sigue pendiente
export function markRecordsSynced(sentRecords) {
    const sentUuids = new Set(sentRecords.map(r => toText(r.uuid)));
    const knownUuids = new Set(records.map(r => r.uuid));
    const newRecords = sentRecords.filter(r => !knownUuids.has(toText(r.uuid))).map(normalizeRecord);
    records = [...newRecords, ...records];
    persistRecords();
    syncQueue = syncQueue.filter(r => !sentUuids.has(toText(r.uuid)));
    persistSyncQueue();
}

// Si un registro ya llegó a la hoja (p. ej. tras un timeout), deja de estar pendiente
export function removeSyncedFromQueue() {
    const syncedUuids = new Set(records.map(r => r.uuid));
    const remaining = syncQueue.filter(r => !syncedUuids.has(toText(r.uuid)));
    if (remaining.length !== syncQueue.length) {
        syncQueue = remaining;
        persistSyncQueue();
    }
}

// Modo de prueba: false si el teléfono no pudo guardarlo; entonces la línea no se agrega
export function addRecordLocally(record) {
    const previous = records;
    records = [normalizeRecord(record), ...records];
    if (!persistRecords()) {
        records = previous;
        return false;
    }
    addTestModePoint(record);
    return true;
}

export function getHistory() {
    return readArray(scopedKey('lightman_history'));
}

export function setHistory(history) {
    writeJson(scopedKey('lightman_history'), history);
}

export function addToHistory(record) {
    let history = getHistory();
    history.unshift(record);
    if (history.length > 50) history.pop(); // Mantener solo los últimos 50
    setHistory(history);
}

export function deleteRecordLocally(uuid) {
    // Eliminar de los registros en memoria principal
    records = records.filter(r => r.uuid !== uuid);
    persistRecords();

    // Eliminar de la cola de sincronización
    syncQueue = syncQueue.filter(r => toText(r.uuid) !== uuid);
    persistSyncQueue();

    // Eliminar del historial
    let history = getHistory();
    history = history.filter(r => r.uuid !== uuid);
    setHistory(history);
}

// false si el cambio de una línea que solo existe en el teléfono (pendiente o del modo de prueba)
// no se pudo guardar: entonces nada cambia. Una línea ya en la hoja solo actualiza su caché.
export function editRecordLocally(uuid, updatedRecord) {
    const updatedLocalRecord = { ...updatedRecord, date: updatedRecord.fecha, uuid: uuid };
    const previousRecords = records;
    const previousQueue = syncQueue;
    const queued = syncQueue.some(r => toText(r.uuid) === uuid);

    // Conserva los campos que el formulario no maneja; el precio guardado solo vale para el mismo artículo
    records = records.map(r => {
        if (r.uuid !== uuid) return r;
        const merged = normalizeRecord({ ...r, ...updatedLocalRecord });
        if (r.id_item !== merged.id_item && updatedRecord.prix === undefined) delete merged.prix;
        return merged;
    });
    const recordsSaved = persistRecords();

    syncQueue = syncQueue.map(r => toText(r.uuid) === uuid ? updatedLocalRecord : r);
    const queueSaved = persistSyncQueue();

    if ((!apiUrl && !recordsSaved) || (queued && !queueSaved)) {
        records = previousRecords;
        syncQueue = previousQueue;
        return false;
    }

    let history = getHistory();
    history = history.map(r => r.uuid === uuid ? updatedLocalRecord : r);
    setHistory(history);
    addTestModePoint(updatedLocalRecord);
    return true;
}

// Última comparación elegida en cada gráfica de Stats ("refs", "locataires"): se conserva para no volver a buscarla
// Borrador del formulario de Saisie: se conserva si la app se cierra o se recarga a medias.
// Un borrador de hace más de 12 horas se descarta.
const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function getDraft(now = Date.now()) {
    const draft = readJson('lightman_draft', null);
    if (!draft || typeof draft !== 'object' || !draft.values || typeof draft.values !== 'object') return null;
    if (!(now - Number(draft.savedAt) <= DRAFT_MAX_AGE_MS)) return null;
    return draft.values;
}

export function setDraft(values) {
    writeJson('lightman_draft', { values, savedAt: Date.now() });
}

export function clearDraft() {
    try {
        localStorage.removeItem('lightman_draft');
    } catch (error) {
        console.warn("Impossible d'effacer le brouillon :", error);
    }
}

// El historial se muestra agrupado por bon o tournée salvo que se desactive
export function getHistoryGrouped() {
    return readJson('lightman_history_grouped', true) !== false;
}

export function setHistoryGrouped(value) {
    writeJson('lightman_history_grouped', Boolean(value));
}

// Si está activo, tras guardar se conservan los datos de la visita para anotar la línea siguiente
export function getKeepVisit() {
    return readJson('lightman_keep_visit', false) === true;
}

export function setKeepVisit(value) {
    writeJson('lightman_keep_visit', Boolean(value));
}

const compareKey = (name) => `lightman_compare_${name}`;

export function getCompareSelection(name = 'refs') {
    const value = readJson(compareKey(name), {});
    return { a: toText(value && value.a), b: toText(value && value.b) };
}

export function setCompareSelection(a, b, name = 'refs') {
    writeJson(compareKey(name), { a: toText(a), b: toText(b) });
}

// ------------------------------------------------------------
// Notas: se guardan en el teléfono y se copian en la pestaña "Notes" de Google Sheets.
// Cada cambio entra en una cola (guardar o borrar una nota). La cola se envía cuando hay conexión;
// al recibir las notas de la hoja, los cambios aún pendientes se vuelven a aplicar encima,
// así nada de lo hecho sin conexión se pierde y lo borrado en otro teléfono desaparece aquí también.
// ------------------------------------------------------------
const NOTES_KEY = 'lightman_notes';
const NOTES_QUEUE_KEY = 'lightman_notes_queue';
const NOTES_UPLOADED_KEY = 'lightman_notes_uploaded';

export let notesQueue = readArray(scopedKey(NOTES_QUEUE_KEY));
let notesListener = null;

// app.js se suscribe para enviar la cola en cuanto cambia una nota
export function onNotesChanged(listener) {
    notesListener = listener;
}

function writeNotes(notes) {
    writeJson(scopedKey(NOTES_KEY), notes);
}

// Guarda juntas la lista de notas y sus operaciones pendientes. Solo queda la última operación
// de cada nota; seq ordena las operaciones para saber cuáles ya se enviaron.
// Devuelve false si el teléfono no pudo guardarlo (almacenamiento lleno): entonces nada cambia.
function commitNotes(notes, operations) {
    let queue = notesQueue;
    operations.forEach(operation => {
        const seq = nextSeq(queue);
        queue = [...queue.filter(item => item.id !== operation.id), { ...operation, seq }];
    });
    if (!writeAllJson([[scopedKey(NOTES_QUEUE_KEY), queue], [scopedKey(NOTES_KEY), notes]])) return false;
    notesQueue = queue;
    if (notesListener) notesListener();
    return true;
}

// Lo enviado y confirmado sale de la cola; lo que se cambió mientras tanto (seq mayor) sigue pendiente
export function markNotesSynced(lastSeq) {
    notesQueue = notesQueue.filter(item => (item.seq || 0) > lastSeq);
    writeJson(scopedKey(NOTES_QUEUE_KEY), notesQueue);
}

function applyNoteOperations(notes, operations) {
    let result = [...notes];
    operations.forEach(item => {
        result = result.filter(note => note.id !== item.id);
        if (item.op === 'save' && item.note) result.unshift(item.note);
    });
    return result;
}

function normalizeNote(note) {
    return {
        id: toText(note.id),
        text: toText(note.text),
        color: toText(note.color) || 'note-blue',
        completed: note.completed === true || /^(true|vrai|1)$/i.test(toText(note.completed)),
        timestamp: toText(note.timestamp) || new Date().toISOString()
    };
}

// Notas recibidas de la hoja: pasan a ser las del teléfono, con los cambios pendientes aplicados encima.
// La primera vez, las notas que solo estaban en este teléfono se ponen en la cola para subirlas.
export function applyServerNotes(serverNotes) {
    const fromSheet = (Array.isArray(serverNotes) ? serverNotes : []).map(normalizeNote).filter(note => note.id);
    if (!readJson(scopedKey(NOTES_UPLOADED_KEY), false)) {
        const known = new Set(fromSheet.map(note => note.id));
        getNotes().filter(note => !known.has(note.id)).forEach(note => {
            const seq = nextSeq(notesQueue);
            if (!notesQueue.some(item => item.id === note.id)) notesQueue.push({ op: 'save', id: note.id, note, seq });
        });
        writeJson(scopedKey(NOTES_QUEUE_KEY), notesQueue);
        writeJson(scopedKey(NOTES_UPLOADED_KEY), true);
    }
    const merged = applyNoteOperations(fromSheet, notesQueue)
        .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
    writeNotes(merged);
    return merged;
}

export function getNotes() {
    return readArray(scopedKey(NOTES_KEY));
}

// Devuelve la nota, o null si el teléfono no pudo guardarla
export function addNote(noteText, color = 'note-blue') {
    const newNote = {
        id: crypto.randomUUID ? crypto.randomUUID() : 'note-' + Date.now(),
        text: noteText,
        timestamp: new Date().toISOString(),
        color: color,
        completed: false
    };
    return commitNotes([newNote, ...getNotes()], [{ op: 'save', id: newNote.id, note: newNote }]) ? newNote : null;
}

export let editingNoteId = null;

export function setEditingNoteId(id) {
    editingNoteId = id;
}

// Los cambios de notas devuelven false si el teléfono no pudo guardarlos: entonces nada cambia
export function deleteNote(id) {
    return commitNotes(getNotes().filter(n => n.id !== id), [{ op: 'delete', id }]);
}

function updateNote(id, change) {
    let changed = null;
    const notes = getNotes().map(n => {
        if (n.id !== id) return n;
        changed = { ...n, ...change(n) };
        return changed;
    });
    if (!changed) return false;
    return commitNotes(notes, [{ op: 'save', id, note: changed }]);
}

export function editNote(id, newText, newColor) {
    return updateNote(id, n => ({ text: newText, color: newColor || n.color }));
}

export function toggleNoteCompletion(id) {
    return updateNote(id, n => ({ completed: !n.completed }));
}

export function clearCompletedNotes() {
    const notes = getNotes();
    const completed = notes.filter(n => n.completed);
    if (completed.length === 0) return true;
    return commitNotes(notes.filter(n => !n.completed), completed.map(n => ({ op: 'delete', id: n.id })));
}

// ------------------------------------------------------------
// Puntos del plano (hoja "Points"): la pestaña Points de la app los crea y corrige.
// Igual que las notas: cada cambio entra en una cola que se envía con conexión, y al recibir
// los puntos de la hoja los cambios aún pendientes se aplican encima.
// ------------------------------------------------------------
const POINTS_KEY = 'lightman_points';
const POINTS_QUEUE_KEY = 'lightman_points_queue';

export let pointsQueue = readArray(scopedKey(POINTS_QUEUE_KEY));
let pointsListener = null;

export function onPointsChanged(listener) {
    pointsListener = listener;
}

function mergePointOperations(points, operations) {
    const byCode = new Map(points.map(point => [point.point, point]));
    operations.forEach(item => {
        if (item.op === 'delete') {
            byCode.delete(item.code);
            return;
        }
        if (item.op !== 'save' || !item.point) return;
        const code = item.code;
        byCode.set(code, { ...(byCode.get(code) || {}), ...normalizePointRow(item.point), point: code, isPending: true });
    });
    return [...byCode.values()];
}

// Puntos de la hoja con los cambios pendientes aplicados encima
export function getPoints() {
    const fromSheet = readArray(scopedKey(POINTS_KEY)).map(normalizePointRow).filter(point => point.point);
    return mergePointOperations(fromSheet, pointsQueue);
}

export function findPoint(code) {
    const target = toText(code).toUpperCase();
    return target ? getPoints().find(point => point.point === target) || null : null;
}

// Aplica cambios de puntos como uno solo. Con Google Sheets entran en la cola de envío (solo queda
// la última operación de cada punto). En modo de prueba nada se envía: van directo a la lista del
// teléfono, sin quedar « en attente d'envoi ». Devuelve false si el teléfono no pudo guardarlos.
function commitPointOperations(operations) {
    let queue = pointsQueue;
    if (apiUrl) {
        operations.forEach(operation => {
            const seq = nextSeq(queue);
            queue = [...queue.filter(item => item.code !== operation.code), { ...operation, seq }];
        });
        if (!writeJson(scopedKey(POINTS_QUEUE_KEY), queue)) return false;
    } else {
        const byCode = new Map(readArray(scopedKey(POINTS_KEY)).map(normalizePointRow).filter(point => point.point).map(point => [point.point, point]));
        operations.forEach(operation => {
            if (operation.op === 'delete') byCode.delete(operation.code);
            else byCode.set(operation.code, { ...operation.point, point: operation.code });
        });
        // Una cola de antes en modo de prueba no debe tapar el cambio
        const codes = new Set(operations.map(operation => operation.code));
        queue = queue.filter(item => !codes.has(item.code));
        if (!writeAllJson([[scopedKey(POINTS_QUEUE_KEY), queue], [scopedKey(POINTS_KEY), [...byCode.values()]]])) return false;
    }
    pointsQueue = queue;
    if (pointsListener) pointsListener();
    return true;
}

// Guarda (crea o corrige) un punto; devuelve su código, o null si no tiene código o no se pudo guardar
export function savePoint(point) {
    const normalized = normalizePointRow(point);
    if (!normalized.point) return null;
    const code = normalized.point;
    const previous = pointsQueue.find(item => item.code === code && item.op === 'save');
    // Dos cambios seguidos del mismo punto salen como uno solo, con todos los campos
    const merged = previous ? { ...previous.point, ...normalized } : normalized;
    return commitPointOperations([{ op: 'save', code, point: merged }]) ? code : null;
}

// Borra un punto (la app solo lo permite si no tiene reemplazos); se envía como los demás cambios.
// false si no tiene código o no se pudo guardar.
export function deletePoint(code) {
    const target = toText(code).toUpperCase();
    if (!target) return false;
    return commitPointOperations([{ op: 'delete', code: target }]);
}

// Cambio de código: el punto nuevo y el borrado del antiguo se guardan juntos o ninguno.
// Devuelve el código nuevo, o null si no se pudo guardar.
export function replacePoint(oldCode, point) {
    const normalized = normalizePointRow(point);
    if (!normalized.point) return null;
    const old = toText(oldCode).toUpperCase();
    const operations = [{ op: 'save', code: normalized.point, point: normalized }];
    if (old && old !== normalized.point) operations.push({ op: 'delete', code: old });
    return commitPointOperations(operations) ? normalized.point : null;
}

export function markPointsSynced(lastSeq) {
    pointsQueue = pointsQueue.filter(item => (item.seq || 0) > lastSeq);
    writeJson(scopedKey(POINTS_QUEUE_KEY), pointsQueue);
}

// Modo de prueba: sin hoja, nadie crea el punto de un reemplazo con zona y número (en la nube lo hace
// el Apps Script). Se crea aquí con los datos de la línea, directamente en la lista de puntos del teléfono:
// no queda « en attente d'envoi », porque en modo de prueba nada se envía.
function addTestModePoint(record) {
    if (apiUrl || !record) return;
    const line = normalizeRecord(record);
    const code = line.point.toUpperCase();
    if (!code || findPoint(code)) return;
    savePoint({
        point: code,
        etage: line.etage,
        zone: line.zone,
        num_point: line.num_point,
        categorie: line.categorie,
        id_item: line.id_item,
        description: line.description,
        quantite: line.quantite,
        actif: 'Oui'
    });
}

export function applyServerPoints(serverPoints) {
    const list = (Array.isArray(serverPoints) ? serverPoints : []).map(normalizePointRow).filter(point => point.point);
    writeJson(scopedKey(POINTS_KEY), list);
    return getPoints();
}

// [FIX M-7] Función centralizada de filtrado — usada por charts.js y ui.js para evitar duplicación de lógica
export function filterRecords(records, { month = 'all', etage = 'all', tache = 'all', locataire = 'all', categorie = 'all', description = 'all' } = {}) {
    let filtered = [...records];

    if (month !== 'all') {
        filtered = filtered.filter(r => monthInPeriod(recordMonthKey(r), month));
    }

    if (etage !== 'all') {
        // "Ascenseurs" agrupa todas las cabinas (ASC. # n); cualquier otro valor es un piso exacto
        filtered = etage === ELEVATOR_GROUP
            ? filtered.filter(r => isElevator(r.etage))
            : filtered.filter(r => String(r.etage).trim() === etage);
    }

    if (tache !== 'all') {
        filtered = filtered.filter(r => r.tache === tache);
    }

    if (locataire !== 'all') {
        filtered = filtered.filter(r => String(r.locataire || "").trim() === locataire);
    }

    if (categorie !== 'all') {
        filtered = filtered.filter(r => {
            let recCat = r.categorie;
            if (!recCat && r.id_item) {
                const foundOpt = appOptions.opciones.find(opt => opt.id === r.id_item);
                if (foundOpt) recCat = foundOpt.categorie;
            }
            return recCat === categorie;
        });
    }

    if (description !== 'all') {
        filtered = filtered.filter(r => {
            const idKey = r.id_item || 'Inconnu';
            const foundOpt = appOptions.opciones.find(opt => opt.id === idKey);
            const desc = (foundOpt && foundOpt.description) ? foundOpt.description : (r.description || idKey);
            return desc === description;
        });
    }

    return filtered;
}
