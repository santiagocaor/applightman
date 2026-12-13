// Notas y puntos: almacenamiento lleno y puntos hechos a mano en modo de prueba
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, openApp, fakeSheet, SHEET_A, OPTIONS, goTo, openCard, submitNewPoint, toastText, until } from './harness.mjs';

let server;
let browser;
const CLOUD = { lightman_api_url: SHEET_A, lightman_app_options: OPTIONS, lightman_cloud_records: [] };

before(async () => {
    server = await startServer();
    browser = await launchBrowser();
});

after(async () => {
    await browser?.close();
    await server?.close();
});

test('nota con el almacenamiento lleno: avisa y conserva el texto; con espacio se guarda y se envía', { timeout: 60000 }, async () => {
    const sheet = fakeSheet();
    const app = await openApp(browser, server.url, { seed: CLOUD, sheets: { [SHEET_A]: sheet } });
    await goTo(app.page, 'view-notes');
    await app.page.evaluate(() => window.e2eStorageFull(true));
    await app.page.fill('#note-text', 'Vérifier le couloir nord');
    await app.page.$eval('#save-note-btn', element => element.click());
    await app.page.waitForTimeout(400);
    assert.match(await toastText(app.page), /Mémoire de l'appareil pleine : la note n'a pas été enregistrée/);
    assert.equal(await app.page.inputValue('#note-text'), 'Vérifier le couloir nord');
    assert.equal(await app.page.$$eval('#notes-list-container .note-checkbox', elements => elements.length), 0);

    await app.page.evaluate(() => window.e2eStorageFull(false));
    await app.page.$eval('#save-note-btn', element => element.click());
    await app.page.waitForTimeout(400);
    assert.match(await toastText(app.page), /Note enregistrée/);
    assert.equal(await app.page.$$eval('#notes-list-container .note-checkbox', elements => elements.length), 1);
    assert.ok(await until(() => sheet.notes.length === 1));
    assert.deepEqual(app.errors, []);
    await app.close();
});

test('punto nuevo con el almacenamiento lleno: avisa y conserva el formulario; con espacio se guarda y se envía', { timeout: 60000 }, async () => {
    const sheet = fakeSheet();
    const app = await openApp(browser, server.url, { seed: CLOUD, sheets: { [SHEET_A]: sheet } });
    await app.page.evaluate(() => window.e2eStorageFull(true));
    await submitNewPoint(app.page, { num: '07' });
    assert.match(await toastText(app.page), /Mémoire de l'appareil pleine : le point 9-Z3-07 n'a pas été enregistré/);
    assert.equal(await app.page.$eval('#point-form-card', element => element.classList.contains('hidden-field')), false);
    assert.deepEqual([await app.page.inputValue('#pt-zone'), await app.page.inputValue('#pt-num')], ['Z3', '07']);

    await app.page.evaluate(() => window.e2eStorageFull(false));
    await app.page.$eval('#point-form', form => form.requestSubmit());
    await app.page.waitForTimeout(400);
    assert.match(await toastText(app.page), /Point 9-Z3-07 enregistré/);
    assert.ok(await until(() => sheet.points.some(point => point.point === '9-Z3-07')));
    assert.deepEqual(app.errors, []);
    await app.close();
});

test('modo de prueba: un punto creado a mano no queda « en attente d\'envoi »', { timeout: 60000 }, async () => {
    const app = await openApp(browser, server.url);
    await submitNewPoint(app.page, { num: '08' });
    assert.match(await toastText(app.page), /Point 9-Z3-08 enregistré/);
    await openCard(app.page, 'points-list-card');
    assert.match(await app.page.$eval('#points-list-card', element => element.innerText), /9-Z3-08/);
    assert.equal(await app.page.$$eval('#points-list-card .point-badge.pending', elements => elements.length), 0);
    assert.deepEqual(app.errors, []);
    await app.close();
});
