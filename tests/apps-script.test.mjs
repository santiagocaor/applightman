// Ejecuta apps-script/google_script.js contra una hoja simulada, sin tocar Google
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../apps-script/google_script.js', import.meta.url), 'utf8');

class FakeSheet {
    constructor(name, rows = []) {
        this.name = name;
        this.rows = rows;
        this.writes = [];
        this.formats = {};
    }
    getName() { return this.name; }
    getLastRow() { return this.rows.length; }
    getLastColumn() { return this.rows.reduce((max, row) => Math.max(max, row.length), 0); }
    appendRow(row) { this.rows.push([...row]); }
    deleteRow(index) { this.rows.splice(index - 1, 1); }
    insertColumnAfter() {}
    getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
    getRange(row, col, numRows = 1, numCols = 1) {
        const sheet = this;
        return {
            getFormula() {
                const value = (sheet.rows[row - 1] || [])[col - 1];
                return typeof value === 'string' && value.startsWith('=') ? value : '';
            },
            // Como "pegar solo fórmula": las referencias relativas a la fila (H2 → H3) se desplazan
            copyTo(target, pasteType) {
                const formula = this.getFormula();
                sheet.writes.push({ col: target.col, numCols: 1, pasteType });
                for (let r = 0; r < target.numRows; r++) {
                    const targetRow = target.row + r;
                    sheet.rows[targetRow - 1] = sheet.rows[targetRow - 1] || [];
                    sheet.rows[targetRow - 1][target.col - 1] = formula.replace(/([A-Z])(\d+)(?![\d\]])/g, (m, letter) => `${letter}${targetRow}`);
                }
            },
            row,
            col,
            numRows,
            setNumberFormat(format) {
                for (let r = 0; r < numRows; r++) {
                    for (let c = 0; c < numCols; c++) sheet.formats[`${row + r},${col + c}`] = format;
                }
                return this;
            },
            getValues() {
                return Array.from({ length: numRows }, (_, r) =>
                    Array.from({ length: numCols }, (_, c) => (sheet.rows[row - 1 + r] || [])[col - 1 + c] ?? ''));
            },
            setValues(values) {
                sheet.writes.push({ col, numCols });
                values.forEach((line, r) => {
                    sheet.rows[row - 1 + r] = sheet.rows[row - 1 + r] || [];
                    line.forEach((value, c) => { sheet.rows[row - 1 + r][col - 1 + c] = value; });
                });
            },
            setValue(value) {
                sheet.writes.push({ col, numCols: 1 });
                sheet.rows[row - 1] = sheet.rows[row - 1] || [];
                sheet.rows[row - 1][col - 1] = value;
            }
        };
    }
}

const HEADERS = ['Date', 'Type de tâche', 'Tournée', 'Bon de travail', 'Soumission', 'Locataire', 'Étage', 'Catégorie', 'Description', 'Quantité', 'Id', 'Prix', 'Note', 'UUID'];
const col = (name) => HEADERS.indexOf(name);
const row = (uuid, prix = '=VLOOKUP(K2)') => ['2026-08-01', 'Tournée', '1', '', '', 'L', 3, 'Cat', 'Desc', 2, 'A1', prix, 'n', uuid];

function setup(records = [], token = null, timeZone = 'America/Toronto') {
    const sheets = {
        Registros: new FakeSheet('Registros', [HEADERS, ...records]),
        Opciones: new FakeSheet('Opciones', [['Id', 'Description', 'Catégorie', 'Prix', 'Stock'], ['A1', 'Desc', 'Cat', 5, 10]]),
        'Étages': new FakeSheet('Étages', [['Étages'], [1]]),
        'Tâches': new FakeSheet('Tâches', [['Tâches'], ['Tournée']]),
        Locataire: new FakeSheet('Locataire', [['Locataire'], ['L']])
    };
    const lock = {
        taken: 0,
        released: 0,
        held: false,
        waitLock() { this.taken += 1; this.held = true; },
        tryLock() { this.taken += 1; this.held = true; return true; },
        hasLock() { return this.held; },
        releaseLock() { this.released += 1; this.held = false; }
    };
    let generated = 0;
    const props = {};
    // Drive simulado: carpeta Lightman › Plans con los archivos de drive.files
    const drive = { files: [] };
    const fileOf = (f) => ({
        getName: () => f.name, getId: () => f.id, getMimeType: () => f.mimeType, isTrashed: () => false,
        getLastUpdated: () => new Date('2026-12-05T12:00:00Z'), getBlob: () => ({ getBytes: () => [...Buffer.from(f.content || '')] })
    });
    const iterator = (items) => { let i = 0; return { hasNext: () => i < items.length, next: () => items[i++] }; };
    const plansFolder = { getFiles: () => iterator(drive.files.map(fileOf)) };
    const DriveApp = {
        getFoldersByName: (name) => iterator(name === 'Lightman' ? [{ getFoldersByName: (n) => iterator(n === 'Plans' ? [plansFolder] : []) }] : []),
        getFolderById: () => plansFolder,
        getFileById: (id) => fileOf(drive.files.find(f => f.id === id))
    };
    const context = vm.createContext({
        DriveApp,
        SpreadsheetApp: {
            CopyPasteType: { PASTE_FORMULA: 'PASTE_FORMULA' },
            flush() {},
            getActiveSpreadsheet: () => ({
                getSpreadsheetTimeZone: () => timeZone,
                getSheetByName: (name) => sheets[name] || null,
                getSheets: () => Object.values(sheets),
                insertSheet: (name) => (sheets[name] = new FakeSheet(name))
            })
        },
        // token: texto (solo API_TOKEN) u objeto con varias propiedades ({ API_TOKEN, READ_TOKEN })
        PropertiesService: {
            getScriptProperties: () => ({
                getProperty: (key) => (key in props ? props[key] : (token && typeof token === 'object' ? token[key] ?? null : (key === 'API_TOKEN' ? token : null))),
                setProperty: (key, value) => { props[key] = String(value); },
                deleteProperty: (key) => { delete props[key]; }
            })
        },
        LockService: { getScriptLock: () => lock },
        Utilities: {
            getUuid: () => `gen-${++generated}`,
            // Igual que Apps Script para el formato 'yyyy-MM-dd': el día en la zona indicada
            base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
            formatDate: (date, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
        },
        ContentService: {
            MimeType: { JSON: 'json' },
            createTextOutput: (text) => ({ text, setMimeType() { return this; } })
        },
        Logger: { log() {} }
    });
    vm.runInContext(code, context);
    return {
        sheets,
        lock,
        drive,
        props,
        post: (body) => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(body) } }).text),
        get: (action = 'getData') => JSON.parse(context.doGet({ parameter: { action } }).text)
    };
}

test('agregar escribe la fila, evita duplicados y usa el bloqueo', () => {
    const s = setup();
    const record = { uuid: 'u1', fecha: '2026-08-01', id_item: 'A1', description: 'D', categorie: 'C', quantite: 2, etage: '3', tache: 'Tournée' };
    assert.equal(s.post({ action: 'addRecordsBatch', records: [record] }).status, 'success');
    assert.equal(s.post({ action: 'addRecordsBatch', records: [record] }).status, 'success');
    assert.equal(s.sheets.Registros.rows.length, 2);
    assert.equal(s.lock.taken, 2);
    assert.equal(s.lock.released, 2);
});

test('editar cambia las columnas de la app y no toca Prix ni fórmulas', () => {
    const s = setup([row('u1')]);
    const result = s.post({ action: 'editRecord', uuid: 'u1', record: { fecha: '2026-09-02', quantite: 5, etage: '7', note: '' } });
    assert.equal(result.status, 'success');
    const line = s.sheets.Registros.rows[1];
    assert.equal(line[col('Prix')], '=VLOOKUP(K2)');
    assert.equal(line[col('Date')], '2026-09-02');
    assert.equal(line[col('Quantité')], 5);
    assert.equal(line[col('Note')], '');
    assert.equal(line[col('UUID')], 'u1');
    assert.ok(!s.sheets.Registros.writes.some(w => w.col === col('Prix') + 1));
});

test('agregar guarda el precio del registro', () => {
    const s = setup();
    const record = { uuid: 'u1', fecha: '2026-08-01', id_item: 'A1', quantite: 1, prix: 4.5 };
    s.post({ action: 'addRecordsBatch', records: [record] });
    assert.equal(s.sheets.Registros.rows[1][col('Prix')], 4.5);
});

test('agregar crea la columna Prix si la hoja no la tiene', () => {
    const s = setup();
    s.sheets.Registros.rows = [HEADERS.filter(h => h !== 'Prix')];
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u1', quantite: 1, prix: 7 }] });
    const headers = s.sheets.Registros.rows[0];
    assert.equal(headers.at(-1), 'Prix');
    assert.equal(s.sheets.Registros.rows[1][headers.indexOf('Prix')], 7);
});

test('agregar no rompe una columna Prix con ARRAYFORMULA', () => {
    const s = setup([row('u1', '=ARRAYFORMULA(VLOOKUP(K2:K))')]);
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u2', quantite: 1, prix: 7 }] });
    assert.equal(s.sheets.Registros.rows[2][col('Prix')], '');
});

test('editar guarda el precio nuevo si la celda no tiene fórmula', () => {
    const s = setup([row('u1', 3)]);
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 1, prix: 9 } });
    assert.equal(s.sheets.Registros.rows[1][col('Prix')], 9);
});

test('editar sin precio conserva el que había', () => {
    const s = setup([row('u1', 3)]);
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 1, prix: '' } });
    assert.equal(s.sheets.Registros.rows[1][col('Prix')], 3);
});

test('editar con precio nunca reemplaza una fórmula', () => {
    const s = setup([row('u1')]);
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 1, prix: 9 } });
    assert.equal(s.sheets.Registros.rows[1][col('Prix')], '=VLOOKUP(K2)');
});

test('un UUID inexistente da error y libera el bloqueo', () => {
    const s = setup([row('u1')]);
    assert.equal(s.post({ action: 'editRecord', uuid: 'x', record: {} }).status, 'error');
    assert.equal(s.post({ action: 'deleteRecord', uuid: 'x' }).status, 'error');
    assert.equal(s.lock.held, false);
    assert.equal(s.sheets.Registros.rows.length, 2);
});

test('borrar elimina solo la fila indicada', () => {
    const s = setup([row('u1'), row('u2')]);
    assert.equal(s.post({ action: 'deleteRecord', uuid: 'u1' }).status, 'success');
    assert.deepEqual(s.sheets.Registros.rows.slice(1).map(r => r[col('UUID')]), ['u2']);
});

test('una acción desconocida responde con un error legible', () => {
    const s = setup();
    assert.equal(s.post({ action: 'nada' }).status, 'error');
    assert.equal(s.get('nada').status, 'error');
});

test('leer datos sin token devuelve registros recientes primero y el total', () => {
    const s = setup([row('u1'), row('u2')]);
    const result = s.get();
    assert.equal(result.status, 'success');
    assert.equal(result.totalRecords, 2);
    assert.equal(result.records[0].uuid, 'u2');
    assert.equal(result.options.opciones[0].id, 'A1');
});

test('leer no escribe nada si todas las filas tienen UUID', () => {
    const s = setup([row('u1')]);
    s.get();
    assert.equal(s.sheets.Registros.writes.length, 0);
});

test('los UUID que faltan se escriben solo en su columna', () => {
    const s = setup([row(''), row('u2')]);
    const result = s.get();
    assert.ok(result.records.some(r => r.uuid === 'gen-1'));
    assert.equal(s.sheets.Registros.rows[1][col('Prix')], '=VLOOKUP(K2)');
    assert.ok(s.sheets.Registros.writes.every(w => w.col === col('UUID') + 1 && w.numCols === 1));
    assert.equal(s.lock.held, false);
});

test('por encima del límite se avisa del total real', () => {
    const many = Array.from({ length: 5003 }, (_, i) => row(`u${i}`, 1));
    const result = setup(many).get();
    assert.equal(result.records.length, 5000);
    assert.equal(result.totalRecords, 5003);
    assert.equal(result.records[0].uuid, 'u5002');
});

test('con token configurado se rechaza todo lo que no lo trae', () => {
    const s = setup([row('u1')], 'secreto');
    assert.equal(s.get().status, 'error');
    assert.equal(s.post({ action: 'getData' }).status, 'error');
    assert.equal(s.post({ action: 'getData', token: 'malo' }).status, 'error');
    assert.equal(s.post({ action: 'deleteRecord', uuid: 'u1' }).status, 'error');
    assert.equal(s.sheets.Registros.rows.length, 2);
});

test('con el token correcto se puede leer y escribir', () => {
    const s = setup([row('u1')], 'secreto');
    assert.equal(s.post({ action: 'getData', token: 'secreto' }).status, 'success');
    assert.equal(s.post({ action: 'deleteRecord', uuid: 'u1', token: 'secreto' }).status, 'success');
    assert.equal(s.sheets.Registros.rows.length, 1);
});

test('getData ya no envía el inventario que la app no usa', () => {
    const s = setup([row('u1')]);
    const result = s.get();
    assert.equal(result.status, 'success');
    assert.equal(result.options.inventory, undefined);
    assert.equal(result.options.opciones.length, 1);
});

function backupContext(existing = []) {
    const files = existing.map(([name, created]) => ({ name, created, trashed: false }));
    const wrap = (file) => ({
        getName: () => file.name,
        getDateCreated: () => ({ getTime: () => file.created }),
        setTrashed: (value) => { file.trashed = value; }
    });
    const folder = {
        getFiles: () => {
            let index = 0;
            const visible = files.filter(file => !file.trashed);
            return { hasNext: () => index < visible.length, next: () => wrap(visible[index++]) };
        }
    };
    let clock = 1000;
    const context = vm.createContext({
        SpreadsheetApp: { getActiveSpreadsheet: () => ({ getName: () => 'Lightman', getId: () => 'sheet-id' }) },
        DriveApp: {
            getFoldersByName: () => ({ hasNext: () => true, next: () => folder }),
            getFileById: () => ({
                makeCopy: (name) => { files.push({ name, created: (clock += 1), trashed: false }); }
            })
        },
        Utilities: { formatDate: () => '2026-11-09 03-00' },
        Session: { getScriptTimeZone: () => 'America/Toronto' }
    });
    vm.runInContext(code, context);
    return { files, run: () => context.backupSpreadsheet(), context };
}

test('backupsToTrash deja las copias más recientes y no falla con pocas', () => {
    const { context } = backupContext();
    const items = [{ created: 1 }, { created: 5 }, { created: 3 }];
    assert.deepEqual(JSON.parse(JSON.stringify(context.backupsToTrash(items, 2))), [{ created: 1 }]);
    assert.deepEqual(JSON.parse(JSON.stringify(context.backupsToTrash(items, 8))), []);
});

test('la copia semanal crea una copia nueva y manda a la papelera solo las más antiguas propias', () => {
    const old = Array.from({ length: 8 }, (_, i) => [`Lightman - copie 2026-0${i + 1}`, i + 1]);
    const { files, run } = backupContext([...old, ['Otro archivo.pdf', 0]]);
    run();
    const trashed = files.filter(file => file.trashed).map(file => file.name);
    assert.deepEqual(trashed, ['Lightman - copie 2026-01']);
    assert.ok(files.some(file => file.name === 'Lightman - copie 2026-11-09 03-00'));
    assert.equal(files.find(file => file.name === 'Otro archivo.pdf').trashed, false);
});

test('las celdas de fecha se envían como AAAA-MM-DD en la zona horaria de la hoja', () => {
    const dated = (uuid, date) => { const r = row(uuid); r[col('Date')] = date; return r; };
    // Medianoche del 1 de octubre en la zona de cada hoja
    const montreal = setup([dated('u1', new Date('2026-10-01T04:00:00Z')), dated('u2', '2026-10-02')]);
    assert.deepEqual(montreal.get().records.map(r => r.date), ['2026-10-02', '2026-10-01']);
    const paris = setup([dated('u1', new Date('2026-09-30T22:00:00Z'))], null, 'Europe/Paris');
    assert.equal(paris.get().records[0].date, '2026-10-01');
});

test('syncNotes crea la pestaña Notes, guarda, actualiza y borra notas', () => {
    const s = setup();
    const note = { id: 'n1', text: 'Changer le ballast', color: 'note-yellow', completed: false, timestamp: '2026-11-13T02:00:00.000Z' };
    let result = s.post({ action: 'syncNotes', operations: [{ op: 'save', id: 'n1', note }, { op: 'save', id: 'n2', note: { ...note, id: 'n2', text: 'Autre' } }] });
    assert.equal(result.status, 'success');
    assert.deepEqual(s.sheets.Notes.rows[0], ['Id', 'Texte', 'Couleur', 'Terminée', 'Créée le']);
    assert.equal(s.sheets.Notes.rows.length, 3);
    assert.deepEqual(result.notes.map(n => n.id), ['n1', 'n2']);

    result = s.post({ action: 'syncNotes', operations: [{ op: 'save', id: 'n1', note: { ...note, completed: true } }, { op: 'delete', id: 'n2' }] });
    assert.equal(s.sheets.Notes.rows.length, 2);
    assert.equal(result.notes[0].completed, true);
    assert.equal(result.notes[0].text, 'Changer le ballast');
    assert.equal(s.lock.released, s.lock.taken);
});

test('las notas llegan con getData y una nota que empieza por "-" no se guarda como fórmula', () => {
    const s = setup();
    assert.deepEqual(s.get().notes, []);
    s.post({ action: 'syncNotes', operations: [{ op: 'save', id: 'n1', note: { id: 'n1', text: '- acheter 10 F32T8', completed: false } }] });
    assert.equal(s.sheets.Notes.rows[1][1], "'- acheter 10 F32T8");
    assert.equal(s.get().notes.length, 1);
});

test('syncNotes no toca las columnas que la app no conoce', () => {
    const s = setup();
    s.sheets.Notes = new (s.sheets.Registros.constructor)('Notes', [['Id', 'Texte', 'Couleur', 'Terminée', 'Créée le', 'Responsable'], ['n1', 'Vieux', 'note-blue', false, 'x', 'Michel']]);
    s.post({ action: 'syncNotes', operations: [{ op: 'save', id: 'n1', note: { id: 'n1', text: 'Nouveau', completed: true } }] });
    assert.deepEqual(s.sheets.Notes.rows[1].slice(1), ['Nouveau', 'note-blue', true, '', 'Michel']);
});

// La hoja real tiene "Cout" = precio × cantidad, calculado fila por fila con una fórmula
const COUT_HEADERS = HEADERS.map(h => (h === 'Prix' ? 'Cout' : h));
const coutFormula = (r) => `=XLOOKUP(I${r}, Opciones[Description], Opciones[Prix])*J${r}`;
const COUT_FORMULA = coutFormula(2);

function setupCout(cout) {
    const s = setup();
    s.sheets.Registros.rows = [COUT_HEADERS, row('u1', cout)];
    return s;
}

test('agregar en "Cout" con fórmula la copia como "pegar fórmula" y no escribe el precio unitario', () => {
    const s = setupCout(COUT_FORMULA);
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u2', quantite: 3, prix: 6.25 }, { uuid: 'u3', quantite: 1, prix: 4 }] });
    assert.equal(s.sheets.Registros.rows[2][col('Prix')], coutFormula(3));
    assert.equal(s.sheets.Registros.rows[3][col('Prix')], coutFormula(4));
    assert.ok(s.sheets.Registros.writes.some(w => w.pasteType === 'PASTE_FORMULA'));
});

test('agregar en "Cout" sin fórmula escribe el costo de la línea', () => {
    const s = setupCout(12.5);
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u2', quantite: 3, prix: 6.25 }] });
    assert.equal(s.sheets.Registros.rows[2][col('Prix')], 18.75);
});

test('agregar en "Cout" sin precio conocido deja la celda vacía', () => {
    const s = setupCout(12.5);
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u2', quantite: 3, prix: '' }] });
    assert.equal(s.sheets.Registros.rows[2][col('Prix')], '');
});

test('leer "Cout" devuelve el precio de una unidad', () => {
    const s = setupCout('$12.50');
    assert.equal(s.get().records[0].prix, 6.25);
});

test('editar "Cout" sin fórmula guarda el costo con la cantidad nueva', () => {
    const s = setupCout(12.5);
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 4, prix: 6.25 } });
    assert.equal(s.sheets.Registros.rows[1][col('Prix')], 25);
});

test('editar "Cout" nunca reemplaza su fórmula', () => {
    const s = setupCout(COUT_FORMULA);
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 4, prix: 6.25 } });
    assert.equal(s.sheets.Registros.rows[1][col('Prix')], COUT_FORMULA);
});

test('leer datos envía los pisos de cada locataire (columna Étages)', () => {
    const s = setup();
    s.sheets.Locataire.rows = [['Locataire', 'Étages'], ['Locataire A', '2, 3; SS1'], ['Gestion', 'Tous'], ['Locataire C', 18], ['Locataire D', '']];
    const { options } = s.get();
    assert.deepEqual(options.locataire, ['Locataire A', 'Gestion', 'Locataire C', 'Locataire D']);
    assert.deepEqual(options.locataireEtages, { 'Locataire A': ['2', '3', 'SS1'], 'Locataire C': ['18'] });
});

test('sin columna Étages no se envía ningún piso por locataire', () => {
    const s = setup();
    assert.deepEqual(s.get().options.locataireEtages, {});
});

const MOTIF_HEADERS = [...HEADERS, 'Motif', 'Produit retiré'];
const mcol = (name) => MOTIF_HEADERS.indexOf(name);

function setupMotifs() {
    const s = setup();
    s.sheets.Registros.rows = [MOTIF_HEADERS, [...row('u1', 3), 'Grillée', '']];
    s.sheets.Motifs = new FakeSheet('Motifs', [['Motif', 'Produit retiré'], ['Grillée', 'Non'], ['Conversion LED', 'Oui'], ['', 'Oui']]);
    return s;
}

test('leer datos envía los motivos de la hoja Motifs y el motivo de cada registro', () => {
    const s = setupMotifs();
    const data = s.get();
    assert.deepEqual(data.options.motif, [{ motif: 'Grillée', retire: false }, { motif: 'Conversion LED', retire: true }]);
    assert.equal(data.records[0].motif, 'Grillée');
    assert.equal(data.records[0].produit_retire, '');
});

test('sin hoja Motifs la lista de motivos llega vacía', () => {
    assert.deepEqual(setup().get().options.motif, []);
});

test('agregar guarda el motivo y el producto retirado en sus columnas', () => {
    const s = setupMotifs();
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u2', quantite: 18, motif: 'Conversion LED', produit_retire: 'LED A19 15W' }] });
    const added = s.sheets.Registros.rows[2];
    assert.equal(added[mcol('Motif')], 'Conversion LED');
    assert.equal(added[mcol('Produit retiré')], 'LED A19 15W');
});

test('editar cambia el motivo, pero una app que no lo envía no lo borra', () => {
    const s = setupMotifs();
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 1 } });
    assert.equal(s.sheets.Registros.rows[1][mcol('Motif')], 'Grillée');
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 1, motif: 'Conversion LED', produit_retire: 'F32T8' } });
    assert.equal(s.sheets.Registros.rows[1][mcol('Motif')], 'Conversion LED');
    assert.equal(s.sheets.Registros.rows[1][mcol('Produit retiré')], 'F32T8');
});

test('el token de lectura solo consulta: sin escrituras, sin notas y sin precios', () => {
    const s = setup([row('u1', 3), row('', 4)], { API_TOKEN: 'total', READ_TOKEN: 'lecture' });
    s.sheets.Notes = new FakeSheet('Notes', [['Id', 'Texte', 'Couleur', 'Terminée', 'Créée le'], ['n1', 'Privé', 'note-blue', false, '2026-12-01']]);
    const data = s.post({ action: 'getData', token: 'lecture' });
    assert.equal(data.status, 'success');
    assert.equal(data.readOnly, true);
    assert.equal(data.records.length, 2);
    assert.ok(data.records.every(record => record.prix === ''));
    assert.equal(data.notes, undefined);
    assert.ok(data.options.opciones.every(item => item.prix === undefined));
    // La fila sin UUID no se completa con el token de lectura
    assert.equal(s.sheets.Registros.rows[2][col('UUID')], '');
    for (const action of ['addRecordsBatch', 'editRecord', 'deleteRecord', 'syncNotes']) {
        const result = s.post({ action, token: 'lecture', uuid: 'u1', records: [], record: {}, operations: [] });
        assert.equal(result.status, 'error', action);
        assert.match(result.message, /seulement de consulter/);
    }
    assert.equal(s.sheets.Registros.rows.length, 3);
});

test('el token completo sigue leyendo todo y escribiendo; un token desconocido se rechaza', () => {
    const s = setup([row('u1', 3)], { API_TOKEN: 'total', READ_TOKEN: 'lecture' });
    const data = s.post({ action: 'getData', token: 'total' });
    assert.equal(data.readOnly, undefined);
    assert.ok(Array.isArray(data.notes));
    assert.equal(s.post({ action: 'deleteRecord', uuid: 'u1', token: 'total' }).status, 'success');
    assert.match(s.post({ action: 'getData', token: 'autre' }).message, /invalide/);
});

const POINT_HEADERS = [...HEADERS, 'Zone', 'N° point', 'Point'];
const pcol = (name) => POINT_HEADERS.indexOf(name);

test('las columnas Zone, N° point y Point se crean al final si faltan', () => {
    const s = setup([row('u1')]);
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u2', quantite: 1 }] });
    assert.deepEqual(s.sheets.Registros.rows[0], POINT_HEADERS);
});

test('agregar guarda la zona, el número como texto y el código del punto', () => {
    const s = setup();
    s.sheets.Registros.rows = [POINT_HEADERS];
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u1', quantite: 2, etage: '10', zone: 'Z24', num_point: '05', point: '10-Z24-05' }] });
    const added = s.sheets.Registros.rows[1];
    assert.equal(added[pcol('Zone')], 'Z24');
    assert.equal(added[pcol('N° point')], '05');
    // No se cambia el formato: en una columna con tipo de tabla esa operación falla
    assert.deepEqual(s.sheets.Registros.formats, {});
    assert.equal(added[pcol('Point')], '10-Z24-05');
});

test('leer datos envía la ubicación de cada registro', () => {
    const s = setup();
    s.sheets.Registros.rows = [POINT_HEADERS, [...row('u1', 3), 'Z24', '05', '10-Z24-05'], [...row('u2', 3), '', '', '']];
    const [newest, oldest] = s.get().records;
    assert.deepEqual([oldest.zone, oldest.num_point, oldest.point], ['Z24', '05', '10-Z24-05']);
    assert.deepEqual([newest.zone, newest.num_point, newest.point], ['', '', '']);
});

test('editar cambia la ubicación, pero una app que no la envía no la borra', () => {
    const s = setup();
    s.sheets.Registros.rows = [POINT_HEADERS, [...row('u1', 3), 'Z24', '05', '3-Z24-05']];
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 1 } });
    assert.equal(s.sheets.Registros.rows[1][pcol('Point')], '3-Z24-05');
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 1, zone: 'Z10', num_point: '07', point: '3-Z10-07' } });
    assert.deepEqual(s.sheets.Registros.rows[1].slice(pcol('Zone')), ['Z10', '07', '3-Z10-07']);
    assert.deepEqual(s.sheets.Registros.formats, {});
});

const POINTS_SHEET_HEADERS = ['Point', 'Étage', 'Zone', 'N° point', 'Emplacement', 'Catégorie', 'Id', 'Description', 'Quantité', 'Actif', 'X', 'Y', 'Note'];
const RET_HEADERS = [...HEADERS, 'Motif', 'Produit retiré', 'Zone', 'N° point', 'Point'];
const pointRecord = (over = {}) => ({ uuid: `u${Math.random()}`, fecha: '2026-12-03', etage: '10', categorie: 'Flux Compact', id_item: 'FC-24', description: 'F32T8', quantite: 3, zone: 'Z25', num_point: '10', point: '10-Z25-10', ...over });

function setupPoints(pointsRows = [POINTS_SHEET_HEADERS, Array(13).fill('')], token = null) {
    const s = setup([], token);
    s.sheets.Registros.rows = [RET_HEADERS];
    s.sheets.Points = new FakeSheet('Points', pointsRows);
    return s;
}

test('un punto nuevo en Registros se agrega a Points, en la primera fila libre de la tabla', () => {
    const s = setupPoints();
    s.post({ action: 'addRecordsBatch', records: [pointRecord()] });
    const rows = s.sheets.Points.rows;
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[1], ['10-Z25-10', '10', 'Z25', '10', '', 'Flux Compact', 'FC-24', 'F32T8', 3, 'Oui', '', '', '']);
    assert.deepEqual(s.sheets.Points.formats, {});
});

test('un punto que ya está en Points no se repite ni se modifica', () => {
    const corrected = ['10-Z25-10', '10', 'Z25', '10', 'Pasillo norte', 'Flux Compact', 'FC-24', 'F32T8', 4, 'Oui', '', '', 'corregido'];
    const s = setupPoints([POINTS_SHEET_HEADERS, corrected]);
    s.post({ action: 'addRecordsBatch', records: [pointRecord(), pointRecord({ quantite: 1 })] });
    assert.deepEqual(s.sheets.Points.rows, [POINTS_SHEET_HEADERS, corrected]);
});

test('los registros sin punto no agregan nada y varios puntos nuevos se agregan una vez cada uno', () => {
    const s = setupPoints();
    s.post({ action: 'addRecordsBatch', records: [
        pointRecord({ zone: '', num_point: '', point: '' }),
        pointRecord({ uuid: 'a' }), pointRecord({ uuid: 'b' }),
        pointRecord({ uuid: 'c', num_point: '11', point: '10-Z25-11', id_item: 'PL-26', description: 'PL26', quantite: 2 })
    ] });
    assert.deepEqual(s.sheets.Points.rows.slice(1).map(r => [r[0], r[6], r[8]]), [['10-Z25-10', 'FC-24', 3], ['10-Z25-11', 'PL-26', 2]]);
});

test('Points toma el reemplazo más reciente y avisa si las cantidades difieren', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.sheets.Registros.rows = [RET_HEADERS,
        ['2026-12-01', 'Tournée', '1', '', '', 'L', '10', 'Flux Compact', 'F32T8', 2, 'FC-24', '', '', 'r1', 'Grillée', '', 'Z25', '10', '10-Z25-10']
    ];
    s.post({ action: 'addRecordsBatch', records: [pointRecord({ fecha: '2026-12-03', quantite: 3 })] });
    const added = s.sheets.Points.rows[1];
    assert.equal(added[8], 3);
    assert.match(added[12], /Quantités différentes : 2, 3 — à vérifier/);
});

test('tras un cambio de referencia, Points usa el producto nuevo sin aviso', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.sheets.Registros.rows = [RET_HEADERS,
        ['2026-11-01', 'Tournée', '1', '', '', 'L', '10', 'LED', 'LED 15W', 2, 'LD-15', '', '', 'r1', 'Grillée', '', 'Z25', '10', '10-Z25-10']
    ];
    s.post({ action: 'addRecordsBatch', records: [pointRecord({ categorie: 'LED', id_item: 'LD-12', description: 'LED 12W', quantite: 2, motif: 'Changement de référence', produit_retire: 'LED 15W' })] });
    const added = s.sheets.Points.rows[1];
    assert.deepEqual([added[6], added[8], added[12]], ['LD-12', 2, '']);
});

test('al editar un registro y ponerle un punto, el punto se agrega a Points', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.sheets.Registros.rows = [RET_HEADERS, [...row('u1', 3), '', '', '', '', '']];
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 2, etage: '7', zone: 'Z3', num_point: '01', point: '7-Z3-01' } });
    assert.equal(s.sheets.Points.rows[1][0], '7-Z3-01');
});

test('sin hoja Points se crea con sus encabezados', () => {
    const s = setup();
    s.sheets.Registros.rows = [RET_HEADERS];
    s.post({ action: 'addRecordsBatch', records: [pointRecord()] });
    assert.deepEqual(s.sheets.Points.rows[0], POINTS_SHEET_HEADERS);
    assert.equal(s.sheets.Points.rows[1][0], '10-Z25-10');
});

test('al borrar el único registro de un punto, el punto sale de Points', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.post({ action: 'addRecordsBatch', records: [pointRecord({ uuid: 'p1' })] });
    assert.equal(s.sheets.Points.rows.length, 2);
    s.post({ action: 'deleteRecord', uuid: 'p1' });
    assert.deepEqual(s.sheets.Points.rows, [POINTS_SHEET_HEADERS]);
});

test('al borrar un registro, el punto se queda si tiene otros registros', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.post({ action: 'addRecordsBatch', records: [pointRecord({ uuid: 'p1' }), pointRecord({ uuid: 'p2', fecha: '2026-12-04' })] });
    s.post({ action: 'deleteRecord', uuid: 'p1' });
    assert.equal(s.sheets.Points.rows[1][0], '10-Z25-10');
});

test('al borrar, el punto se queda si alguien completó Emplacement, X, Y o Note', () => {
    for (const [index, value] of [[4, 'Pasillo norte'], [10, 42.5], [11, 63.1], [12, 'nota']]) {
        const filled = ['10-Z25-10', '10', 'Z25', '10', '', 'Flux Compact', 'FC-24', 'F32T8', 3, 'Oui', '', '', ''];
        filled[index] = value;
        const s = setupPoints([POINTS_SHEET_HEADERS, filled]);
        s.post({ action: 'addRecordsBatch', records: [pointRecord({ uuid: 'p1' })] });
        s.post({ action: 'deleteRecord', uuid: 'p1' });
        assert.equal(s.sheets.Points.rows.length, 2, `columna ${POINTS_SHEET_HEADERS[index]}`);
    }
});

test('al cambiar el punto de un registro, el punto anterior sin registros sale de Points', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.post({ action: 'addRecordsBatch', records: [pointRecord({ uuid: 'p1' })] });
    s.post({ action: 'editRecord', uuid: 'p1', record: { quantite: 3, etage: '10', zone: 'Z25', num_point: '11', point: '10-Z25-11' } });
    assert.deepEqual(s.sheets.Points.rows.slice(1).map(r => r[0]), ['10-Z25-11']);
    // Una app que no envía el punto no lo cambia ni borra nada
    s.post({ action: 'editRecord', uuid: 'p1', record: { quantite: 2 } });
    assert.deepEqual(s.sheets.Points.rows.slice(1).map(r => r[0]), ['10-Z25-11']);
});

const appPoint = (over = {}) => ({
    point: '21-Z105-37', etage: '21', zone: 'Z105', num_point: '37', emplacement: 'Couloir devant le 2107',
    categorie: 'Flux Compact', id_item: 'FC-24', description: 'F32T8', quantite: 3, actif: 'Oui', note: '', ...over
});

test('la app crea un punto en Points después de la última fila con código', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS, ['10-Z25-10', '10', 'Z25', '10', '', '', '', '', '', 'Oui', '', '', ''], ['', '', '', '', '', '', '', '', '', '', '', '', '']]);
    const result = s.post({ action: 'syncPoints', operations: [{ op: 'save', point: appPoint() }] });
    assert.equal(result.status, 'success');
    assert.deepEqual(s.sheets.Points.rows[2], ['21-Z105-37', '21', 'Z105', '37', 'Couloir devant le 2107', 'Flux Compact', 'FC-24', 'F32T8', 3, 'Oui', '', '', '']);
    assert.deepEqual(result.points.map(p => p.point), ['10-Z25-10', '21-Z105-37']);
    assert.equal(result.points[1].num_point, '37');
});

test('la app corrige un punto existente sin tocar X ni Y', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS, ['21-Z105-37', '21', 'Z105', '37', '', 'Flux Compact', 'FC-24', 'F32T8', 2, 'Oui', 42.5, 63.1, 'vieja']]);
    s.post({ action: 'syncPoints', operations: [{ op: 'save', point: appPoint({ quantite: 4, note: '', actif: 'Non' }) }] });
    assert.equal(s.sheets.Points.rows.length, 2);
    assert.deepEqual(s.sheets.Points.rows[1], ['21-Z105-37', '21', 'Z105', '37', 'Couloir devant le 2107', 'Flux Compact', 'FC-24', 'F32T8', 4, 'Non', 42.5, 63.1, '']);
});

test('un punto creado sin Actif queda Oui y un texto con = no se vuelve fórmula', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    const point = appPoint({ emplacement: '=A1' });
    delete point.actif;
    s.post({ action: 'syncPoints', operations: [{ op: 'save', point }] });
    assert.equal(s.sheets.Points.rows[1][9], 'Oui');
    assert.equal(s.sheets.Points.rows[1][4], "'=A1");
});

test('leer datos envía los puntos con el token completo, pero no con el de lectura', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS, ['21-Z105-37', 21, 'Z105', 7, 'Pasillo', 'Flux Compact', 'FC-24', 'F32T8', 3, 'Oui', 1, 2, '']], { API_TOKEN: 'full', READ_TOKEN: 'read' });
    const full = s.post({ action: 'getData', token: 'full' });
    assert.deepEqual(full.points, [{ point: '21-Z105-37', etage: '21', zone: 'Z105', num_point: '7', emplacement: 'Pasillo', categorie: 'Flux Compact', id_item: 'FC-24', description: 'F32T8', quantite: 3, actif: 'Oui', note: '', x: 1, y: 2 }]);
    const read = s.post({ action: 'getData', token: 'read' });
    assert.equal(read.points, undefined);
    assert.equal(s.post({ action: 'syncPoints', token: 'read', operations: [{ op: 'save', point: appPoint() }] }).status, 'error');
});

test('un punto creado desde la pestaña Points, aunque sin Emplacement, no se borra al borrar su único registro', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.post({ action: 'syncPoints', operations: [{ op: 'save', point: appPoint({ point: '10-Z25-10', etage: '10', zone: 'Z25', num_point: '10', emplacement: '' }) }] });
    s.post({ action: 'addRecordsBatch', records: [pointRecord({ uuid: 'p1' })] });
    s.post({ action: 'deleteRecord', uuid: 'p1' });
    assert.deepEqual(s.sheets.Points.rows.slice(1).map(r => r[0]), ['10-Z25-10']);
    // Un punto que solo vino de Registros sí se limpia
    s.post({ action: 'addRecordsBatch', records: [pointRecord({ uuid: 'p2', zone: 'Z25', num_point: '11', point: '10-Z25-11' })] });
    s.post({ action: 'deleteRecord', uuid: 'p2' });
    assert.deepEqual(s.sheets.Points.rows.slice(1).map(r => r[0]), ['10-Z25-10']);
});

test('la app guarda X e Y de un punto y una corrección sin X/Y no los borra', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.post({ action: 'syncPoints', operations: [{ op: 'save', point: appPoint({ x: 12.345, y: 67.8 }) }] });
    assert.deepEqual(s.sheets.Points.rows[1].slice(10, 12), [12.345, 67.8]);
    const withoutXY = appPoint({ note: 'n' });
    s.post({ action: 'syncPoints', operations: [{ op: 'save', point: withoutXY }] });
    assert.deepEqual(s.sheets.Points.rows[1].slice(10, 13), [12.345, 67.8, 'n']);
    s.post({ action: 'syncPoints', operations: [{ op: 'save', point: appPoint({ x: '', y: '' }) }] });
    assert.deepEqual(s.sheets.Points.rows[1].slice(10, 12), ['', '']);
});

test('planos: lista de la carpeta Lightman › Plans por piso y lectura solo de esos archivos', () => {
    const s = setup([], { API_TOKEN: 'full', READ_TOKEN: 'read' });
    s.drive.files = [
        { id: 'p9', name: 'Étage 9.pdf', mimeType: 'application/pdf', content: '%PDF-1.4' },
        { id: 'pss', name: 'Étage SS1.png', mimeType: 'image/png', content: 'png' },
        { id: 'txt', name: 'notes.txt', mimeType: 'text/plain', content: 'x' }
    ];
    const list = s.post({ action: 'getPlans', token: 'full' });
    assert.equal(list.status, 'success');
    assert.deepEqual(list.plans.map(p => [p.etage, p.id, p.mimeType]), [['9', 'p9', 'application/pdf'], ['SS1', 'pss', 'image/png']]);
    const plan = s.post({ action: 'getPlan', token: 'full', fileId: 'p9' });
    assert.equal(Buffer.from(plan.plan.data, 'base64').toString(), '%PDF-1.4');
    assert.equal(s.post({ action: 'getPlan', token: 'full', fileId: 'txt' }).status, 'error');
    assert.equal(s.post({ action: 'getPlans', token: 'read' }).status, 'error');
    assert.equal(s.lock.taken, 0);
});

test('la app borra un punto sin reemplazos, pero nunca uno con reemplazos', () => {
    const s = setupPoints([POINTS_SHEET_HEADERS]);
    s.post({ action: 'syncPoints', operations: [{ op: 'save', point: appPoint() }, { op: 'save', point: appPoint({ point: '10-Z25-10', etage: '10', zone: 'Z25', num_point: '10' }) }] });
    s.post({ action: 'addRecordsBatch', records: [pointRecord({ uuid: 'p1' })] });
    assert.equal(s.props['APP_POINT_21-Z105-37'], '1');
    const result = s.post({ action: 'syncPoints', operations: [{ op: 'delete', code: '21-z105-37' }, { op: 'delete', code: '10-Z25-10' }] });
    assert.equal(result.status, 'success');
    assert.deepEqual(s.sheets.Points.rows.slice(1).map(r => r[0]), ['10-Z25-10']);
    assert.equal(s.props['APP_POINT_21-Z105-37'], undefined);
    assert.deepEqual(result.points.map(p => p.point), ['10-Z25-10']);
});

test('un texto que empieza por - o = se guarda como texto, no como fórmula', () => {
    const s = setup([row('u1')]);
    s.post({ action: 'addRecordsBatch', records: [{ uuid: 'u2', quantite: 1, note: '- ballast changé', description: '=A1' }] });
    assert.equal(s.sheets.Registros.rows[2][col('Note')], "'- ballast changé");
    assert.equal(s.sheets.Registros.rows[2][col('Description')], "'=A1");
    s.post({ action: 'editRecord', uuid: 'u1', record: { quantite: 1, note: '+2 tubes' } });
    assert.equal(s.sheets.Registros.rows[1][col('Note')], "'+2 tubes");
});
