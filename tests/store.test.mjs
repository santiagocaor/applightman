process.env.TZ = 'America/Toronto';

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Almacenamiento mínimo equivalente al del navegador
class MemoryStorage {
    constructor() { this.data = new Map(); }
    getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
    setItem(key, value) { this.data.set(key, String(value)); }
    removeItem(key) { this.data.delete(key); }
    clear() { this.data.clear(); }
}

let instance = 0;

// Cada prueba carga store.js de nuevo, como al abrir la app
async function openStore(seed = {}) {
    globalThis.localStorage = new MemoryStorage();
    Object.entries(seed).forEach(([key, value]) => localStorage.setItem(key, value));
    instance += 1;
    return import(`../js/store.js?test=${instance}`);
}

const CLOUD = { lightman_api_url: 'https://example.invalid/exec' };
const record = (over = {}) => ({
    uuid: 'u1',
    fecha: '2026-08-01',
    id_item: 'A1',
    description: 'Ampoule',
    categorie: 'Halogène',
    quantite: 2,
    etage: '3',
    tache: 'Tournée',
    locataire: 'L',
    ...over
});

beforeEach(() => {
    globalThis.localStorage = new MemoryStorage();
});

test('un localStorage dañado no impide arrancar', async () => {
    const store = await openStore({
        lightman_sync_queue: '{dañado',
        lightman_notes: '[dañado',
        lightman_history: 'no json'
    });
    assert.deepEqual(store.syncQueue, []);
    assert.deepEqual(store.getNotes(), []);
    assert.deepEqual(store.getHistory(), []);
});

test('la cola también se ignora si no es una lista', async () => {
    const store = await openStore({ lightman_sync_queue: '{"a":1}' });
    assert.deepEqual(store.syncQueue, []);
});

test('un fallo al guardar (cuota llena) no rompe la app', async () => {
    const store = await openStore(CLOUD);
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    assert.doesNotThrow(() => store.setRecords([record()]));
    assert.equal(store.records.length, 1);
});

test('los valores numéricos de la hoja se convierten en texto', async () => {
    const store = await openStore(CLOUD);
    store.setRecords([record({ id_item: 801014, description: 123, etage: 7 })]);
    store.setAppOptions({ opciones: [{ id: 801014, description: 456, categorie: 'C' }], etage: [1, 'RDC'] });
    assert.equal(store.records[0].id_item, '801014');
    assert.equal(store.records[0].etage, '7');
    assert.equal(store.appOptions.opciones[0].id, '801014');
    assert.deepEqual(store.appOptions.etage, ['1', 'RDC']);
    assert.equal(store.appOptions.inventory, undefined);
});

test('el catálogo de prueba nunca sustituye al guardado', async () => {
    const store = await openStore();
    store.setAppOptions(store.mockOptions);
    assert.equal(localStorage.getItem('lightman_app_options'), null);
});

test('el catálogo real sí se guarda y se recupera', async () => {
    const options = JSON.stringify({ opciones: [{ id: 'A1', description: 'D', categorie: 'C' }] });
    const store = await openStore({
        ...CLOUD,
        lightman_app_options: options,
        lightman_cloud_records: JSON.stringify([record()])
    });
    assert.equal(store.loadCachedData(), true);
    assert.equal(store.appOptions.opciones[0].id, 'A1');
    assert.equal(store.records[0].date, '2026-08-01');
});

test('sin caché completa no se cargan datos a medias', async () => {
    const store = await openStore({ ...CLOUD, lightman_app_options: '{"opciones":[]}' });
    assert.equal(store.loadCachedData(), false);
});

test('un registro pendiente aparece una vez y marcado', async () => {
    const store = await openStore(CLOUD);
    store.addToSyncQueue(record({ uuid: 'p1' }));
    const all = store.getAllRecords();
    assert.equal(all.length, 1);
    assert.equal(all[0].isPending, true);
});

test('si el registro ya llegó a la hoja deja de contar como pendiente', async () => {
    const store = await openStore(CLOUD);
    store.addToSyncQueue(record({ uuid: 'p1' }));
    store.setRecords([record({ uuid: 'p1' })]);
    assert.equal(store.getAllRecords().length, 1);
    assert.equal(store.getAllRecords()[0].isPending, undefined);
    store.removeSyncedFromQueue();
    assert.deepEqual(store.syncQueue, []);
});

test('sincronizar conserva lo agregado mientras tanto', async () => {
    const store = await openStore(CLOUD);
    const sent = record({ uuid: 'p1' });
    store.addToSyncQueue(sent);
    const batch = [...store.syncQueue];
    store.addToSyncQueue(record({ uuid: 'p2' }));
    store.markRecordsSynced(batch);
    assert.deepEqual(store.syncQueue.map(r => r.uuid), ['p2']);
    assert.deepEqual(store.records.map(r => r.uuid), ['p1']);
});

test('la cola sobrevive al reinicio de la app', async () => {
    const first = await openStore(CLOUD);
    first.addToSyncQueue(record({ uuid: 'p1' }));
    instance += 1;
    const second = await import(`../js/store.js?test=${instance}`);
    assert.deepEqual(second.syncQueue.map(r => r.uuid), ['p1']);
});

test('editar conserva el precio guardado del mismo artículo', async () => {
    const store = await openStore(CLOUD);
    store.setRecords([record({ prix: 12 })]);
    store.editRecordLocally('u1', record({ uuid: 'nuevo', quantite: 9 }));
    assert.equal(store.records[0].prix, 12);
    assert.equal(store.records[0].quantite, 9);
    assert.equal(store.records[0].uuid, 'u1');
});

test('editar con otro artículo descarta el precio anterior', async () => {
    const store = await openStore(CLOUD);
    store.setRecords([record({ prix: 12 })]);
    store.editRecordLocally('u1', record({ id_item: 'B2' }));
    assert.equal(store.records[0].prix, undefined);
});

test('editar con otro artículo guarda el precio nuevo que trae', async () => {
    const store = await openStore(CLOUD);
    store.setRecords([record({ prix: 12 })]);
    store.editRecordLocally('u1', record({ id_item: 'B2', prix: 30 }));
    assert.equal(store.records[0].prix, 30);
});

test('editar y borrar un pendiente actúa sobre la cola', async () => {
    const store = await openStore(CLOUD);
    store.addToSyncQueue(record({ uuid: 'p1' }));
    assert.equal(store.isPendingRecord('p1'), true);
    store.editRecordLocally('p1', record({ uuid: 'p1', quantite: 9 }));
    assert.equal(store.syncQueue[0].quantite, 9);
    store.deleteRecordLocally('p1');
    assert.deepEqual(store.syncQueue, []);
});

test('el modo de prueba guarda aparte de la caché de Google Sheets', async () => {
    const store = await openStore();
    store.addRecordLocally(record());
    assert.equal(localStorage.getItem('lightman_cloud_records'), null);
    assert.equal(JSON.parse(localStorage.getItem('lightman_local_records')).length, 1);
    store.deleteRecordLocally('u1');
    assert.equal(JSON.parse(localStorage.getItem('lightman_local_records')).length, 0);
});

test('filterRecords filtra por mes local y por cada criterio', async () => {
    const store = await openStore(CLOUD);
    store.setAppOptions({ opciones: [{ id: 'A1', description: 'F15T8 18" STD', categorie: 'Halogène' }] });
    store.setRecords([
        record({ uuid: 'a', fecha: '2026-08-01', description: 'F15T8 18" STD' }),
        record({ uuid: 'b', fecha: '2026-07-31', etage: '4', id_item: 'B2', description: 'Autre', categorie: 'Fluo', tache: 'Bon' })
    ]);
    const ids = (filters) => store.filterRecords(store.records, filters).map(r => r.uuid);
    assert.deepEqual(ids({ month: '2026-08' }), ['a']);
    assert.deepEqual(ids({ month: '2026-07' }), ['b']);
    assert.deepEqual(ids({ etage: '4' }), ['b']);
    assert.deepEqual(ids({ tache: 'Bon' }), ['b']);
    assert.deepEqual(ids({ categorie: 'Fluo' }), ['b']);
    assert.deepEqual(ids({ description: 'F15T8 18" STD' }), ['a']);
    assert.deepEqual(ids({}), ['a', 'b']);
});

test('la comparación elegida se recuerda al reiniciar la app', async () => {
    const first = await openStore(CLOUD);
    assert.deepEqual(first.getCompareSelection(), { a: '', b: '' });
    first.setCompareSelection('F32T8/930', 'F32T8/935');
    instance += 1;
    const second = await import(`../js/store.js?test=${instance}`);
    assert.deepEqual(second.getCompareSelection(), { a: 'F32T8/930', b: 'F32T8/935' });
});

test('una comparación guardada dañada no rompe la app', async () => {
    for (const raw of ['{dañado', 'null', '[1,2]', '"texto"', '{"a":5}']) {
        const store = await openStore({ ...CLOUD, lightman_compare_refs: raw });
        const selection = store.getCompareSelection();
        assert.equal(typeof selection.a, 'string', raw);
        assert.equal(typeof selection.b, 'string', raw);
    }
});

test('cada gráfica de comparación recuerda su propia elección', async () => {
    const first = await openStore(CLOUD);
    first.setCompareSelection('F32T8/930', 'F32T8/935');
    first.setCompareSelection('Locataire A', 'Locataire B', 'locataires');
    instance += 1;
    const second = await import(`../js/store.js?test=${instance}`);
    assert.deepEqual(second.getCompareSelection(), { a: 'F32T8/930', b: 'F32T8/935' });
    assert.deepEqual(second.getCompareSelection('locataires'), { a: 'Locataire A', b: 'Locataire B' });
    assert.deepEqual(second.getCompareSelection('otra'), { a: '', b: '' });
});

test('el borrador del formulario se guarda, caduca a las 12 horas y se puede borrar', async () => {
    const store = await openStore();
    assert.equal(store.getDraft(), null);
    store.setDraft({ tache: 'Bon de travail', num_bon: '1001' });
    assert.deepEqual(store.getDraft(), { tache: 'Bon de travail', num_bon: '1001' });
    assert.equal(store.getDraft(Date.now() + 13 * 60 * 60 * 1000), null);
    store.clearDraft();
    assert.equal(store.getDraft(), null);
});

test('las fechas de la hoja se guardan como AAAA-MM-DD con el día de la hoja', async () => {
    const store = await openStore(CLOUD);
    store.setRecords([
        { ...record({ uuid: 'gmt' }), fecha: undefined, date: '2026-10-01T00:00:00.000Z' },
        { ...record({ uuid: 'mtl' }), fecha: undefined, date: '2026-10-01T04:00:00.000Z' },
        record({ uuid: 'plain', fecha: '2026-10-01' })
    ]);
    assert.deepEqual(store.records.map(r => r.date), ['2026-10-01', '2026-10-01', '2026-10-01']);
    assert.equal(store.records[2].fecha, '2026-10-01');
});

test('el filtro "Ascenseurs" reúne todas las cabinas', async () => {
    const store = await openStore();
    const rows = [record({ etage: 'ASC. # 22' }), record({ etage: 'ASC. # 6' }), record({ etage: '2' })];
    assert.equal(store.filterRecords(rows, { etage: 'Ascenseurs' }).length, 2);
    assert.equal(store.filterRecords(rows, { etage: 'ASC. # 6' }).length, 1);
});

test('cada cambio de nota entra en la cola, con una sola operación por nota', async () => {
    const store = await openStore(CLOUD);
    let notified = 0;
    store.onNotesChanged(() => { notified += 1; });
    const note = store.addNote('Vérifier ballast');
    store.toggleNoteCompletion(note.id);
    assert.equal(store.notesQueue.length, 1);
    assert.equal(store.notesQueue[0].op, 'save');
    assert.equal(store.notesQueue[0].note.completed, true);
    store.deleteNote(note.id);
    assert.deepEqual(store.notesQueue.map(item => item.op), ['delete']);
    assert.equal(notified, 3);
});

test('las notas de la hoja sustituyen a las del teléfono, sin perder lo pendiente', async () => {
    const store = await openStore(CLOUD);
    store.applyServerNotes([]); // primera conexión, sin notas locales
    const pending = store.addNote('Pendiente sin conexión');
    const merged = store.applyServerNotes([{ id: 'srv', text: 'De la hoja', completed: 'TRUE', timestamp: '2026-11-01T00:00:00.000Z' }]);
    assert.deepEqual(merged.map(n => n.id).sort(), [pending.id, 'srv'].sort());
    assert.equal(merged.find(n => n.id === 'srv').completed, true);
    // Una vez enviada, la nota pendiente sale de la cola y la hoja manda
    store.markNotesSynced(store.notesQueue[store.notesQueue.length - 1].seq);
    assert.deepEqual(store.applyServerNotes([]).map(n => n.id), []);
});

test('la primera vez, las notas que solo estaban en el teléfono se suben a la hoja', async () => {
    const local = JSON.stringify([{ id: 'old', text: 'Ancienne note', timestamp: '2026-10-01T00:00:00.000Z', completed: false }]);
    const store = await openStore({ ...CLOUD, lightman_notes: local });
    const merged = store.applyServerNotes([]);
    assert.deepEqual(merged.map(n => n.id), ['old']);
    assert.deepEqual(store.notesQueue.map(item => [item.op, item.id]), [['save', 'old']]);
    // La segunda vez ya no: si la hoja no la tiene es porque se borró en otro teléfono
    store.markNotesSynced(store.notesQueue[0].seq);
    assert.deepEqual(store.applyServerNotes([]), []);
});

test('los motivos de la hoja se normalizan; sin hoja, lista vacía', async () => {
    const store = await openStore(CLOUD);
    store.setAppOptions({ motif: [{ motif: ' Grillée ', retire: false }, { motif: 'Conversion LED', retire: true }, { motif: 'grillée' }, 'Autre', { motif: '' }] });
    assert.deepEqual(store.appOptions.motif, [
        { motif: 'Grillée', retire: false },
        { motif: 'Conversion LED', retire: true },
        { motif: 'Autre', retire: false }
    ]);
    store.setAppOptions({});
    assert.deepEqual(store.appOptions.motif, []);
});

test('un registro conserva su motivo y el producto retirado como texto', async () => {
    const store = await openStore(CLOUD);
    store.setRecords([{ uuid: 'm1', fecha: '2026-12-02', quantite: 18, motif: 'Conversion LED', produit_retire: 'LED A19 15W' }, { uuid: 'm2', fecha: '2026-12-02' }]);
    const [withMotif, without] = store.getAllRecords().filter(r => r.uuid === 'm1' || r.uuid === 'm2').sort((a, b) => a.uuid.localeCompare(b.uuid));
    assert.equal(withMotif.motif, 'Conversion LED');
    assert.equal(withMotif.produit_retire, 'LED A19 15W');
    assert.equal(without.motif, '');
});

test('los registros traen la zona y el número normalizados, y el código si falta', async () => {
    const store = await openStore(CLOUD);
    store.setRecords([record({ uuid: 'p1', etage: 10, zone: 'z24', num_point: 5 }), record({ uuid: 'p2', etage: '9', zone: 'Z10', num_point: '07', point: '9-Z10-07' }), record({ uuid: 'p3' })]);
    const [a, b, c] = store.getAllRecords();
    assert.deepEqual([a.zone, a.num_point, a.point], ['Z24', '05', '10-Z24-05']);
    assert.equal(b.point, '9-Z10-07');
    assert.deepEqual([c.zone, c.num_point, c.point], ['', '', '']);
});

test('un punto guardado en la app queda pendiente y se ve en la lista', async () => {
    const store = await openStore(CLOUD);
    const code = store.savePoint({ etage: '21', zone: '105', num_point: '37', emplacement: 'Couloir', quantite: 3, actif: 'Oui' });
    assert.equal(code, '21-Z105-37');
    assert.equal(store.pointsQueue.length, 1);
    const point = store.findPoint('21-z105-37');
    assert.equal(point.emplacement, 'Couloir');
    assert.equal(point.isPending, true);
});

test('al recibir los puntos de la hoja, lo pendiente se aplica encima y lo enviado sale de la cola', async () => {
    const store = await openStore(CLOUD);
    store.savePoint({ point: '21-Z105-37', etage: '21', zone: 'Z105', num_point: '37', emplacement: 'Nuevo', actif: 'Oui' });
    store.applyServerPoints([
        { point: '21-Z105-37', etage: '21', zone: 'Z105', num_point: '37', emplacement: 'Viejo', quantite: 2 },
        { point: '10-Z24-05', etage: '10', zone: 'Z24', num_point: 5, emplacement: '' }
    ]);
    assert.equal(store.findPoint('21-Z105-37').emplacement, 'Nuevo');
    assert.equal(store.findPoint('10-Z24-05').num_point, '05');
    const lastSeq = store.pointsQueue[0].seq;
    store.markPointsSynced(lastSeq);
    assert.equal(store.pointsQueue.length, 0);
    assert.equal(store.findPoint('21-Z105-37').emplacement, 'Viejo');
    assert.equal(store.findPoint('21-Z105-37').isPending, undefined);
});

test('dos cambios seguidos del mismo punto salen como uno solo y la cola sobrevive al reabrir', async () => {
    let store = await openStore(CLOUD);
    store.savePoint({ point: '21-Z105-37', emplacement: 'A', actif: 'Oui' });
    store.savePoint({ point: '21-Z105-37', emplacement: 'B', actif: 'Oui' });
    assert.equal(store.pointsQueue.length, 1);
    const saved = localStorage.getItem('lightman_points_queue');
    store = await openStore({ ...CLOUD, lightman_points_queue: saved });
    assert.equal(store.findPoint('21-Z105-37').emplacement, 'B');
    assert.equal(store.savePoint({ emplacement: 'sin código' }), null);
});

test('borrar un punto lo quita de la lista y deja una sola operación en la cola', async () => {
    const store = await openStore(CLOUD);
    store.applyServerPoints([{ point: '10-Z24-05', etage: '10', zone: 'Z24', num_point: '05' }]);
    store.savePoint({ point: '10-Z24-05', emplacement: 'Hall', actif: 'Oui' });
    store.deletePoint('10-z24-05');
    assert.equal(store.findPoint('10-Z24-05'), null);
    assert.deepEqual(store.pointsQueue.map(item => [item.op, item.code]), [['delete', '10-Z24-05']]);
    // Volver a crearlo antes de enviar: gana el último cambio
    store.savePoint({ point: '10-Z24-05', emplacement: 'Nuevo', actif: 'Oui' });
    assert.equal(store.findPoint('10-Z24-05').emplacement, 'Nuevo');
    assert.deepEqual(store.pointsQueue.map(item => item.op), ['save']);
});

// ---------- Almacenamiento lleno: nada se da por guardado si el teléfono no lo guardó ----------

test('cola llena: la línea no queda pendiente en memoria (se perdería al cerrar) y se avisa con false', async () => {
    const store = await openStore(CLOUD);
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    assert.equal(store.addToSyncQueue(record({ uuid: 'p1' })), false);
    assert.deepEqual(store.syncQueue, []);
    assert.deepEqual(store.getAllRecords(), []);
});

test('modo de prueba lleno: addRecordLocally devuelve false y no agrega la línea', async () => {
    const store = await openStore();
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    assert.equal(store.addRecordLocally(record()), false);
    assert.deepEqual(store.records, []);
});

test('modificar con el almacenamiento lleno: una línea pendiente no cambia; una ya en la hoja sí', async () => {
    const store = await openStore(CLOUD);
    store.addToSyncQueue(record({ uuid: 'p1', quantite: 2 }));
    store.setRecords([record({ uuid: 'c1', quantite: 3 })]);
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    assert.equal(store.editRecordLocally('p1', record({ uuid: 'p1', quantite: 9 })), false);
    assert.equal(store.syncQueue[0].quantite, 2);
    // La hoja ya tiene el cambio: solo falla la caché, que se vuelve a descargar
    assert.equal(store.editRecordLocally('c1', record({ uuid: 'c1', quantite: 4 })), true);
    assert.equal(store.records[0].quantite, 4);
});

// ---------- Datos separados por hoja y del modo de prueba ----------

const URL_B = 'https://other.invalid/exec';

test('cambiar de URL: los pendientes de la hoja anterior no pasan a la nueva y no se borran', async () => {
    const store = await openStore(CLOUD);
    store.addToSyncQueue(record({ uuid: 'p1' }));
    store.addNote('Note de A');
    store.savePoint({ etage: '9', zone: 'Z1', num_point: '01' });
    store.setRecords([record({ uuid: 'c1' })]);
    store.addToHistory(record({ uuid: 'p1' }));

    store.setApiUrl(URL_B);
    assert.deepEqual(store.syncQueue, []);
    assert.deepEqual(store.notesQueue, []);
    assert.deepEqual(store.pointsQueue, []);
    assert.deepEqual(store.getNotes(), []);
    assert.deepEqual(store.getPoints(), []);
    assert.deepEqual(store.getHistory(), []);
    assert.deepEqual(store.getAllRecords(), []);
    assert.equal(store.loadCachedData(), false);
    assert.equal(store.pendingCountFor(CLOUD.lightman_api_url), 3);
    assert.equal(store.pendingCountFor(URL_B), 0);

    // Lo de B se queda en B
    store.addToSyncQueue(record({ uuid: 'pB' }));
    // Al volver a A, todo lo de A sigue ahí
    store.setApiUrl(CLOUD.lightman_api_url);
    assert.deepEqual(store.syncQueue.map(r => r.uuid), ['p1']);
    assert.equal(store.notesQueue.length, 1);
    assert.equal(store.pointsQueue.length, 1);
    assert.deepEqual(store.getHistory().map(r => r.uuid), ['p1']);
    assert.equal(store.pendingCountFor(URL_B), 1);
});

test('el modo de prueba tiene sus propios datos, separados de los de la hoja', async () => {
    const store = await openStore(CLOUD);
    store.addToSyncQueue(record({ uuid: 'p1' }));
    store.addNote('Note de A');
    store.setApiUrl('');
    assert.deepEqual(store.syncQueue, []);
    assert.deepEqual(store.getNotes(), []);
    store.addNote('Note de test');
    store.setApiUrl(CLOUD.lightman_api_url);
    assert.deepEqual(store.getNotes().map(n => n.text), ['Note de A']);
});

test('los datos guardados antes de la separación siguen con la hoja configurada, sin copiarse', async () => {
    const queue = JSON.stringify([record({ uuid: 'old' })]);
    const store = await openStore({ ...CLOUD, lightman_sync_queue: queue });
    assert.deepEqual(store.syncQueue.map(r => r.uuid), ['old']);
    assert.equal(localStorage.getItem('lightman_sync_queue'), queue);
    store.setApiUrl(URL_B);
    assert.deepEqual(store.syncQueue, []);
    // Al reabrir la app con la hoja B, lo antiguo sigue siendo de A
    instance += 1;
    const reopened = await import(`../js/store.js?test=${instance}`);
    assert.equal(reopened.apiUrl, URL_B);
    assert.deepEqual(reopened.syncQueue, []);
    assert.equal(reopened.pendingCountFor(CLOUD.lightman_api_url), 1);
});

// ---------- Modo de prueba: el reemplazo con zona y número crea su punto ----------

test('modo de prueba: guardar un reemplazo con zona y número crea su punto (sin quedar pendiente de envío)', async () => {
    const store = await openStore();
    assert.equal(store.addRecordLocally(record({ zone: 'Z1', num_point: '1', quantite: 3 })), true);
    const point = store.findPoint('3-Z1-01');
    assert.ok(point);
    assert.equal(point.quantite, 3);
    assert.equal(point.categorie, 'Halogène');
    assert.equal(point.actif, 'Oui');
    assert.ok(!point.isPending);
    assert.deepEqual(store.pointsQueue, []);
    // Un segundo reemplazo en el mismo punto no lo duplica ni lo cambia
    store.addRecordLocally(record({ uuid: 'u2', zone: 'Z1', num_point: '01', quantite: 8 }));
    assert.equal(store.getPoints().length, 1);
    assert.equal(store.findPoint('3-Z1-01').quantite, 3);
    // Modificar una línea hacia otro punto también lo crea
    store.editRecordLocally('u2', record({ uuid: 'u2', zone: 'Z2', num_point: '04' }));
    assert.ok(store.findPoint('3-Z2-04'));
});

test('con Google Sheets el punto lo crea la hoja, no el teléfono', async () => {
    const store = await openStore(CLOUD);
    store.addRecordLocally(record({ zone: 'Z1', num_point: '01' }));
    assert.equal(store.findPoint('3-Z1-01'), null);
});

// ---------- Notas y puntos con el almacenamiento lleno: nada cambia si no se pudo guardar ----------

const quotaFull = () => { localStorage.setItem = () => { throw new Error('QuotaExceededError'); }; };

test('notas con el almacenamiento lleno: crear, modificar, marcar y borrar devuelven un fallo y nada cambia', async () => {
    const store = await openStore(CLOUD);
    const note = store.addNote('Première note');
    store.toggleNoteCompletion(note.id);
    const notesBefore = localStorage.getItem('lightman_notes');
    const queueBefore = localStorage.getItem('lightman_notes_queue');
    const memoryBefore = store.notesQueue;
    quotaFull();
    assert.equal(store.addNote('Deuxième note'), null);
    assert.equal(store.editNote(note.id, 'Texte modifié'), false);
    assert.equal(store.toggleNoteCompletion(note.id), false);
    assert.equal(store.deleteNote(note.id), false);
    assert.equal(store.clearCompletedNotes(), false);
    assert.equal(localStorage.getItem('lightman_notes'), notesBefore);
    assert.equal(localStorage.getItem('lightman_notes_queue'), queueBefore);
    assert.equal(store.notesQueue, memoryBefore);
    assert.deepEqual(store.getNotes().map(n => n.text), ['Première note']);
});

test('si la lista de notas no cabe después de la cola, la cola vuelve a su estado anterior', async () => {
    const store = await openStore(CLOUD);
    store.addNote('Première note');
    const queueBefore = localStorage.getItem('lightman_notes_queue');
    const original = localStorage.setItem.bind(localStorage);
    // La cola se escribe; la lista (más grande) ya no cabe
    localStorage.setItem = (key, value) => {
        if (key === 'lightman_notes') throw new Error('QuotaExceededError');
        original(key, value);
    };
    assert.equal(store.addNote('Deuxième note'), null);
    assert.equal(localStorage.getItem('lightman_notes_queue'), queueBefore);
    assert.equal(store.notesQueue.length, 1);
});

test('puntos con el almacenamiento lleno: guardar, borrar y renombrar devuelven un fallo y la cola no cambia', async () => {
    const store = await openStore(CLOUD);
    store.savePoint({ etage: '9', zone: 'Z1', num_point: '01' });
    const queueBefore = localStorage.getItem('lightman_points_queue');
    quotaFull();
    assert.equal(store.savePoint({ etage: '9', zone: 'Z1', num_point: '02' }), null);
    assert.equal(store.deletePoint('9-Z1-01'), false);
    assert.equal(store.replacePoint('9-Z1-01', { etage: '9', zone: 'Z1', num_point: '03' }), null);
    assert.equal(localStorage.getItem('lightman_points_queue'), queueBefore);
    assert.deepEqual(store.getPoints().map(p => p.point), ['9-Z1-01']);
});

test('renombrar un punto guarda el nuevo y el borrado del antiguo en un solo cambio', async () => {
    const store = await openStore(CLOUD);
    store.savePoint({ etage: '9', zone: 'Z1', num_point: '01', emplacement: 'Hall' });
    assert.equal(store.replacePoint('9-Z1-01', { ...store.findPoint('9-Z1-01'), point: '9-Z1-07', num_point: '07' }), '9-Z1-07');
    assert.deepEqual(store.pointsQueue.map(item => [item.op, item.code]), [['save', '9-Z1-07'], ['delete', '9-Z1-01']]);
    assert.deepEqual(store.getPoints().map(p => [p.point, p.emplacement]), [['9-Z1-07', 'Hall']]);
});

// ---------- Modo de prueba: los puntos hechos a mano no quedan « en attente d'envoi » ----------

test('modo de prueba: crear, corregir y borrar un punto va directo a la lista, sin cola de envío', async () => {
    const store = await openStore();
    assert.equal(store.savePoint({ etage: '9', zone: 'Z1', num_point: '01' }), '9-Z1-01');
    assert.deepEqual(store.pointsQueue, []);
    assert.ok(!store.findPoint('9-Z1-01').isPending);
    store.savePoint({ ...store.findPoint('9-Z1-01'), emplacement: 'Hall' });
    assert.equal(store.findPoint('9-Z1-01').emplacement, 'Hall');
    assert.equal(store.deletePoint('9-Z1-01'), true);
    assert.deepEqual(store.getPoints(), []);
});

test('modo de prueba: una cola antigua del mismo punto no tapa el cambio', async () => {
    const queue = JSON.stringify([{ op: 'save', code: '9-Z1-01', point: { point: '9-Z1-01', etage: '9', emplacement: 'Ancien' }, seq: 1 }]);
    const store = await openStore({ lightman_points_queue: queue });
    assert.ok(store.findPoint('9-Z1-01').isPending);
    store.savePoint({ ...store.findPoint('9-Z1-01'), emplacement: 'Nouveau' });
    assert.equal(store.findPoint('9-Z1-01').emplacement, 'Nouveau');
    assert.ok(!store.findPoint('9-Z1-01').isPending);
    assert.deepEqual(store.pointsQueue, []);
});

test('modo de prueba con el almacenamiento lleno: el punto no se guarda', async () => {
    const store = await openStore();
    quotaFull();
    assert.equal(store.savePoint({ etage: '9', zone: 'Z1', num_point: '01' }), null);
    assert.deepEqual(store.getPoints(), []);
});
