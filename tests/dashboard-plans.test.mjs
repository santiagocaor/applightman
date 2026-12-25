import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../dashboard/plans.js';

const point = (code, etage, x, y, extra = {}) => ({ point: code, etage, x, y, actif: 'Oui', categorie: 'LED', ...extra });

test('pisos con plano en orden natural, sin repetidos ni sin piso', () => {
    const floors = P.planFloors([
        { id: 'a', etage: '10' }, { id: 'b', etage: '7A' }, { id: 'c', etage: '2' }, { id: 'd', etage: '7a' }, { id: 'e', etage: '' }
    ]);
    assert.deepEqual(floors.map(plan => plan.floor), ['2', '7A', '10']);
    assert.equal(floors[1].label, 'Étage 7A');
    assert.deepEqual(P.planFloors(null), []);
});

test('reemplazos por punto: veces, ampoules y última fecha', () => {
    const stats = P.pointStats([
        { point: '7-z1-1', quantite: 2, date: '2026-10-03' },
        { point: '7-Z1-1', quantite: 1, date: '2026-11-20' },
        { point: '', quantite: 4, date: '2026-11-21' }
    ]);
    assert.deepEqual(stats.get('7-Z1-1'), { times: 2, bulbs: 3, last: '2026-11-20' });
    assert.equal(stats.size, 1);
});

test('puntos de un piso: solo colocados y activos, los más cambiados primero, y su resumen', () => {
    const points = [
        point('7-Z1-1', '7', 10, 20), point('7-Z1-2', '7', 30, 40), point('7-Z1-3', '7', '', ''),
        point('7-Z1-4', '7', 50, 50, { actif: 'Non' }), point('9-Z1-1', '9', 10, 10)
    ];
    const stats = P.pointStats([{ point: '7-Z1-2', quantite: 2, date: '2026-11-01' }]);
    const list = P.floorPoints(points, '7', stats);
    assert.deepEqual(list.map(item => item.point), ['7-Z1-2', '7-Z1-1']);
    assert.equal(list[0].times, 1);
    assert.deepEqual(P.floorSummary(list), { total: 2, replaced: 1, times: 1, bulbs: 2 });
});

test('piso por defecto: el del filtro si tiene plano; si no, el de más puntos cambiados', () => {
    const floors = P.planFloors([{ id: 'a', etage: '7' }, { id: 'b', etage: '9' }]);
    const points = [point('7-Z1-1', '7', 1, 1), point('9-Z1-1', '9', 1, 1), point('9-Z1-2', '9', 2, 2)];
    const stats = P.pointStats([{ point: '9-Z1-1' }, { point: '9-Z1-2' }, { point: '7-Z1-1' }]);
    assert.equal(P.defaultFloor(floors, points, stats), '9');
    assert.equal(P.defaultFloor(floors, points, stats, '7'), '7');
    assert.equal(P.defaultFloor(floors, points, stats, '12'), '9');
    assert.equal(P.defaultFloor([], points, stats), '');
});

test('giro guardado por la app y posición del punto con el plano girado', () => {
    assert.equal(P.savedRotation('{"7A":90}', '7a'), 90);
    assert.equal(P.savedRotation('{"7A":90}', '9'), 0);
    assert.equal(P.savedRotation('no json', '7'), 0);
    assert.deepEqual(P.markerPosition({ x: 10, y: 20 }), { left: 10, top: 20 });
    // Un cuarto de vuelta a la derecha: arriba a la izquierda pasa arriba a la derecha
    assert.deepEqual(P.markerPosition({ x: 10, y: 20 }, 90), { left: 80, top: 10 });
    assert.deepEqual(P.markerPosition({ x: 10, y: 20 }, 180), { left: 90, top: 80 });
});

test('historial de un punto: del más reciente al más antiguo, sin mayúsculas que cuenten', () => {
    const records = [
        { point: '7-z1-1', date: '2026-10-03' }, { point: '7-Z1-1', date: '2026-11-20' }, { point: '7-Z1-2', date: '2026-11-21' }
    ];
    assert.deepEqual(P.pointHistory(records, '7-Z1-1').map(record => record.date), ['2026-11-20', '2026-10-03']);
    assert.deepEqual(P.pointHistory(records, ''), []);
});

test('totales del piso por categoría y descripción, lo más remplazado primero', () => {
    const list = [
        { categorie: 'PL', description: 'PL-C 13W', quantite: '2', times: 1, bulbs: 2 },
        { categorie: 'Flux Compact', description: 'F32T8', quantite: 2, times: 3, bulbs: 6 },
        { categorie: 'Flux Compact', description: 'F17T8', quantite: '4', times: 0, bulbs: 0 },
        { categorie: 'Flux Compact', description: 'F32T8', quantite: '', times: 1, bulbs: 1 },
        { categorie: '', id_item: 'X1', quantite: 1, times: 0, bulbs: 0 }
    ];
    const totals = P.floorTotals(list);
    assert.deepEqual(totals.total, { name: 'Total', points: 5, lights: 9, times: 5, bulbs: 9 });
    assert.deepEqual(totals.categories.map(c => [c.name, c.points, c.lights, c.times, c.bulbs]),
        [['Flux Compact', 3, 6, 4, 7], ['PL', 1, 2, 1, 2], ['Sans catégorie', 1, 1, 0, 0]]);
    assert.deepEqual(totals.categories[0].descriptions.map(d => [d.name, d.points, d.lights, d.times]),
        [['F32T8', 2, 2, 4], ['F17T8', 1, 4, 0]]);
    assert.equal(totals.categories[2].descriptions[0].name, 'X1');
});

test('planRecords: solo los reemplazos en un punto colocado y activo, con el piso de su plano', () => {
    const points = [
        { point: '1-Z1-1', etage: '1', x: 10, y: 10, actif: 'Oui' },
        { point: '1-Z1-2', etage: '1', x: '', y: '', actif: 'Oui' },
        { point: '1-Z1-3', etage: '1', x: 20, y: 20, actif: 'Non' }
    ];
    const records = [{ point: '1-z1-1' }, { point: '1-Z1-2' }, { point: '1-Z1-3' }, { point: '' }, {}];
    const list = P.planRecords(records, points);
    assert.equal(list.length, 1);
    assert.equal(list[0].point, '1-z1-1');
    assert.equal(list[0].planFloor, P.planFloors([{ etage: '1', id: 'a' }])[0].floor);
});

test('planRecords con fecha de inicio: los reemplazos anteriores quedan fuera', () => {
    const points = [{ point: '17-Z1-1', etage: '17', x: 10, y: 10, actif: 'Oui' }];
    const records = [{ point: '17-Z1-1', date: '2026-11-28' }, { point: '17-Z1-1', date: '2026-12-01' }, { point: '17-Z1-1', fecha: '2026-12-15' }];
    assert.deepEqual(P.planRecords(records, points, P.PLANS_SINCE).map(r => r.date || r.fecha), ['2026-12-01', '2026-12-15']);
    assert.equal(P.planRecords(records, points).length, 3);
});
