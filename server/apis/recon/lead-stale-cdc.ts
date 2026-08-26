import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const StaleCdcSchema = z.object({
  CUSTOMER_PUBLIC_ID: z.string(),
  LIVE_USD: z.coerce.number(),
  DT_CREATED: z.string(),
});

export default api({
  name: "LeadStaleCdc",
  description: "Lead wallets >48h old missing CDC row — data gap alarm",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    rows: z.array(StaleCdcSchema),
  }),
  async run(ctx) {
    const rows = await ctx.integrations.snowflake_sso_v2.query(
      `with lead_pop as (
  select customer_id from flex2_backend_shared.identity.financial_partner
  where fp_type_id = 2 and historical = 0
),
midnight as (
  select convert_timezone('America/New_York', current_timestamp)::date::timestamp_ntz as ts
)
select cust.customer_public_id,
       round(wb.available_balance/100.0, 2) as live_usd,
       wb.dt_created
from flex2_backend_shared.ledger.wallet_balance wb
join flex2_backend_shared.identity.customer cust on cust.id = wb.customer_id
where wb.customer_id in (select customer_id from lead_pop)
  and wb.dt_created < dateadd(hour, -48, current_timestamp)
  and not exists (
    select 1 from flex2_backend_shared.ledger.wallet_balance_cdc c
    where c.customer_id = wb.customer_id
      and c._scd_valid_from <= (select ts from midnight)
      and c._scd_valid_to   >  (select ts from midnight)
  )
order by wb.available_balance desc`,
      StaleCdcSchema,
      [],
      { label: "Lead stale CDC gaps (QC)" }
    );
    return { rows };
  },
});
