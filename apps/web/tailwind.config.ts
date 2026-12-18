import type { Config } from "tailwindcss"

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        porcelain: {
          canvas: "#f7f4ee",
          surface: "#ffffff",
          elevated: "#f2ede4",
          ink: "#181613",
          muted: "#5f5950",
          subtle: "#8b8378",
          gold: "#9e753b",
          "gold-bright": "#c59b5c",
          jade: "#246a55",
          warn: "#a45e16",
        },
      },
    },
  },
  plugins: [],
} satisfies Config
