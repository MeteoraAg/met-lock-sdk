import {
  createNoopSigner,
  getAddressEncoder,
  getProgramDerivedAddress,
  partiallySignTransactionMessageWithSigners,
} from "@solana/kit";
import { SYSTEM_PROGRAM_ADDRESS } from "@solana-program/system";
import { describe, expect, it } from "vitest";
import {
  EVENT_CLAIM_EVENT_DISCRIMINATOR,
  getClaimableAmount,
  getEventClaimEventDecoder,
  LOCKER_ERROR__ALREADY_CANCELLED,
} from "../src";
import {
  ANCHOR_ACCOUNT_NOT_INITIALIZED,
  ANCHOR_CONSTRAINT_HAS_ONE,
  CLIFF_TIME,
  createLock,
  createSplMint,
  createWallet,
  DAY,
  END_TIME,
  expectError,
  findEvent,
  mintTo,
  send,
  setTime,
  setup,
  setupLock,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

describe("claim", () => {
  it("pays what is unlocked at the cliff", async () => {
    const { svm, client, recipient, token, escrow } = await setupLock();
    setTime(svm, CLIFF_TIME);
    const { instructions } = await client.claim({ escrow, recipient });
    await send(svm, instructions, recipient);
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(250n);
  });
});

describe("claimV2", () => {
  it("claims up to maxAmount, then the rest", async () => {
    const { svm, client, recipient, token, escrow } = await setupLock();
    const recipientToken = await tokenAccount(token, recipient.address);

    setTime(svm, CLIFF_TIME + 2n * DAY);
    const partial = await client.claimV2({ escrow, recipient, maxAmount: 100 });
    const result = await send(svm, partial.instructions, recipient);
    expect(
      findEvent(
        result,
        EVENT_CLAIM_EVENT_DISCRIMINATOR,
        getEventClaimEventDecoder(),
      ),
    ).toMatchObject({ amount: 100n, escrow });
    const state = await client.getEscrow(escrow);
    expect(getClaimableAmount(state, CLIFF_TIME + 2n * DAY)).toBe(300n);

    setTime(svm, END_TIME);
    const rest = await client.claimV2({ escrow, recipient });
    await send(svm, rest.instructions, recipient);
    expect(tokenBalance(svm, recipientToken)).toBe(TOTAL);
  });

  it("claims to another token account", async () => {
    const { svm, client, creator, recipient, token, escrow } =
      await setupLock();
    const other = await createWallet(svm);
    const recipientToken = await mintTo(svm, creator, token, other.address, 0n);

    setTime(svm, END_TIME);
    const { instructions } = await client.claimV2({
      escrow,
      recipient,
      recipientToken,
    });
    expect(instructions).toHaveLength(1);
    await send(svm, instructions, recipient);
    expect(tokenBalance(svm, recipientToken)).toBe(TOTAL);
  });

  it("charges the token account to payer", async () => {
    const { svm, client, recipient, token, escrow } = await setupLock();
    const payer = await createWallet(svm);
    const before = svm.getBalance(recipient.address);

    setTime(svm, END_TIME);
    const { instructions } = await client.claimV2({ escrow, recipient, payer });
    await send(svm, instructions, payer);
    expect(svm.getBalance(recipient.address)).toBe(before);
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(TOTAL);
  });

  it("is refused for a signer who is not the recipient", async () => {
    const { svm, client, escrow } = await setupLock();
    const stranger = await createWallet(svm);
    setTime(svm, END_TIME);
    const { instructions } = await client.claimV2({
      escrow,
      recipient: stranger,
    });
    await expectError(
      send(svm, instructions, stranger),
      ANCHOR_CONSTRAINT_HAS_ONE,
    );
  });

  it("is refused for a cancelled lock", async () => {
    const { svm, client, creator, recipient, token, escrow } =
      await setupLock();
    const cancelled = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, cancelled.instructions, creator);
    setTime(svm, END_TIME);
    const { instructions } = await client.claimV2({ escrow, recipient });
    // The program misses the escrow's token account before it reads cancelledAt.
    await expectError(
      send(svm, instructions, recipient),
      ANCHOR_ACCOUNT_NOT_INITIALIZED,
    );

    await mintTo(svm, creator, token, escrow, 0n);
    await expectError(
      send(svm, instructions, recipient),
      LOCKER_ERROR__ALREADY_CANCELLED,
    );
  });

  it("pays a recipient that is a program derived address", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const [vault] = await getProgramDerivedAddress({
      programAddress: SYSTEM_PROGRAM_ADDRESS,
      seeds: ["vault", getAddressEncoder().encode(creator.address)],
    });
    const recipient = createNoopSigner(vault);
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock({ ...context, recipient }, token);
    const payer = await createWallet(svm);

    setTime(svm, END_TIME);
    const { instructions } = await client.claimV2({
      escrow,
      recipient,
      payer,
    });
    // A program would sign for the address in a CPI, which this test leaves out.
    svm.withSigverify(false);
    await send(
      svm,
      instructions,
      payer,
      partiallySignTransactionMessageWithSigners,
    );
    expect(tokenBalance(svm, await tokenAccount(token, vault))).toBe(TOTAL);
  });
});
