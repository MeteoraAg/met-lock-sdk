import {
  containsBytes,
  createSolanaRpcFromTransport,
  getBase58Encoder,
  getBase64Decoder,
  type Address,
  type EncodedAccount,
  type GetProgramAccountsMemcmpFilter,
  type Rpc,
  type SolanaRpcApi,
} from "@solana/kit";
import type { LiteSVM } from "litesvm";

type JsonRpcRequest = {
  id: string | number;
  method: string;
  params: [address: Address, config: { filters: MemcmpFilter[] }];
};

type MemcmpFilter = {
  memcmp: Pick<GetProgramAccountsMemcmpFilter["memcmp"], "offset" | "bytes">;
};

// Kit asks for base64 in every account read the SDK makes.
function encodeAccount(account: EncodedAccount) {
  return {
    lamports: account.lamports,
    owner: account.programAddress,
    data: [getBase64Decoder().decode(account.data), "base64"],
    executable: account.executable,
    rentEpoch: 0,
    space: account.data.length,
  };
}

function respond(svm: LiteSVM, { method, params }: JsonRpcRequest) {
  const [address, config] = params;
  switch (method) {
    case "getAccountInfo": {
      const account = svm.getAccount(address);
      return {
        context: { slot: Number(svm.getClock().slot) },
        value: account.exists ? encodeAccount(account) : null,
      };
    }
    case "getProgramAccounts":
      return svm
        .getProgramAccounts(address)
        .filter(({ data }) =>
          config.filters.every(({ memcmp }) =>
            containsBytes(
              data,
              getBase58Encoder().encode(memcmp.bytes),
              Number(memcmp.offset),
            ),
          ),
        )
        .map((account) => ({
          pubkey: account.address,
          account: encodeAccount(account),
        }));
    default:
      throw new Error(`The test RPC does not support ${method}`);
  }
}

/** A Kit RPC that answers from LiteSVM. The method of each request is appended to `requests`. */
export function createSvmRpc(
  svm: LiteSVM,
  requests: string[] = [],
): Rpc<SolanaRpcApi> {
  return createSolanaRpcFromTransport(
    async <TResponse>({ payload }: { payload: unknown }) => {
      const request = payload as JsonRpcRequest;
      requests.push(request.method);
      return {
        jsonrpc: "2.0",
        id: request.id,
        result: respond(svm, request),
      } as TResponse;
    },
  );
}
