import { generateKeyPairSigner } from "@solana/kit";
import { getCreateAssociatedTokenIdempotentInstruction } from "@solana-program/token-2022";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  deriveEscrow,
  getClaimInstructionAsync,
  getCreateVestingEscrowInstructionAsync,
  type ClaimAsyncInput,
} from "../src";
import {
  createSplMint,
  END_TIME,
  mintTo,
  SCHEDULE,
  send,
  setTime,
  setup,
  setupLock,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

describe("generated client", () => {
  it("creates a lock with getCreateVestingEscrowInstructionAsync", async () => {
    const { svm, client, creator, recipient } = await setup();
    const token = await createSplMint(svm, creator);
    const senderToken = await mintTo(
      svm,
      creator,
      token,
      creator.address,
      TOTAL,
    );
    const base = await generateKeyPairSigner();
    const escrow = await deriveEscrow(base.address);
    const escrowToken = await tokenAccount(token, escrow);

    await send(
      svm,
      [
        getCreateAssociatedTokenIdempotentInstruction({
          payer: creator,
          ata: escrowToken,
          owner: escrow,
          mint: token.mint,
          tokenProgram: token.tokenProgram,
        }),
        await getCreateVestingEscrowInstructionAsync({
          base,
          escrowToken,
          sender: creator,
          senderToken,
          recipient: recipient.address,
          params: SCHEDULE,
        }),
      ],
      creator,
    );
    expect((await client.getEscrow(escrow)).recipient).toBe(recipient.address);
    expect(tokenBalance(svm, escrowToken)).toBe(TOTAL);
  });

  it("claims with getClaimInstructionAsync", async () => {
    const { svm, creator, recipient, token, escrow } = await setupLock();
    const recipientToken = await mintTo(
      svm,
      creator,
      token,
      recipient.address,
      0n,
    );

    setTime(svm, END_TIME);
    const instruction = await getClaimInstructionAsync({
      escrow,
      escrowToken: await tokenAccount(token, escrow),
      recipient,
      recipientToken,
      maxAmount: TOTAL,
    });
    await send(svm, [instruction], recipient);
    expect(tokenBalance(svm, recipientToken)).toBe(TOTAL);
  });

  it("requires escrowToken for a claim", () => {
    expectTypeOf<
      Omit<ClaimAsyncInput, "escrowToken">
    >().not.toExtend<ClaimAsyncInput>();
  });
});
