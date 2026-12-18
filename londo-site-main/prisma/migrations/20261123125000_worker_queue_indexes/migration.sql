CREATE INDEX "shop_purchase_snapshot_idx"
  ON "economy_transactions" ((metadata->>'purchaseId'), created_at, id)
  WHERE reason = 'SHOP_PURCHASE';

CREATE INDEX "shop_pending_role_idx" ON "shop_purchases" (id)
  WHERE family = 'MEMPHIS' AND type = 'DISCORD_ROLE' AND status = 'PENDING_FULFILLMENT';

CREATE INDEX "giveaway_discord_work_idx" ON "giveaways" (id)
  WHERE discord_pending OR status = 'PUBLISHING';
