/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#0A0A0A',
        carbon: '#121212',
        graphite: '#191919',
        signal: '#E86A17'
      },
      fontFamily: {
        sans: ['"Times New Roman"', '"Tiro Bangla"', '"Noto Serif Bengali"', 'Times', 'Georgia', 'serif'],
        display: ['"Space Grotesk"', '"Helvetica Neue"', 'Arial', 'sans-serif'],
        bn: ['"Times New Roman"', '"Tiro Bangla"', '"Noto Serif Bengali"', 'Times', 'Georgia', 'serif']
      }
    }
  },
  plugins: []
};
