/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './explorer.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Self-hosted (index.css) instead of the default system-font-mono
      // stack — see index.css's @font-face comment for why: without this,
      // every visitor's OS supplies a different monospace font with
      // different internal metrics, which broke pixel-tuned vertical
      // centering on small badge/label text. Real fallbacks kept after
      // it in case the woff2 ever fails to load.
      fontFamily: {
        mono: [
          '"JetBrains Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          '"Liberation Mono"',
          '"Courier New"',
          'monospace',
        ],
      },
      colors: {
        ergo: {
          orange: '#FF5722',
          dark: '#000000',
          panel: '#000000',
          raised: '#161B22',
          border: '#242A33',
          chrome: '#C9D1D9',
          text: '#C9D1D9',
          muted: '#8B949E',
          up: '#3FB950',
          down: '#F85149',
          // Degraded-but-working state (status indicator).
          warn: '#D29922',
        },
      },
    },
  },
  plugins: [],
}
