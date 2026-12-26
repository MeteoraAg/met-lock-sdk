import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  calculateTotalLockedVestingAmount,
  getClaimableAmount,
  getUnlockedAmount,
  LOCKER_PROGRAM_ADDRESS,
} from "../src";
import {
  CLIFF_TIME,
  createLock,
  createSplMint,
  createTransferCounterMint,
  createWallet,
  DAY,
  END_TIME,
  mintTo,
  send,
  setTime,
  setup,
  START_TIME,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

describe("getEscrows", () => {
  it("returns the locks that match every filter", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const [tokenA, tokenB] = [
      await createSplMint(svm, creator),
      await createSplMint(svm, creator),
    ];
    for (const token of [tokenA, tokenB]) {
      await mintTo(svm, creator, token, creator.address, 2n * TOTAL);
    }
    const other = await createWallet(svm);
    const first = await createLock(context, tokenA);
    const second = await createLock(context, tokenB);
    const third = await createLock({ ...context, recipient: other }, tokenA);
    const find = async (filters: Parameters<typeof client.getEscrows>[0]) =>
      (await client.getEscrows(filters)).map(({ publicKey }) => publicKey);

    expect((await find({})).sort()).toEqual([first, second, third].sort());
    expect((await find({ creator: creator.address })).length).toBe(3);
    expect((await find({ recipient: recipient.address })).sort()).toEqual(
      [first, second].sort(),
    );
    expect(
      await find({ recipient: recipient.address, tokenMint: tokenA.mint }),
    ).toEqual([first]);
    expect(await find({ creator: other.address })).toEqual([]);

    const [found] = await client.getEscrows({ recipient: other.address });
    expect(found.account).toEqual(await client.getEscrow(third));
  });
});

describe("getEscrow", () => {
  it("rejects an account of another program and another account of this one", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token);

    const account = svm.getAccount(escrow);
    if (!account.exists) {
      throw new Error("The lock was not created");
    }
    const copy = (await generateKeyPairSigner()).address;
    svm.setAccount({ ...account, address: copy, programAddress: token.mint });
    await expect(client.getEscrow(copy)).rejects.toThrow("No vesting escrow");
    svm.setAccount({
      ...account,
      address: copy,
      programAddress: LOCKER_PROGRAM_ADDRESS,
    });
    expect(await client.getEscrow(copy)).toEqual(
      await client.getEscrow(escrow),
    );
    await expect(client.getRootEscrow(escrow)).rejects.toThrow(
      "No root escrow",
    );
  });
});

describe("vesting amounts", () => {
  it("adds up a schedule", () => {
    expect(calculateTotalLockedVestingAmount(250n, 75, 10)).toBe(TOTAL);
  });

  it("matches what the program pays at every step of a schedule", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token);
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
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token, {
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
});

describe("RPC requests", () => {
  it("reads each account a builder needs once", async () => {
    const context = await setup();
    const { svm, client, creator, recipient, requests } = context;
    const spl = await createSplMint(svm, creator);
    const hook = await createTransferCounterMint(svm, creator);
    const count = async (build: () => Promise<unknown>) => {
      requests.length = 0;
      await build();
      return requests.length;
    };

    await mintTo(svm, creator, spl, creator.address, TOTAL);
    await mintTo(svm, creator, hook, creator.address, TOTAL);
    const splLock = await createLock(context, spl);
    const hookLock = await createLock(context, hook);
    // An SPL Token claim reads the lock.
    expect(
      await count(() => client.claimV2({ escrow: splLock, recipient })),
    ).toBe(1);
    // A transfer hook adds the mint, the list of extra accounts, and the
    // destination with its mint, which may not exist yet.
    expect(
      await count(() => client.claimV2({ escrow: hookLock, recipient })),
    ).toBe(5);
  });
});
