// dashboard/dashboard.js
// Tablero de dirección: lee la hoja Registros (por Apps Script, con la misma configuración que la app),
// la copia guardada por la app en este navegador o un CSV, y dibuja cifras clave, gráficas y tablas.
import * as D from './data.js';
import { etageGroupKey, etageLabel, weekdayTotals } from '../js/utils.js';
import { chartColors, categoryColor, taskTone, areaFill } from './palette.js';

// Conexión: la propia del tablero (Paramètres o enlace de lectura) o, si no hay, la de la app en este navegador
const KEYS = {
    appUrl: 'lightman_api_url',
    appToken: 'lightman_api_token',
    url: 'lightman_dashboard_api_url',
    token: 'lightman_dashboard_api_token',
    readToken: 'lightman_dashboard_read_token',
    shared: 'lightman_dashboard_shared',
    cache: 'lightman_cloud_records',
    theme: 'lightman_theme',
    // Nombre del edificio para el encabezado y el PDF: solo en este navegador, nunca en el repositorio
    building: 'lightman_dashboard_building'
};
const REQUEST_TIMEOUT_MS = 30000;
// Ancho útil de una gráfica impresa en A4 vertical con márgenes de 12 mm (186 mm ≈ 703 px):
// tarjeta a lo ancho o media columna, menos el relleno de la tarjeta
const PRINT_WIDTH = { wide: 676, half: 320 };
// Altura impresa de las gráficas mensuales; las de barras horizontales dependen de sus filas
const PRINT_HEIGHT = { monthly: 160, evolution: 150, tasks: 150 };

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
    // Al imprimir se dibuja sin animación: si no, el papel recoge las gráficas a medio dibujar
    printing: false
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

const FILTER_FIELDS = ['locataire', 'etage', 'categorie', 'article', 'tache'];
const FILTER_LABELS = { locataire: 'Locataire', etage: 'Étage', categorie: 'Catégorie', article: 'Article', tache: 'Tâche' };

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
        const list = field === 'article' ? options.article : options[field].map(value => ({ value, label: filterValueLabel(field, value) }));
        fillSelect(select, list, select.value);
    });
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

    const filters = currentFilters();
    const range = D.periodRange(state.period, state.records);
    const filtered = D.applyFilters(state.records, filters);
    const current = filtered.filter(record => D.inRange(record, range));
    const prevRange = D.previousRange(range, state.records);
    const previous = prevRange ? filtered.filter(record => D.inRange(record, prevRange)) : null;
    const months = D.chartMonths(range, state.records);
    const incomplete = D.incompleteNotes(state.records, D.dataMonths(state.records).filter(month => month >= range.from && month <= range.to));
    const start = D.trackingStart(state.records);

    const activeCount = FILTER_FIELDS.filter(field => filters[field]).length;
    $('filters-count').hidden = activeCount === 0;
    $('filters-count').textContent = String(activeCount);

    const building = storage.get(KEYS.building);
    $('page-title').textContent = `Rapport d'éclairage — ${D.rangeLabel(range)}`;
    $('page-subtitle').textContent = `${activeFilterText(filters)}${prevRange ? ` · comparé à ${D.rangeLabel(prevRange)}` : ''}`;
    // El título de la pestaña es también el nombre que el navegador propone para el PDF
    document.title = ['Rapport d\'éclairage', building, D.rangeLabel(range)].filter(Boolean).join(' — ');
    renderChips(filters);

    const notice = $('notice');
    notice.textContent = incomplete.length
        ? `${incomplete.join(' ')} Dans la moyenne mensuelle, le premier mois compte au prorata des jours couverts et le mois en cours n'est pas compté.`
        : '';
    notice.hidden = incomplete.length === 0;

    renderKpis(current, previous, prevRange, filtered, months, incomplete.length > 0, start);
    renderHighlights(current, previous, range, prevRange, incomplete.length > 0, filtered, months);
    renderMonthly(filtered, months, range);
    renderEvolution(filtered, months);
    renderTasks(filtered, months);
    renderDocs(filtered, months);
    renderWeekday(current);
    renderTaskShare(current);
    renderCategories(current);
    renderArticles(current);
    renderLocataires(current);
    renderEtages(current);
    renderPickEvolutions(filtered, months);

    const generated = new Date().toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
    const footer = `Source : ${sourceLabel()} · ${fmt(state.records.length)} lignes`
        + `${state.totalInSheet && state.totalInSheet > state.records.length ? ` (sur ${fmt(state.totalInSheet)} dans la feuille)` : ''}`
        + ` · Généré le ${generated} · Les réceptions de matériel ne sont pas comptées.`;
    $('page-footer').textContent = footer;
    // En papel la misma información va en el encabezado, como en un documento
    $('print-meta').textContent = footer;
}

function setDelta(element, current, previous, prevRange, incomplete) {
    element.classList.remove('up', 'down');
    if (previous === null) {
        element.textContent = 'Pas de période précédente';
        return;
    }
    if (incomplete) {
        element.textContent = `Période en cours · ${fmt(previous)} en ${D.rangeLabel(prevRange)}`;
        return;
    }
    const { diff, pct } = D.variation(current, previous);
    if (diff === 0) {
        element.textContent = `= ${D.rangeLabel(prevRange)}`;
        return;
    }
    // Más reemplazos que antes se marca como subida (rojo), menos como bajada (verde), como en la app
    element.classList.add(diff > 0 ? 'up' : 'down');
    const arrow = diff > 0 ? '▲' : '▼';
    const sign = diff > 0 ? '+' : '−';
    // Pastilla con el porcentaje (o la diferencia si no hay porcentaje) y, en gris, la referencia
    const pill = document.createElement('span');
    pill.className = 'delta-pill';
    pill.textContent = `${arrow} ${pct !== null ? `${sign}${fmt(Math.abs(pct))} %` : `${sign}${fmt(Math.abs(diff))}`}`;
    const ref = document.createElement('span');
    ref.className = 'delta-ref';
    ref.textContent = `${pct !== null ? `${sign}${fmt(Math.abs(diff))} ` : ''}vs ${D.rangeLabel(prevRange)}`;
    element.replaceChildren(pill, ref);
}

// Cifra que "cuenta" desde su valor anterior hasta el nuevo (sin animación al imprimir o si se prefiere)
function setNumber(element, value, digits = 0) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = Number(element.dataset.value || 0);
    element.dataset.value = String(value);
    if (state.printing || reduced || from === value) {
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

// Mini-gráfica de tendencia: los últimos meses en gris, el último (el período) marcado con un punto de color
function renderSpark(id, values) {
    const svg = $(id);
    if (!svg) return;
    const width = 112;
    const height = 36;
    const points = D.sparklinePoints(values, width, height);
    if (points.length < 2) {
        svg.replaceChildren();
        return;
    }
    const ns = 'http://www.w3.org/2000/svg';
    const path = points.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${point.y}`).join(' ');
    const last = points[points.length - 1];
    const area = document.createElementNS(ns, 'path');
    area.setAttribute('class', 'spark-area');
    area.setAttribute('d', `${path} L${last.x} ${height} L${points[0].x} ${height} Z`);
    const line = document.createElementNS(ns, 'path');
    line.setAttribute('class', 'spark-line');
    line.setAttribute('d', path);
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('class', 'spark-dot');
    dot.setAttribute('cx', last.x);
    dot.setAttribute('cy', last.y);
    dot.setAttribute('r', 4);
    svg.replaceChildren(area, line, dot);
}

function renderKpis(current, previous, prevRange, filtered, months, incomplete, start) {
    const now = D.summary(current);
    const before = previous ? D.summary(previous) : null;

    setNumber($('k-bulbs'), now.bulbs);
    setNumber($('k-bons'), now.bons);
    setNumber($('k-tournees'), now.tournees);
    // Tendencia de los 6 últimos meses hasta el final del período
    const trend = D.monthlySeries(filtered, months.slice(-6));
    renderSpark('s-bulbs', trend.map(item => item.bulbs));
    renderSpark('s-bons', trend.map(item => item.bons));
    renderSpark('s-tournees', trend.map(item => item.tournees));
    setDelta($('k-bulbs-delta'), now.bulbs, before ? before.bulbs : null, prevRange, incomplete);
    setDelta($('k-bons-delta'), now.bons, before ? before.bons : null, prevRange, incomplete);
    setDelta($('k-tournees-delta'), now.tournees, before ? before.tournees : null, prevRange, incomplete);

    // Media ponderada: junio empezado el 8 cuenta como 0,77 de mes y el mes en curso no entra
    const { average, months: averageMonths } = D.averagePerMonth(filtered, months, start);
    setNumber($('k-average'), Math.round(average * (average < 10 ? 10 : 1)) / (average < 10 ? 10 : 1), average < 10 ? 1 : 0);
    const monthsText = fmt(averageMonths, Number.isInteger(Math.round(averageMonths * 10) / 10) ? 0 : 1);
    $('k-average-note').textContent = averageMonths
        ? `ampoules / mois · sur ${monthsText} mois de suivi`
        : 'Pas encore de données';
    $('k-average-note').title = start ? `Début du suivi : ${D.dayLabel(start)}` : '';

    const top = D.rankBy(current, etageGroupKey, etageLabel)[0];
    const share = top && now.bulbs ? Math.round((top.value / now.bulbs) * 100) : 0;
    $('k-etage').textContent = top ? top.label : '–';
    $('k-etage').title = top ? top.label : '';
    $('k-etage-note').textContent = top ? `${fmt(top.value)} ampoules · ${fmt(share)} % du total` : 'Aucune donnée';
    $('k-etage-meter').style.width = `${share}%`;
}

function articleNames(records) {
    const names = new Map();
    records.forEach(record => {
        const key = record.id_item || record.description;
        if (key && !names.has(key)) names.set(key, record.description || key);
    });
    return names;
}

function renderHighlights(current, previous, range, prevRange, inProgress, filtered, months) {
    const names = articleNames(current);
    const items = D.highlights({
        current, previous, range, prevRange, inProgress,
        series: D.monthlySeries(filtered, months),
        articleName: (key) => names.get(key) || key
    });
    $('highlights').replaceChildren(...items.map(item => {
        const li = document.createElement('li');
        const icon = document.createElement('span');
        icon.className = 'material-symbols-rounded';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = item.icon;
        const text = document.createElement('span');
        text.textContent = item.text;
        li.append(icon, text);
        return li;
    }));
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
    const valueAxis = {
        beginAtZero: true,
        grace: '12%',
        grid: { color: grid, drawTicks: false },
        border: { display: false },
        ticks: { color: token('--text-3'), font: { family: 'Outfit', size: 11 }, precision: 0, padding: 6 }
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
        animation: state.printing ? false : { duration: 250 },
        layout: { padding: { right: horizontal ? 36 : 4, top: horizontal ? 0 : 6 } },
        scales: horizontal ? { x: valueAxis, y: categoryAxis } : { x: categoryAxis, y: valueAxis },
        plugins: {
            legend: { display: false },
            tooltip: {
                backgroundColor: surface,
                titleColor: token('--text'),
                bodyColor: text,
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
                font: { family: 'Outfit', weight: '600', size: 11 },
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
    charts[key] = new Chart(canvas, { ...config, plugins: [...plugins, ...(config.plugins || [])] });
}

// Altura de una gráfica de barras horizontales: una franja por fila más el eje
function setHorizontalHeight(key, rows) {
    $(`c-${key}`).parentElement.style.height = `${Math.max(1, rows) * 32 + 34}px`;
}

function barDataset(values, colors) {
    return {
        data: values,
        backgroundColor: colors,
        hoverBackgroundColor: colors,
        borderRadius: 4,
        borderSkipped: 'start',
        maxBarThickness: 24,
        categoryPercentage: 0.8,
        barPercentage: 0.9
    };
}

function renderMonthly(filtered, months, range) {
    const series = D.monthlySeries(filtered, months);
    const neutral = neutralColors(isDark());
    // Solo el mes con más reemplazos en tinta oscura, los demás en gris (contexto)
    const colors = peakColors(series.map(item => item.bulbs), neutral);
    const options = baseOptions();
    options.plugins.tooltip.callbacks.title = (items) => D.monthLabel(series[items[0].dataIndex].month);
    drawChart('monthly', {
        type: 'bar',
        data: { labels: series.map(item => D.shortMonthLabel(item.month)), datasets: [barDataset(series.map(item => item.bulbs), colors)] },
        options
    }, `Ampoules remplacées par mois : ${series.map(item => `${D.monthLabel(item.month)} ${item.bulbs}`).join(', ')}`, {
        columns: ['Mois', 'Ampoules'],
        rows: series.map(item => [D.monthLabel(item.month), item.bulbs])
    });
    $('monthly-sub').textContent = months.length > 1
        ? `${months.length} mois jusqu'à ${D.monthLabel(range.to)} · le mois le plus chargé en bleu`
        : D.monthLabel(range.to);
}

// Barras de un solo dato: el valor destacado en el azul de base, el resto en azul grisáceo de contexto
function neutralColors(dark) {
    const palette = chartColors(dark);
    return { ink: palette.focus, muted: palette.context };
}

// Tipo de tarea a partir de su nombre en la hoja ("Bon de travail", "Tournée")
function taskKind(name) {
    const value = String(name).toLowerCase();
    if (value.startsWith('bon')) return 'bon';
    if (value.startsWith('tourn')) return 'tournee';
    return 'autre';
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

function renderEvolution(filtered, months) {
    const { categories, series } = D.monthlyByCategory(filtered, months);
    const dark = isDark();
    const surface = token('--surface');
    const options = baseOptions();
    options.interaction = { mode: 'index', intersect: false };
    options.plugins.legend = legendOptions();
    options.plugins.tooltip.callbacks.title = (items) => D.monthLabel(months[items[0].dataIndex]);
    options.plugins.tooltip.callbacks.label = (context) => ` ${context.dataset.label} : ${fmt(context.parsed.y)}`;
    options.plugins.tooltip.usePointStyle = true;
    // Varias líneas que se cruzan: sin cifras sobre los puntos (eje, tooltip y vista de tabla las dan)
    options.plugins.datalabels = { display: false };
    drawChart('evolution', {
        type: 'line',
        data: {
            labels: months.map(D.shortMonthLabel),
            // Mismos colores que los puntos del plano en la app, todos en círculo
            datasets: categories.map((name) => {
                const color = categoryColor(name, dark);
                return {
                    label: name,
                    data: series[name],
                    borderColor: color,
                    backgroundColor: color,
                    borderWidth: 2,
                    pointStyle: 'circle',
                    pointRadius: 4,
                    pointHoverRadius: 6,
                    pointBorderColor: surface,
                    pointBorderWidth: 2,
                    tension: 0
                };
            })
        },
        options
    }, `Ampoules par mois et par catégorie : ${categories.map(name => `${name} ${series[name].join(', ')}`).join(' ; ')}`, {
        columns: ['Mois', ...categories],
        rows: months.map((month, i) => [D.monthLabel(month), ...categories.map(name => series[name][i])])
    });
}

function renderTasks(filtered, months) {
    const rows = D.monthlyByTask(filtered, months);
    const dark = isDark();
    const surface = token('--surface');
    const neutral = neutralColors(dark);
    const hasOther = rows.some(row => row.autre > 0);
    const parts = [
        { key: 'bon', label: 'Bons de travail', color: taskTone('bon', dark) },
        { key: 'tournee', label: 'Tournées', color: taskTone('tournee', dark) },
        ...(hasOther ? [{ key: 'autre', label: 'Autres', color: neutral.muted }] : [])
    ];
    const totals = rows.map(row => row.bon + row.tournee + row.autre);
    const options = baseOptions();
    options.scales.x.stacked = true;
    options.scales.y.stacked = true;
    options.interaction = { mode: 'index', intersect: false };
    options.plugins.legend = legendOptions();
    options.plugins.legend.labels.pointStyle = 'rect';
    options.plugins.tooltip.callbacks.title = (items) => D.monthLabel(rows[items[0].dataIndex].month);
    options.plugins.tooltip.callbacks.label = (context) => ` ${context.dataset.label} : ${fmt(context.parsed.y)}`;
    options.plugins.tooltip.callbacks.footer = (items) => `Total : ${fmt(totals[items[0].dataIndex])} ampoules`;
    // El total del mes sobre la columna (lo lleva la última parte de la pila)
    const lastPart = parts.length - 1;
    options.plugins.datalabels = {
        ...options.plugins.datalabels,
        display: (context) => context.datasetIndex === lastPart,
        formatter: (value, context) => fmt(totals[context.dataIndex])
    };
    drawChart('tasks', {
        type: 'bar',
        data: {
            labels: rows.map(row => D.shortMonthLabel(row.month)),
            datasets: parts.map(part => ({
                label: part.label,
                data: rows.map(row => row[part.key]),
                backgroundColor: part.color,
                hoverBackgroundColor: part.color,
                // Separación de 2 px del color del fondo entre las partes de la pila
                borderColor: surface,
                borderWidth: { top: 2, right: 0, bottom: 0, left: 0 },
                borderSkipped: false,
                maxBarThickness: 24,
                categoryPercentage: 0.8,
                barPercentage: 0.9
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
        // En papel la columna es estrecha: nombres más cortos (el nombre completo está en la tabla)
        data: { labels: rows.map(row => truncate(row.label, state.printing ? 20 : 34)), datasets: [barDataset(rows.map(row => row.value), rows.map(colorOf))] },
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

function truncate(label, max) {
    const value = String(label);
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function renderCategories(current) {
    const dark = isDark();
    renderRanking('categorie', D.rankBy(current, record => record.categorie), row => categoryColor(row.key, dark), 'Ampoules par catégorie', 'Catégorie');
}

function renderArticles(current) {
    const neutral = neutralColors(isDark());
    const names = articleNames(current);
    const rows = D.topWithOthers(D.rankBy(current, record => record.id_item || record.description, key => names.get(key) || key), 8, 'Autres articles');
    renderRanking('articles', rows, rankingColors(rows, neutral, row => row.isOther), 'Articles les plus remplacés', 'Article');
}

function renderLocataires(current) {
    const neutral = neutralColors(isDark());
    const rows = D.rankBy(current, record => record.locataire || 'Non assigné');
    renderRanking('locataire', rows, rankingColors(rows, neutral, row => row.label === 'Non assigné'), 'Ampoules par locataire', 'Locataire');
}

function renderEtages(current) {
    const neutral = neutralColors(isDark());
    const rows = D.topWithOthers(D.rankBy(current, etageGroupKey, etageLabel), 10, 'Autres étages');
    renderRanking('etage', rows, rankingColors(rows, neutral, row => row.isOther), 'Étages les plus actifs', 'Étage');
}

// --- Gráficas que vienen de Statistiques en la app (solo en pantalla: el PDF sigue en 2 páginas) ----

// Bons de travail y tournées distintos por mes: dos líneas con los colores de los tipos de tarea
function renderDocs(filtered, months) {
    const { rows, totalBons, totalTournees } = D.monthlyDocuments(filtered, months);
    const dark = isDark();
    const surface = token('--surface');
    const parts = [
        { key: 'bons', label: `Bons de travail (total : ${fmt(totalBons)})`, column: 'Bons de travail', color: taskTone('bon', dark) },
        { key: 'tournees', label: `Tournées (total : ${fmt(totalTournees)})`, column: 'Tournées', color: taskTone('tournee', dark) }
    ];
    const options = lineOptions(months);
    options.plugins.tooltip.callbacks.label = (context) => ` ${parts[context.datasetIndex].column} : ${fmt(context.parsed.y)}`;
    drawChart('docs', {
        type: 'line',
        data: {
            labels: months.map(D.shortMonthLabel),
            // La serie mayor (tournées) con relleno suave; los bons en línea sola para no tapar nada
            datasets: parts.map(part => lineDataset(part.label, rows.map(row => row[part.key]), part.color, surface, { area: part.key === 'tournees' }))
        },
        options
    }, `Bons de travail et tournées par mois : ${rows.map(row => `${D.monthLabel(row.month)} ${row.bons} bons, ${row.tournees} tournées`).join(' ; ')}`, {
        columns: ['Mois', 'Bons de travail', 'Tournées'],
        rows: totalBons + totalTournees === 0 ? [] : rows.map(row => [D.monthLabel(row.month), row.bons, row.tournees])
    });
}

// Ampoules de lunes a viernes en el período; lo del fin de semana se indica aparte
function renderWeekday(current) {
    const days = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'];
    const { values, weekend } = weekdayTotals(current);
    const neutral = neutralColors(isDark());
    drawChart('weekday', {
        type: 'bar',
        data: { labels: days, datasets: [barDataset(values, peakColors(values, neutral))] },
        options: baseOptions()
    }, `Ampoules remplacées du lundi au vendredi : ${days.map((day, i) => `${day} ${values[i]}`).join(', ')}`, {
        columns: ['Jour', 'Ampoules'],
        rows: current.length === 0 ? [] : days.map((day, i) => [day, values[i]])
    });
    const note = $('weekday-note');
    note.hidden = weekend === 0;
    note.textContent = weekend > 0
        ? `${fmt(weekend)} ampoule${weekend > 1 ? 's' : ''} remplacée${weekend > 1 ? 's' : ''} le week-end ne figure${weekend > 1 ? 'nt' : ''} pas dans ce graphique.`
        : '';
}

// Reparto de las ampoules del período entre bons de travail y tournées (anillo con los colores de siempre)
function renderTaskShare(current) {
    const dark = isDark();
    const rows = D.rankBy(current, record => record.tache || 'Autre');
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    const colors = rows.map(row => taskTone(taskKind(row.key), dark));
    const base = baseOptions();
    const pct = (value) => fmt(total ? value / total * 100 : 0);
    const legend = legendOptions();
    // Leyenda al lado en pantalla ancha, con la cifra y el % de cada parte (como en los informes)
    legend.position = window.innerWidth < 600 ? 'bottom' : 'right';
    legend.labels.generateLabels = (chart) => chart.data.labels.map((name, i) => ({
        text: `${name}   ${fmt(rows[i].value)} · ${pct(rows[i].value)} %`,
        fillStyle: colors[i],
        strokeStyle: colors[i],
        fontColor: token('--text-2'),
        pointStyle: 'circle',
        hidden: !chart.getDataVisibility(i),
        index: i
    }));
    // El total del período en el centro del anillo
    const centerTotal = {
        id: 'centerTotal',
        afterDraw(chart) {
            const arc = chart.getDatasetMeta(0).data[0];
            if (!arc || !total) return;
            const { ctx } = chart;
            ctx.save();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = token('--text');
            ctx.font = "700 22px Outfit, system-ui, sans-serif";
            ctx.fillText(fmt(total), arc.x, arc.y - 8);
            ctx.fillStyle = token('--text-3');
            ctx.font = "500 12px Outfit, system-ui, sans-serif";
            ctx.fillText('ampoules', arc.x, arc.y + 13);
            ctx.restore();
        }
    };
    drawChart('taskshare', {
        type: 'doughnut',
        data: { labels: rows.map(row => row.label), datasets: [{ data: rows.map(row => row.value), backgroundColor: colors, hoverBackgroundColor: colors, borderColor: token('--surface'), borderWidth: 2, borderRadius: 4 }] },
        plugins: [centerTotal],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: base.animation,
            cutout: '72%',
            layout: { padding: 12 },
            plugins: {
                legend,
                tooltip: {
                    ...base.plugins.tooltip,
                    callbacks: { label: (context) => ` ${fmt(context.parsed)} ampoules (${pct(context.parsed)} %)` }
                },
                // Las cifras van en la leyenda y el total en el centro: el anillo queda limpio
                datalabels: { display: false }
            }
        }
    }, `Répartition par type de tâche : ${rows.map(row => `${row.label} ${row.value}`).join(', ')}`, {
        columns: ['Type de tâche', 'Ampoules'],
        rows: rows.map(row => [row.label, row.value])
    });
}

// Evolución mensual de un locataire, un piso o un artículo elegido (y, para los artículos, otro para comparar)
const EVOLUTIONS = [
    { key: 'evo-locataire', picks: ['pick-locataire'], keyOf: (record) => record.locataire || 'Non assigné', column: 'Locataire' },
    { key: 'evo-etage', picks: ['pick-etage'], keyOf: etageGroupKey, labelOf: etageLabel, column: 'Étage' },
    { key: 'evo-article', picks: ['pick-article-a', 'pick-article-b'], keyOf: (record) => record.id_item || record.description, column: 'Article', withNames: true }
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

    // El elegido en el azul de base y el de comparación en el acento ocre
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
        display: (context) => context.dataset.data[context.dataIndex] > 0
    };
    return options;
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
        pointHoverRadius: 6,
        pointBorderColor: surface,
        pointBorderWidth: 2,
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
    links.forEach(link => link.addEventListener('click', () => mark(link.getAttribute('href').slice(1))));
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
            button.textContent = showTable ? 'Graphique' : 'Tableau';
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
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (!document.documentElement.dataset.theme && state.records.length) render();
        updateThemeIcon();
    });

    $('print-btn').addEventListener('click', () => window.print());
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
    // Primero lo que ya hay en este navegador (inmediato), luego la hoja en vivo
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
