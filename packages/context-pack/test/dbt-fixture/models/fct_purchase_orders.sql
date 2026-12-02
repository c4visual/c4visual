-- A stub of the demo's fact table bi_mart.fakt_bestellung: it reads the export's sources by name.
select
  position.BESTELL_NR as po_no,
  position.POS_NR as line_no,
  kopf.LIEFERANT_NR as supplier_no,
  kopf.BESTELLDATUM as order_date,
  position.NETTO as net_amount
from {{ source('c4v_erp_dbo', 'bestellposition') }} as position
join {{ source('c4v_erp_dbo', 'bestellkopf') }} as kopf
  on kopf.BESTELL_NR = position.BESTELL_NR
