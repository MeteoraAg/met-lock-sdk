import { AccountRole, generateKeyPairSigner, lamports } from "@solana/kit";
import { SYSTEM_PROGRAM_ADDRESS } from "@solana-program/system";
import { findExtraAccountMetaListPda } from "@solana-program/token-2022";
import { describe, expect, it } from "vitest";
import {
  AccountsType,
  createRootEscrowTree,
  deriveBase,
  deriveEscrow,
  getTransferHookAccounts,
} from "../src";
import {
  accountExists,
  CLIFF_TIME,
  createLock,
  createRoot,
  createTransferCounterMint,
  createTransferHookMint,
  createWallet,
  END_TIME,
  mintTo,
  requireOwnerAccounts,
  SCHEDULE,
  send,
  setTime,
  setup,
  tokenAccount,
  tokenBalance,
  TOTAL,
  TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
  transferCount,
  type TestContext,
  type TestMint,
} from "./helpers";

function resolve(
  { client, creator, recipient }: TestContext,
  { mint, tokenProgram }: TestMint,
) {
  const transfer = {
    source: creator.address,
    destination: recipient.address,
    authority: creator.address,
  };
  return getTransferHookAccounts(client.rpc, mint, tokenProgram, [
    transfer,
    transfer,
  ]);
}

describe("getTransferHookAccounts", () => {
  it("lists an account that several transfers share once", async () => {
    const context = await setup();
    const token = await createTransferCounterMint(context.svm, context.creator);
    const { remainingAccounts, remainingAccountsInfo } = await resolve(
      context,
      token,
    );
    const addresses = remainingAccounts.map(({ address }) => address);
    expect(new Set(addresses).size).toBe(addresses.length);
    expect(addresses).toContain(TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS);
    expect(remainingAccountsInfo).toEqual({
      slices: [
        {
          accountsType: AccountsType.TransferHookEscrow,
          length: addresses.length,
        },
      ],
    });
  });

  it.each([
    { name: "does not exist", balance: 0n },
    { name: "only holds lamports", balance: 1_000_000n },
  ])(
    "returns the hook program when the list of extra accounts $name",
    async ({ balance }) => {
      const context = await setup();
      const token = await createTransferHookMint(
        context.svm,
        context.creator,
        TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
      );
      if (balance > 0n) {
        const [list] = await findExtraAccountMetaListPda(
          { mint: token.mint },
          { programAddress: TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS },
        );
        context.svm.airdrop(list, lamports(balance));
      }
      expect((await resolve(context, token)).remainingAccounts).toEqual([
        {
          address: TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
          role: AccountRole.READONLY,
        },
      ]);
    },
  );

  it("returns nothing when the mint's hook program is not set", async () => {
    const context = await setup();
    const token = await createTransferHookMint(
      context.svm,
      context.creator,
      SYSTEM_PROGRAM_ADDRESS,
    );
    expect(await resolve(context, token)).toEqual({
      remainingAccountsInfo: null,
      remainingAccounts: [],
    });
  });
});

describe("transfer hook locks", () => {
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

  it("resolves accounts from the owners of token accounts that do not exist yet", async () => {
    const context = await setup();
    const { svm, client, creator: sender } = context;
    const token = await createTransferCounterMint(svm, sender);
    await requireOwnerAccounts(svm, token.mint);
    await mintTo(svm, sender, token, sender.address, TOTAL);
    const [creator, recipient] = [
      await createWallet(svm),
      await createWallet(svm),
    ];
    const lock = { recipient: recipient.address, ...SCHEDULE };
    const tree = await createRootEscrowTree([lock]);
    const rootEscrow = await createRoot(
      context,
      sender,
      token,
      tree,
      creator.address,
    );
    const funding = await client.fundRootEscrow({ rootEscrow, payer: sender });
    await send(svm, funding.instructions, sender);
    const opened = await client.createVestingEscrowFromRoot({
      rootEscrow,
      payer: sender,
      proof: tree.proofs[0],
      ...lock,
    });
    await send(svm, opened.instructions, sender);

    const escrow = await deriveEscrow(
      await deriveBase(rootEscrow, recipient.address),
    );
    setTime(svm, CLIFF_TIME);
    const cancelled = await client.cancelVestingEscrow({
      escrow,
      signer: recipient,
    });
    await send(svm, cancelled.instructions, recipient);
    expect(
      tokenBalance(svm, await tokenAccount(token, recipient.address)),
    ).toBe(250n);
    expect(tokenBalance(svm, await tokenAccount(token, creator.address))).toBe(
      750n,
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
