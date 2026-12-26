import {
  generateKeyPairSigner,
  type Address,
  type KeyPairSigner,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  CancelMode,
  createRootEscrowTree,
  deriveBase,
  deriveEscrow,
  deriveRootEscrow,
  LOCKER_ERROR__AMOUNT_IS_ZERO,
  LOCKER_ERROR__FREQUENCY_IS_ZERO,
  LOCKER_ERROR__INVALID_CANCEL_MODE,
  LOCKER_ERROR__INVALID_MERKLE_PROOF,
  LOCKER_ERROR__INVALID_UPDATE_RECIPIENT_MODE,
  LOCKER_ERROR__INVALID_VESTING_START_TIME,
  UpdateRecipientMode,
  type RootEscrowLock,
  type RootEscrowTree,
  type VestingSchedule,
} from "../src";
import {
  accountExists,
  createLock,
  createNativeMint,
  createSplMint,
  createTransferCounterMint,
  createWallet,
  END_TIME,
  expectError,
  mintTo,
  SCHEDULE,
  send,
  setTime,
  setup,
  tokenAccount,
  tokenBalance,
  TOTAL,
  transferCount,
  type TestContext,
  type TestMint,
} from "./helpers";

async function createLocks(count: number): Promise<RootEscrowLock[]> {
  const recipients = await Promise.all(
    Array.from({ length: count }, () => generateKeyPairSigner()),
  );
  return recipients.map(({ address: recipient }) => ({
    recipient,
    ...SCHEDULE,
  }));
}

async function createRoot(
  { svm, client }: TestContext,
  payer: KeyPairSigner,
  { mint }: TestMint,
  tree: RootEscrowTree,
  creator?: Address,
): Promise<Address> {
  const base = await generateKeyPairSigner();
  const { root, maxClaimAmount, maxEscrow } = tree;
  const { instructions } = await client.createRootEscrow({
    base,
    payer,
    creator,
    tokenMint: mint,
    root,
    maxClaimAmount,
    maxEscrow,
  });
  await send(svm, instructions, payer);
  return deriveRootEscrow(base.address, mint);
}

describe("batch locks", () => {
  // Each count ends a level of the tree on an odd or an even node.
  it.each([1, 2, 3, 5, 8])(
    "opens every lock of a tree of %i",
    async (count) => {
      const context = await setup();
      const { svm, client, creator, recipient: payer } = context;
      const token = await createSplMint(svm, creator);
      const locks = await createLocks(count);
      const tree = await createRootEscrowTree(locks);
      expect(tree.maxClaimAmount).toBe(BigInt(count) * TOTAL);

      const rootEscrow = await createRoot(context, creator, token, tree);
      await mintTo(svm, creator, token, creator.address, tree.maxClaimAmount);
      const funding = await client.fundRootEscrow({
        rootEscrow,
        payer: creator,
      });
      await send(svm, funding.instructions, creator);

      for (const [index, lock] of locks.entries()) {
        const { instructions } = await client.createVestingEscrowFromRoot({
          rootEscrow,
          payer,
          proof: tree.proofs[index],
          ...lock,
        });
        await send(svm, instructions, payer);
        const escrow = await deriveEscrow(
          await deriveBase(rootEscrow, lock.recipient),
        );
        expect(await client.getEscrow(escrow)).toMatchObject({
          ...lock,
          creator: creator.address,
        });
        expect(tokenBalance(svm, await tokenAccount(token, escrow))).toBe(
          TOTAL,
        );
      }
      expect(await client.getRootEscrow(rootEscrow)).toMatchObject({
        totalEscrowCreated: BigInt(count),
        totalFundedAmount: tree.maxClaimAmount,
        totalDistributeAmount: tree.maxClaimAmount,
      });
    },
  );

  it("refuses a schedule that is not the one in the tree", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const token = await createSplMint(svm, creator);
    const [lock, other] = await createLocks(2);
    const tree = await createRootEscrowTree([lock, other]);
    const rootEscrow = await createRoot(context, creator, token, tree);
    await mintTo(svm, creator, token, creator.address, tree.maxClaimAmount);
    const funding = await client.fundRootEscrow({ rootEscrow, payer: creator });
    await send(svm, funding.instructions, creator);

    const { instructions } = await client.createVestingEscrowFromRoot({
      rootEscrow,
      payer: creator,
      proof: tree.proofs[0],
      ...lock,
      cancelMode: CancelMode.NONE,
    });
    await expectError(
      send(svm, instructions, creator),
      LOCKER_ERROR__INVALID_MERKLE_PROOF,
    );
  });

  it("funds in parts and with native SOL", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const token = createNativeMint(svm);
    const tree = await createRootEscrowTree(await createLocks(3));
    const rootEscrow = await createRoot(context, creator, token, tree);
    const rootEscrowToken = await tokenAccount(token, rootEscrow);

    const part = await client.fundRootEscrow({
      rootEscrow,
      payer: creator,
      maxAmount: 700,
    });
    await send(svm, part.instructions, creator);
    expect(tokenBalance(svm, rootEscrowToken)).toBe(700n);

    const rest = await client.fundRootEscrow({ rootEscrow, payer: creator });
    await send(svm, rest.instructions, creator);
    expect(tokenBalance(svm, rootEscrowToken)).toBe(3n * TOTAL);
    expect(accountExists(svm, await tokenAccount(token, creator.address))).toBe(
      false,
    );

    const none = await client.fundRootEscrow({ rootEscrow, payer: creator });
    await expectError(
      send(svm, none.instructions, creator),
      LOCKER_ERROR__AMOUNT_IS_ZERO,
    );
  });

  it("runs the transfer hook and gives the locks to another creator", async () => {
    const context = await setup();
    const { svm, client, creator: payer } = context;
    const token = await createTransferCounterMint(svm, payer);
    const recipient = await createWallet(svm);
    const lock = { recipient: recipient.address, ...SCHEDULE };
    const tree = await createRootEscrowTree([lock]);
    const treasury = (await generateKeyPairSigner()).address;
    const rootEscrow = await createRoot(context, payer, token, tree, treasury);
    await mintTo(svm, payer, token, payer.address, TOTAL);

    const funding = await client.fundRootEscrow({ rootEscrow, payer });
    await send(svm, funding.instructions, payer);
    const opened = await client.createVestingEscrowFromRoot({
      rootEscrow,
      payer,
      proof: tree.proofs[0],
      ...lock,
    });
    await send(svm, opened.instructions, payer);
    expect(await transferCount(svm, token.mint)).toBe(2);

    const escrow = await deriveEscrow(
      await deriveBase(rootEscrow, recipient.address),
    );
    expect((await client.getEscrow(escrow)).creator).toBe(treasury);
    setTime(svm, END_TIME);
    const claimed = await client.claimV2({ escrow, recipient });
    await send(svm, claimed.instructions, recipient);
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(TOTAL);
  });
});

describe("createRootEscrowTree", () => {
  it("rejects an empty list and a repeated recipient", async () => {
    const [lock] = await createLocks(1);
    await expect(createRootEscrowTree([])).rejects.toThrow("at least one lock");
    await expect(
      createRootEscrowTree([lock, { ...lock, cliffUnlockAmount: 1n }]),
    ).rejects.toThrow(`Recipient ${lock.recipient} has more than one lock`);
  });

  it.each<[Partial<VestingSchedule>, number, string]>([
    [
      { cliffTime: SCHEDULE.vestingStartTime, vestingStartTime: END_TIME },
      LOCKER_ERROR__INVALID_VESTING_START_TIME,
      "cliffTime is before",
    ],
    [{ frequency: 0n }, LOCKER_ERROR__FREQUENCY_IS_ZERO, "frequency is 0"],
    [
      { updateRecipientMode: 4 as UpdateRecipientMode },
      LOCKER_ERROR__INVALID_UPDATE_RECIPIENT_MODE,
      "updateRecipientMode",
    ],
    [
      { cancelMode: 4 as CancelMode },
      LOCKER_ERROR__INVALID_CANCEL_MODE,
      "cancelMode",
    ],
  ])(
    "rejects a schedule the program refuses: %o",
    async (change, code, text) => {
      const context = await setup();
      const { svm, creator } = context;
      const token = await createSplMint(svm, creator);
      await mintTo(svm, creator, token, creator.address, 100n * TOTAL);
      await expectError(createLock(context, token, change), code);

      const [lock] = await createLocks(1);
      await expect(
        createRootEscrowTree([{ ...lock, ...change }]),
      ).rejects.toThrow(text);
    },
  );
});
