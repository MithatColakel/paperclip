import { DELIVERY_QUEUES, notifyDeliveryWork } from "../delivery-work-notifications.js";

/**
 * Fork (finance): tell the finance pull queue that a source's deadline may have changed
 * (doc/business-finance.md §8.6). Call it inside the transaction, before the write that makes a
 * source eligible, moves its deadline earlier or cancels it. The worker's own writes do not call it.
 */
export async function notifyBusinessPullSchedule(tx: object): Promise<void> {
  await notifyDeliveryWork(tx, DELIVERY_QUEUES.businessFinancePulls);
}
