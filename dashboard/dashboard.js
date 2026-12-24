// dashboard/dashboard.js
// Tablero de dirección: lee la hoja Registros (por Apps Script, con la misma configuración que la app),
// la copia guardada por la app en este navegador o un CSV, y dibuja cifras clave, gráficas y tablas.
import * as D from './data.js';
import { buildReportHtml, reportFileName } from './export.js';
import { etageGroupKey, etageLabel } from '../js/utils.js';
import { chartColors, categoryColor, taskTone, areaFill, hoverShade, partialShade } from './palette.js';

// Conexión: la propia del tablero (Paramètres o enlace de lectura) o, si no hay, la de la app en este navegador
const KEYS = {
    appUrl: 'lightman_api_url',
    appToken: 'lightman_api_token',
    url: 'lightman_dashboard_api_url',
    token: 'lightman_dashboard_api_token',
    readToken: 'lightman_dashboard_read_token',
    shared: 'lightman_dashboard_shared',
    cache: 'lightman_cloud_records',
    // Opciones que guardó la app (entre ellas, los pisos de cada locataire)
    appOptions: 'lightman_app_options',
    theme: 'lightman_theme',
    // Nombre del edificio para el encabezado y el PDF: solo en este navegador, nunca en el repositorio
    building: 'lightman_dashboard_building'
};
const REQUEST_TIMEOUT_MS = 30000;
// Ancho útil de una gráfica impresa en A4 vertical con márgenes de 12 mm (186 mm ≈ 703 px):
// tarjeta a lo ancho o media columna, menos el relleno de la tarjeta
const PRINT_WIDTH = { wide: 676, half: 320 };
// Altura impresa de las gráficas mensuales; las de barras horizontales dependen de sus filas
const PRINT_HEIGHT = { monthly: 160, evolution: 190, tasks: 172, categorie: 130 };

const $ = (id) => document.getElementById(id);
const fmt = (value, digits = 0) => Number(value || 0).toLocaleString('fr-CA', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const storage = {
    get(key) { try { return localStorage.getItem(key) || ''; } catch { return ''; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* navegador sin almacenamiento */ } },
    json(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }
};

const state = {
    records: [],
    source: '',
    loadedAt: null,
    totalInSheet: null,
    period: '',
    tables: {},
    readOnly: false,
    articleLabels: new Map(),
    // { locataire: [pisos] } de la pestaña Locataire de la hoja
    locataireEtages: {},
    // Al imprimir se dibuja sin animación: si no, el papel recoge las gráficas a medio dibujar
    printing: false,
    // Al exportar en HTML: sin animación y en alta resolución (las gráficas se guardan como imágenes)
    exporting: false
};
const charts = {};

// --- Tema -------------------------------------------------------------------------------------

function isDark() {
    const theme = document.documentElement.dataset.theme;
    if (theme) return theme === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applySavedTheme() {
    const saved = storage.get(KEYS.theme);
    if (saved === 'dark' || saved === 'light') document.documentElement.dataset.theme = saved;
    updateThemeIcon();
}

function updateThemeIcon() {
    const icon = $('theme-btn')?.querySelector('.material-symbols-rounded');
    if (icon) icon.textContent = isDark() ? 'light_mode' : 'dark_mode';
}

function token(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// --- Carga de datos ---------------------------------------------------------------------------

// La conexión propia del tablero manda; si no existe, se usa la de la app (mismo navegador)
function connection() {
    const own = storage.get(KEYS.url);
    if (own) return { url: own, token: storage.get(KEYS.token) };
    return { url: storage.get(KEYS.appUrl), token: storage.get(KEYS.appToken) };
}

// Un enlace de lectura ("#u=…&k=…&b=…") se guarda en este navegador y se borra de la barra de direcciones
function importShareLink() {
    const shared = D.parseShareHash(window.location.hash);
    if (!shared) return;
    storage.set(KEYS.url, shared.url);
    storage.set(KEYS.token, shared.token);
    if (shared.building) storage.set(KEYS.building, shared.building);
    storage.set(KEYS.shared, '1');
    history.replaceState(null, '', window.location.pathname + window.location.search);
}

async function fetchLive() {
    const { url, token: apiToken } = connection();
    if (!url) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    setLoading(true);
    try {
        // Con token los datos se piden por POST, para que el token no viaje en la URL (como la app)
        const response = apiToken
            ? await fetch(url, { method: 'POST', body: JSON.stringify({ action: 'getData', token: apiToken }), signal: controller.signal })
            : await fetch(`${url}?action=getData`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Erreur HTTP ${response.status}`);
        const result = await response.json();
        if (result.status !== 'success') throw new Error(result.message || 'Erreur du serveur');
        state.readOnly = Boolean(result.readOnly);
        if (result.options && result.options.locataireEtages) state.locataireEtages = result.options.locataireEtages;
        setData(result.records || [], 'live', result.totalRecords);
        return true;
    } catch (error) {
        const reason = error.name === 'AbortError' ? 'délai dépassé' : error.message;
        setStatus(state.records.length
            ? `Connexion impossible (${reason}). Données affichées : ${sourceLabel()}.`
            : `Connexion impossible (${reason}).`);
        if (!state.records.length) showEmpty();
        return false;
    } finally {
        clearTimeout(timer);
        setLoading(false);
    }
}

function setLoading(on) {
    $('loading').hidden = !on;
    $('content').classList.toggle('is-refreshing', on && state.records.length > 0);
}

function sourceLabel() {
    if (state.source === 'live') return state.readOnly ? 'feuille Google Sheets (lecture seule)' : 'feuille Google Sheets';
    if (state.source === 'cache') return "copie enregistrée par l'app dans ce navigateur";
    if (state.source.startsWith('csv:')) return `fichier ${state.source.slice(4)}`;
    return '';
}

function setStatus(message) {
    $('source-status').textContent = message;
}

function setData(rawRecords, source, totalInSheet = null) {
    state.records = D.prepareRecords(rawRecords);
    state.source = source;
    state.loadedAt = new Date();
    state.totalInSheet = totalInSheet;

    const when = state.loadedAt.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });
    setStatus(`${fmt(state.records.length)} lignes · ${sourceLabel()} · ${when}`);

    if (!state.records.length) {
        showEmpty();
        return;
    }
    populateFilters();
    render();
}

function showEmpty() {
    $('content').hidden = true;
    $('empty').hidden = false;
    $('page-subtitle').textContent = '';
}

// --- Filtros ----------------------------------------------------------------------------------

const FILTER_FIELDS = ['locataire', 'etage', 'categorie', 'article'];
const FILTER_LABELS = { locataire: 'Locataire', etage: 'Étage', categorie: 'Catégorie', article: 'Article' };

// Nombre visible del valor de un filtro
function filterValueLabel(field, value) {
    if (field === 'etage') return etageLabel(value);
    if (field === 'article') return state.articleLabels.get(value) || value;
    return value;
}

function fillSelect(select, options, keepValue) {
    const placeholder = select.options[0] && select.options[0].value === '' ? select.options[0].cloneNode(true) : null;
    select.replaceChildren();
    if (placeholder) select.append(placeholder);
    options.forEach(({ value, label }) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        select.append(option);
    });
    select.value = [...select.options].some(option => option.value === keepValue) ? keepValue : (placeholder ? '' : (options[0]?.value || ''));
}

function populateFilters() {
    const periodSelect = $('f-period');
    fillSelect(periodSelect, D.periodOptions(state.records), state.period || D.defaultPeriod(state.records));
    state.period = periodSelect.value;

    const options = D.filterOptions(state.records);
    // Los artículos ya traen su nombre; el resto se muestra con filterValueLabel
    state.articleLabels = new Map(options.article.map(item => [item.value, item.label]));
    FILTER_FIELDS.forEach(field => {
        const select = $(`f-${field}`);
        if (field === 'article' || field === 'etage') return;
        fillSelect(select, options[field].map(value => ({ value, label: filterValueLabel(field, value) })), select.value);
    });
    updateEtageOptions();
    updateArticleOptions();
}

// El menú Étage solo lista los pisos del locataire elegido (según la hoja); si el piso elegido no es suyo,
// vuelve a « Tous les étages »
function updateEtageOptions() {
    const select = $('f-etage');
    const list = D.etageOptions(state.records, $('f-locataire').value, state.locataireEtages);
    fillSelect(select, list.map(value => ({ value, label: filterValueLabel('etage', value) })), select.value);
}

// El menú Article solo lista los artículos de la categoría elegida; si el artículo elegido no es de
// esa categoría, vuelve a « Tous les articles »
function updateArticleOptions() {
    const select = $('f-article');
    fillSelect(select, D.articleOptions(state.records, $('f-categorie').value), select.value);
}

function currentFilters() {
    const filters = {};
    FILTER_FIELDS.forEach(field => { filters[field] = $(`f-${field}`).value; });
    return filters;
}

function activeFilterText(filters) {
    const parts = FILTER_FIELDS
        .filter(field => filters[field])
        .map(field => {
            const value = filters[field];
            const label = filterValueLabel(field, value);
            return `${FILTER_LABELS[field]} : ${label}`;
        });
    return parts.length ? parts.join(' · ') : 'Tout le bâtiment, tous les locataires';
}

// --- Dibujo -----------------------------------------------------------------------------------

function render() {
    $('empty').hidden = true;
    $('content').hidden = false;

    updateEtageOptions();
    updateArticleOptions();
    const filters = currentFilters();
    const range = D.periodRange(state.period, state.records);
    const filtered = D.applyFilters(state.records, filters);
    const current = filtered.filter(record => D.inRange(record, range));
    const months = D.chartMonths(range, state.records);
    const start = D.trackingStart(state.records);

    const activeCount = FILTER_FIELDS.filter(field => filters[field]).length;
    $('filters-count').hidden = activeCount === 0;
    $('filters-count').textContent = String(activeCount);

    const building = storage.get(KEYS.building);
    $('page-title').textContent = `Rapport d'éclairage — ${D.rangeLabel(range)}`;
    $('page-subtitle').textContent = activeFilterText(filters);
    // El título de la pestaña es también el nombre que el navegador propone para el PDF
    document.title = ['Rapport d\'éclairage', building, D.rangeLabel(range)].filter(Boolean).join(' — ');
    renderChips(filters);

    // La clave « Le plus élevé » lleva el mismo azul que la barra destacada
    document.documentElement.style.setProperty('--chart-focus', chartColors(isDark()).focus);
    renderKpis(current, filtered, months, start, range);
    renderMonthly(filtered, months, start);
    renderEvolution(filtered, months);
    renderTasks(filtered, months);
    renderDocs(filtered, months);
    renderCategories(current);
    renderArticles(current);
    renderLocataires(current);
    renderEtages(current);
    renderPickEvolutions(filtered, months);

    const footer = 'Source : application Lightman, développée par Santiago Carmona';
    $('page-footer').textContent = footer;
    // En papel la misma información va en el encabezado, como en un documento
    $('print-meta').textContent = footer;
}

// Cifra que "cuenta" desde su valor anterior hasta el nuevo (sin animación al imprimir o si se prefiere)
function setNumber(element, value, digits = 0) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = Number(element.dataset.value || 0);
    element.dataset.value = String(value);
    if (state.printing || state.exporting || reduced || from === value) {
        element.textContent = fmt(value, digits);
        return;
    }
    const start = performance.now();
    const duration = 550;
    const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        element.textContent = fmt(from + (value - from) * eased, t < 1 ? 0 : digits);
        if (t < 1 && element.dataset.value === String(value)) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

// Las 4 cifras de Statistiques en la app: total, media mensual, piso y artículo más frecuentes.
// Sin comparación con otros meses; cada cifra lleva su nota en una pastilla gris.
function renderKpis(current, filtered, months, start, range) {
    const now = D.summary(current);
    setNumber($('k-bulbs'), now.bulbs);
    $('k-bulbs-note').textContent = D.rangeLabel(range);

    // Media ponderada: junio empezado el 8 cuenta como 0,77 de mes y el mes en curso no entra
    const { average, months: averageMonths } = D.averagePerMonth(filtered, months, start);
    setNumber($('k-average'), Math.round(average * 10) / 10, 1);
    const monthsText = fmt(averageMonths, Number.isInteger(Math.round(averageMonths * 10) / 10) ? 0 : 1);
    $('k-average-note').textContent = averageMonths ? `Sur ${monthsText} mois de suivi` : 'Pas encore de données';
    $('k-average-note').title = `${start ? `Début du suivi : ${D.dayLabel(start)}. ` : ''}Le premier mois compte au prorata des jours couverts ; le mois en cours n'est pas compté.`;

    const share = (value) => (now.bulbs ? Math.round((value / now.bulbs) * 100) : 0);
    const etage = D.rankBy(current, etageGroupKey, etageLabel)[0];
    setKpiText($('k-etage'), etage ? etage.label : '–');
    $('k-etage').title = etage ? etage.label : '';
    $('k-etage-note').textContent = etage ? `${fmt(etage.value)} ampoules (${fmt(share(etage.value))} % du total)` : 'Aucune donnée';

    const names = articleNames(current);
    const article = D.rankBy(current, record => record.id_item || record.description)[0];
    const articleName = article ? names.get(article.key) || article.key : '–';
    setKpiText($('k-article'), articleName);
    $('k-article').title = articleName;
    $('k-article-note').textContent = article
        ? `${fmt(article.value)} ampoules (${fmt(share(article.value))} %)${article.key !== articleName ? ` · ${article.key}` : ''}`
        : 'Aucune donnée';
}

// Nombre en una tarjeta: del tamaño de las cifras si cabe en una línea; si no, el mayor que quepa
function setKpiText(element, text) {
    element.textContent = text;
    // Para el papel (donde no se mide): letra menor si el nombre es largo
    element.classList.toggle('is-long', text.length > 9);
    fitKpiText(element);
}

function fitKpiText(element) {
    element.style.fontSize = '';
    if (!element.clientWidth) return;
    const max = parseFloat(getComputedStyle(element).fontSize);
    let size = max;
    while (element.scrollWidth > element.clientWidth && size > max * 0.5) {
        size -= 1;
        element.style.fontSize = `${size}px`;
    }
}

function articleNames(records) {
    const names = new Map();
    records.forEach(record => {
        const key = record.id_item || record.description;
        if (key && !names.has(key)) names.set(key, record.description || key);
    });
    return names;
}

// Filtros activos como etiquetas: tocar una la quita
function renderChips(filters) {
    const chips = FILTER_FIELDS.filter(field => filters[field]).map(field => {
        const value = filters[field];
        const label = filterValueLabel(field, value);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.setAttribute('aria-label', `Retirer le filtre ${FILTER_LABELS[field]} : ${label}`);
        const text = document.createElement('span');
        text.className = 'chip-label';
        const name = document.createElement('strong');
        name.textContent = `${FILTER_LABELS[field]} `;
        text.append(name, label);
        const close = document.createElement('span');
        close.className = 'material-symbols-rounded';
        close.setAttribute('aria-hidden', 'true');
        close.textContent = 'close';
        chip.append(text, close);
        chip.addEventListener('click', () => {
            $(`f-${field}`).value = '';
            refresh();
        });
        return chip;
    });
    $('active-chips').replaceChildren(...chips);
}

// Cambio de filtro: todo se redibuja a la vez, con un breve atenuado para que se note
function refresh() {
    const content = $('content');
    content.classList.add('is-updating');
    render();
    setTimeout(() => content.classList.remove('is-updating'), 180);
}

function applyBuilding() {
    const building = storage.get(KEYS.building);
    const eyebrow = $('eyebrow');
    eyebrow.textContent = building;
    eyebrow.hidden = !building;
    $('brand-building').textContent = building || 'Tableau de bord';
}

// Opciones comunes: tipografía, ejes de línea fina, sin rejilla discontinua, tooltip sobrio
function baseOptions({ horizontal = false, valueSuffix = 'ampoules' } = {}) {
    const text = token('--text-2');
    const grid = token('--hairline');
    const surface = token('--surface');
    // Gráficas verticales: eje Y con sus valores y líneas horizontales suaves (5 como mucho).
    // Barras horizontales: sin eje de valores, cada barra lleva su cifra.
    const valueAxis = horizontal
        ? { beginAtZero: true, grace: '12%', grid: { display: false }, border: { display: false }, ticks: { display: false } }
        : {
            beginAtZero: true,
            grace: '12%',
            grid: { color: grid, drawTicks: false },
            border: { display: false },
            ticks: {
                color: token('--text-3'),
                font: { family: 'Outfit', size: state.printing ? 9 : 11 },
                padding: 8,
                precision: 0,
                maxTicksLimit: 5,
                callback: (value) => fmt(value)
            }
        };
    const categoryAxis = {
        grid: { display: false },
        border: { color: grid },
        ticks: { color: text, font: { family: 'Outfit', size: 12 }, autoSkip: false }
    };
    return {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: horizontal ? 'y' : 'x',
        animation: state.printing || state.exporting ? false : { duration: 250 },
        // Al pasar el puntero o tocar: se resalta toda la columna (o la fila), con su cifra en el globo
        interaction: { mode: 'index', intersect: false, axis: horizontal ? 'y' : 'x' },
        transitions: { active: { animation: { duration: 180 } } },
        layout: { padding: { right: horizontal ? 36 : 4, top: horizontal ? 0 : 6 } },
        scales: horizontal ? { x: valueAxis, y: categoryAxis } : { x: categoryAxis, y: valueAxis },
        plugins: {
            legend: { display: false },
            tooltip: {
                backgroundColor: surface,
                titleColor: token('--text'),
                bodyColor: text,
                footerColor: token('--text'),
                footerFont: { family: 'Outfit', weight: '600' },
                borderColor: grid,
                borderWidth: 1,
                padding: 10,
                cornerRadius: 10,
                titleFont: { family: 'Outfit', weight: '600' },
                bodyFont: { family: 'Outfit' },
                callbacks: {
                    label: (context) => ` ${fmt(horizontal ? context.parsed.x : context.parsed.y)} ${valueSuffix}`
                }
            },
            datalabels: {
                color: text,
                // Las cifras son el dato: en pantalla, más grandes que los ejes (en papel, como antes)
                font: { family: 'Outfit', weight: '600', size: state.printing ? 11 : 12 },
                anchor: 'end',
                align: horizontal ? 'right' : 'top',
                offset: 2,
                clamp: true,
                formatter: (value) => fmt(value)
            }
        }
    };
}

function drawChart(key, config, ariaLabel, table) {
    state.tables[key] = table;
    const canvas = $(`c-${key}`);
    const box = canvas.parentElement;
    box.querySelector('.chart-empty')?.remove();
    canvas.setAttribute('aria-label', ariaLabel);
    refreshTableView(key);

    if (charts[key]) {
        charts[key].destroy();
        delete charts[key];
    }
    if (table.rows.length === 0) {
        canvas.hidden = true;
        const message = document.createElement('p');
        message.className = 'chart-empty';
        message.textContent = 'Aucune donnée pour ces filtres.';
        box.append(message);
        return;
    }
    canvas.hidden = false;
    if (typeof Chart === 'undefined') {
        // Sin las librerías (sin conexión), las cifras siguen disponibles en la vista de tabla
        canvas.hidden = true;
        const message = document.createElement('p');
        message.className = 'chart-empty';
        message.textContent = 'Graphique indisponible hors ligne : utilisez « Tableau ».';
        box.append(message);
        return;
    }
    const plugins = typeof ChartDataLabels === 'undefined' ? [] : [ChartDataLabels];
    // Para el archivo HTML: el doble de píxeles, para que la imagen se vea nítida
    const options = state.exporting ? { ...config.options, devicePixelRatio: 2 } : config.options;
    charts[key] = new Chart(canvas, { ...config, options, plugins: [...plugins, ...(config.plugins || [])] });
}

// Altura de una gráfica de barras horizontales: una franja por fila más el eje
function setHorizontalHeight(key, rows) {
    $(`c-${key}`).parentElement.style.height = `${Math.max(1, rows) * 32 + 34}px`;
}

function barDataset(values, colors) {
    const dark = isDark();
    return {
        data: values,
        backgroundColor: colors,
        hoverBackgroundColor: colors.map(color => hoverShade(color, dark)),
        borderRadius: 4,
        borderSkipped: 'start',
        maxBarThickness: 24,
        categoryPercentage: 0.8,
        barPercentage: 0.9
    };
}

function renderMonthly(filtered, months, start) {
    const series = D.monthlySeries(filtered, months);
    const neutral = neutralColors(isDark());
    // Meses incompletos (inicio del seguimiento, mes en curso): barra más clara y « partiel » bajo el mes,
    // para que no se lean como una caída. Nunca cuentan como « Le plus élevé ».
    const partial = D.partialMonths(state.records, months);
    const isPartial = (i) => partial.has(series[i].month);
    const surface = token('--surface');
    // Solo el mes con más reemplazos en tinta oscura, los demás en gris (contexto)
    const colors = peakColors(series.map(item => item.bulbs), neutral, isPartial)
        .map((color, i) => (isPartial(i) ? partialShade(color, surface) : color));
    // La misma media que la tarjeta « Moyenne mensuelle » (primer mes al prorata, sin el mes en curso)
    const { average, months: averageMonths } = D.averagePerMonth(filtered, months, start);
    const averageText = fmt(Math.round(average * 10) / 10, 1);
    const showAverage = averageMonths > 0 && series.length > 1;
    const options = baseOptions();
    options.plugins.tooltip.callbacks.title = (items) => {
        const month = series[items[0].dataIndex].month;
        return partial.has(month) ? `${D.monthLabel(month)} · ${partial.get(month)}` : D.monthLabel(month);
    };
    if (showAverage) {
        options.plugins.tooltip.callbacks.footer = () => `Moyenne mensuelle : ${averageText}`;
        // Sitio a la derecha para la etiqueta de la línea
        options.layout.padding.right = state.printing || window.innerWidth < 600 ? 44 : 64;
    }
    options.scales.x.ticks = monthTicks(options);
    const dataset = barDataset(series.map(item => item.bulbs), colors);
    // Un contorno fino en gris de contexto: la barra clara no se pierde en el fondo
    dataset.borderColor = series.map((item, i) => (isPartial(i) ? neutral.muted : 'transparent'));
    dataset.borderWidth = series.map((item, i) => (isPartial(i) ? 1 : 0));
    drawChart('monthly', {
        type: 'bar',
        data: {
            labels: series.map(item => (partial.has(item.month) ? [D.shortMonthLabel(item.month), 'partiel'] : D.shortMonthLabel(item.month))),
            datasets: [dataset]
        },
        plugins: showAverage ? [averageLine(average, averageText)] : [],
        options
    }, `Ampoules remplacées par mois : ${series.map(item => `${D.monthLabel(item.month)} ${item.bulbs}`).join(', ')}${showAverage ? ` ; moyenne mensuelle ${averageText}` : ''}`, {
        columns: ['Mois', 'Ampoules'],
        rows: series.map(item => [partial.has(item.month) ? `${D.monthLabel(item.month)} (${partial.get(item.month)})` : D.monthLabel(item.month), item.bulbs])
    });
}

// Meses del eje X siempre horizontales; en el teléfono, letra un poco menor (y se saltan si no caben)
function monthTicks(options) {
    return { ...options.scales.x.ticks, maxRotation: 0, autoSkip: true, autoSkipPadding: 4, font: { family: 'Outfit', size: window.innerWidth < 600 && !state.printing ? 10 : 12 } };
}

// Línea punteada de la media mensual sobre las columnas, con su valor a la derecha del área de la gráfica
function averageLine(value, text) {
    return {
        id: 'averageLine',
        afterDatasetsDraw(chart) {
            const { ctx, chartArea, scales } = chart;
            const y = scales.y.getPixelForValue(value);
            if (!Number.isFinite(y) || y < chartArea.top || y > chartArea.bottom) return;
            const ink = token('--text-2');
            ctx.save();
            ctx.strokeStyle = ink;
            ctx.lineWidth = 1.5;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(chartArea.left, y);
            ctx.lineTo(chartArea.right, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = ink;
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            const size = state.printing || window.innerWidth < 600 ? 9 : 11;
            ctx.font = `600 ${size}px Outfit, sans-serif`;
            // Sin sitio (teléfono, papel): « Moy. »
            ctx.fillText(chart.width - chartArea.right < 60 ? 'Moy.' : 'Moyenne', chartArea.right + 6, y - size * 0.6);
            ctx.font = `700 ${size + 1}px Outfit, sans-serif`;
            ctx.fillText(text, chartArea.right + 6, y + size * 0.65);
            ctx.restore();
        }
    };
}

// Barras de un solo dato: el valor destacado en el azul de base, el resto en azul grisáceo de contexto
function neutralColors(dark) {
    const palette = chartColors(dark);
    return { ink: palette.focus, muted: palette.context };
}

// Resalta solo las barras con el valor más alto (empates incluidos); "Autres" y "Non assigné" no cuentan
function peakColors(values, neutral, ignore = () => false) {
    const max = Math.max(0, ...values.filter((value, i) => !ignore(i)));
    return values.map((value, i) => (max > 0 && value === max && !ignore(i) ? neutral.ink : neutral.muted));
}

function rankingColors(rows, neutral, ignore = () => false) {
    const colors = peakColors(rows.map(row => row.value), neutral, i => ignore(rows[i]));
    return (row) => colors[rows.indexOf(row)];
}

function legendOptions() {
    return {
        display: true,
        position: 'bottom',
        labels: { color: token('--text-2'), font: { family: 'Outfit', size: 12 }, usePointStyle: true, boxWidth: 8, boxHeight: 8, padding: 16 }
    };
}

// Una franja por categoría, una debajo de otra, cada una con su escala: una categoría mucho más usada
// (Flux Compact) ya no aplasta a las demás contra el eje, y la tendencia de cada una se lee sola.
// Cada punto lleva su cifra; el nombre y el total de la categoría van a la izquierda de su franja.

function renderEvolution(filtered, months) {
    const { categories, series } = D.monthlyByCategory(filtered, months);
    const dark = isDark();
    const surface = token('--surface');
    const base = baseOptions();
    const color = (name) => categoryColor(name, dark);
    const axisId = (i) => `y${i}`;
    // Margen para los nombres: más estrecho en el teléfono, y los meses sin inclinar
    const gutter = window.innerWidth < 600 ? 86 : 118;
    // offset: medio mes de aire a cada lado, así la primera cifra no toca los nombres
    const scales = { x: { ...base.scales.x, offset: true, ticks: { ...base.scales.x.ticks, autoSkip: true, maxRotation: 0 } } };
    // Chart.js apila desde abajo: se declaran al revés para que la categoría más usada quede arriba
    [...categories.keys()].reverse().forEach((i) => {
        scales[axisId(i)] = {
            type: 'linear',
            // Mismo "stack": Chart.js apila estos ejes, uno por franja, con el mismo alto
            stack: 'categories',
            stackWeight: 1,
            beginAtZero: true,
            // En papel las franjas son bajas: más aire arriba para la cifra de cada punto
            grace: state.printing ? '100%' : '45%',
            grid: { display: false },
            border: { display: false },
            ticks: { display: false }
        };
    });
    const total = (name) => series[name].reduce((sum, value) => sum + value, 0);
    // Nombre y total de cada categoría en el margen izquierdo, a la altura de su franja
    const bandNames = {
        id: 'bandNames',
        // Separación muy suave entre franjas, debajo de las líneas y de sus cifras
        beforeDatasetsDraw(chart) {
            const { ctx, chartArea } = chart;
            ctx.save();
            ctx.strokeStyle = token('--hairline');
            ctx.lineWidth = 1;
            categories.forEach((name, i) => {
                const scale = chart.scales[axisId(i)];
                if (!scale || i === categories.length - 1) return;
                ctx.beginPath();
                ctx.moveTo(chartArea.left - gutter + 4, Math.round(scale.bottom) + 0.5);
                ctx.lineTo(chartArea.right, Math.round(scale.bottom) + 0.5);
                ctx.stroke();
            });
            ctx.restore();
        },
        afterDraw(chart) {
            const { ctx, chartArea } = chart;
            ctx.save();
            ctx.textBaseline = 'middle';
            categories.forEach((name, i) => {
                const scale = chart.scales[axisId(i)];
                if (!scale) return;
                const middle = (scale.top + scale.bottom) / 2;
                const x = chartArea.left - gutter + 4;
                ctx.fillStyle = color(name);
                ctx.beginPath();
                ctx.arc(x + 4, middle - 8, 4, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = token('--text');
                ctx.font = `600 ${state.printing ? 12 : 13}px Outfit, system-ui, sans-serif`;
                ctx.fillText(truncate(name, gutter < 100 ? 10 : 14), x + 14, middle - 8);
                ctx.fillStyle = token('--text-3');
                ctx.font = '500 11px Outfit, system-ui, sans-serif';
                ctx.fillText(`${fmt(total(name))} au total`, x + 14, middle + 8);
            });
            ctx.restore();
        }
    };
    const box = $('c-evolution').parentElement;
    if (!state.printing) box.style.height = `${Math.max(1, categories.length) * 74 + 40}px`;
    drawChart('evolution', {
        type: 'line',
        data: {
            labels: months.map(D.shortMonthLabel),
            datasets: categories.map((name, i) => ({
                ...lineDataset(name, series[name], color(name), surface),
                yAxisID: axisId(i),
                pointRadius: 3
            }))
        },
        plugins: [bandNames],
        options: {
            ...base,
            layout: { padding: { left: gutter, right: 12, top: 4 } },
            scales,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                ...base.plugins,
                legend: { display: false },
                tooltip: {
                    ...base.plugins.tooltip,
                    usePointStyle: true,
                    callbacks: {
                        title: (items) => D.monthLabel(months[items[0].dataIndex]),
                        label: (context) => ` ${context.dataset.label} : ${fmt(context.parsed.y)}`
                    }
                },
                datalabels: {
                    ...base.plugins.datalabels,
                    align: 'top',
                    offset: 1,
                    font: { family: 'Outfit', weight: '600', size: state.printing ? 9 : 12 },
                    // Fondo de la tarjeta detrás de la cifra: si roza la separación de la franja, se sigue leyendo
                    backgroundColor: surface,
                    padding: { top: 0, bottom: 0, left: 2, right: 2 },
                    borderRadius: 3,
                    // Cada franja es una sola línea: todas las cifras caben (sin los ceros)
                    display: (context) => context.dataset.data[context.dataIndex] > 0
                }
            }
        }
    }, `Ampoules par mois et par catégorie : ${categories.map(name => `${name} ${series[name].join(', ')}`).join(' ; ')}`, {
        columns: ['Mois', ...categories],
        rows: months.map((month, i) => [D.monthLabel(month), ...categories.map(name => series[name][i])])
    });
}

function renderTasks(filtered, months) {
    const rows = D.monthlyByTask(filtered, months);
    const dark = isDark();
    const neutral = neutralColors(dark);
    const hasOther = rows.some(row => row.autre > 0);
    const parts = [
        { key: 'bon', label: 'Bons de travail', color: taskTone('bon', dark) },
        { key: 'tournee', label: 'Tournées', color: taskTone('tournee', dark) },
        ...(hasOther ? [{ key: 'autre', label: 'Autres', color: neutral.muted }] : [])
    ];
    const totals = rows.map(row => row.bon + row.tournee + row.autre);
    // Columnas agrupadas: cada tipo de tarea parte de cero, así se compara mes a mes;
    // el total del mes va en el globo
    const options = baseOptions();
    options.plugins.legend = legendOptions();
    options.plugins.legend.labels.pointStyle = 'rect';
    options.plugins.tooltip.callbacks.title = (items) => D.monthLabel(rows[items[0].dataIndex].month);
    options.plugins.tooltip.callbacks.label = (context) => ` ${parts[context.datasetIndex].label} : ${fmt(context.parsed.y)}`;
    options.plugins.tooltip.callbacks.footer = (items) => `Total : ${fmt(totals[items[0].dataIndex])} ampoules`;
    options.scales.x.ticks = monthTicks(options);
    // En la leyenda, las ampoules de cada tipo en toda la ventana, con su unidad: « Tournées · 420 ampoules »
    const partTotal = (part) => rows.reduce((sum, row) => sum + row[part.key], 0);
    // La cifra sobre cada columna (sin los ceros)
    options.plugins.datalabels = {
        ...options.plugins.datalabels,
        font: { family: 'Outfit', weight: '600', size: valueLabelSize() },
        display: (context) => context.dataset.data[context.dataIndex] > 0
    };
    drawChart('tasks', {
        type: 'bar',
        data: {
            labels: rows.map(row => D.shortMonthLabel(row.month)),
            datasets: parts.map(part => ({
                label: `${part.label} · ${fmt(partTotal(part))} ampoules`,
                data: rows.map(row => row[part.key]),
                backgroundColor: part.color,
                hoverBackgroundColor: hoverShade(part.color, dark),
                borderRadius: 4,
                borderSkipped: 'start',
                // Las columnas de un mes juntas, con un hueco de pocos píxeles; más aire entre meses
                categoryPercentage: state.printing || window.innerWidth < 600 ? 0.8 : 0.5,
                barPercentage: 0.92
            }))
        },
        options
    }, `Ampoules par type de tâche et par mois : ${rows.map((row, i) => `${D.monthLabel(row.month)} ${row.bon} en bons, ${row.tournee} en tournées, total ${totals[i]}`).join(' ; ')}`, {
        columns: ['Mois', ...parts.map(part => part.label), 'Total'],
        rows: rows.map((row, i) => [D.monthLabel(row.month), ...parts.map(part => row[part.key]), totals[i]])
    });
}

function renderRanking(key, rows, colorOf, title, firstColumn) {
    setHorizontalHeight(key, rows.length);
    const options = baseOptions({ horizontal: true });
    drawChart(key, {
        type: 'bar',
        // En papel y en el teléfono la columna es estrecha: nombres más cortos, con « … » (el nombre
        // completo está en el globo y en la tabla)
        data: { labels: rows.map(row => truncate(row.label, state.printing ? 20 : window.innerWidth < 600 ? 18 : 34)), datasets: [barDataset(rows.map(row => row.value), rows.map(colorOf))] },
        options: {
            ...options,
            plugins: {
                ...options.plugins,
                tooltip: { ...options.plugins.tooltip, callbacks: { ...options.plugins.tooltip.callbacks, title: (items) => rows[items[0].dataIndex].label } }
            }
        }
    }, `${title} : ${rows.map(row => `${row.label} ${row.value}`).join(', ')}`, {
        columns: [firstColumn, 'Ampoules'],
        rows: rows.map(row => [row.label, row.value])
    });
}

// Cifras sobre las columnas agrupadas: en el teléfono las columnas son estrechas, más pequeñas
function valueLabelSize() {
    if (state.printing) return 8;
    return window.innerWidth < 600 ? 10 : 12;
}

function truncate(label, max) {
    const value = String(label);
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// Pocas categorías: columnas verticales, que llenan la tarjeta en vez de dejar espacio vacío a la derecha
function renderCategories(current) {
    const dark = isDark();
    const rows = D.rankBy(current, record => record.categorie);
    const options = baseOptions();
    // Es un reparto: cada columna lleva también su parte del total
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    const pct = (value) => `${fmt(total ? Math.round(value / total * 100) : 0)} %`;
    options.plugins.tooltip.callbacks.title = (items) => rows[items[0].dataIndex].label;
    options.plugins.tooltip.callbacks.label = (context) => ` ${fmt(context.parsed.y)} ampoules · ${pct(context.parsed.y)}`;
    // En papel la columna es estrecha: la parte va en una segunda línea
    options.plugins.datalabels = { ...options.plugins.datalabels, formatter: (value) => (state.printing ? `${fmt(value)}\n${pct(value)}` : `${fmt(value)} · ${pct(value)}`), textAlign: 'center' };
    // Sitio arriba para las dos líneas en papel
    if (state.printing) {
        options.scales.y.grace = '45%';
        options.layout.padding.top = 12;
    }
    // Nombres siempre horizontales (en papel la columna es estrecha: letra un poco menor)
    options.scales.x.ticks = { ...options.scales.x.ticks, maxRotation: 0, font: { family: 'Outfit', size: state.printing ? 10 : 12 } };
    const dataset = barDataset(rows.map(row => row.value), rows.map(row => categoryColor(row.key, dark)));
    dataset.maxBarThickness = 56;
    drawChart('categorie', {
        type: 'bar',
        data: { labels: rows.map(row => row.label), datasets: [dataset] },
        options
    }, `Ampoules par catégorie : ${rows.map(row => `${row.label} ${row.value}`).join(', ')}`, {
        columns: ['Catégorie', 'Ampoules', 'Part'],
        rows: rows.map(row => [row.label, row.value, pct(row.value)])
    });
}

function renderArticles(current) {
    const neutral = neutralColors(isDark());
    const names = articleNames(current);
    // Solo los 8 primeros, sin barra « Autres »
    const rows = D.rankBy(current, record => record.id_item || record.description, key => names.get(key) || key).slice(0, 8);
    renderRanking('articles', rows, rankingColors(rows, neutral), 'Articles les plus remplacés', 'Article');
}

// En pantalla ancha va al lado de « Étages les plus actifs »: columnas verticales que llenan la tarjeta,
// sin hueco debajo. En el teléfono y en papel la tarjeta está sola: barras horizontales, como antes.
const SIDE_BY_SIDE = window.matchMedia('(min-width: 1100px)');

function renderLocataires(current) {
    const neutral = neutralColors(isDark());
    const rows = D.rankBy(current, record => record.locataire || 'Non assigné');
    const colorOf = rankingColors(rows, neutral, row => row.label === 'Non assigné');
    const box = $('c-locataire').parentElement;
    const vertical = SIDE_BY_SIDE.matches && !state.printing;
    box.classList.toggle('chart-fill', vertical);
    if (!vertical) {
        renderRanking('locataire', rows, colorOf, 'Ampoules par locataire', 'Locataire');
        return;
    }
    box.style.height = '';
    const options = baseOptions();
    options.plugins.tooltip.callbacks.title = (items) => rows[items[0].dataIndex].label;
    // Muchos locataires: nombres más cortos y letra un punto menor, para que no se toquen
    const crowded = rows.length > 6;
    options.scales.x.ticks = { ...options.scales.x.ticks, maxRotation: 0, font: { family: 'Outfit', size: crowded ? 10 : 11 } };
    const dataset = barDataset(rows.map(row => row.value), rows.map(colorOf));
    dataset.maxBarThickness = 44;
    drawChart('locataire', {
        type: 'bar',
        data: { labels: rows.map(row => wrapLabel(row.label, crowded ? 9 : 14)), datasets: [dataset] },
        options
    }, `Ampoules par locataire : ${rows.map(row => `${row.label} ${row.value}`).join(', ')}`, {
        columns: ['Locataire', 'Ampoules'],
        rows: rows.map(row => [row.label, row.value])
    });
}

// Nombre en dos líneas como mucho, cortado por palabras, para que quepa bajo una columna
function wrapLabel(label, width) {
    const lines = [];
    String(label).split(/\s+/).forEach(word => {
        const last = lines[lines.length - 1];
        if (last !== undefined && `${last} ${word}`.length <= width) lines[lines.length - 1] = `${last} ${word}`;
        else lines.push(word);
    });
    if (lines.length <= 2) return lines;
    return [lines[0], truncate(lines.slice(1).join(' '), width)];
}

function renderEtages(current) {
    const neutral = neutralColors(isDark());
    // Solo los 10 primeros, sin barra « Autres »
    const rows = D.rankBy(current, etageGroupKey, etageLabel).slice(0, 10);
    renderRanking('etage', rows, rankingColors(rows, neutral), 'Étages les plus actifs', 'Étage');
}

// --- Gráficas que vienen de Statistiques en la app (solo en pantalla: el PDF sigue en 2 páginas) ----

// Bons de travail y tournées distintos por mes: columnas agrupadas, como « selon le type de tâche »
function renderDocs(filtered, months) {
    const { rows, totalBons, totalTournees } = D.monthlyDocuments(filtered, months);
    const dark = isDark();
    const parts = [
        // Con su unidad, para no confundirla con « selon le type de tâche », que cuenta ampoules
        { key: 'bons', label: `Bons de travail · ${fmt(totalBons)} documents`, column: 'Bons de travail', color: taskTone('bon', dark) },
        { key: 'tournees', label: `Tournées · ${fmt(totalTournees)} documents`, column: 'Tournées', color: taskTone('tournee', dark) }
    ];
    const options = baseOptions({ valueSuffix: 'documents' });
    options.plugins.legend = legendOptions();
    options.plugins.legend.labels.pointStyle = 'rect';
    options.plugins.tooltip.callbacks.title = (items) => D.monthLabel(rows[items[0].dataIndex].month);
    options.plugins.tooltip.callbacks.label = (context) => ` ${parts[context.datasetIndex].column} : ${fmt(context.parsed.y)}`;
    options.scales.x.ticks = monthTicks(options);
    options.plugins.datalabels = {
        ...options.plugins.datalabels,
        font: { family: 'Outfit', weight: '600', size: valueLabelSize() },
        display: (context) => context.dataset.data[context.dataIndex] > 0
    };
    drawChart('docs', {
        type: 'bar',
        data: {
            labels: months.map(D.shortMonthLabel),
            datasets: parts.map(part => ({
                label: part.label,
                data: rows.map(row => row[part.key]),
                backgroundColor: part.color,
                hoverBackgroundColor: hoverShade(part.color, dark),
                borderRadius: 4,
                borderSkipped: 'start',
                categoryPercentage: state.printing || window.innerWidth < 600 ? 0.8 : 0.5,
                barPercentage: 0.92
            }))
        },
        options
    }, `Bons de travail et tournées par mois : ${rows.map(row => `${D.monthLabel(row.month)} ${row.bons} bons, ${row.tournees} tournées`).join(' ; ')}`, {
        columns: ['Mois', 'Bons de travail', 'Tournées'],
        rows: totalBons + totalTournees === 0 ? [] : rows.map(row => [D.monthLabel(row.month), row.bons, row.tournees])
    });
}

// Evolución mensual de un locataire, un piso o un artículo elegido (y, para los artículos, otro para comparar)
const EVOLUTIONS = [
    { key: 'evo-locataire', picks: ['pick-locataire'], keyOf: (record) => record.locataire || 'Non assigné', column: 'Locataire' },
    { key: 'evo-etage', picks: ['pick-etage'], keyOf: etageGroupKey, labelOf: etageLabel, column: 'Étage' }
];

function pickKey(id) {
    return `lightman_dashboard_${id}`;
}

function fillPick(select, choices, value, emptyLabel = null) {
    const options = choices.map(choice => new Option(choice.label, choice.key));
    if (emptyLabel) options.unshift(new Option(emptyLabel, ''));
    select.replaceChildren(...options);
    select.value = value;
    select.disabled = choices.length === 0;
}

function renderEvolutionPick(config, filtered, months) {
    const names = config.withNames ? articleNames(filtered) : null;
    const labelOf = names ? (key) => names.get(key) || key : (config.labelOf || ((key) => key));
    const choices = D.choiceList(filtered, config.keyOf, labelOf);
    const [selectA, selectB] = config.picks.map($);
    const a = D.pickChoice(choices, storage.get(pickKey(config.picks[0])));
    fillPick(selectA, choices, a);
    let b = '';
    if (selectB) {
        const others = choices.filter(choice => choice.key !== a);
        const saved = storage.get(pickKey(config.picks[1]));
        b = others.some(choice => choice.key === saved) ? saved : '';
        fillPick(selectB, others, b, '— Sans comparaison —');
    }

    // El elegido en el azul de base y el de comparación en celeste punteado
    const palette = chartColors(isDark());
    const colors = [palette.focus, palette.compare];
    const surface = token('--surface');
    const selected = [a, b].filter(Boolean);
    const label = (key) => (choices.find(choice => choice.key === key) || { label: key }).label;
    const series = selected.map(key => D.monthlyFor(filtered, months, config.keyOf, key));
    const options = lineOptions(months);
    options.plugins.legend.display = selected.length > 1;
    options.plugins.tooltip.callbacks.label = (context) => ` ${label(selected[context.datasetIndex])} : ${fmt(context.parsed.y)}`;
    drawChart(config.key, {
        type: 'line',
        data: {
            labels: months.map(D.shortMonthLabel),
            datasets: selected.map((key, i) => lineDataset(truncate(label(key), 40), series[i], colors[i], surface, { area: i === 0, dashed: i === 1 }))
        },
        options
    }, `Ampoules par mois, ${selected.map((key, i) => `${label(key)} : ${series[i].join(', ')}`).join(' ; ')}`, {
        columns: ['Mois', ...selected.map(label)],
        rows: selected.length === 0 ? [] : months.map((month, i) => [D.monthLabel(month), ...series.map(values => values[i])])
    });
}

function renderPickEvolutions(filtered, months) {
    EVOLUTIONS.forEach(config => renderEvolutionPick(config, filtered, months));
}

function bindEvolutionPicks() {
    EVOLUTIONS.forEach(config => config.picks.forEach(id => {
        $(id).addEventListener('change', (event) => {
            storage.set(pickKey(id), event.target.value);
            refresh();
        });
    }));
}

// Opciones comunes de las gráficas de líneas por mes: cifra sobre cada punto, leyenda abajo
function lineOptions(months) {
    const options = baseOptions();
    options.interaction = { mode: 'index', intersect: false };
    options.plugins.legend = legendOptions();
    options.plugins.tooltip.usePointStyle = true;
    options.plugins.tooltip.callbacks.title = (items) => D.monthLabel(months[items[0].dataIndex]);
    options.plugins.datalabels = {
        ...options.plugins.datalabels,
        // Con dos líneas, la cifra de la más baja va debajo del punto para no montarse con la otra
        align: (context) => {
            const value = context.dataset.data[context.dataIndex];
            const datasets = context.chart.data.datasets;
            const below = datasets.some((other, i) => i !== context.datasetIndex && other.data[context.dataIndex] > value);
            return below ? 'bottom' : 'top';
        },
        display: isKeyPoint
    };
    return options;
}

// Cifras solo en los puntos clave de una línea: el último mes, el máximo y el mínimo (el primero de cada
// uno si se repiten). Las demás se ven en el globo y en la tabla.
function isKeyPoint(context) {
    const data = context.dataset.data;
    const i = context.dataIndex;
    if (i === data.length - 1) return true;
    const value = data[i];
    if (!(value > 0)) return false;
    const positive = data.filter(item => item > 0);
    return i === data.indexOf(Math.max(...positive)) || i === data.indexOf(Math.min(...positive));
}

function lineDataset(label, data, color, surface, { area = false, dashed = false } = {}) {
    return {
        label,
        data,
        borderColor: color,
        // Con area: relleno degradado bajo la línea (el punto conserva el color pleno)
        backgroundColor: area ? areaFill(color) : color,
        pointBackgroundColor: color,
        fill: area ? 'origin' : false,
        borderDash: dashed ? [6, 4] : [],
        borderWidth: 2,
        pointStyle: 'circle',
        pointRadius: 4,
        pointHoverRadius: 7,
        pointBorderColor: surface,
        pointBorderWidth: 2,
        pointHoverBorderWidth: 3,
        borderJoinStyle: 'round',
        tension: 0
    };
}

// --- Navegación por secciones: marca la sección que se está viendo -------------------------------

function bindSectionNav() {
    const links = [...document.querySelectorAll('#section-nav a')];
    const sections = links.map(link => document.querySelector(link.getAttribute('href'))).filter(Boolean);
    if (!sections.length || !('IntersectionObserver' in window)) return;
    const mark = (id) => links.forEach(link => {
        if (link.getAttribute('href') === `#${id}`) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
    });
    const visible = new Map();
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => visible.set(entry.target.id, entry.isIntersecting));
        // La primera sección visible de arriba abajo es la actual
        const current = sections.find(section => visible.get(section.id));
        if (current) mark(current.id);
    }, { rootMargin: '-15% 0px -55% 0px' });
    sections.forEach(section => observer.observe(section));
    links.forEach(link => link.addEventListener('click', () => {
        mark(link.getAttribute('href').slice(1));
    }));
}

// --- Exportar el informe en un archivo HTML ---------------------------------------------------------
// Lo que se ve en pantalla (período y filtros elegidos), en claro, con las gráficas como imágenes. Fuera
// quedan la consulta, el token, la URL de la hoja y los registros línea por línea.

const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

async function imageDataUrl(path) {
    try {
        const response = await fetch(path);
        if (!response.ok) return '';
        const blob = await response.blob();
        return await new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => resolve('');
            reader.readAsDataURL(blob);
        });
    } catch {
        return '';
    }
}

function collectReport() {
    const text = (element) => (element && !element.hidden ? element.textContent.replace(/\s+/g, ' ').trim() : '');
    const kpis = [...document.querySelectorAll('#sec-resume .kpi')].map(card => ({
        label: text(card.querySelector('.kpi-label')),
        value: text(card.querySelector('.kpi-value')),
        note: text(card.querySelector('.kpi-note'))
    }));
    const sections = ['sec-tendances', 'sec-repartition'].map(id => {
        const section = $(id);
        return {
            title: text(section.querySelector('.section-title')),
            cards: [...section.querySelectorAll('[data-chart]')].map(card => {
                const key = card.dataset.chart;
                const canvas = $(`c-${key}`);
                const chart = charts[key];
                // La clave « Le plus élevé » va aparte del subtítulo
                const sub = card.querySelector('.card-sub');
                const subText = sub ? [...sub.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join(' ').replace(/\s+/g, ' ').trim() : '';
                return {
                    title: text(card.querySelector('h3')),
                    sub: subText,
                    key: text(card.querySelector('.card-key')),
                    wide: card.classList.contains('card-wide'),
                    image: chart && !canvas.hidden ? chart.toBase64Image('image/png', 1) : '',
                    alt: canvas.getAttribute('aria-label') || '',
                    empty: text(card.querySelector('.chart-empty')),
                    table: state.tables[key]
                };
            })
        };
    });
    return {
        title: text($('page-title')),
        documentTitle: document.title,
        eyebrow: text($('eyebrow')),
        subtitle: text($('page-subtitle')),
        meta: text($('page-footer')),
        kpis,
        sections
    };
}

function downloadFile(content, name) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportHtml() {
    if (!state.records.length) return;
    const button = $('export-btn');
    button.disabled = true;
    const root = document.documentElement;
    const themeBefore = root.dataset.theme;
    // Las tarjetas que muestran su tabla vuelven a mostrar la gráfica mientras se exporta
    const hiddenCharts = [...document.querySelectorAll('[data-chart] .chart-box[hidden]')];
    hiddenCharts.forEach(box => { box.hidden = false; });
    root.dataset.theme = 'light';
    state.exporting = true;
    try {
        render();
        await nextFrame();
        await nextFrame();
        const report = collectReport();
        report.logo = await imageDataUrl('../assets/img/icon-192.png');
        downloadFile(buildReportHtml(report), reportFileName(document.title));
    } finally {
        state.exporting = false;
        hiddenCharts.forEach(box => { box.hidden = true; });
        if (themeBefore === undefined) delete root.dataset.theme;
        else root.dataset.theme = themeBefore;
        render();
        button.disabled = false;
    }
}

// --- Vista de tabla de cada gráfica (la misma información, sin depender del color ni del tooltip) ---

function refreshTableView(key) {
    const card = document.querySelector(`[data-chart="${key}"]`);
    if (!card) return;
    const box = card.querySelector('.table-box');
    const data = state.tables[key];
    if (!box || !data) return;
    const table = document.createElement('table');
    table.className = 'data-table';
    const head = document.createElement('tr');
    data.columns.forEach((column, index) => {
        const th = document.createElement('th');
        th.textContent = column;
        if (index > 0) th.className = 'num';
        head.append(th);
    });
    const thead = document.createElement('thead');
    thead.append(head);
    const tbody = document.createElement('tbody');
    data.rows.forEach(row => {
        const tr = document.createElement('tr');
        row.forEach((value, index) => {
            const td = document.createElement('td');
            td.textContent = index > 0 ? fmt(value) : value;
            if (index > 0) td.className = 'num';
            tr.append(td);
        });
        tbody.append(tr);
    });
    table.append(thead, tbody);
    const scroll = document.createElement('div');
    scroll.className = 'table-scroll';
    scroll.append(table);
    box.replaceChildren(scroll);
}

function bindTableToggles() {
    document.querySelectorAll('[data-chart] .table-toggle').forEach(button => {
        button.addEventListener('click', () => {
            const card = button.closest('[data-chart]');
            const showTable = button.getAttribute('aria-pressed') !== 'true';
            button.setAttribute('aria-pressed', String(showTable));
            const label = showTable ? 'Voir le graphique' : 'Voir le tableau';
            button.setAttribute('aria-label', label);
            button.title = label;
            button.querySelector('.material-symbols-rounded').textContent = showTable ? 'bar_chart' : 'table_rows';
            card.querySelector('.chart-box').hidden = showTable;
            card.querySelector('.table-box').hidden = !showTable;
        });
    });
}

// --- Interfaz ---------------------------------------------------------------------------------

async function importCsv(file) {
    if (!file) return;
    try {
        const rows = D.parseCsv(await file.text());
        setData(rows, `csv:${file.name}`);
    } catch (error) {
        setStatus(`Fichier non reconnu : ${error.message}`);
    }
}

function openConnect() {
    const current = connection();
    $('building-name').value = storage.get(KEYS.building);
    $('api-url').value = current.url;
    $('api-token').value = current.token;
    $('read-token').value = storage.get(KEYS.readToken);
    $('share-link').hidden = true;
    $('share-status').textContent = '';
    // Quien abrió el tablero con un enlace de lectura no crea enlaces
    $('share-section').hidden = storage.get(KEYS.shared) === '1';
    $('connect-dialog').showModal();
}

async function copyShareLink() {
    const status = $('share-status');
    const output = $('share-link');
    try {
        const readToken = $('read-token').value.trim();
        const link = D.buildShareLink(window.location.href, {
            url: $('api-url').value.trim(),
            token: readToken,
            building: $('building-name').value.trim()
        });
        storage.set(KEYS.readToken, readToken);
        output.value = link;
        output.hidden = false;
        try {
            await navigator.clipboard.writeText(link);
            status.textContent = 'Lien copié. Envoyez-le à la direction : un clic suffit pour ouvrir le tableau en lecture seule.';
        } catch {
            output.select();
            status.textContent = 'Copiez le lien ci-dessus et envoyez-le à la direction.';
        }
    } catch (error) {
        output.hidden = true;
        status.textContent = error.message;
    }
}

function bindUi() {
    bindEvolutionPicks();
    bindSectionNav();
    $('f-period').addEventListener('change', (event) => { state.period = event.target.value; refresh(); });
    FILTER_FIELDS.forEach(field => $(`f-${field}`).addEventListener('change', refresh));
    $('reset-filters').addEventListener('click', () => {
        FILTER_FIELDS.forEach(field => { $(`f-${field}`).value = ''; });
        const periodSelect = $('f-period');
        periodSelect.value = D.defaultPeriod(state.records);
        state.period = periodSelect.value;
        refresh();
    });

    $('filters-toggle').addEventListener('click', () => {
        const sidebar = $('sidebar');
        const open = !sidebar.classList.contains('is-open');
        sidebar.classList.toggle('is-open', open);
        $('filters-toggle').setAttribute('aria-expanded', String(open));
    });

    $('refresh-btn').addEventListener('click', () => {
        if (connection().url) fetchLive();
        else openConnect();
    });
    $('share-btn').addEventListener('click', copyShareLink);
    $('connect-btn').addEventListener('click', openConnect);
    $('empty-connect').addEventListener('click', openConnect);
    $('connect-cancel').addEventListener('click', () => $('connect-dialog').close());
    $('connect-form').addEventListener('submit', () => {
        const url = $('api-url').value.trim();
        const apiToken = $('api-token').value.trim();
        const previous = connection();
        const connectionChanged = url !== previous.url || apiToken !== previous.token;
        storage.set(KEYS.readToken, $('read-token').value.trim());
        storage.set(KEYS.building, $('building-name').value.trim());
        storage.set(KEYS.url, url);
        storage.set(KEYS.token, apiToken);
        applyBuilding();
        if (connectionChanged && url) fetchLive();
        else if (state.records.length) render();
    });
    ['csv-input', 'empty-csv'].forEach(id => $(id).addEventListener('change', (event) => {
        importCsv(event.target.files[0]);
        event.target.value = '';
    }));

    $('theme-btn').addEventListener('click', () => {
        const next = isDark() ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        storage.set(KEYS.theme, next);
        updateThemeIcon();
        if (state.records.length) render();
    });
    // Al pasar de una a dos columnas (o al revés) cambia la forma de « Ampoules par locataire »
    SIDE_BY_SIDE.addEventListener('change', () => { if (state.records.length) render(); });
    // Los nombres de las tarjetas se ajustan al ancho: de nuevo al cambiar el tamaño o al cargar la fuente
    const refitKpis = () => ['k-etage', 'k-article'].forEach(id => fitKpiText($(id)));
    let refitTimer = 0;
    window.addEventListener('resize', () => { clearTimeout(refitTimer); refitTimer = setTimeout(refitKpis, 120); });
    document.fonts?.ready.then(refitKpis);
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (!document.documentElement.dataset.theme && state.records.length) render();
        updateThemeIcon();
    });

    $('print-btn').addEventListener('click', () => window.print());
    $('export-btn').addEventListener('click', exportHtml);
    // Se imprime siempre en claro: el papel es blanco
    let themeBeforePrint = null;
    window.addEventListener('beforeprint', () => {
        themeBeforePrint = document.documentElement.dataset.theme ?? '';
        document.documentElement.dataset.theme = 'light';
        state.printing = true;
        if (state.records.length) render();
        // Chart.js no se adapta solo al papel: cada gráfica toma el ancho de su columna en A4 y una altura
        // más baja que en pantalla, para que el informe quepa en dos páginas
        Object.entries(charts).forEach(([key, chart]) => {
            const card = document.querySelector(`[data-chart="${key}"]`);
            // Las gráficas solo de pantalla no salen en el papel
            if (card && card.classList.contains('screen-only')) return;
            const box = chart.canvas.parentElement;
            const wide = card && ((card.classList.contains('card-wide') && !card.classList.contains('print-half')) || card.classList.contains('print-wide'));
            const width = wide ? PRINT_WIDTH.wide : PRINT_WIDTH.half;
            const rows = state.tables[key] ? state.tables[key].rows.length : 0;
            const height = PRINT_HEIGHT[key] || Math.max(1, rows) * 19 + 28;
            box.dataset.screenHeight = box.style.height;
            box.style.height = `${height}px`;
            chart.resize(width, height);
        });
    });
    window.addEventListener('afterprint', () => {
        state.printing = false;
        document.querySelectorAll('.chart-box[data-screen-height]').forEach(box => {
            box.style.height = box.dataset.screenHeight;
            delete box.dataset.screenHeight;
        });
        if (themeBeforePrint === null) return;
        if (themeBeforePrint) document.documentElement.dataset.theme = themeBeforePrint;
        else delete document.documentElement.dataset.theme;
        themeBeforePrint = null;
        if (state.records.length) render();
    });

    bindTableToggles();
}

async function init() {
    importShareLink();
    applySavedTheme();
    applyBuilding();
    bindUi();
    // Primero lo que ya hay en este navegador (inmediato), luego la hoja en vivo. Los pisos de cada
    // locataire vienen con los datos de la hoja; mientras tanto, los que guardó la app
    state.locataireEtages = storage.json(KEYS.appOptions)?.locataireEtages || {};
    const cached = storage.json(KEYS.cache);
    if (Array.isArray(cached) && cached.length) setData(cached, 'cache');
    if (connection().url) {
        await fetchLive();
    } else if (!state.records.length) {
        setStatus('Non connecté à la feuille.');
        showEmpty();
    }
}

init();
