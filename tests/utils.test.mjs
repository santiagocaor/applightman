// Las fechas se prueban en la zona horaria de Montreal, donde ocurrían los errores
process.env.TZ = 'America/Toronto';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    escapeHtml,
    planCoordinate,
    isPointPlaced,
    planPosition,
    planForEtage,
    pointReplacementCounts,
    recentSince,
    nudgePosition,
    normalizeRotation,
    rotateFraction,
    screenVectorToPlan,
    planScreenSize,
    alignmentGuides,
    equalSpacingGuides,
    pointCategoryColor,
    pointAfterReferenceChange,
    nextPointNumber,
    zoneArticleTemplate,
    normalizePointRow,
    isPointActive,
    pointHistory,
    filterPoints,
    sortPoints,
    etageKey,
    uniqueDocsByMonth,
    docReference,
    visitSummary,
    recentReferences,
    sortRecords,
    groupHistory,
    orderHistoryItems,
    historyTotals,
    recordsToCsv,
    monthInPeriod,
    recordMonths,
    monthlyReport,
    etagesForLocataire,
    mostUsedReferences,
    referenceLabel,
    isReceptionTask,
    localDateString,
    locataireKey,
    weightedMonthlyAverage,
    consumptionByReference,
    trackingStart,
    monthCoverage,
    daysBetween,
    incompleteMonths,
    getCategoryColor,
    setCategoryOrder,
    taskColor,
    monthRange,
    monthlyByCategory,
    monthlyByGroup,
    monthlySeries,
    naturalCompare,
    parsePrice,
    parseRecordDate,
    toDateOnly,
    docNumberWarnings,
    docNumberIssue,
    docNumberHint,
    findPossibleDuplicates,
    normalizeZone,
    normalizePointNumber,
    pointCode,
    pointFloor,
    locationTrackingStart,
    filterByLocation,
    zonesForEtage,
    pointNumbersForZone,
    pointHint,
    describeRecordLine,
    previousMonthKey,
    monthlyTrend,
    etageGroupKey,
    etageLabel,
    recordMonthKey,
    referenceKey,
    weekdayTotals
} from '../js/utils.js';

test('la zona horaria de prueba reproduce el problema de new Date()', () => {
    assert.equal(new Date('2026-08-01').getDate(), 31);
});

test('parseRecordDate lee YYYY-MM-DD como fecha local', () => {
    const d = parseRecordDate('2026-08-01');
    assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate()], [2026, 7, 1]);
});

test('parseRecordDate también lee fechas completas de Google Sheets', () => {
    const d = parseRecordDate('2026-08-01T04:00:00.000Z');
    assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate()], [2026, 7, 1]);
});

test('localDateString no adelanta el día por la noche', () => {
    assert.equal(localDateString(new Date('2026-11-04T21:30:00-05:00')), '2026-11-04');
});

test('recordMonthKey usa el mes local y prefiere date sobre fecha', () => {
    assert.equal(recordMonthKey({ fecha: '2026-08-01' }), '2026-08');
    assert.equal(recordMonthKey({ date: '2026-09-15', fecha: '2026-08-01' }), '2026-09');
});

test('recordMonthKey devuelve null sin fecha válida', () => {
    assert.equal(recordMonthKey({}), null);
    assert.equal(recordMonthKey({ date: 'no es fecha' }), null);
});

test('parsePrice admite números, coma decimal y símbolo de dólar', () => {
    assert.equal(parsePrice(4.5), 4.5);
    assert.equal(parsePrice('4,50'), 4.5);
    assert.equal(parsePrice('4.50 $'), 4.5);
    assert.equal(parsePrice(0), 0);
});

test('parsePrice devuelve null si no hay un precio válido', () => {
    for (const value of ['', '   ', 'abc', null, undefined, NaN, Infinity]) {
        assert.equal(parsePrice(value), null, String(value));
    }
});

test('escapeHtml neutraliza contenido y atributos', () => {
    assert.equal(
        escapeHtml(`<img src=x onerror="a('b')">&`),
        '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;'
    );
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(0), '0');
});

test('naturalCompare ordena los pisos como una persona', () => {
    const floors = ['RDC', '10', '2', '16A', '1', '16'].sort(naturalCompare);
    assert.deepEqual(floors, ['1', '2', '10', '16', '16A', 'RDC']);
});

test('weekdayTotals suma por día de lunes a viernes', () => {
    const { values, weekend } = weekdayTotals([
        { fecha: '2026-11-02', quantite: 3 }, // lunes
        { fecha: '2026-11-02', quantite: 2 }, // lunes
        { fecha: '2026-11-04', quantite: 4 }, // miércoles
        { fecha: '2026-11-06', quantite: 1 }  // viernes
    ]);
    assert.deepEqual(values, [5, 0, 4, 0, 1]);
    assert.equal(weekend, 0);
});

test('weekdayTotals separa el fin de semana en lugar de mezclarlo', () => {
    const { values, weekend } = weekdayTotals([
        { fecha: '2026-11-07', quantite: 6 }, // sábado
        { fecha: '2026-11-08', quantite: 2 }, // domingo
        { fecha: '2026-11-09', quantite: 1 }  // lunes
    ]);
    assert.deepEqual(values, [1, 0, 0, 0, 0]);
    assert.equal(weekend, 8);
});

test('weekdayTotals no corre un día las fechas de Google Sheets', () => {
    // Un lunes a las 00:00 en Montreal llega como 04:00 UTC; en UTC caería en domingo
    const { values } = weekdayTotals([{ date: '2026-11-02T05:00:00.000Z', quantite: 7 }]);
    assert.deepEqual(values, [7, 0, 0, 0, 0]);
});

test('weekdayTotals ignora registros sin fecha válida y cantidades vacías', () => {
    const { values, weekend } = weekdayTotals([
        { quantite: 5 },
        { fecha: 'no es fecha', quantite: 5 },
        { fecha: '2026-11-03' }
    ]);
    assert.deepEqual(values, [0, 0, 0, 0, 0]);
    assert.equal(weekend, 0);
});

test('isReceptionTask reconoce las recepciones con y sin acento', () => {
    assert.equal(isReceptionTask('Réception de matériel'), true);
    assert.equal(isReceptionTask('reception'), true);
    assert.equal(isReceptionTask('Tournée'), false);
    assert.equal(isReceptionTask(undefined), false);
});

test('daysBetween cuenta los días de calendario, ambos incluidos', () => {
    assert.equal(daysBetween(new Date(2026, 5, 8), new Date(2026, 5, 30)), 23);
    assert.equal(daysBetween(new Date(2026, 11, 3), new Date(2026, 11, 3)), 1);
    // Cambio de hora de noviembre: sigue siendo un día por fecha
    assert.equal(daysBetween(new Date(2026, 10, 1), new Date(2026, 10, 30)), 30);
});

test('trackingStart es la fecha del primer registro', () => {
    assert.deepEqual(trackingStart([{ fecha: '2026-11-20' }, { fecha: '2026-06-08' }, {}]), new Date(2026, 5, 8));
    assert.equal(trackingStart([]), null);
});

test('monthCoverage: solo el primer mes es parcial', () => {
    const start = new Date(2026, 5, 8);
    assert.equal(monthCoverage('2026-06', start), 23 / 30);
    assert.equal(monthCoverage('2026-09', start), 1);
    assert.equal(monthCoverage('2026-12', start), 1);
    assert.equal(monthCoverage('2026-05', start), 0);
    assert.equal(monthCoverage('2026-12', start, new Date(2026, 11, 3)), 3 / 31);
    assert.equal(monthCoverage('2026-09', null), 0);
});

test('la media ponderada cuenta el primer mes como fracción y deja fuera el mes en curso', () => {
    const start = new Date(2026, 5, 8);
    const totals = { '2026-06': 115, '2026-07': 150, '2026-08': 150, '2026-09': 150, '2026-10': 150, '2026-11': 150, '2026-12': 15 };
    const { average, months } = weightedMonthlyAverage(totals, start, null, new Date(2026, 11, 3));
    const expectedMonths = 23 / 30 + 5;
    assert.ok(Math.abs(months - expectedMonths) < 1e-9);
    assert.ok(Math.abs(average - 865 / expectedMonths) < 1e-9);
});

test('la media ponderada cuenta los meses sin registros y cruza el cambio de año', () => {
    const start = new Date(2026, 10, 1);
    assert.deepEqual(weightedMonthlyAverage({ '2026-11': 10, '2027-01': 20 }, start, null, new Date(2027, 1, 10)), { average: 10, months: 3 });
});

test('la media ponderada usa los meses indicados y no cuenta los anteriores al inicio', () => {
    const start = new Date(2026, 8, 1);
    const result = weightedMonthlyAverage({ '2026-09': 30, '2026-10': 10 }, start, ['2026-08', '2026-09', '2026-10'], new Date(2026, 11, 3));
    assert.deepEqual(result, { average: 20, months: 2 });
});

test('si solo hay datos del mes en curso, la media usa los días pasados de ese mes', () => {
    const result = weightedMonthlyAverage({ '2026-11': 10 }, new Date(2026, 10, 1), null, new Date(2026, 10, 15));
    assert.deepEqual(result, { average: 20, months: 0.5 });
});

test('la media ponderada sin datos es cero', () => {
    assert.deepEqual(weightedMonthlyAverage({}, null), { average: 0, months: 0 });
    assert.deepEqual(weightedMonthlyAverage({ '2026-09': 5 }, null, null, new Date(2026, 11, 3)), { average: 0, months: 0 });
});

test('monthlyByCategory suma por mes y categoría', () => {
    const { months, categories, data } = monthlyByCategory([
        { fecha: '2026-08-03', categorie: 'LED', quantite: 4 },
        { fecha: '2026-08-20', categorie: 'LED', quantite: 1 },
        { fecha: '2026-08-21', categorie: 'Fluo', quantite: 2 },
        { fecha: '2026-10-05', categorie: 'LED', quantite: 6 }
    ]);
    assert.deepEqual(months, ['2026-08', '2026-10']);
    assert.deepEqual(categories, ['LED', 'Fluo']);
    assert.deepEqual(data, { LED: [5, 6], Fluo: [2, 0] });
});

test('monthlyByCategory ordena las categorías de la más a la menos usada', () => {
    const { categories } = monthlyByCategory([
        { fecha: '2026-08-03', categorie: 'A', quantite: 1 },
        { fecha: '2026-08-03', categorie: 'B', quantite: 9 },
        { fecha: '2026-09-03', categorie: 'C', quantite: 5 }
    ]);
    assert.deepEqual(categories, ['B', 'C', 'A']);
});

test('monthlyByCategory agrupa lo que no tiene categoría y usa el mes local', () => {
    const { months, data } = monthlyByCategory([
        { date: '2026-08-01T04:00:00.000Z', quantite: 3 },
        { fecha: '2026-08-02', categorie: '  ', quantite: 2 }
    ]);
    assert.deepEqual(months, ['2026-08']);
    assert.deepEqual(data, { Inconnu: [5] });
});

test('monthlyByCategory ignora registros sin fecha válida y no falla sin datos', () => {
    assert.deepEqual(monthlyByCategory([{ categorie: 'A', quantite: 5 }, { fecha: 'no', categorie: 'A', quantite: 1 }]),
        { months: [], categories: [], data: {} });
    assert.deepEqual(monthlyByCategory([]), { months: [], categories: [], data: {} });
});

test('referenceKey usa el ID y, si no hay, la descripción', () => {
    assert.equal(referenceKey({ id_item: ' FL-12 ', description: 'F32T8' }), 'FL-12');
    assert.equal(referenceKey({ id_item: '', description: 'F32T8/930' }), 'F32T8/930');
    assert.equal(referenceKey({ id_item: 801014 }), '801014');
    assert.equal(referenceKey({}), 'Inconnu');
});

test('monthRange incluye los meses intermedios y cruza el cambio de año', () => {
    assert.deepEqual(monthRange('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02']);
    assert.deepEqual(monthRange('2026-08', '2026-08'), ['2026-08']);
});

test('monthlySeries devuelve una línea por referencia con los meses vacíos en 0', () => {
    const { months, series } = monthlySeries([
        { fecha: '2026-07-06', id_item: 'A', quantite: 4 },
        { fecha: '2026-07-20', id_item: 'A', quantite: 2 },
        { fecha: '2026-07-21', id_item: 'B', quantite: 1 },
        { fecha: '2026-09-08', id_item: 'B', quantite: 7 },
        { fecha: '2026-09-09', id_item: 'C', quantite: 50 }
    ], ['A', 'B']);
    assert.deepEqual(months, ['2026-07', '2026-08', '2026-09']);
    assert.deepEqual(series, { A: [6, 0, 0], B: [1, 0, 7] });
});

test('monthlySeries cubre todo el período aunque la referencia solo aparezca un mes', () => {
    const { months, series } = monthlySeries([
        { fecha: '2026-01-10', id_item: 'X', quantite: 9 },
        { fecha: '2026-04-10', id_item: 'A', quantite: 3 }
    ], ['A']);
    assert.deepEqual(months, ['2026-01', '2026-02', '2026-03', '2026-04']);
    assert.deepEqual(series.A, [0, 0, 0, 3]);
});

test('monthlySeries usa meses locales y distingue referencias por ID', () => {
    // 2026-08-01 a las 04:00Z es 1 de agosto a medianoche en Montreal, no julio
    const { months, series } = monthlySeries([
        { date: '2026-08-01T04:00:00.000Z', id_item: 'A', description: 'Misma descripción', quantite: 5 },
        { date: '2026-08-02T04:00:00.000Z', id_item: 'B', description: 'Misma descripción', quantite: 8 }
    ], ['A', 'B']);
    assert.deepEqual(months, ['2026-08']);
    assert.deepEqual(series, { A: [5], B: [8] });
});

test('monthlySeries ignora registros sin fecha válida y no falla sin datos', () => {
    assert.deepEqual(monthlySeries([{ id_item: 'A', quantite: 5 }, { fecha: 'no', id_item: 'A', quantite: 1 }], ['A']),
        { months: [], series: { A: [] } });
    assert.deepEqual(monthlySeries([], []), { months: [], series: {} });
});

test('monthlyByCategory con fillGaps incluye los meses sin registros en 0', () => {
    const { months, data } = monthlyByCategory([
        { fecha: '2026-06-05', categorie: 'LED', quantite: 4 },
        { fecha: '2026-09-05', categorie: 'LED', quantite: 6 },
        { fecha: '2026-09-06', categorie: 'PL', quantite: 2 }
    ], { fillGaps: true });
    assert.deepEqual(months, ['2026-06', '2026-07', '2026-08', '2026-09']);
    assert.deepEqual(data, { LED: [4, 0, 0, 6], PL: [0, 0, 0, 2] });
});

test('monthlyByCategory con fillGaps no falla sin datos', () => {
    assert.deepEqual(monthlyByCategory([], { fillGaps: true }), { months: [], categories: [], data: {} });
});

test('monthlyByGroup agrupa con la función indicada y ordena del más al menos usado', () => {
    const { months, groups, data } = monthlyByGroup([
        { fecha: '2026-08-03', locataire: 'Locataire A', quantite: 4 },
        { fecha: '2026-08-20', locataire: 'Locataire B', quantite: 9 },
        { fecha: '2026-10-05', locataire: 'Locataire A', quantite: 3 }
    ], record => record.locataire);
    assert.deepEqual(months, ['2026-08', '2026-10']);
    assert.deepEqual(groups, ['Locataire B', 'Locataire A']);
    assert.deepEqual(data, { 'Locataire B': [9, 0], 'Locataire A': [4, 3] });
});

test('monthlyByGroup con fillGaps incluye los meses vacíos y usa el mes local', () => {
    const { months, data } = monthlyByGroup([
        { date: '2026-06-01T04:00:00.000Z', locataire: 'A', quantite: 2 },
        { fecha: '2026-09-02', locataire: 'A', quantite: 5 }
    ], record => record.locataire, { fillGaps: true });
    assert.deepEqual(months, ['2026-06', '2026-07', '2026-08', '2026-09']);
    assert.deepEqual(data, { A: [2, 0, 0, 5] });
});

test('monthlyByGroup desempata por nombre y no falla sin datos', () => {
    const { groups } = monthlyByGroup([
        { fecha: '2026-08-03', locataire: 'B', quantite: 1 },
        { fecha: '2026-08-03', locataire: 'A', quantite: 1 }
    ], record => record.locataire);
    assert.deepEqual(groups, ['A', 'B']);
    assert.deepEqual(monthlyByGroup([], record => record.locataire), { months: [], groups: [], data: {} });
});

test('locataireKey agrupa los registros sin locatario como "Non assigné"', () => {
    assert.equal(locataireKey({ locataire: ' Locataire A ' }), 'Locataire A');
    assert.equal(locataireKey({ locataire: '   ' }), 'Non assigné');
    assert.equal(locataireKey({}), 'Non assigné');
});

test('monthlySeries acepta otra función de clave, por ejemplo el locatario', () => {
    const { months, series } = monthlySeries([
        { fecha: '2026-07-06', locataire: 'Locataire A', id_item: 'A', quantite: 4 },
        { fecha: '2026-07-20', locataire: 'Locataire A', id_item: 'B', quantite: 2 },
        { fecha: '2026-09-08', locataire: 'Locataire B', id_item: 'A', quantite: 7 },
        { fecha: '2026-09-09', locataire: '', id_item: 'A', quantite: 1 }
    ], ['Locataire A', 'Non assigné'], locataireKey);
    assert.deepEqual(months, ['2026-07', '2026-08', '2026-09']);
    assert.deepEqual(series, { 'Locataire A': [6, 0, 0], 'Non assigné': [0, 0, 1] });
});

test('etageKey devuelve el piso sin espacios y vacío si no hay', () => {
    assert.equal(etageKey({ etage: ' 16A ' }), '16A');
    assert.equal(etageKey({ etage: 7 }), '7');
    assert.equal(etageKey({ etage: null }), '');
    assert.equal(etageKey({}), '');
});

test('monthlySeries por piso suma solo el piso elegido', () => {
    const { months, series } = monthlySeries([
        { fecha: '2026-08-03', etage: '3', quantite: 4 },
        { fecha: '2026-08-04', etage: ' 3 ', quantite: 1 },
        { fecha: '2026-08-05', etage: '10', quantite: 9 },
        { fecha: '2026-10-02', etage: '3', quantite: 2 }
    ], ['3'], etageKey);
    assert.deepEqual(months, ['2026-08', '2026-09', '2026-10']);
    assert.deepEqual(series, { 3: [5, 0, 2] });
});

test('uniqueDocsByMonth cuenta cada bon y cada tournée una sola vez por mes', () => {
    const result = uniqueDocsByMonth([
        { fecha: '2026-08-03', tache: 'Bon de travail', num_bon: '1001', quantite: 4 },
        { fecha: '2026-08-03', tache: 'Bon de travail', num_bon: ' 1001 ', quantite: 2 },
        { fecha: '2026-08-10', tache: 'Bon de travail', num_bon: '1002', quantite: 1 },
        { fecha: '2026-08-11', tache: 'Tournée', num_tache: 'T5', quantite: 3 },
        { fecha: '2026-08-11', tache: 'Tournée', num_tache: 't5', quantite: 1 },
        { fecha: '2026-10-02', tache: 'Tournée', num_tache: 'T6', quantite: 1 },
        { fecha: '2026-10-02', tache: 'Tournée', num_tache: '', quantite: 9 },
        { fecha: '2026-10-03', tache: 'Soumission', num_soumission: 'S1', quantite: 9 }
    ]);
    assert.deepEqual(result.months, ['2026-08', '2026-09', '2026-10']);
    assert.deepEqual(result.bon, [2, 0, 0]);
    assert.deepEqual(result.tournee, [1, 0, 1]);
    assert.equal(result.totalBon, 2);
    assert.equal(result.totalTournee, 2);
    assert.equal(result.withoutNumber, 1);
});

test('uniqueDocsByMonth usa otra columna de número si la propia está vacía', () => {
    const result = uniqueDocsByMonth([
        { fecha: '2026-08-03', tache: 'Bon de travail', num_bon: '', num_tache: '77', quantite: 1 },
        { fecha: '2026-08-04', tache: 'Tournée', num_tache: '', num_bon: '12', quantite: 1 }
    ]);
    assert.deepEqual(result.bon, [1]);
    assert.deepEqual(result.tournee, [1]);
});

test('uniqueDocsByMonth sin bons ni tournées devuelve todo vacío', () => {
    assert.deepEqual(uniqueDocsByMonth([{ fecha: '2026-08-03', tache: 'Remplacement', quantite: 1 }]), {
        months: [], bon: [], tournee: [], totalBon: 0, totalTournee: 0, withoutNumber: 0
    });
});

test('referenceLabel prefiere la descripción y recordMonths ordena del más reciente', () => {
    assert.equal(referenceLabel({ id_item: 'A1', description: ' F32T8 ' }), 'F32T8');
    assert.equal(referenceLabel({ id_item: 'A1' }), 'A1');
    assert.deepEqual(recordMonths([
        { fecha: '2026-03-01' }, { fecha: '2026-08-01' }, { fecha: '2026-03-20' }, {}
    ]), ['2026-08', '2026-03']);
});

test('monthlyReport resume solo el mes pedido', () => {
    const report = monthlyReport([
        { fecha: '2026-08-03', tache: 'Bon de travail', num_bon: '1', etage: '3', locataire: 'Locataire A', categorie: 'Tube', description: 'F32T8', quantite: 4 },
        { fecha: '2026-08-03', tache: 'Bon de travail', num_bon: '1', etage: '5', locataire: 'Locataire A', categorie: 'LED', description: 'LED 10W', quantite: 1 },
        { fecha: '2026-08-09', tache: 'Tournée', num_tache: 'T1', etage: '3', locataire: 'Locataire B', categorie: 'Tube', description: 'F32T8', quantite: 2 },
        { fecha: '2026-09-02', tache: 'Tournée', num_tache: 'T2', etage: '9', locataire: 'Locataire B', categorie: 'Tube', description: 'F32T8', quantite: 50 }
    ], '2026-08');
    assert.equal(report.total, 7);
    assert.equal(report.lines, 3);
    assert.equal(report.bons, 1);
    assert.equal(report.tournees, 1);
    assert.deepEqual(report.etages, [{ name: '3', total: 6 }, { name: '5', total: 1 }]);
    assert.deepEqual(report.references[0], { name: 'F32T8', total: 6 });
    assert.deepEqual(report.categories, [{ name: 'Tube', total: 6 }, { name: 'LED', total: 1 }]);
    assert.deepEqual(report.locataires, [{ name: 'Locataire A', total: 5 }, { name: 'Locataire B', total: 2 }]);
});

test('monthInPeriod acepta todo, rangos de últimos meses, el año en curso o un mes', () => {
    const now = new Date(2026, 10, 5); // 5 de noviembre de 2026
    assert.equal(monthInPeriod('2020-01', 'all', now), true);
    assert.equal(monthInPeriod(null, 'all', now), true);
    assert.equal(monthInPeriod(null, 'last-3', now), false);
    // Últimos 3 meses: septiembre, octubre y noviembre
    assert.equal(monthInPeriod('2026-09', 'last-3', now), true);
    assert.equal(monthInPeriod('2026-11', 'last-3', now), true);
    assert.equal(monthInPeriod('2026-08', 'last-3', now), false);
    assert.equal(monthInPeriod('2026-12', 'last-3', now), false);
    assert.equal(monthInPeriod('2025-12', 'last-12', now), true);
    assert.equal(monthInPeriod('2025-11', 'last-12', now), false);
    assert.equal(monthInPeriod('2026-01', 'year', now), true);
    assert.equal(monthInPeriod('2025-12', 'year', now), false);
    assert.equal(monthInPeriod('2026-10', '2026-10', now), true);
    assert.equal(monthInPeriod('2026-09', '2026-10', now), false);
});

test('docReference reconoce el tipo y usa otra columna si la propia está vacía', () => {
    assert.deepEqual(docReference({ tache: 'Bon de travail', num_bon: ' 1001 ' }), { kind: 'bon', number: '1001' });
    assert.deepEqual(docReference({ tache: 'Tournée', num_tache: '', num_bon: '77' }), { kind: 'tournee', number: '77' });
    assert.deepEqual(docReference({ tache: 'Soumission', num_soumission: 'S1' }), { kind: 'soumission', number: 'S1' });
    assert.deepEqual(docReference({ tache: 'Bon de travail' }), { kind: 'bon', number: '' });
    assert.equal(docReference({ tache: 'Remplacement', num_bon: '5' }), null);
});

test('sortRecords ordena por fecha o por cantidad sin tocar el original', () => {
    const records = [
        { fecha: '2026-08-02', quantite: 1 },
        { fecha: '2026-08-05', quantite: 9 },
        { fecha: '2026-08-03', quantite: 4 }
    ];
    assert.deepEqual(sortRecords(records).map(r => r.fecha), ['2026-08-05', '2026-08-03', '2026-08-02']);
    assert.deepEqual(sortRecords(records, 'date-asc').map(r => r.fecha), ['2026-08-02', '2026-08-03', '2026-08-05']);
    assert.deepEqual(sortRecords(records, 'qty-desc').map(r => r.quantite), [9, 4, 1]);
    assert.equal(records[0].fecha, '2026-08-02');
});

test('groupHistory junta las líneas de un bon aunque sean de días distintos y deja sueltas las demás', () => {
    const items = groupHistory([
        { fecha: '2026-08-05', tache: 'Bon de travail', num_bon: '1001', etage: '10', locataire: 'A', quantite: 4 },
        { fecha: '2026-08-05', tache: 'Bon de travail', num_bon: '1001', etage: '3', locataire: 'A', quantite: 2 },
        { fecha: '2026-08-05', tache: 'Remplacement', quantite: 1 },
        { fecha: '2026-08-04', tache: 'Bon de travail', num_bon: '1001', etage: '3', quantite: 7 },
        { fecha: '2026-08-04', tache: 'Tournée', num_tache: 'T1', quantite: 3 },
        { fecha: '2026-08-04', tache: 'Tournée', num_tache: '', quantite: 5 },
        { fecha: '2026-08-04', tache: 'Tournée', num_tache: '1001', quantite: 6 }
    ]);
    assert.deepEqual(items.map(item => item.type), ['group', 'single', 'single', 'single', 'single']);
    // El bon 1001 del 4 y del 5 es una sola tarjeta, en el lugar de su primera línea
    assert.equal(items[0].lines.length, 3);
    assert.equal(items[0].total, 13);
    assert.deepEqual(items[0].days, ['2026-08-05', '2026-08-04']);
    assert.equal(items[0].firstDay, '2026-08-04');
    assert.equal(items[0].lastDay, '2026-08-05');
    assert.deepEqual(items[0].etages, ['3', '10']);
    assert.deepEqual(items[0].locataires, ['A']);
    // Una tournée con el mismo número que el bon va aparte; la línea única conserva su total
    assert.equal(items[2].record.num_tache, 'T1');
    assert.equal(items[2].total, 3);
    assert.equal(items[4].record.num_tache, '1001');
});

test('groupHistory: una visita de un solo día tiene un solo día', () => {
    const [group] = groupHistory([
        { fecha: '2026-08-05', tache: 'Tournée', num_tache: 'T9', quantite: 1 },
        { fecha: '2026-08-05', tache: 'Tournée', num_tache: 't9', quantite: 2 }
    ]);
    assert.equal(group.type, 'group');
    assert.deepEqual(group.days, ['2026-08-05']);
    assert.equal(group.firstDay, group.lastDay);
});

test('orderHistoryItems por cantidad compara el total de cada visita', () => {
    const items = [{ total: 3 }, { total: 10 }, { total: 5 }];
    assert.deepEqual(orderHistoryItems(items, 'qty-desc').map(item => item.total), [10, 5, 3]);
    assert.deepEqual(orderHistoryItems(items, 'date-desc').map(item => item.total), [3, 10, 5]);
});

test('historyTotals cuenta líneas, ampolletas y bons o tournées distintos', () => {
    assert.deepEqual(historyTotals([
        { fecha: '2026-08-05', tache: 'Bon de travail', num_bon: '1', quantite: 4 },
        { fecha: '2026-08-05', tache: 'Bon de travail', num_bon: '1', quantite: 2 },
        { fecha: '2026-08-06', tache: 'Tournée', num_tache: 'T', quantite: 1 },
        { fecha: '2026-08-06', tache: 'Remplacement', quantite: 3 }
    ]), { lines: 4, bulbs: 10, bons: 1, tournees: 1 });
});

test('recordsToCsv escapa celdas, protege fórmulas y respeta pisos negativos', () => {
    const csv = recordsToCsv([
        { fecha: '2026-08-05', tache: 'Bon de travail', num_bon: '1001', locataire: 'A; B', etage: '-1', categorie: 'Tube', description: 'F32 "T8"', quantite: 4, id_item: 'A1', note: '=SUM(1)' }
    ]);
    const [header, line] = csv.split('\r\n');
    assert.equal(header, 'Date;Type de tâche;Tournée;Bon de travail;Soumission;Locataire;Étage;Catégorie;Description;Quantité;Id;Note');
    assert.equal(line, '2026-08-05;Bon de travail;;1001;;"A; B";-1;Tube;"F32 ""T8""";4;A1;\'=SUM(1)');
});

test('visitSummary suma lo ya anotado del mismo bon y día', () => {
    const records = [
        { fecha: '2026-08-05', tache: 'Bon de travail', num_bon: '1001', quantite: 4 },
        { fecha: '2026-08-05', tache: 'Bon de travail', num_bon: '1001', quantite: 2 },
        { fecha: '2026-08-06', tache: 'Bon de travail', num_bon: '1001', quantite: 9 },
        { fecha: '2026-08-05', tache: 'Tournée', num_tache: '1001', quantite: 7 }
    ];
    assert.deepEqual(
        visitSummary(records, { tache: 'Bon de travail', num_bon: ' 1001 ', date: '2026-08-05' }),
        { kind: 'bon', number: '1001', lines: 2, bulbs: 6 }
    );
    assert.equal(visitSummary(records, { tache: 'Bon de travail', num_bon: '2000', date: '2026-08-05' }).lines, 0);
    assert.equal(visitSummary(records, { tache: 'Remplacement', num_bon: '1001', date: '2026-08-05' }), null);
    assert.equal(visitSummary(records, { tache: 'Bon de travail', num_bon: '', date: '2026-08-05' }), null);
    assert.equal(visitSummary(records, { tache: 'Bon de travail', num_bon: '1001', date: '' }), null);
});

test('recentReferences devuelve artículos distintos, del más reciente, con un máximo', () => {
    const history = [
        { id_item: 'A1', description: 'F32T8', categorie: 'Tube' },
        { id_item: 'A1', description: 'F32T8', categorie: 'Tube' },
        { id_item: '', description: 'Sin id', categorie: '' },
        { id_item: 'B2', description: 'LED', categorie: 'LED' },
        { id_item: '', description: '' },
        { id_item: 'C3', description: 'T5', categorie: 'Tube' }
    ];
    assert.deepEqual(recentReferences(history, 3).map(item => item.id || item.description), ['A1', 'Sin id', 'B2']);
    assert.equal(recentReferences(history).length, 4);
    assert.deepEqual(recentReferences([]), []);
});

test('uniqueDocsByMonth no cuenta dos veces en el total un bon que cruza dos meses', () => {
    const result = uniqueDocsByMonth([
        { fecha: '2026-06-17', tache: 'Bon de travail', num_bon: '116806001', quantite: 2 },
        { fecha: '2026-07-20', tache: 'Bon de travail', num_bon: '116806001', quantite: 1 },
        { fecha: '2026-07-21', tache: 'Bon de travail', num_bon: '2', quantite: 1 }
    ]);
    assert.deepEqual(result.bon, [1, 2]);
    assert.equal(result.totalBon, 2);
});

test('incompleteMonths marca el primer mes si empieza después del día 1 y el mes en curso', () => {
    const result = incompleteMonths([
        { fecha: '2026-06-08' }, { fecha: '2026-09-15' }, { fecha: '2026-11-12' }, {}
    ], new Date(2026, 10, 13));
    assert.deepEqual([...result.keys()].sort(), ['2026-06', '2026-11']);
    assert.deepEqual(result.get('2026-06'), { kind: 'start', day: 8 });
    assert.deepEqual(result.get('2026-11'), { kind: 'current', day: 13 });
});

test('incompleteMonths no marca el primer mes si los datos empiezan el día 1', () => {
    const result = incompleteMonths([{ fecha: '2026-06-01' }], new Date(2026, 10, 13));
    assert.deepEqual([...result.keys()], ['2026-11']);
    assert.equal(incompleteMonths([]).size, 0);
});

test('las cuatro categorías principales tienen tonos distintos y conservan su color', () => {
    setCategoryOrder(['Flux Compact', 'PL', 'LED', 'Halogène']);
    const colors = ['Flux Compact', 'PL', 'LED', 'Halogène'].map(c => getCategoryColor(c));
    assert.equal(new Set(colors).size, 4);
    assert.equal(getCategoryColor('LED'), colors[2]);
    assert.notEqual(getCategoryColor('Inconnu'), colors[0]);
    assert.notEqual(getCategoryColor('LED', true), colors[2]);
});

test('el color de un tipo de tarea no depende de su tamaño ni de la gráfica', () => {
    assert.equal(taskColor('Bon de travail'), taskColor('bon de travail'));
    assert.notEqual(taskColor('Bon de travail'), taskColor('Tournée'));
    setCategoryOrder(['A', 'B', 'C', 'D', 'E', 'F']);
    const categoryColors = ['A', 'B', 'C', 'D', 'E', 'F'].map(c => getCategoryColor(c));
    assert.ok(!categoryColors.includes(taskColor('Bon de travail')));
    assert.ok(!categoryColors.includes(taskColor('Tournée')));
});


test('toDateOnly recupera el día escrito en la hoja, sea cual sea su zona horaria', () => {
    // Medianoche del 1 de octubre en distintas zonas, tal como la envía una versión antigua de Apps Script
    assert.equal(toDateOnly('2026-10-01T04:00:00.000Z'), '2026-10-01'); // Montreal, horario de verano
    assert.equal(toDateOnly('2026-12-01T05:00:00.000Z'), '2026-12-01'); // Montreal, horario de invierno
    assert.equal(toDateOnly('2026-10-01T00:00:00.000Z'), '2026-10-01'); // GMT
    assert.equal(toDateOnly('2026-09-30T22:00:00.000Z'), '2026-10-01'); // París
    assert.equal(toDateOnly('2026-10-01T07:00:00.000Z'), '2026-10-01'); // Vancouver
    assert.equal(toDateOnly('2026-09-30T18:30:00.000Z'), '2026-10-01'); // India (UTC+5:30)
});

test('toDateOnly deja igual las fechas simples y lo que no reconoce', () => {
    assert.equal(toDateOnly('2026-10-01'), '2026-10-01');
    assert.equal(toDateOnly(' 2026-10-01 '), '2026-10-01');
    assert.equal(toDateOnly(''), '');
    assert.equal(toDateOnly(null), '');
    assert.equal(toDateOnly(undefined), '');
    assert.equal(toDateOnly('pas une date'), 'pas une date');
});

test('toDateOnly lee como fecha local un instante con hora real', () => {
    // 22:37 en Montreal el 4 de noviembre: sigue siendo el 4 aquí
    assert.equal(toDateOnly('2026-11-05T03:37:12.000Z'), '2026-11-04');
});

test('docNumberWarnings avisa si falta el número de bon o de tournée', () => {
    assert.match(docNumberWarnings({ tache: 'Tournée', num_tache: '  ' })[0], /tournée est vide/);
    assert.match(docNumberWarnings({ tache: 'Bon de travail', num_bon: '' })[0], /bon de travail est vide/);
    // El número de otra columna no cuenta: la tournée necesita su propio número
    assert.equal(docNumberWarnings({ tache: 'Tournée', num_tache: '', num_bon: '123' }).length, 1);
    assert.deepEqual(docNumberWarnings({ tache: 'Remplacement' }), []);
});

test('docNumberWarnings avisa de caracteres raros y de una cifra de más', () => {
    const existing = Array.from({ length: 12 }, (_, i) => ({ tache: 'Tournée', num_tache: String(119636260 + i) }));
    assert.deepEqual(docNumberWarnings({ tache: 'Tournée', num_tache: '119636299' }, existing), []);
    assert.match(docNumberWarnings({ tache: 'Tournée', num_tache: '1189883672' }, existing)[0], /10 chiffres ; il en faut 9/);
    assert.match(docNumberWarnings({ tache: 'Tournée', num_tache: '11963A' }, existing)[0], /caractères inattendus/);
    // Bons y tournées tienen siempre 9 cifras: se avisa aunque no haya historial
    assert.match(docNumberWarnings({ tache: 'Bon de travail', num_bon: '12345678' })[0], /8 chiffres ; il en faut 9/);
});

test('docNumberWarnings acepta los bons con sufijo y los mide antes del guion', () => {
    const existing = Array.from({ length: 10 }, (_, i) => ({ tache: 'Bon de travail', num_bon: `11249273${i}` }));
    assert.deepEqual(docNumberWarnings({ tache: 'Bon de travail', num_bon: '112492734-45' }, existing), []);
});

test('las cabinas de ascensor se agrupan en "Ascenseurs" y los pisos no cambian', () => {
    assert.equal(etageGroupKey({ etage: 'ASC. # 22' }), 'Ascenseurs');
    assert.equal(etageGroupKey({ etage: ' asc #7' }), 'Ascenseurs');
    assert.equal(etageGroupKey({ etage: '16A' }), '16A');
    assert.equal(etageLabel('Ascenseurs'), 'Ascenseurs');
    assert.equal(etageLabel('SS1'), 'Étage SS1');
});

test('el reporte mensual cuenta los ascensores juntos', () => {
    const report = monthlyReport([
        { fecha: '2026-09-10', etage: 'ASC. # 6', quantite: 4 },
        { fecha: '2026-09-10', etage: 'ASC. # 8', quantite: 3 },
        { fecha: '2026-09-11', etage: '2', quantite: 5 }
    ], '2026-09');
    assert.deepEqual(report.etages, [{ name: 'Ascenseurs', total: 7 }, { name: '2', total: 5 }]);
});

const line = (over = {}) => ({ uuid: 'a', fecha: '2026-10-22', tache: 'Bon de travail', num_bon: '119275977', etage: '18', locataire: 'Client Alpha', id_item: 'FC-24', description: 'F32T8/TL935/ALTO', quantite: 36, ...over });

test('findPossibleDuplicates encuentra el mismo reemplazo aunque cambie la cantidad', () => {
    const existing = [line()];
    assert.equal(findPossibleDuplicates(line({ uuid: 'b', quantite: 3 }), existing).length, 1);
    // Las fechas de la hoja en formato largo también cuentan como el mismo día
    assert.equal(findPossibleDuplicates(line({ uuid: 'b' }), [line({ fecha: undefined, date: '2026-10-22T04:00:00.000Z' })]).length, 1);
});

test('findPossibleDuplicates no avisa si cambia el piso, la referencia, el número o el día', () => {
    const existing = [line()];
    assert.deepEqual(findPossibleDuplicates(line({ uuid: 'b', etage: '9' }), existing), []);
    assert.deepEqual(findPossibleDuplicates(line({ uuid: 'b', id_item: 'FC-23', description: 'F32T8/TL930/ALTO' }), existing), []);
    assert.deepEqual(findPossibleDuplicates(line({ uuid: 'b', num_bon: '119275978' }), existing), []);
    assert.deepEqual(findPossibleDuplicates(line({ uuid: 'b', fecha: '2026-10-23' }), existing), []);
});

test('findPossibleDuplicates no compara un registro en edición consigo mismo', () => {
    assert.deepEqual(findPossibleDuplicates(line({ quantite: 5 }), [line()], 'a'), []);
});

test('findPossibleDuplicates sin número compara el tipo de tarea y el locataire', () => {
    const noNumber = { uuid: 'x', fecha: '2026-10-22', tache: 'Remplacement', etage: '2', locataire: 'Client Beta', id_item: 'PL-02', quantite: 2 };
    assert.equal(findPossibleDuplicates({ ...noNumber, uuid: 'y' }, [noNumber]).length, 1);
    assert.deepEqual(findPossibleDuplicates({ ...noNumber, uuid: 'y', locataire: 'Client Gamma' }, [noNumber]), []);
});

test('describeRecordLine resume la línea para el aviso', () => {
    const text = describeRecordLine(line());
    assert.match(text, /22 oct\.? 2026/);
    assert.match(text, /Bon de travail 119275977 · Étage 18 · F32T8\/TL935\/ALTO · 36 ampoules/);
});

test('previousMonthKey y monthlyTrend cruzan el cambio de año', () => {
    assert.equal(previousMonthKey('2026-01'), '2025-12');
    assert.equal(previousMonthKey('2026-11'), '2026-10');
    const trend = monthlyTrend([{ fecha: '2025-12-03', quantite: 4 }, { fecha: '2026-02-10', quantite: 2 }, { fecha: '2026-02-11', quantite: 1 }], '2026-02', 3);
    assert.deepEqual(trend, [{ month: '2025-12', total: 4 }, { month: '2026-01', total: 0 }, { month: '2026-02', total: 3 }]);
});

const ETAGES = ['25', '18', '10', '9', '8', '7', '4', '3', '2', '1', 'SS1', 'ASC. # 22'];

test('etagesForLocataire muestra solo los pisos del locataire, en el orden de la lista', () => {
    const mapping = { 'Locataire A': ['2', '3', '7', 'SS1'], 'Locataire B': ['9', '8'] };
    assert.deepEqual(etagesForLocataire(ETAGES, 'Locataire A', mapping), ['7', '3', '2', 'SS1']);
    assert.deepEqual(etagesForLocataire(ETAGES, 'locataire b', mapping), ['9', '8']);
});

test('etagesForLocataire muestra todos los pisos sin locataire o sin pisos definidos', () => {
    const mapping = { 'Locataire A': ['2'] };
    assert.deepEqual(etagesForLocataire(ETAGES, '', mapping), ETAGES);
    assert.deepEqual(etagesForLocataire(ETAGES, 'Gestion', mapping), ETAGES);
    assert.deepEqual(etagesForLocataire(ETAGES, 'Locataire A', { 'Locataire A': ['99'] }), ETAGES);
});

test('etagesForLocataire conserva el piso ya elegido aunque no sea del locataire', () => {
    assert.deepEqual(etagesForLocataire(ETAGES, 'Locataire C', { 'Locataire C': ['18'] }, '7'), ['18', '7']);
    assert.deepEqual(etagesForLocataire(ETAGES, 'Locataire C', { 'Locataire C': ['18'] }, '18'), ['18']);
});

test('mostUsedReferences ordena por veces usado en ese locataire y piso', () => {
    const r = (id, locataire, etage, quantite = 1, date = '2026-11-01', tache = 'Tournée') => ({ id_item: id, description: `D-${id}`, categorie: 'C', locataire, etage, quantite, date, tache });
    const records = [
        r('A', 'Locataire A', '2'), r('A', 'Locataire A', '2'), r('B', 'Locataire A', '2', 10),
        r('C', 'Gestion', '2'), r('C', 'Gestion', '2'), r('C', 'Gestion', '2'),
        r('D', 'Locataire A', '3'),
        r('E', 'Locataire A', '2', 50, '2026-11-02', 'Réception de matériel')
    ];
    const ids = (list) => list.map(entry => entry.id);
    // Primero los de Locataire A en el piso 2; luego se completa con el piso 2 y con Locataire A
    assert.deepEqual(ids(mostUsedReferences(records, { locataire: 'Locataire A', etage: '2' })), ['A', 'B', 'C', 'D']);
    assert.deepEqual(ids(mostUsedReferences(records, { locataire: 'Locataire A', etage: '2' }, 2)), ['A', 'B']);
    assert.deepEqual(ids(mostUsedReferences(records, { etage: '2' })), ['C', 'A', 'B']);
    assert.deepEqual(mostUsedReferences(records, {}), []);
});

test('mostUsedReferences desempata por ampoules y luego por el uso más reciente', () => {
    const records = [
        { id_item: 'A', locataire: 'L', etage: '1', quantite: 1, date: '2026-10-01' },
        { id_item: 'B', locataire: 'L', etage: '1', quantite: 4, date: '2026-09-01' },
        { id_item: 'C', locataire: 'L', etage: '1', quantite: 1, date: '2026-11-01' }
    ];
    assert.deepEqual(mostUsedReferences(records, { locataire: 'L', etage: '1' }).map(entry => entry.id), ['B', 'C', 'A']);
});

test('docNumberIssue: bons y tournées con 9 cifras; sufijo solo en bons; provisionales "100…" aceptados', () => {
    assert.equal(docNumberIssue('tournee', '123456789'), null);
    assert.equal(docNumberIssue('bon', '234567891'), null);
    assert.equal(docNumberIssue('bon', '123456789-48'), null);
    assert.equal(docNumberIssue('bon', ''), null);
    assert.equal(docNumberIssue('bon', '10001012026'), null);
    assert.equal(docNumberIssue('tournee', '1000000'), null);
    assert.deepEqual(docNumberIssue('bon', '12345678'), { digits: 8 });
    assert.deepEqual(docNumberIssue('tournee', '1234567890'), { digits: 10 });
    assert.deepEqual(docNumberIssue('bon', '12345678-48'), { digits: 8 });
    assert.deepEqual(docNumberIssue('tournee', '123456789-01'), { chars: true });
    assert.deepEqual(docNumberIssue('bon', '1234 56789'), { chars: true });
    assert.equal(docNumberIssue('soumission', '12'), null);
});

test('docNumberHint explica cuántas cifras faltan o sobran', () => {
    assert.equal(docNumberHint('bon', '12345678'), '8 chiffres : il en manque 1 (un numéro a 9 chiffres).');
    assert.equal(docNumberHint('tournee', '1234567890'), '10 chiffres : 1 de trop (un numéro a 9 chiffres).');
    assert.equal(docNumberHint('tournee', '119'), '3 chiffres : il en manque 6 (un numéro a 9 chiffres).');
    assert.match(docNumberHint('bon', '1234A'), /Seulement des chiffres \(et un suffixe/);
    assert.equal(docNumberHint('bon', '123456789'), '');
});

test('normalizeZone escribe la zona como en el plano', () => {
    assert.equal(normalizeZone('24'), 'Z24');
    assert.equal(normalizeZone(' z24 '), 'Z24');
    assert.equal(normalizeZone('Z-24'), 'Z24');
    assert.equal(normalizeZone('24b'), 'Z24B');
    assert.equal(normalizeZone('esc'), 'ESC');
    assert.equal(normalizeZone(''), '');
    assert.equal(normalizeZone(undefined), '');
});

test('normalizePointNumber deja el número con dos cifras', () => {
    assert.equal(normalizePointNumber('5'), '05');
    assert.equal(normalizePointNumber(5), '05');
    assert.equal(normalizePointNumber('12'), '12');
    assert.equal(normalizePointNumber('105'), '105');
    assert.equal(normalizePointNumber(''), '');
});

test('pointCode arma piso-zona-número solo con los tres datos', () => {
    assert.equal(pointCode('10', '24', '5'), '10-Z24-05');
    assert.equal(pointCode('12', 'esc', 1), '12-ESC-01');
    assert.equal(pointCode('10', 'Z24', ''), '');
    assert.equal(pointCode('', 'Z24', '05'), '');
});

test('zonesForEtage y pointNumbersForZone proponen lo ya usado en ese piso', () => {
    const records = [
        { etage: '10', zone: 'Z24', num_point: '05' }, { etage: '10', zone: 'z2', num_point: '1' },
        { etage: '10', zone: 'Z24', num_point: '07' }, { etage: '9', zone: 'Z10', num_point: '01' }, { etage: '10' }
    ];
    assert.deepEqual(zonesForEtage(records, '10'), ['Z2', 'Z24']);
    assert.deepEqual(zonesForEtage(records, ''), []);
    assert.deepEqual(pointNumbersForZone(records, '10', '24'), ['05', '07']);
    assert.deepEqual(pointNumbersForZone(records, '9', 'Z24'), []);
});

test('pointHint muestra el código o lo que falta', () => {
    assert.deepEqual(pointHint('10', 'Z24', '5'), { text: 'Point : 10-Z24-05', warning: false });
    assert.equal(pointHint('10', '', '5').warning, true);
    assert.equal(pointHint('10', 'Z24', '').warning, false);
    assert.match(pointHint('10', 'Z24', '').text, /Zone seule/);
    assert.equal(pointHint('', 'Z24', '5').warning, true);
    assert.deepEqual(pointHint('10', '', ''), { text: '', warning: false });
});

test('el mismo artículo en dos puntos distintos del mismo bon no es un duplicado', () => {
    const first = { uuid: 'a', fecha: '2026-12-03', tache: 'Bon de travail', num_bon: '118000001', etage: '10', id_item: 'LD-1', quantite: 2, point: '10-Z24-05' };
    assert.deepEqual(findPossibleDuplicates({ ...first, uuid: 'b', point: '10-Z24-07' }, [first]), []);
    assert.equal(findPossibleDuplicates({ ...first, uuid: 'b' }, [first]).length, 1);
    // Sin punto en una de las dos líneas se sigue avisando
    assert.equal(findPossibleDuplicates({ ...first, uuid: 'b', point: '' }, [first]).length, 1);
    assert.match(describeRecordLine(first), /Étage 10 · Point 10-Z24-05/);
});

test('pointFloor quita espacios y signos del piso, y el código de un ascensor queda limpio', () => {
    assert.equal(pointFloor('ASC. # 22'), 'ASC22');
    assert.equal(pointFloor('16A'), '16A');
    assert.equal(pointFloor('ss1'), 'SS1');
    assert.equal(pointCode('ASC. # 22', 'cab', '1'), 'ASC22-CAB-01');
    assert.equal(pointCode('RDC', 'Z1', '4'), 'RDC-Z1-04');
});

test('"Sans emplacement" muestra las líneas sin código desde el primer cambio ubicado', () => {
    const records = [
        { uuid: 'a', fecha: '2026-11-20', tache: 'Tournée' },
        { uuid: 'b', fecha: '2026-12-01', tache: 'Tournée', zone: 'Z109E', point: '9-Z109E-01' },
        { uuid: 'c', fecha: '2026-12-01', tache: 'Bon de travail' },
        { uuid: 'd', fecha: '2026-12-02', tache: 'Tournée', zone: 'MONTROYAL' },
        { uuid: 'e', fecha: '2026-12-03', tache: 'Réception de matériel' },
        { uuid: 'f', fecha: '2026-12-04', tache: 'Tournée' }
    ];
    assert.equal(locationTrackingStart(records), '2026-12-01');
    assert.deepEqual(filterByLocation(records, 'missing').map(r => r.uuid), ['c', 'd', 'f']);
    assert.deepEqual(filterByLocation(records, 'located').map(r => r.uuid), ['b']);
    assert.equal(filterByLocation(records, 'all').length, 6);
    assert.deepEqual(filterByLocation([{ fecha: '2026-12-01' }], 'missing'), []);
    assert.equal(locationTrackingStart([]), '');
});

test('normalizePointRow arma el código y deja zona y número con formato', () => {
    const point = normalizePointRow({ etage: '10', zone: '24', num_point: 5, quantite: '3', emplacement: ' Pasillo ' });
    assert.equal(point.point, '10-Z24-05');
    assert.equal(point.zone, 'Z24');
    assert.equal(point.num_point, '05');
    assert.equal(point.quantite, 3);
    assert.equal(point.emplacement, 'Pasillo');
    assert.equal(normalizePointRow({ point: '7-montroyal-03', quantite: '' }).point, '7-MONTROYAL-03');
    assert.equal(normalizePointRow({ point: 'X', quantite: 'abc' }).quantite, '');
});

test('isPointActive: solo Non (o equivalente) lo desactiva', () => {
    assert.equal(isPointActive({ actif: 'Oui' }), true);
    assert.equal(isPointActive({ actif: '' }), true);
    assert.equal(isPointActive({ actif: 'Non' }), false);
    assert.equal(isPointActive({ actif: 'no' }), false);
});

test('pointHistory devuelve los reemplazos del punto, el más reciente primero', () => {
    const records = [
        { point: '10-Z24-05', date: '2026-07-01', uuid: 'a' },
        { point: '10-Z24-06', date: '2026-08-01', uuid: 'b' },
        { point: '10-z24-05', date: '2026-09-01', uuid: 'c' },
        { point: '', date: '2026-10-01', uuid: 'd' }
    ];
    assert.deepEqual(pointHistory(records, '10-Z24-05').map(r => r.uuid), ['c', 'a']);
    assert.deepEqual(pointHistory(records, ''), []);
});

test('filterPoints filtra por piso, zona y texto; sortPoints usa orden natural', () => {
    const points = [
        { point: '10-Z10-01', etage: '10', zone: 'Z10', emplacement: 'Hall' },
        { point: '10-Z2-05', etage: '10', zone: 'Z2', emplacement: 'Couloir', description: 'F32T8' },
        { point: '9-Z2-01', etage: '9', zone: 'Z2', emplacement: '' }
    ];
    assert.deepEqual(filterPoints(points, { etage: '10' }).map(p => p.point), ['10-Z10-01', '10-Z2-05']);
    assert.deepEqual(filterPoints(points, { zone: 'Z2' }).map(p => p.point), ['10-Z2-05', '9-Z2-01']);
    assert.deepEqual(filterPoints(points, { search: 'f32' }).map(p => p.point), ['10-Z2-05']);
    assert.deepEqual(sortPoints(points).map(p => p.point), ['9-Z2-01', '10-Z2-05', '10-Z10-01']);
});

test('pointAfterReferenceChange pasa el punto al artículo nuevo, o null si ya lo tiene', () => {
    const point = { point: '7-Z1-01', emplacement: 'Hall', categorie: 'Halogène', id_item: 'HL-16', description: 'MR16', quantite: 3, actif: 'Oui' };
    const updated = pointAfterReferenceChange(point, { categorie: 'LED', id_item: 'LD-15', description: 'LED A19', quantite: 2 });
    assert.deepEqual(updated, { ...point, categorie: 'LED', id_item: 'LD-15', description: 'LED A19', quantite: 2 });
    assert.equal(pointAfterReferenceChange(point, { id_item: 'HL-16', description: 'MR16', quantite: 1 }), null);
    assert.equal(pointAfterReferenceChange(null, { id_item: 'LD-15' }), null);
    assert.equal(pointAfterReferenceChange(point, { quantite: 2 }), null);
});

test('coordenadas del plano: porcentaje entre 0 y 100 con dos decimales', () => {
    assert.equal(planCoordinate('12.3456'), 12.35);
    assert.equal(planCoordinate(-4), 0);
    assert.equal(planCoordinate(140), 100);
    assert.equal(planCoordinate(''), '');
    assert.equal(planCoordinate('abc'), '');
    assert.deepEqual(planPosition(150, 75, { left: 100, top: 50, width: 200, height: 100 }), { x: 25, y: 25 });
    assert.equal(planPosition(1, 1, { left: 0, top: 0, width: 0, height: 0 }), null);
    assert.equal(isPointPlaced(normalizePointRow({ point: 'A', x: 0, y: 5 })), true);
    assert.equal(isPointPlaced(normalizePointRow({ point: 'A', x: '', y: 5 })), false);
});

test('planForEtage encuentra el plano del piso aunque el nombre tenga signos', () => {
    const plans = [{ etage: '9', id: 'a' }, { etage: 'ASC. # 22', id: 'b' }];
    assert.equal(planForEtage(plans, '9').id, 'a');
    assert.equal(planForEtage(plans, 'ASC. #22').id, 'b');
    assert.equal(planForEtage(plans, '10'), null);
    assert.equal(planForEtage(plans, ''), null);
});

test('pointReplacementCounts cuenta los registros de cada punto desde una fecha', () => {
    const records = [
        { point: '9-Z15-02', fecha: '2026-11-20', quantite: 3 },
        { point: '9-z15-02', fecha: '2026-06-01', quantite: 1 },
        { point: '9-Z36-21', fecha: '2025-01-10' },
        { point: '', fecha: '2026-11-01' }
    ];
    const all = pointReplacementCounts(records);
    assert.equal(all.get('9-Z15-02'), 2);
    assert.equal(all.get('9-Z36-21'), 1);
    assert.equal(all.size, 2);
    const recent = pointReplacementCounts(records, '2026-09-05');
    assert.equal(recent.get('9-Z15-02'), 1);
    assert.equal(recent.has('9-Z36-21'), false);
});

test('recentSince da el primer día de los últimos N días', () => {
    assert.equal(recentSince(30, new Date(2026, 11, 6)), '2026-11-07');
    assert.equal(recentSince(1, new Date(2026, 11, 6)), '2026-12-06');
    assert.equal(recentSince(30, new Date(2026, 2, 15)), '2026-02-14');
});

test('nudgePosition mueve unos píxeles de pantalla, con un paso mínimo y sin salir del plano', () => {
    const rect = { width: 400, height: 200 };
    assert.deepEqual(nudgePosition({ x: 50, y: 50 }, 4, -2, rect), { x: 51, y: 49 });
    assert.deepEqual(nudgePosition({ x: 50, y: 50 }, 1, 0, { width: 40000, height: 200 }), { x: 50.01, y: 50 });
    assert.deepEqual(nudgePosition({ x: 99.9, y: 0.1 }, 10, -10, rect), { x: 100, y: 0 });
    assert.equal(nudgePosition(null, 1, 1, rect), null);
});

test('alignmentGuides propone el punto más cercano en cada eje dentro de la tolerancia', () => {
    const others = [{ x: 40, y: 10 }, { x: 40.8, y: 52 }, { x: 70, y: 50.3 }, { x: '', y: '' }];
    assert.deepEqual(alignmentGuides({ x: 41, y: 50 }, others, 1, 1), { x: 40.8, y: 50.3 });
    assert.deepEqual(alignmentGuides({ x: 45, y: 30 }, others, 1, 1), { x: null, y: null });
    assert.deepEqual(alignmentGuides({ x: 40, y: 60 }, others, 0, 0), { x: 40, y: null });
    assert.deepEqual(alignmentGuides(null, others, 1, 1), { x: null, y: null });
});

test('normalizeRotation deja el giro en 0, 90, 180 o 270', () => {
    assert.equal(normalizeRotation(0), 0);
    assert.equal(normalizeRotation(90), 90);
    assert.equal(normalizeRotation(360), 0);
    assert.equal(normalizeRotation(450), 90);
    assert.equal(normalizeRotation(-90), 270);
    assert.equal(normalizeRotation('180'), 180);
    assert.equal(normalizeRotation('x'), 0);
    assert.equal(normalizeRotation(undefined), 0);
});

test('rotateFraction: la esquina de arriba a la izquierda del plano, girado a la derecha, queda arriba a la derecha', () => {
    assert.deepEqual(rotateFraction(0, 0, 90), { u: 1, v: 0 });
    assert.deepEqual(rotateFraction(0.25, 0.1, 90), { u: 0.9, v: 0.25 });
    assert.deepEqual(rotateFraction(0.25, 0.1, 180), { u: 0.75, v: 0.9 });
    assert.deepEqual(rotateFraction(0.25, 0.1, 270), { u: 0.1, v: 0.75 });
    assert.deepEqual(rotateFraction(0.25, 0.1, 0), { u: 0.25, v: 0.1 });
    // Girar 360 − r deshace el giro r
    [90, 180, 270].forEach(r => {
        const view = rotateFraction(0.25, 0.1, r);
        const back = rotateFraction(view.u, view.v, 360 - r);
        assert.ok(Math.abs(back.u - 0.25) < 1e-9 && Math.abs(back.v - 0.1) < 1e-9);
    });
});

test('planPosition con el plano girado devuelve el lugar en el plano, no en la pantalla', () => {
    // Recuadro girado 90°: 100 de ancho y 200 de alto en pantalla (el plano mide 200 × 100)
    const rect = { left: 0, top: 0, width: 100, height: 200 };
    // Arriba a la derecha de la pantalla = arriba a la izquierda del plano
    assert.deepEqual(planPosition(100, 0, rect, 90), { x: 0, y: 0 });
    // Abajo a la izquierda de la pantalla = abajo a la derecha del plano
    assert.deepEqual(planPosition(0, 200, rect, 90), { x: 100, y: 100 });
    assert.deepEqual(planPosition(75, 50, rect, 90), { x: 25, y: 25 });
    assert.deepEqual(planPosition(25, 150, rect, 270), { x: 25, y: 25 });
    assert.deepEqual(planPosition(75, 150, rect, 180), { x: 25, y: 25 });
});

test('screenVectorToPlan y planScreenSize siguen el giro', () => {
    assert.deepEqual(screenVectorToPlan(0, -1, 0), { dx: 0, dy: -1 });
    // Girado 90°: subir en la pantalla es ir hacia la izquierda... del plano, a lo largo de su ancho
    assert.deepEqual(screenVectorToPlan(0, -1, 90), { dx: -1, dy: -0 });
    assert.deepEqual(screenVectorToPlan(1, 0, 90), { dx: 0, dy: -1 });
    assert.deepEqual(screenVectorToPlan(1, 2, 180), { dx: -1, dy: -2 });
    assert.deepEqual(screenVectorToPlan(1, 2, 270), { dx: -2, dy: 1 });
    assert.deepEqual(planScreenSize({ width: 100, height: 200 }, 90), { width: 200, height: 100 });
    assert.deepEqual(planScreenSize({ width: 100, height: 200 }, 180), { width: 100, height: 200 });
});

test('nudgePosition con el plano girado: la flecha hacia arriba sube en la pantalla', () => {
    // Girado 90°: el plano (ancho 200 px en pantalla, vertical) ocupa un recuadro de 100 × 200
    const rect = { width: 100, height: 200 };
    // Subir 2 px en la pantalla = 1 % menos de x en el plano
    assert.deepEqual(nudgePosition({ x: 50, y: 50 }, 0, -2, rect, 90), { x: 49, y: 50 });
    // 1 px a la derecha en la pantalla = 1 % menos de y en el plano
    assert.deepEqual(nudgePosition({ x: 50, y: 50 }, 1, 0, rect, 90), { x: 50, y: 49 });
});

test('equalSpacingGuides repite la separación de la fila a partir del último punto', () => {
    const row = [{ x: 10, y: 50 }, { x: 20, y: 50.2 }, { x: 70, y: 10 }];
    const result = equalSpacingGuides({ x: 29.5, y: 50 }, row, 1, 1);
    assert.equal(result.x, 30);
    assert.equal(result.y, null);
    // Cotas: la nueva separación (20 → 30) y la de la fila que mide lo mismo (10 → 20)
    assert.deepEqual(result.gapsX, [{ from: 20, to: 30, at: 50 }, { from: 10, to: 20, at: 50.1 }]);
    assert.deepEqual(result.gapsY, []);
    // También hacia el otro lado
    assert.equal(equalSpacingGuides({ x: 0.4, y: 50 }, row, 1, 1).x, 0);
});

test('equalSpacingGuides propone el punto medio entre dos vecinos de la fila', () => {
    const row = [{ x: 10, y: 50 }, { x: 30, y: 50 }];
    const result = equalSpacingGuides({ x: 20.6, y: 50 }, row, 1, 1);
    assert.equal(result.x, 20);
    assert.deepEqual(result.gapsX, [{ from: 10, to: 20, at: 50 }, { from: 20, to: 30, at: 50 }]);
});

test('equalSpacingGuides trabaja igual en una columna (eje y)', () => {
    const column = [{ x: 40, y: 10 }, { x: 40, y: 25 }];
    const result = equalSpacingGuides({ x: 40, y: 39.2 }, column, 1, 1);
    assert.equal(result.y, 40);
    assert.equal(result.x, null);
    assert.deepEqual(result.gapsY, [{ from: 25, to: 40, at: 40 }, { from: 10, to: 25, at: 40 }]);
});

test('equalSpacingGuides no propone nada fuera de la fila, lejos o saltando otro punto', () => {
    const row = [{ x: 10, y: 50 }, { x: 20, y: 50 }, { x: 25, y: 50 }];
    // Fuera de la fila (otro y)
    assert.equal(equalSpacingGuides({ x: 30, y: 60 }, row, 1, 1).x, null);
    // Lejos de cualquier separación repetida o punto medio
    assert.equal(equalSpacingGuides({ x: 40, y: 50 }, row, 1, 1).x, null);
    // 10 + 10 = 20 ya es un punto; 20 + 10 = 30 salta al 25: solo vale 25 + 10 = 35 o 25 + 5 = 30
    assert.equal(equalSpacingGuides({ x: 30.4, y: 50 }, row, 1, 1).x, 30);
    assert.deepEqual(equalSpacingGuides({ x: 30.4, y: 50 }, row, 1, 1).gapsX[0], { from: 25, to: 30, at: 50 });
    // Un solo punto en la fila: no hay separación que copiar
    assert.equal(equalSpacingGuides({ x: 20, y: 50 }, [{ x: 10, y: 50 }], 1, 1).x, null);
    // Puntos sin posición, o sin posición del punto
    assert.equal(equalSpacingGuides({ x: 20, y: 50 }, [{ x: '', y: '' }, { x: 10, y: 50 }], 1, 1).x, null);
    assert.deepEqual(equalSpacingGuides(null, row, 1, 1), { x: null, y: null, gapsX: [], gapsY: [] });
    // Sin salir del plano
    assert.equal(equalSpacingGuides({ x: 99.8, y: 50 }, [{ x: 50, y: 50 }, { x: 90, y: 50 }], 1, 1).x, null);
});

test('equalSpacingGuides: la fila se reconoce con su propia tolerancia, aunque la de pegarse sea mínima', () => {
    const row = [{ x: 10, y: 50 }, { x: 20, y: 50.5 }];
    assert.equal(equalSpacingGuides({ x: 30, y: 50 }, row, 0.005, 0.005, 1, 1).x, 30);
    assert.equal(equalSpacingGuides({ x: 30, y: 50 }, row, 0.005, 0.005, 0.1, 0.1).x, null);
});

test('pointCategoryColor: PL rojo, Flux Compact verde, LED azul, Halogène ámbar', () => {
    assert.equal(pointCategoryColor('PL'), '#dc2626');
    assert.equal(pointCategoryColor('Flux Compact'), '#16a34a');
    assert.equal(pointCategoryColor('LED'), '#2563eb');
    assert.equal(pointCategoryColor('Halogène'), '#d97706');
    assert.equal(pointCategoryColor(' halogene '), '#d97706');
    assert.equal(pointCategoryColor('Autre'), getCategoryColor('Autre'));
});

test('pointHistories agrupa por punto y ordena del más reciente al más antiguo', async () => {
    const { pointHistories, pointHistory } = await import('../js/utils.js');
    const records = [
        { point: 'e1-a-01', fecha: '2026-01-05', uuid: 'a' },
        { point: 'E1-A-01', fecha: '2026-03-01', uuid: 'b' },
        { point: 'E1-B-02', fecha: '2026-02-01', uuid: 'c' },
        { point: '', fecha: '2026-02-01', uuid: 'd' }
    ];
    const map = pointHistories(records);
    assert.deepEqual(map.get('E1-A-01').map(r => r.uuid), pointHistory(records, 'E1-A-01').map(r => r.uuid));
    assert.deepEqual(map.get('E1-A-01').map(r => r.uuid), ['b', 'a']);
    assert.equal(map.get('E1-B-02').length, 1);
    assert.equal(map.size, 2);
});

test('problemPoints cuenta cada reemplazo, calcula el intervalo medio y ordena', async () => {
    const { problemPoints } = await import('../js/utils.js');
    const records = [
        { point: '9-z15-01', fecha: '2026-01-01', quantite: 2 },
        { point: '9-Z15-01', fecha: '2026-01-01', quantite: 1 }, // mismo día (mañana y tarde): cuenta aparte
        { point: '9-Z15-01', fecha: '2026-03-02', quantite: 2 },
        { point: '9-Z15-01', fecha: '2026-05-01', quantite: 2 },
        { point: '9-Z15-02', fecha: '2026-02-01', quantite: 1 },
        { point: '9-Z15-02', fecha: '2026-02-11', quantite: 1 },
        { point: '9-Z15-03', fecha: '2026-04-01', quantite: 1 }, // un solo reemplazo: no sale
        { point: '9-Z15-04', fecha: '2026-04-01', quantite: 1, tache: 'Réception de matériel' },
        { point: '9-Z15-04', fecha: '2026-04-05', quantite: 1, tache: 'Réception de matériel' },
        { point: '', fecha: '2026-04-01', quantite: 1 }
    ];
    const list = problemPoints(records);
    assert.deepEqual(list.map(p => p.code), ['9-Z15-01', '9-Z15-02']);
    assert.deepEqual(list[0], { code: '9-Z15-01', failures: 4, bulbs: 7, first: '2026-01-01', last: '2026-05-01', avgDays: 40 });
    assert.equal(list[1].avgDays, 10);
    assert.deepEqual(problemPoints(records, { since: '2026-02-01' }).map(p => p.code), ['9-Z15-02', '9-Z15-01']);
    assert.deepEqual(problemPoints(records, { minFailures: 1 }).map(p => p.code), ['9-Z15-01', '9-Z15-02', '9-Z15-03']);
});

test('nextPointNumber propone el número que sigue al mayor de la zona', () => {
    const rows = [
        { etage: '9', zone: 'Z36', num_point: '01' }, { etage: '9', zone: 'z36', num_point: '7' },
        { etage: '9', zone: 'Z36', num_point: '03' }, { etage: '9', zone: 'Z36', num_point: 'A' },
        { etage: '8', zone: 'Z36', num_point: '20' }
    ];
    assert.equal(nextPointNumber(rows, '9', 'Z36'), '08');
    assert.equal(nextPointNumber(rows, '9', '36'), '08');
    assert.equal(nextPointNumber(rows, '9', 'Z99'), '01');
    assert.equal(nextPointNumber(rows, '9', ''), '');
    assert.equal(nextPointNumber(rows, '', 'Z36'), '');
});

test('zoneArticleTemplate propone el artículo del punto anterior de la zona', () => {
    const pts = [
        { point: '9-Z36-02', etage: '9', zone: 'Z36', num_point: '02', categorie: 'PL', id_item: 'PL-02', description: 'PL-S 9W', quantite: 2 },
        { point: '9-Z36-10', etage: '9', zone: 'Z36', num_point: '10', categorie: 'LED', id_item: 'LD-15', description: 'LED A19', quantite: 1 },
        { point: '9-Z36-11', etage: '9', zone: 'Z36', num_point: '11', categorie: '', id_item: '', description: '', quantite: '' },
        { point: '8-Z36-20', etage: '8', zone: 'Z36', num_point: '20', categorie: 'PL', id_item: 'PL-30', description: 'PL26', quantite: 4 }
    ];
    assert.deepEqual(zoneArticleTemplate(pts, '9', 'z36'), { point: '9-Z36-10', categorie: 'LED', id_item: 'LD-15', description: 'LED A19', quantite: 1 });
    assert.equal(zoneArticleTemplate(pts, '9', 'Z99'), null);
    assert.equal(zoneArticleTemplate(pts, '', 'Z36'), null);
});

test('floorInventory : totaux par étage, catégorie et description', async () => {
    const { floorInventory } = await import('../js/utils.js');
    const pts = [
        { point: '9-Z1-01', etage: '9', categorie: 'LED', description: 'A19', quantite: '4' },
        { point: '9-Z1-02', etage: '9', categorie: 'LED', description: 'A19', quantite: 2 },
        { point: '9-Z1-03', etage: '9', categorie: 'LED', description: 'PAR30', quantite: '1' },
        { point: '9-Z2-01', etage: '9', categorie: 'PL', description: 'PL-C', quantite: '' },
        { point: '9-Z2-02', etage: '9', categorie: 'PL', description: 'PL-C', quantite: '3', actif: 'Non' },
        { point: '10-Z1-01', etage: '10', categorie: 'LED', description: 'A19', quantite: '9' }
    ];
    const all = floorInventory(pts, '9');
    assert.deepEqual(all.total, { points: 4, lights: 7 });
    assert.deepEqual(all.byCategory.map(r => [r.name, r.points, r.lights]), [['LED', 3, 7], ['PL', 1, 0]]);
    assert.equal(all.missingQuantity, 1);
    const led = floorInventory(pts, '9', { category: 'LED' });
    assert.deepEqual(led.selection, { points: 3, lights: 7 });
    assert.deepEqual(led.byDescription.map(r => [r.name, r.points, r.lights]), [['A19', 2, 6], ['PAR30', 1, 1]]);
    const a19 = floorInventory(pts, '9', { category: 'LED', description: 'A19' });
    assert.deepEqual(a19.selection, { points: 2, lights: 6 });
    assert.deepEqual(a19.items.map(p => p.point), ['9-Z1-01', '9-Z1-02']);
    assert.deepEqual(floorInventory(pts, '').total, { points: 0, lights: 0 });
    const { ALL_ETAGES } = await import('../js/utils.js');
    const building = floorInventory(pts, ALL_ETAGES, { category: 'LED' });
    assert.deepEqual(building.total, { points: 5, lights: 16 });
    assert.deepEqual(building.selection, { points: 4, lights: 16 });
    assert.deepEqual(building.byEtage.map(r => [r.name, r.points, r.lights]), [['9', 3, 7], ['10', 1, 9]]);
});

test('unlocatedRecords : lignes sans point et points pas encore placés', async () => {
    const { unlocatedRecords } = await import('../js/utils.js');
    const pts = [
        { point: '9-Z1-01', etage: '9', x: 10, y: 20 },
        { point: '9-Z1-02', etage: '9', x: '', y: '' }
    ];
    const recs = [
        { uuid: 'a', fecha: '2026-11-01', etage: '9', point: '9-Z1-01', tache: 'Tournée 1' },
        { uuid: 'b', fecha: '2026-11-02', etage: '9', point: '9-Z1-02', tache: 'Tournée 1' },
        { uuid: 'c', fecha: '2026-11-05', etage: '9', point: '9-z1-02', tache: 'Tournée 2' },
        { uuid: 'd', fecha: '2026-11-03', etage: '10', point: '', tache: 'Tournée 1' },
        { uuid: 'e', fecha: '2026-11-04', etage: '10', point: '10-Z9-01', tache: 'Tournée 1' },
        { uuid: 'f', fecha: '2026-10-01', etage: '9', point: '', tache: 'Tournée 0' },
        { uuid: 'g', fecha: '2026-11-06', etage: '9', point: '', tache: 'Réception de matériel' }
    ];
    const all = unlocatedRecords(recs, pts);
    assert.deepEqual(all.missing.map(r => r.uuid), ['d', 'f']);
    assert.deepEqual(all.unplaced.map(e => [e.code, e.etage, e.records.map(r => r.uuid).join('')]), [['9-Z1-02', '9', 'cb'], ['10-Z9-01', '10', 'e']]);
    const recent = unlocatedRecords(recs, pts, { since: '2026-11-01' });
    assert.deepEqual(recent.missing.map(r => r.uuid), ['d']);
});

test('floorInventory : une même description dans deux catégories donne deux lignes', async () => {
    const { floorInventory } = await import('../js/utils.js');
    const pts = [
        { point: '9-Z1-01', etage: '9', categorie: 'LED', description: 'Tube', quantite: 2 },
        { point: '9-Z1-02', etage: '9', categorie: 'Fluorescent', description: 'Tube', quantite: 3 },
        { point: '9-Z1-03', etage: '9', categorie: 'LED', description: 'Tube', quantite: 1 }
    ];
    const inv = floorInventory(pts, '9');
    assert.deepEqual(inv.byDescription.map(r => [r.category, r.name, r.points, r.lights]), [['LED', 'Tube', 2, 3], ['Fluorescent', 'Tube', 1, 3]]);
});

test('consumptionByReference: total y media mensual por referencia, con los mismos meses para todas', () => {
    const start = new Date(2026, 8, 1);
    const records = [
        { date: '2026-09-04', id_item: 'LED-01', description: 'Ampoule A', quantite: 6 },
        { date: '2026-10-02', id_item: 'LED-01', description: 'Ampoule A', quantite: 4 },
        { date: '2026-10-09', id_item: 'PL-02', description: 'Tube B', quantite: 3 },
        { date: '2026-11-20', id_item: 'LED-01', description: 'Ampoule A', quantite: 2 },
        { date: '2026-12-01', id_item: 'PL-02', description: 'Tube B', quantite: 5 }
    ];
    const now = new Date(2026, 11, 15);
    const result = consumptionByReference(records, start, record => record.description, { now });
    assert.deepEqual(result.rows.map(row => [row.key, row.label, row.total]), [['LED-01', 'Ampoule A', 12], ['PL-02', 'Tube B', 8]]);
    // Sept., oct. y nov. (diciembre va en curso): 12 / 3 y 3 / 3, aunque Tube B no aparezca en septiembre
    assert.equal(result.rows[0].average, 4);
    assert.equal(result.rows[1].average, 1);
    assert.equal(result.total, 20);
    assert.equal(result.average, 5);
    assert.deepEqual(consumptionByReference([], start), { rows: [], groups: [], total: 0, average: 0 });
    // Agrupado por categoría: de la más usada a la menos usada, con su total y su media
    const grouped = consumptionByReference([
        ...records.map(record => ({ ...record, categorie: record.id_item === 'LED-01' ? 'LED' : 'PL' })),
        { date: '2026-11-03', id_item: 'LED-02', description: 'Ampoule C', categorie: 'LED', quantite: 3 }
    ], start, record => record.description, { now });
    assert.deepEqual(grouped.groups.map(group => [group.name, group.total, group.average, group.rows.map(row => row.key)]), [
        ['LED', 15, 5, ['LED-01', 'LED-02']],
        ['PL', 8, 1, ['PL-02']]
    ]);
    assert.equal(grouped.rows.find(row => row.key === 'PL-02').category, 'PL');
    // Pisos donde se reemplazó cada referencia: orden natural, ascensores al final
    const floors = consumptionByReference([
        { date: '2026-10-01', id_item: 'A', etage: '21', quantite: 1 },
        { date: '2026-10-02', id_item: 'A', etage: 'ASC. # 6', quantite: 1 },
        { date: '2026-10-03', id_item: 'A', etage: '6', quantite: 1 },
        { date: '2026-10-04', id_item: 'A', etage: '1', quantite: 1 },
        { date: '2026-10-05', id_item: 'A', etage: '6', quantite: 1 },
        { date: '2026-10-06', id_item: 'B', etage: '', quantite: 1 }
    ], start, undefined, { now });
    assert.deepEqual(floors.rows.map(row => [row.key, row.etages]), [['A', ['1', '6', '21', 'Ascenseurs']], ['B', []]]);
    // Y las cabinas de ascensor, por su número
    const cabins = consumptionByReference([
        { date: '2026-10-01', id_item: 'A', etage: 'ASC. # 22', quantite: 1 },
        { date: '2026-10-02', id_item: 'A', etage: 'ASC. # 6', quantite: 1 },
        { date: '2026-10-03', id_item: 'A', etage: 'Asc 6', quantite: 1 },
        { date: '2026-10-04', id_item: 'A', etage: 'ASC.', quantite: 1 }
    ], start, undefined, { now });
    assert.deepEqual(cabins.rows[0].elevators, ['6', '22']);
    assert.deepEqual(cabins.rows[0].etages, ['Ascenseurs']);
    // Con los meses del período: una referencia filtrada sola se divide igual entre los 3 meses
    const tubes = consumptionByReference(records.filter(record => record.id_item === 'PL-02'), start, undefined, { months: ['2026-09', '2026-10', '2026-11', '2026-12'], now });
    assert.equal(tubes.rows[0].average, 1);
});
