import type {
  Address,
  GetAccountInfoApi,
  GetProgramAccountsApi,
  Instruction,
  ReadonlyUint8Array,
  Rpc,
  TransactionSigner,
} from "@solana/kit";
import type { VestingEscrow, VestingEscrowMetadata } from "./generated";

/**
 * The RPC methods the SDK calls. Reads carry no commitment of their own: they
 * use the default the RPC was created with.
 */
export type LockRpc = Rpc<GetAccountInfoApi & GetProgramAccountsApi>;

export type TxBuilder = Promise<{ instructions: Instruction[] }>;

export type Escrow = VestingEscrow;
export type EscrowMetadata = VestingEscrowMetadata;

export type ProgramAccount<T> = { publicKey: Address; account: T };

export enum TokenType {
  SPL = 0,
  Token2022 = 1,
}

export enum UpdateRecipientMode {
  NONE = 0,
  CREATOR_ONLY = 1,
  RECIPIENT_ONLY = 2,
  CREATOR_RECIPIENT = 3,
}

export enum CancelMode {
  NONE = 0,
  CREATOR_ONLY = 1,
  RECIPIENT_ONLY = 2,
  CREATOR_RECIPIENT = 3,
}

/** Times are unix timestamps and durations are in seconds. Amounts are in the token's smallest unit. */
export type VestingSchedule = {
  /** For display. Nothing unlocks before `cliffTime`, and it cannot be later than that. */
  vestingStartTime: number | bigint;
  /** When `cliffUnlockAmount` unlocks and the periods start. */
  cliffTime: number | bigint;
  /** The length of a period. Can be 0 only when nothing unlocks after the cliff. */
  frequency: number | bigint;
  cliffUnlockAmount: number | bigint;
  amountPerPeriod: number | bigint;
  numberOfPeriod: number | bigint;
  updateRecipientMode: UpdateRecipientMode;
  cancelMode: CancelMode;
};

export type CreateVestingEscrowParams = VestingSchedule & {
  /** A new keypair, which the address of the escrow is derived from. */
  base: TransactionSigner;
  /** Owns the tokens, pays the rent of the escrow and becomes its creator. */
  sender: TransactionSigner;
  /** Pays the rent of the token accounts. Defaults to `sender`. */
  payer?: TransactionSigner;
  recipient: Address;
  tokenMint: Address;
};

export type ClaimParams = {
  escrow: Address;
  recipient: TransactionSigner;
  /** Defaults to everything that is unlocked. */
  maxAmount?: number | bigint;
  /** An existing token account to pay. Defaults to the recipient's associated token account. */
  recipientToken?: Address;
  /** Pays the rent of the recipient's token account. Defaults to `recipient`. */
  payer?: TransactionSigner;
};

export type CancelVestingEscrowParams = {
  escrow: Address;
  /** The creator or the recipient, whichever `cancelMode` allows. */
  signer: TransactionSigner;
  /** Receives the rent of the escrow's token account. Defaults to the creator. */
  rentReceiver?: Address;
  /** Pays the rent of the creator's and the recipient's token accounts. Defaults to `signer`. */
  payer?: TransactionSigner;
};

export type CloseVestingEscrowParams = {
  escrow: Address;
  creator: TransactionSigner;
  /** Pays the rent of the creator's token account. Defaults to `creator`. */
  payer?: TransactionSigner;
};

export type UpdateVestingEscrowRecipientParams = {
  escrow: Address;
  /** The creator or the recipient, whichever `updateRecipientMode` allows. */
  signer: TransactionSigner;
  newRecipient: Address;
  /** Replaces the email in the escrow's metadata, which has to exist. */
  newRecipientEmail?: string;
};

export type CreateVestingEscrowMetadataParams = {
  escrow: Address;
  creator: TransactionSigner;
  /** Defaults to `creator`. */
  payer?: TransactionSigner;
  name: string;
  description: string;
  creatorEmail: string;
  recipientEmail: string;
};

export type CreateRootEscrowParams = {
  /** A new keypair, which the address of the root escrow is derived from. */
  base: TransactionSigner;
  payer: TransactionSigner;
  /** The creator of every escrow opened from the root. Defaults to `payer`. */
  creator?: Address;
  tokenMint: Address;
  /** The most the root escrow can be funded with: the total of every lock in the tree. */
  maxClaimAmount: number | bigint;
  /** The number of locks in the tree. */
  maxEscrow: number | bigint;
  root: ReadonlyUint8Array;
  /** Part of the root escrow's address. Defaults to 0. */
  version?: number | bigint;
};

export type FundRootEscrowParams = {
  rootEscrow: Address;
  /** Owns the tokens. */
  payer: TransactionSigner;
  /** Defaults to everything that is not funded yet. */
  maxAmount?: number | bigint;
};

export type CreateVestingEscrowFromRootParams = VestingSchedule & {
  rootEscrow: Address;
  recipient: Address;
  payer: TransactionSigner;
  proof: readonly ReadonlyUint8Array[];
};

export type EscrowFilters = {
  creator?: Address;
  recipient?: Address;
  tokenMint?: Address;
};
