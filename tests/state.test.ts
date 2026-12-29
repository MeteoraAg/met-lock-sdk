import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { createRootEscrowTree, LOCKER_PROGRAM_ADDRESS } from "../src";
import {
  createLock,
  createLocks,
  createRoot,
  createSplMint,
  createTransferCounterMint,
  createWallet,
  mintTo,
  setup,
  setupLock,
  TOTAL,
} from "./helpers";

describe("getEscrows", () => {
  it("returns the locks that match every filter", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const [tokenA, tokenB] = [
      await createSplMint(svm, creator),
      await createSplMint(svm, creator),
    ];
    for (const token of [tokenA, tokenB]) {
      await mintTo(svm, creator, token, creator.address, 2n * TOTAL);
    }
    const other = await createWallet(svm);
    const first = await createLock(context, tokenA);
    const second = await createLock(context, tokenB);
    const third = await createLock({ ...context, recipient: other }, tokenA);
    const find = async (filters: Parameters<typeof client.getEscrows>[0]) =>
      (await client.getEscrows(filters)).map(({ publicKey }) => publicKey);

    expect((await find({})).sort()).toEqual([first, second, third].sort());
    expect((await find({ creator: creator.address })).length).toBe(3);
    expect((await find({ recipient: recipient.address })).sort()).toEqual(
      [first, second].sort(),
    );
    expect(
      await find({ recipient: recipient.address, tokenMint: tokenA.mint }),
    ).toEqual([first]);
    expect(await find({ creator: other.address })).toEqual([]);

    const [found] = await client.getEscrows({ recipient: other.address });
    expect(found.account).toEqual(await client.getEscrow(third));
  });

  it("returns more than 100 locks, and none before the first", async () => {
    const context = await setup();
    const { svm, client, creator, recipient } = context;
    const filters = { creator: creator.address, recipient: recipient.address };
    expect(await client.getEscrows()).toEqual([]);
    expect(await client.getEscrows(filters)).toEqual([]);

    const token = await createSplMint(svm, creator);
    await mintTo(svm, creator, token, creator.address, 101n * TOTAL);
    for (let i = 0; i < 101; i++) {
      await createLock(context, token);
    }
    expect(
      await client.getEscrows({ ...filters, tokenMint: token.mint }),
    ).toHaveLength(101);
  });
});

describe("getEscrow", () => {
  it("rejects a missing account", async () => {
    const { client } = await setup();
    const missing = (await generateKeyPairSigner()).address;
    await expect(client.getEscrow(missing)).rejects.toThrow(
      `No vesting escrow at ${missing}`,
    );
  });

  it("rejects an account of another program", async () => {
    const { svm, client, token, escrow } = await setupLock();
    const account = svm.getAccount(escrow);
    if (!account.exists) {
      throw new Error("The lock was not created");
    }
    const copy = (await generateKeyPairSigner()).address;
    svm.setAccount({ ...account, address: copy, programAddress: token.mint });
    await expect(client.getEscrow(copy)).rejects.toThrow("No vesting escrow");
    svm.setAccount({
      ...account,
      address: copy,
      programAddress: LOCKER_PROGRAM_ADDRESS,
    });
    expect(await client.getEscrow(copy)).toEqual(
      await client.getEscrow(escrow),
    );
  });

  it("rejects another account of this program", async () => {
    const context = await setup();
    const { svm, client, creator } = context;
    const token = await createSplMint(svm, creator);
    const tree = await createRootEscrowTree(await createLocks(1));
    const rootEscrow = await createRoot(context, creator, token, tree);
    await expect(client.getEscrow(rootEscrow)).rejects.toThrow(
      `No vesting escrow at ${rootEscrow}`,
    );
  });
});

describe("getRootEscrow", () => {
  it("rejects a missing account and a vesting escrow", async () => {
    const { client, escrow } = await setupLock();
    const missing = (await generateKeyPairSigner()).address;
    await expect(client.getRootEscrow(missing)).rejects.toThrow(
      `No root escrow at ${missing}`,
    );
    await expect(client.getRootEscrow(escrow)).rejects.toThrow(
      `No root escrow at ${escrow}`,
    );
  });
});

describe("RPC requests", () => {
  it("reads each account a builder needs once", async () => {
    const context = await setup();
    const { svm, client, creator, recipient, requests } = context;
    const spl = await createSplMint(svm, creator);
    const hook = await createTransferCounterMint(svm, creator);
    const count = async (build: () => Promise<unknown>) => {
      requests.length = 0;
      await build();
      return requests.length;
    };

    await mintTo(svm, creator, spl, creator.address, TOTAL);
    await mintTo(svm, creator, hook, creator.address, TOTAL);
    const splLock = await createLock(context, spl);
    const hookLock = await createLock(context, hook);
    // An SPL Token claim reads the lock.
    expect(
      await count(() => client.claimV2({ escrow: splLock, recipient })),
    ).toBe(1);
    // A transfer hook adds the mint, the list of extra accounts, and the
    // destination with its mint, which may not exist yet.
    expect(
      await count(() => client.claimV2({ escrow: hookLock, recipient })),
    ).toBe(5);
  });
});
