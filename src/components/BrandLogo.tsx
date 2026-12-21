interface BrandLogoProps {
  size?: number;
  customUrl?: string;
}

export function BrandLogo({ size = 40, customUrl }: BrandLogoProps) {
  if (customUrl && customUrl !== '/icon.svg') {
    return (
      <img
        src={customUrl}
        alt="Robert's Grill"
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        className="rounded-lg object-cover shrink-0 border border-[#eab308]/40"
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className="shrink-0"
      aria-label="Logo Robert's Grill"
    >
      <rect width="64" height="64" rx="14" fill="#170c0c" stroke="#eab308" strokeWidth="2.5" />
      <path d="M32 8 C35 13, 38 15, 36.5 19.5 C35.5 22, 33.5 23, 32 24 C30.5 23, 28.5 22, 27.5 19.5 C26 15, 29 13, 32 8 Z" fill="#facc15" />
      <text
        x="32"
        y="50"
        textAnchor="middle"
        fontFamily="Barlow Condensed, Impact, Arial Black, sans-serif"
        fontWeight="800"
        fontSize="36"
        fill="#dc2626"
        stroke="#facc15"
        strokeWidth="1.4"
        paintOrder="stroke fill"
      >
        R
      </text>
    </svg>
  );
}
