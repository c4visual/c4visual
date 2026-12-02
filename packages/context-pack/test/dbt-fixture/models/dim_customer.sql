-- A stub of the demo's customer dimension bi_mart.dim_kunde.
select
  row_number() over (order by ACCOUNT_NO) as customer_key,
  ACCOUNT_NO as customer_no,
  ACCOUNT_NAME as customer_name
from {{ source('c4v_crm_dbo', 'kunde') }}
