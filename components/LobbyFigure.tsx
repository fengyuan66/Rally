import styles from "./Lobby.module.css";

const COLOURS = [
  "#2563eb",
  "#e11d48",
  "#0d9488",
  "#d97706",
  "#7c3aed",
  "#16a34a",
  "#db2777",
  "#0284c7",
  "#ca5b1b",
  "#4d7c0f",
];

/** A number that is always the same for the same text, so people keep their look. */
export function hashOf(text: string): number {
  let hash = 7;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

const DARK = "#1e2433";

/** What someone wears on their head. The last one is nothing. */
const HEADWEAR = [
  // Cap
  <g key="cap" fill={DARK}>
    <path d="M20 45a20 17 0 0 1 40 0Z" />
    <rect x="50" y="41" width="20" height="5" rx="2.5" />
  </g>,
  // Beanie
  <g key="beanie">
    <path d="M20 46a20 19 0 0 1 40 0Z" fill="#fff" opacity="0.9" />
    <rect x="18" y="42" width="44" height="7" rx="3.5" fill={DARK} />
    <circle cx="40" cy="26" r="5" fill={DARK} />
  </g>,
  // Headphones
  <g key="headphones" fill="none" stroke={DARK} strokeWidth="4">
    <path d="M18 56a22 22 0 0 1 44 0" />
    <path d="M18 54v9M62 54v9" strokeWidth="8" strokeLinecap="round" />
  </g>,
  // Two buns
  <g key="buns" fill={DARK}>
    <circle cx="25" cy="36" r="7" />
    <circle cx="55" cy="36" r="7" />
  </g>,
  null,
];

interface LobbyFigureProps {
  /** Decides the colours and headwear: the person's avatar seed, or their id. */
  seed: string;
  handUp: boolean;
  className?: string;
}

/** One person in the Lobby. Decorative: say who it is in text beside it. */
export function LobbyFigure({ seed, handUp, className = "h-24 w-[4.4rem]" }: LobbyFigureProps) {
  const hash = hashOf(seed);
  const colour = COLOURS[hash % COLOURS.length];
  const delay = { animationDelay: `-${(hash % 30) / 10}s` };
  return (
    <svg viewBox="0 0 80 110" className={className} aria-hidden="true">
      <ellipse cx="40" cy="105" rx="24" ry="4.5" fill="#000" opacity="0.18" />
      <g className={styles.sway} style={delay}>
        <g stroke={DARK} strokeWidth="7" strokeLinecap="round">
          <path d="M32 92v10M48 92v10" />
        </g>
        <path d="M21 66q-9 7-6 18" stroke={colour} strokeWidth="9" strokeLinecap="round" fill="none" />
        {handUp ? (
          <g className={styles.wave} style={delay}>
            <path d="M59 66q12-14 9-36" stroke={colour} strokeWidth="9" strokeLinecap="round" fill="none" />
            <circle cx="68" cy="24" r="7.5" fill="#ffe0b8" />
          </g>
        ) : (
          <path d="M59 66q9 7 6 18" stroke={colour} strokeWidth="9" strokeLinecap="round" fill="none" />
        )}
        <rect x="18" y="32" width="44" height="64" rx="22" fill={colour} />
        <ellipse cx="40" cy="56" rx="17" ry="14" fill="#ffe0b8" />
        <g fill={DARK}>
          <circle cx="34" cy="54" r="2.2" />
          <circle cx="46" cy="54" r="2.2" />
        </g>
        <path
          d={handUp ? "M34 60q6 7 12 0" : "M35 61q5 4 10 0"}
          stroke={DARK}
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
        {HEADWEAR[Math.floor(hash / COLOURS.length) % HEADWEAR.length]}
      </g>
    </svg>
  );
}
