import { describe, expect, it } from "vitest";
import {
  deriveEscrowMetadata,
  LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED,
} from "../src";
import {
  accountExists,
  ANCHOR_CONSTRAINT_HAS_ONE,
  attachMetadata,
  CLIFF_TIME,
  createWallet,
  DAY,
  END_TIME,
  expectError,
  send,
  setTime,
  setupLock,
} from "./helpers";

describe("closeVestingEscrow", () => {
  it("is refused before the lock is fully claimed", async () => {
    const { svm, client, creator, recipient, escrow } = await setupLock();
    setTime(svm, CLIFF_TIME + 2n * DAY);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);

    const { instructions } = await client.closeVestingEscrow({
      escrow,
      creator,
    });
    await expectError(
      send(svm, instructions, creator),
      LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED,
    );
  });

  it("closes a fully claimed lock", async () => {
    const { svm, client, creator, recipient, escrow } = await setupLock();
    setTime(svm, END_TIME);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);

    const { instructions } = await client.closeVestingEscrow({
      escrow,
      creator,
    });
    await send(svm, instructions, creator);
    expect(accountExists(svm, escrow)).toBe(false);
    await expect(client.getEscrow(escrow)).rejects.toThrow(
      `No vesting escrow at ${escrow}`,
    );
  });

  it("closes a cancelled lock", async () => {
    const { svm, client, creator, escrow } = await setupLock();
    const cancelled = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, cancelled.instructions, creator);

    const closed = await client.closeVestingEscrow({ escrow, creator });
    await send(svm, closed.instructions, creator);
    expect(accountExists(svm, escrow)).toBe(false);
  });

  it("closes the metadata with the lock", async () => {
    const context = await setupLock();
    const { svm, client, creator, escrow } = context;
    await attachMetadata(context, escrow);
    const metadata = await deriveEscrowMetadata(escrow);
    expect(accountExists(svm, metadata)).toBe(true);

    const cancelled = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    const closed = await client.closeVestingEscrow({ escrow, creator });
    await send(
      svm,
      [...cancelled.instructions, ...closed.instructions],
      creator,
    );
    expect(accountExists(svm, metadata)).toBe(false);
  });

  it("is refused for someone who is not the creator", async () => {
    const { svm, client, recipient, escrow } = await setupLock();
    setTime(svm, END_TIME);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);
    const stranger = await createWallet(svm);

    const { instructions } = await client.closeVestingEscrow({
      escrow,
      creator: stranger,
    });
    await expectError(
      send(svm, instructions, stranger),
      ANCHOR_CONSTRAINT_HAS_ONE,
    );
  });
});
