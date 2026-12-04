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
// proxy contract. `match` is the base name as
// nft/collections.ts derives it (lower case, numbering removed), e.g.
// "Ergo Champions #1018" → "ergo champions".
export interface VerifiedCollection {
  slug: string // URL id, e.g. 'ergo-champions'
  name: string // display name
  match: string[] // base names that belong to it
  minters: string[] // minter keys: wallet addresses or script:<template hash>
}

export const VERIFIED_COLLECTIONS: VerifiedCollection[] = []
