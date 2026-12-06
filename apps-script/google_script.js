// google_script.js
// COPIA ESTE CÓDIGO EN GOOGLE APPS SCRIPT

const SHEET_NAME_OPTIONS = "Opciones";
const SHEET_NAME_ETAGES = "Étages";
const SHEET_NAME_TACHES = "Tâches";
const SHEET_NAME_LOCATAIRES = "Locataire";
const SHEET_NAME_RECORDS = "Registros";
// Notas de la app: una fila por nota. Se crea sola la primera vez que la app envía una nota.
const SHEET_NAME_NOTES = "Notes";
// Ubicación en el plano (columnas de Registros): zona, número del punto y código completo (10-Z24-05)
const POINT_COLUMNS = [
  { field: "zone", header: "Zone", pattern: /^zone$/i },
  { field: "num_point", header: "N° point", pattern: /^n[°º.o]?\s*point$/i },
  { field: "point", header: "Point", pattern: /^point$/i }
];

// Índice de cada columna de ubicación en la fila de encabezados ({ zone: 16, num_point: 17, point: 18 }, -1 si falta)
function pointColumnIndexes(headers) {
  const indexes = {};
  POINT_COLUMNS.forEach(column => {
    indexes[column.field] = headers.findIndex(h => column.pattern.test(String(h).trim()));
  });
  return indexes;
}

function pointFieldOfHeader(header) {
  const column = POINT_COLUMNS.find(item => item.pattern.test(String(header).trim()));
  return column ? column.field : null;
}

// Valor de una celda de ubicación, siempre como texto. Las columnas Zone, N° point y Point de las
// tablas son de tipo texto, así "05" se conserva; si una hoja lo convierte en 5, la app lo lee como "05".
// (No se cambia el formato desde aquí: en una columna con tipo de tabla esa operación falla.)
function pointCellValue(field, value) {
  return value === undefined || value === null ? "" : String(value).trim();
}

// Agrega al final de Registros las columnas de ubicación que falten
function ensurePointColumns() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME_RECORDS);
  if (!sheet) return;
  let lastCol = sheet.getLastColumn();
  if (lastCol === 0) return;
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const indexes = pointColumnIndexes(headers);
  POINT_COLUMNS.forEach(column => {
    if (indexes[column.field] > -1) return;
    lastCol += 1;
    sheet.getRange(1, lastCol).setValue(column.header);
  });
}

// Motivos del cambio de luces (hoja "Motifs": columnas "Motif" y "Produit retiré" Oui/Non)
const SHEET_NAME_MOTIFS = "Motifs";

// Base de datos de los puntos del plano: una fila por punto, unida a Registros por la columna Point
const SHEET_NAME_POINTS = "Points";
const POINTS_HEADERS = ["Point", "Étage", "Zone", "N° point", "Emplacement", "Catégorie", "Id", "Description", "Quantité", "Actif", "X", "Y", "Note"];

// El registro ya quedó guardado: un problema con la hoja Points no debe hacerlo parecer fallido
function syncPointsSafely() {
  try {
    syncPointsFromRecords();
  } catch (error) {
    Logger.log("Points : " + error);
  }
}

// Puntos creados o corregidos desde la pestaña Points de la app: la limpieza nunca los borra,
// aunque no tengan Emplacement. Se recuerdan en las propiedades del script (una por código).
const APP_POINT_PREFIX = "APP_POINT_";

function markAppPoint(code) {
  PropertiesService.getScriptProperties().setProperty(APP_POINT_PREFIX + code, "1");
}

function isAppPoint(code) {
  return PropertiesService.getScriptProperties().getProperty(APP_POINT_PREFIX + code) === "1";
}

// ¿Algún registro de Registros apunta a este código?
function pointHasRecords(code) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME_RECORDS);
  if (!sheet || sheet.getLastRow() < 2) return false;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const col = pointColumnIndexes(headers).point;
  if (col === -1) return false;
  return sheet.getRange(2, col + 1, sheet.getLastRow() - 1, 1).getValues()
    .some(row => String(row[0]).trim().toUpperCase() === code);
}

// Borra un punto pedido desde la app. Un punto con reemplazos no se borra (su historial quedaría
// sin punto): se deja como está y la app lo vuelve a mostrar. Devuelve true si se borró.
function deletePointRow(sheet, code) {
  if (pointHasRecords(code)) {
    Logger.log("Points : " + code + " a des remplacements, non supprimé");
    return false;
  }
  if (sheet.getLastRow() < 2) return false;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const codeCol = headers.indexOf("Point");
  if (codeCol === -1) return false;
  const codes = sheet.getRange(2, codeCol + 1, sheet.getLastRow() - 1, 1).getValues();
  for (let i = codes.length - 1; i >= 0; i--) {
    if (String(codes[i][0]).trim().toUpperCase() !== code) continue;
    sheet.deleteRow(i + 2);
    PropertiesService.getScriptProperties().deleteProperty(APP_POINT_PREFIX + code);
    return true;
  }
  return false;
}

// Quita de Points un punto que se quedó sin registros, solo si nadie completó su fila a mano
// (Emplacement, X, Y y Note vacías) y no se creó desde la pestaña Points. Devuelve true si se borró.
function removeOrphanPoint(code) {
  const target = String(code || "").trim();
  if (!target || isAppPoint(target)) return false;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const recordsSheet = ss.getSheetByName(SHEET_NAME_RECORDS);
  if (recordsSheet && recordsSheet.getLastRow() > 1) {
    const headers = recordsSheet.getRange(1, 1, 1, recordsSheet.getLastColumn()).getValues()[0];
    const pointCol = pointColumnIndexes(headers).point;
    if (pointCol > -1) {
      const codes = recordsSheet.getRange(2, pointCol + 1, recordsSheet.getLastRow() - 1, 1).getValues();
      if (codes.some(r => String(r[0]).trim() === target)) return false;
    }
  }
  const pointsSheet = getSheetByNameCaseInsensitive(ss, SHEET_NAME_POINTS);
  if (!pointsSheet || pointsSheet.getLastRow() < 2) return false;
  const data = pointsSheet.getRange(1, 1, pointsSheet.getLastRow(), pointsSheet.getLastColumn()).getValues();
  const headers = data[0].map(h => String(h).trim());
  const codeCol = headers.indexOf("Point");
  if (codeCol === -1) return false;
  const manual = ["Emplacement", "X", "Y", "Note"].map(name => headers.indexOf(name)).filter(i => i > -1);
  for (let r = data.length - 1; r >= 1; r--) {
    if (String(data[r][codeCol]).trim() !== target) continue;
    if (manual.some(i => String(data[r][i]).trim() !== "")) return false;
    pointsSheet.deleteRow(r + 1);
    return true;
  }
  return false;
}

function removeOrphanPointSafely(code) {
  try {
    removeOrphanPoint(code);
  } catch (error) {
    Logger.log("Points : " + error);
  }
}

function timeOfCell(value) {
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(String(value));
  return isNaN(parsed) ? 0 : parsed;
}

// Agrega a Points cada código Point de Registros que aún no está. Nunca modifica las filas que ya
// existen (pueden estar corregidas a mano). Artículo y cantidad: los del reemplazo más reciente;
// si desde el último cambio de referencia hay cantidades o artículos distintos, se deja una nota.
// Devuelve cuántos puntos se agregaron.
function syncPointsFromRecords() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const recordsSheet = ss.getSheetByName(SHEET_NAME_RECORDS);
  if (!recordsSheet || recordsSheet.getLastRow() < 2) return 0;
  const data = recordsSheet.getRange(1, 1, recordsSheet.getLastRow(), recordsSheet.getLastColumn()).getValues();
  const headers = data[0].map(h => String(h).trim());
  const pointIdx = pointColumnIndexes(headers);
  if (pointIdx.point === -1) return 0;
  const col = (name) => headers.indexOf(name);
  const idx = {
    date: col("Date") > -1 ? col("Date") : col("Fecha"), etage: col("Étage"), categorie: col("Catégorie"),
    id: col("Id"), description: col("Description"), quantite: col("Quantité"), retire: col("Produit retiré")
  };
  const cell = (row, i) => (i > -1 && row[i] !== undefined && row[i] !== null ? String(row[i]).trim() : "");

  // Reemplazos de cada punto, en orden cronológico (a igual fecha, en el orden de la hoja)
  const byPoint = {};
  for (let r = 1; r < data.length; r++) {
    const code = cell(data[r], pointIdx.point);
    if (!code) continue;
    (byPoint[code] = byPoint[code] || []).push({ row: data[r], order: r, time: idx.date > -1 ? timeOfCell(data[r][idx.date]) : 0 });
  }
  const codes = Object.keys(byPoint);
  if (codes.length === 0) return 0;

  const pointsSheet = getOrCreateSheetWithHeaders(SHEET_NAME_POINTS, POINTS_HEADERS);
  const lastCol = Math.max(pointsSheet.getLastColumn(), 1);
  const pointsHeaders = pointsSheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim());
  const codeCol = pointsHeaders.indexOf("Point");
  if (codeCol === -1) return 0;
  const existing = new Set();
  // La última fila con un código: una tabla puede tener filas vacías al final
  let lastUsedRow = 1;
  if (pointsSheet.getLastRow() > 1) {
    pointsSheet.getRange(2, codeCol + 1, pointsSheet.getLastRow() - 1, 1).getValues().forEach((r, i) => {
      const code = String(r[0]).trim();
      if (code) {
        existing.add(code);
        lastUsedRow = i + 2;
      }
    });
  }

  const newRows = [];
  codes.filter(code => !existing.has(code)).forEach(code => {
    const items = byPoint[code].sort((a, b) => (a.time - b.time) || (a.order - b.order));
    // Desde el último cambio de referencia (con producto retirado), el producto instalado es el nuevo
    let from = 0;
    items.forEach((item, i) => { if (cell(item.row, idx.retire)) from = i; });
    const current = items.slice(from);
    const latest = current[current.length - 1].row;
    const quantities = [...new Set(current.map(item => cell(item.row, idx.quantite)).filter(Boolean))];
    const articles = [...new Set(current.map(item => cell(item.row, idx.id) || cell(item.row, idx.description)).filter(Boolean))];
    const notes = [];
    if (quantities.length > 1) notes.push("Quantités différentes : " + quantities.join(", ") + " — à vérifier");
    if (articles.length > 1) notes.push("Articles différents : " + articles.join(", ") + " — à vérifier");
    const values = {
      "Point": code,
      "Étage": cell(latest, idx.etage),
      "Zone": cell(latest, pointIdx.zone),
      "N° point": cell(latest, pointIdx.num_point),
      "Catégorie": cell(latest, idx.categorie),
      "Id": cell(latest, idx.id),
      "Description": cell(latest, idx.description),
      "Quantité": idx.quantite > -1 && latest[idx.quantite] !== "" ? Number(latest[idx.quantite]) : "",
      "Actif": "Oui",
      "Note": notes.join(" · ")
    };
    newRows.push(pointsHeaders.map(header => {
      const field = pointFieldOfHeader(header);
      if (field === "num_point") return values["N° point"];
      return values[header] !== undefined ? values[header] : "";
    }));
  });
  if (newRows.length === 0) return 0;

  const firstRow = lastUsedRow + 1;
  pointsSheet.getRange(firstRow, 1, newRows.length, pointsHeaders.length).setValues(newRows);
  return newRows.length;
}
// Posición en el plano: número entre 0 y 100, o "" si no está colocado
function coordinate(value, index) {
  if (index === -1 || value === "" || value === null || value === undefined) return "";
  const number = Number(value);
  return isNaN(number) ? "" : number;
}

// Puntos de la hoja Points para la app (pestaña Points, plano y sugerencias al registrar)
function readPoints(ss) {
  const sheet = getSheetByNameCaseInsensitive(ss, SHEET_NAME_POINTS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
  const headers = values[0].map(h => String(h).trim());
  const indexOf = (name) => headers.indexOf(name);
  const numIdx = headers.findIndex(h => pointFieldOfHeader(h) === "num_point");
  const text = (row, i) => (i > -1 && row[i] !== undefined && row[i] !== null ? String(row[i]).trim() : "");
  return values.slice(1)
    .filter(row => text(row, indexOf("Point")) !== "")
    .map(row => {
      const quantity = indexOf("Quantité") > -1 ? row[indexOf("Quantité")] : "";
      return {
        point: text(row, indexOf("Point")),
        etage: text(row, indexOf("Étage")),
        zone: text(row, indexOf("Zone")),
        num_point: text(row, numIdx),
        emplacement: text(row, indexOf("Emplacement")),
        categorie: text(row, indexOf("Catégorie")),
        id_item: text(row, indexOf("Id")),
        description: text(row, indexOf("Description")),
        quantite: quantity === "" || quantity === null ? "" : Number(quantity),
        actif: text(row, indexOf("Actif")),
        note: text(row, indexOf("Note")),
        x: coordinate(row[indexOf("X")], indexOf("X")),
        y: coordinate(row[indexOf("Y")], indexOf("Y"))
      };
    });
}

// Campos que la app puede escribir en Points. X e Y (posición en el plano, en % del ancho y del alto)
// solo cambian cuando la app los envía.
const POINT_APP_FIELDS = {
  point: "Point", etage: "Étage", zone: "Zone", num_point: "N° point", emplacement: "Emplacement",
  categorie: "Catégorie", id_item: "Id", description: "Description", quantite: "Quantité", actif: "Actif", note: "Note",
  x: "X", y: "Y"
};

// Aplica los puntos enviados desde la pestaña Points de la app: { op: 'save', point: {...} }
// o { op: 'delete', code } (solo si el punto no tiene reemplazos).
// Si el código ya existe, se actualizan solo los campos enviados; si no, se agrega una fila nueva
// después de la última con código (la tabla puede tener filas vacías al final).
function applyPointOperations(operations) {
  const sheet = getOrCreateSheetWithHeaders(SHEET_NAME_POINTS, POINTS_HEADERS);
  (operations || []).forEach(item => {
    if (item && item.op === 'delete') {
      const target = String(item.code || "").trim().toUpperCase();
      if (target) deletePointRow(sheet, target);
      return;
    }
    if (!item || item.op !== 'save' || !item.point) return;
    const point = item.point;
    const code = String(point.point || "").trim().toUpperCase();
    if (!code) return;
    markAppPoint(code);
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim());
    const codeCol = headers.indexOf("Point");
    if (codeCol === -1) throw new Error("La pestaña Points n'a pas de colonne Point");

    // Valor de cada encabezado según lo enviado; undefined = no se toca
    const valueFor = (header) => {
      const field = pointFieldOfHeader(header) === "num_point" ? "num_point"
        : Object.keys(POINT_APP_FIELDS).find(key => POINT_APP_FIELDS[key] === header);
      if (!field) return undefined;
      if (field === "point") return code;
      if (!Object.prototype.hasOwnProperty.call(point, field)) return undefined;
      const raw = point[field];
      if (field === "quantite" || field === "x" || field === "y") return raw === "" || raw === null || raw === undefined || isNaN(Number(raw)) ? "" : Number(raw);
      if (field === "zone" || field === "num_point") return pointCellValue(field, raw);
      return asPlainText(raw === undefined || raw === null ? "" : String(raw).trim());
    };

    let rowIndex = -1;
    let lastUsedRow = 1;
    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, codeCol + 1, sheet.getLastRow() - 1, 1).getValues().forEach((r, i) => {
        const value = String(r[0]).trim();
        if (!value) return;
        lastUsedRow = i + 2;
        if (rowIndex === -1 && value.toUpperCase() === code) rowIndex = i + 2;
      });
    }

    if (rowIndex > -1) {
      const current = sheet.getRange(rowIndex, 1, 1, headers.length).getValues()[0];
      const row = headers.map((h, c) => { const v = valueFor(h); return v === undefined ? current[c] : v; });
      sheet.getRange(rowIndex, 1, 1, headers.length).setValues([row]);
    } else {
      const row = headers.map(h => {
        const v = valueFor(h);
        if (h === "Actif" && (v === undefined || v === "")) return "Oui";
        return v === undefined ? "" : v;
      });
      sheet.getRange(lastUsedRow + 1, 1, 1, headers.length).setValues([row]);
    }
  });
}

// ============================================================
// PLANOS: un archivo por piso en la carpeta "Plans" de la carpeta "Lightman" de Drive,
// nombrado con el piso ("Étage 9.pdf", "Étage SS1.png"). Se puede fijar otra carpeta con la
// propiedad del script PLANS_FOLDER_ID. Solo se leen; nunca se modifican.
// ============================================================
const PLANS_PARENT_FOLDER = "Lightman";
const PLANS_FOLDER = "Plans";
const PLAN_TYPES = /^(application\/pdf|image\/png|image\/jpeg)$/;

// "Étage 9.pdf" -> "9"; "Étage ASC. # 22.png" -> "ASC. # 22"; "9.pdf" -> "9"
function planEtageFromName(name) {
  const match = /^(?:[ée]tage|etage|piso|floor|plan)?\s*(.+?)\s*\.(pdf|png|jpe?g)$/i.exec(String(name || "").trim());
  return match ? match[1].trim() : "";
}

function getPlansFolder() {
  const id = PropertiesService.getScriptProperties().getProperty("PLANS_FOLDER_ID");
  if (id) return DriveApp.getFolderById(id);
  const parents = DriveApp.getFoldersByName(PLANS_PARENT_FOLDER);
  while (parents.hasNext()) {
    const children = parents.next().getFoldersByName(PLANS_FOLDER);
    if (children.hasNext()) return children.next();
  }
  return null;
}

// Planos disponibles: [{ etage, id, name, mimeType, updated }]
function listPlans() {
  const folder = getPlansFolder();
  if (!folder) return [];
  const plans = [];
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    const etage = planEtageFromName(file.getName());
    const mimeType = file.getMimeType();
    if (!etage || !PLAN_TYPES.test(mimeType) || (file.isTrashed && file.isTrashed())) continue;
    plans.push({ etage: etage, id: file.getId(), name: file.getName(), mimeType: mimeType, updated: file.getLastUpdated().toISOString() });
  }
  return plans;
}

// Contenido de un plano en base64. Solo los archivos de la carpeta de planos.
function readPlan(fileId) {
  const plan = listPlans().find(item => item.id === fileId);
  if (!plan) throw new Error("Plan introuvable");
  const bytes = DriveApp.getFileById(fileId).getBlob().getBytes();
  return { id: plan.id, etage: plan.etage, mimeType: plan.mimeType, updated: plan.updated, data: Utilities.base64Encode(bytes) };
}

const NOTES_HEADERS = ["Id", "Texte", "Couleur", "Terminée", "Créée le"];

// Tiempo máximo de espera para escribir cuando otro envío está en curso
const LOCK_TIMEOUT_MS = 25000;
// Registros más recientes que se envían a la app; si hay más, la app lo avisa en Statistiques
const RECORDS_LIMIT = 5000;
// Nombres admitidos para la columna del precio en la hoja de registros.
// "Prix" guarda el precio de una unidad; "Cout" o "Coût" el costo de la línea (precio × cantidad).
const PRIX_HEADER = /^prix$|^price$|^co[uû]t$|^cost$/i;
const TOTAL_COST_HEADER = /^co[uû]t$|^cost$/i;

// El token se define en Configuración del proyecto > Propiedades de la secuencia de comandos > API_TOKEN.
// Mientras no exista, la API sigue abierta para no cortar los dispositivos que aún no lo tienen.
function getApiToken() {
  return PropertiesService.getScriptProperties().getProperty('API_TOKEN') || "";
}

// Token de solo lectura (Propiedades de la secuencia de comandos > READ_TOKEN), para el tablero de dirección:
// permite consultar los datos y nada más. Se revoca cambiándolo o borrándolo.
function getReadToken() {
  return PropertiesService.getScriptProperties().getProperty('READ_TOKEN') || "";
}

// 'full' (API_TOKEN, o API abierta si no hay token) o 'read' (READ_TOKEN); cualquier otro token se rechaza
function accessLevel(token) {
  const full = getApiToken();
  if (!full || token === full) return 'full';
  const read = getReadToken();
  if (read && token === read) return 'read';
  throw new Error("Jeton d'accès invalide");
}

function setup() {
  getOrCreateSheetWithHeaders(SHEET_NAME_OPTIONS, ["Id", "Description", "Catégorie"]);
  getOrCreateSheetWithHeaders(SHEET_NAME_ETAGES, ["Étages"]);
  getOrCreateSheetWithHeaders(SHEET_NAME_TACHES, ["Tâches"]);
  getOrCreateSheetWithHeaders(SHEET_NAME_LOCATAIRES, ["Locataire"]);
  getOrCreateSheetWithHeaders(SHEET_NAME_RECORDS, ["Date", "Type de tâche", "Tournée", "Bon de travail", "Soumission", "Locataire", "Étage", "Catégorie", "Description", "Quantité", "Id", "Note", "UUID"]);
  ensureUUIDColumn();
  ensurePrixColumn();
  ensurePointColumns();
}

function ensurePrixColumn() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME_RECORDS);
  if (!sheet) return;
  const lastCol = sheet.getLastColumn();
  if (lastCol === 0) return;
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  if (!headers.some(h => PRIX_HEADER.test(String(h).trim()))) {
    sheet.getRange(1, lastCol + 1).setValue("Prix");
  }
}

// Una columna calculada con ARRAYFORMULA se rompería al escribir un valor en ella
function columnHasArrayFormula(sheet, column) {
  return [1, 2].some(row => /arrayformula/i.test(sheet.getRange(row, column).getFormula()));
}

// El precio guardado nunca reemplaza una fórmula de la hoja
function canWritePrix(sheet, rowIndex, column) {
  return !columnHasArrayFormula(sheet, column) && !sheet.getRange(rowIndex, column).getFormula();
}

function isTotalCostHeader(header) {
  return TOTAL_COST_HEADER.test(String(header).trim());
}

function toNumber(value) {
  if (typeof value === 'number') return isFinite(value) ? value : null;
  let text = String(value === undefined || value === null ? "" : value).replace(/[$\s]/g, "");
  if (text === "") return null;
  text = text.indexOf(".") > -1 ? text.replace(/,/g, "") : text.replace(",", ".");
  const number = Number(text);
  return isFinite(number) ? number : null;
}

// Lo que la app escribe en la columna de precio: en "Cout" va el costo de la línea, no el de una unidad
function priceCellValue(header, record) {
  if (!isTotalCostHeader(header)) return record.prix;
  const unit = toNumber(record.prix);
  const quantity = toNumber(record.quantite);
  return unit !== null && quantity !== null ? Math.round(unit * quantity * 100) / 100 : "";
}

// La app trabaja con el precio de una unidad: el costo de la línea se divide por la cantidad
function unitPriceFromCell(header, value, quantity) {
  if (!isTotalCostHeader(header)) return value;
  const total = toNumber(value);
  const count = toNumber(quantity);
  return total !== null && count ? Math.round(total / count * 100) / 100 : "";
}

// Fila cuya fórmula de precio se copia a las filas nuevas (la última), o 0 si no tiene fórmula
function lastRowWithPrixFormula(sheet, column) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  return sheet.getRange(lastRow, column).getFormula() ? lastRow : 0;
}

// Se copia como "pegar solo fórmula": las referencias a tablas (Opciones[Prix]) se conservan.
// Con R1C1 Google las convertía en un rango fijo que no incluía los productos añadidos después.
function copyPrixFormula(sheet, sourceRow, column, firstRow, numRows) {
  sheet.getRange(sourceRow, column).copyTo(
    sheet.getRange(firstRow, column, numRows, 1),
    SpreadsheetApp.CopyPasteType.PASTE_FORMULA,
    false
  );
}

function ensureUUIDColumn() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME_RECORDS);
  if (!sheet) return;
  const lastCol = sheet.getLastColumn();
  if (lastCol === 0) return;
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  if (headers && headers.indexOf("UUID") === -1) {
    sheet.insertColumnAfter(lastCol);
    sheet.getRange(1, lastCol + 1).setValue("UUID");
  }
}

function doPost(e) {
  let lock = null;
  try {
    const data = JSON.parse(e.postData.contents);
    const access = accessLevel(data.token);
    const action = data.action;

    if (action === 'getData') return buildDataResponse({ readOnly: access === 'read' });
    // Con el token de lectura no se escribe nada
    if (access !== 'full') throw new Error("Ce jeton permet seulement de consulter les données.");

    // Planos: solo lectura, sin bloqueo
    if (action === 'getPlans') return createJsonResponse({ status: 'success', plans: listPlans() });
    if (action === 'getPlan') return createJsonResponse({ status: 'success', plan: readPlan(String(data.fileId || "")) });

    // Solo una escritura a la vez: dos envíos simultáneos podrían pisarse en la misma fila
    lock = LockService.getScriptLock();
    lock.waitLock(LOCK_TIMEOUT_MS);

    setup();

    if (action === 'addRecord' || action === 'addRecordsBatch') {
      const recordsToInsert = action === 'addRecord' ? [data.record] : (data.records || []);
      const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME_RECORDS);

      const lastCol = sheet.getLastColumn();
      let headers = [];
      if (lastCol > 0) {
        headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
      }

      if (headers.length === 0 || (headers.length === 1 && headers[0] === "")) {
        headers = ["Date", "Type de tâche", "Tournée", "Bon de travail", "Soumission", "Locataire", "Étage", "Catégorie", "Description", "Quantité", "Id", "Note", "UUID"];
        sheet.appendRow(headers);
      }

      const prixIdx = headers.findIndex(h => PRIX_HEADER.test(String(h).trim()));
      const canSavePrix = prixIdx > -1 && !columnHasArrayFormula(sheet, prixIdx + 1);
      const prixFormulaRow = canSavePrix ? lastRowWithPrixFormula(sheet, prixIdx + 1) : 0;
      const idIdx = headers.indexOf("Id");
      let fechaIdx = headers.indexOf("Date");
      if (fechaIdx === -1) fechaIdx = headers.indexOf("Fecha");
      const etageIdx = headers.indexOf("Étage");
      let locataireIdx = headers.indexOf("Locataire");
      if (locataireIdx === -1) locataireIdx = headers.indexOf("Locataires");
      const descIdx = headers.indexOf("Description");
      const catIdx = headers.indexOf("Catégorie");
      const quantIdx = headers.indexOf("Quantité");
      const tacheIdx = headers.indexOf("Type de tâche");
      let numTacheIdx = headers.indexOf("# Type de tâche");
      if (numTacheIdx === -1) numTacheIdx = headers.indexOf("Tournée");
      let numBonIdx = headers.indexOf("# Bon de trabajo");
      if (numBonIdx === -1) numBonIdx = headers.indexOf("# Bon de travail");
      if (numBonIdx === -1) numBonIdx = headers.indexOf("Bon de trabajo");
      if (numBonIdx === -1) numBonIdx = headers.indexOf("Bon de travail");
      let numSoumIdx = headers.indexOf("# Soumission");
      if (numSoumIdx === -1) numSoumIdx = headers.indexOf("Soumission");
      const noteIdx = headers.indexOf("Note");
      const motifIdx = headers.indexOf("Motif");
      const retireIdx = headers.indexOf("Produit retiré");
      const pointIdx = pointColumnIndexes(headers);
      const uuidIdx = headers.indexOf("UUID");

      const lastRow = sheet.getLastRow();
      let existingUuids = new Set();
      if (lastRow > 1 && uuidIdx > -1) {
        const uuidsData = sheet.getRange(2, uuidIdx + 1, lastRow - 1, 1).getValues();
        uuidsData.forEach(r => {
          if (r[0]) existingUuids.add(r[0].toString());
        });
      }

      const rowsToAppend = [];

      for (const record of recordsToInsert) {
        if (record.uuid && existingUuids.has(record.uuid.toString())) {
          continue; // Omitir duplicados
        }

        const row = new Array(headers.length).fill("");
        if (idIdx > -1) row[idIdx] = record.id_item;
        if (fechaIdx > -1) row[fechaIdx] = record.fecha;
        if (etageIdx > -1) row[etageIdx] = record.etage;
        if (locataireIdx > -1) row[locataireIdx] = asPlainText(record.locataire);
        if (descIdx > -1) row[descIdx] = asPlainText(record.description);
        if (catIdx > -1) row[catIdx] = asPlainText(record.categorie);
        if (quantIdx > -1) row[quantIdx] = record.quantite;
        if (tacheIdx > -1) row[tacheIdx] = asPlainText(record.tache);
        if (numTacheIdx > -1) row[numTacheIdx] = record.num_tache;
        if (numBonIdx > -1) row[numBonIdx] = record.num_bon;
        if (numSoumIdx > -1) row[numSoumIdx] = record.num_soumission;
        if (noteIdx > -1) row[noteIdx] = asPlainText(record.note);
        if (motifIdx > -1) row[motifIdx] = asPlainText(record.motif || "");
        if (retireIdx > -1) row[retireIdx] = asPlainText(record.produit_retire || "");
        POINT_COLUMNS.forEach(column => {
          if (pointIdx[column.field] > -1) row[pointIdx[column.field]] = pointCellValue(column.field, record[column.field]);
        });
        if (uuidIdx > -1) row[uuidIdx] = record.uuid;
        if (canSavePrix && !prixFormulaRow && record.prix !== undefined) row[prixIdx] = priceCellValue(headers[prixIdx], record);

        rowsToAppend.push(row);
        if (record.uuid) {
          existingUuids.add(record.uuid.toString());
        }
      }

      if (rowsToAppend.length > 0) {
        const firstNewRow = sheet.getLastRow() + 1;
        sheet.getRange(firstNewRow, 1, rowsToAppend.length, headers.length).setValues(rowsToAppend);
        if (prixFormulaRow) {
          copyPrixFormula(sheet, prixFormulaRow, prixIdx + 1, firstNewRow, rowsToAppend.length);
        }
      }

      // Un punto que aparece por primera vez en Registros se agrega a la hoja Points
      // Las escrituras se aplican ya: si una falla, la app recibe el error en vez de un falso "ok"
      SpreadsheetApp.flush();
      if (rowsToAppend.length > 0) syncPointsSafely();
      return createJsonResponse({ status: 'success', message: 'Records added successfully' });
    }

    if (action === 'syncPoints') {
      applyPointOperations(data.operations);
      SpreadsheetApp.flush();
      return createJsonResponse({ status: 'success', points: readPoints(SpreadsheetApp.getActiveSpreadsheet()) });
    }

    if (action === 'syncNotes') {
      applyNoteOperations(data.operations);
      return createJsonResponse({ status: 'success', notes: readNotes(SpreadsheetApp.getActiveSpreadsheet()) });
    }

    if (action === 'deleteRecord') {
      const targetUuid = data.uuid;
      if (!targetUuid) throw new Error("UUID no proporcionado");

      const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME_RECORDS);
      const lastRow = sheet.getLastRow();
      const lastCol = sheet.getLastColumn();

      if (lastRow > 1) {
        const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
        const uuidIdx = headers.indexOf("UUID");
        if (uuidIdx > -1) {
          const uuidValues = sheet.getRange(2, uuidIdx + 1, lastRow - 1, 1).getValues();
          for (let i = 0; i < uuidValues.length; i++) {
            if (uuidValues[i][0] === targetUuid) {
              const pointCol = pointColumnIndexes(headers).point;
              const deletedPoint = pointCol > -1 ? sheet.getRange(i + 2, pointCol + 1).getValues()[0][0] : "";
              sheet.deleteRow(i + 2); // +2 porque el arreglo empieza en 0 y la primera fila es cabecera
              // Si era el único registro de su punto, el punto también sale de Points
              removeOrphanPointSafely(deletedPoint);
              return createJsonResponse({ status: 'success', message: 'Record deleted successfully' });
            }
          }
        }
      }
      return createJsonResponse({ status: 'error', message: 'Record not found' });
    }

    if (action === 'editRecord') {
      const targetUuid = data.uuid;
      const record = data.record;
      if (!targetUuid) throw new Error("UUID no proporcionado");
      if (!record) throw new Error("Record no proporcionado");

      const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME_RECORDS);
      const lastRow = sheet.getLastRow();
      const lastCol = sheet.getLastColumn();

      if (lastRow > 1) {
        const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
        const uuidIdx = headers.indexOf("UUID");

        if (uuidIdx > -1) {
          const uuidValues = sheet.getRange(2, uuidIdx + 1, lastRow - 1, 1).getValues();
          for (let i = 0; i < uuidValues.length; i++) {
            if (uuidValues[i][0] === targetUuid) {
              const rowIndex = i + 2;
              const pointCol = pointColumnIndexes(headers).point;
              const previousPoint = pointCol > -1 ? String(sheet.getRange(rowIndex, pointCol + 1).getValues()[0][0]).trim() : "";

              // Solo se escriben las columnas de la app: Prix, fórmulas y otras columnas no se tocan
              for (let c = 0; c < headers.length; c++) {
                const value = getEditedCellValue(headers[c], record);
                if (value !== undefined) sheet.getRange(rowIndex, c + 1).setValue(value);
                if (PRIX_HEADER.test(String(headers[c]).trim()) && record.prix !== undefined && record.prix !== ""
                    && canWritePrix(sheet, rowIndex, c + 1)) {
                  const prixValue = priceCellValue(headers[c], record);
                  if (prixValue !== "") sheet.getRange(rowIndex, c + 1).setValue(prixValue);
                }
              }

              // Las escrituras se aplican ya: si una falla, la app recibe el error en vez de un falso "ok"
              SpreadsheetApp.flush();
              syncPointsSafely();
              // Si el registro pasó a otro punto, el anterior puede haberse quedado sin registros
              if (previousPoint && previousPoint !== String(record.point || "").trim() && record.point !== undefined) removeOrphanPointSafely(previousPoint);
              return createJsonResponse({ status: 'success', message: 'Record updated successfully' });
            }
          }
        }
      }
      return createJsonResponse({ status: 'error', message: 'Record not found' });
    }

    return createJsonResponse({ status: 'error', message: 'Action inconnue : ' + action });
  } catch (error) {
    return createJsonResponse({ status: 'error', message: error.toString() });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

// Valor de la celda al editar; undefined si la columna no pertenece a la app
function getEditedCellValue(header, record) {
  // Una versión de la app que aún no conoce la ubicación no la envía: entonces no se toca la celda
  const pointField = pointFieldOfHeader(header);
  if (pointField) return record[pointField] === undefined ? undefined : pointCellValue(pointField, record[pointField]);
  switch (header) {
    case "Date":
    case "Fecha":
      return record.fecha || "";
    case "Étage":
      return record.etage || "";
    case "Locataire":
    case "Locataires":
      return asPlainText(record.locataire || "");
    case "Catégorie":
      return asPlainText(record.categorie || "");
    case "Description":
      return asPlainText(record.description || "");
    case "Quantité":
      return record.quantite || 0;
    case "Id":
      return record.id_item || "";
    case "Note":
      return asPlainText(record.note || "");
    case "Type de tâche":
      return asPlainText(record.tache || "");
    case "# Type de tâche":
    case "Tournée":
      return record.num_tache || "";
    case "# Bon de trabajo":
    case "# Bon de travail":
    case "Bon de trabajo":
    case "Bon de travail":
      return record.num_bon || "";
    case "# Soumission":
    case "Soumission":
      return record.num_soumission || "";
    // Una versión de la app que aún no conoce el motivo no lo envía: entonces no se toca la celda
    case "Motif":
      return record.motif === undefined ? undefined : asPlainText(record.motif || "");
    case "Produit retiré":
      return record.produit_retire === undefined ? undefined : asPlainText(record.produit_retire || "");
    default:
      return undefined;
  }
}

function doGet(e) {
  try {
    // Con token los datos se piden por POST, para que el token nunca viaje en la URL
    if (getApiToken()) throw new Error("Jeton d'accès requis");

    const action = (e && e.parameter && e.parameter.action) || 'getData';
    if (action === 'getData') return buildDataResponse();

    return createJsonResponse({ status: 'error', message: 'Action inconnue : ' + action });
  } catch (error) {
    return createJsonResponse({ status: 'error', message: error.toString() });
  }
}

// Asigna UUID a las filas que no lo tienen, escribiendo solo esa columna y sin chocar con otros envíos
function backfillMissingUuids(sheet, uuidIdx) {
  const column = uuidIdx + 1;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const isMissing = row => !row[0];
  if (!sheet.getRange(2, column, lastRow - 1, 1).getValues().some(isMissing)) return;

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return; // Se reintenta en la siguiente carga

  try {
    const range = sheet.getRange(2, column, sheet.getLastRow() - 1, 1);
    const values = range.getValues();
    values.forEach(row => {
      if (isMissing(row)) row[0] = Utilities.getUuid();
    });
    range.setValues(values);
  } finally {
    lock.releaseLock();
  }
}

// Las celdas de fecha llegan como objetos Date (medianoche en la zona horaria de la hoja). Se envían como
// texto "AAAA-MM-DD" en esa misma zona: así el día no cambia según la zona horaria del teléfono que las lee.
function formatSheetDate(value, timeZone) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, timeZone, 'yyyy-MM-dd');
  }
  return value;
}

// readOnly (token de lectura): no se escribe nada en la hoja (ni los UUID que falten) y no se envían
// las notas personales ni los precios
function buildDataResponse(settings) {
  const readOnly = Boolean(settings && settings.readOnly);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const timeZone = typeof ss.getSpreadsheetTimeZone === 'function' ? ss.getSpreadsheetTimeZone() : Session.getScriptTimeZone();

  // 1. Obtener Opciones (solo Id, Description, Catégorie para el formulario)
  const opcionesSheet = ss.getSheetByName(SHEET_NAME_OPTIONS);
  const opcionesList = [];
  if (opcionesSheet) {
    const optionsData = opcionesSheet.getDataRange().getValues();
    if (optionsData.length > 1) {
      const headers = optionsData[0];
      const idIdx = headers.indexOf("Id");
      const descIdx = headers.indexOf("Description");
      const catIdx = headers.indexOf("Catégorie");
      const prixIdx = headers.findIndex(h => /^prix$|^price$/i.test(String(h).trim()));

      for (let i = 1; i < optionsData.length; i++) {
        const row = optionsData[i];
        const desc = descIdx > -1 ? row[descIdx] : "";
        const cat = catIdx > -1 ? row[catIdx] : "";
        const prix = prixIdx > -1 ? row[prixIdx] : "";
        if (desc || cat) {
          opcionesList.push({
            id: idIdx > -1 ? row[idIdx] : "",
            description: desc,
            categorie: cat,
            prix: prix
          });
        }
      }
    }
  }

  // 2. Obtener Étages
  const etagesList = [];
  const etagesSheet = ss.getSheetByName(SHEET_NAME_ETAGES);
  if (etagesSheet) {
    const etagesData = etagesSheet.getDataRange().getValues();
    if (etagesData.length > 1) {
      const headers = etagesData[0];
      const etageIdx = headers.indexOf("Étages");
      for (let i = 1; i < etagesData.length; i++) {
        const val = etageIdx > -1 ? etagesData[i][etageIdx] : etagesData[i][0];
        if (val !== undefined && val !== "") etagesList.push(val);
      }
    }
  }

  // 3. Obtener Tâches
  const tachesList = [];
  const tachesSheet = ss.getSheetByName(SHEET_NAME_TACHES);
  if (tachesSheet) {
    const tachesData = tachesSheet.getDataRange().getValues();
    if (tachesData.length > 1) {
      const headers = tachesData[0];
      const tacheIdx = headers.indexOf("Tâches");
      for (let i = 1; i < tachesData.length; i++) {
        const val = tacheIdx > -1 ? tachesData[i][tacheIdx] : tachesData[i][0];
        if (val !== undefined && val !== "") tachesList.push(val);
      }
    }
  }

  // 3.2 Obtener Motifs: [{ motif, retire }], retire = pedir el producto retirado (Oui)
  const motifsList = [];
  const motifsSheet = getSheetByNameCaseInsensitive(ss, SHEET_NAME_MOTIFS);
  if (motifsSheet) {
    const motifsData = motifsSheet.getDataRange().getValues();
    if (motifsData.length > 1) {
      const headers = motifsData[0].map(h => String(h).trim());
      const nameIdx = headers.indexOf("Motif") > -1 ? headers.indexOf("Motif") : 0;
      const retireIdx = headers.findIndex(h => /^produit retir[ée]$/i.test(h));
      for (let i = 1; i < motifsData.length; i++) {
        const cell = motifsData[i][nameIdx];
        const name = String(cell === undefined || cell === null ? "" : cell).trim();
        if (!name) continue;
        const flag = retireIdx > -1 ? motifsData[i][retireIdx] : "";
        motifsList.push({ motif: name, retire: flag === true || /^(oui|yes|sí|si|true|1)$/i.test(String(flag).trim()) });
      }
    }
  }

  // 3.5 Obtener Locataires
  const locatairesList = [];
  // Pisos de cada locataire (columna "Étages" de la hoja Locataire): "2, 3, 7". Vacía o "Tous" = todos los pisos.
  const locataireEtages = {};
  const locatairesSheet = getSheetByNameCaseInsensitive(ss, SHEET_NAME_LOCATAIRES);
  if (locatairesSheet) {
    const locData = locatairesSheet.getDataRange().getValues();
    if (locData.length > 1) {
      const headers = locData[0];
      let locIdx = -1;
      for (let h = 0; h < headers.length; h++) {
        if (/locataire/i.test(String(headers[h]).trim())) {
          locIdx = h;
          break;
        }
      }
      if (locIdx === -1) locIdx = 0; // fallback columna A
      const etagesIdx = headers.findIndex(h => /^[ée]tages?$/i.test(String(h).trim()));

      for (let i = 1; i < locData.length; i++) {
        const val = locData[i][locIdx];
        if (val !== undefined && val !== null && String(val).trim() !== "") {
          const name = String(val).trim();
          locatairesList.push(name);
          if (etagesIdx > -1) {
            const etages = parseEtagesList(locData[i][etagesIdx]);
            if (etages.length > 0) locataireEtages[name] = etages;
          }
        }
      }
    }
  }

  // 4. Obtener los registros más recientes
  const recordsSheet = ss.getSheetByName(SHEET_NAME_RECORDS);
  const lastRow = recordsSheet.getLastRow();
  const lastCol = recordsSheet.getLastColumn();

  const records = [];
  const totalRecords = Math.max(0, lastRow - 1);
  if (lastRow > 1) {
    const headers = recordsSheet.getRange(1, 1, 1, lastCol).getValues()[0];
    let fechaIdx = headers.indexOf("Date");
    if (fechaIdx === -1) fechaIdx = headers.indexOf("Fecha");
    const etageIdx = headers.indexOf("Étage");
    let locataireIdx = headers.indexOf("Locataire");
    if (locataireIdx === -1) locataireIdx = headers.indexOf("Locataires");
    const descIdx = headers.indexOf("Description");
    const catIdx = headers.indexOf("Catégorie");
    const quantIdx = headers.indexOf("Quantité");
    const tacheIdx = headers.indexOf("Type de tâche");
    let numTacheIdx = headers.indexOf("# Type de tâche");
    if (numTacheIdx === -1) numTacheIdx = headers.indexOf("Tournée");
    let numBonIdx = recordsSheet.getLastRow() > 0 ? headers.indexOf("# Bon de trabajo") : -1;
    if (numBonIdx === -1) numBonIdx = headers.indexOf("# Bon de travail");
    if (numBonIdx === -1) numBonIdx = headers.indexOf("Bon de trabajo");
    if (numBonIdx === -1) numBonIdx = headers.indexOf("Bon de travail");
    let numSoumIdx = headers.indexOf("# Soumission");
    if (numSoumIdx === -1) numSoumIdx = headers.indexOf("Soumission");
    const idIdx = headers.indexOf("Id");
    const prixIdx = headers.findIndex(h => PRIX_HEADER.test(String(h).trim()));
    const noteIdx = headers.indexOf("Note");
    const motifIdx = headers.indexOf("Motif");
    const retireIdx = headers.indexOf("Produit retiré");
    const pointIdx = pointColumnIndexes(headers);
    const uuidIdx = headers.indexOf("UUID");

    if (uuidIdx > -1 && !readOnly) backfillMissingUuids(recordsSheet, uuidIdx);

    const startRow = Math.max(2, lastRow - RECORDS_LIMIT + 1);
    const numRows = lastRow - startRow + 1;

    const recordsData = recordsSheet.getRange(startRow, 1, numRows, lastCol).getValues();

    for (let i = 0; i < recordsData.length; i++) {
      const row = recordsData[i];
      let descVal = descIdx > -1 ? row[descIdx] : "";
      let idVal = idIdx > -1 ? row[idIdx] : "";
      const uuidVal = uuidIdx > -1 ? row[uuidIdx] : "";

      records.push({
        date: fechaIdx > -1 ? formatSheetDate(row[fechaIdx], timeZone) : "",
        etage: etageIdx > -1 ? row[etageIdx] : "",
        locataire: locataireIdx > -1 ? row[locataireIdx] : "",
        description: descVal,
        categorie: catIdx > -1 ? row[catIdx] : "",
        quantite: quantIdx > -1 ? row[quantIdx] : 0,
        tache: tacheIdx > -1 ? row[tacheIdx] : "",
        num_tache: numTacheIdx > -1 ? row[numTacheIdx] : "",
        num_bon: numBonIdx > -1 ? row[numBonIdx] : "",
        num_soumission: numSoumIdx > -1 ? row[numSoumIdx] : "",
        id_item: idVal,
        prix: prixIdx > -1 ? unitPriceFromCell(headers[prixIdx], row[prixIdx], quantIdx > -1 ? row[quantIdx] : "") : "",
        note: noteIdx > -1 ? row[noteIdx] : "",
        motif: motifIdx > -1 ? row[motifIdx] : "",
        produit_retire: retireIdx > -1 ? row[retireIdx] : "",
        zone: pointIdx.zone > -1 ? row[pointIdx.zone] : "",
        num_point: pointIdx.num_point > -1 ? row[pointIdx.num_point] : "",
        point: pointIdx.point > -1 ? row[pointIdx.point] : "",
        uuid: uuidVal
      });
    }
  }

  // Invertir para que los más recientes estén al principio (si la app asume eso)
  records.reverse();

  const options = {
    opciones: opcionesList,
    etage: etagesList,
    tache: tachesList,
    locataire: locatairesList,
    locataireEtages: locataireEtages,
    motif: motifsList
  };

  if (readOnly) {
    records.forEach(record => { record.prix = ""; });
    options.opciones.forEach(item => { delete item.prix; });
    return createJsonResponse({ status: 'success', readOnly: true, options: options, records: records, totalRecords: totalRecords });
  }
  return createJsonResponse({ status: 'success', options: options, records: records, totalRecords: totalRecords, notes: readNotes(ss), points: readPoints(ss) });
}

// "2, 3, 7; SS1" -> ["2", "3", "7", "SS1"]. Vacío, "Tous", "Toutes", "All" o "*" -> [] (todos los pisos).
function parseEtagesList(value) {
  const text = String(value === undefined || value === null ? "" : value).trim();
  if (text === "" || /^(tous|toutes|all|todos|\*)$/i.test(text)) return [];
  return text.split(/[,;\n]+/).map(part => part.trim()).filter(Boolean);
}

// ============================================================
// NOTAS
// ============================================================
// Un texto que empieza por =, +, - o @ se guardaría como fórmula: el apóstrofo lo deja como texto
function asPlainText(value) {
  const text = String(value === undefined || value === null ? '' : value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function readNotes(ss) {
  const sheet = getSheetByNameCaseInsensitive(ss, SHEET_NAME_NOTES);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
  const headers = values[0].map(h => String(h).trim());
  const cell = (row, name) => (headers.indexOf(name) > -1 ? row[headers.indexOf(name)] : '');
  return values.slice(1)
    .filter(row => String(cell(row, 'Id')).trim() !== '')
    .map(row => {
      const created = cell(row, 'Créée le');
      const done = cell(row, 'Terminée');
      return {
        id: String(cell(row, 'Id')).trim(),
        text: String(cell(row, 'Texte')),
        color: String(cell(row, 'Couleur') || 'note-blue'),
        completed: done === true || /^(true|vrai|1)$/i.test(String(done).trim()),
        timestamp: Object.prototype.toString.call(created) === '[object Date]' ? created.toISOString() : String(created || '')
      };
    });
}

// Aplica en orden los cambios enviados por la app: { op: 'save', id, note } crea o actualiza la fila
// de esa nota; { op: 'delete', id } la borra. Las columnas que la app no conoce no se tocan.
function applyNoteOperations(operations) {
  const sheet = getOrCreateSheetWithHeaders(SHEET_NAME_NOTES, NOTES_HEADERS);
  (operations || []).forEach(item => {
    const id = String((item && item.id) || '').trim();
    if (!id) return;
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim());
    const idCol = headers.indexOf('Id');
    if (idCol === -1) throw new Error("La pestaña Notes n'a pas de colonne Id");

    let rowIndex = -1;
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const ids = sheet.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0]).trim() === id) { rowIndex = i + 2; break; }
      }
    }

    if (item.op === 'delete') {
      if (rowIndex > -1) sheet.deleteRow(rowIndex);
      return;
    }
    if (item.op !== 'save' || !item.note) return;

    const note = item.note;
    const fields = {
      'Id': id,
      'Texte': asPlainText(note.text),
      'Couleur': String(note.color || 'note-blue'),
      'Terminée': note.completed === true,
      'Créée le': asPlainText(note.timestamp)
    };
    if (rowIndex > -1) {
      const current = sheet.getRange(rowIndex, 1, 1, headers.length).getValues()[0];
      const row = headers.map((h, c) => (Object.prototype.hasOwnProperty.call(fields, h) ? fields[h] : current[c]));
      sheet.getRange(rowIndex, 1, 1, headers.length).setValues([row]);
    } else {
      sheet.appendRow(headers.map(h => (Object.prototype.hasOwnProperty.call(fields, h) ? fields[h] : '')));
    }
  });
}

// Funciones Auxiliares
function getOrCreateSheetWithHeaders(sheetName, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = getSheetByNameCaseInsensitive(ss, sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    if (headers && headers.length > 0) {
      sheet.appendRow(headers);
    }
  } else if (sheet.getLastRow() === 0 && headers && headers.length > 0) {
    sheet.appendRow(headers);
  }
  return sheet;
}

function getSheetByNameCaseInsensitive(ss, name) {
  if (!ss) return null;
  const direct = ss.getSheetByName(name);
  if (direct) return direct;

  const target = String(name).trim().toLowerCase();
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    const sName = sheets[i].getName().trim().toLowerCase();
    if (sName === target || sName === target + 's' || sName + 's' === target) {
      return sheets[i];
    }
  }
  return null;
}

function createJsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================
// COPIA DE SEGURIDAD SEMANAL
// ============================================================
// Ejecutar installWeeklyBackup UNA vez desde el editor: crea una copia de la hoja cada lunes en la
// carpeta de Drive indicada. Solo se conservan las últimas copias; las más antiguas van a la papelera.
const BACKUP_FOLDER_NAME = "Lightman - Copies de sécurité";
const BACKUPS_TO_KEEP = 8;

// De las copias existentes devuelve las que sobran, dejando las más recientes
function backupsToTrash(items, keep) {
  return items.slice().sort((a, b) => b.created - a.created).slice(Math.max(0, keep));
}

function getBackupFolder() {
  const folders = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(BACKUP_FOLDER_NAME);
}

function backupSpreadsheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const folder = getBackupFolder();
  const prefix = ss.getName() + " - copie ";
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH-mm");
  DriveApp.getFileById(ss.getId()).makeCopy(prefix + stamp, folder);

  // Solo se limpian las copias que esta función creó, nunca otros archivos de la carpeta
  const copies = [];
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (file.getName().indexOf(prefix) === 0) {
      copies.push({ file: file, created: file.getDateCreated().getTime() });
    }
  }
  backupsToTrash(copies, BACKUPS_TO_KEEP).forEach(item => item.file.setTrashed(true));
}

function installWeeklyBackup() {
  ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getHandlerFunction() === 'backupSpreadsheet')
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger('backupSpreadsheet').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(3).create();
}
