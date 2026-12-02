-- A stub of the demo's supplier dimension bi_mart.dim_lieferant.
select
  LIEFERANT_NR as supplier_no,
  NAME1 as supplier_name
from {{ source('c4v_erp_dbo', 'lieferant') }}
