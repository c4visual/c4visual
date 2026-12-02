-- A stub of the demo's fact table bi_mart.fakt_rueckmeldung: it reads the export's source by name.
select
  RUECKMELDE_NR as confirmation_no,
  RUECKMELDEDATUM as confirmation_date,
  GUTMENGE as good_qty,
  AUSSCHUSS as scrap_qty
from {{ source('c4v_erp_dbo', 'rueckmeldung') }}
