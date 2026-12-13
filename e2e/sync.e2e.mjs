// Sincronización: arranque sin conexión y cambio de URL de Google Sheets
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, openApp, fakeSheet, SHEET_A, SHEET_B, OPTIONS, acceptConfirms, stored, until, toastText } from './harness.mjs';

let server;
let browser;

before(async () => {
    server = await startServer();
    browser = await launchBrowser();
});

after(async () => {
    await browser?.close();
    await server?.close();
});

const note = (id, text) => ({ id, text, color: 'note-blue', completed: false, timestamp: '2026-12-01T10:00:00.000Z' });

test('arranque sin conexión con solo notas y puntos pendientes: al volver internet se envían', { timeout: 60000 }, async () => {
    const sheet = fakeSheet({ down: true });
    const app = await openApp(browser, server.url, {
        seed: {
            lightman_api_url: SHEET_A,
            lightman_app_options: OPTIONS,
            lightman_cloud_records: [],
            lightman_notes_uploaded: true,
            lightman_notes: [note('n1', 'Note hors ligne')],
            lightman_notes_queue: [{ op: 'save', id: 'n1', note: note('n1', 'Note hors ligne'), seq: 1 }],
            lightman_points_queue: [{ op: 'save', code: '9-Z1-05', point: { point: '9-Z1-05', etage: '9', zone: 'Z1', num_point: '05', actif: 'Oui' }, seq: 1 }]
        },
        sheets: { [SHEET_A]: sheet }
    });
    await app.context.setOffline(true);
    await app.page.waitForTimeout(300);
    sheet.down = false;
    await app.context.setOffline(false);
    assert.ok(await until(() => sheet.notes.length === 1 && sheet.points.length === 1), `peticiones recibidas: ${sheet.log.join(', ')}`);
    assert.ok(await until(async () => (await stored(app.page, 'lightman_notes_queue')).length === 0 && (await stored(app.page, 'lightman_points_queue')).length === 0));
    assert.deepEqual(app.errors, []);
    await app.close();
});

test('cambiar de URL: lo pendiente no va a la nueva hoja, no se borra y sale al volver a la anterior', { timeout: 90000 }, async () => {
    const sheetA = fakeSheet({ down: true });
    const sheetB = fakeSheet();
    const app = await openApp(browser, server.url, {
        seed: {
            lightman_api_url: SHEET_A,
            lightman_sync_queue: [{ uuid: 'pendA', fecha: '2026-12-01', etage: '9', zone: 'Z1', num_point: '01', point: '9-Z1-01', id_item: 'LED-01', quantite: 1, tache: 'Tournée', num_tache: '119700001' }],
            lightman_notes_uploaded: true,
            lightman_notes: [note('noteA', 'Note de la feuille A')],
            lightman_notes_queue: [{ op: 'save', id: 'noteA', note: note('noteA', 'Note de la feuille A'), seq: 1 }]
        },
        sheets: { [SHEET_A]: sheetA, [SHEET_B]: sheetB }
    });
    const changeUrl = async (url) => {
        await app.page.evaluate((value) => {
            document.getElementById('api-url').value = value;
            document.getElementById('save-config-btn').click();
        }, url);
        const confirms = await acceptConfirms(app.page);
        await app.page.waitForLoadState('load');
        await app.page.waitForTimeout(1500);
        return confirms;
    };

    const confirms = await changeUrl(SHEET_B);
    assert.equal(confirms.length, 1);
    assert.match(confirms[0], /Il reste 2 éléments en attente/);
    assert.deepEqual(sheetB.log.filter(action => !['getData', 'getPlans'].includes(action)), []);
    assert.deepEqual(sheetB.records, []);
    assert.deepEqual(sheetB.notes, []);
    // Con la hoja B no se ven las notas de A
    assert.equal(await app.page.$$eval('#notes-list-container .note-checkbox', elements => elements.length), 0);

    sheetA.down = false;
    const back = await changeUrl(SHEET_A);
    assert.deepEqual(back, []);
    assert.ok(await until(() => sheetA.records.length === 1 && sheetA.notes.length === 1), `peticiones de A: ${sheetA.log.join(', ')}`);
    assert.deepEqual(sheetB.records, []);
    assert.doesNotMatch(await toastText(app.page), /Erreur/);
    assert.deepEqual(app.errors, []);
    await app.close();
});
