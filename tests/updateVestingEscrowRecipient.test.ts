import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  EVENT_UPDATE_VESTING_ESCROW_RECIPIENT_EVENT_DISCRIMINATOR,
  getEventUpdateVestingEscrowRecipientEventDecoder,
  LOCKER_ERROR__ALREADY_CANCELLED,
  LOCKER_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION,
  UpdateRecipientMode,
} from "../src";
import {
  ANCHOR_ACCOUNT_NOT_INITIALIZED,
  ANCHOR_CONSTRAINT_HAS_ONE,
  attachMetadata,
  createWallet,
  END_TIME,
  expectError,
  findEvent,
  METADATA,
  send,
  setTime,
  setupLock,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

describe("updateVestingEscrowRecipient", () => {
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
      const context = await setupLock({
        updateRecipientMode: UpdateRecipientMode[mode],
      });
      const { svm, client, recipient, escrow } = context;
      const signer =
        actor === "stranger" ? await createWallet(svm) : context[actor];
      const newRecipient = (await generateKeyPairSigner()).address;
      const { instructions } = await client.updateVestingEscrowRecipient({
        escrow,
        signer,
        newRecipient,
      });
      const sent = send(svm, instructions, signer);
      if (allowed) {
        await sent;
      } else {
        await expectError(sent, LOCKER_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION);
      }
      expect((await client.getEscrow(escrow)).recipient).toBe(
        allowed ? newRecipient : recipient.address,
      );
    },
  );

  it("changes the recipient and the email in the metadata", async () => {
    const context = await setupLock();
    const { svm, client, recipient, escrow } = context;
    await attachMetadata(context, escrow);
    const newRecipient = (await generateKeyPairSigner()).address;

    const { instructions } = await client.updateVestingEscrowRecipient({
      escrow,
      signer: recipient,
      newRecipient,
      newRecipientEmail: "a-longer-address@example.com",
    });
    await send(svm, instructions, recipient);
    expect((await client.getEscrow(escrow)).recipient).toBe(newRecipient);
    expect((await client.getEscrowMetadata(escrow))?.recipientEmail).toBe(
      "a-longer-address@example.com",
    );
  });

  it("shortens the email and lets only the new recipient claim", async () => {
    const context = await setupLock();
    const { svm, client, recipient, token, escrow } = context;
    await attachMetadata(context, escrow);
    const newRecipient = await createWallet(svm);

    const { instructions } = await client.updateVestingEscrowRecipient({
      escrow,
      signer: recipient,
      newRecipient: newRecipient.address,
      newRecipientEmail: "",
    });
    const result = await send(svm, instructions, recipient);
    expect(
      findEvent(
        result,
        EVENT_UPDATE_VESTING_ESCROW_RECIPIENT_EVENT_DISCRIMINATOR,
        getEventUpdateVestingEscrowRecipientEventDecoder(),
      ),
    ).toMatchObject({
      escrow,
      signer: recipient.address,
      oldRecipient: recipient.address,
      newRecipient: newRecipient.address,
    });
    expect(await client.getEscrowMetadata(escrow)).toMatchObject({
      ...METADATA,
      recipientEmail: "",
    });

    setTime(svm, END_TIME);
    const refused = await client.claimV2({ escrow, recipient });
    await expectError(
      send(svm, refused.instructions, recipient),
      ANCHOR_CONSTRAINT_HAS_ONE,
    );
    const claimed = await client.claimV2({ escrow, recipient: newRecipient });
    await send(svm, claimed.instructions, newRecipient);
    expect(
      tokenBalance(svm, await tokenAccount(token, newRecipient.address)),
    ).toBe(TOTAL);
  });

  it("keeps the email without newRecipientEmail", async () => {
    const context = await setupLock();
    const { svm, client, creator, escrow } = context;
    await attachMetadata(context, escrow);
    const newRecipient = (await generateKeyPairSigner()).address;

    const { instructions } = await client.updateVestingEscrowRecipient({
      escrow,
      signer: creator,
      newRecipient,
    });
    await send(svm, instructions, creator);
    expect((await client.getEscrow(escrow)).recipient).toBe(newRecipient);
    expect((await client.getEscrowMetadata(escrow))?.recipientEmail).toBe(
      METADATA.recipientEmail,
    );
  });

  it("refuses an email for a lock without metadata", async () => {
    const { svm, client, creator, recipient, escrow } = await setupLock();
    const { instructions } = await client.updateVestingEscrowRecipient({
      escrow,
      signer: creator,
      newRecipient: recipient.address,
      newRecipientEmail: "recipient@example.com",
    });
    await expectError(
      send(svm, instructions, creator),
      ANCHOR_ACCOUNT_NOT_INITIALIZED,
    );
  });

  it("is refused for a cancelled lock", async () => {
    const { svm, client, creator, recipient, escrow } = await setupLock();
    const cancelled = await client.cancelVestingEscrow({
      escrow,
      signer: creator,
    });
    await send(svm, cancelled.instructions, creator);

    const { instructions } = await client.updateVestingEscrowRecipient({
      escrow,
      signer: creator,
      newRecipient: recipient.address,
    });
    await expectError(
      send(svm, instructions, creator),
      LOCKER_ERROR__ALREADY_CANCELLED,
    );
  });
});
