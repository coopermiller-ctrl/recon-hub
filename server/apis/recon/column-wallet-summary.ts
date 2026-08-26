import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const ColumnWalletSummarySchema = z.object({
  SNAPSHOT_DATE: z.string(),
  ACCOUNTS: z.coerce.number(),
  MATCHED_EXACTLY: z.coerce.number(),
  COLUMN_ONLY_NO_CUSTOMER: z.coerce.number(),
  NOT_IN_SNAPSHOT: z.coerce.number(),
  TOTAL_COLUMN: z.coerce.number(),
  TOTAL_LEDGER: z.coerce.number(),
  NET_VARIANCE: z.coerce.number(),
  STRUCTURAL_FLOAT_VARIANCE: z.coerce.number(),
  ACTIONABLE_VARIANCE: z.coerce.number(),
  ACCOUNTS_IN_OVERDRAFT_ASOF: z.coerce.number(),
  TOTAL_OVERDRAFT_ASOF: z.coerce.number(),
  ACCOUNTS_IN_OVERDRAFT_LIVE: z.coerce.number(),
  TOTAL_OVERDRAFT_LIVE: z.coerce.number(),
});

export type ColumnWalletSummaryRow = z.infer<typeof ColumnWalletSummarySchema>;

export default api({
  name: "ColumnWalletSummary",
  description: "Column Wallet vs Ledger reconciliation summary using CDC point-in-time",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    rows: z.array(ColumnWalletSummarySchema),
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
           bas.available_balance_close as column_available_cents,
           bas.locked_balance_close    as column_locked_cents,
           bas.bank_account_status
    from external_data.column_bank.bank_account_summary bas
    join latest_snapshot ls on bas.s3_file_name like '%' || ls.snapshot_date || '%'
    where bas.entity_type       = 'person'
      and bas.bank_account_type = 'checking'
),
bridge as (
    select ba.column_bank_account_id,
           c.id                         as customer_id,
           c.customer_public_id,
           (fp.customer_id is not null) as currently_onboarded
    from flex2_backend_shared."COLUMN".bank_accounts ba
    join flex2_backend_shared."COLUMN".entities e
      on e.id = ba.entity_id
    join flex2_backend_shared.identity.customer c
      on c.customer_public_id = e.identity_public_id
    left join flex2_backend_shared.identity.financial_partner fp
      on fp.customer_id = c.id and fp.fp_type_id = 3 and fp.historical = 0
    qualify row_number() over (partition by ba.column_bank_account_id
                               order by fp.customer_id is not null desc, c.id) = 1
),
overdraft_asof as (
    select we.object:data:bank_account_id::string as bank_account_id,
           sum(iff(we.object:type::string = 'account.overdraft_released', -1, 1)
               * we.object:data:overdraft_amount:cents::bigint) as net_overdraft_cents
    from external_data.column_bank.webhook_events we
    cross join latest_snapshot ls
    where we.object:type::string in ('account.overdrafted','account.overdraft_released')
      and we.object:created_at::date between '2025-12-27' and ls.snapshot_date::date
    group by 1
),
overdraft_live as (
    select we.object:data:bank_account_id::string as bank_account_id,
           sum(iff(we.object:type::string = 'account.overdraft_released', -1, 1)
               * we.object:data:overdraft_amount:cents::bigint) as net_overdraft_cents
    from external_data.column_bank.webhook_events we
    where we.object:type::string in ('account.overdrafted','account.overdraft_released')
      and we.object:created_at::date >= '2025-12-27'
    group by 1
),
accounts as (
    select coalesce(cb.bank_account_id, b.column_bank_account_id) as bank_account_id,
           b.customer_id, b.customer_public_id, b.currently_onboarded,
           cb.bank_account_status,
           cb.column_available_cents, cb.column_locked_cents,
           (cb.bank_account_id is not null) as in_snapshot,
           (b.customer_id      is not null) as has_customer
    from column_balances cb
    full outer join bridge b on b.column_bank_account_id = cb.bank_account_id
),
snapshot_midnight as (
    select (snapshot_date || ' 00:00:00')::timestamp_ntz as ts
    from latest_snapshot
),
joined as (
    select a.*,
           coalesce(cdc.available_balance, 0)   as ledger_available_cents,
           coalesce(oa.net_overdraft_cents, 0)  as od_asof_cents,
           coalesce(ol.net_overdraft_cents, 0)  as od_live_cents
    from accounts a
    cross join snapshot_midnight sm
    left join flex2_backend_shared.ledger.wallet_balance_cdc cdc
      on cdc.customer_id = a.customer_id
      and cdc._scd_valid_from <= sm.ts
      and (cdc._scd_valid_to > sm.ts or cdc._scd_valid_to is null)
    left join overdraft_asof oa on oa.bank_account_id = a.bank_account_id
    left join overdraft_live ol on ol.bank_account_id = a.bank_account_id
)
select
    (select snapshot_date from latest_snapshot)                          as snapshot_date,
    count(*)                                                            as accounts,
    count_if(coalesce(column_available_cents,0) = ledger_available_cents
             and has_customer and in_snapshot)                          as matched_exactly,
    count_if(not has_customer)                                          as column_only_no_customer,
    count_if(not in_snapshot)                                           as not_in_snapshot,
    round(sum(coalesce(column_available_cents,0)) / 100.0, 2)           as total_column,
    round(sum(ledger_available_cents)             / 100.0, 2)           as total_ledger,
    round(sum(ledger_available_cents
              - coalesce(column_available_cents,0)) / 100.0, 2)         as net_variance,
    round(sum(iff(coalesce(column_available_cents,0) > 0 and ledger_available_cents = 0,
                  -column_available_cents, 0)) / 100.0, 2)              as structural_float_variance,
    round(sum(iff(coalesce(column_available_cents,0) <> 0 and ledger_available_cents <> 0
                  and coalesce(column_available_cents,0) <> ledger_available_cents,
                  ledger_available_cents - column_available_cents, 0)) / 100.0, 2)
                                                                        as actionable_variance,
    count_if(od_asof_cents > 0)                                         as accounts_in_overdraft_asof,
    round(sum(iff(od_asof_cents > 0, od_asof_cents, 0)) / 100.0, 2)     as total_overdraft_asof,
    count_if(od_live_cents > 0)                                         as accounts_in_overdraft_live,
    round(sum(iff(od_live_cents > 0, od_live_cents, 0)) / 100.0, 2)     as total_overdraft_live
from joined`,
      ColumnWalletSummarySchema,
      [],
      { label: "Column Wallet vs Ledger summary (CDC point-in-time)" }
    );
    return { rows };
  },
});
