# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## @meteora-ag/met-lock-sdk [2.0.1]

### Fixed

- The builders and `getTransferHookAccounts` work for a mint whose transfer hook has no list of extra accounts when the address of that list holds lamports. They threw `Invalid transfer hook validation account`.
- The example for `isLockerError` in `docs.md` matches a transaction that fails in preflight. Kit reports the program's error as the `cause` of the preflight error, so the earlier example rethrew it. Code that copied it has to pass `error.cause` for a preflight failure.

## @meteora-ag/met-lock-sdk [2.0.0]

### Added

- `LockClient` covers every instruction of the program. New are `cancelVestingEscrow`, `closeVestingEscrow`, `updateVestingEscrowRecipient`, `createVestingEscrow` and `claim` for SPL Token mints, and `createRootEscrow`, `fundRootEscrow` and `createVestingEscrowFromRoot` for batches of locks.
- Added `createRootEscrowTree`, which builds the Merkle root, the proofs and the limits of a root escrow from a list of locks. It rejects a list with a lock that could never be opened, and one that adds up to 0 or more than a u64.
- Added the readers `getEscrows`, which filters locks by creator, recipient and mint, and `getEscrowMetadata`.
- Added `getUnlockedAmount` and `getClaimableAmount`, and `getTransferHookAccounts` for callers that build their own instructions.
- Added a client generated from the IDL with Codama, exported next to `LockClient`. For each instruction of the program it has a builder and a parser (`get<Name>Instruction`, `parse<Name>Instruction`), for each account a decoder and fetchers (`decode<Name>`, `fetch<Name>`, `fetchAll<Name>`), and for each event a decoder (`get<Name>EventDecoder`), with the program's errors as `LOCKER_ERROR__<NAME>`.
- `claimV2` takes `recipientToken`, an existing token account to pay in place of the recipient's associated token account.

### Changed

- **Breaking:** The SDK is built on `@solana/kit`, which is a peer dependency. Every function that took or returned a type of `@solana/web3.js`, `@coral-xyz/anchor` or `bn.js` has a new signature.
- **Breaking:** `new LockClient(rpc)` takes a Kit RPC in place of a `Connection` and a commitment. Reads use the default commitment of the RPC.
- **Breaking:** The builders return `{ instructions }`, the Kit instructions of one transaction, in place of a `Transaction`. The caller sets the fee payer and the lifetime, signs and sends.
- **Breaking:** A builder parameter whose account signs is a `TransactionSigner`, which the builder attaches to its instructions. Every other key is an `Address`.
- **Breaking:** Keys are an `Address` in place of a `PublicKey`, and 64-bit integers are a `bigint` in place of a `BN`.
- **Breaking:** The `derive*` functions are async.
- **Breaking:** `createVestingEscrowV2` reads the token program from the mint and no longer takes `tokenProgram` or `isSenderMultiSig`. The `payer` parameter pays for the token accounts when the sender should not.
- **Breaking:** Renamed `LOCK_PROGRAM_ID` to `LOCKER_PROGRAM_ADDRESS`.
- The builders wrap native SOL for a deposit, and `claimV2` pays the recipient in SOL. Earlier releases took the deposit from a wrapped SOL account and paid into one. Pass `recipientToken` to receive wrapped SOL.
- `payer` defaults to the signer of the instruction, and `maxAmount` of `claimV2` to everything that is unlocked.
- Synced the IDL to the 0.5.0 program on mainnet. `base` of `create_vesting_escrow_from_root` is writable.
- The package has type declarations for both ESM and CommonJS, and includes `docs.md`, `CHANGELOG.md` and the MIT license.

### Removed

- **Breaking:** Removed `createLockProgram`, the `LockProgram` type and the `program` property of the client. The client has `rpc`.
- **Breaking:** Removed `getAccountData`, `encodeU64`, `getOrCreateATAInstruction`, `wrapSOLInstruction`, `unwrapSOLInstruction`, `TokenExtensionUtil`, `RemainingAccountsBuilder`, `MEMO_PROGRAM_ID`, the PDA seed constants, the enum `RemainingAccountsType` and the types `EscrowWithMetadata`, `OptionRemainingAccountsInfoData`, `RemainingAccountsAnchorType`, `RemainingAccountsInfoData` and `RemainingAccountsSliceData`.
- Removed the dependencies `@solana/web3.js`, `@coral-xyz/anchor`, `@solana/spl-token`, `bn.js` and `decimal.js`, and the peer dependency `typescript`.

## @meteora-ag/met-lock-sdk [1.0.1]

### Added

- `createVestingEscrowV2` takes `isSenderMultiSig`, which allows a program-owned sender such as a multisig vault.

## @meteora-ag/met-lock-sdk [1.0.0]

### Added

- `LockClient` with `createVestingEscrowV2`, `claimV2`, `createVestingEscrowMetadata`, `getEscrow` and `getRootEscrow`.
- Address, token and transfer hook helpers.
