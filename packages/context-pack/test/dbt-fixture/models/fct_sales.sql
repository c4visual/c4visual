-- A stub of the demo's fact table bi_mart.fakt_umsatz: it reads the export's sources by name, so
-- `dbt parse` fails when a source or table name of the export changes.
select
  position.RECHNUNG_NR as invoice_no,
  position.POS_NR as line_no,
  kopf.RECHNUNGSDATUM as invoice_date,
  kopf.RECHNUNGSART as invoice_type,
  position.NETTO as net_amount
from {{ source('c4v_erp_dbo', 'rechnungsposition') }} as position
join {{ source('c4v_erp_dbo', 'rechnungskopf') }} as kopf
  on kopf.RECHNUNG_NR = position.RECHNUNG_NR
