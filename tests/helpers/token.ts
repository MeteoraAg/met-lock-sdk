import {
  generateKeyPairSigner,
  lamports,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import {
  getCreateAccountInstruction,
  getTransferSolInstruction,
} from "@solana-program/system";
import {
  extension,
  ExtensionType,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getEnableMemoTransfersInstruction,
  getInitializeMint2Instruction,
  getInitializeTransferFeeConfigInstruction,
  getInitializeTransferHookInstruction,
  getMintEncoder,
  getMintSize,
  getMintToInstruction,
  getReallocateInstruction,
  getSyncNativeInstruction,
  getTokenDecoder,
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
  type ExtensionArgs,
} from "@solana-program/token-2022";
import type { LiteSVM } from "litesvm";
import { NATIVE_MINT } from "../../src";
import { send } from "./svm";
import {
  initializeTransferHook,
  TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
} from "./transferHook";

const DECIMALS = 6;

export type TestMint = { mint: Address; tokenProgram: Address };

async function createMint(
  svm: LiteSVM,
  payer: KeyPairSigner,
  tokenProgram: Address,
  extensions: ExtensionArgs[] = [],
  initializeExtensions: (mint: Address) => Instruction[] = () => [],
): Promise<TestMint> {
  const mint = await generateKeyPairSigner();
  const space = getMintSize(extensions.length > 0 ? extensions : undefined);
  await send(
    svm,
    [
      getCreateAccountInstruction({
        payer,
        newAccount: mint,
        lamports: svm.minimumBalanceForRentExemption(BigInt(space)),
        space,
        programAddress: tokenProgram,
      }),
      ...initializeExtensions(mint.address),
      getInitializeMint2Instruction(
        {
          mint: mint.address,
          decimals: DECIMALS,
          mintAuthority: payer.address,
        },
        { programAddress: tokenProgram },
      ),
    ],
    payer,
  );
  return { mint: mint.address, tokenProgram };
}

export function createSplMint(
  svm: LiteSVM,
  payer: KeyPairSigner,
): Promise<TestMint> {
  return createMint(svm, payer, TOKEN_PROGRAM_ADDRESS);
}

export function createTransferFeeMint(
  svm: LiteSVM,
  payer: KeyPairSigner,
  transferFeeBasisPoints: number,
): Promise<TestMint> {
  const authority = payer.address;
  const fee = { epoch: 0n, maximumFee: 2n ** 63n, transferFeeBasisPoints };
  return createMint(
    svm,
    payer,
    TOKEN_2022_PROGRAM_ADDRESS,
    [
      extension("TransferFeeConfig", {
        transferFeeConfigAuthority: authority,
        withdrawWithheldAuthority: authority,
        withheldAmount: 0n,
        olderTransferFee: fee,
        newerTransferFee: fee,
      }),
    ],
    (mint) => [
      getInitializeTransferFeeConfigInstruction({
        mint,
        transferFeeConfigAuthority: authority,
        withdrawWithheldAuthority: authority,
        transferFeeBasisPoints,
        maximumFee: fee.maximumFee,
      }),
    ],
  );
}

/** A mint with a transfer hook program, whose accounts are not set up. */
export function createTransferHookMint(
  svm: LiteSVM,
  payer: KeyPairSigner,
  programId: Address,
): Promise<TestMint> {
  const authority = payer.address;
  return createMint(
    svm,
    payer,
    TOKEN_2022_PROGRAM_ADDRESS,
    [extension("TransferHook", { authority, programId })],
    (mint) => [
      getInitializeTransferHookInstruction({ mint, authority, programId }),
    ],
  );
}

/** A mint whose transfers run the counter hook. */
export async function createTransferCounterMint(
  svm: LiteSVM,
  payer: KeyPairSigner,
): Promise<TestMint> {
  const token = await createTransferHookMint(
    svm,
    payer,
    TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
  );
  await send(svm, [await initializeTransferHook(payer, token.mint)], payer);
  return token;
}

/** LiteSVM does not ship the native mint. */
export function createNativeMint(svm: LiteSVM): TestMint {
  const data = new Uint8Array(
    getMintEncoder().encode({
      mintAuthority: null,
      supply: 0n,
      decimals: 9,
      isInitialized: true,
      freezeAuthority: null,
      extensions: null,
    }),
  );
  svm.setAccount({
    address: NATIVE_MINT,
    lamports: lamports(svm.minimumBalanceForRentExemption(BigInt(data.length))),
    data,
    programAddress: TOKEN_PROGRAM_ADDRESS,
    executable: false,
    space: BigInt(data.length),
  });
  return { mint: NATIVE_MINT, tokenProgram: TOKEN_PROGRAM_ADDRESS };
}

/** Adds `amount` to the owner's wrapped SOL account. */
export async function wrapSol(
  svm: LiteSVM,
  owner: KeyPairSigner,
  amount: bigint,
): Promise<Address> {
  const tokenProgram = TOKEN_PROGRAM_ADDRESS;
  const account = await tokenAccount(
    { mint: NATIVE_MINT, tokenProgram },
    owner.address,
  );
  await send(
    svm,
    [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: owner,
        ata: account,
        owner: owner.address,
        mint: NATIVE_MINT,
        tokenProgram,
      }),
      getTransferSolInstruction({
        source: owner,
        destination: account,
        amount,
      }),
      getSyncNativeInstruction({ account }, { programAddress: tokenProgram }),
    ],
    owner,
  );
  return account;
}

export async function tokenAccount(
  { mint, tokenProgram }: TestMint,
  owner: Address,
): Promise<Address> {
  const [account] = await findAssociatedTokenPda({ mint, owner, tokenProgram });
  return account;
}

/** Mints to the owner's associated token account. `authority` is the mint authority. */
export async function mintTo(
  svm: LiteSVM,
  authority: KeyPairSigner,
  token: TestMint,
  owner: Address,
  amount: bigint,
): Promise<Address> {
  const { mint, tokenProgram } = token;
  const account = await tokenAccount(token, owner);
  await send(
    svm,
    [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: authority,
        ata: account,
        owner,
        mint,
        tokenProgram,
      }),
      getMintToInstruction(
        { mint, token: account, mintAuthority: authority, amount },
        { programAddress: tokenProgram },
      ),
    ],
    authority,
  );
  return account;
}

/** Makes the owner's Token 2022 account refuse transfers without a memo. */
export async function requireMemos(
  svm: LiteSVM,
  token: TestMint,
  owner: KeyPairSigner,
): Promise<void> {
  const account = await tokenAccount(token, owner.address);
  await send(
    svm,
    [
      getReallocateInstruction({
        token: account,
        payer: owner,
        owner,
        newExtensionTypes: [ExtensionType.MemoTransfer],
      }),
      getEnableMemoTransfersInstruction({ token: account, owner }),
    ],
    owner,
  );
}

/** The token balance of an account, 0 when it does not exist. */
export function tokenBalance(svm: LiteSVM, account: Address): bigint {
  const info = svm.getAccount(account);
  return info.exists && info.data.length > 0
    ? getTokenDecoder().decode(info.data).amount
    : 0n;
}
