// Ergo Hub's mark (concept B, "Sigma node", chosen 2026-12-04): a Σ drawn
// as a path through five network nodes, the middle one solid, the hub.
// Same drawing as public/favicon.svg.
export function ErgoHubLogo({ size = 24, className }: { size?: number; className?: string }) {
  const nodes: [number, number][] = [[34, 9], [13, 9], [25, 24], [13, 39], [34, 39]]
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={className} aria-hidden="true">
      <path d="M34 9H13l12 15-12 15h21" fill="none" stroke="#FF5722" strokeWidth="4.2" strokeLinejoin="round" strokeLinecap="round" />
      {nodes.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i === 2 ? 5 : 3.6} fill={i === 2 ? '#FF5722' : '#0D1117'} stroke="#FF5722" strokeWidth="2.6" />
      ))}
    </svg>
  )
}
