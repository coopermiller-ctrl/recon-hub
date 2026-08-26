import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const StripeDetailRowSchema = z.object({
  PAYMENT_INTENT_ID: z.string().nullable(),
  USER_PAYMENT_PUBLIC_ID: z.string().nullable(),
  BILL_TRANSACTION_ID: z.string().nullable(),
  BANK_PARTNER: z.string().nullable(),
  CUSTOMER_ID: z.coerce.string().nullable(),
  INTERNAL_AMOUNT: z.coerce.number().nullable(),
  STRIPE_GROSS: z.coerce.number().nullable(),
  STRIPE_FEE: z.coerce.number().nullable(),
  STRIPE_NET: z.coerce.number().nullable(),
  PAYOUT_DATE: z.string().nullable(),
  AUTOMATIC_PAYOUT_ID: z.string().nullable(),
  RECON_STATUS: z.string(),
});

export default api({
  name: "StripeDetail",
  description: "Stripe payout recon detail rows for a given date, filtered by status",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({
    reconDate: z.string(),
    showMatched: z.boolean(),
  }),
  output: z.object({
    rows: z.array(StripeDetailRowSchema),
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
stripe_activity as (
    select
        pr.payment_intent_id,
        pr.charge_id,
        pr.balance_transaction_id,
        pr.gross  as stripe_gross,
        pr.fee    as stripe_fee,
        pr.net    as stripe_net,
        pr.automatic_payout_id,
        pr.automatic_payout_effective_at_utc::date      as payout_date,
        pr.payment_metadata:userPaymentPublicId::string as user_payment_public_id,
        pr.payment_metadata:billTransactionId::string   as bill_transaction_id,
        pr.payment_metadata:bankPartner::string         as bank_partner
    from external_data.stripe_reports.payout_reconciliation_itemized_7 pr, params p
    where pr.charge_created_utc::date = p.recon_date
      and pr.reporting_category = 'charge'
    qualify row_number() over (partition by pr.balance_transaction_id
                               order by pr.report_date desc) = 1
),
internal_activity as (
    select
        spe.stripe_payment_intent_id as payment_intent_id,
        spe.user_payment_public_id,
        spe.bill_transaction_id,
        spe.customer_id,
        spe.money_movement_type_id,
        round(spe.amount / 100.0, 2) as internal_amount,
        spe.dt_created
    from flex2_backend_shared.payment.stripe_payment_event spe, params p
    where spe.dt_created::date = p.recon_date
      and spe.stripe_payment_intent_id is not null
      and spe.error_code   is null
      and spe.decline_code is null
    qualify row_number() over (partition by spe.stripe_payment_intent_id
                               order by spe.dt_created desc) = 1
),
all_rows as (
    select
        coalesce(s.payment_intent_id, i.payment_intent_id)     as payment_intent_id,
        coalesce(s.user_payment_public_id, i.user_payment_public_id) as user_payment_public_id,
        coalesce(s.bill_transaction_id, i.bill_transaction_id) as bill_transaction_id,
        s.bank_partner,
        i.customer_id,
        i.internal_amount,
        s.stripe_gross, s.stripe_fee, s.stripe_net,
        s.payout_date, s.automatic_payout_id,
        case
            when i.payment_intent_id is null then 'STRIPE_ONLY'
            when s.payment_intent_id is null then 'INTERNAL_ONLY'
            when i.internal_amount <> s.stripe_gross then 'AMOUNT_MISMATCH'
            else 'MATCHED'
        end as recon_status
    from stripe_activity s
    full outer join internal_activity i on i.payment_intent_id = s.payment_intent_id
)
select * from all_rows
${statusFilter}
order by recon_status, coalesce(stripe_gross, internal_amount) desc
LIMIT 5000`,
      StripeDetailRowSchema,
      [reconDate],
      { label: "Stripe recon detail" }
    );
    return { rows };
  },
});
