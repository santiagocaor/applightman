// Statistiques: tabla « Consommation par description » al final, con el total y la media mensual,
// y la tarjeta « Moyenne mensuelle » con la misma regla
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, openApp, fakeSheet, goTo, SHEET_A, OPTIONS } from './harness.mjs';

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

const line = (uuid, fecha, id_item, categorie, quantite, etage = '9') => ({
    uuid, fecha, date: fecha, tache: 'Tournée', num_tache: `11980000${uuid}`, etage, locataire: 'Locataire A',
    categorie, id_item, description: id_item, quantite
});

test('la tabla de consumo lista cada descripción con su total y su media mensual', { timeout: 60000 }, async () => {
    // Septiembre, octubre y noviembre completos: media = total / 3
    const records = [
        line('1', '2026-09-01', 'LED-01', 'Éclairage Général', 6),
        line('2', '2026-10-02', 'LED-01', 'Éclairage Général', 3, '21'),
        line('3', '2026-10-09', 'HAL-01', 'Halogène', 3),
        line('4', '2026-11-20', 'LED-01', 'Éclairage Général', 3, '1'),
        line('5', '2026-11-21', 'LED-02', 'Éclairage Général', 3, 'ASC. # 6')
    ];
    const app = await openApp(browser, server.url, {
        seed: { lightman_api_url: SHEET_A, lightman_app_options: OPTIONS, lightman_cloud_records: records },
        sheets: { [SHEET_A]: fakeSheet({ records }) }
    });
    try {
        const { page } = app;
        await goTo(page, 'view-stats');
        const setFilter = (id, value) => page.evaluate(([id, value]) => {
            const select = document.getElementById(id);
            select.value = value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }, [id, value]);
        await setFilter('filter-month', 'all');
        await page.waitForTimeout(300);
        const rows = (selector) => page.$$eval(selector, list => list.map(row => [...row.cells].map(cell => cell.textContent.replace(/\s+/g, ' ').trim())));

        // Agrupada por categoría (con su subtotal), de la más usada a la menos usada; debajo, sus
        // descripciones: la del catálogo, sin el código, con los pisos donde se usa en la fila de abajo
        // (a lo ancho de las tres columnas)
        assert.deepEqual(await rows('#consumption-table tbody tr'), [
            ['Éclairage Général', '15', '5,0'],
            ['Ampoule DEL 10 W', '12', '4,0'],
            ['Étages 1, 9, 21'],
            ['LED-02', '3', '1,0'],
            // Cabinas de ascensor, abreviadas y con su número
            ['Asc. 6'],
            ['Halogène', '3', '1,0'],
            ['Halogène MR16 50 W', '3', '1,0'],
            ['Étage 9']
        ]);
        assert.deepEqual(await page.$$eval('#consumption-table tbody tr', list => list.map(row => row.className)), [
            'inv-group', 'inv-sub has-floors', 'consumption-floors-row', 'inv-sub has-floors', 'consumption-floors-row',
            'inv-group', 'inv-sub has-floors', 'consumption-floors-row'
        ]);
        assert.equal(await page.getAttribute('#consumption-table .consumption-floors-row td', 'colspan'), '3');
        // El total y la media de la tarjeta « Moyenne mensuelle »
        assert.deepEqual(await rows('#consumption-table tfoot tr'), [['Total', '18', '6,0']]);
        assert.equal((await page.textContent('#stat-avg')).trim(), '6,0');
        assert.match(await page.textContent('#consumption-note'), /3 descriptions en 2 catégories · /);

        // Tocar una categoría pliega sus descripciones (solo queda su fila con el subtotal) y volver a tocarla
        // las despliega
        const visibleRows = () => page.$$eval('#consumption-table tbody tr', list => list.filter(row => row.offsetParent !== null).map(row => row.cells[0].textContent.replace(/\s+/g, ' ').trim()));
        const toggle = '#consumption-table .consumption-toggle[data-category="Éclairage Général"]';
        assert.equal(await page.getAttribute(toggle, 'aria-expanded'), 'true');
        await page.click(toggle);
        assert.equal(await page.getAttribute(toggle, 'aria-expanded'), 'false');
        assert.deepEqual(await visibleRows(), ['Éclairage Général', 'Halogène', 'Halogène MR16 50 W', 'Étage 9']);
        await page.click(toggle);
        assert.equal(await page.getAttribute(toggle, 'aria-expanded'), 'true');
        assert.equal((await visibleRows()).length, 8);
        // Plegada, sigue plegada al cambiar los filtros
        await page.click(toggle);
        await setFilter('filter-etage', '9');
        await page.waitForTimeout(300);
        assert.equal(await page.getAttribute(toggle, 'aria-expanded'), 'false');
        await page.click(toggle);
        await setFilter('filter-etage', 'all');
        await page.waitForTimeout(300);

        // Con los filtros de Statistiques
        await setFilter('filter-categorie', 'Halogène');
        await page.waitForTimeout(300);
        assert.deepEqual(await rows('#consumption-table tbody tr'), [['Halogène', '3', '1,0'], ['Halogène MR16 50 W', '3', '1,0'], ['Étage 9']]);
        assert.match(await page.textContent('#consumption-note'), /1 description en 1 catégorie · /);
        // La tarjeta « Moyenne mensuelle » usa la misma regla: 3 ampoules entre los 3 meses del período
        // (antes, 3 / 1, solo el mes con cambios de halógenos)
        assert.equal((await page.textContent('#stat-avg')).trim(), '1,0');
        assert.match(await page.textContent('#stat-trend-avg'), /Sur 3 mois de suivi/);
    } finally {
        await app.close();
    }
});
