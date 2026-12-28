import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  CancelMode,
  createRootEscrowTree,
  deriveBase,
  deriveEscrow,
  LOCKER_ERROR__AMOUNT_IS_ZERO,
  LOCKER_ERROR__INVALID_MERKLE_PROOF,
  LOCKER_ERROR__UNSUPPORTED_MINT,
  NATIVE_MINT,
} from "../src";
import {
  accountExists,
  createLocks,
  createNativeMint,
  createRoot,
  createSplMint,
  createTransferFeeMint,
  expectError,
  mintTo,
  send,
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
