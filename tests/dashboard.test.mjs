// Lógica del tablero de dirección (dashboard/data.js), con datos inventados
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../dashboard/data.js';

const rec = (over = {}) => ({ date: '2026-11-03', tache: 'Tournée', num_tache: '100000001', etage: '7', locataire: 'Locataire A', categorie: 'LED', description: 'Ampoule A', id_item: 'A-1', quantite: 2, motif: 'Grillée', ...over });

test('prepareRecords normaliza, ignora fechas inválidas y las réceptions de matériel', () => {
    const records = D.prepareRecords([
        rec({ quantite: '3', etage: 7 }),
        rec({ date: '' }),
        rec({ tache: 'Réception de matériel', quantite: 50 }),
        rec({ date: '2026-10-01T04:00:00.000Z' })
    ]);
    assert.equal(records.length, 2);
    assert.equal(records[0].quantite, 3);
    assert.equal(records[0].etage, '7');
    assert.equal(records[1].date, '2026-10-01');
});

test('parseCsv lee el CSV de Google Sheets (comas y comillas) y el de la app (punto y coma)', () => {
    const sheets = 'Date,Type de tâche,Tournée,Bon de travail,Étage,Description,Quantité,Id,Note,Locataire,Motif\n'
        + '2026-11-03,Tournée,100000001,,7,"Tube, 4 pieds",2,T-1,"Note ""importante""",Locataire A,Grillée\n';
    const [row] = D.parseCsv(sheets);
    assert.equal(row.description, 'Tube, 4 pieds');
    assert.equal(row.note, 'Note "importante"');
    assert.equal(row.quantite, '2');
    assert.equal(row.motif, 'Grillée');

    const app = '﻿Date;Type de tâche;Tournée;Bon de travail;Soumission;Locataire;Étage;Catégorie;Description;Quantité;Id;Note\r\n'
        + "2026-11-04;Bon de travail;;200000002;;Locataire B;SS1;PL;PL-S;4;P-1;'=hors formule\r\n";
    const [appRow] = D.parseCsv(app);
    assert.equal(appRow.num_bon, '200000002');
    assert.equal(appRow.note, '=hors formule');
    assert.throws(() => D.parseCsv('Nom;Valeur\nx;1'), /Date/);
});

test('períodos: un mes, los N últimos meses y todo', () => {
    const records = D.prepareRecords([rec({ date: '2026-06-10' }), rec({ date: '2026-10-05' }), rec({ date: '2026-11-03' })]);
    assert.deepEqual(D.periodRange('2026-10', records), { from: '2026-10', to: '2026-10' });
    assert.deepEqual(D.periodRange('last-3', records), { from: '2026-09', to: '2026-11' });
    assert.deepEqual(D.periodRange('all', records), { from: '2026-06', to: '2026-11' });
    assert.deepEqual(D.periodRange('last-12', records), { from: '2026-06', to: '2026-11' });
    assert.equal(D.periodOptions(records)[0].value, '2026-11');
    assert.equal(D.periodOptions(records)[0].label, 'novembre 2026');
});

test('filtros: locataire y ascensores agrupados', () => {
    const records = D.prepareRecords([
        rec(), rec({ etage: 'ASC. # 22', locataire: 'Locataire B' }), rec({ etage: 'ASC. # 4', motif: '' })
    ]);
    assert.equal(D.applyFilters(records, { locataire: 'Locataire B' }).length, 1);
    assert.equal(D.applyFilters(records, { etage: D.ELEVATOR_GROUP }).length, 2);
    const options = D.filterOptions(records);
    assert.deepEqual(options.etage, ['7', 'Ascenseurs']);
});

test('resumen: ampoules, bons y tournées distintos, pisos', () => {
    const records = D.prepareRecords([
        rec({ quantite: 3 }), rec({ quantite: 1 }),
        rec({ tache: 'Bon de travail', num_tache: '', num_bon: '200000002', etage: '9' }),
        rec({ tache: 'Bon de travail', num_tache: '', num_bon: '200000002', etage: '9' })
    ]);
    assert.deepEqual(D.summary(records), { bulbs: 8, lines: 4, bons: 1, tournees: 1, etages: 2 });
});

test('clasificación con "Autres" y serie mensual con meses vacíos', () => {
    const records = D.prepareRecords([
        rec({ id_item: 'A', quantite: 5 }), rec({ id_item: 'B', quantite: 3 }), rec({ id_item: 'C', quantite: 1, date: '2026-09-02' })
    ]);
    const ranking = D.rankBy(records, record => record.id_item);
    assert.deepEqual(ranking.map(row => row.key), ['A', 'B', 'C']);
    assert.deepEqual(D.monthlySeries(records, ['2026-09', '2026-10', '2026-11']).map(item => item.bulbs), [1, 0, 8]);
    assert.deepEqual(D.chartMonths({ from: '2026-11', to: '2026-11' }, records), ['2026-09', '2026-10', '2026-11']);
});

test('media mensual ponderada y avisos de meses incompletos', () => {
    const records = D.prepareRecords([
        rec({ date: '2026-09-15', quantite: 10 }), rec({ date: '2026-10-03', quantite: 20 }), rec({ date: '2026-11-03', quantite: 6 })
    ]);
    const months = ['2026-09', '2026-10', '2026-11'];
    const now = new Date(2026, 10, 20);
    // Septiembre cuenta desde el 15 (16/30 de mes) y noviembre, en curso, no entra
    const start = D.trackingStart(records);
    const { average, months: weight } = D.averagePerMonth(records, months, start, now);
    assert.ok(Math.abs(weight - (16 / 30 + 1)) < 1e-9);
    assert.ok(Math.abs(average - 30 / weight) < 1e-9);
    assert.equal(D.dayLabel(start), '15 septembre 2026');
});

test('el informe abre en todo el historial', () => {
    const records = D.prepareRecords([rec({ date: '2026-11-10' }), rec({ date: '2026-12-02' })]);
    assert.equal(D.defaultPeriod(records), 'all');
    assert.ok(D.periodOptions(records).some(option => option.value === 'all'));
    // Con un solo mes de datos no hay « Tout l'historique »: ese mes
    assert.equal(D.defaultPeriod(D.prepareRecords([rec({ date: '2026-12-02' })])), '2026-12');
    assert.equal(D.defaultPeriod([]), '');
});

test('filtro por artículo y lista de artículos con nombre', () => {
    const records = D.prepareRecords([
        rec({ id_item: 'T-1', description: 'Tube T8' }), rec({ id_item: 'T-2', description: 'Tube T8' }),
        rec({ id_item: '', description: 'Ampoule sans Id' }), rec({ id_item: 'A-9', description: 'Ampoule A19' })
    ]);
    assert.equal(D.applyFilters(records, { article: 'T-2' }).length, 1);
    assert.equal(D.applyFilters(records, { article: 'Ampoule sans Id' }).length, 1);
    assert.deepEqual(D.filterOptions(records).article, [
        { value: 'A-9', label: 'Ampoule A19' },
        { value: 'Ampoule sans Id', label: 'Ampoule sans Id' },
        { value: 'T-1', label: 'Tube T8 (T-1)' },
        { value: 'T-2', label: 'Tube T8 (T-2)' }
    ]);
});

test('ampoules por mes y por categoría, de la más usada a la menos usada', () => {
    const records = D.prepareRecords([
        rec({ categorie: 'LED', quantite: 2, date: '2026-10-05' }), rec({ categorie: 'PL', quantite: 9, date: '2026-11-05' }),
        rec({ categorie: 'LED', quantite: 1, date: '2026-11-07' }), rec({ categorie: 'LED', quantite: 50, date: '2026-01-07' })
    ]);
    const result = D.monthlyByCategory(records, ['2026-10', '2026-11']);
    assert.deepEqual(result.categories, ['PL', 'LED']);
    assert.deepEqual(result.series, { LED: [2, 1], PL: [0, 9] });
});

test('ampoules por mes según el tipo de tarea', () => {
    const records = D.prepareRecords([
        rec({ quantite: 3 }), rec({ tache: 'Bon de travail', num_bon: '200000002', quantite: 4 }),
        rec({ tache: 'Soumission', num_soumission: 'S1', quantite: 1 }), rec({ date: '2026-10-01', quantite: 5 })
    ]);
    assert.deepEqual(D.monthlyByTask(records, ['2026-10', '2026-11']), [
        { month: '2026-10', bon: 0, tournee: 5, autre: 0 },
        { month: '2026-11', bon: 4, tournee: 3, autre: 1 }
    ]);
});

test('enlace de lectura: se arma y se lee; solo direcciones de Google Apps Script', () => {
    const url = 'https://script.google.com/macros/s/ABC_def-123/exec';
    const link = D.buildShareLink('https://example.org/app/dashboard/#viejo', { url, token: 'lect ure', building: 'Tour A' });
    assert.equal(link.split('#')[0], 'https://example.org/app/dashboard/');
    assert.deepEqual(D.parseShareHash(link.slice(link.indexOf('#'))), { url, token: 'lect ure', building: 'Tour A' });
    assert.throws(() => D.buildShareLink('https://x/', { url: 'https://evil.example/exec', token: 't' }), /Google/);
    assert.throws(() => D.buildShareLink('https://x/', { url, token: '' }), /jeton/);
    assert.equal(D.parseShareHash('#u=https%3A%2F%2Fevil.example%2Fexec&k=t'), null);
    assert.equal(D.parseShareHash(''), null);
});

test('filtros de zona y de punto', () => {
    const records = D.prepareRecords([
        rec({ zone: 'Z24', num_point: '05', etage: '10' }),
        rec({ zone: 'z24', num_point: 7, etage: '10' }),
        rec({ zone: 'Z2', num_point: '01', point: '10-Z2-01', etage: '10' }),
        rec({})
    ]);
    assert.deepEqual(records.map(r => r.point), ['10-Z24-05', '10-Z24-07', '10-Z2-01', '']);
    assert.equal(D.applyFilters(records, { zone: 'Z24' }).length, 2);
    assert.equal(D.applyFilters(records, { point: '10-Z24-07' }).length, 1);
    const options = D.filterOptions(records);
    assert.deepEqual(options.zone, ['Z2', 'Z24']);
    assert.deepEqual(options.point, ['10-Z2-01', '10-Z24-05', '10-Z24-07']);
});

test('bons y tournées distintos por mes y en toda la ventana', () => {
    const records = D.prepareRecords([
        rec({ num_tache: 'T1', date: '2026-10-05' }), rec({ num_tache: 'T1', date: '2026-10-06' }),
        rec({ num_tache: 'T1', date: '2026-11-02' }), rec({ tache: 'Bon de travail', num_bon: 'B1', date: '2026-11-03' }),
        rec({ tache: 'Bon de travail', num_bon: 'b1', date: '2026-11-04' }), rec({ num_tache: 'T9', date: '2026-01-04' })
    ]);
    assert.deepEqual(D.monthlyDocuments(records, ['2026-10', '2026-11']), {
        rows: [{ month: '2026-10', bons: 0, tournees: 1 }, { month: '2026-11', bons: 1, tournees: 1 }],
        // La tournée T1 aparece en dos meses pero es un solo documento; T9 queda fuera de la ventana
        totalBons: 1,
        totalTournees: 1
    });
});

test('el menú de artículos sigue a la categoría elegida', () => {
    const records = D.prepareRecords([
        rec({ categorie: 'LED', id_item: 'L-1', description: 'Ampoule LED' }),
        rec({ categorie: 'PL', id_item: 'P-1', description: 'Tube PL' }),
        rec({ categorie: 'PL', id_item: 'P-2', description: 'Autre PL' })
    ]);
    assert.deepEqual(D.articleOptions(records, 'PL').map(item => item.value), ['P-2', 'P-1']);
    assert.deepEqual(D.articleOptions(records, 'LED').map(item => item.label), ['Ampoule LED']);
    assert.equal(D.articleOptions(records).length, 3);
});

test('el menú de pisos sigue al locataire elegido, según la hoja', () => {
    const records = D.prepareRecords([
        rec({ locataire: 'Locataire A', etage: '2' }),
        rec({ locataire: 'Locataire A', etage: 'ASC. # 6' }),
        rec({ locataire: 'Locataire B', etage: '9' }),
        rec({ locataire: 'Locataire B', etage: '10' }),
        rec({ locataire: 'Locataire C', etage: '7' })
    ]);
    const mapping = { 'locataire a ': ['2', '9', 'ASC. # 22'], 'Locataire B': ['10'] };
    assert.deepEqual(D.etageOptions(records), ['2', '7', '9', '10', D.ELEVATOR_GROUP]);
    // Los pisos de la hoja que tienen datos (las cabinas cuentan como « Ascenseurs »)
    assert.deepEqual(D.etageOptions(records, 'Locataire A', mapping), ['2', '9', D.ELEVATOR_GROUP]);
    assert.deepEqual(D.etageOptions(records, 'Locataire B', mapping), ['10']);
    // Sin pisos en la hoja: los pisos donde el locataire tiene registros
    assert.deepEqual(D.etageOptions(records, 'Locataire C', mapping), ['7']);
});

test('el informe en HTML lleva solo lo que se ve, escapado y sin enlaces externos', async () => {
    const { buildReportHtml, reportFileName } = await import('../dashboard/export.js');
    const html = buildReportHtml({
        title: 'Rapport d\'éclairage — novembre 2026',
        subtitle: 'Tout le bâtiment',
        meta: 'Source : application Lightman',
        kpis: [{ label: 'Ampoules remplacées', value: '105', note: 'novembre 2026' }],
        sections: [{
            title: 'Répartition',
            cards: [
                { title: 'Ampoules par locataire', key: 'Le plus élevé', image: 'data:image/png;base64,iVBORw0KGgo=', table: { columns: ['Locataire', 'Ampoules'], rows: [['<b>Locataire A</b>', 1234]] } },
                { title: 'Image externe', image: 'https://example.com/x.png' },
                { title: 'Vide', image: '', table: { columns: ['A'], rows: [] } }
            ]
        }]
    });
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.match(html, /<title>Rapport d&#39;éclairage — novembre 2026<\/title>/);
    assert.match(html, /&lt;b&gt;Locataire A&lt;\/b&gt;/);
    assert.ok(!html.includes('<b>Locataire A</b>'));
    assert.match(html, /<td>1\s234<\/td>/);
    assert.ok(html.includes('src="data:image/png;base64,iVBORw0KGgo="'));
    // Nada que se cargue desde fuera: ni scripts ni imágenes remotas
    assert.ok(!/<script|https?:\/\/(?!www\.w3)/i.test(html.replace(/xmlns="[^"]*"/g, '')));
    assert.equal((html.match(/Aucune donnée/g) || []).length, 2);
    assert.match(html, /<p class="key"><span><\/span>Le plus élevé<\/p>/);
    assert.equal(reportFileName('Rapport d\'éclairage — Tour: A/B — décembre 2026'), 'Rapport d\'eclairage - Tour- A-B - decembre 2026.html');
});

test('los meses incompletos se marcan: el primero si empieza después del día 1 y el mes en curso', () => {
    const records = D.prepareRecords([rec({ date: '2026-06-08' }), rec({ date: '2026-07-15' }), rec({ date: '2026-12-02' })]);
    const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
    const partial = D.partialMonths(records, months, new Date(2026, 11, 23));
    assert.equal(partial.get('2026-06'), 'partiel (à partir du 8)');
    assert.equal(partial.get('2026-12'), "en cours (jusqu'au 23)");
    assert.equal(partial.has('2026-07'), false);
    // Fuera de los meses que se muestran, nada
    assert.equal(D.partialMonths(records, ['2026-07'], new Date(2026, 11, 23)).size, 0);
});

test('LED no comparte el azul de « Le plus élevé » y la barra de un mes incompleto es más clara', async () => {
    const { categoryColor, chartColors, partialShade } = await import('../dashboard/palette.js');
    for (const dark of [false, true]) {
        assert.notEqual(categoryColor('LED', dark), chartColors(dark).focus);
    }
    assert.equal(partialShade('#000000', '#ffffff'), '#8c8c8c');
    assert.equal(partialShade('not-a-color', '#ffffff'), 'not-a-color');
});

test('scopedOptions: categorías y artículos solo del período, el locataire y el piso elegidos', () => {
    const records = D.prepareRecords([
        rec({ etage: '7', categorie: 'LED', id_item: 'A-1', description: 'Ampoule A' }),
        rec({ etage: '7', categorie: 'PL', id_item: 'P-1', description: 'PL-S' }),
        rec({ etage: '9', categorie: 'Halogène', id_item: 'H-1', description: 'Halo' }),
        rec({ etage: '7', categorie: 'Flux Compact', id_item: 'F-1', description: 'F32', date: '2026-06-10' })
    ]);
    const range = { from: '2026-11', to: '2026-11' };
    const floor7 = D.scopedOptions(records, { range, etage: '7' });
    assert.deepEqual(floor7.categorie, ['LED', 'PL']);
    assert.deepEqual(floor7.article.map(item => item.label), ['Ampoule A', 'PL-S']);
    assert.deepEqual(D.scopedOptions(records, { range, etage: '7', categorie: 'PL' }).article.map(item => item.value), ['P-1']);
    // Sin piso ni período: todo
    assert.deepEqual(D.scopedOptions(records).categorie, ['Flux Compact', 'Halogène', 'LED', 'PL']);
});

test('bulbsPerDocument: ampoules por bon y por tournée distintos, solo en los meses dados', () => {
    const records = [
        rec({ num_tache: 'T1', quantite: 4 }),
        rec({ num_tache: 't1', quantite: 2 }),
        rec({ num_tache: 'T2', quantite: 3 }),
        rec({ tache: 'Bon de travail', num_tache: '', num_bon: 'B1', quantite: 5 }),
        rec({ tache: 'Tournée', num_tache: '', quantite: 9 }),
        rec({ date: '2026-10-05', num_tache: 'T3', quantite: 30 })
    ];
    assert.deepEqual(D.bulbsPerDocument(records, ['2026-11']), { bon: 5, tournee: 4.5 });
    assert.deepEqual(D.bulbsPerDocument(records), { bon: 5, tournee: 13 });
    assert.deepEqual(D.bulbsPerDocument([]), { bon: 0, tournee: 0 });
});

test('floorsByLocataire: pisos de los parámetros o, si faltan, pisos con reemplazos (sin ascensores)', () => {
    const records = [
        rec({ locataire: 'Locataire B', etage: '3' }),
        rec({ locataire: 'Locataire B', etage: '4' }),
        rec({ locataire: 'Locataire B', etage: '4' }),
        rec({ locataire: 'Locataire B', etage: 'ASC. # 6' }),
        rec({ locataire: 'Locataire A', etage: '9' })
    ];
    const floors = D.floorsByLocataire(records, { 'Locataire A': ['7', '8', '9'], 'Locataire C': [] });
    assert.equal(floors.get('locataire a'), 3);
    assert.equal(floors.get('locataire b'), 2);
    assert.equal(floors.has('locataire c'), false);
});
