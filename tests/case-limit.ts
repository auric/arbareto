// The time limits of test cases and of their waits. One rule: the limit of a case is larger than its work plus one full wait, so a wait that fails names its event before the case ends.
import { READ_DEADLINE_MS, RECONCILIATION_TARGET_MS } from "../src/contracts/limits";

// Contract §5: a read ends by its 30-second deadline, and its outcome follows within the 5-second reconciliation target.
export const RESPONSE_WAIT_MS = READ_DEADLINE_MS + RECONCILIATION_TARGET_MS;

// A wait that fails ends its case, so a case spends at most one full wait. `package.json` "test:contracts" holds the default value.
export const caseLimit = (workMs = 30_000): number => workMs + RESPONSE_WAIT_MS;
