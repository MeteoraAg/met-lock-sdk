import {
  AccountRole,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  getU32Decoder,
  type Address,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { SYSTEM_PROGRAM_ADDRESS } from "@solana-program/system";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  TOKEN_2022_PROGRAM_ADDRESS,
} from "@solana-program/token-2022";
import type { LiteSVM } from "litesvm";

/** Counts the transfers of a mint in a writable account of its own. */
export const TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS = address(
  "EBZDYx7599krFc4m2govwBdZcicr4GgepqC78m71nsHS",
);

const INITIALIZE_EXTRA_ACCOUNT_META_LIST_DISCRIMINATOR = Uint8Array.of(
  92,
  197,
  174,
  197,
  41,
  124,
  19,
  3,
);

async function hookAccount(seed: string, mint: Address): Promise<Address> {
  const [account] = await getProgramDerivedAddress({
    programAddress: TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
    seeds: [seed, getAddressEncoder().encode(mint)],
  });
  return account;
}

export async function initializeTransferHook(
  payer: TransactionSigner,
  mint: Address,
): Promise<Instruction> {
  return {
    programAddress: TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
    accounts: [
      { address: payer.address, role: AccountRole.WRITABLE_SIGNER },
      {
        address: await hookAccount("extra-account-metas", mint),
        role: AccountRole.WRITABLE,
      },
      { address: mint, role: AccountRole.READONLY },
      {
        address: await hookAccount("counter", mint),
        role: AccountRole.WRITABLE,
      },
      { address: TOKEN_2022_PROGRAM_ADDRESS, role: AccountRole.READONLY },
      { address: ASSOCIATED_TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM_ADDRESS, role: AccountRole.READONLY },
    ],
    data: INITIALIZE_EXTRA_ACCOUNT_META_LIST_DISCRIMINATOR,
  };
}

export async function transferCount(
  svm: LiteSVM,
  mint: Address,
): Promise<number> {
  const account = svm.getAccount(await hookAccount("counter", mint));
  if (!account.exists) {
    throw new Error("The mint has no transfer counter");
  }
  return getU32Decoder().decode(account.data, 8);
}
