import { useEffect, useState } from 'react'

export interface SpotlightProject {
  name: string
  tagline: string
  url: string
  image?: string
  objectPosition?: string
  gradient: string
}

const ROTATE_MS = 10_000

export function EcosystemSpotlight({ projects }: { projects: SpotlightProject[] }) {
  const [index, setIndex] = useState(0)

  useEffect(() => {
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % projects.length)
    }, ROTATE_MS)
    return () => clearInterval(id)
  }, [projects.length])

  const project = projects[index]

  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg overflow-hidden mb-6">
      <div className="px-4.5 py-3 border-b border-ergo-border">
        <h2 className="font-semibold text-sm">Ecosystem Spotlight</h2>
      </div>

      <div className="relative">
        <div
          className="relative h-56 overflow-hidden cursor-pointer group"
          onClick={() => window.open(project.url, '_blank', 'noopener,noreferrer')}
        >
          {project.image ? (
            <img
              key={project.image}
              src={project.image}
              alt={project.name}
              className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-105"
              style={{ objectPosition: project.objectPosition ?? 'center' }}
            />
          ) : (
            <div className={`absolute inset-0 ${project.gradient}`} />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/10" />

          <div className="relative z-10 h-full flex flex-col justify-end p-5">
            <div className="text-xl font-bold text-white drop-shadow">{project.name}</div>
            <div className="text-sm text-white/80">{project.tagline}</div>
          </div>
        </div>

        <div className="absolute bottom-3 right-4 z-10 flex gap-1.5">
          {projects.map((p, i) => (
            <button
              key={p.name}
              type="button"
              aria-label={`Show ${p.name}`}
              onClick={() => setIndex(i)}
              className={`w-1.5 h-1.5 rounded-full transition-colors ${
                i === index ? 'bg-ergo-orange' : 'bg-white/35 hover:bg-white/60'
              }`}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
