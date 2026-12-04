{
  // Ergo Hub NFT sale, v1. Holds one NFT (tokens(0)) for sale at a fixed
  // ERG price. No marketplace fee. Creator royalties (EIP-24 v1 and v2)
  // are paid on every sale.
  //
  // R4  Long          price, nanoERG
  // R5  Coll[Byte]    seller's payout ErgoTree
  // R6  Box           the NFT's issuer box (its id is the token id): royalty source
  // R7  GroupElement  seller's key: cancel, or edit by re-listing
  // R8  Coll[Byte]    reserved buyer's ErgoTree, or empty for anyone. A
  //                   counter-offer is a sale reserved for the bidder.
  //
  // Every payment output must carry this box's id in R4, so one payment
  // can't satisfy two sales in the same transaction.

  val price    = SELF.R4[Long].get
  val seller   = SELF.R5[Coll[Byte]].get
  val issuer   = SELF.R6[Box].get
  val reserved = SELF.R8[Coll[Byte]].get
  val nftId    = SELF.tokens(0)._1

  // EIP-24: R4 == 2 means v2 (recipients in R5); otherwise R4 is the v1
  // royalty in thousandths, paid to the issuer box's own ErgoTree.
  val version = issuer.R4[Int].getOrElse(0)
  val royalties: Coll[(Coll[Byte], Int)] =
    if (version == 2) issuer.R5[Coll[(Coll[Byte], Int)]].getOrElse(Coll[(Coll[Byte], Int)]())
    else if (version > 0) Coll((issuer.propositionBytes, version))
    else Coll[(Coll[Byte], Int)]()

  def tagged(o: Box) = o.R4[Coll[Byte]].getOrElse(Coll[Byte]()) == SELF.id

  val royaltyTotal = royalties.fold(0L, { (acc: Long, r: (Coll[Byte], Int)) => acc + price * r._2.toLong / 1000L })

  val royaltiesPaid = royalties.forall({ (r: (Coll[Byte], Int)) =>
    val due = price * r._2.toLong / 1000L
    due <= 0L || OUTPUTS.exists({ (o: Box) => o.propositionBytes == r._1 && o.value >= due && tagged(o) })
  })

  val sellerPaid = OUTPUTS.exists({ (o: Box) =>
    o.propositionBytes == seller && o.value >= price - royaltyTotal && tagged(o)
  })

  val buyerOk = reserved.size == 0 || OUTPUTS.exists({ (o: Box) =>
    o.propositionBytes == reserved && o.tokens.exists({ (t: (Coll[Byte], Long)) => t._1 == nftId })
  })

  val purchase = issuer.id == nftId && royaltyTotal <= price && royaltiesPaid && sellerPaid && buyerOk

  sigmaProp(purchase) || proveDlog(SELF.R7[GroupElement].get)
}
