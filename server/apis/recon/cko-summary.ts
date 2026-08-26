import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const SummaryRowSchema = z.object({
  RECON_STATUS: z.string(),
  ROWS_: z.coerce.number(),
  TOTAL_AMOUNT: z.coerce.number(),
});

export default api({
  name: "CkoSummary",
  description: "CKO payout recon summary by status for a given date",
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
cko_recon as (
    select
        fa.object:action_id::string                     as action_id,
        fa.object:holding_currency_amount::number(18,2) as cko_amount
    from external_data.checkout.financial_actions fa, params p
    where fa.object:action_type::string   = 'Capture'
      and fa.object:response_code::string = '10000'
      and fa.object:processed_on::date    = p.recon_date
    qualify row_number() over (partition by fa.object:action_id::string
                               order by fa.snowpipe_file_load_datetime desc) = 1
),
cko_wide as (
    select distinct fa.object:action_id::string as action_id
    from external_data.checkout.financial_actions fa, params p
    where fa.object:action_type::string   = 'Capture'
      and fa.object:response_code::string = '10000'
      and fa.object:processed_on::date
          between dateadd(day,-1,p.recon_date) and dateadd(day,1,p.recon_date)
),
internal_recon as (
    select
        cpe.action_id,
        round(cpe.amount / 100.0, 2) as internal_amount
    from flex2_backend_shared.payment.checkout_payment_event cpe, params p
    where cpe.dt_created::date = p.recon_date
      and cpe.action_id is not null
      and cpe.response_code = '10000'
      and cpe.checkout_payment_type = 'payment_captured'
    qualify row_number() over (partition by cpe.action_id order by cpe.dt_created desc) = 1
),
internal_wide as (
    select cpe.action_id,
           round(cpe.amount / 100.0, 2) as internal_amount
    from flex2_backend_shared.payment.checkout_payment_event cpe, params p
    where cpe.dt_created::date
          between dateadd(day,-1,p.recon_date) and dateadd(day,1,p.recon_date)
      and cpe.action_id is not null
      and cpe.response_code = '10000'
      and cpe.checkout_payment_type = 'payment_captured'
    qualify row_number() over (partition by cpe.action_id order by cpe.dt_created desc) = 1
)
select recon_status, count(*) as rows_, round(sum(amt),2) as total_amount
from ( select case when i.action_id is null then 'CKO_ONLY'
                   when i.internal_amount <> c.cko_amount then 'AMOUNT_MISMATCH'
                   else 'MATCHED' end as recon_status,
              coalesce(c.cko_amount, i.internal_amount) as amt
       from cko_recon c
       left join internal_wide i on i.action_id = c.action_id
       union all
       select 'INTERNAL_ONLY', i.internal_amount
       from internal_recon i
       left join cko_wide c on c.action_id = i.action_id
       where c.action_id is null )
group by 1 order by 1`,
      SummaryRowSchema,
      [reconDate],
      { label: "CKO recon summary" }
    );
    return { rows };
  },
});
