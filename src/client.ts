import {
  containsBytes,
  fetchEncodedAccount,
  getBase58Decoder,
  getBase64Encoder,
  type Address,
  type Base58EncodedBytes,
  type Decoder,
  type GetProgramAccountsMemcmpFilter,
  type ReadonlyUint8Array,
} from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token-2022";
import { MAX_U64 } from "./constants";
import {
  getCancelVestingEscrowInstructionAsync,
  getClaimInstructionAsync,
  getClaimV2InstructionAsync,
  getCloseVestingEscrowInstructionAsync,
  getCreateRootEscrowInstructionAsync,
  getCreateVestingEscrowFromRootInstructionAsync,
  getCreateVestingEscrowInstructionAsync,
  getCreateVestingEscrowMetadataInstructionAsync,
  getCreateVestingEscrowV2InstructionAsync,
  getFundRootEscrowInstructionAsync,
  getRootEscrowDecoder,
  getUpdateVestingEscrowRecipientInstructionAsync,
  getVestingEscrowDecoder,
  getVestingEscrowMetadataDecoder,
  LOCKER_PROGRAM_ADDRESS,
  ROOT_ESCROW_DISCRIMINATOR,
  VESTING_ESCROW_DISCRIMINATOR,
  VESTING_ESCROW_METADATA_DISCRIMINATOR,
  type RootEscrow,
} from "./generated";
import {
  deriveBase,
  deriveEscrow,
  deriveEscrowMetadata,
  deriveRootEscrow,
} from "./helpers/pda";
import {
  findTokenAccount,
  fundingTokenAccount,
  getTokenProgram,
  receivingTokenAccount,
  type TokenAccount,
} from "./helpers/token";
import {
  fetchMintPrograms,
  getTransferHookAccounts,
  resolveTransferHookAccounts,
  withRemainingAccounts,
} from "./helpers/transferHook";
import { calculateTotalLockedVestingAmount } from "./helpers/vesting";
import type {
  CancelVestingEscrowParams,
  ClaimParams,
  CloseVestingEscrowParams,
  CreateRootEscrowParams,
  CreateVestingEscrowFromRootParams,
  CreateVestingEscrowMetadataParams,
  CreateVestingEscrowParams,
  Escrow,
  EscrowFilters,
  EscrowMetadata,
  FundRootEscrowParams,
  LockRpc,
  ProgramAccount,
  TxBuilder,
  UpdateVestingEscrowRecipientParams,
} from "./types";

// Offsets of the addresses in a vesting escrow, after its 8-byte discriminator.
const RECIPIENT_OFFSET = 8n;
const TOKEN_MINT_OFFSET = 40n;
const CREATOR_OFFSET = 72n;

export class LockClient {
  readonly rpc: LockRpc;

  constructor(rpc: LockRpc) {
    this.rpc = rpc;
  }

  /**
   * Creates a lock and deposits its full amount. SPL Token mints only;
   * `createVestingEscrowV2` also takes Token 2022 mints.
   */
  async createVestingEscrow(params: CreateVestingEscrowParams): TxBuilder {
    const { base, sender, payer, recipient, tokenMint, ...schedule } = params;
    const escrow = await deriveEscrow(base.address);
    const [senderToken, escrowToken] = await this.depositAccounts(
      params,
      escrow,
      TOKEN_PROGRAM_ADDRESS,
    );

    return {
      instructions: [
        ...senderToken.before,
        ...escrowToken.before,
        await getCreateVestingEscrowInstructionAsync({
          base,
          escrow,
          escrowToken: escrowToken.address,
          sender,
          senderToken: senderToken.address,
          recipient,
          params: schedule,
        }),
        ...senderToken.after,
      ],
    };
  }

  /**
   * Creates a lock and deposits its full amount. The sender also pays the
   * transfer fee of a mint that has one, so the escrow holds the whole amount.
   */
  async createVestingEscrowV2(params: CreateVestingEscrowParams): TxBuilder {
    const { base, sender, payer, recipient, tokenMint, ...schedule } = params;
    const [escrow, { tokenProgram, hookProgram }] = await Promise.all([
      deriveEscrow(base.address),
      fetchMintPrograms(this.rpc, tokenMint),
    ]);
    const [senderToken, escrowToken] = await this.depositAccounts(
      params,
      escrow,
      tokenProgram,
    );
    const { remainingAccountsInfo, remainingAccounts } =
      await resolveTransferHookAccounts(this.rpc, tokenMint, hookProgram, [
        {
          source: senderToken.address,
          destination: escrowToken.address,
          authority: sender.address,
          recipient: escrow,
        },
      ]);

    return {
      instructions: [
        ...senderToken.before,
        ...escrowToken.before,
        withRemainingAccounts(
          await getCreateVestingEscrowV2InstructionAsync({
            base,
            escrow,
            tokenMint,
            escrowToken: escrowToken.address,
            sender,
            senderToken: senderToken.address,
            recipient,
            tokenProgram,
            params: schedule,
            remainingAccountsInfo,
          }),
          remainingAccounts,
        ),
        ...senderToken.after,
      ],
    };
  }

  /**
   * Claims unlocked tokens. SPL Token mints only; `claimV2` also takes Token
   * 2022 mints.
   */
  async claim(params: ClaimParams): TxBuilder {
    const { escrow, recipient, maxAmount = MAX_U64 } = params;
    const { tokenMint } = await this.getEscrow(escrow);
    const [escrowToken, recipientToken] = await Promise.all([
      findTokenAccount(tokenMint, escrow, TOKEN_PROGRAM_ADDRESS),
      claimTokenAccount(params, tokenMint, TOKEN_PROGRAM_ADDRESS),
    ]);

    return {
      instructions: [
        ...recipientToken.before,
        await getClaimInstructionAsync({
          escrow,
          escrowToken,
          recipient,
          recipientToken: recipientToken.address,
          maxAmount,
        }),
        ...recipientToken.after,
      ],
    };
  }

  /** Claims unlocked tokens. Native SOL is unwrapped, unless `recipientToken` is passed. */
  async claimV2(params: ClaimParams): TxBuilder {
    const { escrow, recipient, maxAmount = MAX_U64 } = params;
    const { tokenMint, tokenProgramFlag } = await this.getEscrow(escrow);
    const tokenProgram = getTokenProgram(tokenProgramFlag);
    const [escrowToken, recipientToken] = await Promise.all([
      findTokenAccount(tokenMint, escrow, tokenProgram),
      claimTokenAccount(params, tokenMint, tokenProgram),
    ]);
    const { remainingAccountsInfo, remainingAccounts } =
      await getTransferHookAccounts(this.rpc, tokenMint, tokenProgram, [
        {
          source: escrowToken,
          destination: recipientToken.address,
          authority: escrow,
          recipient: params.recipientToken ? undefined : recipient.address,
        },
      ]);

    return {
      instructions: [
        ...recipientToken.before,
        withRemainingAccounts(
          await getClaimV2InstructionAsync({
            escrow,
            tokenMint,
            escrowToken,
            recipient,
            recipientToken: recipientToken.address,
            tokenProgram,
            maxAmount,
            remainingAccountsInfo,
          }),
          remainingAccounts,
        ),
        ...recipientToken.after,
      ],
    };
  }

  /**
   * Ends a lock. The recipient receives what is unlocked and not claimed yet,
   * and the creator receives the rest.
   */
  async cancelVestingEscrow(params: CancelVestingEscrowParams): TxBuilder {
    const { escrow, signer, payer = signer } = params;
    const { tokenMint, tokenProgramFlag, creator, recipient } =
      await this.getEscrow(escrow);
    const { rentReceiver = creator } = params;
    const tokenProgram = getTokenProgram(tokenProgramFlag);
    const tokenAccountOf = (owner: Address) =>
      receivingTokenAccount({
        mint: tokenMint,
        owner,
        tokenProgram,
        payer,
        signer,
      });
    const [escrowToken, creatorToken, recipientToken] = await Promise.all([
      findTokenAccount(tokenMint, escrow, tokenProgram),
      tokenAccountOf(creator),
      tokenAccountOf(recipient),
    ]);
    const { remainingAccountsInfo, remainingAccounts } =
      await getTransferHookAccounts(this.rpc, tokenMint, tokenProgram, [
        {
          source: escrowToken,
          destination: recipientToken.address,
          authority: escrow,
          recipient,
        },
        {
          source: escrowToken,
          destination: creatorToken.address,
          authority: escrow,
          recipient: creator,
        },
      ]);

    return {
      instructions: [
        ...creatorToken.before,
        ...recipientToken.before,
        withRemainingAccounts(
          await getCancelVestingEscrowInstructionAsync({
            escrow,
            tokenMint,
            escrowToken,
            creatorToken: creatorToken.address,
            recipientToken: recipientToken.address,
            rentReceiver,
            signer,
            tokenProgram,
            remainingAccountsInfo,
          }),
          remainingAccounts,
        ),
        // One of the two at most: a creator who is also the recipient has one account to close.
        ...(signer.address === creator ? creatorToken : recipientToken).after,
      ],
    };
  }

  /**
   * Closes a lock that is cancelled or fully claimed, with its metadata. The
   * creator receives the rent and any tokens left in the escrow.
   */
  async closeVestingEscrow(params: CloseVestingEscrowParams): TxBuilder {
    const { escrow, creator, payer = creator } = params;
    const { tokenMint, tokenProgramFlag, cancelledAt } =
      await this.getEscrow(escrow);
    const tokenProgram = getTokenProgram(tokenProgramFlag);
    const [escrowToken, creatorToken] = await Promise.all([
      findTokenAccount(tokenMint, escrow, tokenProgram),
      receivingTokenAccount({
        mint: tokenMint,
        owner: creator.address,
        tokenProgram,
        payer,
        signer: creator,
      }),
    ]);
    // Cancelling closed the escrow's token account, so there is no transfer left to resolve.
    const transfers =
      cancelledAt === 0n
        ? [
            {
              source: escrowToken,
              destination: creatorToken.address,
              authority: escrow,
              recipient: creator.address,
            },
          ]
        : [];
    const { remainingAccountsInfo, remainingAccounts } =
      await getTransferHookAccounts(
        this.rpc,
        tokenMint,
        tokenProgram,
        transfers,
      );

    return {
      instructions: [
        ...creatorToken.before,
        withRemainingAccounts(
          await getCloseVestingEscrowInstructionAsync({
            escrow,
            tokenMint,
            escrowToken,
            creatorToken: creatorToken.address,
            creator,
            tokenProgram,
            remainingAccountsInfo,
          }),
          remainingAccounts,
        ),
        ...creatorToken.after,
      ],
    };
  }

  async updateVestingEscrowRecipient(
    params: UpdateVestingEscrowRecipientParams,
  ): TxBuilder {
    const { escrow, signer, newRecipient, newRecipientEmail } = params;
    return {
      instructions: [
        await getUpdateVestingEscrowRecipientInstructionAsync({
          escrow,
          escrowMetadata:
            newRecipientEmail === undefined
              ? undefined
              : await deriveEscrowMetadata(escrow),
          signer,
          newRecipient,
          newRecipientEmail: newRecipientEmail ?? null,
        }),
      ],
    };
  }

  /** Attaches a name, a description and contact emails to a lock. They are public, and only the recipient's email can change later. */
  async createVestingEscrowMetadata(
    params: CreateVestingEscrowMetadataParams,
  ): TxBuilder {
    const { escrow, creator, payer = creator, ...metadata } = params;
    return {
      instructions: [
        await getCreateVestingEscrowMetadataInstructionAsync({
          escrow,
          creator,
          payer,
          params: metadata,
        }),
      ],
    };
  }

  /**
   * Publishes the Merkle root of a batch of locks. `createRootEscrowTree`
   * builds the root and the two limits.
   */
  async createRootEscrow(params: CreateRootEscrowParams): TxBuilder {
    const {
      base,
      payer,
      creator = payer.address,
      tokenMint,
      maxClaimAmount,
      maxEscrow,
      root,
      version = 0,
    } = params;
    // The encoder would pad or cut any other length into a root without proofs.
    if (root.length !== 32) {
      throw new Error(`A Merkle root has 32 bytes, not ${root.length}`);
    }

    return {
      instructions: [
        await getCreateRootEscrowInstructionAsync({
          base,
          rootEscrow: await deriveRootEscrow(base.address, tokenMint, version),
          tokenMint,
          payer,
          creator,
          params: { maxClaimAmount, maxEscrow, version, root },
        }),
      ],
    };
  }

  /** Deposits the tokens of a batch, in one transaction or several. */
  async fundRootEscrow(params: FundRootEscrowParams): TxBuilder {
    const { rootEscrow, payer, maxAmount = MAX_U64 } = params;
    const { tokenMint, tokenProgramFlag, maxClaimAmount, totalFundedAmount } =
      await this.getRootEscrow(rootEscrow);
    const tokenProgram = getTokenProgram(tokenProgramFlag);
    const unfunded = maxClaimAmount - totalFundedAmount;
    const [payerToken, rootEscrowToken] = await Promise.all([
      fundingTokenAccount(this.rpc, {
        mint: tokenMint,
        owner: payer,
        tokenProgram,
        payer,
        amount: unfunded < maxAmount ? unfunded : BigInt(maxAmount),
      }),
      findTokenAccount(tokenMint, rootEscrow, tokenProgram),
    ]);
    const { remainingAccountsInfo, remainingAccounts } =
      await getTransferHookAccounts(this.rpc, tokenMint, tokenProgram, [
        {
          source: payerToken.address,
          destination: rootEscrowToken,
          authority: payer.address,
          recipient: rootEscrow,
        },
      ]);

    return {
      instructions: [
        ...payerToken.before,
        withRemainingAccounts(
          await getFundRootEscrowInstructionAsync({
            rootEscrow,
            tokenMint,
            rootEscrowToken,
            payer,
            payerToken: payerToken.address,
            tokenProgram,
            maxAmount,
            remainingAccountsInfo,
          }),
          remainingAccounts,
        ),
        ...payerToken.after,
      ],
    };
  }

  /**
   * Opens one lock of a batch with its Merkle proof. Anyone can pay for it, and
   * the schedule has to be the one in the tree.
   */
  async createVestingEscrowFromRoot(
    params: CreateVestingEscrowFromRootParams,
  ): TxBuilder {
    const { rootEscrow, recipient, payer, proof, ...schedule } = params;
    const [{ tokenMint, tokenProgramFlag }, base] = await Promise.all([
      this.getRootEscrow(rootEscrow),
      deriveBase(rootEscrow, recipient),
    ]);
    const tokenProgram = getTokenProgram(tokenProgramFlag);
    const escrow = await deriveEscrow(base);
    const [rootEscrowToken, escrowToken] = await Promise.all([
      findTokenAccount(tokenMint, rootEscrow, tokenProgram),
      findTokenAccount(tokenMint, escrow, tokenProgram),
    ]);
    const { remainingAccountsInfo, remainingAccounts } =
      await getTransferHookAccounts(this.rpc, tokenMint, tokenProgram, [
        {
          source: rootEscrowToken,
          destination: escrowToken,
          authority: rootEscrow,
          recipient: escrow,
        },
      ]);

    return {
      instructions: [
        withRemainingAccounts(
          await getCreateVestingEscrowFromRootInstructionAsync({
            rootEscrow,
            base,
            escrow,
            escrowToken,
            rootEscrowToken,
            tokenMint,
            payer,
            recipient,
            tokenProgram,
            params: schedule,
            proof: [...proof],
            remainingAccountsInfo,
          }),
          remainingAccounts,
        ),
      ],
    };
  }

  /** @throws if there is no vesting escrow at the address. */
  async getEscrow(escrow: Address): Promise<Escrow> {
    const account = await this.fetchLockerAccount(
      escrow,
      VESTING_ESCROW_DISCRIMINATOR,
      getVestingEscrowDecoder(),
    );
    if (!account) {
      throw new Error(`No vesting escrow at ${escrow}`);
    }
    return account;
  }

  /**
   * The locks that match every filter, read with `getProgramAccounts`. Without
   * a filter that is every lock of the program.
   */
  async getEscrows(
    filters: EscrowFilters = {},
  ): Promise<ProgramAccount<Escrow>[]> {
    const { recipient, tokenMint, creator } = filters;
    const accounts = await this.rpc
      .getProgramAccounts(LOCKER_PROGRAM_ADDRESS, {
        encoding: "base64",
        filters: [
          bytesFilter(
            0n,
            getBase58Decoder().decode(VESTING_ESCROW_DISCRIMINATOR),
          ),
          ...(recipient ? [bytesFilter(RECIPIENT_OFFSET, recipient)] : []),
          ...(tokenMint ? [bytesFilter(TOKEN_MINT_OFFSET, tokenMint)] : []),
          ...(creator ? [bytesFilter(CREATOR_OFFSET, creator)] : []),
        ],
      })
      .send();
    return accounts.map(({ pubkey, account }) => ({
      publicKey: pubkey,
      account: getVestingEscrowDecoder().decode(
        getBase64Encoder().encode(account.data[0]),
      ),
    }));
  }

  /** The metadata of a lock, or `null` when its creator attached none. */
  async getEscrowMetadata(escrow: Address): Promise<EscrowMetadata | null> {
    return this.fetchLockerAccount(
      await deriveEscrowMetadata(escrow),
      VESTING_ESCROW_METADATA_DISCRIMINATOR,
      getVestingEscrowMetadataDecoder(),
    );
  }

  /** @throws if there is no root escrow at the address. */
  async getRootEscrow(rootEscrow: Address): Promise<RootEscrow> {
    const account = await this.fetchLockerAccount(
      rootEscrow,
      ROOT_ESCROW_DISCRIMINATOR,
      getRootEscrowDecoder(),
    );
    if (!account) {
      throw new Error(`No root escrow at ${rootEscrow}`);
    }
    return account;
  }

  private depositAccounts(
    params: CreateVestingEscrowParams,
    escrow: Address,
    tokenProgram: Address,
  ): Promise<[senderToken: TokenAccount, escrowToken: TokenAccount]> {
    const { sender, payer = sender, tokenMint: mint } = params;
    return Promise.all([
      fundingTokenAccount(this.rpc, {
        mint,
        owner: sender,
        tokenProgram,
        payer,
        amount: calculateTotalLockedVestingAmount(
          params.cliffUnlockAmount,
          params.amountPerPeriod,
          params.numberOfPeriod,
        ),
      }),
      receivingTokenAccount({ mint, owner: escrow, tokenProgram, payer }),
    ]);
  }

  private async fetchLockerAccount<T>(
    address: Address,
    discriminator: ReadonlyUint8Array,
    decoder: Decoder<T>,
  ): Promise<T | null> {
    const account = await fetchEncodedAccount(this.rpc, address);
    return account.exists &&
      account.programAddress === LOCKER_PROGRAM_ADDRESS &&
      containsBytes(account.data, discriminator, 0)
      ? decoder.decode(account.data)
      : null;
  }
}

async function claimTokenAccount(
  params: ClaimParams,
  mint: Address,
  tokenProgram: Address,
): Promise<TokenAccount> {
  const { recipient, recipientToken, payer = recipient } = params;
  return recipientToken
    ? { address: recipientToken, before: [], after: [] }
    : receivingTokenAccount({
        mint,
        owner: recipient.address,
        tokenProgram,
        payer,
        signer: recipient,
      });
}

function bytesFilter(
  offset: bigint,
  bytes: string,
): GetProgramAccountsMemcmpFilter {
  return {
    memcmp: { offset, bytes: bytes as Base58EncodedBytes, encoding: "base58" },
  };
}
