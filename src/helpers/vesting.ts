import type { VestingEscrow } from "../generated";

/** The amount a schedule locks: `cliffUnlockAmount + amountPerPeriod * numberOfPeriod`. */
export function calculateTotalLockedVestingAmount(
  cliffUnlockAmount: number | bigint,
  amountPerPeriod: number | bigint,
  numberOfPeriod: number | bigint,
): bigint {
  return (
    BigInt(cliffUnlockAmount) + BigInt(amountPerPeriod) * BigInt(numberOfPeriod)
  );
}

/** The amount unlocked since the start of the schedule at `timestamp`, claimed or not. */
export function getUnlockedAmount(
  escrow: Pick<
    VestingEscrow,
    | "cliffTime"
    | "frequency"
    | "cliffUnlockAmount"
    | "amountPerPeriod"
    | "numberOfPeriod"
  >,
  timestamp: number | bigint,
): bigint {
  const now = BigInt(timestamp);
  if (now < escrow.cliffTime) {
    return 0n;
  }
  if (escrow.frequency === 0n) {
    return escrow.cliffUnlockAmount;
  }
  const elapsed = (now - escrow.cliffTime) / escrow.frequency;
  const periods =
    elapsed < escrow.numberOfPeriod ? elapsed : escrow.numberOfPeriod;
  return escrow.cliffUnlockAmount + periods * escrow.amountPerPeriod;
}

/**
 * The amount the recipient can claim at `timestamp`. It is 0 for a cancelled
 * escrow, and when more is claimed already than was unlocked at `timestamp`.
 */
export function getClaimableAmount(
  escrow: VestingEscrow,
  timestamp: number | bigint,
): bigint {
  const unlocked = getUnlockedAmount(escrow, timestamp);
  return escrow.cancelledAt === 0n && unlocked > escrow.totalClaimedAmount
    ? unlocked - escrow.totalClaimedAmount
    : 0n;
}
