import { describe, expect, it } from "vitest";
import {
  accountExists,
  CLIFF_TIME,
  createLock,
  createTransferFeeMint,
  END_TIME,
  mintTo,
  requireMemos,
  send,
  setTime,
  setup,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

describe("transfer fee locks", () => {
  it("adds the transfer fee to the deposit", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createTransferFeeMint(svm, creator, 1_000);
    const creatorToken = await mintTo(
      svm,
      creator,
      token,
      creator.address,
      2_000n,
    );
    const escrow = await createLock(context, token);
    expect(tokenBalance(svm, await tokenAccount(token, escrow))).toBe(TOTAL);
    expect(tokenBalance(svm, creatorToken)).toBe(2_000n - 1_112n);

    setTime(svm, END_TIME);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(900n);

    const closed = await client.closeVestingEscrow({ escrow, creator });
    await send(svm, closed.instructions, creator);
    expect(accountExists(svm, await tokenAccount(token, escrow))).toBe(false);
  });

  it("cancels a lock and pays accounts that require a memo", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createTransferFeeMint(svm, creator, 1_000);
    const creatorToken = await mintTo(
      svm,
      creator,
      token,
      creator.address,
      1_112n,
    );
    const recipientToken = await mintTo(
      svm,
      creator,
      token,
      recipient.address,
      0n,
    );
    const escrow = await createLock(context, token);
    await requireMemos(svm, token, creator);
    await requireMemos(svm, token, recipient);

    setTime(svm, CLIFF_TIME);
    const claimed = await client.claimV2({ escrow, recipient, maxAmount: 100 });
    await send(svm, claimed.instructions, recipient);
    expect(tokenBalance(svm, recipientToken)).toBe(90n);
    const cancelled = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, cancelled.instructions, creator);
    expect(tokenBalance(svm, recipientToken)).toBe(90n + 135n);
    expect(tokenBalance(svm, creatorToken)).toBe(675n);
    expect(accountExists(svm, await tokenAccount(token, escrow))).toBe(false);
  });
});
