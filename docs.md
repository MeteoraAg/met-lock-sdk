# Met Lock SDK: Function Documentation

## Table of Contents

- [Client](#client)
  - [LockClient](#lockclient)
  - [Sending a Transaction](#sending-a-transaction)
  - [Generated Client](#generated-client)

- [Lock Functions](#lock-functions)
  - [createVestingEscrowV2](#createvestingescrowv2)
  - [createVestingEscrow](#createvestingescrow)
  - [claimV2](#claimv2)
  - [claim](#claim)
  - [cancelVestingEscrow](#cancelvestingescrow)
  - [closeVestingEscrow](#closevestingescrow)
  - [updateVestingEscrowRecipient](#updatevestingescrowrecipient)
  - [createVestingEscrowMetadata](#createvestingescrowmetadata)

- [Batch Lock Functions](#batch-lock-functions)
  - [createRootEscrowTree](#createrootescrowtree)
  - [createRootEscrow](#createrootescrow)
  - [fundRootEscrow](#fundrootescrow)
  - [createVestingEscrowFromRoot](#createvestingescrowfromroot)

- [State Functions](#state-functions)
  - [getEscrow](#getescrow)
  - [getEscrows](#getescrows)
  - [getEscrowMetadata](#getescrowmetadata)
  - [getRootEscrow](#getrootescrow)

- [Helper Functions](#helper-functions)
  - [calculateTotalLockedVestingAmount](#calculatetotallockedvestingamount)
  - [getUnlockedAmount](#getunlockedamount)
  - [getClaimableAmount](#getclaimableamount)
  - [PDA Helpers](#pda-helpers)
  - [getTokenProgram](#gettokenprogram)
  - [getTransferHookAccounts](#gettransferhookaccounts)

- [Types and Constants](#types-and-constants)
  - [VestingSchedule](#vestingschedule)
  - [Enums](#enums)
  - [Constants](#constants)
  - [Errors](#errors)

## Client

### LockClient

Entry point. Builds instructions and reads accounts.

**Function**

```typescript
new LockClient(rpc: LockRpc)
```

**Parameters**

```typescript
rpc: LockRpc; // A Kit RPC with getAccountInfo and getProgramAccounts, such as createSolanaRpc(url)
```

**Returns**

```typescript
class LockClient {
  readonly rpc: LockRpc;
}
```

**Example**

```typescript
import { readFile } from "node:fs/promises";
import { createKeyPairSignerFromBytes, createSolanaRpc } from "@solana/kit";
import { LockClient } from "@meteora-ag/met-lock-sdk";

const rpc = createSolanaRpc("https://api.mainnet-beta.solana.com");
const client = new LockClient(rpc);

// Your wallet, from a Solana CLI keypair file.
const wallet = await createKeyPairSignerFromBytes(
  new Uint8Array(JSON.parse(await readFile("keypair.json", "utf8"))),
);
```

**Notes**

- Builders return `{ instructions }`: the Kit instructions of one transaction,
  in order, without a fee payer or a lifetime. See
  [Sending a Transaction](#sending-a-transaction).
- A builder parameter is a `TransactionSigner` when its account signs and an
  `Address` otherwise. The signers are attached to the instructions, so
  `signTransactionMessageWithSigners` signs with each of them. For a key that
  signs somewhere else, pass `createNoopSigner(address)`.
- Token accounts are associated token accounts unless a parameter says
  otherwise. Builders that pay tokens into a wallet's account create it when it
  is missing.
- For native SOL, pass `NATIVE_MINT` as the mint. A deposit wraps the shortfall
  from the owner's lamports and closes their wrapped SOL account after. A payout
  closes the wrapped SOL account of the wallet that signs, so it receives SOL.
- Builders and state functions read at the default commitment of `rpc`, which is
  `confirmed` for `createSolanaRpc`.
- The program address is `LOCKER_PROGRAM_ADDRESS`, the same on mainnet and
  devnet. `LockClient` does not take another one.

---

### Sending a Transaction

The SDK builds instructions and leaves the transaction to the caller. This
helper puts them in a transaction message, signs with the fee payer and with
every signer the instructions carry, and sends it. The examples in this
document use it as `send`.

```typescript
import {
  appendTransactionMessageInstructions,
  assertIsTransactionWithBlockhashLifetime,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";

const rpcSubscriptions = createSolanaRpcSubscriptions(
  "wss://api.mainnet-beta.solana.com",
);
const sendAndConfirm = sendAndConfirmTransactionFactory({
  rpc,
  rpcSubscriptions,
});

async function send(instructions: Instruction[], feePayer: TransactionSigner) {
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const transaction = await signTransactionMessageWithSigners(message);
  assertIsTransactionWithBlockhashLifetime(transaction);
  await sendAndConfirm(transaction, { commitment: "confirmed" });
}
```

The transaction version is the caller's choice: the builders return the same
instructions for every version, and the helper above sends them as version 0.

---

### Generated Client

The SDK exports a client generated from the IDL with
[Codama](https://github.com/codama-idl/codama). It covers every instruction,
account and event of the program.

| Export                                                                          | For each    | Example                                                        |
| ------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------- |
| `get<Name>Instruction(input, config?)`, `get<Name>InstructionAsync`             | Instruction | `getClaimV2InstructionAsync`                                   |
| `parse<Name>Instruction(instruction)`                                           | Instruction | `parseClaimV2Instruction`                                      |
| `fetch<Name>`, `fetchMaybe<Name>`, `fetchAll<Name>`, `fetchAllMaybe<Name>`      | Account     | `fetchAllVestingEscrow(rpc, addresses)`                        |
| `decode<Name>`, `get<Name>Decoder()`, `get<Name>Size()`, `<NAME>_DISCRIMINATOR` | Account     | `decodeVestingEscrow(encodedAccount)`                          |
| `get<Name>EventDecoder()`, `parse<Name>Event(data)`                             | Event       | `getEventClaimEventDecoder()`                                  |
| `find<Name>Pda(seeds)`                                                          | PDA         | `findEscrowPda({ base })`                                      |
| `LOCKER_ERROR__<NAME>`, `getLockerErrorMessage(code)`, `isLockerError(...)`     | Error       | `LOCKER_ERROR__AMOUNT_IS_ZERO`                                 |
| `identifyLockerInstruction`, `identifyLockerAccount`, `identifyLockerEvent`     | Program     | `identifyLockerInstruction(instruction)`                       |
| `lockerProgram()`                                                               | Program     | A plugin for a Kit client built with `createClient().use(...)` |

**Example**

```typescript
import { address } from "@solana/kit";
import {
  fetchAllVestingEscrow,
  getClaimInstructionAsync,
  identifyLockerInstruction,
  LockerInstruction,
  parseClaimInstruction,
} from "@meteora-ag/met-lock-sdk";

const escrow = address("ESCROW_ADDRESS");
const escrowToken = address("ESCROW_TOKEN_ACCOUNT_ADDRESS");
const recipientToken = address("RECIPIENT_TOKEN_ACCOUNT_ADDRESS");

const escrows = await fetchAllVestingEscrow(rpc, [escrow]);

const instruction = await getClaimInstructionAsync({
  escrow,
  escrowToken,
  recipient: wallet,
  recipientToken,
  maxAmount: 1_000_000n,
});

if (identifyLockerInstruction(instruction) === LockerInstruction.Claim) {
  const { accounts, data } = parseClaimInstruction(instruction);
}
```

**Notes**

- A `get<Name>InstructionAsync` builder fills in the addresses it can derive,
  such as PDAs and some token accounts. A `get<Name>Instruction` builder is
  synchronous and takes every account that has no fixed address.
- `create_vesting_escrow` and `claim` have no mint account, so their builders
  take `escrowToken`: the escrow's associated token account.
- Generated builders read nothing and create no token accounts.
- `VestingEscrowMetadata` has a variable size, so it has no `get<Name>Size()`.
- Transfer hook accounts are not part of an input. See
  [getTransferHookAccounts](#gettransferhookaccounts).
- The generated `fetch` and `decode` functions do not check the account's owner
  or its discriminator. The `LockClient` state functions check both.
- The program emits events through event CPI, so an event is the data of an
  inner instruction: 8 bytes of Anchor's event tag, then the event's
  discriminator and fields. Decode it with
  `get<Name>EventDecoder().decode(data, 8)`.
- `claim` and `claim_v2` emit `EventClaim`. `EventClaimV3`,
  `EventCancelVestingEscrowV3` and `EventCloseClaimStatus` are in the generated
  client, but the program does not emit them.

---

## Lock Functions

Use `createVestingEscrowV2` and `claimV2`. They work with SPL Token and Token
2022 mints. `createVestingEscrow` and `claim` work with SPL Token mints only.

### createVestingEscrowV2

Creates a lock and deposits its full amount.

**Function**

```typescript
createVestingEscrowV2(params: CreateVestingEscrowParams): TxBuilder
```

**Parameters**

```typescript
type CreateVestingEscrowParams = VestingSchedule & {
  base: TransactionSigner; // New keypair that the escrow address is derived from; signer
  sender: TransactionSigner; // Owns the tokens, pays the escrow rent and becomes the creator; signer
  payer?: TransactionSigner; // Pays the rent of the token accounts; default sender
  recipient: Address; // Who can claim
  tokenMint: Address; // Mint to lock
};
```

See [VestingSchedule](#vestingschedule) for the schedule fields.

**Returns**

`{ instructions }`. Signers: `base`, `sender` and `payer`.

**Example**

```typescript
import { address, generateKeyPairSigner } from "@solana/kit";
import {
  CancelMode,
  deriveEscrow,
  UpdateRecipientMode,
} from "@meteora-ag/met-lock-sdk";

const base = await generateKeyPairSigner();
const tokenMint = address("TOKEN_MINT_ADDRESS");
const recipient = address("RECIPIENT_WALLET_ADDRESS");
const now = BigInt(Math.floor(Date.now() / 1000));

// 12,000,000 base units after a year, then 1,000,000 a month for 36 months.
const { instructions } = await client.createVestingEscrowV2({
  base,
  sender: wallet,
  recipient,
  tokenMint,
  vestingStartTime: now,
  cliffTime: now + 31_557_600n,
  frequency: 2_629_800n,
  cliffUnlockAmount: 12_000_000n,
  amountPerPeriod: 1_000_000n,
  numberOfPeriod: 36n,
  updateRecipientMode: UpdateRecipientMode.RECIPIENT_ONLY,
  cancelMode: CancelMode.CREATOR_ONLY,
});
await send(instructions, wallet);

const escrow = await deriveEscrow(base.address);
```

**Notes**

- The lock is at `deriveEscrow(base.address)`. `base` is not needed again.
- The escrow's token account is created in the same transaction.
- The sender's associated token account must hold the full amount, except for
  native SOL. For a mint with a transfer fee it must also hold the fee, and the
  escrow receives the full amount.
- Transfer hook accounts are resolved from the mint. See
  [getTransferHookAccounts](#gettransferhookaccounts) for the limit.
- Fails with `InvalidVestingStartTime` when `cliffTime` is before
  `vestingStartTime`, and with `FrequencyIsZero` when `frequency` is 0 and
  periods unlock tokens.
- Fails with `UnsupportedMint` for a Token 2022 mint with an extension the
  program does not accept.

---

### createVestingEscrow

Creates a lock of an SPL Token mint and deposits its full amount.

**Function**

```typescript
createVestingEscrow(params: CreateVestingEscrowParams): TxBuilder
```

**Parameters**

The same as [createVestingEscrowV2](#createvestingescrowv2).

**Returns**

`{ instructions }`. Signers: `base`, `sender` and `payer`.

**Example**

```typescript
import { address, generateKeyPairSigner } from "@solana/kit";
import { CancelMode, UpdateRecipientMode } from "@meteora-ag/met-lock-sdk";

const base = await generateKeyPairSigner();
const tokenMint = address("SPL_TOKEN_MINT_ADDRESS");
const recipient = address("RECIPIENT_WALLET_ADDRESS");
const unlockTime = BigInt(Math.floor(Date.now() / 1000)) + 31_557_600n;

// Everything unlocks on one date.
const { instructions } = await client.createVestingEscrow({
  base,
  sender: wallet,
  recipient,
  tokenMint,
  vestingStartTime: unlockTime,
  cliffTime: unlockTime,
  frequency: 0n,
  cliffUnlockAmount: 5_000_000n,
  amountPerPeriod: 0n,
  numberOfPeriod: 0n,
  updateRecipientMode: UpdateRecipientMode.NONE,
  cancelMode: CancelMode.NONE,
});
await send(instructions, wallet);
```

**Notes**

- SPL Token mints only. Use [createVestingEscrowV2](#createvestingescrowv2) for
  new code.
- Creates the same kind of escrow as `createVestingEscrowV2`, with the same
  token account and native SOL handling.

---

### claimV2

Claims unlocked tokens.

**Function**

```typescript
claimV2(params: ClaimParams): TxBuilder
```

**Parameters**

```typescript
type ClaimParams = {
  escrow: Address; // The lock
  recipient: TransactionSigner; // The lock's recipient; signer
  maxAmount?: number | bigint; // Most to claim; default everything that is unlocked
  recipientToken?: Address; // Existing token account to pay; default the recipient's associated token account
  payer?: TransactionSigner; // Pays the rent of the recipient's token account; default recipient
};
```

**Returns**

`{ instructions }`. Signers: `recipient` and `payer`.

**Example**

```typescript
import { address } from "@solana/kit";

const escrow = address("ESCROW_ADDRESS");
const { instructions } = await client.claimV2({
  escrow,
  recipient: wallet,
});
await send(instructions, wallet);
```

**Notes**

- Pays the smaller of `maxAmount` and the claimable amount. When nothing is
  claimable, the transaction succeeds and pays 0.
- For a mint with a transfer fee, the recipient receives the amount minus the
  fee.
- A `recipientToken` is used as is. It can belong to another wallet, is not
  created and is not unwrapped for native SOL. The escrow's own token account is
  rejected.
- Transfer hook accounts are resolved from the mint.
- Fails when `recipient` is not the lock's recipient, and after a cancellation,
  which closes the escrow's token account.
- Throws when there is no vesting escrow at `escrow`.

---

### claim

Claims unlocked tokens of an SPL Token lock.

**Function**

```typescript
claim(params: ClaimParams): TxBuilder
```

**Parameters**

The same as [claimV2](#claimv2).

**Returns**

`{ instructions }`. Signers: `recipient` and `payer`.

**Example**

```typescript
import { address } from "@solana/kit";

const escrow = address("ESCROW_ADDRESS");
const { instructions } = await client.claim({
  escrow,
  recipient: wallet,
  maxAmount: 1_000_000n,
});
await send(instructions, wallet);
```

**Notes**

- SPL Token mints only. Use [claimV2](#claimv2) for new code.
- Pays, creates the token account and unwraps native SOL as `claimV2` does.

---

### cancelVestingEscrow

Ends a lock. The recipient receives what is unlocked and not claimed, and the
creator receives the rest.

**Function**

```typescript
cancelVestingEscrow(params: CancelVestingEscrowParams): TxBuilder
```

**Parameters**

```typescript
type CancelVestingEscrowParams = {
  escrow: Address; // The lock
  signer: TransactionSigner; // Creator or recipient, as cancelMode allows; signer
  rentReceiver?: Address; // Receives the rent of the escrow's token account; default the creator
  payer?: TransactionSigner; // Pays the rent of the creator's and recipient's token accounts; default signer
};
```

**Returns**

`{ instructions }`. Signers: `signer` and `payer`.

**Example**

```typescript
import { address } from "@solana/kit";

const escrow = address("ESCROW_ADDRESS");
const { instructions } = await client.cancelVestingEscrow({
  escrow,
  signer: wallet,
});
await send(instructions, wallet);
```

**Notes**

- Creates the creator's and the recipient's associated token accounts when they
  are missing, even when one side receives 0.
- Closes the escrow's token account. The escrow account stays until
  [closeVestingEscrow](#closevestingescrow).
- For native SOL, only the signer's wrapped SOL account is closed. The other
  side receives wrapped SOL.
- Transfer hook accounts for both payouts are resolved from the mint.
- Fails with `NotPermitToDoThisAction` when `cancelMode` does not allow
  `signer`. A lock can be cancelled once.
- Throws when there is no vesting escrow at `escrow`.

---

### closeVestingEscrow

Closes a lock that is cancelled or fully claimed, with its metadata.

**Function**

```typescript
closeVestingEscrow(params: CloseVestingEscrowParams): TxBuilder
```

**Parameters**

```typescript
type CloseVestingEscrowParams = {
  escrow: Address; // The lock
  creator: TransactionSigner; // The lock's creator; signer
  payer?: TransactionSigner; // Pays the rent of the creator's token account; default creator
};
```

**Returns**

`{ instructions }`. Signers: `creator` and `payer`.

**Example**

```typescript
import { address } from "@solana/kit";

const escrow = address("ESCROW_ADDRESS");
const { instructions } = await client.closeVestingEscrow({
  escrow,
  creator: wallet,
});
await send(instructions, wallet);
```

**Notes**

- The creator receives the rent of the escrow, its metadata and its token
  account, even when another wallet paid it.
- Tokens left in the escrow's token account go to the creator's associated token
  account, which is created when it is missing.
- Fails with `ClaimingIsNotFinished` when the lock is not cancelled and not
  fully claimed.
- Throws when there is no vesting escrow at `escrow`.

---

### updateVestingEscrowRecipient

Moves a lock to a new recipient.

**Function**

```typescript
updateVestingEscrowRecipient(params: UpdateVestingEscrowRecipientParams): TxBuilder
```

**Parameters**

```typescript
type UpdateVestingEscrowRecipientParams = {
  escrow: Address; // The lock
  signer: TransactionSigner; // Creator or recipient, as updateRecipientMode allows; signer
  newRecipient: Address; // Does not sign
  newRecipientEmail?: string; // Replaces the email in the metadata; default unchanged
};
```

**Returns**

`{ instructions }`. Signer: `signer`.

**Example**

```typescript
import { address } from "@solana/kit";

const escrow = address("ESCROW_ADDRESS");
const newRecipient = address("NEW_RECIPIENT_WALLET_ADDRESS");
const { instructions } = await client.updateVestingEscrowRecipient({
  escrow,
  signer: wallet,
  newRecipient,
});
await send(instructions, wallet);
```

**Notes**

- The new recipient takes over everything that is not claimed, including tokens
  that are already unlocked.
- `newRecipientEmail` needs the lock to have metadata, and fails with Anchor's
  `AccountNotInitialized` (3012) otherwise. `signer` pays the extra rent of a
  longer email.
- Fails with `NotPermitToDoThisAction` when `updateRecipientMode` does not allow
  `signer`, and with `AlreadyCancelled` after a cancellation.

---

### createVestingEscrowMetadata

Attaches a name, a description and contact emails to a lock.

**Function**

```typescript
createVestingEscrowMetadata(params: CreateVestingEscrowMetadataParams): TxBuilder
```

**Parameters**

```typescript
type CreateVestingEscrowMetadataParams = {
  escrow: Address; // The lock
  creator: TransactionSigner; // The lock's creator; signer
  payer?: TransactionSigner; // Pays the rent; default creator
  name: string; // Name of the lock
  description: string; // Description of the lock
  creatorEmail: string; // Can be empty
  recipientEmail: string; // Can be empty
};
```

**Returns**

`{ instructions }`. Signers: `creator` and `payer`.

**Example**

```typescript
import { address } from "@solana/kit";

const escrow = address("ESCROW_ADDRESS");
const { instructions } = await client.createVestingEscrowMetadata({
  escrow,
  creator: wallet,
  name: "Team allocation",
  description: "Four year vesting with a one year cliff",
  creatorEmail: "",
  recipientEmail: "",
});
await send(instructions, wallet);
```

**Notes**

- All fields are public on-chain.
- A lock can get metadata once. Only `recipientEmail` can change later, through
  [updateVestingEscrowRecipient](#updatevestingescrowrecipient).
- Longer text costs more rent and has to fit in the transaction.

---

## Batch Lock Functions

A root escrow holds the tokens of many locks. It stores the Merkle root of the
planned locks, and each lock is opened later with its proof.

1. Build the tree with `createRootEscrowTree`.
2. Publish the root with `createRootEscrow`.
3. Deposit the total with `fundRootEscrow`.
4. Open each lock with `createVestingEscrowFromRoot`. It is then claimed,
   cancelled and closed like any other lock.

Mints with a transfer fee are not accepted.

### createRootEscrowTree

Builds the Merkle root, the proofs and the two limits of a root escrow.

**Function**

```typescript
createRootEscrowTree(locks: readonly RootEscrowLock[]): Promise<RootEscrowTree>
```

**Parameters**

```typescript
type RootEscrowLock = VestingSchedule & { recipient: Address };
```

**Returns**

```typescript
type RootEscrowTree = {
  root: ReadonlyUint8Array; // Pass to createRootEscrow
  maxClaimAmount: bigint; // Total of every lock
  maxEscrow: bigint; // Number of locks
  proofs: ReadonlyUint8Array[][]; // The proof of each lock, in the order of the locks
};
```

**Example**

```typescript
import { address } from "@solana/kit";
import {
  CancelMode,
  createRootEscrowTree,
  UpdateRecipientMode,
} from "@meteora-ag/met-lock-sdk";

const schedule = {
  vestingStartTime: 1_800_000_000n,
  cliffTime: 1_800_000_000n,
  frequency: 86_400n,
  cliffUnlockAmount: 0n,
  amountPerPeriod: 1_000_000n,
  numberOfPeriod: 365n,
  updateRecipientMode: UpdateRecipientMode.NONE,
  cancelMode: CancelMode.NONE,
};
const { root, maxClaimAmount, maxEscrow, proofs } = await createRootEscrowTree([
  { recipient: address("FIRST_RECIPIENT_WALLET_ADDRESS"), ...schedule },
  { recipient: address("SECOND_RECIPIENT_WALLET_ADDRESS"), ...schedule },
]);
```

**Notes**

- Reads nothing from the chain.
- Keep the list of locks. Opening a lock takes its exact schedule and its proof.
- Throws when `locks` is empty, names a recipient twice or has a schedule the
  program refuses, such as a `cliffTime` before `vestingStartTime`. Such a lock
  could never be opened, and its tokens would stay in the root escrow.
- Throws when the locks add up to 0 or to more than a `u64`.

---

### createRootEscrow

Publishes the Merkle root of a batch of locks.

**Function**

```typescript
createRootEscrow(params: CreateRootEscrowParams): TxBuilder
```

**Parameters**

```typescript
type CreateRootEscrowParams = {
  base: TransactionSigner; // New keypair that the root escrow address is derived from; signer
  payer: TransactionSigner; // Pays the rent; signer
  creator?: Address; // Creator of every escrow opened from the root; default payer
  tokenMint: Address; // Mint of every lock
  maxClaimAmount: number | bigint; // Most the root escrow can be funded with
  maxEscrow: number | bigint; // Number of locks in the tree
  root: ReadonlyUint8Array; // Merkle root
  version?: number | bigint; // Part of the root escrow address; default 0
};
```

**Returns**

`{ instructions }`. Signers: `base` and `payer`.

**Example**

```typescript
import { address, generateKeyPairSigner } from "@solana/kit";
import {
  CancelMode,
  createRootEscrowTree,
  deriveRootEscrow,
  UpdateRecipientMode,
} from "@meteora-ag/met-lock-sdk";

const tokenMint = address("TOKEN_MINT_ADDRESS");
const { root, maxClaimAmount, maxEscrow } = await createRootEscrowTree([
  {
    recipient: address("RECIPIENT_WALLET_ADDRESS"),
    vestingStartTime: 1_800_000_000n,
    cliffTime: 1_800_000_000n,
    frequency: 86_400n,
    cliffUnlockAmount: 0n,
    amountPerPeriod: 1_000_000n,
    numberOfPeriod: 365n,
    updateRecipientMode: UpdateRecipientMode.NONE,
    cancelMode: CancelMode.NONE,
  },
]);

const base = await generateKeyPairSigner();
const { instructions } = await client.createRootEscrow({
  base,
  payer: wallet,
  tokenMint,
  maxClaimAmount,
  maxEscrow,
  root,
});
await send(instructions, wallet);

const rootEscrow = await deriveRootEscrow(base.address, tokenMint);
```

**Notes**

- The root escrow is at `deriveRootEscrow(base.address, tokenMint, version)`.
- The root and the limits cannot be changed.
- Throws when `root` is not 32 bytes long.
- `creator` does not sign. It gets the creator permissions of every lock of the
  batch.
- Fails with `InvalidParams` when `maxClaimAmount` or `maxEscrow` is 0, and with
  `UnsupportedMint` for a mint with a transfer fee or an extension the program
  does not accept.

---

### fundRootEscrow

Deposits the tokens of a batch.

**Function**

```typescript
fundRootEscrow(params: FundRootEscrowParams): TxBuilder
```

**Parameters**

```typescript
type FundRootEscrowParams = {
  rootEscrow: Address; // The root escrow
  payer: TransactionSigner; // Owns the tokens and pays the rent; signer
  maxAmount?: number | bigint; // Most to deposit; default everything that is not funded yet
};
```

**Returns**

`{ instructions }`. Signer: `payer`.

**Example**

```typescript
import { address } from "@solana/kit";

const rootEscrow = address("ROOT_ESCROW_ADDRESS");
const { instructions } = await client.fundRootEscrow({
  rootEscrow,
  payer: wallet,
});
await send(instructions, wallet);
```

**Notes**

- Anyone can fund, in one deposit or several. The total stops at
  `maxClaimAmount`.
- A root escrow has no withdrawal. Tokens leave it only when a lock is opened.
- The tokens come from the payer's associated token account. The root escrow's
  token account is created when it is missing.
- Fails with `AmountIsZero` when the root escrow is fully funded or `maxAmount`
  is 0.
- Throws when there is no root escrow at `rootEscrow`.

---

### createVestingEscrowFromRoot

Opens one lock of a batch and funds it from the root escrow.

**Function**

```typescript
createVestingEscrowFromRoot(params: CreateVestingEscrowFromRootParams): TxBuilder
```

**Parameters**

```typescript
type CreateVestingEscrowFromRootParams = VestingSchedule & {
  rootEscrow: Address; // The root escrow
  recipient: Address; // The wallet in the tree; does not sign
  payer: TransactionSigner; // Pays the rent; signer
  proof: readonly ReadonlyUint8Array[]; // The proof of this lock
};
```

**Returns**

`{ instructions }`. Signer: `payer`.

**Example**

```typescript
import { address } from "@solana/kit";
import {
  CancelMode,
  createRootEscrowTree,
  UpdateRecipientMode,
} from "@meteora-ag/met-lock-sdk";

// The same list the root was built from.
const locks = [
  {
    recipient: address("RECIPIENT_WALLET_ADDRESS"),
    vestingStartTime: 1_800_000_000n,
    cliffTime: 1_800_000_000n,
    frequency: 86_400n,
    cliffUnlockAmount: 0n,
    amountPerPeriod: 1_000_000n,
    numberOfPeriod: 365n,
    updateRecipientMode: UpdateRecipientMode.NONE,
    cancelMode: CancelMode.NONE,
  },
];
const { proofs } = await createRootEscrowTree(locks);

const rootEscrow = address("ROOT_ESCROW_ADDRESS");
const { instructions } = await client.createVestingEscrowFromRoot({
  rootEscrow,
  payer: wallet,
  proof: proofs[0],
  ...locks[0],
});
await send(instructions, wallet);
```

**Notes**

- Anyone with the proof can send it. The lock goes to `recipient`, and its
  creator is the root escrow's creator.
- The escrow's address is
  `deriveEscrow(await deriveBase(rootEscrow, recipient))`.
- Every schedule field has to match the tree, otherwise it fails with
  `InvalidMerkleProof`.
- Fails when this recipient already opened a lock from the root escrow, and when
  the root escrow does not hold enough tokens.
- Each level of the tree adds 32 bytes to the transaction.
- Throws when there is no root escrow at `rootEscrow`.

---

## State Functions

### getEscrow

Reads a lock.

**Function**

```typescript
getEscrow(escrow: Address): Promise<Escrow>
```

**Parameters**

```typescript
escrow: Address; // Vesting escrow address
```

**Returns**

```typescript
type Escrow = VestingEscrow; // The generated account type
```

**Example**

```typescript
import { address } from "@solana/kit";

const escrow = address("ESCROW_ADDRESS");
const { recipient, tokenMint, totalClaimedAmount } =
  await client.getEscrow(escrow);
```

**Notes**

- Throws when there is no vesting escrow at the address, such as after it is
  closed.

---

### getEscrows

Lists locks with `getProgramAccounts`.

**Function**

```typescript
getEscrows(filters: EscrowFilters = {}): Promise<ProgramAccount<Escrow>[]>
```

**Parameters**

```typescript
type EscrowFilters = {
  creator?: Address; // Locks this wallet created
  recipient?: Address; // Locks this wallet can claim from
  tokenMint?: Address; // Locks of this mint
};
```

**Returns**

```typescript
type ProgramAccount<T> = { publicKey: Address; account: T };
```

**Example**

```typescript
const escrows = await client.getEscrows({ recipient: wallet.address });
for (const { publicKey, account } of escrows) {
  console.log(publicKey, account.tokenMint, account.totalClaimedAmount);
}
```

**Notes**

- A lock has to match every filter. Without a filter the result is every lock of
  the program.
- Includes cancelled and fully claimed locks that are not closed.
- Some RPC providers limit or disable `getProgramAccounts`.

---

### getEscrowMetadata

Reads the metadata of a lock.

**Function**

```typescript
getEscrowMetadata(escrow: Address): Promise<EscrowMetadata | null>
```

**Parameters**

```typescript
escrow: Address; // Vesting escrow address, not the metadata address
```

**Returns**

```typescript
type EscrowMetadata = VestingEscrowMetadata; // The generated account type
```

**Example**

```typescript
import { address } from "@solana/kit";

const escrow = address("ESCROW_ADDRESS");
const metadata = await client.getEscrowMetadata(escrow);
console.log(metadata?.name, metadata?.description);
```

**Notes**

- Returns `null` when the lock has no metadata.

---

### getRootEscrow

Reads a root escrow.

**Function**

```typescript
getRootEscrow(rootEscrow: Address): Promise<RootEscrow>
```

**Parameters**

```typescript
rootEscrow: Address; // Root escrow address
```

**Returns**

`RootEscrow`, the generated account type.

**Example**

```typescript
import { address } from "@solana/kit";

const rootEscrow = address("ROOT_ESCROW_ADDRESS");
const { maxClaimAmount, totalFundedAmount, totalEscrowCreated } =
  await client.getRootEscrow(rootEscrow);
```

**Notes**

- Throws when there is no root escrow at the address.

---

## Helper Functions

### calculateTotalLockedVestingAmount

The amount a schedule locks:
`cliffUnlockAmount + amountPerPeriod * numberOfPeriod`.

**Function**

```typescript
calculateTotalLockedVestingAmount(
  cliffUnlockAmount: number | bigint,
  amountPerPeriod: number | bigint,
  numberOfPeriod: number | bigint,
): bigint
```

**Parameters**

```typescript
cliffUnlockAmount: number | bigint; // Unlocks at the cliff
amountPerPeriod: number | bigint; // Unlocks each period
numberOfPeriod: number | bigint; // Periods after the cliff
```

**Returns**

The total in the token's smallest unit.

**Example**

```typescript
import { calculateTotalLockedVestingAmount } from "@meteora-ag/met-lock-sdk";

const total = calculateTotalLockedVestingAmount(12_000_000n, 1_000_000n, 36n);
// 48_000_000n
```

**Notes**

- The result does not include a transfer fee.

---

### getUnlockedAmount

The amount unlocked at a time, claimed or not.

**Function**

```typescript
getUnlockedAmount(
  escrow: Pick<
    VestingEscrow,
    | "cliffTime"
    | "frequency"
    | "cliffUnlockAmount"
    | "amountPerPeriod"
    | "numberOfPeriod"
  >,
  timestamp: number | bigint,
): bigint
```

**Parameters**

```typescript
escrow: Pick<VestingEscrow, ...>; // A lock, or the schedule fields of one
timestamp: number | bigint; // Unix time in seconds
```

**Returns**

The unlocked amount in the token's smallest unit.

**Example**

```typescript
import { getUnlockedAmount } from "@meteora-ag/met-lock-sdk";

const unlocked = getUnlockedAmount(
  {
    cliffTime: 1_800_000_000n,
    frequency: 86_400n,
    cliffUnlockAmount: 0n,
    amountPerPeriod: 1_000_000n,
    numberOfPeriod: 365n,
  },
  1_800_172_800n,
);
// 2_000_000n
```

**Notes**

- Does not look at `cancelledAt`.

---

### getClaimableAmount

The amount the recipient can claim at a time.

**Function**

```typescript
getClaimableAmount(escrow: VestingEscrow, timestamp: number | bigint): bigint
```

**Parameters**

```typescript
escrow: VestingEscrow; // From getEscrow
timestamp: number | bigint; // Unix time in seconds
```

**Returns**

The unlocked amount minus `totalClaimedAmount`. A cancelled lock returns 0, and
so does a `timestamp` at which less was unlocked than is claimed by now.

**Example**

```typescript
import { address } from "@solana/kit";
import { getClaimableAmount } from "@meteora-ag/met-lock-sdk";

const escrow = address("ESCROW_ADDRESS");
const claimable = getClaimableAmount(
  await client.getEscrow(escrow),
  Math.floor(Date.now() / 1000),
);
```

**Notes**

- The program uses the cluster clock, which can differ from your clock by a few
  seconds.
- The result is before any transfer fee.

---

### PDA Helpers

Derive the addresses of the program's accounts.

**Function**

```typescript
deriveEscrow(base: Address): Promise<Address>
deriveEscrowMetadata(escrow: Address): Promise<Address>
deriveRootEscrow(
  base: Address,
  tokenMint: Address,
  version: number | bigint = 0,
): Promise<Address>
deriveBase(rootEscrow: Address, recipient: Address): Promise<Address>
```

**Parameters**

```typescript
base: Address; // The keypair address used at creation, or the result of deriveBase
escrow: Address; // Vesting escrow
tokenMint: Address; // Mint of the root escrow
version: number | bigint; // Version of the root escrow; default 0
rootEscrow: Address; // Root escrow
recipient: Address; // Recipient of a batch lock
```

**Returns**

The derived address.

**Example**

```typescript
import { address } from "@solana/kit";
import {
  deriveBase,
  deriveEscrow,
  deriveEscrowMetadata,
  deriveRootEscrow,
} from "@meteora-ag/met-lock-sdk";

const base = address("BASE_ADDRESS");
const tokenMint = address("TOKEN_MINT_ADDRESS");
const escrow = await deriveEscrow(base);
const metadata = await deriveEscrowMetadata(escrow);

// The lock that this wallet opens from a root escrow.
const rootEscrow = await deriveRootEscrow(base, tokenMint);
const batchEscrow = await deriveEscrow(
  await deriveBase(rootEscrow, wallet.address),
);
```

---

### getTokenProgram

The token program address for a `tokenProgramFlag`.

**Function**

```typescript
getTokenProgram(tokenProgramFlag: TokenType): Address
```

**Parameters**

```typescript
tokenProgramFlag: TokenType; // tokenProgramFlag of a lock or a root escrow
```

**Returns**

The SPL Token or Token 2022 program address.

**Example**

```typescript
import { address } from "@solana/kit";
import { getTokenProgram } from "@meteora-ag/met-lock-sdk";

const escrow = address("ESCROW_ADDRESS");
const { tokenProgramFlag } = await client.getEscrow(escrow);
const tokenProgram = getTokenProgram(tokenProgramFlag);
```

---

### getTransferHookAccounts

The accounts a mint's transfer hook needs, in the form the program takes them.
The `LockClient` builders already add them. Use this with the
[Generated Client](#generated-client).

**Function**

```typescript
getTransferHookAccounts(
  rpc: LockRpc,
  mint: Address,
  tokenProgram: Address,
  transfers: readonly TokenTransfer[],
): Promise<TransferHookAccounts>
```

**Parameters**

```typescript
rpc: LockRpc; // Reads the mint and the hook's account list
mint: Address; // Token mint
tokenProgram: Address; // Token program of the mint
transfers: readonly TokenTransfer[]; // Every transfer the instruction makes

type TokenTransfer = {
  source: Address; // Token account that sends
  destination: Address; // Token account that receives
  authority: Address; // Authority of the source
  recipient?: Address; // Owner of destination, when the transaction may create that associated token account
};
```

**Returns**

```typescript
type TransferHookAccounts = {
  remainingAccountsInfo: RemainingAccountsInfo | null; // Instruction argument
  remainingAccounts: AccountMeta[]; // Append to the instruction's accounts
};
```

**Example**

Funds a root escrow from a token account that is not the payer's associated
token account.

```typescript
import { address } from "@solana/kit";
import { findAssociatedTokenPda } from "@solana-program/token-2022";
import {
  getFundRootEscrowInstructionAsync,
  getTokenProgram,
  getTransferHookAccounts,
} from "@meteora-ag/met-lock-sdk";

const rootEscrow = address("ROOT_ESCROW_ADDRESS");
const payerToken = address("PAYER_TOKEN_ACCOUNT_ADDRESS");
const { tokenMint, tokenProgramFlag } = await client.getRootEscrow(rootEscrow);
const tokenProgram = getTokenProgram(tokenProgramFlag);
const [rootEscrowToken] = await findAssociatedTokenPda({
  owner: rootEscrow,
  mint: tokenMint,
  tokenProgram,
});

const { remainingAccountsInfo, remainingAccounts } =
  await getTransferHookAccounts(rpc, tokenMint, tokenProgram, [
    {
      source: payerToken,
      destination: rootEscrowToken,
      authority: wallet.address,
      recipient: rootEscrow,
    },
  ]);
const instruction = await getFundRootEscrowInstructionAsync({
  rootEscrow,
  tokenMint,
  rootEscrowToken,
  payer: wallet,
  payerToken,
  tokenProgram,
  maxAmount: 1_000_000n,
  remainingAccountsInfo,
});
await send(
  [
    {
      ...instruction,
      accounts: [...instruction.accounts, ...remainingAccounts],
    },
  ],
  wallet,
);
```

**Notes**

- Returns `null` and no accounts for a mint without a transfer hook.
- An instruction with two transfers, such as a cancellation, takes one list for
  both. Pass both transfers in one call.
- The accounts are resolved for a transfer of 0, so a hook that derives an
  account from the amount is not supported.

---

## Types and Constants

### VestingSchedule

Times are Unix timestamps and durations are in seconds. Amounts are in the
token's smallest unit.

```typescript
type VestingSchedule = {
  vestingStartTime: number | bigint; // For display; cannot be later than cliffTime
  cliffTime: number | bigint; // When cliffUnlockAmount unlocks and the periods start
  frequency: number | bigint; // Length of a period; can be 0 only when nothing unlocks after the cliff
  cliffUnlockAmount: number | bigint; // Unlocks at the cliff
  amountPerPeriod: number | bigint; // Unlocks at the end of each period
  numberOfPeriod: number | bigint; // Periods after the cliff
  updateRecipientMode: UpdateRecipientMode; // Who can change the recipient
  cancelMode: CancelMode; // Who can cancel
};
```

Use `bigint` for amounts. A `number` above `Number.MAX_SAFE_INTEGER` loses
precision.

---

### Enums

| Enum                  | Values                                                                        |
| --------------------- | ----------------------------------------------------------------------------- |
| `UpdateRecipientMode` | `NONE` (0), `CREATOR_ONLY` (1), `RECIPIENT_ONLY` (2), `CREATOR_RECIPIENT` (3) |
| `CancelMode`          | `NONE` (0), `CREATOR_ONLY` (1), `RECIPIENT_ONLY` (2), `CREATOR_RECIPIENT` (3) |
| `TokenType`           | `SPL` (0), `Token2022` (1)                                                    |

---

### Constants

| Constant                 | Value                                         |
| ------------------------ | --------------------------------------------- |
| `LOCKER_PROGRAM_ADDRESS` | `LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn` |
| `NATIVE_MINT`            | The wrapped SOL mint                          |

---

### Errors

`LockClient` throws an `Error` when a builder or a state function finds no
vesting escrow or root escrow at an address. `createRootEscrowTree` throws an
`Error` for a list it cannot use, and `createRootEscrow` for a root that is not
32 bytes long. A failed transaction carries one of the program's error codes.

**Example**

```typescript
import {
  address,
  isSolanaError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
} from "@solana/kit";
import {
  isLockerError,
  LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED,
} from "@meteora-ag/met-lock-sdk";

const escrow = address("ESCROW_ADDRESS");
const { instructions } = await client.closeVestingEscrow({
  escrow,
  creator: wallet,
});
try {
  await send(instructions, wallet);
} catch (error) {
  // A transaction that fails in preflight has the program's error as its cause.
  const cause = isSolanaError(
    error,
    SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  )
    ? error.cause
    : error;
  if (
    isLockerError(
      cause,
      { instructions },
      LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED,
    )
  ) {
    console.log("Claim everything before closing the lock");
  } else {
    throw error;
  }
}
```

`isLockerError` finds the failed instruction by its index, so pass the
instructions in the order they were sent.

| Code | Constant                                           | Cause                                                        |
| ---- | -------------------------------------------------- | ------------------------------------------------------------ |
| 6000 | `LOCKER_ERROR__MATH_OVERFLOW`                      | Amounts or times do not fit in a `u64`                       |
| 6001 | `LOCKER_ERROR__FREQUENCY_IS_ZERO`                  | Periods unlock tokens but `frequency` is 0                   |
| 6002 | `LOCKER_ERROR__INVALID_ESCROW_TOKEN_ADDRESS`       | Wrong escrow token account on close                          |
| 6003 | `LOCKER_ERROR__INVALID_UPDATE_RECIPIENT_MODE`      | `updateRecipientMode` is above 3                             |
| 6004 | `LOCKER_ERROR__INVALID_CANCEL_MODE`                | `cancelMode` is above 3                                      |
| 6005 | `LOCKER_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION`       | The lock's mode does not allow this signer                   |
| 6006 | `LOCKER_ERROR__INVALID_RECIPIENT_TOKEN_ACCOUNT`    | A claim pays the escrow's own token account                  |
| 6007 | `LOCKER_ERROR__INVALID_CREATOR_TOKEN_ACCOUNT`      | The program does not raise it                                |
| 6008 | `LOCKER_ERROR__INVALID_ESCROW_METADATA`            | A new email without the lock's metadata                      |
| 6009 | `LOCKER_ERROR__INVALID_VESTING_START_TIME`         | `cliffTime` is before `vestingStartTime`                     |
| 6010 | `LOCKER_ERROR__ALREADY_CANCELLED`                  | The lock is cancelled                                        |
| 6011 | `LOCKER_ERROR__CANCELLED_AT_IS_ZERO`               | The cluster clock returned 0                                 |
| 6012 | `LOCKER_ERROR__INCORRECT_TOKEN_PROGRAM_ID`         | The mint is not an SPL Token or Token 2022 mint              |
| 6013 | `LOCKER_ERROR__TRANSFER_FEE_CALCULATION_FAILURE`   | The program does not raise it                                |
| 6014 | `LOCKER_ERROR__UNSUPPORTED_MINT`                   | Unsupported extension, or a transfer fee mint in a batch     |
| 6015 | `LOCKER_ERROR__INVALID_REMAINING_ACCOUNT_SLICE`    | Wrong type of remaining accounts                             |
| 6016 | `LOCKER_ERROR__INSUFFICIENT_REMAINING_ACCOUNTS`    | A slice is longer than the accounts passed                   |
| 6017 | `LOCKER_ERROR__DUPLICATED_REMAINING_ACCOUNT_TYPES` | Two slices have the same type                                |
| 6018 | `LOCKER_ERROR__NO_TRANSFER_HOOK_PROGRAM`           | Hook accounts are missing, or passed for a mint without hook |
| 6019 | `LOCKER_ERROR__CLAIMING_IS_NOT_FINISHED`           | Closing a lock that is not cancelled or fully claimed        |
| 6020 | `LOCKER_ERROR__INVALID_MERKLE_PROOF`               | The schedule, the recipient or the proof does not match      |
| 6021 | `LOCKER_ERROR__ESCROW_NOT_CANCELLED`               | The program does not raise it                                |
| 6022 | `LOCKER_ERROR__AMOUNT_IS_ZERO`                     | The root escrow is fully funded, or `maxAmount` is 0         |
| 6023 | `LOCKER_ERROR__INVALID_PARAMS`                     | `maxClaimAmount` or `maxEscrow` is 0                         |
