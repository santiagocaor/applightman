// dashboard/palette.js
// Paleta del tablero de dirección: una sola familia, sobria (azul de base, un acento ocre), al estilo de los
// informes de Power BI. Es propia del tablero: la app y los puntos del plano conservan sus colores.
// Los tonos se validaron por separado en claro y en oscuro (contraste, diferencia normal y con daltonismo):
// las 4 categorías entre todas sus parejas (líneas que se cruzan), los 2 tipos de tarea como pareja.
// LED va en violeta y no en azul: el azul es el de « Le plus élevé » (diferencia normal >= 15 con él).

const PALETTE = {
    light: {
        // Violeta, verde azulado, ocre y ciruela
        categories: ['#8a4fc9', '#18a7a1', '#c0851f', '#9a2f62'],
        // Lo que no tiene categoría o tipo conocido: gris azulado, de contexto
        other: '#9aa5b4',
        // Tournées en azul marino, bons de travail en celeste: mismo tono, se leen como un conjunto
        tasks: { tournee: '#174f9e', bon: '#7cbbf0' },
        // Rankings y barras por mes: el valor destacado en azul, el resto en azul grisáceo claro
        focus: '#215da5',
        context: '#c9d6e6',
        // Segunda línea en las comparaciones: celeste y punteada, como « l'an dernier » en los informes
        compare: '#7cbbf0'
    },
    dark: {
        categories: ['#b46fe0', '#3baca6', '#ca8a10', '#ae4976'],
        other: '#5b6676',
        tasks: { tournee: '#2466c3', bon: '#37a8ec' },
        focus: '#3f86da',
        context: '#3a4656',
        compare: '#37a8ec'
    }
};

// Cada categoría de lampe tiene siempre el mismo tono, aunque un filtro cambie las que se ven
const CATEGORY_SLOTS = [
    [/^led\b/, 0],
    [/flux|compact/, 1],
    [/halog/, 2],
    [/^pl\b/, 3]
];

function mode(dark) {
    return PALETTE[dark ? 'dark' : 'light'];
}

export function chartColors(dark = false) {
    return mode(dark);
}

export function categoryColor(name, dark = false) {
    const key = String(name ?? '').trim().toLowerCase();
    const slot = CATEGORY_SLOTS.find(([pattern]) => pattern.test(key));
    return slot ? mode(dark).categories[slot[1]] : mode(dark).other;
}

// kind: 'bon' o 'tournee' (docReference); cualquier otro valor va en gris de contexto
export function taskTone(kind, dark = false) {
    return mode(dark).tasks[kind] || mode(dark).other;
}

// Relleno degradado bajo una línea: el color de la línea, suave arriba y transparente en el eje
export function areaFill(hex, strength = 0.18) {
    const value = String(hex).replace('#', '');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16));
    return (context) => {
        const { ctx, chartArea } = context.chart;
        if (!chartArea) return `rgba(${r}, ${g}, ${b}, 0)`;
        const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
        gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${strength})`);
        gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        return gradient;
    };
}

function mix(color, target, amount) {
    const parse = (hex) => [0, 2, 4].map(i => parseInt(hex.replace('#', '').slice(i, i + 2), 16));
    const to = parse(target);
    return `#${parse(color).map((c, i) => Math.round(c + (to[i] - c) * amount).toString(16).padStart(2, '0')).join('')}`;
}

// Tono de una barra al pasar el puntero o tocarla. Las barras de contexto (gris azulado) se acercan al
// azul de realce; las de color se oscurecen un poco (se aclaran en modo oscuro), sin cambiar de tono.
// Barra de un mes incompleto: el mismo color, más claro (mezclado con el fondo de la tarjeta)
export function partialShade(color, surface) {
    if (!/^#[0-9a-f]{6}$/i.test(String(color)) || !/^#[0-9a-f]{6}$/i.test(String(surface))) return color;
    return mix(color, surface, 0.55);
}

export function hoverShade(color, dark = false) {
    if (!/^#[0-9a-f]{6}$/i.test(String(color))) return color;
    const palette = mode(dark);
    if (color.toLowerCase() === palette.context) return mix(color, palette.focus, 0.4);
    return mix(color, dark ? '#ffffff' : '#000000', 0.2);
}
