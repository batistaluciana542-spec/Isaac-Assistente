/* Configuração do Tailwind. O CSS pronto fica em assets/tailwind.css (gerado por: npm run build:css). */
module.exports = {
  darkMode: 'class',
  content: ['./index.html', './assets/js/**/*.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      colors: {
        isaac: {
          bg: '#131314', sidebar: '#1e1f20', surface: '#1e1f20', surfaceHover: '#282a2c',
          input: '#1e1f20', bubble: '#282a2c', border: '#333537', text: '#e3e3e3', muted: '#c4c7c5',
        },
      },
    },
  },
};
