// Bandeiras em SVG: o emoji de bandeira não aparece no Windows (vira "BR").
const base = { width: 16, height: 12, viewBox: "0 0 16 12", "aria-hidden": true, className: "rounded-[2px]" } as const;

export function FlagBR() {
  return (
    <svg {...base}>
      <rect width="16" height="12" fill="#229e45" />
      <path d="M8 1.4 14.6 6 8 10.6 1.4 6Z" fill="#f8e509" />
      <circle cx="8" cy="6" r="2.6" fill="#2b3b8f" />
    </svg>
  );
}

export function FlagUS() {
  return (
    <svg {...base}>
      <rect width="16" height="12" fill="#fff" />
      {[0, 2, 4, 6, 8, 10].map((y) => (
        <rect key={y} y={y * 1.0909} width="16" height="1.0909" fill="#b22234" />
      ))}
      <rect width="7" height="6.5" fill="#3c3b6e" />
    </svg>
  );
}

export function FlagES() {
  return (
    <svg {...base}>
      <rect width="16" height="12" fill="#c60b1e" />
      <rect y="3" width="16" height="6" fill="#ffc400" />
    </svg>
  );
}
