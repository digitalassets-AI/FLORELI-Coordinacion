/**
 * Sistema de Diseño Ergonómico de Oficina ("Low-Eye-Strain Office Theme")
 * Diseñado específicamente para jornadas largas de coordinación florícola:
 * - Fondos cálidos mate (Warm Alabaster / Soft Slate) sin blanco puro encandilante (#FFFFFF)
 * - Tipografía mediana-grande de alta legibilidad (base 16px, tablas numéricas 17px-18px tabular-nums)
 * - Contraste AAA (> 7:1) en textos operativos y financieros
 */

export const OFFICE_ERGONOMIC_THEME = {
  palette: {
    appBackground: '#F3F4F6',      // Gris cálido de oficina (descansa la vista)
    surfaceCard: '#FAF9F6',        // Marfil suave / papel mate anti-reflejo
    surfaceElevated: '#FFFFFF',    // Reservado para celdas activas y hojas A4
    sidebarBg: '#1E293B',          // Azul pizarra profundo de oficina (Slate 800)
    sidebarActive: '#334155',      // Slate 700
    primaryAccent: '#0F766E',      // Verde esmeralda corporativo (Teal 700 - sereno y legible)
    secondaryAccent: '#1D4ED8',    // Azul institucional (Blue 700)
    textPrimary: '#0F172A',        // Tinta carbón profunda (Slate 900)
    textSecondary: '#334155',      // Gris pizarra medio-oscuro (Slate 700)
    borderSubtle: '#CBD5E1',       // Bordes definidos para lectura de matrices (Slate 300)
    statusComplete: '#15803D',     // Verde confirmación (Green 700)
    statusMissing: '#B91C1C',      // Rojo alerta sobrio (Red 700)
    statusSurplus: '#B45309',      // Ámbar ejecutivo (Amber 700)
  },
  typography: {
    baseFontSize: '16px',          // Letra mediana-grande por defecto (en lugar de 12-14px)
    tableCellFontSize: '17px',     // Números de tallos, bonches y precios claramente visibles
    sectionTitleFontSize: '22px',
    kpiValueFontSize: '26px',
    lineHeight: '1.55',
  },
} as const;
