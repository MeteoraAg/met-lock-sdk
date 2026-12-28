import { describe, expect, it } from "vitest";
import {
  accountExists,
  balance,
  CLIFF_TIME,
  createLock,
  createNativeMint,
  createWallet,
  send,
  setTime,
  setup,
  tokenAccount,
  tokenBalance,
} from "./helpers";

describe("native SOL", () => {
  it("wraps the deposit and unwraps the claim", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = createNativeMint(svm);
    const deposit = 1_000_000_000n;
    const escrow = await createLock(context, token, {
      cliffUnlockAmount: deposit,
      amountPerPeriod: 0n,
      numberOfPeriod: 0n,
    });
    expect(tokenBalance(svm, await tokenAccount(token, escrow))).toBe(deposit);
    expect(accountExists(svm, await tokenAccount(token, creator.address))).toBe(
      false,
    );

    setTime(svm, CLIFF_TIME);
    const payer = await createWallet(svm);
    const before = balance(svm, recipient.address);
    const { instructions } = await client.claimV2({ escrow, recipient });
    await send(svm, instructions, payer);
    expect(balance(svm, recipient.address)).toBe(before + deposit);
    expect(
      accountExists(svm, await tokenAccount(token, recipient.address)),
    ).toBe(false);
  });

  it("cancels a lock whose creator is the recipient", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const token = createNativeMint(svm);
    const escrow = await createLock({ ...context, recipient: creator }, token, {
      cliffUnlockAmount: 1_000_000n,
    });
    const { instructions } = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, instructions, creator);
    expect(accountExists(svm, await tokenAccount(token, creator.address))).toBe(
      false,
    );
  });
});
