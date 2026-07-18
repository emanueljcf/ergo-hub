/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ergo: {
          orange: '#FF5722',
          dark: '#0D1117',
          panel: '#161B22',
          border: '#30363D',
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
