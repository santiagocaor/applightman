// Historique: las líneas de un mismo bon o tournée van en una sola tarjeta, aunque sean de días distintos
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

const line = (uuid, fecha, extra) => ({ uuid, fecha, date: fecha, etage: '9', zone: 'Z1', num_point: '01', point: '9-Z1-01', categorie: 'LED', id_item: 'LED-01', quantite: 1, ...extra });

test('una tournée de varios días es una sola tarjeta con sus días dentro', { timeout: 60000 }, async () => {
    const records = [
        line('a', '2026-12-03', { tache: 'Tournée', num_tache: '119700001', quantite: 2 }),
        line('b', '2026-12-03', { tache: 'Tournée', num_tache: '119700001', quantite: 1 }),
        line('c', '2026-12-10', { tache: 'Tournée', num_tache: '119700001', quantite: 4 }),
        line('d', '2026-12-10', { tache: 'Bon de travail', num_bon: '119700001', quantite: 5 })
    ];
    const sheet = fakeSheet({ records });
    const app = await openApp(browser, server.url, {
        seed: { lightman_api_url: SHEET_A, lightman_app_options: OPTIONS, lightman_cloud_records: records },
        sheets: { [SHEET_A]: sheet }
    });
    await goTo(app.page, 'view-historique');
    await app.page.evaluate(() => {
        const period = document.getElementById('filter-history-month');
        period.value = 'all';
        period.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await app.page.waitForTimeout(300);

    const cards = await app.page.$$eval('#history-container .history-group', groups => groups.map(group => ({
        title: group.querySelector('.hg-title').textContent.trim(),
        facts: group.querySelector('summary .hr-facts').textContent.replace(/\s+/g, ' ').trim(),
        total: group.querySelector('.hg-side .hr-qty').textContent.trim(),
        days: [...group.querySelectorAll('.hg-day')].map(day => day.textContent.replace(/\s+/g, ' ').trim())
    })));
    assert.equal(cards.length, 1, JSON.stringify(cards));
    assert.equal(cards[0].title, 'Tournée 119700001');
    assert.equal(cards[0].total, '7');
    assert.match(cards[0].facts, /3 déc\. – 10 déc\. 2026 · 2 jours/);
    assert.deepEqual(cards[0].days, ['event10 déc. 20264 ampoules', 'event3 déc. 20263 ampoules']);
    // El bon con el mismo número es otra tarea: queda como línea suelta
    const singles = await app.page.$$eval('#history-container > .history-row', rows => rows.length);
    assert.equal(singles, 1);
    assert.deepEqual(app.errors, []);
    await app.close();
});
