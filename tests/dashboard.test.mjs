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

test('períodos: un mes, los N últimos meses, todo, y el período anterior', () => {
    const records = D.prepareRecords([rec({ date: '2026-06-10' }), rec({ date: '2026-10-05' }), rec({ date: '2026-11-03' })]);
    assert.deepEqual(D.periodRange('2026-10', records), { from: '2026-10', to: '2026-10' });
    assert.deepEqual(D.periodRange('last-3', records), { from: '2026-09', to: '2026-11' });
    assert.deepEqual(D.periodRange('all', records), { from: '2026-06', to: '2026-11' });
    assert.deepEqual(D.previousRange({ from: '2026-11', to: '2026-11' }, records), { from: '2026-10', to: '2026-10' });
    assert.deepEqual(D.previousRange({ from: '2026-09', to: '2026-11' }, records), { from: '2026-06', to: '2026-08' });
    assert.equal(D.previousRange({ from: '2026-06', to: '2026-06' }, records), null);
    assert.equal(D.periodOptions(records)[0].value, '2026-11');
    assert.equal(D.periodOptions(records)[0].label, 'novembre 2026');
});

test('filtros: locataire, ascensores agrupados y "Sans motif"', () => {
    const records = D.prepareRecords([
        rec(), rec({ etage: 'ASC. # 22', locataire: 'Locataire B' }), rec({ etage: 'ASC. # 4', motif: '' })
    ]);
    assert.equal(D.applyFilters(records, { locataire: 'Locataire B' }).length, 1);
    assert.equal(D.applyFilters(records, { etage: D.ELEVATOR_GROUP }).length, 2);
    assert.equal(D.applyFilters(records, { motif: D.NO_MOTIF }).length, 1);
    assert.equal(D.applyFilters(records, { motif: 'Grillée' }).length, 2);
    const options = D.filterOptions(records);
    assert.deepEqual(options.etage, ['7', 'Ascenseurs']);
    assert.deepEqual(options.motif, ['Grillée', D.NO_MOTIF]);
});

test('resumen: ampoules, bons y tournées distintos, pisos', () => {
    const records = D.prepareRecords([
        rec({ quantite: 3 }), rec({ quantite: 1 }),
        rec({ tache: 'Bon de travail', num_tache: '', num_bon: '200000002', etage: '9' }),
        rec({ tache: 'Bon de travail', num_tache: '', num_bon: '200000002', etage: '9' })
    ]);
    assert.deepEqual(D.summary(records), { bulbs: 8, lines: 4, bons: 1, tournees: 1, etages: 2 });
    assert.deepEqual(D.variation(12, 10), { diff: 2, pct: 20 });
    assert.deepEqual(D.variation(3, 0), { diff: 3, pct: null });
});

test('clasificación con "Autres" y serie mensual con meses vacíos', () => {
    const records = D.prepareRecords([
        rec({ id_item: 'A', quantite: 5 }), rec({ id_item: 'B', quantite: 3 }), rec({ id_item: 'C', quantite: 1, date: '2026-09-02' })
    ]);
    const ranking = D.rankBy(records, record => record.id_item);
    assert.deepEqual(ranking.map(row => row.key), ['A', 'B', 'C']);
    assert.deepEqual(D.topWithOthers(ranking, 2, 'Autres').map(row => [row.label, row.value]), [['A', 5], ['B', 3], ['Autres', 1]]);
    assert.deepEqual(D.monthlySeries(records, ['2026-09', '2026-10', '2026-11']).map(item => item.bulbs), [1, 0, 8]);
    assert.deepEqual(D.chartMonths({ from: '2026-11', to: '2026-11' }, records), ['2026-09', '2026-10', '2026-11']);
});

test('media mensual sobre meses completos y avisos de meses incompletos', () => {
    const records = D.prepareRecords([
        rec({ date: '2026-09-15', quantite: 10 }), rec({ date: '2026-10-03', quantite: 20 }), rec({ date: '2026-11-03', quantite: 6 })
    ]);
    const months = ['2026-09', '2026-10', '2026-11'];
    const now = new Date(2026, 10, 20);
    // Septiembre empieza a mitad de mes y noviembre está en curso: solo cuenta octubre
    assert.deepEqual(D.averagePerMonth(records, months, now), { average: 20, months: 1 });
    assert.deepEqual(D.incompleteNotes(records, months, now), [
        'septembre 2026 est incomplet : les données commencent le 15.',
        "novembre 2026 est en cours (données jusqu'au 20)."
    ]);
});

test('el informe abre en el mes anterior si el mes en curso acaba de empezar', () => {
    const records = D.prepareRecords([rec({ date: '2026-11-10' }), rec({ date: '2026-12-02' })]);
    assert.equal(D.defaultPeriod(records, new Date(2026, 11, 3)), '2026-11');
    assert.equal(D.defaultPeriod(records, new Date(2026, 11, 28)), '2026-12');
    assert.equal(D.defaultPeriod(D.prepareRecords([rec({ date: '2026-12-02' })]), new Date(2026, 11, 3)), '2026-12');
    assert.equal(D.defaultPeriod([]), '');
});
