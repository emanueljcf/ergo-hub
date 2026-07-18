/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ergo: {
          orange: '#FF5722',
          dark: '#000000',
          panel: '#0D1117',
          raised: '#161B22',
          border: '#242A33',
          text: '#C9D1D9',
          muted: '#8B949E',
          up: '#3FB950',
          down: '#F85149',
        },
      },
    },
  },
  plugins: [],
}
