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
          950: '#070B12',
          900: '#0D1420',
          850: '#131C2B',
          800: '#1A2639',
        },
      },
      boxShadow: {
        broadcast: '0 20px 50px -12px rgba(0, 0, 0, 0.7)',
        emeraldGlow: '0 0 30px -8px rgba(16, 185, 129, 0.35)',
      },
    },
  },
  plugins: [],
} satisfies Config;
