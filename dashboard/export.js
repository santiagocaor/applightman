// Informe del tablero en un solo archivo HTML, para enviarlo por correo: se abre sin conexión y sin token.
// Lleva solo lo que se ve en el informe (cifras clave, gráficas como imágenes y sus tablas), nunca la URL
// de la hoja, el token ni los registros línea por línea. Sin DOM: el tablero le pasa lo que hay en pantalla.

const escape = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Solo imágenes incrustadas (data:image/...): el archivo no carga nada de internet
const safeImage = (src) => (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(String(src || '')) ? src : '');

// Una tabla: filas como lista de celdas, o { cells, kind } (kind: group · sub · total, para los totales)
function tableBody(table) {
    const firstNumber = table.numeric || 1;
    const head = table.columns.map((column, i) => `<th scope="col"${i > 0 && i < firstNumber ? ' class="text"' : ''}>${escape(column)}</th>`).join('');
    const body = table.rows.map(row => {
        const cells = Array.isArray(row) ? row : row.cells;
        const kind = Array.isArray(row) ? '' : String(row.kind || '').replace(/[^a-z]/g, '');
        return `<tr${kind ? ` class="${kind}"` : ''}>${cells.map((cell, i) => (i === 0
            ? `<th scope="row">${escape(cell)}</th>`
            : `<td${i < firstNumber ? ' class="text"' : ''}>${escape(typeof cell === 'number' ? cell.toLocaleString('fr-CA') : cell)}</td>`)).join('')}</tr>`;
    }).join('');
    return `${table.title ? `<h4>${escape(table.title)}</h4>` : ''}<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function tableHtml(card) {
    const tables = (card.tables || [card.table]).filter(table => table && Array.isArray(table.rows) && table.rows.length);
    if (!tables.length) return '';
    return `<details class="figures"><summary>Voir les chiffres</summary>${tables.map(tableBody).join('')}</details>`;
}

function cardHtml(card) {
    const image = safeImage(card.image);
    const visual = image
        ? `<img src="${image}" alt="${escape(card.alt || card.title)}">`
        : `<p class="empty">${escape(card.empty || 'Aucune donnée pour ces filtres.')}</p>`;
    return `<article class="card${card.wide ? ' wide' : ''}">
<h3>${escape(card.title)}</h3>${card.sub ? `<p class="sub">${escape(card.sub)}</p>` : ''}${card.key ? `<p class="key"><span></span>${escape(card.key)}</p>` : ''}
${visual}
${tableHtml(card)}
</article>`;
}

function kpiHtml(kpi) {
    // Un nombre largo (un artículo) en letra menor, para que se lea entero
    const long = String(kpi.value ?? '').length > 9 ? ' long' : '';
    return `<article class="kpi"><p class="kpi-label">${escape(kpi.label)}</p><p class="kpi-value${long}" title="${escape(kpi.value)}">${long ? escape(kpi.value).replace(/\//g, '/<wbr>') : escape(kpi.value)}</p>${kpi.note ? `<p class="kpi-note">${escape(kpi.note)}</p>` : ''}</article>`;
}

const STYLE = `
*{box-sizing:border-box}
body{margin:0;background:#f4f5f7;color:#1c2430;font-family:Outfit,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.4}
.page{max-width:1120px;margin:0 auto;padding:28px 20px 40px}
.brand{display:flex;align-items:center;gap:8px;margin:0 0 10px;font-size:.78rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#1b2a41}
.brand img{width:26px;height:26px}
.eyebrow{margin:0 0 2px;color:#636c79;font-size:.9rem;font-weight:600}
h1{margin:0;font-size:1.75rem;line-height:1.2}
.subtitle{margin:4px 0 0;color:#3f4856}
.meta{margin:6px 0 0;color:#636c79;font-size:.8rem}
.rule{height:2px;margin:16px 0 20px;background:#1b2a41;border:0}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:24px}
.kpi{display:flex;flex-direction:column;gap:6px;min-width:0;padding:14px 16px;background:#fff;border:1px solid #e4e7ec;border-radius:10px}
.kpi p{margin:0}
.kpi-label{color:#3f4856;font-size:.82rem;font-weight:600}
.kpi-value{overflow:hidden;color:#215da5;font-size:1.7rem;font-weight:700;line-height:1.15;text-overflow:ellipsis;white-space:nowrap}
.kpi-value.long{font-size:1.2rem;line-height:1.65}
.kpi-note{align-self:flex-start;margin-top:auto!important;padding:3px 10px;border-radius:999px;background:#f2f4f7;color:#3f4856;font-size:.74rem;font-weight:600}
section{margin-top:8px}
h2{margin:18px 0 12px;padding-left:12px;border-left:4px solid #215da5;font-size:1.2rem}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.card{min-width:0;padding:16px;background:#fff;border:1px solid #e4e7ec;border-radius:10px;break-inside:avoid}
.card.wide{grid-column:1/-1}
.card h3{margin:0;font-size:1rem}
.card .sub{margin:2px 0 0;color:#636c79;font-size:.8rem}
.key{display:flex;align-items:center;gap:6px;margin:2px 0 0;color:#636c79;font-size:.78rem}
.key span{width:10px;height:10px;border-radius:2px;background:#215da5}
.card img{display:block;width:100%;height:auto;margin-top:12px}
.empty{margin:24px 0;color:#636c79;text-align:center}
.figures{margin-top:10px;font-size:.82rem}
.figures summary{cursor:pointer;color:#215da5;font-weight:600}
table{width:100%;margin-top:8px;border-collapse:collapse}
th,td{padding:5px 8px;border-bottom:1px solid #e4e7ec;text-align:left}
td{text-align:right;font-variant-numeric:tabular-nums}
thead th{color:#636c79;font-weight:600}
thead th:not(:first-child){text-align:right}
td.text,thead th.text{text-align:left}
.figures h4{margin:14px 0 0;color:#636c79;font-size:.76rem;letter-spacing:.04em;text-transform:uppercase}
h4+table{table-layout:fixed}
h4+table thead th:first-child{width:36%}
h4+table th[scope=row]{overflow-wrap:anywhere}
tr.group{background:#f4f5f7}
tr.group th,tr.group td,tr.total th,tr.total td{font-weight:700}
tr.sub th{padding-left:22px;font-weight:400}
footer{margin-top:24px;color:#636c79;font-size:.78rem}
@media (max-width:760px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi-value.long{font-size:.95rem;white-space:normal}.grid{grid-template-columns:minmax(0,1fr)}h1{font-size:1.4rem}}
@media print{body{background:#fff}.page{padding:0}.figures{display:none}.card,.kpi{border-color:#d4d7dd}}
`;

// report: { title, eyebrow, subtitle, meta, logo, kpis: [{ label, value, note }],
//           sections: [{ title, cards: [{ title, sub, key, image, alt, wide, empty, table: { columns, rows } | tables: [{ title, columns, numeric, rows }] }] }] }
export function buildReportHtml(report) {
    const logo = safeImage(report.logo);
    const sections = (report.sections || [])
        .filter(section => section.cards && section.cards.length)
        .map(section => `<section><h2>${escape(section.title)}</h2><div class="grid">${section.cards.map(cardHtml).join('\n')}</div></section>`)
        .join('\n');
    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(report.documentTitle || report.title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main class="page">
<p class="brand">${logo ? `<img src="${logo}" alt="">` : ''}Lightman · Rapport d'éclairage</p>
${report.eyebrow ? `<p class="eyebrow">${escape(report.eyebrow)}</p>` : ''}
<h1>${escape(report.title)}</h1>
${report.subtitle ? `<p class="subtitle">${escape(report.subtitle)}</p>` : ''}
${report.meta ? `<p class="meta">${escape(report.meta)}</p>` : ''}
<hr class="rule">
<section class="kpis" aria-label="Indicateurs clés">${(report.kpis || []).map(kpiHtml).join('')}</section>
${sections}
${report.meta ? `<footer>${escape(report.meta)}</footer>` : ''}
</main>
</body>
</html>
`;
}

// Nombre de archivo a partir del título: sin acentos ni guiones largos (algunos navegadores y correos
// los cambian por « download ») y sin caracteres que los sistemas no aceptan
export function reportFileName(title) {
    const base = String(title || 'Rapport d\'eclairage')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u2013\u2014]/g, '-')
        .replace(/[\\/:*?"<>|]+/g, '-')
        .replace(/[^\x20-\x7e]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    return `${base || 'Rapport'}.html`;
}
