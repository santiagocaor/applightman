// Tablero de dirección: las vistas de tabla de las gráficas muestran cifras y textos, nunca « NaN »
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, openApp, fakeSheet, SHEET_A, OPTIONS } from './harness.mjs';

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

const line = (uuid, fecha, locataire, etage, categorie, quantite) => ({
    uuid, fecha, date: fecha, tache: 'Tournée', num_tache: `11970000${uuid}`, locataire, etage, categorie,
    id_item: `${categorie}-01`, description: `Ampoule ${categorie}`, quantite
});

test('las tablas « Par étage » y « Part » se leen sin « NaN »', { timeout: 60000 }, async () => {
    const records = [
        line('1', '2026-11-03', 'Locataire A', '7', 'LED', 4),
        line('2', '2026-11-05', 'Locataire A', '8', 'LED', 3),
        line('3', '2026-11-06', 'Locataire B', '9', 'PL', 2),
        line('4', '2026-12-02', 'Locataire B', '9', 'LED', 1)
    ];
    const options = { ...OPTIONS, locataireEtages: { 'Locataire A': ['7', '8'] } };
    const app = await openApp(browser, new URL('/dashboard/index.html', server.url).href, {
        seed: { lightman_api_url: SHEET_A, lightman_api_token: 'x', lightman_app_options: options },
        sheets: { [SHEET_A]: fakeSheet({ records }) }
    });
    try {
        const { page } = app;
        await page.waitForSelector('#content:not([hidden])');
        await page.selectOption('#f-period', 'all');
        const cell = (key) => page.$$eval(`[data-chart="${key}"] .table-box tbody tr`, rows => rows.map(row => [...row.cells].map(td => td.textContent)));

        await page.click('[data-chart="locataire"] .table-toggle');
        assert.deepEqual(await cell('locataire'), [['Locataire A', '7', '2', '≈ 4'], ['Locataire B', '3', '1', '≈ 3']]);

        await page.click('[data-chart="categorie"] .table-toggle');
        assert.deepEqual(await cell('categorie'), [['LED', '8', '80 %'], ['PL', '2', '20 %']]);

        const text = await page.textContent('#content');
        assert.equal(text.includes('NaN'), false);
    } finally {
        await app.close();
    }
});
