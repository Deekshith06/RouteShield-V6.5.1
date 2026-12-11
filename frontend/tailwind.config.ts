import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: 'var(--background)',
        surface: 'var(--surface)',
        'surface-subtle': 'var(--surface-subtle)',
        'nav-surface': 'var(--nav-surface)',
        sidebar: 'var(--sidebar)',
        primary: 'var(--primary)',
        secondary: 'var(--secondary)',
        'location-selected': 'var(--location-selected)',
        'route-primary': 'var(--route-primary)',
        'text-primary': 'var(--text-primary)',
        'text-secondary': 'var(--text-secondary)',
        border: 'var(--border)',
        safe: 'var(--status-safe)',
        elevated: 'var(--status-warning)',
        blocked: 'var(--status-danger)',
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        sm: '4px',
        DEFAULT: '6px',
        md: '6px',
        lg: '8px',
        xl: '10px',
      },
    },
  },
} satisfies Config
