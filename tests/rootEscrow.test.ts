import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  CancelMode,
  createRootEscrowTree,
  deriveBase,
  deriveEscrow,
  deriveRootEscrow,
  EVENT_CREATE_ROOT_ESCROW_EVENT_DISCRIMINATOR,
  EVENT_FUND_ROOT_ESCROW_EVENT_DISCRIMINATOR,
  getEventCreateRootEscrowEventDecoder,
  getEventFundRootEscrowEventDecoder,
  LOCKER_ERROR__AMOUNT_IS_ZERO,
  LOCKER_ERROR__INVALID_MERKLE_PROOF,
  LOCKER_ERROR__UNSUPPORTED_MINT,
  NATIVE_MINT,
} from "../src";
import { MAX_U64 } from "../src/constants";
import {
  accountExists,
  balance,
  createLocks,
  createNativeMint,
  createRoot,
  createSplMint,
  createTransferFeeMint,
  createWallet,
  END_TIME,
  expectError,
  findEvent,
  mintTo,
  SCHEDULE,
  send,
  setTime,
  setup,
  SYSTEM_ERROR_ACCOUNT_ALREADY_IN_USE,
  tokenAccount,
  tokenBalance,
  TOTAL,
} from "./helpers";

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

  it("claims, cancels and closes SOL locks of a batch with a different payer, funder and creator", async () => {
    const { svm, client, creator, recipient } = await setup();
    const token = createNativeMint(svm);
    const [payer, funder, empty] = [
      await createWallet(svm),
      await createWallet(svm),
      await createWallet(svm),
    ];
    const locks = [
      { recipient: recipient.address, ...SCHEDULE },
      { recipient: creator.address, ...SCHEDULE },
      {
        recipient: empty.address,
        ...SCHEDULE,
        cliffUnlockAmount: 0,
        amountPerPeriod: 0,
      },
    ];
    const tree = await createRootEscrowTree(locks);
    const { root, maxClaimAmount, maxEscrow } = tree;
    const base = await generateKeyPairSigner();
    const version = MAX_U64;
    const created = await client.createRootEscrow({
      base,
      payer,
      creator: creator.address,
      tokenMint: token.mint,
      root,
      maxClaimAmount,
      maxEscrow,
      version,
    });
    const rootEscrow = await deriveRootEscrow(
      base.address,
      token.mint,
      version,
    );
    expect(
      findEvent(
        await send(svm, created.instructions, funder),
        EVENT_CREATE_ROOT_ESCROW_EVENT_DISCRIMINATOR,
        getEventCreateRootEscrowEventDecoder(),
      ),
    ).toMatchObject({ rootEscrow, root, maxClaimAmount, maxEscrow, version });

    const funding = await client.fundRootEscrow({ rootEscrow, payer: funder });
    expect(
      findEvent(
        await send(svm, funding.instructions, payer),
        EVENT_FUND_ROOT_ESCROW_EVENT_DISCRIMINATOR,
        getEventFundRootEscrowEventDecoder(),
      ),
    ).toMatchObject({ rootEscrow, fundedAmount: 2n * TOTAL });

    const escrows = await Promise.all(
      locks.map(async (lock) =>
        deriveEscrow(await deriveBase(rootEscrow, lock.recipient)),
      ),
    );
    for (const [index, lock] of locks.entries()) {
      const { instructions } = await client.createVestingEscrowFromRoot({
        rootEscrow,
        payer,
        proof: tree.proofs[index],
        ...lock,
      });
      await send(svm, instructions, payer);
    }

    setTime(svm, END_TIME);
    const lamports = balance(svm, recipient.address);
    const claimed = await client.claimV2({ escrow: escrows[0], recipient });
    await send(svm, claimed.instructions, payer);
    expect(balance(svm, recipient.address)).toBe(lamports + TOTAL);
    const cancelled = await client.cancelVestingEscrow({
      escrow: escrows[1],
      signer: creator,
    });
    await send(svm, cancelled.instructions, payer);

    // The lock of nothing is fully claimed from the start.
    for (const escrow of escrows) {
      const closed = await client.closeVestingEscrow({ escrow, creator });
      await send(svm, closed.instructions, payer);
      expect(accountExists(svm, escrow)).toBe(false);
    }
  });

  it("fails to open a lock that is not funded", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const token = await createSplMint(svm, creator);
    const [lock] = await createLocks(1);
    const tree = await createRootEscrowTree([lock]);
    const rootEscrow = await createRoot(context, creator, token, tree);
    await mintTo(svm, creator, token, creator.address, TOTAL);
    const funding = await client.fundRootEscrow({
      rootEscrow,
      payer: creator,
      maxAmount: TOTAL - 1n,
    });
    await send(svm, funding.instructions, creator);

    const { instructions } = await client.createVestingEscrowFromRoot({
      rootEscrow,
      payer: creator,
      proof: tree.proofs[0],
      ...lock,
    });
    await expect(send(svm, instructions, creator)).rejects.toThrow(
      "insufficient funds",
    );
  });

  it.each([31, 33])("refuses a root of %i bytes", async (length) => {
    const { client, creator } = await setup();
    await expect(
      client.createRootEscrow({
        base: await generateKeyPairSigner(),
        payer: creator,
        tokenMint: NATIVE_MINT,
        root: new Uint8Array(length),
        maxClaimAmount: TOTAL,
        maxEscrow: 1n,
      }),
    ).rejects.toThrow("A Merkle root has 32 bytes");
  });

  it("opens a lock only once", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const token = await createSplMint(svm, creator);
    const locks = await createLocks(2);
    const tree = await createRootEscrowTree(locks);
    const rootEscrow = await createRoot(context, creator, token, tree);
    await mintTo(svm, creator, token, creator.address, tree.maxClaimAmount);
    const funding = await client.fundRootEscrow({ rootEscrow, payer: creator });
    await send(svm, funding.instructions, creator);

    const { instructions } = await client.createVestingEscrowFromRoot({
      rootEscrow,
      payer: creator,
      proof: tree.proofs[0],
      ...locks[0],
    });
    await send(svm, instructions, creator);
    await expectError(
      send(svm, instructions, creator),
      SYSTEM_ERROR_ACCOUNT_ALREADY_IN_USE,
    );
  });

  it("refuses the proof of another recipient", async () => {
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
      recipient: (await generateKeyPairSigner()).address,
    });
    await expectError(
      send(svm, instructions, creator),
      LOCKER_ERROR__INVALID_MERKLE_PROOF,
    );
  });

  it("refuses a mint with a transfer fee", async () => {
    const context = await setup();
    const { svm, creator } = context;
    const token = await createTransferFeeMint(svm, creator, 1_000);
    const tree = await createRootEscrowTree(await createLocks(1));
    await expectError(
      createRoot(context, creator, token, tree),
      LOCKER_ERROR__UNSUPPORTED_MINT,
    );
  });
});
