import {
  getAddressEncoder,
  getStructEncoder,
  getU64Encoder,
  getU8Encoder,
  type Address,
  type ReadonlyUint8Array,
} from "@solana/kit";
import { MAX_U64 } from "../constants";
import {
  CancelMode,
  UpdateRecipientMode,
  type VestingSchedule,
} from "../types";
import { calculateTotalLockedVestingAmount } from "./vesting";

// The prefixes keep the hash of a leaf from passing as the hash of a pair.
const LEAF_PREFIX = Uint8Array.of(0);
const PAIR_PREFIX = Uint8Array.of(1);

export type RootEscrowLock = VestingSchedule & { recipient: Address };

export type RootEscrowTree = {
  root: ReadonlyUint8Array;
  maxClaimAmount: bigint;
  maxEscrow: bigint;
  /** The proof of each lock, in the order of the locks. */
  proofs: ReadonlyUint8Array[][];
};

const lockEncoder = getStructEncoder([
  ["recipient", getAddressEncoder()],
  ["vestingStartTime", getU64Encoder()],
  ["cliffTime", getU64Encoder()],
  ["frequency", getU64Encoder()],
  ["cliffUnlockAmount", getU64Encoder()],
  ["amountPerPeriod", getU64Encoder()],
  ["numberOfPeriod", getU64Encoder()],
  ["updateRecipientMode", getU8Encoder()],
  ["cancelMode", getU8Encoder()],
]);

async function sha256(...parts: ReadonlyUint8Array[]): Promise<Uint8Array> {
  const data = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    data.set(part, offset);
    offset += part.length;
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

async function hashLock(lock: RootEscrowLock): Promise<Uint8Array> {
  return sha256(LEAF_PREFIX, await sha256(lockEncoder.encode(lock)));
}

function hashPair(a: Uint8Array, b: Uint8Array): Promise<Uint8Array> {
  const index = a.findIndex((byte, i) => byte !== b[i]);
  const [first, second] = index !== -1 && a[index] > b[index] ? [b, a] : [a, b];
  return sha256(PAIR_PREFIX, first, second);
}

/** The reason the program would refuse to open a lock with this schedule. */
function findScheduleError(schedule: VestingSchedule): string | undefined {
  if (BigInt(schedule.cliffTime) < BigInt(schedule.vestingStartTime)) {
    return "cliffTime is before vestingStartTime";
  }
  if (
    BigInt(schedule.frequency) === 0n &&
    BigInt(schedule.amountPerPeriod) > 0n &&
    BigInt(schedule.numberOfPeriod) > 0n
  ) {
    return "frequency is 0 and periods unlock tokens";
  }
  if (!(schedule.updateRecipientMode in UpdateRecipientMode)) {
    return "updateRecipientMode is not a mode";
  }
  if (!(schedule.cancelMode in CancelMode)) {
    return "cancelMode is not a mode";
  }
  return undefined;
}

/**
 * The Merkle root and proofs for a root escrow that opens `locks`. The last
 * node of an odd level is paired with itself.
 *
 * @throws if `locks` is empty, names a recipient twice, has an invalid schedule
 * or adds up to 0 or more than a u64. The program refuses such a root or lock,
 * and tokens leave a root escrow only when a lock is opened.
 */
export async function createRootEscrowTree(
  locks: readonly RootEscrowLock[],
): Promise<RootEscrowTree> {
  if (locks.length === 0) {
    throw new Error("A root escrow needs at least one lock");
  }
  const recipients = new Set<Address>();
  for (const { recipient, ...schedule } of locks) {
    if (recipients.has(recipient)) {
      throw new Error(`Recipient ${recipient} has more than one lock`);
    }
    recipients.add(recipient);
    const error = findScheduleError(schedule);
    if (error) {
      throw new Error(`The lock of ${recipient} is invalid: ${error}`);
    }
  }

  const maxClaimAmount = locks.reduce(
    (total, lock) =>
      total +
      calculateTotalLockedVestingAmount(
        lock.cliffUnlockAmount,
        lock.amountPerPeriod,
        lock.numberOfPeriod,
      ),
    0n,
  );
  if (maxClaimAmount === 0n || maxClaimAmount > MAX_U64) {
    throw new Error(
      `The locks add up to ${maxClaimAmount}, not to an amount from 1 to ${MAX_U64}`,
    );
  }

  const proofs: ReadonlyUint8Array[][] = locks.map(() => []);
  let level = await Promise.all(locks.map(hashLock));
  for (let depth = 0; level.length > 1; depth++) {
    const sibling = (index: number) => level[index ^ 1] ?? level[index];
    proofs.forEach((proof, lock) => proof.push(sibling(lock >> depth)));
    level = await Promise.all(
      level
        .filter((_, index) => index % 2 === 0)
        .map((node, pair) => hashPair(node, sibling(pair * 2))),
    );
  }

  return {
    root: level[0],
    maxClaimAmount,
    maxEscrow: BigInt(locks.length),
    proofs,
  };
}
