import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const AgeDistributionSchema = z.object({
  BUCKET: z.string(),
  COUNT: z.coerce.number(),
});

export default api({
  name: "ColumnWalletVarianceAge",
  description: "Age distribution of exception accounts for filter controls (cache 24h)",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    distribution: z.array(AgeDistributionSchema),
    totalExceptions: z.number(),
  }),
  async run(ctx) {
    const rows = await ctx.integrations.snowflake_sso_v2.query(
      `with
latest_snapshot as (
    select max(regexp_substr(s3_file_name, '\\\\d{4}-\\\\d{2}-\\\\d{2}')) as snapshot_date
    from external_data.column_bank.bank_account_summary
),
column_balances as (
    select bas.bank_account_id,
           bas.available_balance_close as column_available_cents
    from external_data.column_bank.bank_account_summary bas
    join latest_snapshot ls on bas.s3_file_name like '%' || ls.snapshot_date || '%'
    where bas.entity_type = 'person' and bas.bank_account_type = 'checking'
),
bridge as (
    select ba.column_bank_account_id, c.id as customer_id
    from flex2_backend_shared."COLUMN".bank_accounts ba
    join flex2_backend_shared."COLUMN".entities e on e.id = ba.entity_id
    join flex2_backend_shared.identity.customer c on c.customer_public_id = e.identity_public_id
    qualify row_number() over (partition by ba.column_bank_account_id order by c.id) = 1
),
accounts as (
    select coalesce(cb.bank_account_id, b.column_bank_account_id) as bank_account_id,
           b.customer_id,
           (cb.bank_account_id is not null) as in_snapshot,
           (b.customer_id is not null) as has_customer,
           cb.column_available_cents
    from column_balances cb
    full outer join bridge b on b.column_bank_account_id = cb.bank_account_id
),
snapshot_midnight as (
    select (snapshot_date || ' 00:00:00')::timestamp_ntz as ts from latest_snapshot
),
detail as (
    select a.bank_account_id, a.customer_id,
           case
             when not a.has_customer then 'COLUMN_ONLY_NO_CUSTOMER'
             when not a.in_snapshot then 'NOT_IN_SNAPSHOT'
             when coalesce(cdc.available_balance,0) = coalesce(a.column_available_cents,0) then 'MATCHED'
             when abs(coalesce(cdc.available_balance,0) - coalesce(a.column_available_cents,0)) < 100 then 'DUST_UNDER_1'
             else 'EXCEPTION'
           end as recon_bucket
    from accounts a
    cross join snapshot_midnight sm
    left join flex2_backend_shared.ledger.wallet_balance_cdc cdc
      on cdc.customer_id = a.customer_id
      and cdc._scd_valid_from <= sm.ts
      and (cdc._scd_valid_to > sm.ts or cdc._scd_valid_to is null)
),
exception_accounts as (
    select bank_account_id, customer_id from detail where recon_bucket not in ('MATCHED','DUST_UNDER_1')
),
lookback_dates as (
    select distinct regexp_substr(bas.s3_file_name, '\\\\d{4}-\\\\d{2}-\\\\d{2}') as snap_date
    from external_data.column_bank.bank_account_summary bas
    join latest_snapshot ls on true
    where regexp_substr(bas.s3_file_name, '\\\\d{4}-\\\\d{2}-\\\\d{2}')
          between dateadd(day, -60, ls.snapshot_date::date)::varchar and ls.snapshot_date
      and bas.bank_account_id in (select bank_account_id from exception_accounts where bank_account_id is not null)
),
daily_variance as (
    select ea.bank_account_id, ld.snap_date,
           abs(coalesce(bas.available_balance_close,0) - coalesce(cdc.available_balance,0)) as diff_cents
    from exception_accounts ea
    cross join lookback_dates ld
    left join external_data.column_bank.bank_account_summary bas
      on bas.bank_account_id = ea.bank_account_id and bas.s3_file_name like '%' || ld.snap_date || '%'
    left join flex2_backend_shared.ledger.wallet_balance_cdc cdc
      on cdc.customer_id = ea.customer_id
      and cdc._scd_valid_from <= (ld.snap_date || ' 00:00:00')::timestamp_ntz
      and (cdc._scd_valid_to > (ld.snap_date || ' 00:00:00')::timestamp_ntz or cdc._scd_valid_to is null)
),
ranked_days as (
    select bank_account_id, diff_cents,
           row_number() over (partition by bank_account_id order by snap_date desc) as rn
    from daily_variance
),
first_break as (
    select bank_account_id, min(case when diff_cents < 100 then rn end) as break_at
    from ranked_days group by bank_account_id
),
age_computed as (
    select ea.bank_account_id,
           least(coalesce(fb.break_at - 1, (select count(*) from lookback_dates)), 60) as variance_age_days
    from exception_accounts ea
    left join first_break fb on fb.bank_account_id = ea.bank_account_id
)
select
    case
      when variance_age_days >= 60 then '60+'
      when variance_age_days >= 30 then '30-59'
      when variance_age_days >= 7 then '7-29'
      else '<7'
    end as bucket,
    count(*) as count
from age_computed
group by bucket
order by case bucket when '60+' then 1 when '30-59' then 2 when '7-29' then 3 else 4 end`,
      AgeDistributionSchema,
      [],
      { label: "Column Wallet variance age distribution" }
    );

    const totalExceptions = rows.reduce((sum, r) => sum + r.COUNT, 0);
    return { distribution: rows, totalExceptions };
  },
});
