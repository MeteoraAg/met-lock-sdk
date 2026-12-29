import {
  AccountRole,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  getU32Decoder,
  getU32Encoder,
  getUtf8Encoder,
  lamports,
  type Address,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { SYSTEM_PROGRAM_ADDRESS } from "@solana-program/system";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  getExtraAccountMetasDecoder,
  getExtraAccountMetasEncoder,
  TOKEN_2022_PROGRAM_ADDRESS,
  type ExtraAccountMetaSeed,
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

/** Makes the counter hook also take an account derived from each owner of a transfer. */
export async function requireOwnerAccounts(
  svm: LiteSVM,
  mint: Address,
): Promise<void> {
  const list = await hookAccount("extra-account-metas", mint);
  const account = svm.getAccount(list);
  if (!account.exists) {
    throw new Error("The mint has no list of extra accounts");
  }
  const seed: ExtraAccountMetaSeed = {
    __kind: "Literal",
    bytes: getUtf8Encoder().encode("owner"),
  };
  // Bytes 32 to 64 of a token account are its owner. 0 is the source, 2 the destination.
  const ownerAccounts = [0, 2].map((accountIndex) => ({
    config: {
      __kind: "ProgramPda" as const,
      seeds: [
        seed,
        {
          __kind: "AccountData" as const,
          accountIndex,
          dataIndex: 32,
          length: 32,
        },
      ],
    },
    isSigner: false,
    isWritable: false,
  }));
  const data = new Uint8Array(
    getExtraAccountMetasEncoder().encode([
      ...getExtraAccountMetasDecoder().decode(account.data),
      ...ownerAccounts,
    ]),
  );
  // The encoder leaves out the discriminator and the length before the list.
  data.set(account.data.subarray(0, 8));
  data.set(getU32Encoder().encode(data.length - 12), 8);
  svm.setAccount({
    ...account,
    data,
    space: BigInt(data.length),
    lamports: lamports(svm.minimumBalanceForRentExemption(BigInt(data.length))),
  });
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
