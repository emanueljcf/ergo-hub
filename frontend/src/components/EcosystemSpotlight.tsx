import { useEffect, useState } from 'react'

export interface SpotlightProject {
  name: string
  tagline: string
  url: string
  image?: string
  logo?: string
  objectPosition?: string
  gradient: string
  /** Light background (e.g. white) — use dark text and skip the dark overlay. */
  light?: boolean
}

const ROTATE_MS = 10_000

export function EcosystemSpotlight({ projects }: { projects: SpotlightProject[] }) {
  const [index, setIndex] = useState(0)

  useEffect(() => {
    // Depending on `index` means a manual dot click resets the countdown
    // instead of the auto-advance potentially firing right after.
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % projects.length)
    }, ROTATE_MS)
    return () => clearInterval(id)
  }, [index, projects.length])

  const project = projects[index]

  return (
    // overflow-anchor: none — a real, reported bug: scrolled to where this
    // banner sits partially above the viewport's top edge, each auto-
    // rotate swap (the image<->gradient-div branch below mounts/unmounts
    // a different element every slide, not just an src change) was enough
    // DOM churn for the browser's scroll-anchoring heuristic to nudge the
    // scroll position, felt as a small vertical "jump" the user didn't
    // cause. This section's own height never actually changes (h-[218px]
    // fixed below), so anchoring here was never doing anything useful to
    // begin with — safe to opt out of entirely.
    <section className="relative rounded-lg overflow-hidden border border-ergo-chrome/20 mb-6" style={{ overflowAnchor: 'none' }}>
      <div
        className="relative h-[218px] overflow-hidden cursor-pointer group"
        onClick={() => window.open(project.url, '_blank', 'noopener,noreferrer')}
      >
        {project.image ? (
          <img
            src={project.image}
            alt={project.name}
            className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-105"
            style={{ objectPosition: project.objectPosition ?? 'center' }}
          />
        ) : (
          <div className={`absolute inset-0 ${project.gradient}`} />
        )}
        {!project.light && (
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/10" />
        )}

        <div
          className={`relative z-10 h-full flex flex-col items-center justify-between py-4 px-5 text-center ${
            project.light ? 'text-ergo-dark' : 'text-white'
          }`}
        >
          <span
            className={`text-[0.65rem] font-semibold uppercase tracking-wider ${
              project.light ? 'text-black/50' : 'text-white/70'
            }`}
          >
            Ecosystem Spotlight
          </span>

          <div className="flex flex-col items-center gap-2">
            {project.logo && <img src={project.logo} alt="" className="w-[84px] h-[84px] object-contain" />}
            <div>
              <div className="text-xl font-bold drop-shadow">{project.name}</div>
              <div className={`text-sm ${project.light ? 'text-black/60' : 'text-white/80'}`}>{project.tagline}</div>
            </div>
          </div>

          <div className="flex gap-1.5">
            {projects.map((p, i) => (
              <button
                key={p.name}
                type="button"
                aria-label={`Show ${p.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setIndex(i)
                }}
                className={`w-[7px] h-[7px] rounded-full transition-colors ${
                  i === index
                    ? 'bg-ergo-orange'
                    : project.light
                      ? 'bg-black/25 hover:bg-black/45'
                      : 'bg-white/35 hover:bg-white/60'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
