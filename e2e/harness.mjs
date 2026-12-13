// Banco de pruebas de navegador: la app real en Chromium, servida desde este repositorio, con un
// Apps Script simulado en memoria. Todos los datos son inventados: nunca se usa la hoja real.
import { chromium } from 'playwright';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = path.join(ROOT, 'node_modules');

// Direcciones de Apps Script inventadas (nunca la /exec real)
export const SHEET_A = 'https://script.example/macros/s/FEUILLE-A/exec';
export const SHEET_B = 'https://script.example/macros/s/FEUILLE-B/exec';

export const OPTIONS = {
    opciones: [
        { id: 'LED-01', description: 'Ampoule DEL 10 W', categorie: 'Éclairage Général', prix: 8 },
        { id: 'HAL-01', description: 'Halogène MR16 50 W', categorie: 'Halogène', prix: 5 }
    ],
    etage: ['9', '10'],
    tache: ['Bon de travail', 'Tournée'],
    locataire: ['Locataire A'],
    locataireEtages: {},
    motif: []
};

// ---------- Servidor de archivos del repositorio ----------

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

export async function startServer() {
    const server = http.createServer(async (req, res) => {
        const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
        if (!file.startsWith(ROOT + path.sep)) {
            res.writeHead(403).end();
            return;
        }
        try {
            const body = await readFile(file);
            res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(body);
        } catch {
            res.writeHead(404).end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { url: `http://127.0.0.1:${server.address().port}/index.html`, close: () => new Promise(resolve => server.close(resolve)) };
}

// ---------- Plano de prueba: una imagen PNG blanca con un marco, generada aquí ----------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
const crc32 = (buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
};

export function planPng(width = 1200, height = 800) {
    const rows = [];
    for (let y = 0; y < height; y++) {
        const row = Buffer.alloc(1 + width, 0xff);
        row[0] = 0;
        const border = y < 6 || y >= height - 6;
        for (let x = 0; x < width; x++) if (border || x < 6 || x >= width - 6) row[1 + x] = 0x40;
        rows.push(row);
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8; // 8 bits, escala de grises
    header[9] = 0;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(Buffer.concat(rows))),
        chunk('IEND', Buffer.alloc(0))
    ]);
}

// ---------- Apps Script simulado ----------

// Una hoja: sus registros, notas, puntos y planos, y la lista de peticiones recibidas
export function fakeSheet({ records = [], notes = [], points = [], plans = [], down = false } = {}) {
    return { records, notes, points, plans, down, log: [] };
}

function answer(sheet, body) {
    sheet.log.push(body.action);
    switch (body.action) {
        case 'getData':
            return { status: 'success', options: OPTIONS, records: sheet.records, totalRecords: sheet.records.length, notes: sheet.notes, points: sheet.points };
        case 'addRecordsBatch':
            sheet.records.push(...body.records.map(record => ({ ...record, date: record.fecha })));
            return { status: 'success' };
        case 'syncNotes':
            body.operations.forEach(operation => {
                sheet.notes = sheet.notes.filter(note => note.id !== operation.id);
                if (operation.op === 'save') sheet.notes.push(operation.note);
            });
            return { status: 'success', notes: sheet.notes };
        case 'syncPoints':
            body.operations.forEach(operation => {
                const code = operation.op === 'save' ? operation.point.point : operation.code;
                sheet.points = sheet.points.filter(point => point.point !== code);
                if (operation.op === 'save') sheet.points.push(operation.point);
            });
            return { status: 'success', points: sheet.points };
        case 'getPlans':
            // La lista no lleva el archivo: data: undefined no se envía en el JSON
            return { status: 'success', plans: sheet.plans.map(plan => ({ ...plan, data: undefined })) };
        case 'getPlan': {
            const plan = sheet.plans.find(item => item.id === body.fileId);
            return plan ? { status: 'success', plan } : { status: 'error', message: 'Plan introuvable' };
        }
        default:
            return { status: 'error', message: `Action inconnue : ${body.action}` };
    }
}

// Plano de un piso para fakeSheet({ plans })
export function imagePlan(etage) {
    return { etage, id: `plan-${etage}`, name: `Étage ${etage}.png`, mimeType: 'image/png', updated: '2026-12-01T00:00:00.000Z', data: planPng().toString('base64') };
}

// ---------- La app en el navegador ----------

const CDN = [
    ['chart.js@', 'chart.js/dist/chart.umd.min.js'],
    ['chartjs-plugin-datalabels', 'chartjs-plugin-datalabels/dist/chartjs-plugin-datalabels.min.js']
];

/**
 * Abre la app. seed: datos iniciales de localStorage (objetos se guardan en JSON).
 * sheets: { url: fakeSheet() }. Las demás peticiones externas (fuentes, CDN) se cortan.
 */
export async function openApp(browser, appUrl, { seed = {}, sheets = {}, viewport = { width: 1280, height: 900 } } = {}) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', timezoneId: 'America/Toronto', locale: 'fr-CA' });
    await context.addInitScript((data) => {
        // Solo al abrir la primera vez: al recargar, la app encuentra lo que dejó
        if (!sessionStorage.getItem('e2e_seeded')) {
            Object.entries(data).forEach(([key, value]) => localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value)));
            sessionStorage.setItem('e2e_seeded', '1');
        }
        // Almacenamiento lleno a pedido: toda escritura en localStorage falla como en el teléfono
        window.e2eStorageFull = (on) => sessionStorage.setItem('e2e_full', on ? '1' : '');
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (this === localStorage && sessionStorage.getItem('e2e_full') === '1') throw new DOMException('Quota dépassé', 'QuotaExceededError');
            return setItem.call(this, key, value);
        };
    }, seed);
    await context.route('**/*', async (route) => {
        const request = route.request();
        const url = request.url();
        const cdn = CDN.find(([marker]) => url.includes(marker));
        if (cdn) return route.fulfill({ path: path.join(MODULES, cdn[1]), contentType: 'text/javascript' });
        const sheetUrl = Object.keys(sheets).find(key => url.startsWith(key));
        if (sheetUrl) {
            const sheet = sheets[sheetUrl];
            if (sheet.down) return route.abort('internetdisconnected');
            const body = request.method() === 'GET'
                ? { action: new URL(url).searchParams.get('action') }
                : JSON.parse(request.postData() || '{}');
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer(sheet, body)), headers: { 'access-control-allow-origin': '*' } });
        }
        return url.startsWith(new URL(appUrl).origin) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(appUrl);
    await page.waitForFunction(() => document.readyState === 'complete');
    await page.waitForTimeout(800);
    return { context, page, errors, close: () => context.close() };
}

export function launchBrowser() {
    return chromium.launch();
}

// ---------- Acciones y lecturas en la pantalla ----------

export async function goTo(page, view) {
    await page.$eval(`.nav-item[data-target="${view}"]`, element => element.click());
    await page.waitForTimeout(300);
}

export async function openCard(page, id) {
    const collapsed = await page.$eval(`#${id}`, element => element.classList.contains('collapsed'));
    if (collapsed) await page.$eval(`#${id} .acc-toggle`, element => element.click());
    await page.waitForTimeout(300);
}

// Acepta los avisos de confirmación que aparezcan (número de tournée, posible duplicado…)
export async function acceptConfirms(page, max = 4) {
    const accepted = [];
    for (let i = 0; i < max; i++) {
        await page.waitForTimeout(350);
        const button = await page.$('#custom-confirm .btn-confirm');
        if (!button) break;
        accepted.push(await page.$eval('#custom-confirm-text', element => element.textContent));
        await button.click();
    }
    return accepted;
}

// Saisie: un reemplazo de una Ampoule DEL en una tournée
export async function submitRecord(page, { etage = '9', zone = 'Z1', num = '01', quantite = '2' } = {}) {
    await goTo(page, 'view-registro');
    await page.selectOption('#tache', 'Tournée');
    await page.fill('#num_tache', '119700001');
    await page.selectOption('#etage', etage);
    await page.fill('#zone', zone);
    await page.fill('#num_point', num);
    await page.selectOption('#categorie', 'Éclairage Général');
    await page.selectOption('#description', 'Ampoule DEL 10 W');
    await page.fill('#quantite', quantite);
    await page.click('#record-form button[type="submit"]');
    await acceptConfirms(page);
    await page.waitForTimeout(600);
}

export async function formValues(page) {
    return page.evaluate(() => ({
        tournee: document.getElementById('num_tache').value,
        zone: document.getElementById('zone').value,
        num: document.getElementById('num_point').value,
        description: document.getElementById('description').value
    }));
}

// Points › Nouveau point
export async function submitNewPoint(page, { etage = '9', zone = 'Z3', num = '07', emplacement = 'Couloir' } = {}) {
    await goTo(page, 'view-points');
    if (await page.$eval('#point-form-card', element => element.classList.contains('hidden-field'))) {
        await page.$eval('#pt-add-btn', element => element.click());
        await page.waitForTimeout(300);
    }
    await page.selectOption('#pt-etage', etage);
    await page.fill('#pt-zone', zone);
    await page.fill('#pt-num', num);
    await page.fill('#pt-emplacement', emplacement);
    await page.$eval('#point-form', form => form.requestSubmit());
    await page.waitForTimeout(600);
}

export async function toastText(page) {
    return page.$eval('#custom-toast', element => element.innerText.replace(/\s+/g, ' ').trim()).catch(() => '');
}

// Lo que el teléfono guardó (todas las claves que contienen el nombre, de cualquier hoja)
export async function stored(page, name) {
    return page.evaluate((key) => Object.keys(localStorage)
        .filter(item => item === key || item.startsWith(`${key}::`))
        .flatMap(item => {
            const value = JSON.parse(localStorage.getItem(item));
            return Array.isArray(value) ? value : [value];
        }), name);
}

// Espera hasta que se cumpla una condición en Node (p. ej. que la hoja reciba algo)
export async function until(condition, { timeout = 5000, step = 100 } = {}) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        if (await condition()) return true;
        await new Promise(resolve => setTimeout(resolve, step));
    }
    return false;
}
