import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  deriveEscrow,
  EVENT_CREATE_VESTING_ESCROW_EVENT_DISCRIMINATOR,
  getEventCreateVestingEscrowEventDecoder,
  TokenType,
} from "../src";
import {
  balance,
  createSplMint,
  createTransferFeeMint,
  createWallet,
  findEvent,
  mintTo,
  SCHEDULE,
  send,
  setup,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

describe.each(["createVestingEscrow", "createVestingEscrowV2"] as const)(
  "%s",
  (method) => {
    it("stores the lock, deposits the total and emits an event", async () => {
      const { svm, client, creator, recipient } = await setup();
      const token = await createSplMint(svm, creator);
      await mintTo(svm, creator, token, creator.address, TOTAL);
      const base = await generateKeyPairSigner();
      const escrow = await deriveEscrow(base.address);

      const { instructions } = await client[method]({
        base,
        sender: creator,
        recipient: recipient.address,
        tokenMint: token.mint,
        ...SCHEDULE,
      });
      const result = await send(svm, instructions, creator);

      expect(await client.getEscrow(escrow)).toMatchObject({
        ...SCHEDULE,
        base: base.address,
        creator: creator.address,
        recipient: recipient.address,
        tokenMint: token.mint,
        tokenProgramFlag: TokenType.SPL,
        totalClaimedAmount: 0n,
        cancelledAt: 0n,
      });
      expect(tokenBalance(svm, await tokenAccount(token, escrow))).toBe(TOTAL);
      expect(
        tokenBalance(svm, await tokenAccount(token, creator.address)),
      ).toBe(0n);
      expect(
        findEvent(
          result,
          EVENT_CREATE_VESTING_ESCROW_EVENT_DISCRIMINATOR,
          getEventCreateVestingEscrowEventDecoder(),
        ),
      ).toMatchObject({ ...SCHEDULE, escrow, recipient: recipient.address });
    });

    it("charges the escrow's token account to payer", async () => {
      const { svm, client, creator: sender, recipient } = await setup();
      const token = await createSplMint(svm, sender);
      await mintTo(svm, sender, token, sender.address, TOTAL);
      const [payer, feePayer] = [
        await createWallet(svm),
        await createWallet(svm),
      ];
      const base = await generateKeyPairSigner();
      const escrow = await deriveEscrow(base.address);
      const senderLamports = balance(svm, sender.address);
      const payerLamports = balance(svm, payer.address);

      const { instructions } = await client[method]({
        base,
        sender,
        payer,
        recipient: recipient.address,
        tokenMint: token.mint,
        ...SCHEDULE,
      });
      await send(svm, instructions, feePayer);

      const escrowToken = await tokenAccount(token, escrow);
      expect(balance(svm, payer.address)).toBe(
        payerLamports - balance(svm, escrowToken),
      );
      expect(balance(svm, sender.address)).toBe(
        senderLamports - balance(svm, escrow),
      );
    });
  },
);

describe("createVestingEscrow with a Token 2022 mint", () => {
  it("fails when the SPL Token program sets up the token account", async () => {
    const { svm, client, creator, recipient } = await setup();
    const token = await createTransferFeeMint(svm, creator, 0);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const { instructions } = await client.createVestingEscrow({
      base: await generateKeyPairSigner(),
      sender: creator,
      recipient: recipient.address,
      tokenMint: token.mint,
      ...SCHEDULE,
    });
    await expect(send(svm, instructions, creator)).rejects.toThrow(
      "IncorrectProgramId",
    );
  });
});
