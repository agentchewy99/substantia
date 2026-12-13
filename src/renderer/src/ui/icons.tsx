// App-specific SVG icons.
export function AppLogo(props: { size?: number }) {
  const s = props.size ?? 18;
  return (
    <svg width={s} height={s} viewBox="0 0 64 64">
      <defs>
        <linearGradient id="tfg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4aa3ff" />
          <stop offset="1" stopColor="#7b4dff" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#tfg)" />
      <circle cx="30" cy="34" r="17" fill="#0f1220" opacity="0.85" />
      <circle cx="30" cy="34" r="17" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="2.5" />
      <path d="M17 33 C 23 27, 34 41, 43 31" stroke="#ffb347" strokeWidth="4.5" fill="none" strokeLinecap="round" />
      <path d="M40 9 L55 24 L47 26 L38 17 Z" fill="#fff" />
    </svg>
  );
}
