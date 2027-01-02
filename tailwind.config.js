/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        mist: '#EEF0F5',
        ink: '#1C1C2B',
        inkSoft: '#2B2B3F',
        sun: '#FFD52E',
        ash: '#8A8D9F'
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"Hind Siliguri"', 'system-ui', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', '"Hind Siliguri"', 'system-ui', 'sans-serif'],
        bn: ['"Hind Siliguri"', '"Plus Jakarta Sans"', 'system-ui', 'sans-serif']
      },
      boxShadow: {
        soft: '0 10px 30px rgba(28, 28, 43, 0.07)',
        pill: '0 12px 28px rgba(28, 28, 43, 0.22)',
        card: '0 6px 20px rgba(28, 28, 43, 0.055)'
      }
    }
  },
  plugins: []
};
