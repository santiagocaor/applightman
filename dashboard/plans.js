// dashboard/plans.js
// « Vue des plans »: lógica sin DOM. Qué pisos tienen plano, qué puntos hay en cada uno, cuántas veces se
// cambió cada punto en la selección del informe y dónde va cada punto con el plano girado como en la app.
import { pointFloor, isPointPlaced, isPointActive, rotateFraction, normalizeRotation, naturalCompare, toDateOnly } from '../js/utils.js';

const code = (value) => String(value ?? '').trim().toUpperCase();

// Pisos con plano, en el orden natural (1, 2, 7, 7A, 10…): [{ id, etage, floor, label }]
export function planFloors(plans) {
    const seen = new Set();
    return (Array.isArray(plans) ? plans : [])
        .map(plan => ({ ...plan, floor: pointFloor(plan.etage) }))
        .filter(plan => plan.id && plan.floor && !seen.has(plan.floor) && seen.add(plan.floor))
        .sort((a, b) => naturalCompare(String(a.etage), String(b.etage)))
        .map(plan => ({ ...plan, label: `Étage ${plan.etage}` }));
}

// Desde cuándo los planos tienen información: los reemplazos anteriores no se muestran en los planos
export const PLANS_SINCE = '2026-12-01';

// Reemplazos hechos en un punto colocado en un plano (activo), desde « since » (AAAA-MM-DD): los que la
// pestaña de planos puede mostrar. Las líneas sin punto, de puntos sin colocar o anteriores a « since »
// quedan fuera. Cada uno lleva planFloor, el piso del plano de su punto.
export function planRecords(records, points, since = '') {
    const floors = new Map();
    (points || [])
        .filter(point => point && point.point && isPointPlaced(point) && isPointActive(point))
        .forEach(point => floors.set(code(point.point), pointFloor(point.etage)));
    return (records || [])
        .filter(record => floors.has(code(record.point)))
        .filter(record => !since || String(toDateOnly(record.date || record.fecha) || '') >= since)
        .map(record => ({ ...record, planFloor: floors.get(code(record.point)) }));
}

// Reemplazos de cada punto en los registros dados (ya filtrados por período y filtros):
// código → { times (líneas), bulbs (ampoules), last (fecha "AAAA-MM-DD" más reciente) }
export function pointStats(records) {
    const stats = new Map();
    (records || []).forEach(record => {
        const key = code(record.point);
        if (!key) return;
        const item = stats.get(key) || { times: 0, bulbs: 0, last: '' };
        item.times += 1;
        item.bulbs += Number(record.quantite) || 0;
        const date = toDateOnly(record.date || record.fecha);
        if (date && date > item.last) item.last = date;
        stats.set(key, item);
    });
    return stats;
}

// Puntos colocados y activos de un piso, con sus reemplazos. Los más cambiados primero.
export function floorPoints(points, etage, stats) {
    const floor = pointFloor(etage);
    if (!floor) return [];
    return (Array.isArray(points) ? points : [])
        .filter(point => point && point.point && pointFloor(point.etage) === floor && isPointPlaced(point) && isPointActive(point))
        .map(point => {
            const item = stats.get(code(point.point));
            return { ...point, times: item ? item.times : 0, bulbs: item ? item.bulbs : 0, last: item ? item.last : '' };
        })
        .sort((a, b) => b.times - a.times || b.bulbs - a.bulbs || naturalCompare(a.point, b.point));
}

// Reemplazos de un punto, del más reciente al más antiguo
export function pointHistory(records, pointCode) {
    const target = code(pointCode);
    if (!target) return [];
    return (records || [])
        .filter(record => code(record.point) === target)
        .sort((a, b) => String(toDateOnly(b.date || b.fecha)).localeCompare(String(toDateOnly(a.date || a.fecha))));
}

// Totales del piso por categoría y, dentro de cada una, por descripción (como « Inventaire par étage »
// en la app): puntos, luces instaladas (Quantité de cada punto), reemplazos y ampoules remplazadas.
// Orden: lo más remplazado primero.
export function floorTotals(list) {
    const catOf = point => String(point.categorie ?? '').trim() || 'Sans catégorie';
    const descOf = point => String(point.description ?? '').trim() || String(point.id_item ?? '').trim() || 'Sans description';
    const lightsOf = point => {
        const n = Number(String(point.quantite ?? '').replace(',', '.'));
        return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const empty = name => ({ name, points: 0, lights: 0, times: 0, bulbs: 0 });
    const add = (row, point) => {
        row.points += 1;
        row.lights += lightsOf(point);
        row.times += point.times || 0;
        row.bulbs += point.bulbs || 0;
    };
    const order = (a, b) => b.times - a.times || b.bulbs - a.bulbs || b.lights - a.lights || naturalCompare(a.name, b.name);
    const total = empty('Total');
    const categories = new Map();
    (list || []).forEach(point => {
        const name = catOf(point);
        if (!categories.has(name)) categories.set(name, { ...empty(name), descriptions: new Map() });
        const category = categories.get(name);
        const desc = descOf(point);
        if (!category.descriptions.has(desc)) category.descriptions.set(desc, empty(desc));
        add(total, point);
        add(category, point);
        add(category.descriptions.get(desc), point);
    });
    return {
        total,
        categories: [...categories.values()]
            .map(category => ({ ...category, descriptions: [...category.descriptions.values()].sort(order) }))
            .sort(order)
    };
}

// Resumen de un piso: puntos con reemplazos, total de puntos y reemplazos
export function floorSummary(list) {
    const replaced = list.filter(point => point.times > 0);
    return {
        total: list.length,
        replaced: replaced.length,
        times: replaced.reduce((sum, point) => sum + point.times, 0),
        bulbs: replaced.reduce((sum, point) => sum + point.bulbs, 0)
    };
}

// Piso que se abre: el del filtro Étage si tiene plano; si no, el que tiene más puntos cambiados
export function defaultFloor(floors, points, stats, etageFilter = '') {
    if (!floors.length) return '';
    const wanted = pointFloor(etageFilter);
    if (wanted && floors.some(plan => plan.floor === wanted)) return wanted;
    let best = floors[0].floor;
    let bestCount = -1;
    floors.forEach(plan => {
        const count = floorSummary(floorPoints(points, plan.etage, stats)).replaced;
        if (count > bestCount) {
            best = plan.floor;
            bestCount = count;
        }
    });
    return best;
}

// Giro del plano que el usuario eligió en la app para ese piso (localStorage « lightman_plan_rotation »)
export function savedRotation(raw, etage) {
    try {
        const all = JSON.parse(raw || '{}');
        return normalizeRotation(all && typeof all === 'object' ? all[pointFloor(etage)] : 0);
    } catch {
        return 0;
    }
}

// Posición de un punto en % del plano ya girado (los puntos guardan x, y en % del plano derecho)
export function markerPosition(point, rotation = 0) {
    const turned = rotateFraction(Number(point.x) / 100, Number(point.y) / 100, rotation);
    return { left: Math.round(turned.u * 10000) / 100, top: Math.round(turned.v * 10000) / 100 };
}
