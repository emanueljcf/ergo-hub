// Rosen Bridge's symbol (the RSN mark: a rounded octagon around a double
// chevron), from the RSN logo this site already bundles
// (assets/token-logos/8b08cdd5….svg), with its shaded centre and hexagon
// spiral removed. Drawn in currentColor at the same size and stroke weight
// as the sidebar's Lucide icons, so it takes the nav's muted/orange colours
// like its neighbours.
export function RosenIcon({ size = 24, strokeWidth = 2, className }: { size?: number; strokeWidth?: number; className?: string }) {
  // The logo's own 104.78×103.61 box with a thin margin: drawn 10% larger
  // than Lucide's 2-in-24 padding would give, since its octagon outline
  // read smaller than its neighbours. Stroke scaled to match (109.8/24).
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="-2.5 -2.56 109.8 108.73"
      className={className}
      aria-hidden="true"
    >
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth * 4.55}
        strokeLinejoin="round"
        d="m84.02,15.71l-28.2-11.53c-2.2-.9-4.66-.9-6.86,0l-28.2,11.53c-2.23.91-4,2.67-4.93,4.88l-11.62,27.71c-.94,2.24-.94,4.77,0,7.01l11.62,27.71c.93,2.22,2.7,3.97,4.93,4.88l28.2,11.53c2.2.9,4.66.9,6.86,0l28.2-11.53c2.23-.91,4-2.67,4.93-4.88l11.62-27.71c.94-2.24.94-4.77,0-7.01l-11.62-27.71c-.93-2.22-2.7-3.97-4.93-4.88Z"
      />
      <path fill="currentColor" d="m82.21,38.52l-9.05-9.45H22.57l22.34,23-22.34,22.46h12.74l23.45-22.46-13.85-13.55h37.3Z" />
      <path fill="currentColor" d="m66.28,42.66h-13l10.03,9.44-23.59,22.43h13.56l23.22-22.43-10.22-9.44Z" />
    </svg>
  )
}
