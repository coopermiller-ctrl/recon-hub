import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const MoverSchema = z.object({
  CUSTOMER_PUBLIC_ID: z.string(),
  REPORTED_USD: z.coerce.number(),
  LIVE_USD: z.coerce.number(),
  MOVEMENT_USD: z.coerce.number(),
});

export default api({
  name: "LeadMovers",
  description: "Lead wallets that moved since midnight ET cut — client-paginated",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    rows: z.array(MoverSchema),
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
select cust.customer_public_id,
       round(j.reported_cents/100.0, 2)                  as reported_usd,
       round(j.live_cents/100.0, 2)                      as live_usd,
       round((j.live_cents - j.reported_cents)/100.0, 2) as movement_usd
from joined j
join flex2_backend_shared.identity.customer cust on cust.id = j.customer_id
where j.reported_cents is not null
  and j.live_cents <> j.reported_cents
order by abs(j.live_cents - j.reported_cents) desc, cust.customer_public_id
limit 20000`,
      MoverSchema,
      [],
      { label: "Lead movers since midnight cut (QB)" }
    );
    return { rows };
  },
});
