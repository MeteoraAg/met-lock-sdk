import {
  getAddressEncoder,
  getProgramDerivedAddress,
  getU64Encoder,
  type Address,
} from "@solana/kit";
import {
  findBasePda,
  findEscrowMetadataPda,
  findEscrowPda,
  LOCKER_PROGRAM_ADDRESS,
} from "../generated";

export async function deriveEscrow(base: Address): Promise<Address> {
  const [escrow] = await findEscrowPda({ base });
  return escrow;
}

export async function deriveEscrowMetadata(escrow: Address): Promise<Address> {
  const [escrowMetadata] = await findEscrowMetadataPda({ escrow });
  return escrowMetadata;
}

export async function deriveRootEscrow(
  base: Address,
  tokenMint: Address,
  version: number | bigint = 0,
): Promise<Address> {
  const addressEncoder = getAddressEncoder();
  const [rootEscrow] = await getProgramDerivedAddress({
    programAddress: LOCKER_PROGRAM_ADDRESS,
    seeds: [
      "root_escrow",
      addressEncoder.encode(base),
      addressEncoder.encode(tokenMint),
      getU64Encoder().encode(version),
    ],
  });
  return rootEscrow;
}

/** The `base` of the escrow that `recipient` opens from a root escrow. */
export async function deriveBase(
  rootEscrow: Address,
  recipient: Address,
): Promise<Address> {
  const [base] = await findBasePda({ rootEscrow, recipient });
  return base;
}
