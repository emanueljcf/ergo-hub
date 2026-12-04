// Verified NFT collections: a verified badge, and one collection even when
// the NFTs were minted in several ways. Confirmed by the site's owner
// (2026-12-04), each entry vetted with scripts/scanCollection.ts, which
// groups every token with the collection's name by who minted it; numbering
// ranges and overlaps told the real mint from copies.
//
// An NFT is in a verified collection if any of these holds, checked in
// order (put narrower entries before broader ones sharing a minter):
// - collectionTokens: its issuer box holds one of these EIP-34 collection
//   tokens (only the token's holder can mint into the collection: the
//   strongest proof, verifiable on-chain);
// - minters + names: minted by one of these minter keys (nft/minter.ts:
//   the project's own wallet address, or "script:<hash>" of its own minting
//   contract) with a matching name;
// - tokenIds: listed in data/verifiedTokens/<slug>.json, for collections
//   minted through a shared minting service anyone can use, where only the
//   exact token list is safe.
import { readFileSync } from 'node:fs'

export interface VerifiedCollection {
  slug: string
  name: string
  collectionTokens?: string[]
  minters?: string[]
  names?: RegExp[] // with minters: the NFT's name must match one
  tokenIds?: Set<string>
}

const ids = (slug: string) =>
  new Set(JSON.parse(readFileSync(new URL(`./verifiedTokens/${slug}.json`, import.meta.url), 'utf8')) as string[])

const GAME_CONTRACT = 'script:2a3f0d94786d98e6' // the Cyberverse game's minting contract

export const VERIFIED_COLLECTIONS: VerifiedCollection[] = [
  {
    // #0-#2080 from the project wallet. Mew Finance lists these as GEN 1, but
    // they are GEN 2 (the user, 2026-12-04): GEN 1 was CyberPixels' small
    // earlier collection.
    slug: 'cybercitizens-gen2',
    name: 'CyberCitizens GEN 2',
    collectionTokens: ['a914ff7a8f16bd2395ae47af90145ef17afbac4c6ea996e4e4f2c58b6b1a8dc4'],
    minters: ['9hfNCyqJsCSku8HXrV17Y6AaQciCAwkwx4M49imdWjRaTX22Mvz'],
    names: [/^cybercitizen\b/i],
  },
  {
    // #2081 on, minted by the game; 4 other mints reusing those numbers are copies.
    slug: 'cybercitizens-gen3',
    name: 'CyberCitizens GEN3',
    collectionTokens: ['5229337902454a79c1ff2f9ae2206568e0d46dba1a7df6992c399670b7943e3e'],
    minters: [GAME_CONTRACT],
    names: [/^cybercitizen\b/i],
  },
  {
    slug: 'cybercars',
    name: 'CyberCars',
    collectionTokens: ['9cf70965488679affce1d3d413fbed556136b01521e0056d6dbec5fdbbb7584b'],
    minters: [GAME_CONTRACT],
    names: [/^cybercar\b/i],
  },
  {
    // The game's collectibles: its own EIP-34 collection, the emotes
    // collection, plus items minted before those existed.
    slug: 'cyberverse-tradable-items',
    name: 'Cyberverse Tradable Items',
    collectionTokens: [
      'cf8c056216be5f418e14d60aa6f93068dc65dcd3224ba8caa79c6ab136eb0f57', // CyberVerse Tradable Items
      '106c5f873492748c3a8b59a87dfccc6492bf9225640c23cb2d544389cf085e6e', // [CyberVerse] Emotes
      '172a0859fee36d4692976ddc383bc1eb10cba7b476978647e597684530344bfc', // CyberEgg (Mew)
    ],
    // CyberEgg #0-#298 and #301-#3000 from the project's wallets (598 eggs
    // from another wallet repeating #0-#298 are copies, confirmed by the
    // owner); Jackhammers #101-#2600 and any new ones from the game contract.
    minters: [GAME_CONTRACT, '9ewZeC2oQxHWD5A81xSkcW5gVPDySx5pDaUNXC8vQQLm2RwhWkD', '9heWKeEcLG7D2V6dTFM1SoE2UpTL2jYCbDFC64nVUfnLNMtEhHX'],
    names: [/^cyberegg\b/i, /jackhammer/i],
    // By id, everything the project minted through a shared minting
    // service (not safe to match by name): [CyberVerse] emotes and
    // CyberVerse skins from before the emotes collection token; Ergonium and
    // Cyberium Jackhammer #1-#100 (minted first, block ~1,059,100) and
    // Ergonium #2601-#2630 (block 1,251,649, from the emotes' issuer), none
    // reusing a number the game minted; VIP Membership Cards (Silver, Gold,
    // Platinum, Cyberium: one shared numbering), #0-#50 minted one by one
    // (earliest of each number) and #51-#101 from the block 1,044,079 batch
    // (a block-1,044,054 batch of the same numbers, all Silver, was redone
    // 25 blocks later with the right tiers and is left out); Serums
    // SIG-V1 and E-18GN013-313 (block 842,855; same-named tokens from 2
    // blocks earlier are left out). New Jackhammers the game mints are
    // matched by the game contract above, no list update needed.
    tokenIds: ids('cyberverse-tradable-items'),
  },
  {
    slug: 'cyberpet',
    name: 'CyberPet',
    minters: ['9hGSejCfjTcwiKCAPPMMDhvCgFF33VJvmSdMAALHuSxFJkE5u88'],
    names: [/^cyberpet #/i],
  },
  {
    // The owner pointed to a known-legit Mini Champ (#1, wallet 9ekLJf…):
    // minted by 9fwW7V…, the wallet with #1-#600. A second wallet's #1-#200
    // repeat those numbers: copies.
    slug: 'mini-champs',
    name: 'Mini Champs',
    minters: ['9fwW7V1kYtktNg91wyW6n9TTFUCTgjqhiceiGYp3fFPevrNNZ7r'],
    names: [/^mini champs\b/i],
  },
  {
    slug: 'mage-champions',
    name: 'Mage Champions',
    minters: ['9fWcVXLphZyFfGFgJ4SXjowYE7WJj4kYPBr5PQshWYj9mCiQTQc'],
    names: [/^mage champions\b/i],
  },
  {
    slug: 'ergo-champions',
    name: 'Ergo Champions',
    minters: ['script:86eb6ea7042dba6c'],
    names: [/^ergo champions\b/i],
  },
  {
    // #1-#333 from the Ergnomes wallet, #334-#999 from a second one.
    slug: 'ergoats',
    name: 'Ergoats',
    minters: ['9hCqMZy97mi5qooyKzEWSJB4dcdCBoY4FRykNrcNy3wqcgZ4ayH', '9ecL6TWxgWCXKepzsSYKPoGSwDR656vVkarFgV1iHmQfV98VoZe'],
    names: [/^ergoats\b/i],
  },
  {
    // The project's two wallets: Ergnomes #1-#980 then #981-#1424, plus the
    // ERGnomes family pieces they minted (loyalty cards, specials). Matched by
    // minter alone, since listings show each gnome's own name ("Amateur
    // Superergnome"), not "Ergnome #001". Ergoats, from the same first
    // wallet, are matched first above. 129 service mints reusing the
    // numbers are copies.
    slug: 'ergnomes',
    name: 'Ergnomes',
    minters: ['9hCqMZy97mi5qooyKzEWSJB4dcdCBoY4FRykNrcNy3wqcgZ4ayH', '9gf1ysioG6nLCP1YTxPsNKCmVfCj1bs6RLVmV3VeRBFYzky1Tkx'],
  },
  {
    // Minted through a shared service: the exact 300 tokens, the earliest
    // mint of each number (18 numbers were minted again later).
    slug: 'degen-divers',
    name: 'Degen Divers',
    tokenIds: ids('degen-divers'),
  },
  {
    slug: 'peperg',
    name: 'Peperg',
    collectionTokens: ['a40d095644602486de25e312eedeed54b1a1f800b287d24e016c9b8b1fe46d5b'],
  },
  {
    // Two collection tokens from the same issuer, created days apart.
    slug: 'sigmanauts-space-stars',
    name: "Sigmanaut's Space Stars",
    collectionTokens: [
      '699c3bf78e5488cadba1ca0f5f62375211c5a5e119d3cf21408d26eb651adf55',
      'c1cab52d4bd2784f1ebc97f26955228e8a25819a6e7cbf99cba0b1ecaf56a3b5',
    ],
  },
  {
    slug: 'blitz-tcg-1st-edition',
    name: 'Blitz TCG 1st Edition Base Set',
    collectionTokens: ['822ed9428a71bef65e667a6e35313c221711680f893614471a3c133049f9abfd'],
  },
]
