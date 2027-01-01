import { encode } from 'uqr';

/**
 * A QR code of `text`, for a phone's camera. Always dark on light,
 * whatever the theme: a camera reads contrast, not the page's colours.
 */
export default function QrCode({
  text,
  label,
  className = 'h-44 w-44',
}: {
  text: string;
  /** What the code is, for someone who cannot see it. */
  label: string;
  className?: string;
}) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  let path = '';
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    });
  });
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      className={className}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="white" />
      <path d={path} fill="black" />
    </svg>
  );
}
