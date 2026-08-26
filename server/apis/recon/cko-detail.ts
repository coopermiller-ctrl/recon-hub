import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const CkoDetailRowSchema = z.object({
  ACTION_ID: z.string().nullable(),
  CHECKOUT_PAYMENT_ID: z.string().nullable(),
  CUSTOMER_PUBLIC_ID: z.string().nullable(),
  BILL_TRANSACTION_ID: z.string().nullable(),
  INTERNAL_AMOUNT: z.coerce.number().nullable(),
  CKO_AMOUNT: z.coerce.number().nullable(),
  CURRENCY_ACCOUNT: z.string().nullable(),
  PAYOUT_ID: z.string().nullable(),
  PROCESSED_ON: z.string().nullable(),
  RECON_STATUS: z.string(),
});

export default api({
  name: "CkoDetail",
  description: "CKO payout recon detail rows for a given date, filtered by status",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({
    reconDate: z.string(),
    showMatched: z.boolean(),
  }),
  output: z.object({
    rows: z.array(CkoDetailRowSchema),
  }),
  async run(ctx, { reconDate, showMatched }) {
    const statusFilter = showMatched
      ? ""
      : "WHERE recon_status <> 'MATCHED'";

    const rows = await ctx.integrations.snowflake_sso_v2.query(
      `with
params as (
    select ?::date as recon_date
),
cko_recon as (
    select
        fa.object:action_id::string                     as action_id,
        fa.object:payment_id::string                    as checkout_payment_id,
        fa.object:holding_currency_amount::number(18,2) as cko_amount,
        fa.object:currency_account_name::string         as currency_account,
        fa.object:payout_id::string                     as payout_id,
        fa.object:processed_on::timestamp_ntz           as processed_on,
        fa.object:reference::string                     as reference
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
        cpe.action_id, cpe.checkout_payment_id, cpe.customer_public_id,
        cpe.bill_transaction_id, cpe.user_payment_public_id,
        cpe.money_movement_type_id,
        round(cpe.amount / 100.0, 2) as internal_amount,
        cpe.dt_created
    from flex2_backend_shared.payment.checkout_payment_event cpe, params p
    where cpe.dt_created::date = p.recon_date
      and cpe.action_id is not null
      and cpe.response_code = '10000'
      and cpe.checkout_payment_type = 'payment_captured'
    qualify row_number() over (partition by cpe.action_id order by cpe.dt_created desc) = 1
),
internal_wide as (
    select cpe.action_id, cpe.customer_public_id, cpe.bill_transaction_id,
           cpe.user_payment_public_id,
           round(cpe.amount / 100.0, 2) as internal_amount
    from flex2_backend_shared.payment.checkout_payment_event cpe, params p
    where cpe.dt_created::date
          between dateadd(day,-1,p.recon_date) and dateadd(day,1,p.recon_date)
      and cpe.action_id is not null
      and cpe.response_code = '10000'
      and cpe.checkout_payment_type = 'payment_captured'
    qualify row_number() over (partition by cpe.action_id order by cpe.dt_created desc) = 1
),
all_rows as (
    select
        c.action_id, c.checkout_payment_id,
        i.customer_public_id, i.bill_transaction_id,
        i.internal_amount, c.cko_amount, c.currency_account,
        c.payout_id, c.processed_on,
        case
            when i.action_id is null               then 'CKO_ONLY'
            when i.internal_amount <> c.cko_amount then 'AMOUNT_MISMATCH'
            else 'MATCHED'
        end as recon_status
    from cko_recon c
    left join internal_wide i on i.action_id = c.action_id
    union all
    select
        i.action_id, i.checkout_payment_id, i.customer_public_id,
        i.bill_transaction_id, i.internal_amount,
        null, null, null, i.dt_created,
        'INTERNAL_ONLY'
    from internal_recon i
    left join cko_wide c on c.action_id = i.action_id
    where c.action_id is null
)
select * from all_rows
${statusFilter}
order by recon_status, coalesce(cko_amount, internal_amount) desc
LIMIT 5000`,
      CkoDetailRowSchema,
      [reconDate],
      { label: "CKO recon detail" }
    );
    return { rows };
  },
});
