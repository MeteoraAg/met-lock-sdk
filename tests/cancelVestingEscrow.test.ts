import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  CancelMode,
  EVENT_CANCEL_VESTING_ESCROW_EVENT_DISCRIMINATOR,
  getClaimableAmount,
  getEventCancelVestingEscrowEventDecoder,
  LOCKER_ERROR__ALREADY_CANCELLED,
  LOCKER_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION,
} from "../src";
import {
  ANCHOR_ACCOUNT_NOT_INITIALIZED,
  balance,
  CLIFF_TIME,
  createWallet,
  DAY,
  END_TIME,
  expectError,
  findEvent,
  mintTo,
  send,
  setTime,
  setupLock,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

describe("cancelVestingEscrow", () => {
  it("pays the recipient and returns the rest and the rent to the creator", async () => {
    const { svm, client, creator, recipient, token, escrow } =
      await setupLock();
    const escrowToken = await tokenAccount(token, escrow);
    const rent = balance(svm, escrowToken);
    const creatorLamports = balance(svm, creator.address);

    setTime(svm, CLIFF_TIME + DAY);
    const { instructions } = await client.cancelVestingEscrow({
      escrow,
      signer: recipient,
    });
    const result = await send(svm, instructions, recipient);
    expect(
      findEvent(
        result,
        EVENT_CANCEL_VESTING_ESCROW_EVENT_DISCRIMINATOR,
        getEventCancelVestingEscrowEventDecoder(),
      ),
    ).toMatchObject({ claimableAmount: 325n, remainingAmount: 675n });
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(325n);
    expect(tokenBalance(svm, await tokenAccount(token, creator.address))).toBe(
      675n,
    );
    expect(balance(svm, creator.address)).toBe(creatorLamports + rent);

    const state = await client.getEscrow(escrow);
    expect(state.cancelledAt).toBe(CLIFF_TIME + DAY);
    expect(getClaimableAmount(state, END_TIME)).toBe(0n);
  });

  it.each([
    { mode: "NONE", actor: "creator", allowed: false },
    { mode: "NONE", actor: "recipient", allowed: false },
    { mode: "NONE", actor: "stranger", allowed: false },
    { mode: "CREATOR_ONLY", actor: "creator", allowed: true },
    { mode: "CREATOR_ONLY", actor: "recipient", allowed: false },
    { mode: "CREATOR_ONLY", actor: "stranger", allowed: false },
    { mode: "RECIPIENT_ONLY", actor: "creator", allowed: false },
    { mode: "RECIPIENT_ONLY", actor: "recipient", allowed: true },
    { mode: "RECIPIENT_ONLY", actor: "stranger", allowed: false },
    { mode: "CREATOR_RECIPIENT", actor: "creator", allowed: true },
    { mode: "CREATOR_RECIPIENT", actor: "recipient", allowed: true },
    { mode: "CREATOR_RECIPIENT", actor: "stranger", allowed: false },
  ] as const)(
    "with $mode, allows the $actor: $allowed",
    async ({ mode, actor, allowed }) => {
      const context = await setupLock({ cancelMode: CancelMode[mode] });
      const { svm, client, escrow } = context;
      const signer =
        actor === "stranger" ? await createWallet(svm) : context[actor];
      const { instructions } = await client.cancelVestingEscrow({
        escrow,
        signer,
      });
      const sent = send(svm, instructions, signer);
      if (allowed) {
        await sent;
        expect((await client.getEscrow(escrow)).cancelledAt).not.toBe(0n);
      } else {
        await expectError(sent, LOCKER_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION);
      }
    },
  );

  it.each([
    { name: "before the cliff", time: CLIFF_TIME - 1n, claimable: 0n },
    { name: "after the end", time: END_TIME + DAY, claimable: TOTAL },
  ])("splits a lock $name", async ({ time, claimable }) => {
    const { svm, client, creator, recipient, token, escrow } =
      await setupLock();
    setTime(svm, time);
    const { instructions } = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, instructions, creator);
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(claimable);
    expect(tokenBalance(svm, await tokenAccount(token, creator.address))).toBe(
      TOTAL - claimable,
    );
  });

  it("cancels a fully claimed lock", async () => {
    const { svm, client, creator, recipient, token, escrow } =
      await setupLock();
    setTime(svm, END_TIME);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);

    const { instructions } = await client.cancelVestingEscrow({
      escrow,
      signer: recipient,
    });
    await send(svm, instructions, recipient);
    expect((await client.getEscrow(escrow)).cancelledAt).toBe(END_TIME);
    expect(tokenBalance(svm, await tokenAccount(token, creator.address))).toBe(
      0n,
    );
  });

  it("sends the rent of the escrow's token account to rentReceiver", async () => {
    const { svm, client, creator, token, escrow } = await setupLock();
    const rent = balance(svm, await tokenAccount(token, escrow));
    const rentReceiver = (await generateKeyPairSigner()).address;

    const { instructions } = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
      rentReceiver,
    });
    await send(svm, instructions, creator);
    expect(balance(svm, rentReceiver)).toBe(rent);
  });

  it("fails a second time", async () => {
    const { svm, client, creator, token, escrow } = await setupLock();
    const { instructions } = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, instructions, creator);
    // The program misses the escrow's token account before it reads cancelledAt.
    await expectError(
      send(svm, instructions, creator),
      ANCHOR_ACCOUNT_NOT_INITIALIZED,
    );

    await mintTo(svm, creator, token, escrow, 0n);
    await expectError(
      send(svm, instructions, creator),
      LOCKER_ERROR__ALREADY_CANCELLED,
    );
  });
});
