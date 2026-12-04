{
  // Ergo Hub token lock / vesting, v1. Holds one token until a schedule
  // frees it: nothing before block `start`, then `step` tokens at `start`
  // and `step` more every `period` blocks, up to `total`. A plain time lock
  // is step = total; a vesting plan is step < total. Irrevocable: nobody,
  // not the creator nor Ergo Hub, can cancel it or speed it up.
  //
  // R4  GroupElement  beneficiary's key: only they can take unlocked tokens
  // R5  Int           start: height of the first unlock
  // R6  Int           period: blocks between unlocks (>= 1)
  // R7  Long          step: tokens freed at each unlock (> 0)
  // R8  Long          total: tokens locked at creation
  // R9  Coll[Byte]    (set on re-locked boxes) the id of the box it replaced
  //
  // Spending takes the beneficiary's signature, and whatever is still
  // locked must go back into this same contract, schedule unchanged, in an
  // output tagged with this box's id (so one re-lock can't stand for two
  // lock boxes spent together).

  val beneficiary = SELF.R4[GroupElement].get
  val start  = SELF.R5[Int].get
  val period = SELF.R6[Int].get
  val step   = SELF.R7[Long].get
  val total  = SELF.R8[Long].get
  val token  = SELF.tokens(0)._1

  val unlocked =
    if (HEIGHT < start) 0L
    else {
      val unlocks = ((HEIGHT - start) / period).toLong + 1L
      // Capped before multiplying, so a long-past schedule can't overflow.
      if (unlocks >= (total + step - 1L) / step) total else unlocks * step
    }
  val stillLocked = total - unlocked

  val relocked = stillLocked <= 0L || OUTPUTS.exists({ (o: Box) =>
    o.propositionBytes == SELF.propositionBytes &&
    o.R9[Coll[Byte]].getOrElse(Coll[Byte]()) == SELF.id &&
    o.R4[GroupElement].get == beneficiary &&
    o.R5[Int].get == start &&
    o.R6[Int].get == period &&
    o.R7[Long].get == step &&
    o.R8[Long].get == total &&
    o.tokens.size == 1 &&
    o.tokens(0)._1 == token &&
    o.tokens(0)._2 >= stillLocked
  })

  proveDlog(beneficiary) && sigmaProp(relocked)
}
