import { describe, expect, it } from "vitest";
import {
  CancelMode,
  createRootEscrowTree,
  LOCKER_ERROR__FREQUENCY_IS_ZERO,
  LOCKER_ERROR__INVALID_CANCEL_MODE,
  LOCKER_ERROR__INVALID_UPDATE_RECIPIENT_MODE,
  LOCKER_ERROR__INVALID_VESTING_START_TIME,
  UpdateRecipientMode,
  type VestingSchedule,
} from "../src";
import { MAX_U64 } from "../src/constants";
import {
  createLock,
  createLocks,
  createSplMint,
  END_TIME,
  expectError,
  mintTo,
  SCHEDULE,
  setup,
  TOTAL,
} from "./helpers";

describe("createRootEscrowTree", () => {
  it("rejects an empty list and a repeated recipient", async () => {
    const [lock] = await createLocks(1);
    await expect(createRootEscrowTree([])).rejects.toThrow("at least one lock");
    await expect(
      createRootEscrowTree([lock, { ...lock, cliffUnlockAmount: 1n }]),
    ).rejects.toThrow(`Recipient ${lock.recipient} has more than one lock`);
  });

  it.each<[Partial<VestingSchedule>, number, string]>([
    [
      { cliffTime: SCHEDULE.vestingStartTime, vestingStartTime: END_TIME },
      LOCKER_ERROR__INVALID_VESTING_START_TIME,
      "cliffTime is before",
    ],
    [{ frequency: 0n }, LOCKER_ERROR__FREQUENCY_IS_ZERO, "frequency is 0"],
    [
      { updateRecipientMode: 4 as UpdateRecipientMode },
      LOCKER_ERROR__INVALID_UPDATE_RECIPIENT_MODE,
      "updateRecipientMode",
    ],
    [
      { cancelMode: 4 as CancelMode },
      LOCKER_ERROR__INVALID_CANCEL_MODE,
      "cancelMode",
    ],
  ])(
    "rejects a schedule the program refuses: %o",
    async (change, code, text) => {
      const context = await setup();
      const { svm, creator } = context;
      const token = await createSplMint(svm, creator);
      await mintTo(svm, creator, token, creator.address, 100n * TOTAL);
      await expectError(createLock(context, token, change), code);

      const [lock] = await createLocks(1);
      await expect(
        createRootEscrowTree([{ ...lock, ...change }]),
      ).rejects.toThrow(text);
    },
  );

  it.each([
    { name: "0", amounts: [0n, 0n] },
    { name: "more than a u64", amounts: [MAX_U64, 1n] },
  ])("rejects locks that add up to $name", async ({ amounts }) => {
    const locks = await createLocks(amounts.length);
    await expect(
      createRootEscrowTree(
        locks.map((lock, index) => ({
          ...lock,
          cliffUnlockAmount: amounts[index],
          amountPerPeriod: 0n,
        })),
      ),
    ).rejects.toThrow("The locks add up to");
  });

  it("accepts locks that add up to the largest u64", async () => {
    const [first, second] = await createLocks(2);
    const tree = await createRootEscrowTree([
      { ...first, cliffUnlockAmount: MAX_U64 - 1n, amountPerPeriod: 0n },
      { ...second, cliffUnlockAmount: 1n, amountPerPeriod: 0n },
    ]);
    expect(tree.maxClaimAmount).toBe(MAX_U64);
  });
});
