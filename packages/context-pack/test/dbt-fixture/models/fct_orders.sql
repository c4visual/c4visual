-- A stub of the demo's fact table bi_mart.fakt_auftrag: it reads the export's sources by name.
select
  position.AUFTRAG_NR as order_no,
  position.POS_NR as line_no,
  kopf.ANLAGEDATUM as order_date,
  position.NETTO as net_amount
from {{ source('c4v_erp_dbo', 'auftragsposition') }} as position
join {{ source('c4v_erp_dbo', 'auftragskopf') }} as kopf
  on kopf.AUFTRAG_NR = position.AUFTRAG_NR
