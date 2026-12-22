/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./quartz/static/intro-maps/*/*.html"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "Inter",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
      },
      colors: {
        paper: "#FAF8F4",
        ink: "#1E242B",
        holdFill: "#F2F6FA",
        holdBorder: "#7A9BB8",
        commitFill: "#FDF9F1",
        commitBorder: "#C99652",
        activate: "#1D7A5F",
        inhibit: "#C0392B",
        proteolysis: "#A93226",
        substrate: "#5B6B7C",
        ch3: "#D47A2A",
      },
    },
  },
  plugins: [],
}
