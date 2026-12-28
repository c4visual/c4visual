# FAUF.STAT_KZ: Status des Fertigungsauftrags

Die Schreibweise mit Punkt nennt die Tabelle und das Feld. Gemeint ist der Status im Kopf des Auftrags, nicht `FAUFP.STAT_KZ` der einzelnen Vorgänge.

`E` eröffnet, `F` freigegeben, `T` technisch abgeschlossen, `K` kaufmännisch abgeschlossen. Ab `T` lassen sich keine Mengen mehr melden, Kosten aber noch buchen. Ab `K` geht beides nicht mehr. Von `T` kommt man mit **Abschluss zurücknehmen** wieder auf `F`, von `K` nie.
