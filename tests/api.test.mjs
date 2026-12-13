// Guardado y sincronización de api.js con un DOM mínimo, fetch simulado y datos inventados
process.env.TZ = 'America/Toronto';

import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
    constructor() { this.data = new Map(); }
    getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
    setItem(key, value) { this.data.set(key, String(value)); }
    removeItem(key) { this.data.delete(key); }
    clear() { this.data.clear(); }
}

// Avisos mostrados (texto de cada toast) y peticiones enviadas al Apps Script
const toasts = [];
const requests = [];
let server = () => ({ status: 'success' });

function fakeElement() {
    const element = {
        style: {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute() {},
        addEventListener() {},
        appendChild() {},
        remove() {},
        querySelector: () => null
    };
    return new Proxy(element, {
        set(target, key, value) {
            target[key] = value;
            if (key === 'innerHTML') toasts.push(String(value).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim());
            return true;
        }
    });
}

globalThis.localStorage = new MemoryStorage();
globalThis.document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: fakeElement,
    body: { appendChild() {} },
    documentElement: { getAttribute: () => 'light', setAttribute() {} }
};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
globalThis.window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
globalThis.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : { action: new URL(url).searchParams.get('action') };
    requests.push(body.action);
    const result = server(body);
    if (result instanceof Error) throw result;
    return { ok: true, json: async () => result };
};

const store = await import('../js/store.js');
const api = await import('../js/api.js');

const URL_A = 'https://example.invalid/exec';
const record = (over = {}) => ({ uuid: 'r1', fecha: '2026-12-01', etage: '9', zone: 'Z1', num_point: '01', point: '9-Z1-01', id_item: 'A1', categorie: 'LED', quantite: 2, tache: 'Tournée', ...over });
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const storageFull = () => { localStorage.setItem = () => { throw new Error('QuotaExceededError'); }; };

beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout'] });
    globalThis.localStorage = new MemoryStorage();
    localStorage.setItem('lightman_draft', JSON.stringify({ values: { zone: 'Z1' }, savedAt: Date.now() }));
    store.setApiUrl(URL_A);
    navigator.onLine = true;
    toasts.length = 0;
    requests.length = 0;
    server = () => ({ status: 'success' });
});

test('sin conexión y con el almacenamiento lleno: avisa del fallo, no anuncia el guardado y conserva lo escrito', async () => {
    navigator.onLine = false;
    storageFull();
    await api.saveRecordToCloud(record());
    assert.equal(store.syncQueue.length, 0);
    assert.match(toasts.at(-1), /Mémoire de l'appareil pleine/);
    assert.ok(!toasts.some(text => /sauvegardé/.test(text)));
    // El borrador del formulario sigue ahí: la pantalla no se vació
    assert.notEqual(localStorage.getItem('lightman_draft'), null);
});

test('si la hoja no responde y el almacenamiento está lleno, tampoco se pierde lo escrito', async () => {
    server = () => new Error('Failed to fetch');
    storageFull();
    await api.saveRecordToCloud(record());
    assert.equal(store.syncQueue.length, 0);
    assert.match(toasts.at(-1), /Mémoire de l'appareil pleine/);
    assert.notEqual(localStorage.getItem('lightman_draft'), null);
});

test('modificar una línea pendiente con el almacenamiento lleno: no cambia nada y se puede reintentar', async () => {
    navigator.onLine = false;
    await api.saveRecordToCloud(record());
    assert.equal(store.syncQueue.length, 1);
    store.setEditingRecordUuid('r1');
    storageFull();
    await api.editRecord('r1', record({ quantite: 5 }));
    assert.equal(store.syncQueue[0].quantite, 2);
    assert.equal(store.editingRecordUuid, 'r1');
    assert.match(toasts.at(-1), /la modification n'a pas été enregistrée/);
});

test('arrancar sin conexión con solo notas y puntos pendientes: al volver internet se envían', async () => {
    store.addNote('Note hors ligne');
    store.savePoint({ etage: '9', zone: 'Z1', num_point: '05' });
    // Arranque sin conexión: la hoja no responde
    server = () => new Error('Failed to fetch');
    await api.fetchDataFromCloud(false);
    // Lo que hacía el evento « online » antes: las colas esperaban sin saber que la hoja las acepta
    server = (body) => (body.action === 'getData'
        ? { status: 'success', options: {}, records: [], notes: [], points: [] }
        : { status: 'success' });
    await api.syncNotes();
    await api.syncPoints();
    assert.deepEqual(requests.filter(action => action === 'syncNotes' || action === 'syncPoints'), []);
    // Ahora: se piden los datos de la hoja y las colas salen
    await api.resumeCloudSync();
    await flush();
    assert.ok(requests.includes('syncNotes'));
    assert.ok(requests.includes('syncPoints'));
    assert.equal(store.notesQueue.length, 0);
    assert.equal(store.pointsQueue.length, 0);
});

test('al volver internet con registros pendientes, se envían primero y después se piden los datos', async () => {
    navigator.onLine = false;
    await api.saveRecordToCloud(record());
    navigator.onLine = true;
    await api.resumeCloudSync();
    assert.deepEqual(requests, ['addRecordsBatch']);
    assert.equal(store.syncQueue.length, 0);
});
