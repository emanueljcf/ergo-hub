{
  // Ergo Hub collection mint request, v1 (random-mint collections). Holds a
  // buyer's payment until the collection's drop box mints them a random
  // NFT. Anyone may fulfil it (Ergo Hub runs a bot that does); the item is
  // drawn by the drop contract from a block hash nobody knew when this box
  // was created, so whoever fulfils it can't choose either.
  //
  // R4  Coll[Byte]  buyer's ErgoTree: where the NFT (or a refund) goes
  // R5  Coll[Byte]  the collection token id (the drop box holds it)
  // R6  Coll[Byte]  blake2b256 of the drop contract's ErgoTree
  //
  // Fulfil: spent as the second input, after a genuine drop box of this
  // collection, and the NFT minted from that drop (its id is the drop box's
  // id) goes to the buyer as the second output.
  //
  // Refund: once REFUND_AFTER blocks have passed since this box's creation
  // height, it can be returned to the buyer, in an output tagged with this
  // box's id (so one refund can't stand for two requests). The buyer can't
  // cancel earlier: that would let them back out after seeing the draw.

  val buyer      = SELF.R4[Coll[Byte]].get
  val collection = SELF.R5[Coll[Byte]].get
  val dropHash   = SELF.R6[Coll[Byte]].get

  val REFUND_AFTER = 30
  val REFUND_FEE   = 2000000L

  // `if` guards, not `&&`: both sides of && get evaluated, and a refund
  // transaction has a single input.
  val fulfilled = if (INPUTS.size < 2 || OUTPUTS.size < 2) false else {
    val drop = INPUTS(0)
    val nft  = OUTPUTS(1)
    INPUTS(1).id == SELF.id &&
    drop.tokens.size > 0 && drop.tokens(0)._1 == collection &&
    blake2b256(drop.propositionBytes) == dropHash &&
    nft.propositionBytes == buyer &&
    nft.tokens.size > 0 && nft.tokens(0)._1 == drop.id && nft.tokens(0)._2 == 1L
  }

  val refunded = HEIGHT > SELF.creationInfo._1 + REFUND_AFTER && OUTPUTS.exists({ (o: Box) =>
    o.propositionBytes == buyer &&
    o.value >= SELF.value - REFUND_FEE &&
    o.R4[Coll[Byte]].getOrElse(Coll[Byte]()) == SELF.id
  })

  sigmaProp(fulfilled || refunded)
}
