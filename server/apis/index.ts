/**
 * API Registry - Central export for all APIs.
 *
 * This file is the single source of truth for API definitions.
 * Add new APIs here to get full TypeScript support in the frontend.
 *
 * Usage:
 * 1. Import your API: `import MyApi from './MyApi/api.js';`
 * 2. Add it to the apis object below
 * 3. That's it! Types automatically flow to useApi via client/hooks/useApi.ts
 *
 * IMPORTANT: Use .js extension for imports (required for ESM compatibility)
 */

import StripeFreshness from './recon/stripe-freshness.js';
import StripeSummary from './recon/stripe-summary.js';
import StripeDetail from './recon/stripe-detail.js';
import CkoFreshness from './recon/cko-freshness.js';
import CkoSummary from './recon/cko-summary.js';
import CkoDetail from './recon/cko-detail.js';
import ColumnWalletSummary from './recon/column-wallet-summary.js';
import ColumnWalletDetail from './recon/column-wallet-detail.js';
import ColumnWalletDetailCount from './recon/column-wallet-detail-count.js';
import ColumnWalletVarianceAge from './recon/column-wallet-variance-age.js';
import LeadFboFundsMap from './recon/lead-fbo-funds-map.js';
import LeadFboLedgerLead from './recon/lead-fbo-ledger-lead.js';
import LeadFboWalletAnomalies from './recon/lead-fbo-wallet-anomalies.js';
import LeadReportedSummary from './recon/lead-reported-summary.js';
import LeadMovers from './recon/lead-movers.js';
import LeadStaleCdc from './recon/lead-stale-cdc.js';

const apis = {
  StripeFreshness,
  StripeSummary,
  StripeDetail,
  CkoFreshness,
  CkoSummary,
  CkoDetail,
  ColumnWalletSummary,
  ColumnWalletDetail,
  ColumnWalletDetailCount,
  ColumnWalletVarianceAge,
  LeadFboFundsMap,
  LeadFboLedgerLead,
  LeadFboWalletAnomalies,
  LeadReportedSummary,
  LeadMovers,
  LeadStaleCdc,
} as const;

export default apis;

/** Type for useApi inference - exported for client type-only imports */
export type ApiRegistry = typeof apis;
