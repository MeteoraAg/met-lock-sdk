import { fileURLToPath } from "node:url";
import {
  appendTransactionMessageInstructions,
  containsBytes,
  createTransactionMessage,
  generateKeyPairSigner,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Decoder,
  type Instruction,
  type KeyPairSigner,
  type ReadonlyUint8Array,
  type TransactionSigner,
} from "@solana/kit";
import {
  FailedTransactionMetadata,
  LiteSVM,
  type TransactionMetadata,
} from "litesvm";
import { expect } from "vitest";
import { LOCKER_PROGRAM_ADDRESS } from "../../src";
import { TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS } from "./transferHook";

export const START_TIME = 1_700_000_000n;

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

export function initializeSvm(): LiteSVM {
  const svm = new LiteSVM();
  // The program as deployed on mainnet, release 0.5.0.
  svm.addProgramFromFile(LOCKER_PROGRAM_ADDRESS, fixture("locker.so"));
  svm.addProgramFromFile(
    TRANSFER_HOOK_COUNTER_PROGRAM_ADDRESS,
    fixture("transfer_hook_counter.so"),
  );
  setTime(svm, START_TIME);
  return svm;
}

export function setTime(svm: LiteSVM, unixTimestamp: bigint): void {
  const clock = svm.getClock();
  clock.unixTimestamp = unixTimestamp;
  svm.setClock(clock);
}

export async function createWallet(svm: LiteSVM): Promise<KeyPairSigner> {
  const wallet = await generateKeyPairSigner();
  svm.airdrop(wallet.address, lamports(1_000_000_000_000n));
  return wallet;
}

/** Sends one transaction, signed by `feePayer` and by every signer the instructions carry. */
export async function send(
  svm: LiteSVM,
  instructions: readonly Instruction[],
  feePayer: TransactionSigner,
): Promise<TransactionMetadata> {
  const transaction = await signTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(feePayer, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
          m,
        ),
      (m) => appendTransactionMessageInstructions(instructions, m),
    ),
  );
  const result = svm.sendTransaction(transaction);
  svm.expireBlockhash();
  if (result instanceof FailedTransactionMetadata) {
    throw new Error(result.meta().prettyLogs());
  }
  return result;
}

/** Expects the transaction to fail with a custom program error. */
export async function expectError(
  transaction: Promise<unknown>,
  code: number,
): Promise<void> {
  await expect(transaction).rejects.toThrow(`0x${code.toString(16)}`);
}

// sha256("anchor:event")[..8], the prefix of every `emit_cpi!` instruction.
const EVENT_TAG = Uint8Array.of(228, 69, 165, 46, 81, 203, 154, 29);

/** The first event of a transaction with `discriminator`. */
export function findEvent<T>(
  transaction: TransactionMetadata,
  discriminator: ReadonlyUint8Array,
  decoder: Decoder<T>,
): T {
  const data = transaction
    .innerInstructions()
    .flat()
    .map((inner) => inner.instruction().data())
    .find(
      (bytes) =>
        containsBytes(bytes, EVENT_TAG, 0) &&
        containsBytes(bytes, discriminator, EVENT_TAG.length),
    );
  if (!data) {
    throw new Error("The transaction has no such event");
  }
  return decoder.decode(data, EVENT_TAG.length);
}

export function accountExists(svm: LiteSVM, address: Address): boolean {
  const account = svm.getAccount(address);
  return account.exists && account.data.length > 0;
}

export function balance(svm: LiteSVM, address: Address): bigint {
  return svm.getBalance(address) ?? 0n;
}
