import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const SummarySchema = z.object({
  REPORT_CUT: z.string(),
  TOTAL_WALLETS: z.coerce.number(),
  MISSING_CDC: z.coerce.number(),
  REPORTED_TOTAL_USD: z.coerce.number(),
  LIVE_TOTAL_USD: z.coerce.number(),
  NET_MOVEMENT_USD: z.coerce.number(),
  UNCHANGED: z.coerce.number(),
  MOVED_UNDER_1: z.coerce.number(),
  MOVED_1_PLUS: z.coerce.number(),
});

export default api({
  name: "LeadReportedSummary",
  description: "Lead FBO to Ledger summary — reported vs live totals at midnight ET cut",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    rows: z.array(SummarySchema),
  }),
  async run(ctx) {
    const rows = await ctx.integrations.snowflake_sso_v2.query(
      `with lead_pop as (
  select customer_id from flex2_backend_shared.identity.financial_partner
  where fp_type_id = 2 and historical = 0
),
midnight as (
  select convert_timezone('America/New_York', current_timestamp)::date::timestamp_ntz as ts
),
joined as (
  select wb.customer_id,
         wb.available_balance as live_cents,
         c.available_balance  as reported_cents
  from flex2_backend_shared.ledger.wallet_balance wb
  left join flex2_backend_shared.ledger.wallet_balance_cdc c
    on c.customer_id = wb.customer_id
   and c._scd_valid_from <= (select ts from midnight)
   and c._scd_valid_to   >  (select ts from midnight)
  where wb.customer_id in (select customer_id from lead_pop)
)
select (select ts from midnight)                                        as report_cut,
       count(*)                                                          as total_wallets,
       count_if(reported_cents is null)                                  as missing_cdc,
       round(sum(coalesce(reported_cents,0))/100.0, 2)                   as reported_total_usd,
       round(sum(live_cents)/100.0, 2)                                   as live_total_usd,
       round(sum(live_cents - coalesce(reported_cents,0))/100.0, 2)      as net_movement_usd,
       count_if(reported_cents is not null and live_cents = reported_cents)  as unchanged,
       count_if(reported_cents is not null and live_cents <> reported_cents
                and abs(live_cents - reported_cents) < 100)              as moved_under_1,
       count_if(reported_cents is not null
                and abs(live_cents - reported_cents) >= 100)             as moved_1_plus
from joined`,
      SummarySchema,
      [],
      { label: "Lead FBO to Ledger summary (QA)" }
    );
    return { rows };
  },
});
