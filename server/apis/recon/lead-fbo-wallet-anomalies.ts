import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const AnomalyRowSchema = z.object({
  SECTION: z.string(),
  CUSTOMER_PUBLIC_ID: z.string(),
  BALANCE: z.coerce.number(),
});

export default api({
  name: "LeadFboWalletAnomalies",
  description: "Negative wallets and top 20 Lead wallets by balance",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    rows: z.array(AnomalyRowSchema),
  }),
  async run(ctx) {
    const rows = await ctx.integrations.snowflake_sso_v2.query(
      `with lead_wallets as (
    select wb.customer_id, wb.available_balance
    from flex2_backend_shared.ledger.wallet_balance wb
    where wb.customer_id in (select customer_id
                             from flex2_backend_shared.identity.financial_partner
                             where fp_type_id = 2 and historical = 0)
)
select 'negative' as section, c.customer_public_id,
       round(lw.available_balance/100.0,2) as balance
from lead_wallets lw
join flex2_backend_shared.identity.customer c on c.id = lw.customer_id
where lw.available_balance < 0
union all
select 'top20', c.customer_public_id, round(lw.available_balance/100.0,2)
from (select * from lead_wallets
      qualify row_number() over (order by available_balance desc) <= 20) lw
join flex2_backend_shared.identity.customer c on c.id = lw.customer_id
order by section, balance desc`,
      AnomalyRowSchema,
      [],
      { label: "Lead FBO Wallet Anomalies (negative + top 20)" }
    );
    return { rows };
  },
});
