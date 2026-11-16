// Shared visual constants for the whole FleetOps interface. Keep structural values
// here so Fleet, Workshop, Compliance, SHEQ and administration screens do not
// slowly develop their own competing card, radius and motion systems.
export const designTokens = {
  radius: {
    xs: 8,
    sm: 12,
    md: 16,
    lg: 20,
    xl: 24,
    pill: 999,
  },
  shadow: {
    light: {
      low: '0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 18px rgba(15, 23, 42, 0.04)',
      medium: '0 12px 32px -18px rgba(15, 23, 42, 0.32)',
      high: '0 20px 48px -22px rgba(15, 23, 42, 0.42)',
    },
    dark: {
      low: '0 1px 0 rgba(255, 255, 255, 0.03)',
      medium: '0 16px 36px -20px rgba(0, 0, 0, 0.72)',
      high: '0 24px 56px -24px rgba(0, 0, 0, 0.82)',
    },
  },
  motion: {
    fast: '140ms',
    standard: '200ms',
    slow: '320ms',
  },
  layout: {
    contentMaxWidth: 1760,
    sidebar: 272,
    sidebarCollapsed: 76,
  },
};

export const semanticStatusColors = {
  success: '#0f9f6e',
  warning: '#d97706',
  error: '#dc2626',
  info: '#2563eb',
};

/**
 * The shadow a card sits on: barely there in light mode (a hairline and a
 * soft lift), deeper in dark mode where a light shadow would vanish.
 */
export const cardShadow = (theme) => (theme.palette.mode === 'light' ? designTokens.shadow.light.low : designTokens.shadow.dark.medium);
