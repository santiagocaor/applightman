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

// Fila de 3 puntos: 11-Z1-01 (20, 50) y 11-Z1-02 (35, 50) separados 15; 11-Z1-03 está fuera de la fila
function row() {
    return fakeSheet({
        points: [point('11-Z1-01', 20, 50), point('11-Z1-02', 35, 50), point('11-Z1-03', 70, 70)],
        plans: [imagePlan('11')]
    });
}

test('al arrastrar un punto cerca de la misma distancia que los otros de su fila, se pega a ella y lo marca', { timeout: 60000 }, async () => {
    const app = await openApp(browser, server.url, { seed: { lightman_api_url: SHEET_A }, sheets: { [SHEET_A]: row() } });
    const { page } = app;
    await showFloor(page, '11');
    await page.$eval('#plan-markers .plan-marker[data-code="11-Z1-03"]', element => element.click());
    await page.waitForSelector('[data-plan-action="move"]', { timeout: 10000 });
    await page.$eval('[data-plan-action="move"]', element => element.click());
    await page.waitForSelector('#plan-handle', { timeout: 10000 });
    const image = await page.$eval('#plan-image', element => {
        const rect = element.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
    });
    const handle = await page.$eval('#plan-handle', element => {
        const rect = element.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    // De (70, 70) a unos 3 px de (50, 50): 35 + 15 = 50 en la fila
    const dx = ((50.25 - 70) / 100) * image.width;
    const dy = ((50.2 - 70) / 100) * image.height;
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(handle.x + dx / 2, handle.y + dy / 2, { steps: 4 });
    await page.mouse.move(handle.x + dx, handle.y + dy, { steps: 4 });
    const pending = await page.$eval('#plan-pending', element => ({ left: element.style.left, top: element.style.top }));
    assert.deepEqual(pending, { left: '50%', top: '50%' });
    // Cotas: la nueva separación (35 → 50) y la de la fila (20 → 35), del mismo tamaño
    const gaps = await page.$$eval('#plan-gaps .plan-gap-x', elements => elements.map(element => [element.style.left, element.style.width]));
    assert.deepEqual(gaps.sort(), [['calc(20% + 2px)', 'calc(15% - 4px)'], ['calc(35% + 2px)', 'calc(15% - 4px)']]);
    // Alineado además con la fila: guía horizontal en 50
    assert.equal(await page.$eval('#plan-guide-y', element => !element.classList.contains('hidden-field') && element.style.top), '50%');
    await page.mouse.up();
    await page.$eval('[data-plan-action="confirm-move"]', element => element.click());
    await page.waitForTimeout(500);
    const placed = await page.$eval('#plan-markers .plan-marker[data-code="11-Z1-03"]', element => ({ left: element.style.left, top: element.style.top }));
    assert.deepEqual(placed, { left: '50%', top: '50%' });
    assert.equal(await page.$$eval('#plan-gaps .plan-gap', elements => elements.length), 0);
    assert.deepEqual(app.errors, []);
    await app.close();
});
