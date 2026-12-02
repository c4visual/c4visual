-- A stub of the demo's fact table bi_mart.fakt_lieferung: it reads the export's sources by name.
select
  position.LIEFERSCHEIN_NR as delivery_no,
  position.POS_NR as line_no,
  kopf.VERSANDDATUM as ship_date,
  position.TERMINGERECHT as on_time_in_full
from {{ source('c4v_erp_dbo', 'lieferscheinposition') }} as position
join {{ source('c4v_erp_dbo', 'lieferscheinkopf') }} as kopf
  on kopf.LIEFERSCHEIN_NR = position.LIEFERSCHEIN_NR
