import { AccountRole } from "@solana/kit";
import { SYSTEM_PROGRAM_ADDRESS } from "@solana-program/system";
import { describe, expect, it } from "vitest";
import { AccountsType, getTransferHookAccounts } from "../src";
import {
  createTransferCounterMint,
  createTransferHookMint,
  setup,
  TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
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

  it("returns the hook program when the hook has no list of extra accounts", async () => {
    const context = await setup();
    const token = await createTransferHookMint(
      context.svm,
      context.creator,
      TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
    );
    expect((await resolve(context, token)).remainingAccounts).toEqual([
      {
        address: TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
        role: AccountRole.READONLY,
      },
    ]);
  });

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
