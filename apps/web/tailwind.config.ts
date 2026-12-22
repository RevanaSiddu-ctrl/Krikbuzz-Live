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
          950: '#0B0E14',
          900: '#121721',
          850: '#181F2C',
          800: '#212A3A',
        },
      },
      boxShadow: {
        broadcast: '0 1px 2px 0 rgba(0, 0, 0, 0.35)',
        emeraldGlow: 'none',
      },
    },
  },
  plugins: [],
} satisfies Config;
