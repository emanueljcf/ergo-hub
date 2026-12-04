// Verified NFT collections: the marketplace shows a verified badge on these,
// and groups all of a collection's NFTs together even when it was minted
// from more than one address. An NFT counts as part of a verified
// collection only if its base name matches AND it was minted by one of the
// listed addresses (the owner of its issuer box), so a copycat with the
// same name stays unverified.
//
// Curated by hand: add an entry only for a collection the site's owner has
// confirmed. `minters` are minter keys (nft/minter.ts): the minting
// wallet's address, or "script:<hash>" for collections minted through a
// proxy contract. Each one was checked with scripts/scanCollection.ts,
// which groups every token with the collection's name by who minted it.
export interface VerifiedCollection {
  slug: string // URL id, e.g. 'ergo-champions'
  name: string // display name
  minters: string[] // minter keys: wallet addresses or script:<template hash>
  // The NFT's name must match one of these; omit to accept any NFT from
  // these minters (only for minters used by this one project).
  names?: RegExp[]
}

// Checked in order: put narrower entries before broader ones that share a
// minter (e.g. a game's named series before its catch-all items).
export const VERIFIED_COLLECTIONS: VerifiedCollection[] = []
