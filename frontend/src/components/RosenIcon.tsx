// Rosen Bridge's mark (a rounded octagon around a spiral of turning
// hexagons, from rosen-bridge/ui's AppLogo) redrawn as a line icon in the
// sidebar's Lucide style: 24×24, no fill, currentColor, round joins, so it
// takes the nav's muted/orange colours like its neighbours. The spiral is
// cut down to one turned hexagon; the full one turns to a smudge at 16px.
export function RosenIcon({ size = 24, strokeWidth = 2, className }: { size?: number; strokeWidth?: number; className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {/* Their octagon path (a 40-unit box at 1.5,1.5) scaled into 2..22. */}
      <g transform="translate(2 2) scale(0.5) translate(-1.5 -1.5)">
        <path
          vectorEffect="non-scaling-stroke"
          d="M34.437 6.555L22.906 1.779a3.666 3.666 0 00-2.806 0L8.557 6.555a3.705 3.705 0 00-1.208.81c-.346.349-.62.763-.808 1.219L1.789 20.048a3.793 3.793 0 000 2.904l4.754 11.47c.188.456.462.87.808 1.218.346.348.757.624 1.208.811l11.541 4.77c.9.372 1.907.372 2.806 0l11.535-4.776a3.705 3.705 0 001.208-.81c.346-.349.62-.763.808-1.219l4.755-11.47a3.794 3.794 0 000-2.904l-4.76-11.464a3.73 3.73 0 00-2.015-2.023z"
        />
        {/* One hexagon of the spiral: at 16px more than one turns into a blob. */}
        <path
          vectorEffect="non-scaling-stroke"
          strokeWidth={strokeWidth * 0.8}
          d="M12.766 22.43l3.572-8.117 8.729-.93 5.159 7.189-3.57 8.117-8.729.93-5.16-7.189z"
        />
      </g>
    </svg>
  )
}
