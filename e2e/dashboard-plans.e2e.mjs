// Tablero de dirección: pestaña « Vue des plans » (planos con sus puntos) y planos en el archivo exportado
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, launchBrowser, openApp, fakeSheet, imagePlan, SHEET_A, OPTIONS } from './harness.mjs';

const point = (code, zone, num, x, y, categorie = 'LED') => ({ point: code, etage: '7', zone, num_point: num, emplacement: `Bureau ${num}`, categorie, id_item: 'L1', description: 'LED A19', actif: 'Oui', x, y });
const record = (day, code, zone, num, categorie = 'LED', month = '12') => ({
    uuid: `r-${month}-${day}-${code}`, fecha: `2026-${month}-${day}`, date: `2026-${month}-${day}`, tache: 'Tournée', num_tache: '118000001',
    locataire: 'Locataire A', etage: '7', categorie, id_item: 'L1', description: 'LED A19', quantite: 2, zone, num_point: num, point: code
});

test('la pestaña de planos muestra los puntos cambiados, sigue los filtros y va al archivo exportado', async () => {
    const server = await startServer();
    const browser = await launchBrowser();
    const points = [point('7-Z1-1', 'Z1', '1', 20, 30), point('7-Z1-2', 'Z1', '2', 60, 40, 'Halogène'), point('7-Z1-3', 'Z1', '3', 80, 70)];
    // Una línea PL sin punto (anterior a los planos): cuenta en el informe, no en los planos
    const records = [record('03', '7-Z1-1', 'Z1', '1'), record('10', '7-Z1-1', 'Z1', '1'), record('12', '7-Z1-2', 'Z1', '2', 'Halogène'),
        { ...record('14', '', '', '', 'PL'), description: 'PL-S 9W', id_item: 'P1' },
        // Reemplazo de noviembre en un punto del plano: antes de diciembre 2026, no se ve en los planos
        record('20', '7-Z1-3', 'Z1', '3', 'LED', '11')];
    const sheet = fakeSheet({ records, points, plans: [imagePlan('7'), imagePlan('9')] });
    const app = await openApp(browser, new URL('/dashboard/index.html', server.url).href, {
        seed: { lightman_api_url: SHEET_A, lightman_api_token: 'x', lightman_app_options: OPTIONS },
        sheets: { [SHEET_A]: sheet }
    });
    try {
        const { page } = app;
        await page.waitForSelector('#content:not([hidden])');
        await page.click('#tab-plans');
        await page.waitForSelector('#plan-card:not([hidden])');
        // Abre el piso con más puntos cambiados; en el plano solo están los puntos con reemplazos
        assert.equal(await page.inputValue('#plan-floor'), '7');
        assert.deepEqual((await page.locator('.plan-marker').allTextContents()).sort(), ['1', '2']);
        assert.doesNotMatch(await page.textContent('#plan-legend'), /Sans remplacement/);
        // El selector solo lleva el nombre del piso; la tabla muestra todos los puntos del piso
        assert.deepEqual(await page.locator('#plan-floor option').allTextContents(), ['Étage 7', 'Étage 9']);
        assert.equal(await page.textContent('#plan-summary'), '');
        // Totales por catégorie y por description (con su subtotal); la tabla por punto ya no está
        assert.deepEqual(await page.locator('#plan-top .plan-table-title').allTextContents(), ['Par catégorie', 'Par description']);
        assert.match(await page.textContent('.plans-note'), /remplacements faits depuis décembre 2026/);
        const tables = page.locator('#plan-top table');
        assert.deepEqual(await tables.nth(0).locator('tbody tr').allInnerTexts(), ['LED\t1\t0\t2\t4', 'Halogène\t1\t0\t1\t2', 'Total\t2\t0\t3\t6']);
        assert.deepEqual(await tables.nth(1).locator('tbody tr.row-sub th').allTextContents(), ['LED A19', 'LED A19']);
        assert.equal(await tables.count(), 2);
        // Los puntos cambiados laten, como en la app
        assert.equal(await page.$eval('.plan-marker', element => getComputedStyle(element).animationName), 'plan-pulse');
        // Nada al pasar el ratón: la información sale al hacer clic
        assert.equal(await page.getAttribute('.plan-marker[data-code="7-Z1-1"]', 'title'), null);
        await page.click('.plan-marker[data-code="7-Z1-1"]');
        // Ficha del punto como en la app: código, categoría, artículo y su historial
        assert.equal(await page.textContent('#plan-point .pc-code'), '7-Z1-1');
        assert.equal(await page.textContent('#plan-point .pc-cat'), 'sellLED');
        assert.equal(await page.locator('#plan-point .pc-event').count(), 2);
        assert.doesNotMatch(await page.textContent('#plan-point'), /null|undefined/);
        assert.match(await page.textContent('#plan-point .pc-event'), /10 déc\. 2026.*Tournée.*118000001.*2 × LED A19/);
        // La ficha flota sobre el plano, junto al punto
        const frame = await page.locator('.plan-frame').boundingBox();
        const card = await page.locator('#plan-point').boundingBox();
        assert.ok(card.x >= frame.x && card.x + card.width <= frame.x + frame.width + 1 && card.y >= frame.y);
        await page.click('#plan-point .pc-close');
        assert.equal(await page.$eval('#plan-point', element => element.hidden), true);
        // También se cierra con Échap
        await page.click('.plan-marker[data-code="7-Z1-1"]');
        await page.keyboard.press('Escape');
        assert.equal(await page.$eval('#plan-point', element => element.hidden), true);

        // Aviso sobre el plano: tocar un punto abre su ficha
        assert.match(await page.textContent('#plan-hint'), /Cliquez sur un point pour voir sa fiche/);
        // Zoom: botón, Ctrl + rueda y doble clic; con el plano ampliado aparece la mano para arrastrarlo
        const sheetWidth = () => page.$eval('#plan-sheet', element => element.style.width || '100%');
        assert.equal(await page.isDisabled('#plan-zoom-out'), true);
        await page.click('#plan-zoom-in');
        assert.equal(await sheetWidth(), '150%');
        assert.equal(await page.$eval('#plan-viewport', element => getComputedStyle(element).cursor), 'grab');
        assert.match(await page.textContent('#plan-hint'), /glisser/);
        await page.click('#plan-zoom-fit');
        assert.equal(await sheetWidth(), '100%');
        const box = await page.locator('#plan-viewport').boundingBox();
        await page.mouse.move(box.x + 30, box.y + 30);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, -100);
        await page.keyboard.up('Control');
        assert.ok(parseFloat(await sheetWidth()) > 100);
        await page.click('#plan-zoom-fit');
        await page.mouse.dblclick(box.x + 30, box.y + 30);
        assert.equal(await sheetWidth(), '150%');
        await page.click('#plan-zoom-fit');

        // Filtros propios de la pestaña: los de la izquierda (del informe) se ocultan
        const values = selector => page.$$eval(`${selector} option`, options => options.map(option => option.value).filter(Boolean));
        assert.equal(await page.isVisible('#filters-panel'), false);
        assert.equal(await page.isVisible('#active-chips'), false);
        // Sin filtro Période: solo lo hecho desde diciembre 2026 (el punto 7-Z1-3, cambiado en noviembre, no aparece)
        assert.equal(await page.$('#plan-period'), null);
        assert.equal(await page.locator('.plan-marker[data-code="7-Z1-3"]').count(), 0);
        // Catégorie solo lista lo reemplazado en un punto del plano (sin la línea PL sin punto)
        assert.deepEqual(await values('#plan-categorie'), ['Halogène', 'LED']);
        assert.deepEqual(await values('#f-categorie'), ['Halogène', 'LED', 'PL']);
        // Otro piso no cambia el informe
        await page.selectOption('#plan-floor', '9');
        await page.waitForFunction(() => document.querySelectorAll('.plan-marker').length === 0);
        assert.match(await page.textContent('#plan-summary'), /Aucun point/);
        assert.equal(await page.inputValue('#f-etage'), '');
        await page.selectOption('#plan-floor', '7');
        await page.waitForSelector('.plan-marker');
        // Con « Catégorie : LED » solo queda el punto LED; el informe no cambia
        await page.selectOption('#plan-categorie', 'LED');
        await page.waitForFunction(() => document.querySelectorAll('.plan-marker').length === 1);
        assert.equal(await page.isVisible('#plan-reset'), true);
        assert.equal(await page.inputValue('#f-categorie'), '');
        await page.click('#tab-report');
        assert.equal(await page.isVisible('#filters-panel'), true);
        await page.click('#tab-plans');
        await page.waitForFunction(() => document.querySelectorAll('.plan-marker').length === 1);
        assert.equal(await page.inputValue('#plan-categorie'), 'LED');

        // El informe sigue en su pestaña; desde los planos se exporta con un plano por piso con puntos cambiados
        const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-btn')]);
        const file = path.join(os.tmpdir(), `plans-${Date.now()}.html`);
        await download.saveAs(file);
        const html = fs.readFileSync(file, 'utf8');
        fs.unlinkSync(file);
        assert.match(html, /Vue des plans/);
        assert.equal((html.match(/data:image\/jpeg/g) || []).length, 1);
        assert.match(html, /<h4>Par catégorie<\/h4>.*<h4>Par description<\/h4>/s);
        assert.doesNotMatch(html, /Par point/);
        assert.match(html, /<tr class="group"><th scope="row">LED<\/th>/);
        // El plano exportado lleva los filtros de la pestaña
        assert.match(html, /LED · informations disponibles pour les remplacements faits depuis décembre 2026/);
        assert.doesNotMatch(html.slice(html.indexOf('<h2>Vue des plans</h2>')), /<th scope="row">Halogène<\/th>/);
        assert.ok(!html.includes(SHEET_A));
        assert.equal(await page.$eval('#view-report', element => element.hidden), true);
        assert.match(await page.textContent('#export-btn'), /Exporter en HTML/);
        assert.deepEqual(app.errors, []);
    } finally {
        await app.close();
        await browser.close();
        await server.close();
    }
});

test('con el token de lectura la pestaña de planos lo explica y no pide los planos', async () => {
    const server = await startServer();
    const browser = await launchBrowser();
    const sheet = fakeSheet({ records: [record('03', '7-Z1-1', 'Z1', '1')], plans: [imagePlan('7')] });
    const app = await openApp(browser, new URL('/dashboard/index.html', server.url).href, {
        seed: { lightman_api_url: SHEET_A, lightman_api_token: 'x', lightman_app_options: OPTIONS },
        sheets: { [SHEET_A]: sheet }
    });
    try {
        const { page } = app;
        await page.waitForSelector('#content:not([hidden])');
        // Respuesta como la del token de lectura: marcada readOnly y sin puntos
        await page.route(`${SHEET_A}*`, route => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({ status: 'success', readOnly: true, options: OPTIONS, records: sheet.records, totalRecords: 1 })
        }));
        await page.click('#refresh-btn');
        await page.waitForFunction(() => document.getElementById('loading').hidden);
        await page.click('#tab-plans');
        await page.waitForFunction(() => /jeton complet/.test(document.getElementById('plan-status').textContent));
        assert.equal(await page.$eval('#plan-card', element => element.hidden), true);
        assert.ok(!sheet.log.includes('getPlans'));
    } finally {
        await app.close();
        await browser.close();
        await server.close();
    }
});
