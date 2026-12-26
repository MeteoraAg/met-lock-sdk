import { describe, expect, it } from "vitest";
import { deriveEscrowMetadata } from "../src";
import {
  ANCHOR_CONSTRAINT_HAS_ONE,
  attachMetadata,
  balance,
  createWallet,
  expectError,
  METADATA,
  send,
  setupLock,
  SYSTEM_ERROR_ACCOUNT_ALREADY_IN_USE,
} from "./helpers";

describe("createVestingEscrowMetadata", () => {
  it("attaches metadata that getEscrowMetadata reads", async () => {
    const context = await setupLock();
    const { client, escrow } = context;
    expect(await client.getEscrowMetadata(escrow)).toBeNull();

    await attachMetadata(context, escrow);
    expect(await client.getEscrowMetadata(escrow)).toMatchObject({
      escrow,
      ...METADATA,
    });
  });

  it("fails a second time", async () => {
    const context = await setupLock();
    const { svm, client, creator, escrow } = context;
    await attachMetadata(context, escrow);

    const { instructions } = await client.createVestingEscrowMetadata({
      escrow,
      creator,
      ...METADATA,
    });
    await expectError(
      send(svm, instructions, creator),
      SYSTEM_ERROR_ACCOUNT_ALREADY_IN_USE,
    );
  });

  it("is refused for someone who is not the creator", async () => {
    const { svm, client, escrow } = await setupLock();
    const stranger = await createWallet(svm);
    const { instructions } = await client.createVestingEscrowMetadata({
      escrow,
      creator: stranger,
      ...METADATA,
    });
    await expectError(
      send(svm, instructions, stranger),
      ANCHOR_CONSTRAINT_HAS_ONE,
    );
  });

  it("charges the rent to payer", async () => {
    const { svm, client, creator, escrow } = await setupLock();
    const [payer, feePayer] = [
      await createWallet(svm),
      await createWallet(svm),
    ];
    const creatorLamports = balance(svm, creator.address);
    const payerLamports = balance(svm, payer.address);

    const { instructions } = await client.createVestingEscrowMetadata({
      escrow,
      creator,
      payer,
      ...METADATA,
    });
    await send(svm, instructions, feePayer);
    expect(balance(svm, creator.address)).toBe(creatorLamports);
    expect(balance(svm, payer.address)).toBe(
      payerLamports - balance(svm, await deriveEscrowMetadata(escrow)),
    );
  });
});
