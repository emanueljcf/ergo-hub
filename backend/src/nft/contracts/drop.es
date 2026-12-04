{
  // Ergo Hub collection drop, v1. Holds a collection's EIP-34 collection
  // token and the list of NFTs still to mint, and mints them one at a time
  // for the price. Each mint spends this box first, so this box is the new
  // NFT's issuer box: the NFT's id is this box's id, and its royalties
  // (EIP-24 v2) and collection (EIP-34) are read from the registers below.
  //
  // R4  Int                     2 (EIP-24 v2)
  // R5  Coll[(Coll[Byte], Int)] royalty recipients (ErgoTree, per mille)
  // R6  EIP-24 traits           empty
  // R7  Coll[Byte]              the collection token id (tokens(0))
  // R8  Coll[(Coll[Byte], Coll[Byte])] additional info (empty)
  // R9  (root, (payout, (creatorPk, params)))
  //       root      Coll[Byte]  Merkle root of the items left (see below)
  //       payout    Coll[Byte]  ErgoTree that receives each sale
  //       creatorPk Coll[Byte]  creator's key: may close the drop
  //       params    Coll[Long]  [price, mode (0 buyer picks, 1 random),
  //                              items left, start height, end height or -1]
  //
  // Items: a Merkle tree of fixed depth DEPTH; leaf i of the first `left`
  // leaves is an item still for sale, the rest are EMPTY. An item's leaf
  // hashes exactly the registers its NFT gets (EIP-4: R4 name, R5
  // description, R7 type, R8 checksum, R9 link; R6 decimals is "0"). When
  // the item at position j is minted, the last item moves into position j
  // and the last position becomes EMPTY, so the items left always fill
  // positions 0 until left and a random draw over them is uniform.
  //
  // Mint transaction: inputs  [this box, (random mode: the request), ...]
  //                   outputs [this box's successor, the NFT, the payment, ...]
  // Context variables on this input:
  //   0 Coll[Coll[Byte]]  siblings of position j (leaf to root)
  //   1 Coll[Coll[Byte]]  siblings of the last position, after the move
  //   2 Coll[Byte]        the last item's leaf
  //   3 Int               j (buyer-picks mode)
  //   4 Int               random mode: index in CONTEXT.headers of the
  //                       block that included the request
  //   5 Coll[(Coll[Byte], Boolean)]  random mode: Merkle proof of the
  //                       request's transaction in that block (sibling,
  //                       sibling is on the left)
  //
  // Random mode: the draw is blake2b256(id of the block after the one that
  // included the request ++ request box id). Nobody knows that block when
  // the request is made; the request can't be cancelled before its refund
  // height, and anyone can fulfil it, so nobody can pick or skip a draw.
  // A request must have been included within 5 blocks of its stated
  // creation height, so an old box can't be passed off as a new request.

  val DEPTH = 13
  val POW = Coll(1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096)
  val EMPTY = blake2b256(Coll[Byte]())
  val REQUEST_HASH = fromBase16("$REQUEST_HASH")

  val state      = SELF.R9[(Coll[Byte], (Coll[Byte], (Coll[Byte], Coll[Long])))].get
  val root       = state._1
  val payout     = state._2._1
  val creatorPk  = state._2._2._1
  val params     = state._2._2._2
  val price      = params(0)
  val mode       = params(1)
  val left       = params(2)
  val start      = params(3)
  val end        = params(4)
  val collection = SELF.tokens(0)._1

  // One Merkle step: (node, (sibling, sibling is on the left)).
  val up = { (t: (Coll[Byte], (Coll[Byte], Boolean))) =>
    if (t._2._2) blake2b256(Coll(1.toByte) ++ t._2._1 ++ t._1) else blake2b256(Coll(1.toByte) ++ t._1 ++ t._2._1)
  }
  // The root from a leaf at a position: (leaf, (position, siblings)).
  val rootFrom = { (a: (Coll[Byte], (Int, Coll[Coll[Byte]]))) =>
    a._2._2.indices.fold(a._1, { (h: Coll[Byte], l: Int) => up((h, (a._2._2(l), (a._2._1 / POW(l)) % 2 == 1))) })
  }

  // Every read below has a fallback that can only fail the checks, never
  // pass them (getOrElse, guarded indexes): the compiler may evaluate these
  // reads even when the creator is just closing the drop, a transaction
  // with none of the mint's context variables, registers or outputs.
  val NONE = Coll[Byte]()
  val mint = if (getVar[Coll[Coll[Byte]]](0).isEmpty || OUTPUTS.size < 3) false else {
    val out = OUTPUTS(0)
    val nft = OUTPUTS(1)
    val pay = OUTPUTS(2)

    val name = nft.R4[Coll[Byte]].getOrElse(NONE)
    val desc = nft.R5[Coll[Byte]].getOrElse(NONE)
    val kind = nft.R7[Coll[Byte]].getOrElse(NONE)
    val sha  = nft.R8[Coll[Byte]].getOrElse(NONE)
    val link = nft.R9[Coll[Byte]].getOrElse(NONE)
    val leaf = blake2b256(Coll(0.toByte) ++ blake2b256(name) ++ blake2b256(desc) ++ blake2b256(kind) ++ blake2b256(sha) ++ blake2b256(link))

    val p1       = getVar[Coll[Coll[Byte]]](0).getOrElse(Coll[Coll[Byte]]())
    val p2       = getVar[Coll[Coll[Byte]]](1).getOrElse(Coll[Coll[Byte]]())
    val leafLast = getVar[Coll[Byte]](2).getOrElse(NONE)
    val last     = (left - 1L).toInt

    val req = INPUTS(if (INPUTS.size > 1) 1 else 0)
    val draw = if (mode == 0L) (getVar[Int](3).getOrElse(-1), true) else {
      val k     = getVar[Int](4).getOrElse(0)
      val proof = getVar[Coll[(Coll[Byte], Boolean)]](5).getOrElse(Coll[(Coll[Byte], Boolean)]())
      val kk    = if (k >= 1 && k < CONTEXT.headers.size) k else 1
      val incl  = CONTEXT.headers(kk)
      val next  = CONTEXT.headers(kk - 1)
      val txId  = req.creationInfo._2.slice(0, 32)
      val txRoot = proof.fold(blake2b256(Coll(0.toByte) ++ txId), { (h: Coll[Byte], s: (Coll[Byte], Boolean)) => up((h, s)) })
      val seed  = blake2b256(next.id ++ req.id)
      // The first 7 bytes as an unsigned big-endian number (spelled out:
      // byteArrayToLong gave negative values here).
      val drawn = seed.slice(0, 7).fold(0L, { (acc: Long, b: Byte) => acc * 256L + (b.toLong + 256L) % 256L })
      val j     = (drawn % left).toInt
      val ok    = INPUTS.size > 1 && kk == k && next.height == incl.height + 1 && txRoot == incl.transactionsRoot &&
                  incl.height <= req.creationInfo._1 + 5 &&
                  blake2b256(req.propositionBytes) == REQUEST_HASH &&
                  req.R5[Coll[Byte]].getOrElse(NONE) == collection
      (j, ok)
    }
    val j = draw._1

    val r1 = rootFrom((leafLast, (j, p1)))
    val newRoot = if (j == last) rootFrom((EMPTY, (j, p1))) else rootFrom((EMPTY, (last, p2)))
    val outState = out.R9[(Coll[Byte], (Coll[Byte], (Coll[Byte], Coll[Long])))].getOrElse((NONE, (NONE, (NONE, Coll[Long]()))))

    draw._2 &&
    HEIGHT >= start && (end < 0L || HEIGHT <= end) &&
    left > 0L && j >= 0 && j < left &&
    p1.size == DEPTH && p2.size == DEPTH &&
    rootFrom((leaf, (j, p1))) == root &&
    (j == last || rootFrom((leafLast, (last, p2))) == r1) &&
    // the successor: same contract, value, token and metadata; one item fewer
    out.propositionBytes == SELF.propositionBytes &&
    out.value >= SELF.value &&
    out.tokens.size == 1 && out.tokens(0) == SELF.tokens(0) &&
    out.R4[Int].getOrElse(0) == 2 &&
    out.R5[Coll[(Coll[Byte], Int)]].isDefined && out.R5[Coll[(Coll[Byte], Int)]].get == SELF.R5[Coll[(Coll[Byte], Int)]].get &&
    out.R6[(Coll[(Coll[Byte], Coll[Byte])], (Coll[(Coll[Byte], (Int, Int))], Coll[(Coll[Byte], (Int, Int))]))].isDefined &&
    out.R6[(Coll[(Coll[Byte], Coll[Byte])], (Coll[(Coll[Byte], (Int, Int))], Coll[(Coll[Byte], (Int, Int))]))].get ==
      SELF.R6[(Coll[(Coll[Byte], Coll[Byte])], (Coll[(Coll[Byte], (Int, Int))], Coll[(Coll[Byte], (Int, Int))]))].get &&
    out.R7[Coll[Byte]].getOrElse(NONE) == SELF.R7[Coll[Byte]].get &&
    out.R8[Coll[(Coll[Byte], Coll[Byte])]].isDefined && out.R8[Coll[(Coll[Byte], Coll[Byte])]].get == SELF.R8[Coll[(Coll[Byte], Coll[Byte])]].get &&
    outState._1 == newRoot &&
    outState._2._1 == payout &&
    outState._2._2._1 == creatorPk &&
    outState._2._2._2 == Coll(price, mode, left - 1L, start, end) &&
    // the NFT
    nft.tokens.size == 1 && nft.tokens(0)._1 == SELF.id && nft.tokens(0)._2 == 1L &&
    nft.R6[Coll[Byte]].getOrElse(NONE) == Coll(48.toByte) &&
    // the payment
    pay.propositionBytes == payout && pay.value >= price
  }

  sigmaProp(mint) || proveDlog(decodePoint(creatorPk))
}
