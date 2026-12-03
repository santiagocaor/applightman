// dashboard/dashboard.js
// Tablero de dirección: lee la hoja Registros (por Apps Script, con la misma configuración que la app),
// la copia guardada por la app en este navegador o un CSV, y dibuja cifras clave, gráficas y tablas.
import * as D from './data.js';
import { getCategoryColor, setCategoryOrder, taskColor, NEUTRAL_COLORS, etageGroupKey, etageLabel } from '../js/utils.js';

// Las mismas claves que la app: abierto en el navegador donde la app está configurada, funciona solo
const KEYS = {
    url: 'lightman_api_url',
    token: 'lightman_api_token',
    cache: 'lightman_cloud_records',
    theme: 'lightman_theme'
};
const REQUEST_TIMEOUT_MS = 30000;
const RECENT_ROWS = 12;
// Ancho útil de una gráfica impresa en A4 vertical con márgenes de 12 mm (186 mm ≈ 703 px):
// tarjeta a lo ancho o media columna, menos el relleno de la tarjeta
const PRINT_WIDTH = { wide: 676, half: 320 };
// Altura impresa de las gráficas mensuales; las de barras horizontales dependen de sus filas
const PRINT_HEIGHT = { monthly: 170, docs: 150 };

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

async function fetchLive() {
    const url = storage.get(KEYS.url);
    if (!url) return false;
    const apiToken = storage.get(KEYS.token);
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
    if (state.source === 'live') return 'feuille Google Sheets';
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

    // Cada categoría conserva su color: el orden lo da el uso total, como en la app
    setCategoryOrder(D.rankBy(state.records, record => record.categorie).map(row => row.key));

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

const FILTER_FIELDS = ['locataire', 'etage', 'categorie', 'tache', 'motif'];
const FILTER_LABELS = { locataire: 'Locataire', etage: 'Étage', categorie: 'Catégorie', tache: 'Tâche', motif: 'Motif' };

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
    const labels = { etage: etageLabel, motif: D.motifLabel };
    FILTER_FIELDS.forEach(field => {
        const select = $(`f-${field}`);
        fillSelect(select, options[field].map(value => ({ value, label: labels[field] ? labels[field](value) : value })), select.value);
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
            const label = field === 'etage' ? etageLabel(value) : field === 'motif' ? D.motifLabel(value) : value;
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

    const activeCount = FILTER_FIELDS.filter(field => filters[field]).length;
    $('filters-count').hidden = activeCount === 0;
    $('filters-count').textContent = String(activeCount);

    $('page-title').textContent = `Rapport d'éclairage — ${D.rangeLabel(range)}`;
    $('page-subtitle').textContent = `${activeFilterText(filters)}${prevRange ? ` · comparé à ${D.rangeLabel(prevRange)}` : ''}`;

    const notice = $('notice');
    notice.textContent = incomplete.join(' ');
    notice.hidden = incomplete.length === 0;

    renderKpis(current, previous, prevRange, filtered, months, incomplete.length > 0);
    renderMonthly(filtered, months, range);
    renderDocs(filtered, months);
    renderCategories(current);
    renderMotifs(current);
    renderArticles(current);
    renderLocataires(current);
    renderEtages(current);
    renderRecent(current);

    const generated = new Date().toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
    $('page-footer').textContent = `Source : ${sourceLabel()} · ${fmt(state.records.length)} lignes`
        + `${state.totalInSheet && state.totalInSheet > state.records.length ? ` (sur ${fmt(state.totalInSheet)} dans la feuille)` : ''}`
        + ` · Généré le ${generated} · Les réceptions de matériel ne sont pas comptées.`;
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
    element.textContent = `${arrow} ${sign}${fmt(Math.abs(diff))}${pct !== null ? ` (${sign}${fmt(Math.abs(pct))} %)` : ''} vs ${D.rangeLabel(prevRange)}`;
}

function renderKpis(current, previous, prevRange, filtered, months, incomplete) {
    const now = D.summary(current);
    const before = previous ? D.summary(previous) : null;

    $('k-bulbs').textContent = fmt(now.bulbs);
    $('k-bons').textContent = fmt(now.bons);
    $('k-tournees').textContent = fmt(now.tournees);
    setDelta($('k-bulbs-delta'), now.bulbs, before ? before.bulbs : null, prevRange, incomplete);
    setDelta($('k-bons-delta'), now.bons, before ? before.bons : null, prevRange, incomplete);
    setDelta($('k-tournees-delta'), now.tournees, before ? before.tournees : null, prevRange, incomplete);

    const { average, months: averageMonths } = D.averagePerMonth(filtered, months);
    $('k-average').textContent = fmt(average, average < 10 ? 1 : 0);
    $('k-average-note').textContent = averageMonths
        ? `ampoules / mois · sur ${averageMonths} mois complet${averageMonths > 1 ? 's' : ''}`
        : 'Pas encore de mois complet';

    const top = D.rankBy(current, etageGroupKey, etageLabel)[0];
    $('k-etage').textContent = top ? top.label : '–';
    $('k-etage').title = top ? top.label : '';
    $('k-etage-note').textContent = top
        ? `${fmt(top.value)} ampoules (${fmt(now.bulbs ? Math.round((top.value / now.bulbs) * 100) : 0)} %)`
        : 'Aucune donnée';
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
    charts[key] = new Chart(canvas, { ...config, plugins });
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
    const neutral = NEUTRAL_COLORS[isDark() ? 'dark' : 'light'];
    // Los meses del período elegido en tinta oscura, los demás en gris (contexto)
    const colors = series.map(item => (item.month >= range.from && item.month <= range.to ? neutral.ink : neutral.muted));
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
        ? `${months.length} mois jusqu'à ${D.monthLabel(range.to)} · la période choisie en foncé`
        : D.monthLabel(range.to);
}

function renderDocs(filtered, months) {
    const series = D.monthlySeries(filtered, months);
    const dark = isDark();
    const surface = token('--surface');
    const line = (label, values, color) => ({
        label,
        data: values,
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2,
        pointRadius: 4,
        pointHoverRadius: 6,
        pointBorderColor: surface,
        pointBorderWidth: 2,
        tension: 0
    });
    const options = baseOptions({ valueSuffix: '' });
    options.interaction = { mode: 'index', intersect: false };
    options.plugins.legend = {
        display: true,
        position: 'bottom',
        labels: { color: token('--text-2'), font: { family: 'Outfit', size: 12 }, usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 16 }
    };
    options.plugins.tooltip.callbacks.title = (items) => D.monthLabel(series[items[0].dataIndex].month);
    options.plugins.tooltip.callbacks.label = (context) => ` ${fmt(context.parsed.y)} ${context.dataset.label.toLowerCase()}`;
    // Las dos líneas se acercan: sin cifras sobre los puntos (eje, tooltip y vista de tabla las dan)
    options.plugins.datalabels = { display: false };
    drawChart('docs', {
        type: 'line',
        data: {
            labels: series.map(item => D.shortMonthLabel(item.month)),
            datasets: [
                line('Bons de travail', series.map(item => item.bons), taskColor('Bon de travail', dark)),
                line('Tournées', series.map(item => item.tournees), taskColor('Tournée', dark))
            ]
        },
        options
    }, `Bons de travail et tournées par mois : ${series.map(item => `${D.monthLabel(item.month)} ${item.bons} bons, ${item.tournees} tournées`).join(' ; ')}`, {
        columns: ['Mois', 'Bons de travail', 'Tournées'],
        rows: series.map(item => [D.monthLabel(item.month), item.bons, item.tournees])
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
    renderRanking('categorie', D.rankBy(current, record => record.categorie), row => getCategoryColor(row.key, dark), 'Ampoules par catégorie', 'Catégorie');
}

function renderMotifs(current) {
    const neutral = NEUTRAL_COLORS[isDark() ? 'dark' : 'light'];
    const rows = D.rankBy(current, record => record.motif || D.NO_MOTIF, D.motifLabel);
    // "Sans motif" no es un motivo: va al final y en gris
    rows.sort((a, b) => (a.key === D.NO_MOTIF) - (b.key === D.NO_MOTIF));
    renderRanking('motif', rows, row => (row.key === D.NO_MOTIF ? neutral.muted : neutral.ink), 'Ampoules par motif', 'Motif');
}

function renderArticles(current) {
    const neutral = NEUTRAL_COLORS[isDark() ? 'dark' : 'light'];
    const names = new Map();
    current.forEach(record => {
        const key = record.id_item || record.description;
        if (key && !names.has(key)) names.set(key, record.description || key);
    });
    const rows = D.topWithOthers(D.rankBy(current, record => record.id_item || record.description, key => names.get(key) || key), 8, 'Autres articles');
    renderRanking('articles', rows, row => (row.isOther ? neutral.muted : neutral.ink), 'Articles les plus remplacés', 'Article');
}

function renderLocataires(current) {
    const neutral = NEUTRAL_COLORS[isDark() ? 'dark' : 'light'];
    renderRanking('locataire', D.rankBy(current, record => record.locataire || 'Non assigné'), () => neutral.ink, 'Ampoules par locataire', 'Locataire');
}

function renderEtages(current) {
    const neutral = NEUTRAL_COLORS[isDark() ? 'dark' : 'light'];
    const rows = D.topWithOthers(D.rankBy(current, etageGroupKey, etageLabel), 10, 'Autres étages');
    renderRanking('etage', rows, row => (row.isOther ? neutral.muted : neutral.ink), 'Étages les plus actifs', 'Étage');
}

const SHORT_DATE = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });

function formatDay(value) {
    const [year, month, day] = String(value).split('-').map(Number);
    if (!year || !month || !day) return String(value || '');
    return SHORT_DATE.format(new Date(year, month - 1, day));
}

function renderRecent(current) {
    const rows = [...current].sort((a, b) => b.date.localeCompare(a.date)).slice(0, RECENT_ROWS);
    const body = $('recent-table').querySelector('tbody');
    body.replaceChildren(...rows.map(record => {
        const tr = document.createElement('tr');
        const doc = record.num_bon ? `Bon ${record.num_bon}` : record.num_tache ? `Tournée ${record.num_tache}` : record.tache;
        const cells = [
            [formatDay(record.date)],
            [doc],
            [record.etage || '—'],
            [record.locataire || '—'],
            [record.description || record.id_item, 'wrap'],
            [fmt(record.quantite), 'num'],
            [record.motif || '—']
        ];
        cells.forEach(([value, className]) => {
            const td = document.createElement('td');
            td.textContent = value;
            if (className) td.className = className;
            tr.append(td);
        });
        return tr;
    }));
    $('recent-sub').textContent = current.length
        ? `Les ${Math.min(RECENT_ROWS, current.length)} plus récentes de la période, sur ${fmt(current.length)} lignes`
        : 'Aucune intervention pour ces filtres';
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
    $('api-url').value = storage.get(KEYS.url);
    $('api-token').value = storage.get(KEYS.token);
    $('connect-dialog').showModal();
}

function bindUi() {
    $('f-period').addEventListener('change', (event) => { state.period = event.target.value; render(); });
    FILTER_FIELDS.forEach(field => $(`f-${field}`).addEventListener('change', render));
    $('reset-filters').addEventListener('click', () => {
        FILTER_FIELDS.forEach(field => { $(`f-${field}`).value = ''; });
        const periodSelect = $('f-period');
        periodSelect.value = D.defaultPeriod(state.records);
        state.period = periodSelect.value;
        render();
    });

    $('filters-toggle').addEventListener('click', () => {
        const sidebar = $('sidebar');
        const open = !sidebar.classList.contains('is-open');
        sidebar.classList.toggle('is-open', open);
        $('filters-toggle').setAttribute('aria-expanded', String(open));
    });

    $('refresh-btn').addEventListener('click', () => {
        if (storage.get(KEYS.url)) fetchLive();
        else openConnect();
    });
    $('connect-btn').addEventListener('click', openConnect);
    $('empty-connect').addEventListener('click', openConnect);
    $('connect-cancel').addEventListener('click', () => $('connect-dialog').close());
    $('connect-form').addEventListener('submit', () => {
        storage.set(KEYS.url, $('api-url').value.trim());
        storage.set(KEYS.token, $('api-token').value.trim());
        fetchLive();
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
            const box = chart.canvas.parentElement;
            const width = card && card.classList.contains('card-wide') ? PRINT_WIDTH.wide : PRINT_WIDTH.half;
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
    applySavedTheme();
    bindUi();
    // Primero lo que ya hay en este navegador (inmediato), luego la hoja en vivo
    const cached = storage.json(KEYS.cache);
    if (Array.isArray(cached) && cached.length) setData(cached, 'cache');
    if (storage.get(KEYS.url)) {
        await fetchLive();
    } else if (!state.records.length) {
        setStatus('Non connecté à la feuille.');
        showEmpty();
    }
}

init();
