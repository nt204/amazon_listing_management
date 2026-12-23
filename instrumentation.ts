export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    const { startMockupJobWorker } = await import("@/lib/mockup-job-worker");
    startMockupJobWorker();
    const { startInventorySheetSyncScheduler } = await import("@/lib/accounting/inventory-sheet-scheduler");
    startInventorySheetSyncScheduler();
    const { startSkuEvalReminderScheduler } = await import("@/lib/accounting/sku-eval-reminder");
    startSkuEvalReminderScheduler();
    const { startBaseCostResyncWorker } = await import("@/lib/accounting/base-cost-resync");
    startBaseCostResyncWorker();
    const { startManualBidPrewarm } = await import("@/lib/ppc/manual-bid-attribution");
    const { getDatabaseClient } = await import("@/lib/db");
    startManualBidPrewarm(getDatabaseClient);
    const { startAutoBidPrewarm } = await import("@/lib/ppc/auto-bid-prewarm");
    startAutoBidPrewarm();
    const { startAutoDecreaseScheduler } = await import("@/lib/ppc/auto-decrease");
    startAutoDecreaseScheduler();
    const { startKqkdPrewarm } = await import("@/lib/accounting/kqkd-db");
    startKqkdPrewarm();
    const { startH10AsinCrawlWorker } = await import("@/lib/ppc/h10-asin-crawl");
    startH10AsinCrawlWorker();
    const { startSearchVolumeResumeWorker } = await import("@/lib/ppc/search-volume");
    startSearchVolumeResumeWorker();
    const { startNicheH10BackfillWorker } = await import("@/lib/niche-research/h10-backfill");
    startNicheH10BackfillWorker();
    const { startGapScoutScheduler } = await import("@/lib/rnd/gap-store");
    startGapScoutScheduler();
  }
}
