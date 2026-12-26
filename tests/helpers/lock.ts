import {
  generateKeyPairSigner,
  type Address,
  type KeyPairSigner,
} from "@solana/kit";
import type { LiteSVM } from "litesvm";
import {
  CancelMode,
  deriveEscrow,
  LockClient,
  UpdateRecipientMode,
  type VestingSchedule,
} from "../../src";
import { createSvmRpc } from "./rpc";
import { createWallet, initializeSvm, send, START_TIME } from "./svm";
import type { TestMint } from "./token";

export const DAY = 86_400n;

/** 250 tokens at the cliff on day 10, then 75 a day for 10 days: 1,000 in total. */
export const SCHEDULE: VestingSchedule = {
  vestingStartTime: START_TIME,
  cliffTime: START_TIME + 10n * DAY,
  frequency: DAY,
  cliffUnlockAmount: 250n,
  amountPerPeriod: 75n,
  numberOfPeriod: 10n,
  updateRecipientMode: UpdateRecipientMode.CREATOR_RECIPIENT,
  cancelMode: CancelMode.CREATOR_RECIPIENT,
};
export const TOTAL = 1_000n;
export const CLIFF_TIME = START_TIME + 10n * DAY;
export const END_TIME = START_TIME + 20n * DAY;

export type TestContext = {
  svm: LiteSVM;
  client: LockClient;
  requests: string[];
  creator: KeyPairSigner;
  recipient: KeyPairSigner;
};

export async function setup(): Promise<TestContext> {
  const svm = initializeSvm();
  const requests: string[] = [];
  const [creator, recipient] = await Promise.all([
    createWallet(svm),
    createWallet(svm),
  ]);
  return {
    svm,
    client: new LockClient(createSvmRpc(svm, requests)),
    requests,
    creator,
    recipient,
  };
}

/** Creates a lock from the creator to the recipient with `createVestingEscrowV2`. */
export async function createLock(
  { svm, client, creator, recipient }: TestContext,
  { mint }: TestMint,
  schedule: Partial<VestingSchedule> = {},
): Promise<Address> {
  const base = await generateKeyPairSigner();
  const { instructions } = await client.createVestingEscrowV2({
    base,
    sender: creator,
    recipient: recipient.address,
    tokenMint: mint,
    ...SCHEDULE,
    ...schedule,
  });
  await send(svm, instructions, creator);
  return deriveEscrow(base.address);
}
