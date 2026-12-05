// Elo, as FIDE uses it: K = 40 for a player's first 30 rated games (so a
// new rating finds its level fast), 20 after. Ratings never go below 100.
export function expected(a: number, b: number): number {
  return 1 / (1 + 10 ** ((b - a) / 400))
}

export function kFactor(ratedGames: number): number {
  return ratedGames < 30 ? 40 : 20
}

// score: 1 win, 0.5 draw, 0 loss (from `rating`'s side).
export function ratingDiff(rating: number, opponent: number, score: number, ratedGames: number): number {
  const d = Math.round(kFactor(ratedGames) * (score - expected(rating, opponent)))
  return Math.max(d, 100 - rating)
}
