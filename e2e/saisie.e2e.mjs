// Saisie: guardar en línea, sin red, con el almacenamiento lleno y en modo de prueba
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, openApp, fakeSheet, SHEET_A, OPTIONS, submitRecord, formValues, toastText, stored, goTo, openCard, until } from './harness.mjs';

let server;
let browser;
const CACHED = { lightman_app_options: OPTIONS, lightman_cloud_records: [] };

before(async () => {
    server = await startServer();
    browser = await launchBrowser();
});

after(async () => {
    await browser?.close();
    await server?.close();
});

test('en línea: la línea llega a la hoja y el formulario se vacía', { timeout: 60000 }, async () => {
    const sheet = fakeSheet();
    const app = await openApp(browser, server.url, { seed: { lightman_api_url: SHEET_A }, sheets: { [SHEET_A]: sheet } });
    await submitRecord(app.page);
    assert.match(await toastText(app.page), /Enregistrement réussi/);
    assert.deepEqual(sheet.records.map(record => record.point), ['9-Z1-01']);
    assert.deepEqual(await formValues(app.page), { tournee: '', zone: '', num: '', description: '' });
    assert.deepEqual(app.errors, []);
    await app.close();
});

test('sin red: la línea queda pendiente y sale al volver la conexión', { timeout: 60000 }, async () => {
    const sheet = fakeSheet();
    const app = await openApp(browser, server.url, { seed: { lightman_api_url: SHEET_A }, sheets: { [SHEET_A]: sheet } });
    await app.context.setOffline(true);
    await submitRecord(app.page);
    assert.match(await toastText(app.page), /Hors ligne/);
    assert.equal((await stored(app.page, 'lightman_sync_queue')).length, 1);
    await app.context.setOffline(false);
    assert.ok(await until(() => sheet.records.length === 1), 'la línea no llegó a la hoja');
    assert.ok(await until(async () => (await stored(app.page, 'lightman_sync_queue')).length === 0));
    assert.deepEqual(app.errors, []);
    await app.close();
});

for (const mode of ['cloud', 'test']) {
    test(`almacenamiento lleno (${mode === 'cloud' ? 'hoja inaccesible' : 'modo de prueba'}): avisa, conserva el formulario y no anuncia un guardado`, { timeout: 60000 }, async () => {
        const sheets = mode === 'cloud' ? { [SHEET_A]: fakeSheet({ down: true }) } : {};
        const seed = mode === 'cloud' ? { lightman_api_url: SHEET_A, ...CACHED } : {};
        const app = await openApp(browser, server.url, { seed, sheets });
        await app.page.evaluate(() => window.e2eStorageFull(true));
        await submitRecord(app.page);
        const toast = await toastText(app.page);
        assert.match(toast, /Mémoire de l'appareil pleine/);
        assert.doesNotMatch(toast, /sauvegardé|Enregistré localement/);
        assert.deepEqual(await formValues(app.page), { tournee: '119700001', zone: 'Z1', num: '01', description: 'Ampoule DEL 10 W' });
        // Con espacio otra vez, el mismo formulario se guarda
        await app.page.evaluate(() => window.e2eStorageFull(false));
        await app.page.click('#record-form button[type="submit"]');
        await app.page.waitForTimeout(1200);
        const lines = [...await stored(app.page, 'lightman_sync_queue'), ...await stored(app.page, 'lightman_local_records')];
        assert.equal(lines.filter(line => line.point === '9-Z1-01').length, 1);
        assert.deepEqual(app.errors, []);
        await app.close();
    });
}

test('modo de prueba: un reemplazo con zona y número crea su punto en Points y en el inventario', { timeout: 60000 }, async () => {
    const app = await openApp(browser, server.url);
    await submitRecord(app.page, { quantite: '3' });
    assert.match(await toastText(app.page), /Mode test/);
    await goTo(app.page, 'view-points');
    await openCard(app.page, 'points-list-card');
    assert.match(await app.page.$eval('#points-list-card', element => element.innerText), /9-Z1-01/);
    assert.equal(await app.page.$$eval('#points-list-card .point-badge.pending', elements => elements.length), 0);
    await openCard(app.page, 'inventory-card');
    await app.page.selectOption('#inv-etage', '9');
    await app.page.waitForTimeout(400);
    assert.match(await app.page.$eval('#inv-summary', element => element.innerText.replace(/\s+/g, ' ')), /3 .*1/);
    assert.deepEqual(app.errors, []);
    await app.close();
});
