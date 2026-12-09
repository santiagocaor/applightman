// js/accordion.js — Secciones plegables de la pestaña Points: empiezan cerradas, y al abrir una
// se cierran las demás (acordeón). El título de cada sección es el botón que la abre.

function cards() {
    return [...document.querySelectorAll('.acc-card')];
}

function setOpen(card, open) {
    card.classList.toggle('collapsed', !open);
    const toggle = card.querySelector('.acc-toggle');
    toggle?.setAttribute('aria-expanded', String(open));
    if (open) card.dispatchEvent(new CustomEvent('section-open'));
}

export function isSectionOpen(id) {
    const card = document.getElementById(id);
    return Boolean(card && !card.classList.contains('collapsed'));
}

// Abre una sección (y cierra las otras de la misma vista). scroll: la lleva arriba de la pantalla.
export function openSection(id, { scroll = false } = {}) {
    const card = document.getElementById(id);
    if (!card || !card.classList.contains('acc-card')) return;
    const view = card.closest('.view') || document;
    view.querySelectorAll('.acc-card').forEach(other => {
        if (other !== card && !other.classList.contains('collapsed')) setOpen(other, false);
    });
    if (card.classList.contains('collapsed')) setOpen(card, true);
    if (scroll) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function initAccordion() {
    cards().forEach(card => {
        card.querySelector('.acc-toggle')?.addEventListener('click', () => {
            // En pantalla completa el plano no se pliega: se cierra con "Fermer"
            if (card.classList.contains('expanded')) return;
            if (card.classList.contains('collapsed')) {
                openSection(card.id);
                // Al cerrarse una sección de más arriba la página se mueve: la abierta vuelve a la vista
                requestAnimationFrame(() => {
                    const top = card.getBoundingClientRect().top;
                    if (top < 0 || top > window.innerHeight * 0.6) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
                });
            } else {
                setOpen(card, false);
            }
        });
    });
}

// ---------- Bloques de Stats ----------
// Cada bloque de gráficas se pliega con su título. Sin elección guardada: en el teléfono solo el
// primero está abierto (la página es larga); en pantalla ancha, todos. La elección se recuerda.
const STATS_BLOCKS_KEY = 'lightman_stats_blocks';

function savedStatsBlocks() {
    try { return JSON.parse(localStorage.getItem(STATS_BLOCKS_KEY) || 'null'); } catch { return null; }
}

function setBlockOpen(block, open) {
    block.classList.toggle('collapsed', !open);
    block.querySelector('.stats-block-toggle')?.setAttribute('aria-expanded', String(open));
}

export function initStatsBlocks() {
    const blocks = [...document.querySelectorAll('.stats-block')];
    if (blocks.length === 0) return;
    const saved = savedStatsBlocks();
    const wide = window.matchMedia('(min-width: 768px)').matches;
    blocks.forEach(block => {
        const id = block.dataset.block;
        const open = saved && typeof saved[id] === 'boolean' ? saved[id] : (wide || id === '1');
        setBlockOpen(block, open);
        block.querySelector('.stats-block-toggle')?.addEventListener('click', () => {
            const next = block.classList.contains('collapsed');
            setBlockOpen(block, next);
            const state = savedStatsBlocks() || {};
            state[id] = next;
            try { localStorage.setItem(STATS_BLOCKS_KEY, JSON.stringify(state)); } catch { /* solo esta sesión */ }
        });
    });
}
