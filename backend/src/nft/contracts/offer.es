{
  // Ergo Hub NFT offer, v1. Holds a buyer's ERG as a standing bid for one
  // NFT. Whoever holds the NFT can accept by sending it to the buyer and
  // taking the ERG; creator royalties (EIP-24 v1 and v2) come out of the
  // offer. No marketplace fee.
  //
  // R4  Coll[Byte]    the NFT's token id
  // R5  Coll[Byte]    buyer's ErgoTree, where the NFT must go
  // R6  Box           the NFT's issuer box (its id is the token id): royalty source
  // R7  GroupElement  buyer's key: cancel, or change the bid by re-creating it
  //
  // The NFT delivery and every royalty output must carry this box's id in
  // R4, so one delivery can't satisfy two offers in the same transaction.

  val nftId  = SELF.R4[Coll[Byte]].get
  val buyer  = SELF.R5[Coll[Byte]].get
  val issuer = SELF.R6[Box].get
  val bid    = SELF.value

  val version = issuer.R4[Int].getOrElse(0)
  val royalties: Coll[(Coll[Byte], Int)] =
    if (version == 2) issuer.R5[Coll[(Coll[Byte], Int)]].getOrElse(Coll[(Coll[Byte], Int)]())
    else if (version > 0) Coll((issuer.propositionBytes, version))
    else Coll[(Coll[Byte], Int)]()

  def tagged(o: Box) = o.R4[Coll[Byte]].getOrElse(Coll[Byte]()) == SELF.id

  val royaltiesPaid = royalties.forall({ (r: (Coll[Byte], Int)) =>
    val due = bid * r._2.toLong / 1000L
    due <= 0L || OUTPUTS.exists({ (o: Box) => o.propositionBytes == r._1 && o.value >= due && tagged(o) })
  })

  val delivered = OUTPUTS.exists({ (o: Box) =>
    o.propositionBytes == buyer && tagged(o) && o.tokens.exists({ (t: (Coll[Byte], Long)) => t._1 == nftId && t._2 >= 1L })
  })

  val accept = issuer.id == nftId && delivered && royaltiesPaid

  sigmaProp(accept) || proveDlog(SELF.R7[GroupElement].get)
}
