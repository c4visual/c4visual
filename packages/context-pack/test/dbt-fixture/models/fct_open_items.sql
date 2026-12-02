-- A stub of the demo's fact table bi_mart.fakt_offene_posten: it reads the export's source by name.
select
  STICHTAG as snapshot_date,
  RECHNUNG_NR as invoice_no,
  OFFEN_BETRAG as open_amount
from {{ source('c4v_erp_dbo', 'offene_posten') }}
