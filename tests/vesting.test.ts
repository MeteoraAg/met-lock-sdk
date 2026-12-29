import { describe, expect, it } from "vitest";
import {
  calculateTotalLockedVestingAmount,
  getClaimableAmount,
  getUnlockedAmount,
  type VestingSchedule,
} from "../src";
import { MAX_U64 } from "../src/constants";
import {
  CLIFF_TIME,
  createLock,
  createSplMint,
  DAY,
  END_TIME,
  mintTo,
  send,
  setTime,
  setup,
  setupLock,
  START_TIME,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

describe("vesting amounts", () => {
  it("adds up a schedule", () => {
    expect(calculateTotalLockedVestingAmount(250n, 75, 10)).toBe(TOTAL);
  });

  it("matches what the program pays at every step of a schedule", async () => {
    const { svm, client, recipient, token, escrow } = await setupLock();
    const recipientToken = await tokenAccount(token, recipient.address);

    for (const time of [
      START_TIME,
      CLIFF_TIME - 1n,
      CLIFF_TIME,
      CLIFF_TIME + DAY - 1n,
      CLIFF_TIME + DAY,
      CLIFF_TIME + 7n * DAY,
      END_TIME - 1n,
      END_TIME,
      END_TIME + DAY,
    ]) {
      setTime(svm, time);
      const state = await client.getEscrow(escrow);
      const before = tokenBalance(svm, recipientToken);
      const claimed = await client.claimV2({ escrow, recipient });
      await send(svm, claimed.instructions, recipient);
      const paid = tokenBalance(svm, recipientToken);
      expect(getClaimableAmount(state, time)).toBe(paid - before);
      expect(getUnlockedAmount(state, time)).toBe(paid);
    }
  });

  it.each<{
    name: string;
    schedule: Partial<VestingSchedule>;
    times: bigint[];
  }>([
    {
      name: "no cliff amount",
      schedule: { cliffUnlockAmount: 0n },
      times: [CLIFF_TIME, CLIFF_TIME + DAY - 1n, CLIFF_TIME + DAY],
    },
    {
      name: "one period",
      schedule: { numberOfPeriod: 1n },
      times: [CLIFF_TIME, CLIFF_TIME + DAY - 1n, CLIFF_TIME + DAY, END_TIME],
    },
    {
      name: "nothing to unlock",
      schedule: { cliffUnlockAmount: 0n, numberOfPeriod: 0n },
      times: [CLIFF_TIME, END_TIME],
    },
    {
      name: "a cliff in the past",
      schedule: { vestingStartTime: 0, cliffTime: 1, frequency: 3_600 },
      times: [START_TIME],
    },
    {
      name: "a cliff at the largest u64",
      schedule: { cliffTime: MAX_U64 },
      times: [START_TIME, END_TIME],
    },
    {
      name: "the largest u64 at the cliff",
      schedule: { cliffUnlockAmount: MAX_U64, amountPerPeriod: 0n },
      times: [CLIFF_TIME - 1n, CLIFF_TIME],
    },
    {
      name: "the largest u64 of periods",
      schedule: {
        frequency: 1n,
        cliffUnlockAmount: 0n,
        amountPerPeriod: 1n,
        numberOfPeriod: MAX_U64,
      },
      times: [CLIFF_TIME, CLIFF_TIME + 1n, CLIFF_TIME + 10n ** 12n],
    },
    {
      name: "the largest u64 per period",
      schedule: {
        cliffUnlockAmount: 0n,
        amountPerPeriod: MAX_U64,
        numberOfPeriod: 1n,
      },
      times: [CLIFF_TIME + DAY - 1n, CLIFF_TIME + DAY],
    },
  ])("matches the program for $name", async ({ schedule, times }) => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, MAX_U64);
    const escrow = await createLock(context, token, schedule);
    const recipientToken = await tokenAccount(token, recipient.address);

    for (const time of times) {
      setTime(svm, time);
      const state = await client.getEscrow(escrow);
      const before = tokenBalance(svm, recipientToken);
      const claimed = await client.claimV2({ escrow, recipient });
      await send(svm, claimed.instructions, recipient);
      const paid = tokenBalance(svm, recipientToken);
      expect(getClaimableAmount(state, time)).toBe(paid - before);
      expect(getUnlockedAmount(state, time)).toBe(paid);
    }
  });

  it("unlocks everything at the cliff when frequency is 0", async () => {
    const { svm, client, recipient, token, escrow } = await setupLock({
      cliffUnlockAmount: TOTAL,
      frequency: 0n,
      amountPerPeriod: 0n,
      numberOfPeriod: 0n,
    });
    const state = await client.getEscrow(escrow);
    expect(getClaimableAmount(state, CLIFF_TIME - 1n)).toBe(0n);
    expect(getClaimableAmount(state, CLIFF_TIME)).toBe(TOTAL);

    setTime(svm, CLIFF_TIME);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(TOTAL);
  });

  it("claims nothing at a time before the last claim", async () => {
    const { svm, client, recipient, escrow } = await setupLock();
    setTime(svm, END_TIME);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);

    const state = await client.getEscrow(escrow);
    expect(getClaimableAmount(state, CLIFF_TIME)).toBe(0n);
  });

  it("claims nothing from a cancelled lock", async () => {
    const { svm, client, creator, escrow } = await setupLock();
    const cancelled = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, cancelled.instructions, creator);

    const state = await client.getEscrow(escrow);
    expect(getUnlockedAmount(state, END_TIME)).toBe(TOTAL);
    expect(getClaimableAmount(state, END_TIME)).toBe(0n);
  });
});
