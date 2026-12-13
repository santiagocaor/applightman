// Plan de l'étage: marcadores, filtro del ojo (solo puntos reemplazados) y ficha abierta desde el inventario
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, openApp, fakeSheet, imagePlan, SHEET_A, goTo, openCard } from './harness.mjs';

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

const point = (code, x, y) => {
    const [etage, zone, num] = code.split('-');
    return { point: code, etage, zone, num_point: num, categorie: 'Halogène', id_item: 'HAL-01', description: 'Halogène MR16 50 W', quantite: 1, actif: 'Oui', x, y };
};
const replacement = (uuid, code) => {
    const [etage, zone, num] = code.split('-');
    return { uuid, date: '2026-12-02', fecha: '2026-12-02', tache: 'Tournée', num_tache: '119700001', etage, zone, num_point: num, point: code, categorie: 'Halogène', id_item: 'HAL-01', description: 'Halogène MR16 50 W', quantite: 1 };
};

// Piso 9: 9-Z1-01 reemplazado, 9-Z1-02 sin reemplazos. Piso 10: un punto sin reemplazos.
function building() {
    return fakeSheet({
        points: [point('9-Z1-01', 30, 30), point('9-Z1-02', 60, 50), point('10-Z1-01', 40, 40)],
        records: [replacement('r1', '9-Z1-01')],
        plans: [imagePlan('9'), imagePlan('10')]
    });
}

async function showFloor(page, etage) {
    await goTo(page, 'view-points');
    await openCard(page, 'plan-card');
    await page.selectOption('#plan-etage', etage);
    await page.waitForFunction(() => !document.getElementById('plan-stage').classList.contains('hidden-field'), null, { timeout: 15000 });
    await page.waitForTimeout(500);
}

const markers = (page) => page.$$eval('#plan-markers .plan-marker[data-code]', elements => [...new Set(elements.map(element => element.dataset.code))].sort());
const legend = (page) => page.$eval('#plan-legend', element => element.innerText.replace(/\s+/g, ' '));

test('el ojo deja ver solo los puntos reemplazados, y vuelve a mostrarlos todos', { timeout: 60000 }, async () => {
    const app = await openApp(browser, server.url, { seed: { lightman_api_url: SHEET_A }, sheets: { [SHEET_A]: building() } });
    await showFloor(app.page, '9');
    assert.deepEqual(await markers(app.page), ['9-Z1-01', '9-Z1-02']);
    await app.page.click('[data-replaced-toggle]');
    await app.page.waitForTimeout(300);
    assert.deepEqual(await markers(app.page), ['9-Z1-01']);
    assert.match(await legend(app.page), /1 autre masqué/);
    await app.page.click('[data-replaced-toggle]');
    await app.page.waitForTimeout(300);
    assert.deepEqual(await markers(app.page), ['9-Z1-01', '9-Z1-02']);
    assert.deepEqual(app.errors, []);
    await app.close();
});

test('con el ojo activo, un piso sin puntos reemplazados sigue mostrando sus puntos', { timeout: 60000 }, async () => {
    const app = await openApp(browser, server.url, { seed: { lightman_api_url: SHEET_A, lightman_plan_only_replaced: '1' }, sheets: { [SHEET_A]: building() } });
    await showFloor(app.page, '10');
    assert.deepEqual(await markers(app.page), ['10-Z1-01']);
    assert.deepEqual(app.errors, []);
    await app.close();
});

test('con el ojo activo, un punto sin reemplazos abierto desde el inventario se ve, y se oculta al cerrar su ficha', { timeout: 60000 }, async () => {
    const app = await openApp(browser, server.url, { seed: { lightman_api_url: SHEET_A, lightman_plan_only_replaced: '1' }, sheets: { [SHEET_A]: building() } });
    await showFloor(app.page, '9');
    assert.deepEqual(await markers(app.page), ['9-Z1-01']);
    await openCard(app.page, 'inventory-card');
    await app.page.selectOption('#inv-etage', '9');
    await app.page.waitForSelector('#inv-markers .plan-marker[data-code="9-Z1-02"]', { timeout: 15000 });
    await app.page.$eval('#inv-markers .plan-marker[data-code="9-Z1-02"]', element => element.click());
    await app.page.waitForTimeout(1200);
    assert.deepEqual(await markers(app.page), ['9-Z1-01', '9-Z1-02']);
    assert.equal(await app.page.$eval('#plan-panel', element => element.classList.contains('hidden-field')), false);
    await app.page.$eval('[data-plan-action="close"]', element => element.click());
    await app.page.waitForTimeout(400);
    assert.deepEqual(await markers(app.page), ['9-Z1-01']);
    assert.deepEqual(app.errors, []);
    await app.close();
});
