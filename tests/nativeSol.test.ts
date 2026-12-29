import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { deriveEscrow } from "../src";
import {
  accountExists,
  balance,
  CLIFF_TIME,
  createLock,
  createNativeMint,
  createWallet,
  DAY,
  SCHEDULE,
  send,
  setTime,
  setup,
  tokenAccount,
  tokenBalance,
  TOTAL,
  wrapSol,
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

  describe.each(["createVestingEscrow", "createVestingEscrowV2"] as const)(
    "%s",
    (method) => {
      it.each([400n, 5_000n])(
        "takes the deposit from a sender with %i wrapped lamports and unwraps the rest",
        async (wrapped) => {
          const { svm, client, creator: sender, recipient } = await setup();
          const token = createNativeMint(svm);
          const [payer, feePayer] = [
            await createWallet(svm),
            await createWallet(svm),
          ];
          const senderToken = await wrapSol(svm, sender, wrapped);
          const lamports =
            balance(svm, sender.address) + balance(svm, senderToken);

          const base = await generateKeyPairSigner();
          const { instructions } = await client[method]({
            base,
            sender,
            payer,
            recipient: recipient.address,
            tokenMint: token.mint,
            ...SCHEDULE,
          });
          await send(svm, instructions, feePayer);

          const escrow = await deriveEscrow(base.address);
          expect(tokenBalance(svm, await tokenAccount(token, escrow))).toBe(
            TOTAL,
          );
          expect(accountExists(svm, senderToken)).toBe(false);
          expect(balance(svm, sender.address)).toBe(
            lamports - TOTAL - balance(svm, escrow),
          );
        },
      );
    },
  );

  it.each(["claim", "claimV2"] as const)(
    "%s unwraps the recipient's wrapped SOL, but not that of recipientToken",
    async (method) => {
      const context = await setup();
      const { svm, client, recipient } = context;
      const escrow = await createLock(context, createNativeMint(svm));
      const payer = await createWallet(svm);
      setTime(svm, CLIFF_TIME);

      const recipientToken = await wrapSol(svm, recipient, 7n);
      const kept = await client[method]({
        escrow,
        recipient,
        recipientToken,
        maxAmount: 50,
      });
      await send(svm, kept.instructions, payer);
      expect(tokenBalance(svm, recipientToken)).toBe(57n);

      const lamports =
        balance(svm, recipient.address) + balance(svm, recipientToken);
      const { instructions } = await client[method]({
        escrow,
        recipient,
        payer,
      });
      await send(svm, instructions, payer);
      expect(accountExists(svm, recipientToken)).toBe(false);
      expect(balance(svm, recipient.address)).toBe(lamports + 200n);
    },
  );

  it.each(["creator", "recipient"] as const)(
    "pays the %s who cancels in SOL and the other in wrapped SOL",
    async (actor) => {
      const context = await setup();
      const { svm, client, creator, recipient } = context;
      const token = createNativeMint(svm);
      const escrow = await createLock(context, token);
      const [payer, rentReceiver] = [
        await createWallet(svm),
        await createWallet(svm),
      ];
      const [creatorToken, recipientToken] = [
        await tokenAccount(token, creator.address),
        await tokenAccount(token, recipient.address),
      ];
      const signer = context[actor];
      const lamports = balance(svm, signer.address);
      const rent = balance(svm, await tokenAccount(token, escrow)) - TOTAL;

      setTime(svm, CLIFF_TIME + DAY);
      const { instructions } = await client.cancelVestingEscrow({
        escrow,
        signer,
        payer,
        rentReceiver: rentReceiver.address,
      });
      await send(svm, instructions, payer);
      const [amount, otherToken, otherAmount] =
        actor === "creator"
          ? [675n, recipientToken, 325n]
          : [325n, creatorToken, 675n];
      expect(balance(svm, signer.address)).toBe(lamports + rent + amount);
      expect(tokenBalance(svm, otherToken)).toBe(otherAmount);

      const closed = await client.closeVestingEscrow({ escrow, creator });
      await send(svm, closed.instructions, payer);
      expect(accountExists(svm, escrow)).toBe(false);
      expect(accountExists(svm, creatorToken)).toBe(false);
    },
  );
});
