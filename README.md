# Met Lock SDK

TypeScript SDK for Met Lock (Meteora Lock), the token vesting program on Meteora.

Jupiter Lock is now Meteora Lock. The program address is the same, so the SDK also works with locks that were created on Jupiter Lock.

The function reference is in [docs.md](docs.md). Guides for Meteora's programs are at [docs.meteora.ag](https://docs.meteora.ag).

## Installation

```bash
pnpm add @meteora-ag/met-lock-sdk @solana/kit
# or
npm install @meteora-ag/met-lock-sdk @solana/kit
```

The SDK is built on [`@solana/kit`](https://github.com/anza-xyz/kit), a peer dependency. Releases up to 1.0.1 are built on `@solana/web3.js` 1.x. The changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Usage

```typescript
import { address, createSolanaRpc, generateKeyPairSigner } from "@solana/kit";
import {
  CancelMode,
  deriveEscrow,
  LockClient,
  UpdateRecipientMode,
} from "@meteora-ag/met-lock-sdk";

const rpc = createSolanaRpc("https://api.mainnet-beta.solana.com");
const client = new LockClient(rpc);

const base = await generateKeyPairSigner();
const cliffTime = Math.floor(Date.now() / 1000) + 30 * 86_400;

// 100 tokens after 30 days, then 10 a day for 90 days, for a mint with 6 decimals.
const { instructions } = await client.createVestingEscrowV2({
  base,
  sender,
  recipient: address("RECIPIENT_ADDRESS"),
  tokenMint: address("TOKEN_MINT_ADDRESS"),
  vestingStartTime: cliffTime,
  cliffTime,
  frequency: 86_400,
  cliffUnlockAmount: 100_000_000n,
  amountPerPeriod: 10_000_000n,
  numberOfPeriod: 90,
  updateRecipientMode: UpdateRecipientMode.NONE,
  cancelMode: CancelMode.NONE,
});
const escrow = await deriveEscrow(base.address);
```

`sender` is the `TransactionSigner` of the wallet that holds the tokens. The recipient claims what has unlocked with `claimV2`:

```typescript
const { instructions } = await client.claimV2({ escrow, recipient });
```

A builder takes a `TransactionSigner` for each account that signs and an `Address` for every other account, and returns `{ instructions }` with the signers attached. It creates missing token accounts, wraps and unwraps native SOL and adds the accounts of a Token 2022 transfer hook. [Sending a Transaction](docs.md#sending-a-transaction) shows how to sign and send the instructions.

## Program Address

Mainnet and devnet: `LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn`

## Development

```bash
pnpm install
pnpm test
```

The tests run on LiteSVM against the program as deployed on mainnet. After a change of [the IDL](src/idl/idl.json), `pnpm generate` rebuilds the client in `src/generated`.

## License

This SDK is released under the [MIT License](LICENSE). It does not cover the on-chain program.
