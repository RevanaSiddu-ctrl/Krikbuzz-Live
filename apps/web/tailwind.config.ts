import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Space Grotesk"', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      colors: {
        pitch: {
          950: '#09090B',
          900: '#111113',
          850: '#18181B',
          800: '#27272A',
        },
      },
      boxShadow: {
        broadcast: 'none',
        emeraldGlow: 'none',
      },
    },
  },
  plugins: [],
} satisfies Config;
