import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // A full-height page leaves room for the strip that says you are being
      // supervised (components/SupervisionBar.tsx), when there is one.
      height: { dvh: "calc(100dvh - var(--top-strip, 0px))" },
      minHeight: { dvh: "calc(100dvh - var(--top-strip, 0px))" },
    },
  },
  plugins: [],
};

export default config;
