import {
  AccountRole,
  fetchEncodedAccount,
  mergeRoles,
  unwrapOption,
  type AccountMeta,
  type Address,
  type Instruction,
} from "@solana/kit";
import { SYSTEM_PROGRAM_ADDRESS } from "@solana-program/system";
import {
  fetchMint,
  findExtraAccountMetaListPda,
  resolveExtraAccountMetasForExecute,
  TOKEN_2022_PROGRAM_ADDRESS,
} from "@solana-program/token-2022";
import { AccountsType, type RemainingAccountsInfo } from "../generated";
import type { LockRpc } from "../types";

export type TokenTransfer = {
  source: Address;
  destination: Address;
  authority: Address;
  /** The owner of `destination`, when the transaction may create that associated token account. */
  recipient?: Address;
};

export type TransferHookAccounts = {
  remainingAccountsInfo: RemainingAccountsInfo | null;
  remainingAccounts: AccountMeta[];
};

/**
 * The accounts the transfer hook of `mint` needs for `transfers`, in the form
 * the program takes them. Empty for a mint without a hook. The program reads
 * one list for all the transfers of an instruction, so the list is the union.
 *
 * The accounts are resolved for a transfer of 0, so a hook that derives an
 * account from the amount is not supported.
 */
export async function getTransferHookAccounts(
  rpc: LockRpc,
  mint: Address,
  tokenProgram: Address,
  transfers: readonly TokenTransfer[],
): Promise<TransferHookAccounts> {
  const hookProgram =
    tokenProgram === TOKEN_2022_PROGRAM_ADDRESS
      ? (await fetchMintPrograms(rpc, mint)).hookProgram
      : null;
  return resolveTransferHookAccounts(rpc, mint, hookProgram, transfers);
}

export async function resolveTransferHookAccounts(
  rpc: LockRpc,
  mint: Address,
  hookProgram: Address | null,
  transfers: readonly TokenTransfer[],
): Promise<TransferHookAccounts> {
  if (!hookProgram) {
    return { remainingAccountsInfo: null, remainingAccounts: [] };
  }

  const [list] = await findExtraAccountMetaListPda(
    { mint },
    { programAddress: hookProgram },
  );
  const listAccount = await fetchEncodedAccount(rpc, list);
  // The resolver throws for an address that only holds lamports.
  const hasList = listAccount.exists && listAccount.data.length > 0;
  const resolved = await Promise.all(
    (hasList ? transfers : []).map(
      ({ source, destination, authority, recipient }) =>
        resolveExtraAccountMetasForExecute({
          rpc,
          transferHookProgramAddress: hookProgram,
          source,
          mint,
          destination,
          owner: authority,
          recipient,
          amount: 0n,
        }),
    ),
  );
  // A hook without a list still needs its own program.
  const roles = new Map<Address, AccountRole>([
    [hookProgram, AccountRole.READONLY],
  ]);
  for (const { address, role } of resolved.flat()) {
    roles.set(address, mergeRoles(roles.get(address) ?? role, role));
  }

  return {
    remainingAccountsInfo: {
      slices: [
        { accountsType: AccountsType.TransferHookEscrow, length: roles.size },
      ],
    },
    remainingAccounts: [...roles].map(([address, role]) => ({ address, role })),
  };
}

/** The token program that owns a mint, and the mint's transfer hook program if it has one. */
export async function fetchMintPrograms(
  rpc: LockRpc,
  mint: Address,
): Promise<{ tokenProgram: Address; hookProgram: Address | null }> {
  const { programAddress: tokenProgram, data } = await fetchMint(rpc, mint);
  const hook = unwrapOption(data.extensions)?.find(
    (extension) => extension.__kind === "TransferHook",
  );
  return {
    tokenProgram,
    // The extension stores the zero address, which is the system program's, for no hook.
    hookProgram:
      hook && hook.programId !== SYSTEM_PROGRAM_ADDRESS ? hook.programId : null,
  };
}

export function withRemainingAccounts(
  instruction: Instruction,
  remainingAccounts: readonly AccountMeta[],
): Instruction {
  return {
    ...instruction,
    accounts: [...(instruction.accounts ?? []), ...remainingAccounts],
  };
}
