import {
  generateKeyPairSigner,
  getSolanaErrorFromJsonRpcError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
} from "@solana/kit";
import { getCreateAssociatedTokenIdempotentInstruction } from "@solana-program/token-2022";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  deriveEscrow,
  getCancelVestingEscrowInstructionAsync,
  getClaimInstructionAsync,
  getClaimV2InstructionAsync,
  getCloseVestingEscrowInstructionAsync,
  getCreateVestingEscrowInstructionAsync,
  getCreateVestingEscrowMetadataInstructionAsync,
  getCreateVestingEscrowV2InstructionAsync,
  getUpdateVestingEscrowRecipientInstructionAsync,
  isLockerError,
  LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED,
  LOCKER_ERROR__MATH_OVERFLOW,
  type ClaimAsyncInput,
  type LockerError,
} from "../src";
import {
  CLIFF_TIME,
  createSplMint,
  createTransferFeeMint,
  END_TIME,
  METADATA,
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

  it("runs a Token 2022 lock with the accounts the builders derive", async () => {
    const { svm, client, creator, recipient } = await setup();
    const token = await createTransferFeeMint(svm, creator, 0);
    const { mint: tokenMint, tokenProgram } = token;
    const creatorToken = await mintTo(
      svm,
      creator,
      token,
      creator.address,
      TOTAL,
    );
    const recipientToken = await mintTo(
      svm,
      creator,
      token,
      recipient.address,
      0n,
    );
    const base = await generateKeyPairSigner();
    const escrow = await deriveEscrow(base.address);
    const escrowToken = await mintTo(svm, creator, token, escrow, 0n);
    const remainingAccountsInfo = null;

    await send(
      svm,
      [
        await getCreateVestingEscrowV2InstructionAsync({
          base,
          tokenMint,
          sender: creator,
          senderToken: creatorToken,
          recipient: recipient.address,
          tokenProgram,
          params: SCHEDULE,
          remainingAccountsInfo,
        }),
        await getCreateVestingEscrowMetadataInstructionAsync({
          escrow,
          creator,
          payer: creator,
          params: METADATA,
        }),
        await getUpdateVestingEscrowRecipientInstructionAsync({
          escrow,
          signer: creator,
          newRecipient: recipient.address,
          newRecipientEmail: null,
        }),
      ],
      creator,
    );
    setTime(svm, CLIFF_TIME);
    await send(
      svm,
      [
        await getClaimV2InstructionAsync({
          escrow,
          tokenMint,
          recipient,
          recipientToken,
          tokenProgram,
          maxAmount: 100n,
          remainingAccountsInfo,
        }),
        await getCancelVestingEscrowInstructionAsync({
          escrow,
          tokenMint,
          creatorToken,
          recipientToken,
          rentReceiver: creator.address,
          signer: creator,
          tokenProgram,
          remainingAccountsInfo,
        }),
        await getCloseVestingEscrowInstructionAsync({
          escrow,
          tokenMint,
          escrowToken,
          creatorToken,
          creator,
          tokenProgram,
          remainingAccountsInfo,
        }),
      ],
      creator,
    );
    expect(tokenBalance(svm, recipientToken)).toBe(250n);
    expect(tokenBalance(svm, creatorToken)).toBe(750n);
    expect(await client.getEscrows()).toEqual([]);
    expect(await client.getEscrowMetadata(escrow)).toBeNull();
  });

  it("finds the program's error in the cause of a preflight failure", async () => {
    const { client, creator, escrow } = await setupLock();
    const { instructions } = await client.closeVestingEscrow({
      escrow,
      creator,
    });
    const error = getSolanaErrorFromJsonRpcError({
      code: SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
      message: "Transaction simulation failed",
      data: {
        err: {
          InstructionError: [
            1,
            { Custom: LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED },
          ],
        },
      },
    });
    const matches = (candidate: unknown, code: LockerError) =>
      isLockerError(candidate, { instructions }, code);
    expect(matches(error, LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED)).toBe(false);
    expect(matches(error.cause, LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED)).toBe(
      true,
    );
    expect(matches(error.cause, LOCKER_ERROR__MATH_OVERFLOW)).toBe(false);
  });

  it("requires escrowToken for a claim", () => {
    expectTypeOf<
      Omit<ClaimAsyncInput, "escrowToken">
    >().not.toExtend<ClaimAsyncInput>();
  });
});
