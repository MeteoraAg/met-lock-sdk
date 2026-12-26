import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  extractPdasVisitor,
  rootNodeFromAnchorWithoutDefaultVisitor,
} from "@codama/nodes-from-anchor";
import { renderVisitor } from "@codama/renderers-js";
import {
  createFromRoot,
  deduplicateIdenticalDefinedTypesVisitor,
  getCommonInstructionAccountDefaultRules,
  programIdValueNode,
  setFixedAccountSizesVisitor,
  setInstructionAccountDefaultValuesVisitor,
  transformU8ArraysToBytesVisitor,
  updateDefinedTypesVisitor,
} from "codama";

const root = fileURLToPath(new URL(".", import.meta.url));
const idl = JSON.parse(readFileSync(`${root}src/idl/idl.json`, "utf8"));

// The IDL derives the `escrow_token` of `claim` from the mint stored in the
// escrow. Codama would derive it from the address of the escrow instead, so the
// caller passes it.
const claim = idl.instructions.find(({ name }) => name === "claim");
delete claim.accounts.find(({ name }) => name === "escrow_token").pda;

const codama = createFromRoot(rootNodeFromAnchorWithoutDefaultVisitor(idl));
codama.update(extractPdasVisitor());
codama.update(deduplicateIdenticalDefinedTypesVisitor());
codama.update(setFixedAccountSizesVisitor());
codama.update(
  setInstructionAccountDefaultValuesVisitor([
    // Codama's common rules default `tokenProgram` to the SPL Token program.
    // Where the IDL does not fix that account it is the token program of the
    // mint, so the caller passes it.
    ...getCommonInstructionAccountDefaultRules().filter(
      (rule) => !rule.account.test("tokenProgram"),
    ),
    // `emit_cpi!` instructions take the program itself as their last account.
    { account: "program", defaultValue: programIdValueNode() },
  ]),
);
codama.update(transformU8ArraysToBytesVisitor());
// Named like the other argument structs, so `CreateVestingEscrowFromRootParams`
// is the parameter type of the SDK's builder.
codama.update(
  updateDefinedTypesVisitor({
    createVestingEscrowFromRootParams: {
      name: "createVestingEscrowFromRootParameters",
    },
  }),
);

await codama.accept(
  renderVisitor(root, {
    generatedFolder: "src/generated",
    kitImportStrategy: "rootOnly",
    syncPackageJson: false,
  }),
);
