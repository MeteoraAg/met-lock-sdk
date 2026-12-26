import { describe, expect, it } from "vitest";
import {
  calculateTotalLockedVestingAmount,
  getClaimableAmount,
  getUnlockedAmount,
} from "../src";
import {
  CLIFF_TIME,
  DAY,
  END_TIME,
  send,
  setTime,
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
