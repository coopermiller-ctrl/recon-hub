import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const SummaryRowSchema = z.object({
  RECON_STATUS: z.string(),
  ROWS_: z.coerce.number(),
  TOTAL_AMOUNT: z.coerce.number(),
});

export default api({
  name: "StripeSummary",
  description: "Stripe payout recon summary by status for a given date",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({
    reconDate: z.string(),
  }),
  output: z.object({
    rows: z.array(SummaryRowSchema),
  }),
  async run(ctx, { reconDate }) {
    const rows = await ctx.integrations.snowflake_sso_v2.query(
      `with
params as (
    select ?::date as recon_date
),
stripe_activity as (
    select
        pr.payment_intent_id,
        pr.gross  as stripe_gross,
        pr.balance_transaction_id
    from external_data.stripe_reports.payout_reconciliation_itemized_7 pr, params p
    where pr.charge_created_utc::date = p.recon_date
      and pr.reporting_category = 'charge'
    qualify row_number() over (partition by pr.balance_transaction_id
                               order by pr.report_date desc) = 1
),
internal_activity as (
    select
        spe.stripe_payment_intent_id as payment_intent_id,
        round(spe.amount / 100.0, 2) as internal_amount
    from flex2_backend_shared.payment.stripe_payment_event spe, params p
    where spe.dt_created::date = p.recon_date
      and spe.stripe_payment_intent_id is not null
      and spe.error_code   is null
      and spe.decline_code is null
    qualify row_number() over (partition by spe.stripe_payment_intent_id
                               order by spe.dt_created desc) = 1
)
select recon_status, count(*) as rows_, round(sum(amt),2) as total_amount
from ( select case when i.payment_intent_id is null then 'STRIPE_ONLY'
                   when s.payment_intent_id is null then 'INTERNAL_ONLY'
                   when i.internal_amount <> s.stripe_gross then 'AMOUNT_MISMATCH'
                   else 'MATCHED' end as recon_status,
              coalesce(s.stripe_gross, i.internal_amount) as amt
       from stripe_activity s
       full outer join internal_activity i on i.payment_intent_id = s.payment_intent_id )
group by 1 order by 1`,
      SummaryRowSchema,
      [reconDate],
      { label: "Stripe recon summary" }
    );
    return { rows };
  },
});
