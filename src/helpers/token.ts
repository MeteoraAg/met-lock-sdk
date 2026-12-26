import {
  AccountRole,
  fetchEncodedAccount,
  type Address,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  findAssociatedTokenPda,
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getSyncNativeInstructionDataEncoder,
  getTokenDecoder,
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token-2022";
import { NATIVE_MINT } from "../constants";
import { TokenType, type LockRpc } from "../types";

export type TokenAccount = {
  address: Address;
  /** Instructions that run before and after the one that uses the account. */
  before: Instruction[];
  after: Instruction[];
};

export function getTokenProgram(tokenProgramFlag: TokenType): Address {
  return tokenProgramFlag === TokenType.SPL
    ? TOKEN_PROGRAM_ADDRESS
    : TOKEN_2022_PROGRAM_ADDRESS;
}

export async function findTokenAccount(
  mint: Address,
  owner: Address,
  tokenProgram: Address,
): Promise<Address> {
  const [tokenAccount] = await findAssociatedTokenPda({
    mint,
    owner,
    tokenProgram,
  });
  return tokenAccount;
}

/**
 * The associated token account of `owner`, created when missing. When `signer`
 * is the owner, a wrapped SOL account is closed after, so the owner gets SOL.
 */
export async function receivingTokenAccount(params: {
  mint: Address;
  owner: Address;
  tokenProgram: Address;
  payer: TransactionSigner;
  signer?: TransactionSigner;
}): Promise<TokenAccount> {
  const { mint, owner, tokenProgram, payer, signer } = params;
  const address = await findTokenAccount(mint, owner, tokenProgram);
  return {
    address,
    before: [
      getCreateAssociatedTokenIdempotentInstruction({
        payer,
        ata: address,
        owner,
        mint,
        tokenProgram,
      }),
    ],
    after:
      mint === NATIVE_MINT && signer?.address === owner
        ? [unwrapSol(address, signer)]
        : [],
  };
}

/**
 * The associated token account `owner` deposits `amount` from. For native SOL
 * it is topped up to `amount` before and closed after. Any other token has to
 * be in the account already.
 */
export async function fundingTokenAccount(
  rpc: LockRpc,
  params: {
    mint: Address;
    owner: TransactionSigner;
    tokenProgram: Address;
    payer: TransactionSigner;
    amount: bigint;
  },
): Promise<TokenAccount> {
  const { mint, owner, tokenProgram, payer, amount } = params;
  if (mint !== NATIVE_MINT) {
    const address = await findTokenAccount(mint, owner.address, tokenProgram);
    return { address, before: [], after: [] };
  }

  const wrapped = await receivingTokenAccount({
    mint,
    owner: owner.address,
    tokenProgram,
    payer,
    signer: owner,
  });
  const account = await fetchEncodedAccount(rpc, wrapped.address);
  const balance =
    account.exists && account.programAddress === tokenProgram
      ? getTokenDecoder().decode(account.data).amount
      : 0n;
  if (amount > balance) {
    wrapped.before.push(...wrapSol(owner, wrapped.address, amount - balance));
  }
  return wrapped;
}

function wrapSol(
  owner: TransactionSigner,
  tokenAccount: Address,
  amount: bigint,
): Instruction[] {
  return [
    getTransferSolInstruction({
      source: owner,
      destination: tokenAccount,
      amount,
    }),
    // The client's SyncNative builder adds the rent sysvar, which the SPL
    // Token program does not read.
    {
      programAddress: TOKEN_PROGRAM_ADDRESS,
      accounts: [{ address: tokenAccount, role: AccountRole.WRITABLE }],
      data: getSyncNativeInstructionDataEncoder().encode({}),
    },
  ];
}

function unwrapSol(
  tokenAccount: Address,
  owner: TransactionSigner,
): Instruction {
  return getCloseAccountInstruction(
    { account: tokenAccount, destination: owner.address, owner },
    { programAddress: TOKEN_PROGRAM_ADDRESS },
  );
}
