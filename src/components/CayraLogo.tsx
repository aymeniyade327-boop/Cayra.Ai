import { useId } from 'react';

interface CayraLogoProps {
  size?: number;
  className?: string;
}

export function CayraLogo({ size = 36, className = '' }: CayraLogoProps) {
  const gradId = useId();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1D4ED8" />
          <stop offset="55%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#0EA5E9" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="13" fill={`url(#${gradId})`} />
      <rect
        x="3.25"
        y="3.25"
        width="41.5"
        height="41.5"
        rx="11.75"
        stroke="white"
        strokeOpacity="0.18"
        strokeWidth="1"
      />
      <path
        d="M31.6 15.8C29.4 13.7 26.5 12.5 23.3 12.5C16.7 12.5 11.5 17.65 11.5 24C11.5 30.35 16.7 35.5 23.3 35.5C26.5 35.5 29.4 34.3 31.6 32.2"
        stroke="white"
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <path
        d="M33.2 19.2C33.85 22.05 34.95 23.15 37.8 23.8C34.95 24.45 33.85 25.55 33.2 28.4C32.55 25.55 31.45 24.45 28.6 23.8C31.45 23.15 32.55 22.05 33.2 19.2Z"
        fill="white"
      />
      <circle cx="23.5" cy="24" r="2.75" fill="white" fillOpacity="0.92" />
    </svg>
  );
}
