import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  CancelMode,
  deriveEscrow,
  deriveEscrowMetadata,
  EVENT_CANCEL_VESTING_ESCROW_EVENT_DISCRIMINATOR,
  EVENT_CLAIM_EVENT_DISCRIMINATOR,
  getClaimableAmount,
  getEventCancelVestingEscrowEventDecoder,
  getEventClaimEventDecoder,
  LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED,
  LOCKER_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION,
  TokenType,
  UpdateRecipientMode,
} from "../src";
import {
  accountExists,
  balance,
  CLIFF_TIME,
  createLock,
  createNativeMint,
  createSplMint,
  createTransferFeeMint,
  createTransferCounterMint,
  createWallet,
  DAY,
  END_TIME,
  expectError,
  findEvent,
  mintTo,
  SCHEDULE,
  send,
  setTime,
  setup,
  tokenAccount,
  tokenBalance,
  TOTAL,
  transferCount,
} from "./helpers";

const ANCHOR_ACCOUNT_NOT_INITIALIZED = 3012;

describe("SPL Token locks", () => {
  it("creates with createVestingEscrow and claims with claim", async () => {
    const { svm, client, creator, recipient } = await setup();
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const base = await generateKeyPairSigner();
    const escrow = await deriveEscrow(base.address);

    const created = await client.createVestingEscrow({
      base,
      sender: creator,
      recipient: recipient.address,
      tokenMint: token.mint,
      ...SCHEDULE,
    });
    await send(svm, created.instructions, creator);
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

    setTime(svm, CLIFF_TIME);
    const claimed = await client.claim({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);
    const recipientToken = await tokenAccount(token, recipient.address);
    expect(tokenBalance(svm, recipientToken)).toBe(250n);
  });

  it("claims up to maxAmount, then the rest, and closes the finished lock", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token);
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

    const early = await client.closeVestingEscrow({ escrow, creator });
    await expectError(
      send(svm, early.instructions, creator),
      LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED,
    );

    setTime(svm, END_TIME);
    const rest = await client.claimV2({ escrow, recipient });
    await send(svm, rest.instructions, recipient);
    expect(tokenBalance(svm, recipientToken)).toBe(TOTAL);

    const closed = await client.closeVestingEscrow({ escrow, creator });
    await send(svm, closed.instructions, creator);
    expect(accountExists(svm, escrow)).toBe(false);
    await expect(client.getEscrow(escrow)).rejects.toThrow(
      `No vesting escrow at ${escrow}`,
    );
  });

  it("claims to another token account", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token);
    const other = await generateKeyPairSigner();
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

  it("charges the token accounts to payer", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token);
    const payer = await createWallet(svm);
    const before = balance(svm, recipient.address);

    setTime(svm, END_TIME);
    const { instructions } = await client.claimV2({ escrow, recipient, payer });
    await send(svm, instructions, payer);
    expect(balance(svm, recipient.address)).toBe(before);
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(TOTAL);
  });
});

describe("cancelling", () => {
  it("pays the recipient and returns the rest and the rent to the creator", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token);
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

    const closed = await client.closeVestingEscrow({ escrow, creator });
    await send(svm, closed.instructions, creator);
    expect(accountExists(svm, escrow)).toBe(false);
  });

  it("is refused for a signer the lock does not allow", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token, {
      cancelMode: CancelMode.CREATOR_ONLY,
    });
    const { instructions } = await client.cancelVestingEscrow({
      escrow,
      signer: recipient,
    });
    await expectError(
      send(svm, instructions, recipient),
      LOCKER_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION,
    );
  });
});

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

describe("Token 2022 locks", () => {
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

  it("runs the transfer hook on create, claim, cancel and close", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createTransferCounterMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, 2n * TOTAL + 1n);

    const escrow = await createLock(context, token);
    expect(await transferCount(svm, token.mint)).toBe(1);
    setTime(svm, CLIFF_TIME);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);
    expect(await transferCount(svm, token.mint)).toBe(2);
    const cancelled = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, cancelled.instructions, creator);
    expect(await transferCount(svm, token.mint)).toBe(4);
    const closed = await client.closeVestingEscrow({ escrow, creator });
    await send(svm, closed.instructions, creator);
    expect(await transferCount(svm, token.mint)).toBe(4);

    const other = await createLock(context, token, { cliffTime: CLIFF_TIME });
    setTime(svm, END_TIME);
    const all = await client.claimV2({ escrow: other, recipient });
    await send(svm, all.instructions, recipient);
    await mintTo(svm, creator, token, other, 5n);
    const swept = await client.closeVestingEscrow({ escrow: other, creator });
    await send(svm, swept.instructions, creator);
    expect(await transferCount(svm, token.mint)).toBe(7);
    expect(accountExists(svm, other)).toBe(false);
  });
});

describe("recipient and metadata", () => {
  it("changes the recipient with and without the email in the metadata", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token);
    expect(await client.getEscrowMetadata(escrow)).toBeNull();
    const early = await client.updateVestingEscrowRecipient({
      escrow,
      signer: creator,
      newRecipient: recipient.address,
      newRecipientEmail: "recipient@example.com",
    });
    await expectError(
      send(svm, early.instructions, creator),
      ANCHOR_ACCOUNT_NOT_INITIALIZED,
    );

    const metadata = {
      name: "Team",
      description: "Four-year vesting",
      creatorEmail: "creator@example.com",
      recipientEmail: "recipient@example.com",
    };
    const attached = await client.createVestingEscrowMetadata({
      escrow,
      creator,
      ...metadata,
    });
    await send(svm, attached.instructions, creator);
    expect(await client.getEscrowMetadata(escrow)).toMatchObject({
      escrow,
      ...metadata,
    });

    const second = await createWallet(svm);
    const updated = await client.updateVestingEscrowRecipient({
      escrow,
      signer: recipient,
      newRecipient: second.address,
      newRecipientEmail: "a-longer-address@example.com",
    });
    await send(svm, updated.instructions, recipient);
    expect((await client.getEscrow(escrow)).recipient).toBe(second.address);
    expect((await client.getEscrowMetadata(escrow))?.recipientEmail).toBe(
      "a-longer-address@example.com",
    );

    const back = await client.updateVestingEscrowRecipient({
      escrow,
      signer: creator,
      newRecipient: recipient.address,
    });
    await send(svm, back.instructions, creator);
    expect((await client.getEscrow(escrow)).recipient).toBe(recipient.address);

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
    expect(accountExists(svm, await deriveEscrowMetadata(escrow))).toBe(false);
  });

  it("refuses a change the lock does not allow", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const escrow = await createLock(context, token, {
      updateRecipientMode: UpdateRecipientMode.RECIPIENT_ONLY,
    });
    const { instructions } = await client.updateVestingEscrowRecipient({
      escrow,
      signer: creator,
      newRecipient: creator.address,
    });
    await expectError(
      send(svm, instructions, creator),
      LOCKER_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION,
    );
  });
});
