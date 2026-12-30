import { checkReceipt } from "./studio-receipt-fixture.mjs";
for (const undo of [false, true]) await checkReceipt({ undo, reopen: true });
